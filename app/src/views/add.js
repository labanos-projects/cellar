import { h, mount, toast, go, debounce } from '../dom.js';
import { api } from '../api.js';
import { STYLES, SIZES, capsule, vintageLabel, origin, styleLabel } from '../wine.js';
import { purchasePrice } from '../price.js';
import { lookUp } from './scan.js';
import { dictation, voiceLang, setVoiceLang, LANGS } from '../voice.js';
import '../search.css';

// Add bottles in two steps: find (or create) the wine, then say what you bought.
export async function addView(root, vintageId) {
  if (vintageId) {
    const v = await api.vintage(vintageId);
    const wine = await api.wine(v.wine_id);
    return bottleStep(root, wine, v.vintage);
  }
  findStep(root);
}

function header(title, back) {
  return h('header', { class: 'top top-back' },
    back ? h('button', { class: 'back', onclick: back, 'aria-label': 'Back' }, '‹') : null,
    h('h1', { class: 'title' }, title));
}

function findStep(root, initial = '') {
  const results = h('div', { class: 'list' });
  const status = h('p', { class: 'hint voice-status', role: 'status', 'aria-live': 'polite' });

  const online = (q) => h('button', { class: 'lookup-row', type: 'button', onclick: () => lookUp(q) },
    h('span', { class: 'lookup-icon', 'aria-hidden': 'true' }, '⌕'),
    h('span', { class: 'pick-text' }, h('span', { class: 'pick-title' }, `Look up “${q}”`),
      h('small', {}, 'Finds the wine online and fills in the details')));

  const search = async (raw) => {
    const q = raw.trim();
    if (q.length < 2) { mount(results); return; }
    try {
      const found = await api.searchWines(q);
      if (input.value.trim() !== q) return; // a newer search is on its way
      mount(results,
        found.length ? h('p', { class: 'list-group' }, 'In your list') : null,
        found.map((w) => h('button', { class: 'wine-row wine-pick', onclick: () => bottleStep(root, w) },
          capsule(w.style),
          h('div', { class: 'wine-main' },
            h('span', { class: 'producer' }, w.producer_name),
            h('span', { class: 'wine-name' }, w.name),
            h('span', { class: 'meta' }, origin(w) || styleLabel(w.style))))),
        q.length >= 3 ? online(q) : null);
    } catch (e) { mount(results, h('p', { class: 'form-error' }, e.message)); }
  };

  const input = h('input', { type: 'search', class: 'search', placeholder: 'Search or say it: “6 × Barolo 2019…”', value: initial,
    'aria-label': 'Search or describe a wine', enterkeyhint: 'search', autocomplete: 'off',
    oninput: debounce((e) => search(e.target.value), 250),
    onkeydown: (e) => { if (e.key === 'Enter' && input.value.trim().length >= 3) { e.preventDefault(); lookUp(input.value.trim()); } } });

  // Voice: speak producer, wine, vintage and (optionally) how many and what you paid.
  const mic = h('button', { type: 'button', class: 'mic', 'aria-label': 'Speak instead of typing' }, micIcon());
  const lang = h('button', { type: 'button', class: 'mic-lang', 'aria-label': 'Voice language' },
    LANGS.find(([l]) => l === voiceLang())?.[1] || 'DA');
  const voice = dictation({
    onText: (t) => { input.value = t; },
    onFinal: (t) => { status.textContent = ''; lookUp(t); },
    onState: (st, msg) => {
      mic.classList.toggle('on', st === 'listening');
      mic.setAttribute('aria-pressed', String(st === 'listening'));
      status.textContent = st === 'listening' ? 'Listening… say the producer, wine and year — and how many and the price if you like.'
        : st === 'error' ? msg : '';
    },
  });
  mic.addEventListener('click', () => voice.toggle());
  lang.addEventListener('click', () => {
    const i = LANGS.findIndex(([l]) => l === voiceLang());
    const [l, label] = LANGS[(i + 1) % LANGS.length];
    setVoiceLang(l); lang.textContent = label;
  });

  mount(root, header('Add bottles'),
    h('a', { class: 'btn btn-primary btn-wide btn-shoot scan-cta', href: '#/scan' }, 'Scan a label'),
    h('p', { class: 'or' }, voice ? 'or search, or speak' : 'or search'),
    h('div', { class: 'search-bar' }, input, voice ? lang : null, voice ? mic : null),
    status,
    results,
    h('div', { class: 'block manual' },
      h('button', { class: 'link', type: 'button', onclick: () => newWineStep(root, input.value) }, 'Enter everything by hand')));
  search(initial);
}

function micIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3');
  svg.append(p);
  return svg;
}

function newWineStep(root, guess = '') {
  const err = h('p', { class: 'form-error', role: 'alert' });
  const field = (label, input, hint) => h('label', { class: 'field' }, h('span', {}, label), input, hint ? h('small', { class: 'hint' }, hint) : null);
  const i = {
    producer: h('input', { required: true, value: guess, placeholder: 'e.g. Château Margaux', autocomplete: 'off' }),
    name: h('input', { required: true, placeholder: 'e.g. Grand Vin', autocomplete: 'off' }),
    style: h('select', {}, STYLES.map(([k, label]) => h('option', { value: k }, label))),
    country: h('input', { placeholder: 'e.g. France', autocomplete: 'off' }),
    region: h('input', { placeholder: 'e.g. Bordeaux', autocomplete: 'off' }),
    appellation: h('input', { placeholder: 'e.g. Margaux AOC', autocomplete: 'off' }),
    classification: h('input', { placeholder: 'e.g. 1er Grand Cru Classé', autocomplete: 'off' }),
    grapes: h('input', { placeholder: 'e.g. Cabernet Sauvignon, Merlot', autocomplete: 'off' }),
  };
  const btn = h('button', { class: 'btn btn-primary btn-wide', type: 'submit' }, 'Save wine');
  const form = h('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault(); err.textContent = ''; btn.disabled = true;
    const val = (k) => i[k].value.trim();
    const style = val('style');
    try {
      const wine = await api.createWine({
        producer: { name: val('producer'), country: val('country'), region: val('region') },
        name: val('name'), style, kind: style === 'whisky' ? 'spirit' : 'wine',
        country: val('country'), region: val('region'), appellation: val('appellation'), classification: val('classification'),
        grapes: val('grapes').split(',').map((s) => s.trim()).filter(Boolean),
      });
      bottleStep(root, wine);
    } catch (ex) {
      if (ex.status === 409 && ex.data?.id) { bottleStep(root, await api.wine(ex.data.id)); return; }
      err.textContent = ex.message; btn.disabled = false;
    }
  } },
    field('Producer', i.producer), field('Wine', i.name, 'The cuvée or bottling name.'),
    field('Style', i.style),
    h('div', { class: 'grid-2' }, field('Country', i.country), field('Region', i.region)),
    field('Appellation', i.appellation), field('Classification', i.classification),
    field('Grapes', i.grapes, 'Separate with commas.'),
    err, btn);
  mount(root, header('New wine', () => findStep(root, guess)), form);
  i.producer.focus();
}

