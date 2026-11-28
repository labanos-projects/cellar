import { h, mount } from '../dom.js';
import { api } from '../api.js';
import { money } from '../wine.js';

// "Price" block on the vintage page: what you paid vs. current shop prices
// (looked up with Gemini + Google Search, kept as history on the server).
const day = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const today = () => new Date().toISOString().slice(0, 10);
function median(xs) {
  const s = [...xs].sort((a, b) => a - b), n = s.length;
  return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null;
}
function mostCommon(xs) {
  const c = new Map();
  for (const x of xs) c.set(x, (c.get(x) || 0) + 1);
  return [...c.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
}

export function priceBlock(vintageId, sizeMl) {
  const body = h('div', {}, h('p', { class: 'hint' }, 'Loading prices…'));
  const box = h('section', { class: 'block' }, h('div', { class: 'block-head' }, h('h2', {}, 'Price')), body);

  const draw = (r, note = '') => {
    const paid = r.paid;
    const all = r.offers || [];
    const cur = paid?.currency && all.some((o) => o.currency === paid.currency) ? paid.currency : mostCommon(all.map((o) => o.currency));
    // Shops in the comparison currency first, cheapest first.
    const offers = [...all].sort((a, b) => (a.currency !== cur) - (b.currency !== cur) || a.price - b.price);
    const pool = offers.filter((o) => o.currency === cur).map((o) => o.price);
    const med = median(pool), low = pool.length ? Math.min(...pool) : null;
    const delta = paid && med && paid.currency === cur ? Math.round((1 - paid.avg / med) * 100) : null;

    const earlier = (r.history || []).filter((p) => p.currency === cur && p.observed_on !== r.checked_on).slice(0, 4);
    const checkedToday = r.checked_on === today();
    const btn = h('button', { class: 'btn btn-small', onclick: () => check(checkedToday) }, r.checked_on ? 'Check again' : 'Check shop prices');

    mount(body,
      h('div', { class: 'price-sum' },
        h('div', {}, h('small', {}, 'You paid'),
          paid ? h('strong', {}, money(paid.avg, paid.currency)) : h('strong', {}, '—'),
          h('small', {}, paid ? `per bottle, ${paid.bottles} with a price` : 'No purchase price yet')),
        h('div', {}, h('small', {}, 'In shops now'),
          med ? h('strong', {}, money(med, cur)) : h('strong', {}, '—'),
          med ? h('small', {}, pool.length > 1 ? `typical, from ${money(low, cur)}` : '1 shop') : h('small', {}, r.checked_on ? 'None found' : 'Not checked yet'),
          delta !== null && delta !== 0 ? h('span', { class: `delta${delta < 0 ? ' up' : ''}` },
            delta > 0 ? `You paid ${delta}% less` : `You paid ${-delta}% more`) : null)),
      offers.length ? h('ul', { class: 'offers' }, offers.map((o) => h('li', { class: 'offer' },
        h('a', { href: o.url, target: '_blank', rel: 'noopener noreferrer' }, o.shop),
        h('span', { class: 'offer-price' }, money(o.price, o.currency)),
        h('small', {}, (() => { try { return new URL(o.url).hostname.replace(/^www\./, ''); } catch { return ''; } })())))) : null,
      earlier.length ? h('p', { class: 'hint' }, 'Earlier: ' + earlier.map((p) => `${day(p.observed_on)} ${money(p.median, p.currency)}`).join(', ')) : null,
      note ? h('p', { class: 'hint' }, note) : null,
      h('div', { class: 'price-foot' },
        h('p', { class: 'hint' }, r.checked_on ? `Checked ${day(r.checked_on)} with Google search. Prices can be off, so open the shop to confirm.` : 'Looks up current prices in Danish and EU shops.'),
        btn));
  };

  const check = async (force) => {
    mount(body, h('p', { class: 'searching' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), 'Searching shops… this can take half a minute.'));
    try {
      const r = await api.checkPrices(vintageId, sizeMl, force);
      const note = r.found === 0 ? ['No reliable shop prices found for this vintage.', r.notes].filter(Boolean).join(' ') : (r.notes || '');
      draw(r, note);
    } catch (e) {
      try { draw(await api.prices(vintageId, sizeMl), e.message); } catch { mount(body, h('p', { class: 'form-error' }, e.message)); }
    }
  };

  api.prices(vintageId, sizeMl).then((r) => draw(r)).catch((e) => mount(body, h('p', { class: 'form-error' }, e.message)));
  return box;
}
