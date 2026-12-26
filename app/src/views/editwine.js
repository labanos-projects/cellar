import { h, toast, go, debounce, AS_TYPED } from '../dom.js';
import { api } from '../api.js';
import { sheet } from '../sheet.js';
import { STYLES, origin, styleLabel, isSpirit, spiritMeta, vintageLabel } from '../wine.js';
import { t, tn } from '../i18n.js';

// Fixing a wine on its page:
//  - wineSheet: typos in the wine itself (producer, name, origin, grapes …) — the catalogue is shared,
//    so the fix reaches everyone with this wine. A different vintage year moves only *your* bottles.
//  - moveSheet: picked the wrong wine when adding — your bottles, note and rating move to the right one;
//    nothing changes for anyone else.

// Labels, hints and placeholders are English keys, translated here.
const field = (label, input, hint) => h('label', { class: 'field' }, h('span', {}, t(label)), input,
  hint ? h('small', { class: 'hint' }, t(hint)) : null);
const text = (value, placeholder) => h('input', { value: value || '', placeholder: placeholder ? t(placeholder) : '', autocomplete: 'off' });
const thisYear = new Date().getFullYear();

// "Merlot 60%, Cabernet Franc 40%" ⇄ [{name, percent}]
export const grapesText = (gs = []) => gs.map((g) => (g.percent ? `${g.name} ${g.percent}%` : g.name)).join(', ');
export function parseGrapes(s) {
  return s.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean).map((x) => {
    const m = x.match(/^(.*\D)\s+(\d{1,3})\s*%?$/);
    return m && Number(m[2]) <= 100 ? { name: m[1].trim(), percent: Number(m[2]) } : { name: x.replace(/\s*%$/, '') };
  });
}

// "" → 0 (NV); throws when it isn't a sensible year.
function yearOf(input) {
  const raw = input.value.trim();
  if (!raw) return 0;
  const y = Number(raw);
  if (!Number.isInteger(y) || y < 1900 || y > thisYear + 1) throw new Error(t('{label}: “{value}” doesn’t look right.', { label: t('Vintage'), value: raw }));
  return y;
}

const movedToast = (r) => toast(r.moved ? tn(r.moved, 'Moved {n} bottle.', 'Moved {n} bottles.') : t('Moved.'));

