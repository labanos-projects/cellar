import { h, mount, debounce, clearable, AS_TYPED } from '../dom.js';
import { api, session } from '../api.js';
import '../insights.css';
import '../whisky.css';
import '../search.css';
import { has } from '../features.js';
import { kr } from '../value.js';
import { STYLES, capsule, windowBand, windowStatus, vintageLabel, sizeLabel, origin, isSpirit, releaseLabel, spiritMeta } from '../wine.js';
import { t, tn } from '../i18n.js';

// Search: every word must appear somewhere (any order, other words in between), so "ratti rosso"
// finds "Renato Ratti Langhe Rosso". Accents and case are ignored ("chateau" finds "Château").
const fold = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const searchWords = (q) => fold(q).split(/[\s,]+/).filter(Boolean);
function matchesSearch(r, words) {
  if (!words.length) return true;
  const text = fold([r.producer_name, r.wine_name, r.region, r.subregion, r.appellation, r.country, r.vintage ? String(r.vintage) : 'nv',
    r.bottler, r.cask, r.edition, r.spirit_type].join(' '));
  return words.every((w) => text.includes(w));
}

// Remembered for the session so going back to the list keeps your filters.
// kind ('wine'|'spirit') and missing (a field that must be empty) come from Insights and show as a banner.
const state = { q: '', style: '', sort: 'producer', kind: '', missing: '' };
// Friends view (flag 'friends'): whose cellars are in (null = everyone) and "ready to drink" only.
const shared = { on: false, people: null, ready: false };

// One row per vintage × size across the chosen cellars, each with owners: [{name, me, n}].
function combineShared(people, rows) {
  const name = Object.fromEntries(people.map((p) => [p.id, p]));
  const by = new Map();
  for (const r of rows) {
    if (!shared.people.has(r.owner_id)) continue;
    const k = `${r.vintage_id}|${r.size_ml}`;
    let c = by.get(k);
    if (!c) { c = { ...r, bottles: 0, owners: [] }; by.set(k, c); }
    c.bottles += r.bottles;
    c.owners.push({ name: name[r.owner_id]?.name || '?', me: !!name[r.owner_id]?.me, n: r.bottles });
  }
  for (const c of by.values()) c.owners.sort((a, b) => (b.me - a.me) || b.n - a.n);
  return [...by.values()];
}

// Who's picked: everyone at first; ids that are no longer friends drop out.
function pickPeople(people) {
  const ids = new Set(people.map((p) => p.id));
  if (shared.people) shared.people = new Set([...shared.people].filter((id) => ids.has(id)));
  if (!shared.people || !shared.people.size) shared.people = ids;
}

// The rows Insights and the maps work on: my cellar, or — in Friends mode — the combined cellars
// picked under "Whose cellars". `who` names them ("You, Anders and Kasia"), null for my own cellar.
export async function cellarRows() {
  if (!(shared.on && has('friends'))) return { rows: await api.cellar(), who: null };
  const { people, rows } = await api.shared();
  pickPeople(people);
  const names = people.filter((p) => shared.people.has(p.id)).map((p) => (p.me ? t('You') : p.name));
  const who = names.length > 1 ? t('{a} and {b}', { a: names.slice(0, -1).join(', '), b: names[names.length - 1] }) : names[0] || '';
  return { rows: combineShared(people, rows), who };
}

// Open the cellar in Friends mode, optionally with one person picked (used by the Friends page).
export function showShared({ only = null } = {}) {
  Object.assign(shared, { on: true, people: only ? new Set([only]) : null });
  location.hash = '#/';
}

// Open the cellar list with a filter set (used by Insights: tap a part to see those bottles).
export function filterCellar({ q = '', style = '', kind = '', missing = '' } = {}) {
  Object.assign(state, { q: q || '', style: style || '', kind: kind || '', missing: missing || '' });
  location.hash = '#/';
}
const MISSING = { region: 'region', country: 'country', style: 'type', spirit_type: 'type', producer_name: 'producer' };

const SORTS = [['producer', 'Producer'], ['drink', 'Drink first'], ['vintage', 'Vintage'], ['age', 'Age (whisky)']];
// Value sorts (flag 'value', my own cellar only): per bottle, unvalued bottles always last.
const VALUE_SORTS = [['value_desc', 'Value, highest first'], ['value_asc', 'Value, lowest first']];
const urgency = { past: 0, soon: 1, peak: 2, ready: 3, unknown: 4, hold: 5 };

// Mine | Friends switch at the top of the Cellar tab.
function modeSwitch(rerender) {
  if (!has('friends')) return null;
  const btn = (on, label) => h('button', { type: 'button', class: `seg-btn${shared.on === on ? ' on' : ''}`, 'aria-pressed': String(shared.on === on),
    onclick: () => { if (shared.on !== on) { shared.on = on; rerender(); } } }, t(label));
  return h('div', { class: 'seg mode-seg', role: 'group', 'aria-label': t('Whose cellar') }, btn(false, 'Mine'), btn(true, t('Friends')));
}

