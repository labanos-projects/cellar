import { h, mount, toast, go, debounce, clearable, AS_TYPED } from '../dom.js';
import { api } from '../api.js';
import { STYLES, SIZES, SPIRIT_SIZES, capsule, vintageLabel, origin, styleLabel, isSpirit, releaseLabel, releaseYears, abvLabel, spiritMeta } from '../wine.js';
import { has } from '../features.js';
import { expressionFields, releaseFields } from './release.js';
import { purchasePrice } from '../price.js';
import { lookUp } from './scan.js';
import '../search.css';
import { t, tn } from '../i18n.js';

// Add bottles in two steps: find (or create) the wine, then say what you bought.
export async function addView(root, vintageId) {
  if (vintageId) {
    const v = await api.vintage(vintageId);
    const wine = await api.wine(v.wine_id);
    return bottleStep(root, wine, v);
  }
  findStep(root);
}

function header(title, back) {
  return h('header', { class: 'top top-back' },
    back ? h('button', { class: 'back', onclick: back, 'aria-label': t('Back') }, '‹') : null,
    h('h1', { class: 'title' }, title));
}

function findStep(root, initial = '') {
  const results = h('div', { class: 'list' });

  const online = (q) => h('button', { class: 'lookup-row', type: 'button', onclick: () => lookUp(q) },
    h('span', { class: 'lookup-icon', 'aria-hidden': 'true' }, '⌕'),
    h('span', { class: 'pick-text' }, h('span', { class: 'pick-title' }, t('Look up “{q}”', { q })),
      h('small', {}, t('Finds the wine online and fills in the details'))));

  const row = (w) => h('button', { class: 'wine-row wine-pick', onclick: () => bottleStep(root, w) },
    capsule(w.style),
    h('div', { class: 'wine-main' },
      h('span', { class: 'producer' }, w.producer_name),
      h('span', { class: 'wine-name' }, w.name),
      h('span', { class: 'meta' }, isSpirit(w) ? spiritMeta(w) || styleLabel(w.style) : origin(w) || styleLabel(w.style))));
  const group = (title, ws) => ws.length ? [h('p', { class: 'list-group' }, title), ws.map(row)] : null;

  const search = async (raw) => {
    const q = raw.trim();
    if (q.length < 2) { mount(results); return; }
    try {
      const found = await api.searchWines(q);
      if (input.value.trim() !== q) return; // a newer search is on its way
      mount(results,
        group(t('In your cellar'), found.filter((w) => +w.in_cellar > 0)),
        group(t('Known wines'), found.filter((w) => !(+w.in_cellar > 0))),
        q.length >= 3 ? online(q) : null);
    } catch (e) { mount(results, h('p', { class: 'form-error' }, e.message)); }
  };

  const input = h('input', { ...AS_TYPED, type: 'search', class: 'search', placeholder: t('Producer, wine, vintage… or “6 × Barolo 2019, 1200 kr”'), value: initial,
    'aria-label': t('Search or describe a wine'), enterkeyhint: 'search',
    oninput: debounce((e) => search(e.target.value), 250),
    onkeydown: (e) => { if (e.key === 'Enter' && input.value.trim().length >= 3) { e.preventDefault(); lookUp(input.value.trim()); } } });

  mount(root, header(t('Add bottles')),
    h('a', { class: 'btn btn-primary btn-wide btn-shoot scan-cta', href: '#/scan' }, t('Scan a label')),
    h('p', { class: 'or' }, t('or search')),
    h('div', { class: 'search-bar' }, clearable(input)),
    results,
    h('div', { class: 'block manual' },
      h('button', { class: 'link', type: 'button', onclick: () => newWineStep(root, input.value) }, t('Enter everything by hand'))));
  search(initial);
}