export function wineSheet({ wine, v, onDone }) {
  const styles = STYLES.filter(([k]) => k !== 'whisky' || wine.style === 'whisky');
  const i = {
    producer: text(wine.producer_name, 'e.g. Château Margaux'),
    name: text(wine.name, 'e.g. Grand Vin'),
    style: h('select', {}, styles.map(([k, label]) => h('option', { value: k, selected: k === wine.style }, label))),
    country: text(wine.country, 'e.g. France'),
    region: text(wine.region, 'e.g. Burgundy'),
    subregion: text(wine.subregion, 'e.g. Chablis'),
    appellation: text(wine.appellation, 'e.g. Chablis Premier Cru'),
    classification: text(wine.classification, 'e.g. 1er Cru'),
    grapes: text(grapesText(wine.grapes), 'e.g. Nebbiolo, or Merlot 60%, Cabernet Franc 40%'),
    year: h('input', { type: 'number', inputmode: 'numeric', min: 1900, max: thisYear + 1, value: Number(v.vintage) || '', placeholder: t('NV') }),
  };
  i.style.value = wine.style || 'red';
  const others = Number(wine.others) || 0;
  sheet('Edit wine', [
    field('Producer', i.producer),
    field('Name', i.name, 'The cuvée or bottling name.'),
    h('div', { class: 'grid-2' }, field('Style', i.style), field('Vintage', i.year)),
    h('small', { class: 'hint' }, t('Empty vintage = non-vintage. A different year moves your bottles, note and rating to that vintage.')),
    h('div', { class: 'grid-2' }, field('Country', i.country), field('Region', i.region)),
    h('div', { class: 'grid-2' }, field('Sub-region', i.subregion), field('Appellation', i.appellation)),
    field('Classification', i.classification),
    field('Grapes', i.grapes, 'Separate with commas. Add a share like “60%” if you know it.'),
    h('p', { class: 'hint' }, others
      ? tn(others, '{n} other person has this wine too — fixes to the wine change it for them as well. If you picked the wrong wine, use “Picked the wrong wine?” at the bottom of the page instead.',
        '{n} other people have this wine too — fixes to the wine change it for them as well. If you picked the wrong wine, use “Picked the wrong wine?” at the bottom of the page instead.')
      : t('Wine details are shared: anyone who adds this wine later gets your fixes. If you picked the wrong wine, use “Picked the wrong wine?” at the bottom of the page instead.')),
  ], { confirm: t('Save'), onConfirm: async () => {
    const val = (k) => i[k].value.trim();
    if (!val('producer')) throw new Error(t('The producer is needed.'));
    if (!val('name')) throw new Error(t('The wine needs a name.'));
    const year = yearOf(i.year);

    const body = {};
    for (const k of ['name', 'style', 'country', 'region', 'subregion', 'appellation', 'classification']) {
      if ((val(k) || null) !== (wine[k] || null)) body[k] = val(k) || null;
    }
    if (body.style) body.kind = body.style === 'whisky' ? 'spirit' : 'wine';
    if (val('producer') !== wine.producer_name) {
      body.producer = { name: val('producer'), country: wine.producer_country || val('country') || null, region: wine.producer_region || null };
    }
    const grapes = parseGrapes(val('grapes'));
    if (grapesText(grapes) !== grapesText(wine.grapes)) body.grapes = grapes;

    let wineId = wine.id;
    if (Object.keys(body).length) {
      try {
        await api.updateWine(wine.id, body);
      } catch (ex) {
        if (ex.status !== 409 || !ex.data?.id) throw ex;
        if (!confirm(t('{name} is already in the app. Move your bottles to that wine instead?', { name: `${val('producer')} ${val('name')}` }))) {
          throw new Error(t('Nothing saved — that wine already exists. Change the name, or move your bottles to it.'));
        }
        wineId = ex.data.id;
      }
    }
    if (wineId !== wine.id || year !== (Number(v.vintage) || 0)) {
      const r = await api.moveBottles({ from_vintage_id: Number(v.id), to_wine_id: wineId, vintage: year });
      movedToast(r);
      go(`/v/${r.vintage_id}`);
      return;
    }
    toast(Object.keys(body).length ? t('Saved.') : t('Nothing changed.'));
    onDone?.();
  } });
}