const READY = new Set(['ready', 'peak', 'soon', 'past']);

export async function cellarView(root) {
  if (shared.on && has('friends')) return sharedView(root);
  const [allRows, worth] = await Promise.all([api.cellar(), has('value') ? api.cellarValue().catch(() => null) : null]);
  // Estimated value per bottle for each vintage + size (null = no shop price or estimate yet).
  const valueOf = new Map((worth?.rows || []).map((v) => [`${v.vintage_id}:${v.size_ml}`, v.value?.value ?? null]));
  const rows = allRows.map((r) => ({ ...r, _value: valueOf.get(`${r.vintage_id}:${r.size_ml}`) ?? null }));
  const total = allRows.reduce((n, r) => n + Number(r.bottles), 0);
  const list = h('div', { class: 'list' });

  const draw = () => {
    const words = searchWords(state.q);
    let shown = rows.filter((r) =>
      (!state.style || r.style === state.style) &&
      (!state.kind || (state.kind === 'spirit') === isSpirit(r)) &&
      (!state.missing || !String(r[state.missing] ?? '').trim()) &&
      matchesSearch(r, words));
    if (state.sort === 'drink') shown = [...shown].sort((a, b) => urgency[windowStatus(a).key] - urgency[windowStatus(b).key] || (a.drink_until || 9999) - (b.drink_until || 9999));
    if (state.sort === 'vintage') shown = [...shown].sort((a, b) => (a.vintage || 9999) - (b.vintage || 9999));
    if (state.sort === 'age') shown = [...shown].sort((a, b) => (Number(b.age_years) || -1) - (Number(a.age_years) || -1));
    const byValue = state.sort === 'value_desc' || state.sort === 'value_asc';
    if (byValue) {
      const dir = state.sort === 'value_desc' ? -1 : 1;
      shown = [...shown].sort((a, b) => (a._value === null) - (b._value === null) || dir * ((a._value ?? 0) - (b._value ?? 0)));
    }

    if (!allRows.length) {
      mount(list, h('div', { class: 'empty' },
        h('p', {}, t('Your cellar is empty.')),
        h('a', { class: 'btn btn-primary', href: '#/scan' }, t('Scan your first bottle')),
        h('a', { class: 'link', href: '#/add' }, t('or add one by name'))));
      return;
    }
    if (!shown.length) { mount(list, h('p', { class: 'empty-inline' }, t('No bottles match these filters.'))); return; }
    // Sorted by value: show each bottle's value under the count.
    mount(list, shown.map((r) => {
      const el = row(r);
      if (byValue) el.querySelector('.wine-side')?.append(h('span', { class: 'row-value' }, r._value === null ? t('no value') : `≈ ${kr(r._value)}`));
      return el;
    }));
  };

  const search = h('input', { ...AS_TYPED, type: 'search', class: 'search', placeholder: t('Search producer, wine, region…'), value: state.q,
    'aria-label': t('Search the cellar'), oninput: debounce((e) => { state.q = e.target.value; draw(); }, 150) });

  const styleChips = h('div', { class: 'chips', role: 'group', 'aria-label': t('Filter by style') },
    [['', t('All')], ...STYLES.filter(([k]) => allRows.some((r) => r.style === k))].map(([k, label]) =>
      h('button', { type: 'button', class: `chip${state.style === k ? ' on' : ''}`, 'aria-pressed': String(state.style === k),
        onclick: (e) => { state.style = k; for (const c of e.currentTarget.parentNode.children) { c.classList.remove('on'); c.setAttribute('aria-pressed', 'false'); }
          e.currentTarget.classList.add('on'); e.currentTarget.setAttribute('aria-pressed', 'true'); draw(); } },
        k ? capsule(k) : null, label)));

  // Wine-only and whisky-only cellars don't need the other kind's sort.
  const spirits = allRows.filter(isSpirit).length;
  const sorts = [...SORTS.filter(([k]) => (k !== 'age' || spirits) && (k !== 'drink' || spirits < allRows.length)), ...(worth ? VALUE_SORTS : [])];
  if (!sorts.some(([k]) => k === state.sort)) state.sort = 'producer';
  const sortSel = h('select', { class: 'select-small', 'aria-label': t('Sort'), onchange: (e) => { state.sort = e.target.value; draw(); } },
    sorts.map(([k, label]) => h('option', { value: k, selected: k === state.sort }, t(label))));

  mount(root,
    h('header', { class: 'top' },
      h('div', {},
        h('h1', { class: 'title' }, t('Cellar')),
        h('p', { class: 'subtitle subtitle-row' }, total ? `${tn(total, '{n} bottle', '{n} bottles')}, ${spirits === allRows.length ? tn(allRows.length, '{n} bottling', '{n} bottlings') : tn(allRows.length, '{n} wine', '{n} wines')}` : t('Hi {name}', { name: session.get()?.name || '' }),
          // Insights: how those bottles split by type, country, grapes …
          total ? h('a', { class: 'ins-open', href: '#/insights', 'aria-label': t('Cellar insights'), title: t('Cellar insights') }, insightsIcon()) : null)),
      h('a', { class: 'btn btn-primary btn-round', href: '#/add', 'aria-label': t('Add bottles') }, '+')),
    modeSwitch(() => cellarView(root)),
    allRows.length ? h('div', { class: 'filters' }, clearable(search), styleChips, h('div', { class: 'filter-row' }, sortSel)) : null,
    onlyBanner(draw),
    list);
  draw();
}

