import { h, mount, debounce, clearable } from '../dom.js';
import { api, session } from '../api.js';
import '../insights.css';
import '../whisky.css';
import '../search.css';
import { has } from '../features.js';
import { STYLES, capsule, windowBand, windowStatus, vintageLabel, sizeLabel, origin, isSpirit, releaseLabel, spiritMeta } from '../wine.js';

// Remembered for the session so going back to the list keeps your filters.
// kind ('wine'|'spirit') and missing (a field that must be empty) come from Insights and show as a banner.
const state = { q: '', style: '', sort: 'producer', kind: '', missing: '' };
// Friends view (flag 'friends'): whose cellars are in (null = everyone) and "ready to drink" only.
const shared = { on: false, people: null, ready: false };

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
const urgency = { past: 0, soon: 1, peak: 2, ready: 3, unknown: 4, hold: 5 };

// Mine | Friends switch at the top of the Cellar tab.
function modeSwitch(rerender) {
  if (!has('friends')) return null;
  const btn = (on, label) => h('button', { type: 'button', class: `seg-btn${shared.on === on ? ' on' : ''}`, 'aria-pressed': String(shared.on === on),
    onclick: () => { if (shared.on !== on) { shared.on = on; rerender(); } } }, label);
  return h('div', { class: 'seg mode-seg', role: 'group', 'aria-label': 'Whose cellar' }, btn(false, 'Mine'), btn(true, 'Friends'));
}

const READY = new Set(['ready', 'peak', 'soon', 'past']);

export async function cellarView(root) {
  if (shared.on && has('friends')) return sharedView(root);
  const allRows = await api.cellar();
  const rows = allRows;
  const total = allRows.reduce((n, r) => n + Number(r.bottles), 0);
  const list = h('div', { class: 'list' });

  const draw = () => {
    const q = state.q.toLowerCase();
    let shown = rows.filter((r) =>
      (!state.style || r.style === state.style) &&
      (!state.kind || (state.kind === 'spirit') === isSpirit(r)) &&
      (!state.missing || !String(r[state.missing] ?? '').trim()) &&
      (!q || [r.producer_name, r.wine_name, r.region, r.appellation, r.country, String(r.vintage), r.bottler, r.cask, r.edition, r.spirit_type].join(' ').toLowerCase().includes(q)));
    if (state.sort === 'drink') shown = [...shown].sort((a, b) => urgency[windowStatus(a).key] - urgency[windowStatus(b).key] || (a.drink_until || 9999) - (b.drink_until || 9999));
    if (state.sort === 'vintage') shown = [...shown].sort((a, b) => (a.vintage || 9999) - (b.vintage || 9999));
    if (state.sort === 'age') shown = [...shown].sort((a, b) => (Number(b.age_years) || -1) - (Number(a.age_years) || -1));

    if (!allRows.length) {
      mount(list, h('div', { class: 'empty' },
        h('p', {}, 'Your cellar is empty.'),
        h('a', { class: 'btn btn-primary', href: '#/scan' }, 'Scan your first bottle'),
        h('a', { class: 'link', href: '#/add' }, 'or add one by name')));
      return;
    }
    if (!shown.length) { mount(list, h('p', { class: 'empty-inline' }, 'No bottles match these filters.')); return; }
    mount(list, shown.map(row));
  };

  const search = h('input', { type: 'search', class: 'search', placeholder: 'Search producer, wine, region…', value: state.q,
    'aria-label': 'Search the cellar', oninput: debounce((e) => { state.q = e.target.value; draw(); }, 150) });

  const styleChips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Filter by style' },
    [['', 'All'], ...STYLES.filter(([k]) => allRows.some((r) => r.style === k))].map(([k, label]) =>
      h('button', { type: 'button', class: `chip${state.style === k ? ' on' : ''}`, 'aria-pressed': String(state.style === k),
        onclick: (e) => { state.style = k; for (const c of e.currentTarget.parentNode.children) { c.classList.remove('on'); c.setAttribute('aria-pressed', 'false'); }
          e.currentTarget.classList.add('on'); e.currentTarget.setAttribute('aria-pressed', 'true'); draw(); } },
        k ? capsule(k) : null, label)));

  // From Insights: "Whisky only" / "Wine with no region" — tap ✕ to show everything again.
  function onlyBanner() {
    if (!state.kind && !state.missing) return null;
    const what = state.kind === 'spirit' ? 'Whisky' : state.kind === 'wine' ? 'Wine' : 'Bottles';
    const banner = h('div', { class: 'only-banner' },
      h('span', {}, state.missing ? `${what} with no ${MISSING[state.missing] || state.missing} set` : `${what} only`),
      h('button', { type: 'button', class: 'only-clear', 'aria-label': 'Show everything',
        onclick: () => { state.kind = ''; state.missing = ''; banner.remove(); draw(); } }, '✕'));
    return banner;
  }

  // Wine-only and whisky-only cellars don't need the other kind's sort.
  const spirits = allRows.filter(isSpirit).length;
  const sorts = SORTS.filter(([k]) => (k !== 'age' || spirits) && (k !== 'drink' || spirits < allRows.length));
  if (!sorts.some(([k]) => k === state.sort)) state.sort = 'producer';
  const sortSel = h('select', { class: 'select-small', 'aria-label': 'Sort', onchange: (e) => { state.sort = e.target.value; draw(); } },
    sorts.map(([k, label]) => h('option', { value: k, selected: k === state.sort }, label)));

  mount(root,
    h('header', { class: 'top' },
      h('div', {},
        h('h1', { class: 'title' }, 'Cellar'),
        h('p', { class: 'subtitle subtitle-row' }, total ? `${total} bottle${total === 1 ? '' : 's'}, ${allRows.length} ${spirits === allRows.length ? 'bottling' : 'wine'}${allRows.length === 1 ? '' : 's'}` : `Hi ${session.get()?.name || ''}`,
          // Insights: how those bottles split by type, country, grapes …
          total ? h('a', { class: 'ins-open', href: '#/insights', 'aria-label': 'Cellar insights', title: 'Cellar insights' }, insightsIcon()) : null)),
      h('a', { class: 'btn btn-primary btn-round', href: '#/add', 'aria-label': 'Add bottles' }, '+')),
    modeSwitch(() => cellarView(root)),
    allRows.length ? h('div', { class: 'filters' }, clearable(search), styleChips, h('div', { class: 'filter-row' }, sortSel)) : null,
    onlyBanner(),
    list);
  draw();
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
    h('span', { class: o.me ? 'owner owner-me' : 'owner' }, `${o.me ? 'You' : o.name} ×${o.n}`)]));
}

