import { h, mount, debounce } from '../dom.js';
import { api, session } from '../api.js';
import { STYLES, capsule, windowBand, windowStatus, vintageLabel, sizeLabel, origin } from '../wine.js';

// Remembered for the session so going back to the list keeps your filters.
const state = { q: '', style: '', location_id: '', sort: 'producer' };

const SORTS = [['producer', 'Producer'], ['drink', 'Drink first'], ['vintage', 'Vintage']];
const urgency = { past: 0, soon: 1, peak: 2, ready: 3, unknown: 4, hold: 5 };

export async function cellarView(root) {
  const [allRows, locations] = await Promise.all([api.cellar(), api.locations()]);
  let rows = state.location_id ? await api.cellar({ location_id: state.location_id }) : allRows;
  const total = allRows.reduce((n, r) => n + Number(r.bottles), 0);
  const list = h('div', { class: 'list' });

  const draw = () => {
    const q = state.q.toLowerCase();
    let shown = rows.filter((r) =>
      (!state.style || r.style === state.style) &&
      (!q || [r.producer_name, r.wine_name, r.region, r.appellation, r.country, String(r.vintage)].join(' ').toLowerCase().includes(q)));
    if (state.sort === 'drink') shown = [...shown].sort((a, b) => urgency[windowStatus(a).key] - urgency[windowStatus(b).key] || (a.drink_until || 9999) - (b.drink_until || 9999));
    if (state.sort === 'vintage') shown = [...shown].sort((a, b) => (a.vintage || 9999) - (b.vintage || 9999));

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

  const locSel = locations.length ? h('select', { class: 'select-small', 'aria-label': 'Filter by place',
    onchange: async (e) => { state.location_id = e.target.value;
      rows = state.location_id ? await api.cellar({ location_id: state.location_id }) : allRows; draw(); } },
    h('option', { value: '' }, 'All places'),
    locations.map((l) => h('option', { value: l.id, selected: String(l.id) === state.location_id }, l.name))) : null;

  const sortSel = h('select', { class: 'select-small', 'aria-label': 'Sort', onchange: (e) => { state.sort = e.target.value; draw(); } },
    SORTS.map(([k, label]) => h('option', { value: k, selected: k === state.sort }, label)));

  mount(root,
    h('header', { class: 'top' },
      h('div', {},
        h('h1', { class: 'title' }, 'Cellar'),
        h('p', { class: 'subtitle' }, total ? `${total} bottle${total === 1 ? '' : 's'}, ${allRows.length} wine${allRows.length === 1 ? '' : 's'}` : `Hi ${session.get()?.name || ''}`)),
      h('a', { class: 'btn btn-primary btn-round', href: '#/add', 'aria-label': 'Add bottles' }, '+')),
    allRows.length ? h('div', { class: 'filters' }, search, styleChips, h('div', { class: 'filter-row' }, locSel, sortSel)) : null,
    list);
  draw();
}

function row(r) {
  const size = sizeLabel(Number(r.size_ml));
  return h('a', { class: 'wine-row', href: `#/v/${r.vintage_id}` },
    capsule(r.style),
    h('div', { class: 'wine-main' },
      h('span', { class: 'producer' }, r.producer_name),
      h('span', { class: 'wine-name' }, r.wine_name),
      h('span', { class: 'meta' }, origin(r)),
      r.locations ? h('span', { class: 'meta meta-place' }, r.locations) : null,
      windowBand(r)),
    h('div', { class: 'wine-side' },
      h('span', { class: 'vintage' }, vintageLabel(r.vintage)),
      h('span', { class: 'count' }, `× ${r.bottles}`),
      size ? h('span', { class: 'size' }, size) : null));
}
