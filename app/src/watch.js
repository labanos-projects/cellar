import { h, toast, go } from './dom.js';
import { api } from './api.js';
import { sheet } from './sheet.js';
import './watch.css';
import { money, vintageLabel } from './wine.js';
import { t, tn } from './i18n.js';

// "Watch" sheet, shared by the wine page, the scan/look-up confirm screen and the watchlist.
//   new:      watchSheet({ wineId, name, vintageId, vintage, onDone })
//   existing: watchSheet({ entry, name, onDone })   → edit target/note, see shops, stop watching
export const scopeText = (e) => (e.vintage_id ? vintageLabel(e.vintage) : t('Any vintage'));
export const kr = (n) => money(n, 'DKK');

function fields(entry) {
  const target = h('input', { type: 'number', inputmode: 'decimal', min: 1, step: 'any', name: 'target_price',
    value: entry?.target_price ?? '', placeholder: t('e.g. 350') });
  const note = h('textarea', { rows: 2, name: 'note', placeholder: t('Where you tasted it, who recommended it…') }, entry?.note || '');
  return { target, note, els: [
    h('label', { class: 'field' }, h('span', {}, t('Target price per bottle (kr, optional)')), target),
    h('p', { class: 'hint' }, t('Flagged when a shop sells it at or under this price.')),
    h('label', { class: 'field' }, h('span', {}, t('Note (optional)')), note),
  ] };
}

export function watchSheet({ wineId, name, vintageId, vintage, entry, onDone = () => {} }) {
  const f = fields(entry);
  const values = () => ({ target_price: f.target.value === '' ? null : Number(f.target.value), note: f.note.value });

  if (entry) {
    const dlgRef = {};
    const stop = h('button', { type: 'button', class: 'link link-danger', onclick: async () => {
      stop.disabled = true;
      try { await api.unwatch(entry.id); toast('Removed from your watchlist.'); dlgRef.d.close(); dlgRef.d.remove(); onDone(null); }
      catch (e) { toast(e.message, 'err'); stop.disabled = false; }
    } }, t('Stop watching'));
    const wineLink = entry.vintage_id || entry.best?.vintage_id;
    const offers = entry.offers || [];
    dlgRef.d = sheet(name, [
      h('p', { class: 'hint' }, scopeText(entry), entry.owned ? t(', {n} in your cellar', { n: entry.owned }) : ''),
      offers.length ? h('details', { class: 'shops' },
        h('summary', {}, tn(offers.length, '{n} shop at the last check', '{n} shops at the last check')),
        h('ul', { class: 'offers' }, offers.map((o) => h('li', { class: 'offer' },
          h('a', { href: o.url, target: '_blank', rel: 'noopener noreferrer' }, o.shop),
          h('span', { class: 'offer-price' }, kr(o.price_home)),
          h('small', {}, entry.vintage_id ? '' : vintageLabel(o.vintage)))))) : null,
      f.els,
      h('div', { class: 'watch-links' },
        wineLink ? h('a', { class: 'link', href: `#/v/${wineLink}`, onclick: () => { dlgRef.d.close(); dlgRef.d.remove(); } }, t('Open wine page')) : null,
        stop),
    ], { confirm: t('Save'), onConfirm: async () => {
      const r = await api.updateWatch(entry.id, values());
      toast('Saved.');
      onDone(r);
    } });
    return dlgRef.d;
  }

  // New entry: this vintage only, or any vintage of the wine.
  let any = !vintageId;
  const opt = (val, label) => h('button', { type: 'button', role: 'radio', class: `choice${any === val ? ' on' : ''}`,
    'aria-checked': String(any === val), onclick: (e) => {
      any = val;
      for (const c of scope.children) { c.classList.remove('on'); c.setAttribute('aria-checked', 'false'); }
      e.currentTarget.classList.add('on'); e.currentTarget.setAttribute('aria-checked', 'true');
    } }, label);
  const scope = h('div', { class: 'choices', role: 'radiogroup', 'aria-label': t('Which vintage') },
    vintageId ? opt(false, t('Only {vintage}', { vintage: vintageLabel(vintage) })) : null, opt(true, t('Any vintage')));
  return sheet(t('Watch {name}', { name }), [
    h('div', { class: 'field' }, h('span', {}, t('Which vintage')), scope),
    f.els,
  ], { confirm: t('Add to watchlist'), onConfirm: async () => {
    try {
      const r = await api.watch({ wine_id: wineId, vintage_id: any ? null : vintageId, ...values() });
      toast('On your watchlist. Check prices from the Watchlist tab.');
      onDone(r);
    } catch (e) {
      if (e.status === 409) { toast('Already on your watchlist.'); go('/watch'); return; }
      throw e;
    }
  } });
}
