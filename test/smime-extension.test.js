// CRX3 unpacking for the S/MIME extension: builds a signed CRX in memory and
// checks signature verification, ID matching and the injected manifest key.
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");
const { unpackCrx } = require("../src/controller/smime-extension");

const varint = (n) => {
  const bytes = [];
  for (; n > 127; n = Math.floor(n / 128)) bytes.push((n & 127) | 128);
  return Buffer.from([...bytes, n]);
};
const field = (num, buf) => Buffer.concat([varint(num * 8 + 2), varint(buf.length), buf]);

// Single-entry zip with a deflated file.
function zip(name, content) {
  const data = Buffer.from(content), comp = zlib.deflateRawSync(data), n = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  local.writeUInt16LE(n.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(comp.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(n.length, 28);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(46 + n.length, 12);
  eocd.writeUInt32LE(30 + n.length + comp.length, 16);
  return Buffer.concat([local, n, comp, central, n, eocd]);
}

function crx(archive, privateKey, publicKey) {
  const signedHeader = field(1, crypto.randomBytes(16));
  const len = Buffer.alloc(4);
  len.writeUInt32LE(signedHeader.length);
  const sig = crypto.sign("sha256", Buffer.concat([Buffer.from("CRX3 SignedData\0"), len, signedHeader, archive]), privateKey);
  const header = Buffer.concat([field(2, Buffer.concat([field(1, publicKey), field(2, sig)])), field(10000, signedHeader)]);
  const prefix = Buffer.alloc(12);
  prefix.write("Cr24", 0, "latin1");
  prefix.writeUInt32LE(3, 4);
  prefix.writeUInt32LE(header.length, 8);
  return Buffer.concat([prefix, header, archive]);
}

test("unpackCrx verifies the signature and pins the extension ID via manifest key", () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const der = publicKey.export({ type: "spki", format: "der" });
  const id = crypto.createHash("sha256").update(der).digest("hex").slice(0, 32)
    .replace(/./g, (c) => "abcdefghijklmnop"[parseInt(c, 16)]);
  const archive = zip("manifest.json", '﻿{"name":"Grüße","version":"1.0"}');
  const out = () => fs.mkdtempSync(path.join(os.tmpdir(), "crx-"));

  const dir = out();
  const manifest = unpackCrx(crx(archive, privateKey, der), dir, id);
  assert.strictEqual(manifest.name, "Grüße");
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8")).key, der.toString("base64"));

  const tampered = crx(archive, privateKey, der);
  tampered[tampered.length - 30] ^= 1;
  assert.throws(() => unpackCrx(tampered, out(), id), /signature is invalid/);
  assert.throws(() => unpackCrx(crx(archive, privateKey, der), out()), /not signed with the key/);
});
