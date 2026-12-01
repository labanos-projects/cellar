import { h, mount, debounce, clearable } from '../dom.js';
import { api, session } from '../api.js';
import { has } from '../features.js';
import '../insights.css';
import '../whisky.css';
import '../search.css';
import { STYLES, capsule, windowBand, windowStatus, vintageLabel, sizeLabel, origin, isSpirit, releaseLabel, spiritMeta } from '../wine.js';

// Remembered for the session so going back to the list keeps your filters.
// kind ('wine'|'spirit') and missing (a field that must be empty) come from Insights and show as a banner.
const state = { q: '', style: '', sort: 'producer', kind: '', missing: '' };

// Open the cellar list with a filter set (used by Insights: tap a part to see those bottles).
export function filterCellar({ q = '', style = '', kind = '', missing = '' } = {}) {
  Object.assign(state, { q: q || '', style: style || '', kind: kind || '', missing: missing || '' });
  location.hash = '#/';
}
const MISSING = { region: 'region', country: 'country', style: 'type', spirit_type: 'type', producer_name: 'producer' };

const SORTS = [['producer', 'Producer'], ['drink', 'Drink first'], ['vintage', 'Vintage'], ['age', 'Age (whisky)']];
const urgency = { past: 0, soon: 1, peak: 2, ready: 3, unknown: 4, hold: 5 };

export async function cellarView(root) {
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
          // Insights (behind the flag): how those bottles split by type, country, grapes …
          total && has('insights') ? h('a', { class: 'ins-open', href: '#/insights', 'aria-label': 'Cellar insights', title: 'Cellar insights' }, insightsIcon()) : null)),
      h('a', { class: 'btn btn-primary btn-round', href: '#/add', 'aria-label': 'Add bottles' }, '+')),
    allRows.length ? h('div', { class: 'filters' }, clearable(search), styleChips, h('div', { class: 'filter-row' }, sortSel)) : null,
    onlyBanner(),
    list);
  draw();
}

function row(r) {
  if (isSpirit(r)) return spiritRow(r);
  const size = sizeLabel(Number(r.size_ml));
  return h('a', { class: 'wine-row', href: `#/v/${r.vintage_id}` },
    capsule(r.style),
    h('div', { class: 'wine-main' },
      h('span', { class: 'producer' }, r.producer_name),
      h('span', { class: 'wine-name' }, r.wine_name),
      h('span', { class: 'meta' }, origin(r)),
      windowBand(r)),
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
      r.cask || r.edition ? h('span', { class: 'meta meta-cask' }, r.cask || r.edition) : null),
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
