// Copies the region maps that are live on labanos.dk into public/maps, so a local or iOS build
// has them without the Python map toolchain (tools/maps). CI still builds them from source.
// Skips the download if public/maps/manifest.json already exists (pass --force to refresh).
//
//   node scripts/fetch-maps.mjs [--force] [--from https://labanos.dk/cellar/app/maps]
import { mkdir, writeFile, access } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const force = args.includes('--force');
const fromIdx = args.indexOf('--from');
const FROM = (fromIdx >= 0 ? args[fromIdx + 1] : 'https://labanos.dk/cellar/app/maps').replace(/\/$/, '');
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'maps');

const exists = (p) => access(p).then(() => true, () => false);

if (!force && await exists(join(OUT, 'manifest.json'))) {
  console.log('maps: public/maps already there (use --force to refresh)');
  process.exit(0);
}

async function get(path) {
  const r = await fetch(`${FROM}/${path}`);
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}

// Every map file is named by an "svg" field somewhere in the manifest.
function svgPaths(node, found = new Set()) {
  if (Array.isArray(node)) node.forEach((n) => svgPaths(n, found));
  else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (k === 'svg' && typeof v === 'string' && /^[a-z0-9/_-]+\.svg$/i.test(v)) found.add(v);
      else svgPaths(v, found);
    }
  }
  return found;
}

const manifestBuf = await get('manifest.json');
const paths = [...svgPaths(JSON.parse(manifestBuf.toString('utf8')))];
await mkdir(OUT, { recursive: true });
let n = 0;
for (const p of paths) {
  const buf = await get(p);
  await mkdir(dirname(join(OUT, p)), { recursive: true });
  await writeFile(join(OUT, p), buf);
  n++;
}
await writeFile(join(OUT, 'manifest.json'), manifestBuf);   // last, so a half-done run isn't mistaken for a full one
console.log(`maps: ${n} maps + manifest.json from ${FROM}`);