// The combined cellar of me and my friends (shared.php), read-only. Pick who's coming and
// "Ready to drink" to find bottles for an evening; sort and search work as in my own cellar.
async function sharedView(root) {
  const { people, rows } = await api.shared();
  const name = Object.fromEntries(people.map((p) => [p.id, p]));
  const list = h('div', { class: 'list' });
  const subtitle = h('p', { class: 'subtitle' });
  const friendsCount = people.filter((p) => !p.me).length;
  if (shared.people) shared.people = new Set([...shared.people].filter((id) => name[id]));
  if (!shared.people || !shared.people.size) shared.people = new Set(people.map((p) => p.id));

  // One row per vintage × size across the chosen cellars.
  const combine = () => {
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
  };

  const draw = () => {
    const all = combine();
    const q = state.q.toLowerCase();
    let shown = all.filter((r) =>
      (!state.style || r.style === state.style) &&
      (!shared.ready || isSpirit(r) || READY.has(windowStatus(r).key)) &&
      (!q || [r.producer_name, r.wine_name, r.region, r.appellation, r.country, String(r.vintage), r.bottler, r.cask, r.edition, r.spirit_type].join(' ').toLowerCase().includes(q)));
    if (state.sort === 'drink') shown = [...shown].sort((a, b) => urgency[windowStatus(a).key] - urgency[windowStatus(b).key] || (a.drink_until || 9999) - (b.drink_until || 9999));
    if (state.sort === 'vintage') shown = [...shown].sort((a, b) => (a.vintage || 9999) - (b.vintage || 9999));
    if (state.sort === 'age') shown = [...shown].sort((a, b) => (Number(b.age_years) || -1) - (Number(a.age_years) || -1));
    if (state.sort === 'score') shown = [...shown].sort((a, b) => (Number(b.best_expert_pct) || -1) - (Number(a.best_expert_pct) || -1));
    const bottles = shown.reduce((n, r) => n + r.bottles, 0);
    subtitle.textContent = `${bottles} bottle${bottles === 1 ? '' : 's'} in ${shared.people.size} cellar${shared.people.size === 1 ? '' : 's'}`;
    if (!shown.length) { mount(list, h('p', { class: 'empty-inline' }, all.length ? 'No bottles match these filters.' : 'No bottles in these cellars yet.')); return; }
    mount(list, shown.map(row));
  };

  const chipGroup = (label, items) => h('div', { class: 'chips', role: 'group', 'aria-label': label }, items);
  const toggleChip = (label, isOn, flip, extra = '') => h('button', { type: 'button', class: `chip${extra}${isOn() ? ' on' : ''}`, 'aria-pressed': String(isOn()),
    onclick: (e) => { flip(); e.currentTarget.classList.toggle('on', isOn()); e.currentTarget.setAttribute('aria-pressed', String(isOn())); draw(); } }, label);

  // Who's coming: everyone is in to start with; tap to leave someone out (at least one stays).
  const whoChips = chipGroup('Whose cellars', people.map((p) => toggleChip(p.me ? 'You' : p.name, () => shared.people.has(p.id), () => {
    if (shared.people.has(p.id)) { if (shared.people.size > 1) shared.people.delete(p.id); } else shared.people.add(p.id);
  }, ' chip-person')));

  const styleChips = chipGroup('Filter by style',
    [['', 'All'], ...STYLES.filter(([k]) => rows.some((r) => r.style === k))].map(([k, label]) =>
      h('button', { type: 'button', class: `chip${state.style === k ? ' on' : ''}`, 'aria-pressed': String(state.style === k),
        onclick: (e) => { state.style = k; for (const c of e.currentTarget.parentNode.children) { c.classList.remove('on'); c.setAttribute('aria-pressed', 'false'); }
          e.currentTarget.classList.add('on'); e.currentTarget.setAttribute('aria-pressed', 'true'); draw(); } },
        k ? capsule(k) : null, label)));

  const search = h('input', { type: 'search', class: 'search', placeholder: 'Search producer, wine, region…', value: state.q,
    'aria-label': 'Search the cellars', oninput: debounce((e) => { state.q = e.target.value; draw(); }, 150) });
  const sorts = [...SORTS.filter(([k]) => k !== 'age' || rows.some(isSpirit)), ['score', 'Expert score']];
  if (!sorts.some(([k]) => k === state.sort)) state.sort = 'producer';
  const sortSel = h('select', { class: 'select-small', 'aria-label': 'Sort', onchange: (e) => { state.sort = e.target.value; draw(); } },
    sorts.map(([k, label]) => h('option', { value: k, selected: k === state.sort }, label)));

  mount(root,
    h('header', { class: 'top' },
      h('div', {}, h('h1', { class: 'title' }, 'Cellar'), subtitle),
      h('a', { class: 'btn btn-round', href: '#/friends', 'aria-label': 'Friends', title: 'Friends' }, '+')),
    modeSwitch(() => cellarView(root)),
    friendsCount
      ? h('div', { class: 'filters' },
          h('p', { class: 'filter-label' }, 'Whose cellars'), whoChips,
          clearable(search), styleChips,
          h('div', { class: 'filter-row' }, sortSel,
            toggleChip('Ready to drink', () => shared.ready, () => { shared.ready = !shared.ready; }, ' chip-ready')))
      : null,
    friendsCount ? list : h('div', { class: 'empty' },
      h('p', {}, 'No friends here yet. Invite someone and you’ll see each other’s bottles side by side.'),
      h('a', { class: 'btn btn-primary', href: '#/friends' }, 'Invite a friend')));
  if (friendsCount) draw();
}
