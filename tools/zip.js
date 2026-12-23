// zip.js: packs Hubble: npm run zip
//   dist/hubble-<version>.zip   for the Chrome Web Store: only the extension
//   dist/Hubble.zip             to hand to someone: with instructions, licence and privacy
// Writes the zip format directly, so it needs no extra packages.

import path from 'node:path';
import zlib from 'node:zlib';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';

const home = path.resolve(import.meta.dirname, '..');
const root = path.join(home, 'extension');
const { version } = JSON.parse(readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const extension = readdirSync(root, { recursive: true, withFileTypes: true }).filter((f) => f.isFile())
  .map((f) => path.relative(root, path.join(f.parentPath, f.name)).split(path.sep).join('/')).sort()
  .map((name) => [name, readFileSync(path.join(root, name))]);
const plain = (name) => Buffer.from(readFileSync(path.join(home, name), 'utf8').replace(/^# /gm, '').replace(/\*\*/g, ''));

const u16 = (...n) => { const b = Buffer.alloc(n.length * 2); n.forEach((v, i) => b.writeUInt16LE(v, i * 2)); return b; };
const u32 = (...n) => { const b = Buffer.alloc(n.length * 4); n.forEach((v, i) => b.writeUInt32LE(v >>> 0, i * 4)); return b; };
const DATE = ((2026 - 1980) << 9) | (1 << 5) | 1; // a fixed date, so the same files always give the same zip

function zip(target, files) {
  const body = [];
  const index = [];
  let offset = 0;
  for (const [name, data] of files) {
    const packed = zlib.deflateRawSync(data, { level: 9 });
    const label = Buffer.from(name, 'utf8');
    const head = Buffer.concat([u16(20, 0x0800, 8, 0, DATE), u32(zlib.crc32(data), packed.length, data.length), u16(label.length, 0)]);
    body.push(u32(0x04034b50), head, label, packed);
    index.push(u32(0x02014b50), u16(20), head, u16(0, 0, 0), u32(0, offset), label);
    offset += 4 + head.length + label.length + packed.length;
  }
  const list = Buffer.concat(index);
  const end = Buffer.concat([u32(0x06054b50), u16(0, 0, files.length, files.length), u32(list.length, offset), u16(0)]);
  writeFileSync(target, Buffer.concat([...body, list, end]));
  console.log(target + ', ' + files.length + ' files');
}

const out = path.join(home, 'dist');
mkdirSync(out, { recursive: true });
zip(path.join(out, 'hubble-' + version + '.zip'), extension);
zip(path.join(out, 'Hubble.zip'), [
  ['Hubble/Install.txt', plain('Install.txt')], ['Hubble/Licence.txt', plain('LICENSE')], ['Hubble/Privacy.txt', plain('PRIVACY.md')],
  ...extension.map(([name, data]) => ['Hubble/extension/' + name, data]),
]);
