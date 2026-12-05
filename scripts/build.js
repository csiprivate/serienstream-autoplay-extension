'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');

const RUNTIME_FILES = [
  'background.js',
  'LICENSE',
  'shared/defaults.js',
  'content/host.js',
  'content/player_frame.js',
  'popup/popup.html',
  'popup/popup.css',
  'popup/popup.js',
  'icons/icon16.png',
  'icons/icon48.png',
  'icons/icon128.png'
];

// Precompute CRC-32 lookup table
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosTimeDate(date) {
  const year = Math.max(1980, date.getUTCFullYear());
  const dosTime =
    ((date.getUTCHours() & 0x1f) << 11) |
    ((date.getUTCMinutes() & 0x3f) << 5) |
    ((date.getUTCSeconds() >> 1) & 0x1f);
  const dosDate =
    (((year - 1980) & 0x7f) << 9) |
    (((date.getUTCMonth() + 1) & 0x0f) << 5) |
    (date.getUTCDate() & 0x1f);
  return { dosTime, dosDate };
}

function writeZip(entries, outputPath) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    // Enforce POSIX forward slashes in every archive entry
    const normalizedName = entry.name.replace(/\\/g, '/');
    const nameBuf = Buffer.from(normalizedName, 'utf8');
    const rawData = entry.data;
    const compressedData = zlib.deflateRawSync(rawData, { level: 9 });
    const useDeflate = compressedData.length < rawData.length;
    const payload = useDeflate ? compressedData : rawData;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(rawData);
    const { dosTime, dosDate } = toDosTimeDate(entry.mtime || new Date());

    // Local file header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(rawData.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, payload);

    // Central directory header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(rawData.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralSize = centralParts.reduce((sum, b) => sum + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, Buffer.concat([...localParts, ...centralParts, eocd]));
}

function readJson(relPath) {
  const fullPath = path.join(ROOT, relPath);
  return JSON.parse(fs.readFileSync(fullPath, 'utf8'));
}

function buildTarget(targetName, manifestRelPath, archiveName) {
  const stageDir = path.join(DIST, targetName);
  fs.rmSync(stageDir, { recursive: true, force: true });
  fs.mkdirSync(stageDir, { recursive: true });

  const entries = [];
  const manifestSrc = path.join(ROOT, manifestRelPath);
  const manifestBuf = fs.readFileSync(manifestSrc);
  fs.writeFileSync(path.join(stageDir, 'manifest.json'), manifestBuf);
  entries.push({
    name: 'manifest.json',
    data: manifestBuf,
    mtime: fs.statSync(manifestSrc).mtime
  });

  for (const relPath of RUNTIME_FILES) {
    const src = path.join(ROOT, relPath);
    if (!fs.existsSync(src)) {
      throw new Error(`Missing required runtime file: ${relPath}`);
    }
    const dest = path.join(stageDir, relPath);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const data = fs.readFileSync(src);
    fs.writeFileSync(dest, data);
    entries.push({
      name: relPath.replace(/\\/g, '/'),
      data,
      mtime: fs.statSync(src).mtime
    });
  }

  const archivePath = path.join(DIST, archiveName);
  writeZip(entries, archivePath);
  console.log(`Built ${path.relative(ROOT, archivePath)} (${entries.length} files)`);
}

function main() {
  const pkg = readJson('package.json');
  const chromeManifest = readJson('manifest.json');
  const firefoxManifest = readJson('manifest.firefox.json');

  if (pkg.version !== chromeManifest.version || pkg.version !== firefoxManifest.version) {
    throw new Error(
      `Version mismatch: package.json=${pkg.version}, manifest.json=${chromeManifest.version}, manifest.firefox.json=${firefoxManifest.version}`
    );
  }

  const version = pkg.version;
  fs.mkdirSync(DIST, { recursive: true });

  buildTarget('chrome', 'manifest.json', `serienstream-autoplay-chrome-v${version}.zip`);
  buildTarget('firefox', 'manifest.firefox.json', `serienstream-autoplay-firefox-v${version}.xpi`);
}

main();
