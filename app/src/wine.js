import { h } from './dom.js';

export const STYLES = [
  ['red', 'Red'], ['white', 'White'], ['rose', 'Rosé'], ['sparkling', 'Sparkling'],
  ['orange', 'Orange'], ['dessert', 'Dessert'], ['fortified', 'Fortified'],
  ['whisky', 'Whisky'], ['other', 'Other'],
];
export const styleLabel = (s) => (STYLES.find(([k]) => k === s) || [s, s])[1];
export const SIZES = [[375, 'Half (37.5 cl)'], [750, 'Bottle (75 cl)'], [700, 'Spirits (70 cl)'], [1500, 'Magnum (1.5 l)'], [3000, 'Double magnum (3 l)']];
export const SPIRIT_SIZES = [[700, '70 cl'], [500, '50 cl'], [1000, '1 l'], [750, '75 cl'], [350, '35 cl'], [200, '20 cl'], [50, '5 cl (sample)']];
// The usual size (75 cl wine, 70 cl spirits) isn't worth printing.
export const sizeLabel = (ml, spirit = false) => ml === (spirit ? 700 : 750) ? '' : ml >= 1000 ? `${ml / 1000} l` : `${ml / 10} cl`;
export const vintageLabel = (v) => (Number(v) ? String(v) : 'NV');

// The coloured foil on a bottle neck — one per style.
export const capsule = (style) => h('span', { class: `capsule cap-${style || 'other'}`, 'aria-hidden': 'true' });

// Where this year falls in the drinking window.
export function windowStatus(v, year = new Date().getFullYear()) {
  const from = Number(v.drink_from) || null, until = Number(v.drink_until) || null;
  const pf = Number(v.peak_from) || null, pu = Number(v.peak_until) || null;
  if (!from && !until) return { key: 'unknown', text: 'No drinking window yet' };
  if (from && year < from) return { key: 'hold', text: `Keep until ${from}` };
  if (until && year > until) return { key: 'past', text: `Drink up — window closed ${until}` };
  if (pf && pu && year >= pf && year <= pu) return { key: 'peak', text: `At its peak, drink by ${until || pu}` };
  if (until && until - year <= 1) return { key: 'soon', text: `Drink by ${until}` };
  return { key: 'ready', text: until ? `Ready, drink by ${until}` : `Ready since ${from}` };
}

// Small timeline: the window (and peak) as a band, this year as a tick.
export function windowBand(v, year = new Date().getFullYear()) {
  const from = Number(v.drink_from) || null, until = Number(v.drink_until) || null;
  const st = windowStatus(v, year);
  if (!from && !until) return h('div', { class: 'band is-empty' }, h('span', { class: 'band-text' }, st.text));
  const lo = Math.min(from || until, year) - 1;
  const hi = Math.max(until || from + 10, year) + 1;
  const pct = (y) => `${((y - lo) / (hi - lo)) * 100}%`;
  const a = from || lo, b = until || hi;
  const pf = Number(v.peak_from) || null, pu = Number(v.peak_until) || null;
  return h('div', { class: `band is-${st.key}`, title: st.text },
    h('div', { class: 'band-track' },
      h('span', { class: 'band-window', style: { left: pct(a), width: `calc(${pct(b)} - ${pct(a)})` } }),
      pf && pu ? h('span', { class: 'band-peak', style: { left: pct(pf), width: `calc(${pct(pu)} - ${pct(pf)})` } }) : null,
      h('span', { class: 'band-now', style: { left: pct(year) } })),
    h('span', { class: 'band-text' }, st.text));
}

export function money(amount, currency) {
  if (amount === null || amount === undefined || amount === '') return '';
  const n = Number(amount);
  try { return new Intl.NumberFormat('da-DK', { style: 'currency', currency: currency || 'DKK', maximumFractionDigits: 0 }).format(n); }
  catch { return `${n.toFixed(0)} ${currency || ''}`.trim(); }
}

export function origin(w) {
  return [w.appellation || w.region, w.country].filter(Boolean).join(', ');
}

// ── Whisky (kind = 'spirit') ─────────────────────────────────────────────
// The wine row is the expression (distillery = producer), the vintage row one release of it:
// vintage = distilled year (0 = unknown), plus bottled_year, age_years, alcohol_pct, cask, cask_no, edition.
export const isSpirit = (r) => r?.kind === 'spirit' || r?.style === 'whisky';
export const SPIRIT_TYPES = ['Single malt', 'Blended malt', 'Blended', 'Grain', 'Single grain', 'Rye', 'Single pot still', 'Bourbon'];
const num = (n) => String(Number(n)).replace('.', ',');

// What sits where a wine shows its vintage: the age, else the distilled year, else NAS.
export function releaseLabel(r) {
  if (Number(r.age_years)) return `${num(r.age_years)} yo`;
  if (Number(r.vintage)) return String(r.vintage);
  return 'NAS';
}

// "Distilled 2007 · bottled 2019"
export function releaseYears(r) {
  const d = Number(r.vintage), b = Number(r.bottled_year);
  return [d ? `Distilled ${d}` : null, b ? `${d ? 'bottled' : 'Bottled'} ${b}` : null].filter(Boolean).join(' · ');
}

export const abvLabel = (r) => (Number(r.alcohol_pct) ? `${num(r.alcohol_pct)}%` : '');

// One meta line for lists: type, bottler (if not the distillery), region/country, strength.
export function spiritMeta(r) {
  return [r.bottler, r.region || r.country, abvLabel(r)].filter(Boolean).join(' · ');
}
