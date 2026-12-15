// Launches the real app against a local fake Outlook page, so no Microsoft
// account or network is needed. Set PROSPECT_EXECUTABLE to test a packaged
// build (e.g. dist/linux-unpacked/prospect-mail) instead of `electron .`.
const { test, expect, _electron: electron } = require("@playwright/test");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const FIXTURE = fs.readFileSync(path.join(__dirname, "fixtures", "outlook.html"));

let server;
let baseUrl;
let app;
let window;

test.beforeAll(async () => {
  server = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(FIXTURE);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

// Any host other than the fixture server fails to resolve, so a test can never
// reach Microsoft even if the app ignores the configured URL.
const OFFLINE = "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1";

test.beforeEach(async () => {
  // Throwaway Linux profile (XDG_CONFIG_HOME): own settings and single-instance
  // lock. electron-store is created before main.js renames userData, so
  // settings.json lives under the product name, not "prospect-mail".
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "prospect-mail-e2e-"));
  const settingsDir = path.join(profile, "Prospect Mail");
  fs.mkdirSync(settingsDir);
  fs.writeFileSync(
    path.join(settingsDir, "settings.json"),
    JSON.stringify({ urlMainWindow: `${baseUrl}/mail/`, hideOnClose: false })
  );

  const executablePath = process.env.PROSPECT_EXECUTABLE;
  app = await electron.launch({
    ...(executablePath ? { executablePath, args: [OFFLINE] } : { args: [ROOT, OFFLINE] }),
    env: { ...process.env, XDG_CONFIG_HOME: profile, HOME: profile },
  });
  // Unpackaged runs also open a DevTools window, so pick the mail window.
  await expect
    .poll(() => (window = app.windows().find((w) => w.url().startsWith(baseUrl))) !== undefined, {
      message: "main window on the fixture URL",
      timeout: 20_000,
    })
    .toBe(true);
  await window.waitForLoadState("domcontentloaded");
});

test.afterEach(async () => {
  // app.quit() is cancelled while a window hides on close, so exit directly
  // (the tray's Quit does the same).
  await app?.evaluate(({ app }) => app.exit(0)).catch(() => {});
  await app?.close().catch(() => {});
});

test("opens the main window on the configured mail URL", async () => {
  await expect(window).toHaveURL(`${baseUrl}/mail/`);
  await expect
    .poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => w.isVisible())))
    .toBe(true);
});

test("exposes the preload bridge and injects the client config", async () => {
  const bridge = await window.evaluate(() => Object.keys(window.electronAPI || {}).sort());
  expect(bridge).toEqual(
    ["reportLoginRequired", "sendNotification", "showNotification", "showWindow", "updateUnread"]
  );
  await expect.poll(() => window.evaluate(() => window.prospectMailConfig)).toMatchObject({
    showUnreadNotifications: true,
    unreadNotificationSource: "inbox",
  });
});

test("reports inbox unread count changes to the main process", async () => {
  await app.evaluate(({ ipcMain }) => {
    globalThis.unreadUpdates = [];
    ipcMain.on("updateUnread", (_e, value) => globalThis.unreadUpdates.push(value));
  });
  await window.evaluate(() => {
    document.querySelector('[data-folder-name="inbox"]').title = "Inbox - 12 items (5 unread)";
  });
  await expect.poll(() => app.evaluate(() => globalThis.unreadUpdates)).toContain(5);
});

test("opens non-Outlook links in the external browser", async () => {
  await app.evaluate(({ shell }) => {
    globalThis.opened = [];
    shell.openExternal = async (url) => {
      globalThis.opened.push(url);
    };
  });
  await window.click("#external");
  await expect.poll(() => app.evaluate(() => globalThis.opened)).toEqual(["https://example.com/some/page"]);
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);
});