function newWineStep(root, guess = '') {
  const err = h('p', { class: 'form-error', role: 'alert' });
  const field = (label, input, hint) => h('label', { class: 'field' }, h('span', {}, t(label)), input, hint ? h('small', { class: 'hint' }, t(hint)) : null);
  const i = {
    producer: h('input', { required: true, value: guess, placeholder: t('e.g. Château Margaux'), autocomplete: 'off' }),
    name: h('input', { required: true, placeholder: t('e.g. Grand Vin'), autocomplete: 'off' }),
    style: h('select', {}, STYLES.map(([k, label]) => h('option', { value: k }, label))),
    country: h('input', { placeholder: t('e.g. France'), autocomplete: 'off' }),
    region: h('input', { placeholder: t('e.g. Bordeaux'), autocomplete: 'off' }),
    appellation: h('input', { placeholder: t('e.g. Margaux AOC'), autocomplete: 'off' }),
    classification: h('input', { placeholder: t('e.g. 1er Grand Cru Classé'), autocomplete: 'off' }),
    grapes: h('input', { placeholder: t('e.g. Cabernet Sauvignon, Merlot'), autocomplete: 'off' }),
  };
  // Whisky: distillery instead of producer, bottler + type instead of appellation/grapes.
  const ex = expressionFields();
  const wineOnly = [], spiritOnly = h('div', { class: 'spirit-only', hidden: true }, ex.el[1], ex.el[2]);
  const producerLabel = h('span', {}, t('Producer'));
  const toggle = () => {
    const sp = i.style.value === 'whisky' && has('whisky');
    producerLabel.textContent = sp ? t('Distillery') : t('Producer');
    i.producer.placeholder = sp ? t('e.g. Springbank') : t('e.g. Château Margaux');
    i.name.placeholder = sp ? t('e.g. 10 years, Authentic Collection') : t('e.g. Grand Vin');
    i.country.placeholder = sp ? t('e.g. Scotland') : t('e.g. France');
    i.region.placeholder = sp ? t('e.g. Islay') : t('e.g. Bordeaux');
    btn.textContent = sp ? t('Save whisky') : t('Save wine');
    spiritOnly.hidden = !sp;
    for (const el of wineOnly) el.hidden = sp;
  };
  i.style.addEventListener('change', toggle);
  const btn = h('button', { class: 'btn btn-primary btn-wide', type: 'submit' }, t('Save wine'));
  const form = h('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault(); err.textContent = ''; btn.disabled = true;
    const val = (k) => i[k].value.trim();
    const style = val('style');
    const sp = style === 'whisky' && has('whisky');
    try {
      const wine = await api.createWine({
        producer: { name: val('producer'), country: val('country'), region: val('region') },
        name: val('name'), style, kind: style === 'whisky' ? 'spirit' : 'wine',
        country: val('country'), region: val('region'),
        ...(sp ? { bottler: ex.i.bottler.value.trim() || null, spirit_type: ex.i.spirit_type.value.trim() || null }
          : { appellation: val('appellation'), classification: val('classification'),
              grapes: val('grapes').split(',').map((s) => s.trim()).filter(Boolean) }),
      });
      bottleStep(root, wine);
    } catch (ex) {
      if (ex.status === 409 && ex.data?.id) { bottleStep(root, await api.wine(ex.data.id)); return; }
      err.textContent = ex.message; btn.disabled = false;
    }
  } },
    field('Style', i.style),
    h('label', { class: 'field' }, producerLabel, i.producer), field('Name', i.name, 'The cuvée or bottling name.'),
    spiritOnly,
    h('div', { class: 'grid-2' }, field('Country', i.country), field('Region', i.region)),
    ...(wineOnly.push(field('Appellation', i.appellation), field('Classification', i.classification),
      field('Grapes', i.grapes, 'Separate with commas.')), wineOnly),
    err, btn);
  mount(root, header(t('New wine'), () => findStep(root, guess)), form);
  toggle();
  i.producer.focus();
}

