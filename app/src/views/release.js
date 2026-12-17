import { h, toast } from '../dom.js';
import { api } from '../api.js';
import { sheet } from '../sheet.js';
import { SPIRIT_TYPES } from '../wine.js';
import '../whisky.css';
import { t } from '../i18n.js';

// Form pieces for whisky: the expression (shared catalogue: name, bottler, type, origin) and
// one release/bottling of it (distilled & bottled year, age, strength, cask, edition).

// Labels, hints and placeholders are English keys, translated here.
const field = (label, input, hint, cls = '') => h('label', { class: `field ${cls}` }, h('span', {}, t(label)), input,
  hint ? h('small', { class: 'hint' }, t(hint)) : null);
const text = (value, placeholder) => h('input', { value: value || '', placeholder: placeholder ? t(placeholder) : '', autocomplete: 'off' });
const numIn = (value, placeholder, mode = 'decimal') => h('input', { inputmode: mode, value: Number(value) ? String(Number(value)).replace('.', ',') : '',
  placeholder: placeholder ? t(placeholder) : '', autocomplete: 'off' });

// "12,5" → 12.5, "" → null; throws with the field name when it isn't a number.
const parse = (input, label, { int = false, min, max } = {}) => {
  const raw = input.value.trim().replace(',', '.');
  if (!raw) return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || (int && !Number.isInteger(n)) || (min !== undefined && n < min) || (max !== undefined && n > max)) {
    throw new Error(t('{label}: “{value}” doesn’t look right.', { label: t(label), value: input.value.trim() }));
  }
  return n;
};

let typeList = 0;
export function expressionFields(w = {}) {
  const listId = `spirit-types-${++typeList}`;
  const i = {
    name: text(w.name, 'e.g. 10 years, Authentic Collection'),
    bottler: text(w.bottler, 'Leave empty if the distillery bottled it'),
    spirit_type: h('input', { value: w.spirit_type || '', list: listId, placeholder: 'Single malt', autocomplete: 'off' }),
    region: text(w.region, 'e.g. Islay, Speyside'),
    country: text(w.country, 'e.g. Scotland'),
  };
  return {
    i,
    el: [
      field('Name', i.name, 'The expression or bottling name.'),
      h('div', { class: 'grid-2' }, field('Bottled by', i.bottler), field('Type', i.spirit_type)),
      h('datalist', { id: listId }, SPIRIT_TYPES.map((x) => h('option', { value: x }))),
      h('div', { class: 'grid-2' }, field('Region', i.region), field('Country', i.country)),
    ],
    values: () => ({ name: i.name.value.trim(), bottler: i.bottler.value.trim() || null,
      spirit_type: i.spirit_type.value.trim() || null, region: i.region.value.trim() || null, country: i.country.value.trim() || null }),
  };
}

export function releaseFields(v = {}, { notes = false } = {}) {
  const thisYear = new Date().getFullYear();
  const i = {
    vintage: numIn(v.vintage, 'e.g. 2007', 'numeric'),
    bottled_year: numIn(v.bottled_year, String(thisYear), 'numeric'),
    age_years: numIn(v.age_years, 'empty = no age'),
    alcohol_pct: numIn(v.alcohol_pct, 'e.g. 46'),
    cask: text(v.cask, 'e.g. Refill sherry hogshead'),
    cask_no: text(v.cask_no, 'e.g. 4064'),
    edition: text(v.edition, 'e.g. Springbank Society, Cask Strength'),
    notes: h('textarea', { rows: 3, placeholder: t('Anything else about this bottling') }, v.notes || ''),
  };
  return {
    i,
    el: [
      h('div', { class: 'grid-2' }, field('Distilled', i.vintage, null, 'field-year'), field('Bottled', i.bottled_year, null, 'field-year')),
      h('div', { class: 'grid-2' }, field('Age (years)', i.age_years), field('Strength (% ABV)', i.alcohol_pct)),
      field('Cask', i.cask),
      h('div', { class: 'grid-2' }, field('Cask no.', i.cask_no), field('Edition / series', i.edition)),
      notes ? field('Notes', i.notes) : null,
    ],
    values: () => {
      const out = {
        vintage: parse(i.vintage, 'Distilled', { int: true, min: 1800, max: thisYear }) || 0,
        bottled_year: parse(i.bottled_year, 'Bottled', { int: true, min: 1800, max: thisYear + 1 }),
        age_years: parse(i.age_years, 'Age', { min: 0, max: 99 }),
        alcohol_pct: parse(i.alcohol_pct, 'Strength', { min: 1, max: 99 }),
        cask: i.cask.value.trim() || null,
        cask_no: i.cask_no.value.trim() || null,
        edition: i.edition.value.trim() || null,
      };
      if (notes) out.notes = i.notes.value.trim() || null;
      if (out.vintage && out.bottled_year && out.bottled_year < out.vintage) throw new Error(t('Bottled can’t be before distilled.'));
      return out;
    },
  };
}

// Edit sheet on the bottling page. The expression part is shared with anyone who has the same whisky.
export function releaseSheet({ wine, v, onDone }) {
  const ex = expressionFields(wine);
  const rel = releaseFields(v, { notes: true });
  sheet('Edit bottling', [
    h('h3', { class: 'sheet-sub' }, wine.producer_name),
    ex.el,
    h('h3', { class: 'sheet-sub' }, t('This bottling')),
    rel.el,
  ], { confirm: t('Save'), onConfirm: async () => {
    const w = ex.values(); const r = rel.values();
    if (!w.name) throw new Error(t('Name is needed.'));
    const changed = Object.keys(w).filter((k) => (w[k] || null) !== (wine[k] || null));
    if (changed.length) await api.updateWine(wine.id, Object.fromEntries(changed.map((k) => [k, w[k]])));
    await api.updateVintage(v.id, r);
    toast('Saved.');
    onDone?.();
  } });
}
