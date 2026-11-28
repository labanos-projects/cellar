import { h, mount, toast, go } from '../dom.js';
import { api } from '../api.js';
import { capsule, windowBand, vintageLabel, sizeLabel, styleLabel, money, origin } from '../wine.js';
import { sheet } from '../sheet.js';
import { priceBlock } from './prices.js';

const REMOVE_AS = [['consumed', 'Drank it'], ['gifted', 'Gave it away'], ['sold', 'Sold it'], ['lost', 'Broken or lost']];
const STATUS_TEXT = { consumed: 'Drunk', gifted: 'Given away', sold: 'Sold', lost: 'Broken or lost' };

export async function vintageView(root, id) {
  const v = await api.vintage(id);
  const [wine, bottles, gone, locations] = await Promise.all([
    api.wine(v.wine_id),
    api.bottles({ vintage_id: id }),
    api.bottles({ vintage_id: id, status: 'removed' }),
    api.locations(),
  ]);
  const reload = () => vintageView(root, id);
  const locName = (lid) => locations.find((l) => String(l.id) === String(lid))?.name;

  const removeSheet = (ids) => {
    const note = h('textarea', { rows: 3, placeholder: 'Occasion, who you shared it with, how it tasted…' });
    let as = 'consumed';
    const choices = h('div', { class: 'choices', role: 'radiogroup', 'aria-label': 'What happened' },
      REMOVE_AS.map(([k, label]) => h('button', { type: 'button', role: 'radio', class: `choice${k === as ? ' on' : ''}`,
        'aria-checked': String(k === as),
        onclick: (e) => { as = k; for (const c of choices.children) { c.classList.remove('on'); c.setAttribute('aria-checked', 'false'); }
          e.currentTarget.classList.add('on'); e.currentTarget.setAttribute('aria-checked', 'true'); } }, label)));
    sheet(ids.length > 1 ? `Take out ${ids.length} bottles` : 'Take out a bottle', [
      choices,
      h('label', { class: 'field' }, h('span', {}, 'Note (optional)'), note),
    ], { confirm: 'Take out', onConfirm: async () => {
      await api.removeBottles({ ids, status: as, note: note.value });
      toast(as === 'consumed' ? 'Enjoy! Marked as drunk.' : 'Taken out of the cellar.');
      reload();
    } });
  };

  const windowSheet = () => {
    const f = (name, label) => h('label', { class: 'field field-year' }, h('span', {}, label),
      h('input', { type: 'number', inputmode: 'numeric', min: 1900, max: 2200, name, value: v[name] || '' }));
    const fields = [f('drink_from', 'Drink from'), f('drink_until', 'Drink by'), f('peak_from', 'Peak from'), f('peak_until', 'Peak until')];
    sheet('Drinking window', [h('div', { class: 'grid-2' }, fields),
      h('p', { class: 'hint' }, 'Years. Leave peak empty if you don’t know it.')],
      { confirm: 'Save window', onConfirm: async (box) => {
        const body = { window_source: 'manual' };
        for (const i of box.querySelectorAll('input')) body[i.name] = i.value ? Number(i.value) : null;
        await api.updateVintage(id, body);
        toast('Drinking window saved.');
        reload();
      } });
  };

  const moveSheet = (b) => {
    const sel = h('select', {}, h('option', { value: '' }, 'No place'),
      locations.map((l) => h('option', { value: l.id, selected: String(l.id) === String(b.location_id) }, l.name)));
    const pos = h('input', { type: 'text', value: b.position || '', placeholder: 'e.g. rack B, row 3' });
    sheet('Move bottle', [h('label', { class: 'field' }, h('span', {}, 'Place'), sel),
      h('label', { class: 'field' }, h('span', {}, 'Spot'), pos)],
      { confirm: 'Move', onConfirm: async () => {
        await api.updateBottle(b.id, { location_id: sel.value || null, position: pos.value });
        toast('Bottle moved.');
        reload();
      } });
  };

  const grapes = (wine.grapes || []).map((g) => g.percent ? `${g.name} ${g.percent}%` : g.name).join(', ');
  const facts = [
    ['Style', styleLabel(wine.style)],
    ['Origin', origin(wine)],
    ['Classification', wine.classification],
    ['Grapes', grapes],
    ['Alcohol', v.alcohol_pct ? `${Number(v.alcohol_pct)}%` : ''],
  ].filter(([, val]) => val);

  mount(root,
    h('header', { class: 'top top-back' },
      h('button', { class: 'back', onclick: () => history.length > 1 ? history.back() : go('/'), 'aria-label': 'Back' }, '‹'),
      h('div', {})),
    h('section', { class: `label-card${v.label_image_url ? ' has-photo' : ''}` },
      capsule(wine.style),
      h('div', {},
        h('p', { class: 'producer' }, wine.producer_name),
        h('h1', { class: 'wine-title' }, wine.name),
        h('p', { class: 'vintage-big' }, vintageLabel(v.vintage))),
      v.label_image_url ? h('a', { class: 'label-photo', href: v.label_image_url, target: '_blank', rel: 'noopener' },
        h('img', { src: v.label_image_url, alt: `Label of ${wine.name}`, loading: 'lazy' })) : null),
    h('section', { class: 'block' },
      h('div', { class: 'block-head' }, h('h2', {}, 'Drinking window'),
        h('button', { class: 'link', onclick: windowSheet }, v.drink_from || v.drink_until ? 'Edit' : 'Set')),
      windowBand(v)),
    priceBlock(id, Number((bottles[0] || gone[0])?.size_ml) || 750),
    h('section', { class: 'block' },
      h('div', { class: 'block-head' },
        h('h2', {}, bottles.length ? `In the cellar (${bottles.length})` : 'In the cellar'),
        h('a', { class: 'link', href: `#/add/${id}` }, 'Add more')),
      bottles.length
        ? [h('ul', { class: 'bottles' }, groupBottles(bottles).map((g) => { const b = g[0]; return h('li', { class: 'bottle' },
            h('div', { class: 'bottle-main' },
              h('span', {}, [locName(b.location_id) || 'No place', b.position].filter(Boolean).join(', '),
                g.length > 1 ? h('span', { class: 'bottle-count' }, ` × ${g.length}`) : null),
              h('small', {}, [sizeLabel(Number(b.size_ml)), money(b.purchase_price, b.purchase_currency), b.vendor,
                b.purchase_date && `bought ${b.purchase_date}`].filter(Boolean).join(', '))),
            h('button', { class: 'link', onclick: () => moveSheet(b) }, g.length > 1 ? 'Move one' : 'Move'),
            h('button', { class: 'btn btn-small', onclick: () => removeSheet([b.id]) }, 'Take out')); })),
          h('button', { class: 'btn btn-primary btn-wide', onclick: () => removeSheet([bottles[0].id]) }, 'Drink one')]
        : h('p', { class: 'empty-inline' }, 'None left.')),
    facts.length ? h('section', { class: 'block' }, h('h2', {}, 'About this wine'),
      h('dl', { class: 'facts' }, facts.map(([k, val]) => [h('dt', {}, k), h('dd', {}, val)]))) : null,
    gone.length ? h('section', { class: 'block' }, h('h2', {}, 'Already enjoyed'),
      h('ul', { class: 'history' }, gone.map((b) => h('li', {},
        h('span', {}, `${STATUS_TEXT[b.status] || b.status} ${(b.removed_at || '').slice(0, 10)}`),
        b.removal_note ? h('small', {}, b.removal_note) : null)))) : null,
  );
}

// Bottles bought together and stored together are shown as one line with a count.
function groupBottles(bottles) {
  const groups = new Map();
  for (const b of bottles) {
    const key = [b.location_id, b.position, b.size_ml, b.purchase_price, b.purchase_currency, b.vendor, b.purchase_date, b.notes].join('|');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(b);
  }
  return [...groups.values()];
}
