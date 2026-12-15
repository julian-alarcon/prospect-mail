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

// Launches the app with a throwaway Linux profile (XDG_CONFIG_HOME): its own
// settings.json, written to `folder` under the config dir, and its own
// single-instance lock.
async function launch({ settings = {}, folder = "prospect-mail" } = {}) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "prospect-mail-e2e-"));
  fs.mkdirSync(path.join(profile, folder));
  fs.writeFileSync(
    path.join(profile, folder, "settings.json"),
    JSON.stringify({ urlMainWindow: `${baseUrl}/mail/`, hideOnClose: false, ...settings })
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
  return profile;
}

test.afterEach(async () => {
  await app?.evaluate(({ app }) => app.exit(0)).catch(() => {});
  await app?.close().catch(() => {});
  app = undefined;
});

test.describe("default profile", () => {
  test.beforeEach(() => launch());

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
});

test("migrates settings.json from the old Prospect Mail folder", async () => {
  const profile = await launch({ folder: "Prospect Mail" });
  await expect(window).toHaveURL(`${baseUrl}/mail/`);
  const migrated = JSON.parse(fs.readFileSync(path.join(profile, "prospect-mail", "settings.json"), "utf8"));
  expect(migrated.urlMainWindow).toBe(`${baseUrl}/mail/`);
  expect(fs.existsSync(path.join(profile, "Prospect Mail", "settings.json"))).toBe(true);
});

test("hides on close but still quits on app.quit() with hideOnClose", async () => {
  await launch({ settings: { hideOnClose: true } });
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible())).toBe(true);

  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible())).toBe(false);

  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].show());
  const exited = new Promise((resolve) => app.process().once("exit", () => resolve("exited")));
  await app.evaluate(({ app }) => app.quit());
  const timeout = new Promise((resolve) => setTimeout(() => resolve("still running"), 10_000));
  expect(await Promise.race([exited, timeout])).toBe("exited");
});
