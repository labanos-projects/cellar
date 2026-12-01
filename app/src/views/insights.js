import { h, mount } from '../dom.js';
import { api } from '../api.js';
import { has } from '../features.js';
import { styleLabel, windowStatus, isSpirit } from '../wine.js';
import { filterCellar } from './cellar.js';
import '../insights.css';

// Insights (behind the `insights` flag): how the bottles in the cellar split — by type, country, grapes …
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

// [key, chip label, value of a cellar row, natural order (else largest first), cellar filter for a part]
const VIEWS = {
  wine: [
    ['type', 'Type', (r) => styleLabel(r.style), null, (r) => ({ style: r.style })],
    ['country', 'Country', (r) => r.country, null, (r) => ({ q: r.country })],
    ['region', 'Region', (r) => r.region, null, (r) => ({ q: r.region })],
    ['grapes', 'Grapes', grapes, null, null],
    ['drink', 'Drinking', (r) => DRINK[windowStatus(r).key], DRINK_ORDER, null],
  ],
  spirit: [
    ['region', 'Region', (r) => r.region, null, (r) => ({ q: r.region })],
    ['distillery', 'Distillery', (r) => r.producer_name, null, (r) => ({ q: r.producer_name })],
    ['type', 'Type', (r) => r.spirit_type, null, (r) => ({ q: r.spirit_type })],
    ['age', 'Age', ageBand, AGE_ORDER, null],
    ['bottling', 'Bottling', (r) => (r.bottler ? 'Independent bottler' : 'Distillery bottling'), null, null],
  ],
};

// Remembered while the app is open, so coming back keeps your choice.
const state = { kind: 'wine', view: { wine: 'type', spirit: 'region' } };

// Rows → parts: [{label, bottles, wines, filter}], ordered, "Not set" last.
function split(rows, [, , value, order, filter]) {
  const parts = new Map();
  for (const r of rows) {
    const label = String(value(r) ?? '').trim() || NOT_SET;
    const p = parts.get(label) || { label, bottles: 0, wines: new Set(), filter: label !== NOT_SET && filter ? filter(r) : null };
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

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export async function insightsView(root) {
  if (!has('insights')) { location.hash = '#/more'; return; }
  const all = await api.cellar();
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

    // The whole at a glance: one block per part, the tail (and "Not set") folded into one gray block.
    const blocks = [];
    let rest = 0;
    parts.forEach((p, i) => { if (p.label !== NOT_SET && i < HUES.length) blocks.push([p.label, p.bottles, color(i, p)]); else rest += p.bottles; });
    if (rest) blocks.push(['Other', rest, OTHER]);

    const kindSwitch = kinds.length > 1 ? h('div', { class: 'seg ins-kind', role: 'group', 'aria-label': 'Wine or whisky' },
      kinds.map((k) => h('button', { type: 'button', class: `seg-btn${state.kind === k ? ' on' : ''}`, 'aria-pressed': String(state.kind === k),
        onclick: () => { state.kind = k; draw(); } }, k === 'wine' ? 'Wine' : 'Whisky'))) : null;

    const chips = h('div', { class: 'chips ins-chips', role: 'group', 'aria-label': 'Split by' },
      views.map(([k, label]) => h('button', { type: 'button', class: `chip${view[0] === k ? ' on' : ''}`, 'aria-pressed': String(view[0] === k),
        onclick: () => { state.view[state.kind] = k; draw(); } }, label)));

    if (!rows.length) {
      mount(body, kindSwitch, h('p', { class: 'empty-inline' }, 'Nothing in the cellar yet.'));
      return;
    }

    const row = (p, i) => {
      const inner = [
        h('span', { class: 'ins-swatch', style: { background: color(i, p) }, 'aria-hidden': 'true' }),
        h('span', { class: 'ins-name' }, h('span', { class: 'ins-label' }, p.label),
          h('small', {}, plural(p.wines, state.kind === 'wine' ? 'wine' : 'whisky', state.kind === 'wine' ? 'wines' : 'whiskies'))),
        h('span', { class: 'ins-count' }, String(p.bottles)),
        h('span', { class: 'ins-track', 'aria-hidden': 'true' }, h('span', { class: 'ins-fill', style: { width: `${(p.bottles / max) * 100}%` } })),
      ];
      const label = `${p.label}: ${plural(p.bottles, 'bottle', 'bottles')}`;
      return h('li', {}, p.filter
        ? h('a', { class: 'ins-row', href: '#/', 'aria-label': `${label} — show in the cellar`, onclick: (e) => { e.preventDefault(); filterCellar(p.filter); } }, inner)
        : h('div', { class: 'ins-row', 'aria-label': label }, inner));
    };

    mount(body,
      kindSwitch,
      h('div', { class: 'ins-total' },
        h('span', { class: 'ins-hero' }, String(total)),
        h('span', {}, total === 1 ? 'bottle' : 'bottles', h('small', {}, plural(wines, state.kind === 'wine' ? 'wine' : 'whisky', state.kind === 'wine' ? 'wines' : 'whiskies')))),
      chips,
      h('div', { class: 'ins-bar', role: 'img', 'aria-label': blocks.map(([l, n]) => `${l} ${n}`).join(', ') },
        blocks.map(([l, n, c]) => h('span', { style: { flexGrow: String(n), background: c }, title: `${l}: ${plural(n, 'bottle', 'bottles')}` }))),
      h('ul', { class: 'ins-list' }, parts.map(row)),
      h('p', { class: 'hint ins-foot' }, view[4] ? 'Tap a row to see those bottles in your cellar.' : ''));
  };

  mount(root,
    h('header', { class: 'top top-back' },
      h('button', { class: 'back', onclick: () => { location.hash = '#/'; }, 'aria-label': 'Back to the cellar' }, '‹'),
      h('div', {}, h('h1', { class: 'title' }, 'Cellar insights'), h('p', { class: 'subtitle' }, 'How your cellar is made up, in bottles'))),
    body);
  draw();
}