// From Insights: "Whisky only" / "Wine with no region" — tap ✕ to show everything again.
function onlyBanner(draw) {
  if (!state.kind && !state.missing) return null;
  const what = state.kind === 'spirit' ? 'Whisky' : state.kind === 'wine' ? 'Wine' : 'Bottles';
  const banner = h('div', { class: 'only-banner' },
    h('span', {}, state.missing ? t('{what} with no {field} set', { what: t(what), field: t(MISSING[state.missing] || state.missing) }) : t(`${what} only`)),
    h('button', { type: 'button', class: 'only-clear', 'aria-label': t('Show everything'),
      onclick: () => { state.kind = ''; state.missing = ''; banner.remove(); draw(); } }, '✕'));
  return banner;
}

// Also used under the region maps (views/map.js).
export function row(r) {
  if (isSpirit(r)) return spiritRow(r);
  const size = sizeLabel(Number(r.size_ml));
  return h('a', { class: 'wine-row', href: `#/v/${r.vintage_id}` },
    capsule(r.style),
    h('div', { class: 'wine-main' },
      h('span', { class: 'producer' }, r.producer_name),
      h('span', { class: 'wine-name' }, r.wine_name),
      h('span', { class: 'meta' }, origin(r)),
      windowBand(r),
      ownersLine(r)),
    h('div', { class: 'wine-side' },
      h('span', { class: 'vintage' }, vintageLabel(r.vintage)),
      h('span', { class: 'count' }, `× ${r.bottles}`),
      size ? h('span', { class: 'size' }, size) : null));
}

// Whisky: no drinking window; the age (or distilled year) where the vintage goes, and the cask below.
function spiritRow(r) {
  const size = sizeLabel(Number(r.size_ml), true);
  return h('a', { class: 'wine-row', href: `#/v/${r.vintage_id}` },
    capsule(r.style),
    h('div', { class: 'wine-main' },
      h('span', { class: 'producer' }, r.producer_name),
      h('span', { class: 'wine-name' }, r.wine_name || r.bottler || r.spirit_type || 'Whisky'),
      h('span', { class: 'meta' }, spiritMeta(r)),
      r.cask || r.edition ? h('span', { class: 'meta meta-cask' }, r.cask || r.edition) : null,
      ownersLine(r)),
    h('div', { class: 'wine-side' },
      h('span', { class: 'vintage' }, releaseLabel(r)),
      h('span', { class: 'count' }, `× ${r.bottles}`),
      size ? h('span', { class: 'size' }, size) : null));
}

// Small bar-chart icon for the Insights button.
function insightsIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', 'M5 20V11M12 20V4M19 20v-6');
  svg.append(p);
  return svg;
}

// Friends view: whose bottles (rows from several cellars), e.g. "You ×2 · Anders ×3".
function ownersLine(r) {
  if (!r.owners) return null;
  return h('span', { class: 'owners' }, r.owners.map((o, i) => [i ? ' · ' : '',
    h('span', { class: o.me ? 'owner owner-me' : 'owner' }, `${o.me ? t('You') : o.name} ×${o.n}`)]));
}

