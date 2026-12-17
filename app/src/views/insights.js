import { h, mount } from '../dom.js';
import { api } from '../api.js';
import { has } from '../features.js';
import { styleLabel, windowStatus, isSpirit } from '../wine.js';
import { filterCellar, cellarRows } from './cellar.js';
import { valueCard } from '../value.js';
import '../insights.css';
import { t, tn } from '../i18n.js';

// Insights: how the bottles in the cellar split — by type, country, grapes …
// for wine, and by region, distillery, age … for whisky. Counted in bottles (not %): a thin bar shows the
// whole at a glance, the list under it gives every part with its bottle count. Tap a row to see those
// bottles in the cellar list (where the cellar search can find them).

// Validated categorical order (dataviz skill: CVD + normal-vision checks pass on --paper). Parts past
// the sixth share the gray "Other" block in the bar; the list still names each one.
const HUES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17'];
const OTHER = '#9AA19C';
const NOT_SET = 'Not set';

const DRINK = { hold: 'Keep', ready: 'Ready', peak: 'At its peak', soon: 'Drink soon', past: 'Past its window' };
const DRINK_ORDER = ['past', 'soon', 'peak', 'ready', 'hold'].map((k) => DRINK[k]);

function grapes(r) {
  const g = String(r.grapes || '').split('|').map((s) => s.trim()).filter(Boolean);
  return g.length > 1 ? 'Blend' : g[0] || null;
}
function ageBand(r) {
  const a = Number(r.age_years);
  if (!a) return 'No age statement';
  return a < 12 ? 'Under 12 years' : a < 18 ? '12–17 years' : a < 25 ? '18–24 years' : '25 years and older';
}
const AGE_ORDER = ['Under 12 years', '12–17 years', '18–24 years', '25 years and older', 'No age statement'];
// The labels above are English keys (parts are grouped and ordered by them); translated when shown.
// Everything else (countries, regions, grapes …) is data and shown as typed.
const FIXED = new Set([NOT_SET, 'Other', 'Blend', 'Independent bottler', 'Distillery bottling', ...Object.values(DRINK), ...AGE_ORDER]);
const shown = (label) => (FIXED.has(label) ? t(label) : label);

// [key, chip label, value of a cellar row, natural order (else largest first), cellar filter for a part,
//  the cellar field behind it (a "Not set" part opens the bottles where that field is empty),
//  true = colour each part like the wine type's capsule in the cellar list (red, white, rosé …)]
const VIEWS = {
  wine: [
    ['type', 'Type', (r) => styleLabel(r.style), null, (r) => ({ style: r.style }), 'style', true],
    ['country', 'Country', (r) => r.country, null, (r) => ({ q: r.country }), 'country'],
    ['region', 'Region', (r) => r.region, null, (r) => ({ q: r.region }), 'region'],
    ['grapes', 'Grapes', grapes, null, null, null],
    ['drink', 'Drinking', (r) => DRINK[windowStatus(r).key], DRINK_ORDER, null, null],
  ],
  spirit: [
    ['region', 'Region', (r) => r.region, null, (r) => ({ q: r.region }), 'region'],
    ['country', 'Country', (r) => r.country, null, (r) => ({ q: r.country }), 'country'],
    ['distillery', 'Distillery', (r) => r.producer_name, null, (r) => ({ q: r.producer_name }), 'producer_name'],
    ['type', 'Type', (r) => r.spirit_type, null, (r) => ({ q: r.spirit_type }), 'spirit_type'],
    ['age', 'Age', ageBand, AGE_ORDER, null, null],
    ['bottling', 'Bottling', (r) => (r.bottler ? 'Independent bottler' : 'Distillery bottling'), null, null, null],
  ],
};

// Remembered while the app is open, so coming back keeps your choice.
const state = { kind: 'wine', view: { wine: 'type', spirit: 'region' } };

// Rows → parts: [{label, bottles, wines, filter}], ordered, "Not set" last.
function split(rows, [, , value, order, filter, field, byStyle]) {
  const parts = new Map();
  for (const r of rows) {
    const label = String(value(r) ?? '').trim() || NOT_SET;
    const p = parts.get(label) || { label, bottles: 0, wines: new Set(),
      filter: label === NOT_SET ? (field ? { missing: field } : null) : filter ? filter(r) : null,
      cap: byStyle ? r.style || 'other' : null };
    p.bottles += Number(r.bottles) || 0;
    p.wines.add(r.wine_id);
    parts.set(label, p);
  }
  const list = [...parts.values()].map((p) => ({ ...p, wines: p.wines.size }));
  const rank = (p) => (p.label === NOT_SET ? 1 : 0);
  list.sort(order
    ? (a, b) => rank(a) - rank(b) || order.indexOf(a.label) - order.indexOf(b.label)
    : (a, b) => rank(a) - rank(b) || b.bottles - a.bottles || a.label.localeCompare(b.label));
  return list;
}

const plural = (n, one, many) => tn(n, `{n} ${one}`, `{n} ${many}`);

