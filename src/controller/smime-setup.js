// Guided S/MIME setup: Microsoft's extension, OWA-SMIME4Linux installed as a
// per-user native host (no root), and the certificate it signs and decrypts with.
const { BrowserWindow, app, clipboard, dialog, ipcMain, net } = require("electron");
const { execFile } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { promisify } = require("util");
const settings = require("../settings");
const smime = require("./smime-extension");

// OWA-SMIME4Linux has no releases: pin a reviewed commit and its checksum.
const HOST_URL =
  "https://raw.githubusercontent.com/schorschii/OWA-SMIME4Linux/aa44940ab124b0466cdac602b53f50574a947377/owa-smime.py";
const HOST_SHA256 = "856c71bd0008b7c5189405a808e40e66a881c12578ae849a987d84202162ec16";
// Fixed locations read by owa-smime.py.
const CERT_DIR = path.join(os.homedir(), ".config", "owa-smime4linux");
const CERT_FILE = path.join(CERT_DIR, "cert.pem");
const CHAIN_FILE = path.join(CERT_DIR, "chain.pem");

const run = promisify(execFile);
const succeeds = (cmd, ...args) => run(cmd, args).then(() => true, () => false);

let setupWindow = null;
let pickedP12 = null;

// Debian/Ubuntu package names, as in the OWA-SMIME4Linux README.
async function missingPackages() {
  const missing = [];
  if (!(await succeeds("openssl", "version"))) missing.push("openssl");
  if (!(await succeeds("python3", "-c", "import cryptography"))) missing.push("python3-cryptography");
  if (!(await succeeds("python3", "-c", "import easygui"))) missing.push("python3-easygui");
  return missing;
}

function certInfo() {
  if (!fs.existsSync(CERT_FILE)) return null;
  try {
    const pem = fs.readFileSync(CERT_FILE, "utf8");
    const block = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/);
    if (!block) return { error: `${CERT_FILE} contains no certificate` };
    const cert = new crypto.X509Certificate(block[0]);
    return {
      subject: cert.subject.replace(/\n/g, ", "),
      validTo: cert.validTo,
      expired: new Date(cert.validTo) < new Date(),
      selfSigned: cert.issuer === cert.subject,
      hasKey: /-----BEGIN (RSA |EC )?PRIVATE KEY-----/.test(pem),
    };
  } catch (err) {
    return { error: err.message };
  }
}

async function status() {
  const manifest = path.join(smime.extensionDir(), "manifest.json");
  return {
    enabled: settings.get("smimeEnabled"),
    sandbox: !app.commandLine.hasSwitch("no-sandbox"),
    extension: fs.existsSync(manifest) ? JSON.parse(fs.readFileSync(manifest, "utf8")).version : null,
    missingPackages: await missingPackages(),
    host: smime.findNativeHost(),
    cert: certInfo(),
    certFile: CERT_FILE,
  };
}

async function installHost() {
  const res = await net.fetch(HOST_URL);
  if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}`);
  const script = Buffer.from(await res.arrayBuffer());
  if (crypto.createHash("sha256").update(script).digest("hex") !== HOST_SHA256) {
    throw new Error("owa-smime.py does not match the pinned checksum");
  }
  const hostPath = path.join(app.getPath("userData"), "owa-smime4linux", "owa-smime.py");
  fs.mkdirSync(path.dirname(hostPath), { recursive: true });
  fs.writeFileSync(hostPath, script);
  fs.chmodSync(hostPath, 0o755);
  // electron-chrome-extensions also reads host manifests from userData.
  fs.mkdirSync(smime.userHostDir(), { recursive: true });
  fs.writeFileSync(
    path.join(smime.userHostDir(), `${smime.NATIVE_HOST}.json`),
    JSON.stringify(
      {
        name: smime.NATIVE_HOST,
        description: "OWA-SMIME4Linux (installed by Prospect Mail)",
        path: hostPath,
        type: "stdio",
        allowed_origins: [`chrome-extension://${smime.SMIME_EXTENSION_ID}/`],
      },
      null,
      2
    )
  );
}

// Writes the key+cert (and optional chain) where owa-smime.py reads them.
// Existing files are kept as .bak copies: they may hold the only copy of a key.
function saveCert(certPem, chainPem) {
  fs.mkdirSync(CERT_DIR, { recursive: true, mode: 0o700 });
  // Without config.json owa-smime.py writes a template and fails its first run.
  const configFile = path.join(CERT_DIR, "config.json");
  const config = fs.existsSync(configFile)
    ? JSON.parse(fs.readFileSync(configFile, "utf8"))
    : { "key-id": null, "private-key": CERT_FILE, "cert-chain": CHAIN_FILE };
  const stamp = Date.now();
  if (fs.existsSync(CERT_FILE)) {
    // Keep the replaced key: owa-smime.py tries it on mails encrypted before the swap.
    const backup = `${CERT_FILE}.bak-${stamp}`;
    fs.renameSync(CERT_FILE, backup);
    config["decryption-keys"] = [backup, ...(config["decryption-keys"] || [])];
  }
  if (fs.existsSync(CHAIN_FILE)) fs.renameSync(CHAIN_FILE, `${CHAIN_FILE}.bak-${stamp}`);
  fs.writeFileSync(CERT_FILE, certPem, { mode: 0o600 });
  if (chainPem.includes("BEGIN CERTIFICATE")) fs.writeFileSync(CHAIN_FILE, chainPem, { mode: 0o600 });
  fs.writeFileSync(configFile, JSON.stringify(config, null, 1));
}

async function pickP12() {
  const { canceled, filePaths } = await dialog.showOpenDialog(setupWindow, {
    title: "Choose your S/MIME certificate",
    filters: [{ name: "PKCS#12 certificate", extensions: ["p12", "pfx"] }],
    properties: ["openFile"],
  });
  pickedP12 = canceled ? null : filePaths[0];
  return pickedP12 && path.basename(pickedP12);
}

async function importP12(password) {
  if (!pickedP12) throw new Error("Choose a .p12/.pfx file first");
  const env = { ...process.env, P12PASS: password };
  const pkcs12 = async (...args) => {
    const opts = ["-in", pickedP12, "-passin", "env:P12PASS", "-nodes", ...args];
    try {
      return (await run("openssl", ["pkcs12", ...opts], { env })).stdout;
    } catch {
      // OpenSSL 3 needs -legacy for .p12 files with older (RC2/3DES) encryption.
      return (await run("openssl", ["pkcs12", "-legacy", ...opts], { env })).stdout;
    }
  };
  let cert, chain;
  try {
    cert = await pkcs12("-clcerts");
    chain = await pkcs12("-cacerts", "-nokeys");
  } catch {
    throw new Error("Could not open the file. Is the password correct?");
  }
  if (!/PRIVATE KEY-----/.test(cert)) throw new Error("The file contains no private key");
  saveCert(cert, chain);
}

// Self-signed certificate for trying S/MIME without a CA-issued one.
async function createTestCert(email) {
  if (!/^[^\s@/=,+]+@[^\s@/=,+]+\.[^\s@/=,+]+$/.test(email)) throw new Error("Enter a valid email address");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "prospect-smime-"));
  try {
    const keyFile = path.join(tmp, "key.pem");
    const crtFile = path.join(tmp, "cert.pem");
    await run("openssl", [
      "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "365",
      "-keyout", keyFile, "-out", crtFile,
      "-subj", `/CN=${email}/emailAddress=${email}`,
      "-addext", `subjectAltName=email:${email}`,
      "-addext", "keyUsage=critical,digitalSignature,keyEncipherment",
      "-addext", "extendedKeyUsage=emailProtection",
    ]);
    saveCert(fs.readFileSync(keyFile, "utf8") + fs.readFileSync(crtFile, "utf8"), "");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function setEnabled(enabled) {
  settings.set("smimeEnabled", enabled);
  // Drop the downloaded copy so re-enabling fetches the current version.
  if (!enabled) fs.rmSync(smime.extensionDir(), { recursive: true, force: true });
  // The extension is wired into the session at startup.
  app.relaunch();
  app.exit(0);
}

const handlers = {
  status,
  downloadExtension: () => smime.ensureExtension(smime.extensionDir()),
  installHost,
  pickP12,
  importP12,
  createTestCert,
  copy: (text) => clipboard.writeText(text),
  setEnabled,
};
for (const [name, fn] of Object.entries(handlers)) {
  ipcMain.handle(`smime:${name}`, (_event, ...args) => fn(...args));
}

function openSmimeSetup() {
  if (setupWindow && !setupWindow.isDestroyed()) {
    setupWindow.focus();
    return;
  }
  setupWindow = new BrowserWindow({
    width: 620,
    height: 760,
    title: "S/MIME Setup",
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      preload: path.join(__dirname, "smime-setup-preload.js"),
    },
  });
  setupWindow.loadFile(path.join(__dirname, "../smime-setup.html"));
  setupWindow.on("closed", () => {
    setupWindow = null;
  });
}

module.exports = { openSmimeSetup };