async function bottleStep(root, wine, presetYear) {
  const locations = await api.locations();
  const err = h('p', { class: 'form-error', role: 'alert' });
  const thisYear = new Date().getFullYear();
  const field = (label, input, cls = '') => h('label', { class: `field ${cls}` }, h('span', {}, label), input);
  const nv = h('input', { type: 'checkbox', checked: presetYear !== undefined && !Number(presetYear) });
  const year = h('input', { type: 'number', inputmode: 'numeric', min: 1900, max: thisYear + 1, required: true,
    value: Number(presetYear) || '', placeholder: String(thisYear - 3), disabled: nv.checked });
  nv.addEventListener('change', () => { year.disabled = nv.checked; year.required = !nv.checked; });

  let qtyVal = 1;
  const qtyOut = h('output', { class: 'qty-val', 'aria-live': 'polite' }, '1');
  const setQty = (n) => { qtyVal = Math.min(120, Math.max(1, n)); qtyOut.textContent = String(qtyVal); price.update(); };
  const step = (d) => () => setQty(qtyVal + d);
  const qty = h('div', { class: 'stepper' },
    h('button', { type: 'button', class: 'btn btn-small', onclick: step(-1), 'aria-label': 'One less' }, '−'), qtyOut,
    h('button', { type: 'button', class: 'btn btn-small', onclick: step(1), 'aria-label': 'One more' }, '+'),
    h('button', { type: 'button', class: 'link', onclick: () => setQty(6) }, 'Case of 6'),
    h('button', { type: 'button', class: 'link', onclick: () => setQty(12) }, '12'));

  const size = h('select', {}, SIZES.map(([ml, label]) => h('option', { value: ml, selected: ml === (wine.style === 'whisky' ? 700 : 750) }, label)));
  const loc = h('select', {}, h('option', { value: '' }, locations.length ? 'Choose a place' : 'No places yet'),
    locations.map((l, idx) => h('option', { value: l.id, selected: locations.length === 1 && idx === 0 }, l.name)));
  const position = h('input', { placeholder: 'e.g. rack B, row 3' });
  const currency = h('select', {}, ['DKK', 'EUR', 'SEK', 'NOK', 'USD', 'GBP', 'CHF'].map((c) => h('option', { value: c }, c)));
  const price = purchasePrice(() => qtyVal, currency);
  const vendor = h('input', { placeholder: 'Where you bought it', autocomplete: 'off' });
  const date = h('input', { type: 'date', value: new Date().toISOString().slice(0, 10) });
  const notes = h('textarea', { rows: 2, placeholder: 'Anything to remember' });

  const btn = h('button', { class: 'btn btn-primary btn-wide', type: 'submit' }, 'Add to cellar');
  const form = h('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault(); err.textContent = ''; btn.disabled = true;
    try {
      const res = await api.addBottles({
        wine_id: wine.id, vintage: nv.checked ? 0 : Number(year.value), qty: qtyVal, size_ml: Number(size.value),
        location_id: loc.value || null, position: position.value, purchase_price: price.perBottle(),
        purchase_currency: currency.value, vendor: vendor.value, purchase_date: date.value || null, notes: notes.value,
      });
      toast(`Added ${qtyVal} bottle${qtyVal === 1 ? '' : 's'}.`);
      go(`/v/${res.vintage_id}`);
    } catch (ex) { err.textContent = ex.message; btn.disabled = false; }
  } },
    h('div', { class: 'wine-row wine-chosen' }, capsule(wine.style),
      h('div', { class: 'wine-main' },
        h('span', { class: 'producer' }, wine.producer_name),
        h('span', { class: 'wine-name' }, wine.name),
        h('span', { class: 'meta' }, origin(wine)))),
    h('div', { class: 'grid-2 align-end' }, field('Vintage', year),
      h('label', { class: 'check' }, nv, h('span', {}, 'Non-vintage'))),
    h('div', { class: 'field' }, h('span', {}, 'How many'), qty),
    field('Size', size),
    h('div', { class: 'grid-2' }, field('Place', loc), field('Spot', position)),
    !locations.length ? h('p', { class: 'hint' }, 'Tip: add your fridge or racks under Places to track where bottles are.') : null,
    h('div', { class: 'grid-price align-end' }, price.el, field('Currency', currency)), price.hint,
    h('div', { class: 'grid-2' }, field('Bought from', vendor), field('Date', date)),
    field('Notes', notes),
    err, btn);

  mount(root, header(presetYear !== undefined ? `More ${vintageLabel(presetYear)}` : 'Add bottles', () => findStep(root)), form);
  if (!year.disabled && !year.value) year.focus();
}
