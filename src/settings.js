const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const Store = require('electron-store');

// Same folder main.js sets as userData. Explicit because this module is first
// required before that setPath() runs, which used to put settings.json in the
// default "<appData>/Prospect Mail" folder instead.
const SETTINGS_DIR = path.join(app.getPath('appData'), 'prospect-mail');
migrateLegacySettingsFile();

// Centralized settings store with defaults
const settings = new Store({
  name: 'settings',
  cwd: SETTINGS_DIR,
  clearInvalidConfig: true,  // Auto-handle corrupted configs
  defaults: {
    // outlook.cloud.microsoft is Microsoft's unified-domain Outlook host and is
    // now the principal URL. The legacy office.com / office365.com / live.com
    // hosts remain valid endpoints and are kept for compatibility.
    urlMainWindow: "https://outlook.cloud.microsoft/mail",
    urlsInternal: [
      "outlook.cloud.microsoft/mail/deeplink",
      "outlook.cloud.microsoft/calendar/deeplink",
      "outlook.live.com/mail/deeplink",
      "outlook.office365.com/mail/deeplink",
      "outlook.office.com/mail/deeplink",
      "outlook.office.com/calendar/deeplink",
      "to-do.office.com/tasks",
    ],
    urlsExternal: [
      "outlook.cloud.microsoft",
      "outlook.live.com",
      "outlook.office365.com",
      "outlook.office.com",
    ],
    safelinksUrls: [
      "outlook.cloud.microsoft/mail/safelink.html",
      "outlook.office.com/mail/safelink.html",
      "safelinks.protection.outlook.com",
    ],
    showWindowFrame: true,
    hideOnClose: true,
    // Default off so minimize behaves like a standard window (stays in the
    // taskbar), mirroring Teams for Linux. hideOnClose still sends the app to
    // the tray, which is the more useful "keep running in background" case.
    hideOnMinimize: false,
    // Startup window state is a single choice: "normal" | "minimized" | "maximized".
    startupWindowState: "normal",
    // Positive phrasing: true = show desktop notifications for new mail.
    showUnreadNotifications: true,
    // Which folders drive the unread badge and new-mail notifications:
    //   "inbox"     — the Inbox folder only (default, original behaviour)
    //   "favorites" — sum of unread across the Outlook Favorites folders
    unreadNotificationSource: "inbox",
    customBrowserPath: undefined
  }
});

// One-time migration from the pre-1.3.0 settings schema to the current one.
// Done imperatively (guarded by has()) rather than with electron-store's
// version-keyed migrations, which behave unreliably across prerelease (-beta)
// version strings. Legacy keys are no longer in `defaults`, so has() is true
// only for values a previous version actually persisted to disk.
migrateLegacySettings(settings);

function migrateLegacySettings(store) {
  // startMinimized + startMaximized booleans -> startupWindowState enum.
  // startMinimized wins if both were somehow set.
  if (store.has("startMinimized") || store.has("startMaximized")) {
    const wasMinimized = store.get("startMinimized", false);
    const wasMaximized = store.get("startMaximized", false);
    store.set(
      "startupWindowState",
      wasMinimized ? "minimized" : wasMaximized ? "maximized" : "normal"
    );
    store.delete("startMinimized");
    store.delete("startMaximized");
  }

  // disableUnreadNotifications (negated) -> showUnreadNotifications (positive).
  if (store.has("disableUnreadNotifications")) {
    store.set(
      "showUnreadNotifications",
      !store.get("disableUnreadNotifications")
    );
    store.delete("disableUnreadNotifications");
  }
}

// Copy settings.json from the old default folder once. The old file is kept so
// a downgrade still finds the user's settings.
function migrateLegacySettingsFile() {
  const legacyFile = path.join(app.getPath('appData'), app.getName(), 'settings.json');
  const file = path.join(SETTINGS_DIR, 'settings.json');
  if (legacyFile === file || fs.existsSync(file) || !fs.existsSync(legacyFile)) return;
  try {
    fs.mkdirSync(SETTINGS_DIR, { recursive: true });
    fs.copyFileSync(legacyFile, file);
  } catch (err) {
    console.error('Failed to migrate settings from', legacyFile, err);
  }
}

module.exports = settings;
