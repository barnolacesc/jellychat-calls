import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { assertSafeArchivePath, assertSafeFilePath } from "./security.mjs";

const DEFAULT_EPOCH_MS = Date.UTC(2026, 0, 1, 0, 0, 0);
const MAX_ENTRIES = 2048;
const MAX_UNCOMPRESSED_BYTES = 256 * 1024 * 1024;
const MAX_ENTRY_BYTES = 64 * 1024 * 1024;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosDateTime(timestampInput) {
  let ms = DEFAULT_EPOCH_MS;
  if (typeof timestampInput === "number" && Number.isFinite(timestampInput)) {
    ms = timestampInput;
  } else if (typeof timestampInput === "string" && timestampInput.trim()) {
    const parsed = Date.parse(timestampInput);
    if (!Number.isFinite(parsed)) {
      throw new Error(`Invalid timestamp for deterministic ZIP: ${timestampInput}`);
    }
    ms = parsed;
  } else if (process.env.SOURCE_DATE_EPOCH && /^\d+$/.test(process.env.SOURCE_DATE_EPOCH)) {
    ms = Number(process.env.SOURCE_DATE_EPOCH) * 1000;
  }

  const d = new Date(ms);
  const year = Math.min(2107, Math.max(1980, d.getUTCFullYear()));
  const month = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const hours = d.getUTCHours();
  const minutes = d.getUTCMinutes();
  const seconds = d.getUTCSeconds();

  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | ((seconds >> 1) & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

export function createDeterministicZip({ entries, timestamp }) {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new Error("Cannot create an empty ZIP archive.");
  }

  const { dosTime, dosDate } = toDosDateTime(timestamp);
  const seenLower = new Set();
  const normalized = entries.map((entry) => {
    const safeName = assertSafeArchivePath(entry.name);
    const lower = safeName.toLowerCase();
    if (seenLower.has(lower)) {
      throw new Error(`Duplicate or case-colliding archive entry: ${safeName}`);
    }
    seenLower.add(lower);

    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data ?? "", "utf8");
    const mode = entry.executable ? 0o100755 : 0o100644;
    return { name: safeName, data, mode };
  });

  normalized.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const item of normalized) {
    const nameBytes = Buffer.from(item.name, "utf8");
    const uncompressedSize = item.data.length;
    const crc = crc32(item.data);

    const deflated = zlib.deflateRawSync(item.data, { level: 9 });
    const useDeflate = deflated.length < uncompressedSize;
    const method = useDeflate ? 8 : 0;
    const payload = useDeflate ? deflated : item.data;

    const localHeader = Buffer.alloc(30 + nameBytes.length);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(uncompressedSize, 22);
    localHeader.writeUInt16LE(nameBytes.length, 26);
    localHeader.writeUInt16LE(0, 28);
    nameBytes.copy(localHeader, 30);

    const centralHeader = Buffer.alloc(46 + nameBytes.length);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE((3 << 8) | 20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(uncompressedSize, 24);
    centralHeader.writeUInt16LE(nameBytes.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE((item.mode << 16) >>> 0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    nameBytes.copy(centralHeader, 46);

    localParts.push(localHeader, payload);
    centralParts.push(centralHeader);
    offset += localHeader.length + payload.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(normalized.length, 8);
  eocd.writeUInt16LE(normalized.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function findEocdOffset(buf) {
  const minOffset = Math.max(0, buf.length - (22 + 65535));
  for (let pos = buf.length - 22; pos >= minOffset; pos -= 1) {
    if (buf.readUInt32LE(pos) === 0x06054b50) {
      const commentLen = buf.readUInt16LE(pos + 20);
      if (pos + 22 + commentLen === buf.length) {
        return pos;
      }
    }
  }
  throw new Error("Invalid ZIP archive: End of Central Directory record not found.");
}

export function readZipEntries(zipBuffer, options = {}) {
  const {
    maxEntries = MAX_ENTRIES,
    maxUncompressedBytes = MAX_UNCOMPRESSED_BYTES,
    maxEntryBytes = MAX_ENTRY_BYTES
  } = options;

  if (!Buffer.isBuffer(zipBuffer) || zipBuffer.length < 22) {
    throw new Error("Invalid ZIP archive buffer.");
  }

  const eocdOffset = findEocdOffset(zipBuffer);
  const entryCount = zipBuffer.readUInt16LE(eocdOffset + 10);
  const cdSize = zipBuffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = zipBuffer.readUInt32LE(eocdOffset + 16);

  if (entryCount > maxEntries) {
    throw new Error(`ZIP archive exceeds max entry limit (${entryCount} > ${maxEntries}).`);
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw new Error("Invalid ZIP central directory bounds.");
  }

  let cursor = cdOffset;
  let totalUncompressed = 0;
  const seenLower = new Set();
  const result = [];

  for (let i = 0; i < entryCount; i += 1) {
    if (cursor + 46 > cdOffset + cdSize || zipBuffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error(`Corrupt ZIP central directory entry at index ${i}.`);
    }

    const method = zipBuffer.readUInt16LE(cursor + 10);
    const expectedCrc = zipBuffer.readUInt32LE(cursor + 16);
    const compressedSize = zipBuffer.readUInt32LE(cursor + 20);
    const uncompressedSize = zipBuffer.readUInt32LE(cursor + 24);
    const nameLen = zipBuffer.readUInt16LE(cursor + 28);
    const extraLen = zipBuffer.readUInt16LE(cursor + 30);
    const commentLen = zipBuffer.readUInt16LE(cursor + 32);
    const extAttrs = zipBuffer.readUInt32LE(cursor + 38);
    const localOffset = zipBuffer.readUInt32LE(cursor + 42);

    const nameEnd = cursor + 46 + nameLen;
    if (nameEnd + extraLen + commentLen > cdOffset + cdSize) {
      throw new Error(`Truncated ZIP central directory header at index ${i}.`);
    }

    const rawName = zipBuffer.subarray(cursor + 46, nameEnd).toString("utf8");
    const unixMode = (extAttrs >>> 16) & 0o170000;
    if (unixMode === 0o120000) {
      throw new Error(`Rejected symlink entry in ZIP archive: ${rawName}`);
    }

    const safeName = assertSafeArchivePath(rawName);
    const lower = safeName.toLowerCase();
    if (seenLower.has(lower)) {
      throw new Error(`Duplicate or case-colliding ZIP entry rejected: ${safeName}`);
    }
    seenLower.add(lower);

    if (uncompressedSize > maxEntryBytes) {
      throw new Error(`ZIP entry "${safeName}" exceeds max entry size (${uncompressedSize} bytes).`);
    }
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > maxUncompressedBytes) {
      throw new Error("ZIP archive exceeds total uncompressed size limit.");
    }

    if (localOffset + 30 > cdOffset || zipBuffer.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error(`Invalid ZIP local file header for "${safeName}".`);
    }
    const localNameLen = zipBuffer.readUInt16LE(localOffset + 26);
    const localExtraLen = zipBuffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > cdOffset) {
      throw new Error(`Truncated ZIP payload for "${safeName}".`);
    }

    const compressedSlice = zipBuffer.subarray(dataStart, dataEnd);
    let data;
    if (method === 0) {
      data = Buffer.from(compressedSlice);
    } else if (method === 8) {
      data = zlib.inflateRawSync(compressedSlice, { maxOutputLength: maxEntryBytes });
    } else {
      throw new Error(`Unsupported ZIP compression method ${method} for "${safeName}".`);
    }

    if (data.length !== uncompressedSize) {
      throw new Error(`Size mismatch for ZIP entry "${safeName}" (expected ${uncompressedSize}, got ${data.length}).`);
    }
    const actualCrc = crc32(data);
    if (actualCrc !== expectedCrc) {
      throw new Error(`CRC-32 mismatch for ZIP entry "${safeName}".`);
    }

    result.push({ name: safeName, data, crc32: actualCrc, size: data.length });
    cursor = nameEnd + extraLen + commentLen;
  }

  return result;
}

export function extractZipSafely(zipBuffer, destDir) {
  const entries = readZipEntries(zipBuffer);
  const resolvedDest = path.resolve(destDir);
  fs.mkdirSync(resolvedDest, { recursive: true });

  const written = [];
  for (const entry of entries) {
    const targetPath = assertSafeFilePath(entry.name, resolvedDest, "archive entry");
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, entry.data);
    written.push(entry.name);
  }
  return written;
}
