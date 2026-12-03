import { h, toast } from './dom.js';
import { api } from './api.js';
import { sheet } from './sheet.js';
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
  manual: 'Set by hand',
};
// Order on the breakdown: firmest first.
export const METHOD_ORDER = ['shop', 'retail', 'auction', 'retail_other_vintage', 'comparable', 'manual', 'paid'];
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
// onEdit (optional): adds "Edit" (or "Set a value" when there's none yet) that opens valueSheet().
export function valueLine(r, onEdit) {
  const v = r?.value;
  const edit = onEdit ? h('button', { type: 'button', class: 'link val-edit', onclick: onEdit }, v ? 'Edit' : 'Set a value') : null;
  if (!v) return edit ? h('div', { class: 'val-line' }, h('p', {}, h('span', { class: 'val-range' }, 'No value yet '), edit)) : null;
  const links = (v.sources || []).slice(0, 3);
  return h('div', { class: 'val-line' },
    h('p', {},
      h('span', {}, 'Value '), h('strong', {}, `≈ ${kr(v.value)}`),
      range(v.low, v.high) ? h('span', { class: 'val-range' }, ` (${range(v.low, v.high)})`) : null,
      h('small', {}, ` · ${METHOD[v.method] || v.method}${v.method === 'manual' ? '' : ` · ${CONFIDENCE[v.confidence] || ''}`}`),
      edit ? ' ' : null, edit),
    v.method !== 'shop' && (v.basis || links.length) ? h('details', { class: 'val-basis' },
      h('summary', {}, 'What it rests on'),
      v.basis ? h('p', {}, v.basis) : null,
      links.length ? h('ul', {}, links.map((u) => h('li', {}, h('a', { href: u, target: '_blank', rel: 'noopener noreferrer' }, hostOf(u))))) : null,
      v.as_of ? h('p', { class: 'hint' }, `${v.method === 'manual' ? 'Set' : 'Estimated'} ${v.as_of}.`) : null) : null);
}

// Set or change the value of this wine (per bottle, this size) by hand. It's shared catalogue data, like the
// wine's name: everyone who owns it sees the same value. A value set by hand wins over shop prices until removed.
export function valueSheet(vintageId, sizeMl, r, onDone) {
  const cur = r?.value;
  const num = (name, label, val, required = false) => h('label', { class: 'field' }, h('span', {}, label),
    h('input', { type: 'text', inputmode: 'decimal', name, value: val ? String(Math.round(val)) : '', required, autocomplete: 'off', placeholder: 'kr' }));
  const toNum = (x) => { const n = Number(String(x || '').replace(/[^0-9,.-]/g, '').replace(',', '.')); return n > 0 ? n : null; };
  // Only a value set by hand can be removed here; it then falls back to shop prices or the researched estimate.
  let dlg = null;
  const remove = r?.estimate?.method === 'manual' ? h('button', { type: 'button', class: 'link link-danger', onclick: async () => {
    try {
      await api.removeValue(vintageId, sizeMl);
      dlg?.close(); dlg?.remove();
      toast('Value removed.'); onDone?.();
    } catch (ex) { toast(ex.message, 'err'); }
  } }, 'Remove the value I set') : null;
  dlg = sheet(cur ? 'Edit value' : 'Set a value', [
    num('value', 'Value per bottle (kr)', cur?.value, true),
    h('div', { class: 'grid-2' }, num('low', 'Low (optional)', cur?.method === 'manual' ? cur?.low : null), num('high', 'High (optional)', cur?.method === 'manual' ? cur?.high : null)),
    h('label', { class: 'field' }, h('span', {}, 'Note (optional)'),
      h('input', { type: 'text', name: 'basis', maxlength: 300, value: cur?.method === 'manual' ? (cur.basis || '') : '', placeholder: 'e.g. what I paid at auction, a shop price…' })),
    h('p', { class: 'hint' }, 'Everyone who owns this wine sees the same value. A value you set wins over shop prices until you remove it.'),
    remove,
  ], { confirm: 'Save value', onConfirm: async (form) => {
    const value = toNum(form.elements.value.value), low = toNum(form.elements.low.value), high = toNum(form.elements.high.value);
    if (!value) throw new Error('Type a value in kr.');
    if ((low && low > value) || (high && high < value)) throw new Error('Low must be under the value and high above it.');
    await api.saveValue({ vintage_id: vintageId, size_ml: sizeMl, value, low, high, method: 'manual', confidence: 'medium',
      basis: form.elements.basis.value.trim() });
    toast('Value saved.'); onDone?.();
  } });
}
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };
