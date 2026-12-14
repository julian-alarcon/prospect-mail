const { contextBridge, ipcRenderer } = require("electron");

// Mirrors the handlers in smime-setup.js (a sandboxed preload can't require it).
const call = (name) => (...args) => ipcRenderer.invoke(`smime:${name}`, ...args);
contextBridge.exposeInMainWorld(
  "smime",
  Object.fromEntries(
    ["status", "downloadExtension", "installHost", "pickP12", "importP12", "createTestCert", "copy", "setEnabled"]
      .map((name) => [name, call(name)])
  )
);
