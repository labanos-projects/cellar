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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// one.com answers 429 to quick bursts: go gently, honour Retry-After, retry a few times.
async function get(path) {
  for (let attempt = 1; ; attempt++) {
    const r = await fetch(`${FROM}/${path}`);
    if (r.ok) return Buffer.from(await r.arrayBuffer());
    if ((r.status === 429 || r.status >= 500) && attempt < 6) {
      const wait = Math.min(Number(r.headers.get('retry-after')) * 1000 || 2000 * attempt, 30000);
      console.log(`maps: ${path} → HTTP ${r.status}, waiting ${Math.round(wait / 1000)} s`);
      await sleep(wait);
      continue;
    }
    throw new Error(`${path}: HTTP ${r.status}`);
  }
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

try {
  const manifestBuf = await get('manifest.json');
  const paths = [...svgPaths(JSON.parse(manifestBuf.toString('utf8')))];
  await mkdir(OUT, { recursive: true });
  let fetched = 0, kept = 0;
  for (const p of paths) {
    const dest = join(OUT, p);
    if (!force && await exists(dest)) { kept++; continue; }   // resume after an interrupted run
    const buf = await get(p);
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, buf);
    fetched++;
    await sleep(150);
  }
  await writeFile(join(OUT, 'manifest.json'), manifestBuf);   // last, so a half-done run isn't mistaken for a full one
  console.log(`maps: ${fetched} downloaded, ${kept} already there, + manifest.json from ${FROM}`);
} catch (e) {
  // Don't stop the app build over maps: the app works without them (the map screen just can't load).
  console.warn(`maps: could not get all maps (${e.message}). Building without them — run \`npm run maps\` again later to finish.`);
}
