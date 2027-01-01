import fs from 'node:fs/promises';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';

// Limits apply to the expanded snapshot, including all sources in one deployment.
const maxFiles = 10000;
const maxBytes = 100 * 1024 * 1024;
const maxRatio = 100;
const safe = name => {
  if (!name || name.includes('\0') || name.includes('\\') || name.startsWith('/') ||
      /^[a-z]:/i.test(name) || name.split('/').some(p => p === '.' || p === '..')) {
    throw Error('unsafe asset path');
  }
  return name;
};
export async function readSiteAsset(root, budget) {
  const entries = [];
  const add = (name, data, compressed = data.length) => {
    safe(name);
    if (++budget.count > maxFiles || (budget.bytes += data.length) > maxBytes ||
        (data.length && data.length > Math.max(1, compressed) * maxRatio)) {
      throw Error('asset limit exceeded');
    }
    entries.push([name, data]);
  };
  const stat = await fs.lstat(root);
  if (stat.isSymbolicLink()) throw Error('asset link');
  if (stat.isDirectory()) {
    const visit = async (dir, prefix = '') => {
      for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
        const name = safe(prefix + entry.name);
        const file = path.join(dir, entry.name);
        if (entry.isSymbolicLink()) throw Error('asset link');
        if (entry.isDirectory()) await visit(file, name + '/');
        else if (entry.isFile()) {
          const s = await fs.lstat(file);
          if (s.size > maxBytes - budget.bytes) throw Error('asset limit exceeded');
          add(name, await fs.readFile(file));
        }
        else throw Error('invalid asset');
      }
    };
    await visit(root);
    return entries;
  }
  if (!stat.isFile() || stat.size > maxBytes) throw Error('invalid archive');
  const zip = await fs.readFile(root);
  let eocd = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 65557); i--) {
    if (zip.readUInt32LE(i) === 0x06054b50 && i + 22 + zip.readUInt16LE(i + 20) === zip.length) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0 || zip.readUInt16LE(eocd + 4) || zip.readUInt16LE(eocd + 6)) throw Error('invalid archive');
  const count = zip.readUInt16LE(eocd + 10);
  const size = zip.readUInt32LE(eocd + 12);
  const offset = zip.readUInt32LE(eocd + 16);
  if (count !== zip.readUInt16LE(eocd + 8) || count > maxFiles || offset + size !== eocd) throw Error('invalid archive');
  let pos = offset;
  for (let i = 0; i < count; i++) {
    if (pos + 46 > eocd || zip.readUInt32LE(pos) !== 0x02014b50) throw Error('invalid archive');
    const flags = zip.readUInt16LE(pos + 8);
    const method = zip.readUInt16LE(pos + 10);
    const compressed = zip.readUInt32LE(pos + 20);
    const length = zip.readUInt32LE(pos + 24);
    const n = zip.readUInt16LE(pos + 28);
    const extra = zip.readUInt16LE(pos + 30);
    const comment = zip.readUInt16LE(pos + 32);
    const attrs = zip.readUInt32LE(pos + 38);
    const local = zip.readUInt32LE(pos + 42);
    if (pos + 46 + n + extra + comment > eocd || flags & 1 || ![0, 8].includes(method) ||
        ((attrs >>> 16) & 0xf000) === 0xa000) throw Error('invalid archive');
    const name = zip.subarray(pos + 46, pos + 46 + n).toString('utf8');
    safe(name.endsWith('/') ? name.slice(0, -1) : name);
    if (local + 30 > offset || zip.readUInt32LE(local) !== 0x04034b50 ||
        zip.readUInt16LE(local + 6) !== flags || zip.readUInt16LE(local + 8) !== method) {
      throw Error('invalid archive');
    }
    const ln = zip.readUInt16LE(local + 26);
    const le = zip.readUInt16LE(local + 28);
    const start = local + 30 + ln + le;
    if (start + compressed > offset ||
        !zip.subarray(local + 30, local + 30 + ln).equals(zip.subarray(pos + 46, pos + 46 + n))) {
      throw Error('invalid archive');
    }
    if (!name.endsWith('/')) {
      if (length > maxBytes - budget.bytes || length > Math.max(1, compressed) * maxRatio) throw Error('asset limit exceeded');
      const input = zip.subarray(start, start + compressed);
      const data = method === 0 ? input : inflateRawSync(input, { maxOutputLength: Math.max(1, length) });
      if (data.length !== length) throw Error('invalid archive');
      add(name, data, compressed);
    }
    pos += 46 + n + extra + comment;
  }
  if (pos !== eocd) throw Error('invalid archive');
  return entries;
}
export function safeSitePath(name) {
  return safe(name);
}
