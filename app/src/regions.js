import { t } from './i18n.js';

// Where a wine sits on the region maps (public/maps/manifest.json, built by tools/maps/build.py).
//
//   const m = await mapManifest();
//   placeOf(row, m)  → { country: 'fr', region: 'burgundy', sub: 'cote-de-nuits' }  (any of them may be null)
//
// The cellar's origin fields are free text from scans ("Bourgogne", "Burgundy", "Gevrey-Chambertin AOC" …),
// so every country, region and sub-region in the manifest has aliases. Matching ignores accents and case,
// drops words like DOC/DOCG/AOC, and an alias matches the start of the text; the longest match wins.
// A sub-region is looked for in the sub-region, appellation and region fields (in that order), so a wine
// filed as region "Bordeaux" + appellation "Pauillac" still lands in the Médoc. When the region field names a
// region, only that region's sub-regions count.
// Whisky maps also list distilleries (`producers`): when the origin fields don't name the region or sub-area,
// the producer (= distillery) decides — Talisker → Islands / Skye. The region field still wins when it's set.
// Countries have a `kind` (wine maps when missing); counts only look at maps of the kind being shown.

let cached;
export function mapManifest() {
  // Relative URL: works at labanos.dk/cellar/app/, in dev and inside Capacitor.
  cached ||= fetch('maps/manifest.json').then((r) => {
    if (!r.ok) throw new Error(t('Could not load the maps.'));
    return r.json();
  }).then(index).catch((e) => { cached = null; throw e; });
  return cached;
}

const svgCache = new Map();
export function mapSvg(path) {
  if (!svgCache.has(path)) {
    svgCache.set(path, fetch(`maps/${path}`).then((r) => {
      if (!r.ok) throw new Error(t('Could not load the map.'));
      return r.text();
    }).catch((e) => { svgCache.delete(path); throw e; }));
  }
  return svgCache.get(path);
}

const NOISE = /\b(docg|doca|doq|doc|do|dop|aoc|aop|ac|igt|igp|vdp|vdt|dao|vqprd)\b/g;
export function norm(s) {
  return String(s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/œ/g, 'oe').replace(/[’'`\-_/.,()]/g, ' ').replace(NOISE, ' ').replace(/\s+/g, ' ').trim();
}

// Adds lookup tables to the manifest: alias → place, longest aliases first.
function index(m) {
  for (const c of m.countries) {
    c.keys = (c.aliases || [c.name]).map(norm);
    c.kind ||= 'wine';
    c.regionAliases = [];
    c.subAliases = [];
    c.regionProducers = [];
    c.subProducers = [];
    for (const r of c.regions) {
      for (const a of [r.name, ...(r.aliases || [])]) c.regionAliases.push([norm(a), r.id]);
      for (const a of r.producers || []) c.regionProducers.push([producerKey(a), r.id]);
      for (const s of r.sub || []) {
        for (const a of [s.name, ...(s.aliases || [])]) c.subAliases.push([norm(a), r.id, s.id]);
        for (const a of s.producers || []) c.subProducers.push([producerKey(a), r.id, s.id]);
      }
    }
    const byLength = (a, b) => b[0].length - a[0].length;
    for (const list of [c.regionAliases, c.subAliases, c.regionProducers, c.subProducers]) list.sort(byLength);
  }
  return m;
}

const producerKey = (s) => norm(s).replace(/^the /, '');

const starts = (text, alias) => alias && (text === alias || text.startsWith(`${alias} `));

export function countryOf(name, m) {
  const t = norm(name);
  return t ? m.countries.find((c) => c.keys.includes(t)) || null : null;
}

export function placeOf(row, m) {
  const c = countryOf(row.country, m);
  if (!c) return { country: null, region: null, sub: null };
  // The region field decides the region when it names one; sub-regions are then only looked for inside it
  // (so "Abruzzo" + "Montepulciano d'Abruzzo" stays in Abruzzo rather than Tuscany's Montepulciano).
  const r0 = norm(row.region);
  const named = r0 && c.regionAliases.find(([a]) => starts(r0, a))?.[1];
  const fields = [row.subregion, row.appellation, row.region].map(norm).filter(Boolean);
  const prod = producerKey(row.producer_name);
  const subByProducer = (rid) => prod && c.subProducers.find(([a, r]) => (!rid || r === rid) && starts(prod, a));
  for (const t of fields) {
    const hit = c.subAliases.find(([a, rid]) => (!named || rid === named) && starts(t, a));
    if (hit) return { country: c.id, region: hit[1], sub: hit[2] };
  }
  if (named) return { country: c.id, region: named, sub: subByProducer(named)?.[2] || null };
  for (const t of fields) {
    const hit = c.regionAliases.find(([a]) => starts(t, a));
    if (hit) return { country: c.id, region: hit[1], sub: subByProducer(hit[1])?.[2] || null };
  }
  const sub = subByProducer(null);
  if (sub) return { country: c.id, region: sub[1], sub: sub[2] };
  const reg = prod && c.regionProducers.find(([a]) => starts(prod, a));
  if (reg) return { country: c.id, region: reg[1], sub: null };
  return { country: c.id, region: null, sub: null };
}

// Bottle counts per place, plus the rows behind them (for the list under the map).
//   counts.country[cc], counts.region[cc/region], counts.sub[cc/region/sub]  → { bottles, rows }
//   counts.other  → rows whose country has no map yet (of this kind)
export function countPlaces(rows, m, kind = 'wine') {
  m = { ...m, countries: m.countries.filter((c) => c.kind === kind) };
  const out = { country: {}, region: {}, sub: {}, other: [] };
  const add = (bucket, key, r) => {
    const e = (bucket[key] ||= { bottles: 0, rows: [] });
    e.bottles += Number(r.bottles) || 0;
    e.rows.push(r);
  };
  for (const r of rows) {
    const p = placeOf(r, m);
    if (!p.country) { out.other.push(r); continue; }
    add(out.country, p.country, r);
    if (p.region) add(out.region, `${p.country}/${p.region}`, r);
    if (p.sub) add(out.sub, `${p.country}/${p.region}/${p.sub}`, r);
  }
  return out;
}
