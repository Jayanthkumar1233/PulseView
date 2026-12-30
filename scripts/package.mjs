// Checks dist and writes release/pulseview-<version>.zip, ready for the Chrome Web Store. Run: npm run package
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';

const dist = new URL('../dist/', import.meta.url);
const read = (path) => readFileSync(new URL(path, dist));
const manifest = JSON.parse(read('manifest.json'));
const files = readdirSync(dist, { recursive: true, withFileTypes: true }).filter((f) => f.isFile())
  .map((f) => relative(fileURLToPath(dist), join(f.parentPath, f.name)).replaceAll('\\', '/')).sort();

const problems = [];
const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version;
if (manifest.version !== version) problems.push(`manifest is ${manifest.version}, package.json is ${version}`);
const named = [manifest.background.service_worker, manifest.devtools_page, manifest.side_panel.default_path, manifest.action.default_popup, ...Object.values(manifest.icons)];
for (const html of files.filter((f) => f.endsWith('.html'))) {
  for (const [, ref] of read(html).toString().matchAll(/(?:src|href)="\.?\/?([^"]+)"/g)) {
    if (/^https?:/.test(ref)) problems.push(`${html} loads remote code: ${ref}`); else named.push(ref);
  }
}
for (const f of named) if (!files.includes(f)) problems.push(`missing ${f}`);
if (!read('assets/panel.js').includes('__pv_a')) problems.push('the page hook lost its function names (is minify on?)');
if (problems.length) { console.error(`Not packaged:\n- ${problems.join('\n- ')}`); process.exit(1); }

const locals = [], central = [];
let offset = 0;
for (const name of files) {
  const data = read(name), packed = deflateRawSync(data, { level: 9 }), path = Buffer.from(name);
  const common = Buffer.alloc(26); // version, flags, method, time, date, crc, sizes, name length, extra length
  common.writeUInt16LE(20, 0); common.writeUInt16LE(0x0800, 2); common.writeUInt16LE(8, 4); common.writeUInt16LE(0x21, 8);
  common.writeUInt32LE(crc32(data), 10); common.writeUInt32LE(packed.length, 14); common.writeUInt32LE(data.length, 18); common.writeUInt16LE(path.length, 22);
  locals.push(Buffer.from('PK\x03\x04', 'latin1'), common, path, packed);
  const tail = Buffer.alloc(14);
  tail.writeUInt32LE(offset, 10);
  central.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), common, tail, path);
  offset += 30 + path.length + packed.length;
}
const directory = Buffer.concat(central);
const end = Buffer.alloc(22);
end.write('PK\x05\x06', 'latin1');
end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);

const release = new URL('../release/', import.meta.url);
if (!existsSync(release)) mkdirSync(release);
const zip = Buffer.concat([...locals, directory, end]);
writeFileSync(new URL(`pulseview-${version}.zip`, release), zip);
console.log(`release/pulseview-${version}.zip: ${files.length} files, ${(zip.length / 1000).toFixed(0)} kB`);
