import { h, mount } from '../dom.js';
import { api } from '../api.js';
import { money } from '../wine.js';

// "Price" block on the vintage page: what you paid vs. current shop prices
// (looked up with Gemini + Google Search, kept as history on the server).
// Every figure is shown in DKK; foreign shop prices are converted with ECB rates.
const day = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const today = () => new Date().toISOString().slice(0, 10);
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
function median(xs) {
  const s = [...xs].sort((a, b) => a - b), n = s.length;
  return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null;
}

export function priceBlock(vintageId, sizeMl) {
  const body = h('div', {}, h('p', { class: 'hint' }, 'Loading prices…'));
  const box = h('section', { class: 'block' }, h('div', { class: 'block-head' }, h('h2', {}, 'Price')), body);

  const draw = (r, note = '') => {
    const home = r.currency || 'DKK';
    const kr = (n) => money(n, home);
    // Shops and auction results (sold-out whisky) are shown and summed up separately.
    const all = r.offers || [];
    const offers = all.filter((o) => !o.auction), auctions = all.filter((o) => o.auction);
    const homeOf = (list) => list.map((o) => o.price_home).filter((n) => n !== null && n !== undefined);
    const pool = homeOf(offers), apool = homeOf(auctions);
    const med = median(pool), low = pool.length ? Math.min(...pool) : null;
    const amed = median(apool);
    const ref = med || amed;
    const paid = r.paid;
    const delta = paid && ref ? Math.round((1 - paid.avg / ref) * 100) : null;
    const offerList = (list, strip) => h('ul', { class: 'offers' }, list.map((o) => h('li', { class: 'offer' },
      h('a', { href: o.url, target: '_blank', rel: 'noopener noreferrer' }, strip ? o.shop.replace(/\s*\(auction\)\s*$/i, '') : o.shop),
      h('span', { class: 'offer-price' }, o.price_home !== null && o.price_home !== undefined ? kr(o.price_home) : money(o.price, o.currency)),
      h('small', {}, [host(o.url), o.currency !== home ? money(o.price, o.currency) : ''].filter(Boolean).join(', ')))));
    const earlier = (r.history || []).filter((p) => p.observed_on !== r.checked_on).slice(0, 4);
    const btn = h('button', { class: 'btn btn-small', onclick: () => check(r.checked_on === today()) },
      r.checked_on ? 'Check again' : 'Check shop prices');

    mount(body,
      h('div', { class: 'price-sum' },
        h('div', {}, h('small', {}, 'You paid'),
          h('strong', {}, paid ? kr(paid.avg) : '—'),
          h('small', {}, paid ? `per bottle, ${paid.bottles} with a price` : 'No purchase price yet')),
        !med && amed
          ? h('div', {}, h('small', {}, 'At auction'),
              h('strong', {}, kr(amed)),
              h('small', {}, apool.length > 1 ? `typical of ${apool.length} recent sales` : '1 recent sale'),
              delta ? h('span', { class: `delta${delta < 0 ? ' up' : ''}` }, delta > 0 ? `You paid ${delta}% less` : `You paid ${-delta}% more`) : null)
          : h('div', {}, h('small', {}, 'In shops now'),
              h('strong', {}, med ? kr(med) : '—'),
              h('small', {}, med ? (pool.length > 1 ? `typical, from ${kr(low)}` : '1 shop') : (r.checked_on ? 'None found' : 'Not checked yet')),
              delta ? h('span', { class: `delta${delta < 0 ? ' up' : ''}` }, delta > 0 ? `You paid ${delta}% less` : `You paid ${-delta}% more`) : null)),
      offers.length ? h('details', { class: 'shops' },
        h('summary', {}, `${offers.length} shop${offers.length === 1 ? '' : 's'}`), offerList(offers, false)) : null,
      auctions.length ? h('details', { class: 'shops' },
        h('summary', {}, `${auctions.length} auction result${auctions.length === 1 ? '' : 's'}${med && amed ? ` · typical ${kr(amed)}` : ''}`),
        offerList(auctions, true)) : null,
      earlier.length ? h('p', { class: 'hint' }, 'Earlier: ' + earlier.map((p) => `${day(p.observed_on)} ${kr(p.median)}`).join(', ')) : null,
      note ? h('p', { class: 'hint' }, note) : null,
      h('div', { class: 'price-foot' },
        h('p', { class: 'hint' }, r.checked_on
          ? `Checked ${day(r.checked_on)} with Google search. Other currencies converted to ${home} at ECB rates. Prices can be off, so open the shop to confirm.`
          : 'Looks up current prices in Danish and EU shops.'),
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