export function moveSheet({ wine, v }) {
  const spirit = isSpirit(wine);
  let chosen = null; // a wine search row, 'new', or null
  const q = h('input', { ...AS_TYPED, type: 'search', placeholder: spirit ? t('Search distillery or whisky') : t('Search producer or wine'), enterkeyhint: 'search' });
  const picked = h('small', { class: 'hint' });
  const list = h('div', { class: 'release-pick', role: 'listbox', 'aria-label': t('Wines') });
  const year = h('input', { type: 'number', inputmode: 'numeric', min: 1900, max: thisYear + 1, value: Number(v.vintage) || '', placeholder: t('NV') });
  const n = {
    producer: text('', spirit ? 'e.g. Springbank' : 'e.g. Château Margaux'),
    name: text('', spirit ? 'e.g. 10 years' : 'e.g. Grand Vin'),
    style: h('select', {}, STYLES.filter(([k]) => (k === 'whisky') === spirit).map(([k, label]) => h('option', { value: k }, label))),
    country: text('', spirit ? 'e.g. Scotland' : 'e.g. France'),
    region: text('', spirit ? 'e.g. Campbeltown' : 'e.g. Bordeaux'),
  };
  n.style.value = wine.style || (spirit ? 'whisky' : 'red');
  const newBox = h('div', { class: 'new-wine', hidden: true },
    h('div', { class: 'grid-2' }, field(spirit ? 'Distillery' : 'Producer', n.producer), field('Name', n.name)),
    spirit ? null : field('Style', n.style),
    h('div', { class: 'grid-2' }, field('Country', n.country), field('Region', n.region)));

  const meta = (w) => (isSpirit(w) ? spiritMeta(w) : origin(w)) || styleLabel(w.style);
  const choose = (w) => {
    chosen = w;
    newBox.hidden = w !== 'new';
    list.replaceChildren();
    if (w === 'new') {
      if (!n.producer.value) n.producer.value = q.value.trim();
      picked.textContent = t('New — fill in what you know below.');
    } else {
      q.value = `${w.producer_name} ${w.name}`;
      picked.textContent = w.id === wine.id ? t('Same wine — pick the right vintage below.') : meta(w);
    }
  };
  const search = debounce(async () => {
    const s = q.value.trim();
    chosen = null; picked.textContent = ''; newBox.hidden = true;
    if (s.length < 2) { list.replaceChildren(); return; }
    const found = await api.searchWines(s).catch(() => []);
    if (q.value.trim() !== s) return; // a newer search is on its way
    list.replaceChildren(
      ...found.slice(0, 8).map((w) => h('button', { type: 'button', class: 'release-opt', role: 'option', onclick: () => choose(w) },
        h('span', {}, `${w.producer_name} · ${w.name}`), h('small', {}, meta(w)))),
      h('button', { type: 'button', class: 'release-opt', role: 'option', onclick: () => choose('new') },
        h('span', {}, spirit ? t('+ Not listed — add “{name}” as a new whisky', { name: s }) : t('+ Not listed — add “{name}” as a new wine', { name: s }))));
  }, 250);
  q.addEventListener('input', search);

  const now = `${wine.producer_name} ${wine.name}${spirit ? '' : `, ${vintageLabel(v.vintage)}`}`;
  sheet(spirit ? t('Picked the wrong whisky?') : t('Picked the wrong wine?'), [
    h('p', { class: 'hint' }, spirit
      ? t('Now: {now}. Pick the right whisky and your bottles (history too), note and rating move there. Nothing changes for anyone else.', { now })
      : t('Now: {now}. Pick the right wine and your bottles (history too), note and rating move there. Nothing changes for anyone else.', { now })),
    field(spirit ? 'The right whisky' : 'The right wine', q), picked, list, newBox,
    spirit ? h('p', { class: 'hint' }, t('The bottling details (distilled, bottled, age, strength, cask no.) come along.')) : field('Vintage', year, 'Empty = non-vintage.'),
  ], { confirm: t('Move my bottles'), onConfirm: async () => {
    if (!chosen) throw new Error(spirit ? t('Search for the right whisky and pick it from the list.') : t('Search for the right wine and pick it from the list.'));
    const vintage = spirit ? undefined : yearOf(year);
    let wineId;
    if (chosen === 'new') {
      const val = (k) => n[k].value.trim();
      if (!val('producer') || !val('name')) throw new Error(spirit ? t('Give the new whisky a distillery and a name.') : t('Give the new wine a producer and a name.'));
      const style = spirit ? 'whisky' : val('style');
      try {
        wineId = (await api.createWine({
          producer: { name: val('producer'), country: val('country'), region: val('region') },
          name: val('name'), style, kind: spirit ? 'spirit' : 'wine', country: val('country'), region: val('region'),
        })).id;
      } catch (ex) {
        if (ex.status === 409 && ex.data?.id) wineId = ex.data.id; else throw ex;
      }
    } else {
      wineId = chosen.id;
    }
    const r = await api.moveBottles({ from_vintage_id: Number(v.id), to_wine_id: wineId, ...(spirit ? {} : { vintage }) });
    movedToast(r);
    go(`/v/${r.vintage_id}`);
  } });
  q.focus();
}