// The combined cellar of me and my friends (shared.php), read-only. Pick who's coming and
// "Ready to drink" to find bottles for an evening; sort and search work as in my own cellar.
async function sharedView(root) {
  const { people, rows } = await api.shared();
  const list = h('div', { class: 'list' });
  const subtitle = h('span', {});
  const friendsCount = people.filter((p) => !p.me).length;
  pickPeople(people);

  const draw = () => {
    const all = combineShared(people, rows);
    const words = searchWords(state.q);
    let shown = all.filter((r) =>
      (!state.style || r.style === state.style) &&
      (!state.kind || (state.kind === 'spirit') === isSpirit(r)) &&
      (!state.missing || !String(r[state.missing] ?? '').trim()) &&
      (!shared.ready || isSpirit(r) || READY.has(windowStatus(r).key)) &&
      matchesSearch(r, words));
    if (state.sort === 'drink') shown = [...shown].sort((a, b) => urgency[windowStatus(a).key] - urgency[windowStatus(b).key] || (a.drink_until || 9999) - (b.drink_until || 9999));
    if (state.sort === 'vintage') shown = [...shown].sort((a, b) => (a.vintage || 9999) - (b.vintage || 9999));
    if (state.sort === 'age') shown = [...shown].sort((a, b) => (Number(b.age_years) || -1) - (Number(a.age_years) || -1));
    if (state.sort === 'score') shown = [...shown].sort((a, b) => (Number(b.best_expert_pct) || -1) - (Number(a.best_expert_pct) || -1));
    const bottles = shown.reduce((n, r) => n + r.bottles, 0);
    subtitle.textContent = `${tn(bottles, '{n} bottle', '{n} bottles')} ${tn(shared.people.size, 'in {n} cellar', 'in {n} cellars')}`;
    if (!shown.length) { mount(list, h('p', { class: 'empty-inline' }, all.length ? t('No bottles match these filters.') : t('No bottles in these cellars yet.'))); return; }
    mount(list, shown.map(row));
  };

  const chipGroup = (label, items) => h('div', { class: 'chips', role: 'group', 'aria-label': label }, items);
  const toggleChip = (label, isOn, flip, extra = '') => h('button', { type: 'button', class: `chip${extra}${isOn() ? ' on' : ''}`, 'aria-pressed': String(isOn()),
    onclick: (e) => { flip(); e.currentTarget.classList.toggle('on', isOn()); e.currentTarget.setAttribute('aria-pressed', String(isOn())); draw(); } }, label);

  // Who's coming: everyone is in to start with; tap to leave someone out (at least one stays).
  const whoChips = chipGroup(t('Whose cellars'), people.map((p) => toggleChip(p.me ? t('You') : p.name, () => shared.people.has(p.id), () => {
    if (shared.people.has(p.id)) { if (shared.people.size > 1) shared.people.delete(p.id); } else shared.people.add(p.id);
  }, ' chip-person')));

  const styleChips = chipGroup(t('Filter by style'),
    [['', t('All')], ...STYLES.filter(([k]) => rows.some((r) => r.style === k))].map(([k, label]) =>
      h('button', { type: 'button', class: `chip${state.style === k ? ' on' : ''}`, 'aria-pressed': String(state.style === k),
        onclick: (e) => { state.style = k; for (const c of e.currentTarget.parentNode.children) { c.classList.remove('on'); c.setAttribute('aria-pressed', 'false'); }
          e.currentTarget.classList.add('on'); e.currentTarget.setAttribute('aria-pressed', 'true'); draw(); } },
        k ? capsule(k) : null, label)));

  const search = h('input', { ...AS_TYPED, type: 'search', class: 'search', placeholder: t('Search producer, wine, region…'), value: state.q,
    'aria-label': t('Search the cellars'), oninput: debounce((e) => { state.q = e.target.value; draw(); }, 150) });
  const sorts = [...SORTS.filter(([k]) => k !== 'age' || rows.some(isSpirit)), ['score', 'Expert score']];
  if (!sorts.some(([k]) => k === state.sort)) state.sort = 'producer';
  const sortSel = h('select', { class: 'select-small', 'aria-label': t('Sort'), onchange: (e) => { state.sort = e.target.value; draw(); } },
    sorts.map(([k, label]) => h('option', { value: k, selected: k === state.sort }, t(label))));

  mount(root,
    h('header', { class: 'top' },
      h('div', {}, h('h1', { class: 'title' }, t('Cellar')),
        h('p', { class: 'subtitle subtitle-row' }, subtitle,
          // Insights and maps follow the switch: they show the cellars picked below.
          friendsCount ? h('a', { class: 'ins-open', href: '#/insights', 'aria-label': t('Insights for these cellars'), title: t('Insights for these cellars') }, insightsIcon()) : null)),
      h('a', { class: 'btn btn-round', href: '#/friends', 'aria-label': t('Friends'), title: t('Friends') }, '+')),
    modeSwitch(() => cellarView(root)),
    friendsCount
      ? h('div', { class: 'filters' },
          h('p', { class: 'filter-label' }, t('Whose cellars')), whoChips,
          clearable(search), styleChips,
          h('div', { class: 'filter-row' }, sortSel,
            toggleChip(t('Ready to drink'), () => shared.ready, () => { shared.ready = !shared.ready; }, ' chip-ready')))
      : null,
    friendsCount ? onlyBanner(draw) : null,
    friendsCount ? list : h('div', { class: 'empty' },
      h('p', {}, t('No friends here yet. Invite someone and you’ll see each other’s bottles side by side.')),
      h('a', { class: 'btn btn-primary', href: '#/friends' }, t('Invite a friend'))));
  if (friendsCount) draw();
}
