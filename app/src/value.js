import { h, toast } from './dom.js';
import { api } from './api.js';
import { sheet } from './sheet.js';
import { money } from './wine.js';
import './value.css';
import { t, tn } from './i18n.js';

// Cellar value (flag 'value'): how each value was reached, in words people use.
export const METHOD = {
  shop: 'Shop prices',
  retail: 'Shop price, looked up',
  retail_other_vintage: 'Another vintage’s price',
  auction: 'Auction results',
  comparable: 'Similar wines',
  paid: 'What you paid',
  mine: 'Your own value',
};
// Order on the breakdown: firmest first.
export const METHOD_ORDER = ['shop', 'retail', 'auction', 'retail_other_vintage', 'comparable', 'mine', 'paid'];
export const CONFIDENCE = { high: 'Solid', medium: 'Fair estimate', low: 'Rough estimate' };

// 112.500 kr → "112.500 kr"; ranges in thousands once they get big ("95k–130k").
export const kr = (n) => money(Math.round(n), 'DKK');
export function range(low, high) {
  if (low === null || low === undefined || high === null || high === undefined || Math.round(low) === Math.round(high)) return '';
  const k = (n) => (n >= 10000 ? `${Math.round(n / 1000)}k` : String(Math.round(n)));
  return `${k(low)}–${k(high)} kr`;
}

// "Value" summary for Insights: total, range, how much of it rests on what.
export function valueCard(tot) {
  if (!tot || !tot.bottles) return null;
  const unvalued = tot.bottles - tot.valued;
  const parts = METHOD_ORDER.filter((m) => tot.by_method?.[m]).map((m) => ({ m, ...tot.by_method[m] }));
  const pct = (v) => (tot.value ? Math.round((v / tot.value) * 100) : 0);
  return h('section', { class: 'val-card', 'aria-label': t('Estimated value') },
    h('small', {}, t('Estimated value')),
    h('strong', { class: 'val-hero' }, tot.valued ? `≈ ${kr(tot.value)}` : '—'),
    h('small', {}, [range(tot.low, tot.high) && t('range {range}', { range: range(tot.low, tot.high) }),
      unvalued ? t('{n} of {total} bottles valued', { n: tot.valued, total: tot.bottles }) : tn(tot.bottles, 'the bottle is valued', 'all {n} bottles valued')].filter(Boolean).join(' · ')),
    // What the total rests on: folded away by default, one tap to open.
    parts.length ? h('details', { class: 'val-more' },
      h('summary', {}, t('What it rests on')),
      h('ul', { class: 'val-parts' }, parts.map((p) => h('li', {},
        h('span', {}, t(METHOD[p.m])),
        h('span', { class: 'val-pct' }, `${pct(p.value)}%`),
        h('small', {}, tn(p.bottles, '{n} bottle', '{n} bottles')))))) : null,
    unvalued ? h('p', { class: 'hint' }, tn(unvalued, '{n} bottle has no shop price or estimate yet and isn’t counted.', '{n} bottles have no shop price or estimate yet and aren’t counted.')) : null);
}

// One line on the wine page, under the price block: "Value ≈ 450 kr (310–525 kr) · Fair estimate".
// With my own value set: "Your value ≈ 600 kr" and, under it, what the shop prices / estimate say.
// onEdit (optional): adds "Edit" (or "Set your value" when there's none of mine) that opens valueSheet().
export function valueLine(r, onEdit) {
  const v = r?.value;
  const mine = v?.method === 'mine';
  const shared = mine ? v.shared : v;
  const edit = onEdit ? h('button', { type: 'button', class: 'link val-edit', onclick: onEdit }, mine ? t('Edit') : t('Set your value')) : null;
  if (!v) return edit ? h('div', { class: 'val-line' }, h('p', {}, h('span', { class: 'val-range' }, t('No value yet ')), edit)) : null;
  const links = (shared?.sources || []).slice(0, 3);
  const amount = (x) => [h('strong', {}, `≈ ${kr(x.value)}`),
    range(x.low, x.high) ? h('span', { class: 'val-range' }, ` (${range(x.low, x.high)})`) : null];
  return h('div', { class: 'val-line' },
    mine ? h('p', {}, h('span', {}, t('Your value ')), ...amount(v), edit ? ' ' : null, edit) : null,
    mine && v.basis ? h('p', { class: 'hint' }, v.basis) : null,
    shared ? h('p', {}, h('span', {}, mine ? t('Estimate ') : t('Value ')), ...amount(shared),
      h('small', {}, ` · ${t(METHOD[shared.method] || shared.method)} · ${t(CONFIDENCE[shared.confidence] || '')}`),
      !mine && edit ? ' ' : null, mine ? null : edit) : null,
    shared && shared.method !== 'shop' && (shared.basis || links.length) ? h('details', { class: 'val-basis' },
      h('summary', {}, t('What it rests on')),
      shared.basis ? h('p', {}, shared.basis) : null,
      links.length ? h('ul', {}, links.map((u) => h('li', {}, h('a', { href: u, target: '_blank', rel: 'noopener noreferrer' }, hostOf(u))))) : null,
      shared.as_of ? h('p', { class: 'hint' }, t('Estimated {date}.', { date: shared.as_of })) : null) : null);
}

// Set or change MY value of this wine (per bottle, this size). Private: only I see it, and in my cellar it counts
// instead of shop prices and the researched estimate until I remove it. The shared estimate is left alone.
export function valueSheet(vintageId, sizeMl, r, onDone) {
  const my = r?.mine;
  const num = (name, label, val, required = false) => h('label', { class: 'field' }, h('span', {}, label),
    h('input', { type: 'text', inputmode: 'decimal', name, value: val ? String(Math.round(val)) : '', required, autocomplete: 'off', placeholder: t('kr') }));
  const toNum = (x) => { const n = Number(String(x || '').replace(/[^0-9,.-]/g, '').replace(',', '.')); return n > 0 ? n : null; };
  let dlg = null;
  const remove = my ? h('button', { type: 'button', class: 'link link-danger', onclick: async () => {
    try {
      await api.removeMyValue(vintageId, sizeMl);
      dlg?.close(); dlg?.remove();
      toast('Your value removed.'); onDone?.();
    } catch (ex) { toast(ex.message, 'err'); }
  } }, t('Remove my value')) : null;
  dlg = sheet(my ? t('Edit your value') : t('Set your value'), [
    num('value', t('Value per bottle (kr)'), my ? Number(my.value) : null, true),
    h('div', { class: 'grid-2' }, num('low', t('Low (optional)'), my?.low ? Number(my.low) : null), num('high', t('High (optional)'), my?.high ? Number(my.high) : null)),
    h('label', { class: 'field' }, h('span', {}, t('Note (optional)')),
      h('input', { type: 'text', name: 'note', maxlength: 300, value: my?.note || '', placeholder: t('e.g. what I paid at auction, a shop price…') })),
    h('p', { class: 'hint' }, t('Only you see this. It counts instead of shop prices and the estimate in your cellar’s value until you remove it.')),
    remove,
  ], { confirm: t('Save'), onConfirm: async (form) => {
    const value = toNum(form.elements.value.value), low = toNum(form.elements.low.value), high = toNum(form.elements.high.value);
    if (!value) throw new Error(t('Type a value in kr.'));
    if ((low && low > value) || (high && high < value)) throw new Error(t('Low must be under the value and high above it.'));
    await api.saveMyValue({ vintage_id: vintageId, size_ml: sizeMl, value, low, high, note: form.elements.note.value.trim() });
    toast('Your value saved.'); onDone?.();
  } });
}
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };
