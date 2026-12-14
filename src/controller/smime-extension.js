// Downloads Microsoft's S/MIME extension for Outlook on the web and unpacks it
// for session.extensions.loadExtension(). The extension is never bundled.
const { app, net } = require("electron");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const zlib = require("zlib");

const SMIME_EXTENSION_ID = "maafgiompdekodanheihhgilkjchcakm";
// Microsoft's update manifest for the extension (the URL admins put into
// Chrome's ExtensionInstallForcelist policy).
const UPDATE_URL = "https://outlook.office.com/owa/SmimeCrxUpdate.ashx";
const NATIVE_HOST = "com.microsoft.outlook.smime.chromenativeapp";

// Chrome extension ID: first 128 bits of SHA-256(public key), hex 0-f as a-p.
const extensionId = (publicKey) =>
  crypto
    .createHash("sha256")
    .update(publicKey)
    .digest("hex")
    .slice(0, 32)
    .replace(/./g, (c) => String.fromCharCode(97 + parseInt(c, 16)));

// Length-delimited fields of a protobuf message as [fieldNumber, bytes].
function protoFields(buf) {
  const fields = [];
  let i = 0;
  const varint = () => {
    let value = 0, shift = 0, b;
    do {
      b = buf[i++];
      value += (b & 0x7f) * 2 ** shift;
      shift += 7;
    } while (b & 0x80);
    return value;
  };
  while (i < buf.length) {
    const tag = varint();
    const type = tag % 8;
    if (type === 2) {
      const len = varint();
      fields.push([Math.floor(tag / 8), buf.subarray(i, i + len)]);
      i += len;
    } else if (type === 0) varint();
    else if (type === 1) i += 8;
    else if (type === 5) i += 4;
    else throw new Error(`Unsupported protobuf wire type ${type}`);
  }
  return fields;
}

function extractZip(zip, outDir) {
  const root = path.resolve(outDir);
  const eocd = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error("CRX archive is not a zip");
  // Walk the central directory: its sizes are authoritative even when local
  // headers defer them to data descriptors.
  let p = zip.readUInt32LE(eocd + 16);
  for (let n = zip.readUInt16LE(eocd + 10); n > 0; n--) {
    const method = zip.readUInt16LE(p + 10);
    const size = zip.readUInt32LE(p + 20);
    const nameLen = zip.readUInt16LE(p + 28);
    const local = zip.readUInt32LE(p + 42);
    const name = zip.toString("utf8", p + 46, p + 46 + nameLen);
    p += 46 + nameLen + zip.readUInt16LE(p + 30) + zip.readUInt16LE(p + 32);

    const target = path.resolve(root, name);
    if (!target.startsWith(root + path.sep)) throw new Error(`Unsafe path in CRX: ${name}`);
    if (name.endsWith("/")) {
      fs.mkdirSync(target, { recursive: true });
      continue;
    }
    if (method !== 0 && method !== 8) throw new Error(`Unsupported zip method ${method}`);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + size);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, method === 8 ? zlib.inflateRawSync(data) : data);
  }
}

// CRX3 = "Cr24", uint32 version, uint32 header length, CrxFileHeader
// (protobuf), zip. Verifies the publisher's signature, unpacks, and writes the
// publisher's public key into manifest.json as "key" so the unpacked extension
// keeps its store ID, which native hosts whitelist in allowed_origins.
function unpackCrx(crx, outDir, expectedId = SMIME_EXTENSION_ID) {
  if (crx.toString("latin1", 0, 4) !== "Cr24" || crx.readUInt32LE(4) !== 3) {
    throw new Error("Not a CRX3 file");
  }
  const headerEnd = 12 + crx.readUInt32LE(8);
  const header = protoFields(crx.subarray(12, headerEnd));
  const archive = crx.subarray(headerEnd);

  // sha256_with_rsa proofs (field 2) are { 1: public_key, 2: signature }.
  const proof = header
    .filter(([field]) => field === 2)
    .map(([, bytes]) => Object.fromEntries(protoFields(bytes)))
    .find((p) => p[1] && extensionId(p[1]) === expectedId);
  if (!proof) throw new Error(`CRX is not signed with the key of ${expectedId}`);

  const signedHeader = header.find(([field]) => field === 10000)?.[1] ?? Buffer.alloc(0);
  const headerLen = Buffer.alloc(4);
  headerLen.writeUInt32LE(signedHeader.length);
  const signedData = Buffer.concat([Buffer.from("CRX3 SignedData\0", "latin1"), headerLen, signedHeader, archive]);
  if (!crypto.verify("sha256", signedData, { key: proof[1], format: "der", type: "spki" }, proof[2])) {
    throw new Error("CRX signature is invalid");
  }

  extractZip(archive, outDir);
  const manifestPath = path.join(outDir, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8").replace(/^﻿/, ""));
  manifest.key = proof[1].toString("base64");
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  return manifest;
}

// Downloads and unpacks the extension into dir unless it is already there.
// ponytail: no update check; disabling S/MIME in the setup window deletes dir,
// so re-enabling fetches the latest version.
async function ensureExtension(dir) {
  if (fs.existsSync(path.join(dir, "manifest.json"))) return dir;
  // net.fetch goes through Chromium's network stack, so system proxies apply.
  const xml = await (await net.fetch(UPDATE_URL)).text();
  const url = /codebase="(https:\/\/[^"]+)"/.exec(xml)?.[1]?.replace(/&amp;/g, "&");
  if (!url) throw new Error("No download URL in Microsoft's update manifest");
  const res = await net.fetch(url);
  if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}`);
  const tmp = `${dir}.tmp`;
  fs.rmSync(tmp, { recursive: true, force: true });
  const { version } = unpackCrx(Buffer.from(await res.arrayBuffer()), tmp);
  fs.renameSync(tmp, dir);
  console.log(`[S/MIME] Installed Microsoft S/MIME extension ${version}`);
  return dir;
}

// The host manifest electron-chrome-extensions will use: the first one found in
// the Linux locations it searches, in its order. null if none.
const userHostDir = () => path.join(app.getPath("userData"), "NativeMessagingHosts");
function findNativeHost() {
  return [
    "/etc/opt/chrome/native-messaging-hosts",
    path.join(os.homedir(), ".config/google-chrome/NativeMessagingHosts"),
    userHostDir(),
  ]
    .map((dir) => path.join(dir, `${NATIVE_HOST}.json`))
    .find((file) => fs.existsSync(file)) ?? null;
}

const extensionDir = () => path.join(app.getPath("userData"), "smime-extension");

module.exports = {
  SMIME_EXTENSION_ID,
  NATIVE_HOST,
  unpackCrx,
  ensureExtension,
  findNativeHost,
  userHostDir,
  extensionDir,
};