// preset = a vintage/release row when adding more of one you already have.
async function bottleStep(root, wine, preset) {
  const presetYear = preset ? preset.vintage : undefined;
  const spirit = isSpirit(wine) && has('whisky');
  if (spirit && !wine.vintages) wine = await api.wine(wine.id); // search rows come without releases
  const err = h('p', { class: 'form-error', role: 'alert' });
  const thisYear = new Date().getFullYear();
  const field = (label, input, cls = '') => h('label', { class: `field ${cls}` }, h('span', {}, t(label)), input);
  const nv = h('input', { type: 'checkbox', checked: presetYear !== undefined && !Number(presetYear) });
  const year = h('input', { type: 'number', inputmode: 'numeric', min: 1900, max: thisYear + 1, required: true,
    value: Number(presetYear) || '', placeholder: String(thisYear - 3), disabled: nv.checked });
  nv.addEventListener('change', () => { year.disabled = nv.checked; year.required = !nv.checked; });

  let qtyVal = 1;
  const qtyOut = h('output', { class: 'qty-val', 'aria-live': 'polite' }, '1');
  const setQty = (n) => { qtyVal = Math.min(120, Math.max(1, n)); qtyOut.textContent = String(qtyVal); price.update(); };
  const step = (d) => () => setQty(qtyVal + d);
  const qty = h('div', { class: 'stepper' },
    h('button', { type: 'button', class: 'btn btn-small', onclick: step(-1), 'aria-label': t('One less') }, '−'), qtyOut,
    h('button', { type: 'button', class: 'btn btn-small', onclick: step(1), 'aria-label': t('One more') }, '+'),
    h('button', { type: 'button', class: 'link', onclick: () => setQty(6) }, t('Case of 6')),
    h('button', { type: 'button', class: 'link', onclick: () => setQty(12) }, '12'));

  const sizes = isSpirit(wine) ? SPIRIT_SIZES : SIZES;
  const size = h('select', {}, sizes.map(([ml, label]) => h('option', { value: ml, selected: ml === (isSpirit(wine) ? 700 : 750) }, label)));

  // Whisky: pick one of the known bottlings of this whisky, or describe a new one.
  let releaseId;
  const rel = releaseFields();
  const relBox = h('div', { class: 'release-new' }, rel.el);
  const releases = spirit && !preset ? (wine.vintages || []) : [];
  const relOpt = (v) => h('button', { type: 'button', class: 'release-opt', 'aria-pressed': 'false', onclick: (e) => pickRelease(v.id, e.currentTarget) },
    h('span', {}, releaseLabel(v), abvLabel(v) ? ` · ${abvLabel(v)}` : ''),
    h('small', {}, [releaseYears(v), v.cask_no && t('cask {no}', { no: v.cask_no }), v.edition].filter(Boolean).join(' · ') || ' '));
  const newOpt = h('button', { type: 'button', class: 'release-opt', 'aria-pressed': 'false', onclick: (e) => pickRelease(null, e.currentTarget) },
    h('span', {}, t('Another bottling')), h('small', {}, t('Enter its details')));
  const pickRelease = (id, el) => {
    releaseId = id;
    for (const b of relPick.querySelectorAll('.release-opt')) { b.classList.toggle('on', b === el); b.setAttribute('aria-pressed', String(b === el)); }
    relBox.hidden = id !== null;
  };
  const relPick = h('div', { class: 'release-pick' }, releases.map(relOpt), newOpt);
  releaseId = preset?.id ?? (releases.length ? undefined : null);
  if (releases.length) relBox.hidden = true;
  const currency = h('select', {}, ['DKK', 'EUR', 'SEK', 'NOK', 'USD', 'GBP', 'CHF'].map((c) => h('option', { value: c }, c)));
  const price = purchasePrice(() => qtyVal, currency);
  const vendor = h('input', { placeholder: t('Where you bought it'), autocomplete: 'off' });
  const date = h('input', { type: 'date', value: new Date().toISOString().slice(0, 10) });
  const notes = h('textarea', { rows: 2, placeholder: t('Anything to remember') });

  const btn = h('button', { class: 'btn btn-primary btn-wide', type: 'submit' }, t('Add to cellar'));
  const form = h('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault(); err.textContent = ''; btn.disabled = true;
    try {
      if (spirit && !preset && releases.length && releaseId === undefined) throw new Error(t('Pick a bottling, or “Another bottling”.'));
      const which = releaseId ? { vintage_id: releaseId }
        : preset ? { vintage_id: preset.id }
        : spirit ? { wine_id: wine.id, ...rel.values() }
        : { wine_id: wine.id, vintage: nv.checked ? 0 : Number(year.value) };
      const res = await api.addBottles({
        ...which, qty: qtyVal, size_ml: Number(size.value),
        purchase_price: price.perBottle(),
        purchase_currency: currency.value, vendor: vendor.value, purchase_date: date.value || null, notes: notes.value,
      });
      toast(tn(qtyVal, 'Added {n} bottle.', 'Added {n} bottles.'));
      go(`/v/${res.vintage_id}`);
    } catch (ex) { err.textContent = ex.message; btn.disabled = false; }
  } },
    h('div', { class: 'wine-row wine-chosen' }, capsule(wine.style),
      h('div', { class: 'wine-main' },
        h('span', { class: 'producer' }, wine.producer_name),
        h('span', { class: 'wine-name' }, wine.name),
        h('span', { class: 'meta' }, isSpirit(wine) ? spiritMeta(wine) : origin(wine)))),
    preset ? null
      : spirit ? h('div', { class: 'field' }, releases.length ? [h('span', {}, t('Which bottling')), relPick] : null, relBox)
      : h('div', { class: 'grid-2 align-end' }, field('Vintage', year),
          h('label', { class: 'check' }, nv, h('span', {}, t('Non-vintage')))),
    h('div', { class: 'field' }, h('span', {}, t('How many')), qty),
    field('Size', size),
    h('div', { class: 'grid-price align-end' }, price.el, field('Currency', currency)), price.hint,
    h('div', { class: 'grid-2' }, field('Bought from', vendor), field('Date', date)),
    field('Notes', notes),
    err, btn);

  mount(root, header(preset ? t('More {what}', { what: isSpirit(wine) ? releaseLabel(preset) : vintageLabel(presetYear) }) : t('Add bottles'), () => findStep(root)), form);
  if (!spirit && !preset && !year.disabled && !year.value) year.focus();
}
