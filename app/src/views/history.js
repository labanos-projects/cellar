import { h, mount } from '../dom.js';
import { api } from '../api.js';
import { capsule, vintageLabel, isSpirit, releaseLabel } from '../wine.js';
import { backToMore } from './more.js';

const STATUS_TEXT = { consumed: 'Enjoyed', gifted: 'Given away', sold: 'Sold', lost: 'Broken or lost' };

export async function historyView(root) {
  const rows = (await api.bottles({ status: 'removed' }))
    .sort((a, b) => String(b.removed_at).localeCompare(String(a.removed_at)));

  mount(root,
    backToMore('History', rows.length ? `${rows.length} bottle${rows.length === 1 ? '' : 's'} out of the cellar` : 'Bottles you take out show up here.'),
    rows.length
      ? h('div', { class: 'list' }, groupByMonth(rows).map(([month, items]) => [
          h('h2', { class: 'list-group' }, month),
          items.map((b) => h('a', { class: 'wine-row', href: `#/v/${b.vintage_id}` },
            capsule(b.style),
            h('div', { class: 'wine-main' },
              h('span', { class: 'producer' }, b.producer_name),
              h('span', { class: 'wine-name' }, b.wine_name),
              h('span', { class: 'meta' }, `${STATUS_TEXT[b.status] || b.status} ${String(b.removed_at).slice(8, 10).replace(/^0/, '')}.`,
                b.removal_note ? h('span', { class: 'meta-note' }, b.removal_note) : null)),
            h('div', { class: 'wine-side' }, h('span', { class: 'vintage' }, isSpirit(b) ? releaseLabel(b) : vintageLabel(b.vintage)))))]))
      : h('div', { class: 'empty' }, h('p', {}, 'Nothing taken out yet.'), h('a', { class: 'btn', href: '#/' }, 'Go to the cellar')));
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
