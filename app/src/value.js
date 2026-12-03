import { h } from './dom.js';
import { money } from './wine.js';
import './value.css';

// Cellar value (flag 'value'): how each value was reached, in words people use.
export const METHOD = {
  shop: 'Shop prices',
  retail: 'Shop price, looked up',
  retail_other_vintage: 'Another vintage’s price',
  auction: 'Auction results',
  comparable: 'Similar wines',
  paid: 'What you paid',
};
// Order on the breakdown: firmest first.
export const METHOD_ORDER = ['shop', 'retail', 'auction', 'retail_other_vintage', 'comparable', 'paid'];
export const CONFIDENCE = { high: 'Solid', medium: 'Fair estimate', low: 'Rough estimate' };

// 112.500 kr → "112.500 kr"; ranges in thousands once they get big ("95k–130k").
export const kr = (n) => money(Math.round(n), 'DKK');
export function range(low, high) {
  if (low === null || low === undefined || high === null || high === undefined || Math.round(low) === Math.round(high)) return '';
  const k = (n) => (n >= 10000 ? `${Math.round(n / 1000)}k` : String(Math.round(n)));
  return `${k(low)}–${k(high)} kr`;
}

// "Value" summary for Insights: total, range, how much of it rests on what.
export function valueCard(t) {
  if (!t || !t.bottles) return null;
  const unvalued = t.bottles - t.valued;
  const parts = METHOD_ORDER.filter((m) => t.by_method?.[m]).map((m) => ({ m, ...t.by_method[m] }));
  const pct = (v) => (t.value ? Math.round((v / t.value) * 100) : 0);
  return h('section', { class: 'val-card', 'aria-label': 'Estimated value' },
    h('small', {}, 'Estimated value'),
    h('strong', { class: 'val-hero' }, t.valued ? `≈ ${kr(t.value)}` : '—'),
    h('small', {}, [range(t.low, t.high) && `range ${range(t.low, t.high)}`,
      unvalued ? `${t.valued} of ${t.bottles} bottles valued` : `all ${t.bottles} bottles valued`].filter(Boolean).join(' · ')),
    // What the total rests on: folded away by default, one tap to open.
    parts.length ? h('details', { class: 'val-more' },
      h('summary', {}, 'What it rests on'),
      h('ul', { class: 'val-parts' }, parts.map((p) => h('li', {},
        h('span', {}, METHOD[p.m]),
        h('span', { class: 'val-pct' }, `${pct(p.value)}%`),
        h('small', {}, `${p.bottles} bottle${p.bottles === 1 ? '' : 's'}`))))) : null,
    unvalued ? h('p', { class: 'hint' }, `${unvalued} bottle${unvalued === 1 ? ' has' : 's have'} no shop price or estimate yet and ${unvalued === 1 ? 'isn’t' : 'aren’t'} counted.`) : null);
}

// One line on the wine page, under the price block: "Value ≈ 450 kr (310–525 kr) · Fair estimate".
export function valueLine(r) {
  const v = r?.value;
  if (!v) return null;
  const links = (v.sources || []).slice(0, 3);
  return h('div', { class: 'val-line' },
    h('p', {},
      h('span', {}, 'Value '), h('strong', {}, `≈ ${kr(v.value)}`),
      range(v.low, v.high) ? h('span', { class: 'val-range' }, ` (${range(v.low, v.high)})`) : null,
      h('small', {}, ` · ${METHOD[v.method] || v.method} · ${CONFIDENCE[v.confidence] || ''}`)),
    v.method !== 'shop' && (v.basis || links.length) ? h('details', { class: 'val-basis' },
      h('summary', {}, 'What it rests on'),
      v.basis ? h('p', {}, v.basis) : null,
      links.length ? h('ul', {}, links.map((u) => h('li', {}, h('a', { href: u, target: '_blank', rel: 'noopener noreferrer' }, hostOf(u))))) : null,
      v.as_of ? h('p', { class: 'hint' }, `Estimated ${v.as_of}.`) : null) : null);
}
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };
