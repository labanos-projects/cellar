import { h, mount, debounce, clearable } from '../dom.js';
import { api } from '../api.js';
import { capsule, vintageLabel, isSpirit, releaseLabel } from '../wine.js';
import { backToMore } from './more.js';
import '../search.css';

const STATUS_TEXT = { consumed: 'Enjoyed', gifted: 'Given away', sold: 'Sold', lost: 'Broken or lost' };

// "Château" matches "chateau"; every word typed must be found somewhere in the row.
const fold = (x) => String(x || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const haystack = (b) => fold([b.producer_name, b.wine_name, b.bottler, b.country, b.region, b.subregion, b.appellation,
  isSpirit(b) ? releaseLabel(b) : vintageLabel(b.vintage), STATUS_TEXT[b.status], b.removal_note, b.vendor].join(' '));

export async function historyView(root) {
  const rows = (await api.bottles({ status: 'removed' }))
    .sort((a, b) => String(b.removed_at).localeCompare(String(a.removed_at)));
  const hay = new Map(rows.map((b) => [b, haystack(b)]));

  const list = h('div', { class: 'list' });
  const count = h('p', { class: 'hint', 'aria-live': 'polite', style: { margin: '4px 2px 0' } });
  const draw = (q = '') => {
    const words = fold(q).split(/\s+/).filter(Boolean);
    const shown = words.length ? rows.filter((b) => words.every((w) => hay.get(b).includes(w))) : rows;
    count.textContent = words.length ? `${shown.length} of ${rows.length}` : '';
    mount(list, shown.length
      ? groupByMonth(shown).map(([month, items]) => [
          h('h2', { class: 'list-group' }, month),
          items.map((b) => h('a', { class: 'wine-row', href: `#/v/${b.vintage_id}` },
            capsule(b.style),
            h('div', { class: 'wine-main' },
              h('span', { class: 'producer' }, b.producer_name),
              h('span', { class: 'wine-name' }, b.wine_name),
              h('span', { class: 'meta' }, `${STATUS_TEXT[b.status] || b.status} ${String(b.removed_at).slice(8, 10).replace(/^0/, '')}.`,
                b.removal_note ? [' · ', h('span', { class: 'meta-note' }, b.removal_note)] : null)),
            h('div', { class: 'wine-side' }, h('span', { class: 'vintage' }, isSpirit(b) ? releaseLabel(b) : vintageLabel(b.vintage)))))])
      : h('p', { class: 'empty-inline' }, `Nothing in your history matches “${q.trim()}”.`));
  };

  const search = h('input', { type: 'search', class: 'search', placeholder: 'Search producer, wine, region, note…',
    'aria-label': 'Search your history', enterkeyhint: 'search', autocomplete: 'off',
    oninput: debounce((e) => draw(e.target.value), 150) });

  mount(root,
    backToMore('History', rows.length ? `${rows.length} bottle${rows.length === 1 ? '' : 's'} out of the cellar` : 'Bottles you take out show up here.'),
    rows.length
      ? [h('div', { class: 'filters' }, clearable(search), count), list]
      : h('div', { class: 'empty' }, h('p', {}, 'Nothing taken out yet.'), h('a', { class: 'btn', href: '#/' }, 'Go to the cellar')));
  if (rows.length) draw();
}

function groupByMonth(rows) {
  const fmt = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' });
  const groups = new Map();
  for (const r of rows) {
    const d = r.removed_at ? new Date(String(r.removed_at).replace(' ', 'T')) : null;
    const key = d && !isNaN(d) ? fmt.format(d) : 'Earlier';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  return [...groups];
}