export async function insightsView(root) {
  // Mine, or the friends' cellars picked on the Cellar tab (Mine | Friends).
  const { rows: all, who } = await cellarRows();
  // Estimated value (flag 'value'): my own cellar only — friends' purchase prices stay private.
  const worth = has('value') && !who ? await api.cellarValue().catch(() => null) : null;
  const byKind = { wine: all.filter((r) => !isSpirit(r)), spirit: all.filter((r) => isSpirit(r)) };
  const kinds = has('whisky') && byKind.spirit.length ? ['wine', 'spirit'] : ['wine'];
  if (!kinds.includes(state.kind)) state.kind = 'wine';
  if (!byKind.wine.length && kinds.includes('spirit')) state.kind = 'spirit';

  const body = h('div', { class: 'insights' });

  const draw = () => {
    const rows = byKind[state.kind];
    const views = VIEWS[state.kind];
    const view = views.find(([k]) => k === state.view[state.kind]) || views[0];
    const parts = split(rows, view);
    const total = parts.reduce((n, p) => n + p.bottles, 0);
    const wines = new Set(rows.map((r) => r.wine_id)).size;
    const max = Math.max(1, ...parts.map((p) => p.bottles));
    const color = (i, p) => (p.label === NOT_SET || i >= HUES.length ? OTHER : HUES[i]);
    // Wine types use the list's capsule colours (cap-* classes); everything else the validated HUES.
    const paint = (i, p) => (p.cap ? { class: `cap-${p.cap}` } : { style: { background: color(i, p) } });

    // The whole at a glance: one block per part, the tail (and "Not set") folded into one gray block.
    const blocks = [];
    let rest = 0;
    parts.forEach((p, i) => { if (p.cap || (p.label !== NOT_SET && i < HUES.length)) blocks.push([p.label, p.bottles, paint(i, p)]); else rest += p.bottles; });
    if (rest) blocks.push(['Other', rest, { style: { background: OTHER } }]);

    const kindSwitch = kinds.length > 1 ? h('div', { class: 'seg ins-kind', role: 'group', 'aria-label': t('Wine or whisky') },
      kinds.map((k) => h('button', { type: 'button', class: `seg-btn${state.kind === k ? ' on' : ''}`, 'aria-pressed': String(state.kind === k),
        onclick: () => { state.kind = k; draw(); } }, k === 'wine' ? t('Wine') : t('Whisky')))) : null;

    const chips = h('div', { class: 'chips ins-chips', role: 'group', 'aria-label': t('Split by') },
      views.map(([k, label]) => h('button', { type: 'button', class: `chip${view[0] === k ? ' on' : ''}`, 'aria-pressed': String(view[0] === k),
        onclick: () => { state.view[state.kind] = k; draw(); } }, t(label))));

    if (!rows.length) {
      mount(body, kindSwitch, h('p', { class: 'empty-inline' }, who ? t('Nothing in these cellars yet.') : t('Nothing in the cellar yet.')));
      return;
    }

    const row = (p, i) => {
      const inner = [
        h('span', { ...paint(i, p), class: `ins-swatch ${paint(i, p).class || ''}`.trim(), 'aria-hidden': 'true' }),
        h('span', { class: 'ins-name' }, h('span', { class: 'ins-label' }, shown(p.label)),
          h('small', {}, plural(p.wines, state.kind === 'wine' ? 'wine' : 'whisky', state.kind === 'wine' ? 'wines' : 'whiskies'))),
        h('span', { class: 'ins-count' }, String(p.bottles)),
        h('span', { class: 'ins-track', 'aria-hidden': 'true' }, h('span', { class: 'ins-fill', style: { width: `${(p.bottles / max) * 100}%` } })),
      ];
      const label = `${shown(p.label)}: ${plural(p.bottles, 'bottle', 'bottles')}`;
      return h('li', {}, p.filter
        ? h('a', { class: 'ins-row', href: '#/', 'aria-label': t('{what} — show in the cellar', { what: label }), onclick: (e) => { e.preventDefault(); filterCellar({ ...p.filter, kind: kinds.length > 1 ? state.kind : '' }); } }, inner)
        : h('div', { class: 'ins-row', 'aria-label': label }, inner));
    };

    mount(body,
      kindSwitch,
      h('div', { class: 'ins-total' },
        h('span', { class: 'ins-hero' }, String(total)),
        h('span', {}, total === 1 ? t('bottle') : t('bottles'), h('small', {}, plural(wines, state.kind === 'wine' ? 'wine' : 'whisky', state.kind === 'wine' ? 'wines' : 'whiskies')))),
      worth ? valueCard(worth.totals[state.kind]) : null,
      chips,
      h('div', { class: 'ins-bar', role: 'img', 'aria-label': blocks.map(([l, n]) => `${shown(l)} ${n}`).join(', ') },
        blocks.map(([l, n, c]) => h('span', { class: c.class, style: { flexGrow: String(n), ...c.style }, title: `${shown(l)}: ${plural(n, 'bottle', 'bottles')}` }))),
      h('ul', { class: 'ins-list' }, parts.map(row)),
      h('p', { class: 'hint ins-foot' }, parts.some((p) => p.filter) ? (who ? t('Tap a row to see those bottles in the cellar list.') : t('Tap a row to see those bottles in your cellar.')) : ''));
  };

  mount(root,
    h('header', { class: 'top top-back' },
      h('button', { class: 'back', onclick: () => { location.hash = '#/'; }, 'aria-label': t('Back to the cellar') }, '‹'),
      h('div', {}, h('h1', { class: 'title' }, t('Cellar insights')),
        h('p', { class: 'subtitle' }, who ? t('Together: {who}', { who }) : t('How your cellar is made up, in bottles'))),
      // The map of what you're looking at: the whisky map when Insights shows whisky.
      has('region_maps') ? h('a', { class: 'btn btn-small map-open', href: '#/map',
        onclick: (e) => { e.preventDefault(); location.hash = state.kind === 'spirit' ? '#/map/whisky' : '#/map'; } }, t('Map')) : null),
    body);
  draw();
}
