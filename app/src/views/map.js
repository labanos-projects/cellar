import { h, mount } from '../dom.js';
import { isSpirit } from '../wine.js';
import { has } from '../features.js';
import { mapManifest, mapSvg, countPlaces } from '../regions.js';
import { row as cellarRow, cellarRows } from './cellar.js';
import '../map.css';
import { t, tn } from '../i18n.js';

// Region maps (behind the region_maps flag): #/map → countries, #/map/fr → France with its wine regions,
// #/map/fr/burgundy → Burgundy with Chablis, Côte de Nuits … #/map/whisky → whisky countries (Scotland's
// whisky regions), with a Wine | Whisky switch when the whisky flag is on. Each area is shaded by how many bottles you
// have from it and carries a count badge. Tapping an area with its own map opens it; any other area (or a
// row in the list under the map) shows those bottles. Maps are static SVGs from tools/maps/build.py.

const SVG_NS = 'http://www.w3.org/2000/svg';
const bottlesLabel = (n) => tn(n, '{n} bottle', '{n} bottles');
// Country names come from the map manifest in English; shown in the app's language. Regions keep their own names.
const cname = (c) => t(c.name);

// Remembered while the app is open: what you last selected on each map.
const selected = {};
let together = null;   // "You and Anders" when the map shows friends' cellars together

export async function mapView(root, cc, regionId) {
  if (!has('region_maps')) {
    mount(root, header(t('Wine map'), null, null), h('p', { class: 'empty-inline' }, t('The wine map isn’t switched on for you yet.')));
    return;
  }
  // Mine, or the friends' cellars picked on the Cellar tab (Mine | Friends).
  const [m, { rows: all, who }] = await Promise.all([mapManifest(), cellarRows()]);
  together = who;
  const whiskyOn = has('whisky');
  const country = cc && cc !== 'whisky' ? m.countries.find((c) => c.id === cc) : null;
  if (cc && cc !== 'whisky' && !country) { location.hash = '#/map'; return; }
  const kind = cc === 'whisky' || country?.kind === 'whisky' ? 'whisky' : 'wine';
  if (kind === 'whisky' && !whiskyOn) { location.hash = '#/map'; return; }
  // Wine maps count wine, whisky maps count whisky.
  const rows = all.filter((r) => isSpirit(r) === (kind === 'whisky'));
  const counts = countPlaces(rows, m, kind);

  if (!country) return countriesView(root, m, counts, kind, whiskyOn);
  const cCount = counts.country[cc] || { bottles: 0, rows: [] };

  if (!regionId) {
    // Country map: the regions.
    const areas = country.regions.map((r) => ({ ...r, ...(counts.region[`${cc}/${r.id}`] || { bottles: 0, rows: [] }),
      href: r.svg ? `#/map/${cc}/${r.id}` : null }));
    const unplaced = cCount.rows.filter((r) => !areas.some((a) => a.rows.includes(r)));
    return drawMap(root, {
      key: cc, title: cname(country), back: kind === 'whisky' ? '#/map/whisky' : '#/map', svg: country.svg, areas, unplaced,
      total: cCount.bottles, kind: 'regions', unplacedLabel: t('No region set'), source: country.source, whisky: kind === 'whisky',
    });
  }

  const region = country.regions.find((r) => r.id === regionId);
  if (!region?.svg) { location.hash = `#/map/${cc}`; return; }
  const rCount = counts.region[`${cc}/${regionId}`] || { bottles: 0, rows: [] };
  const areas = region.sub.map((s) => ({ ...s, ...(counts.sub[`${cc}/${regionId}/${s.id}`] || { bottles: 0, rows: [] }), href: null }));
  const unplaced = rCount.rows.filter((r) => !areas.some((a) => a.rows.includes(r)));
  return drawMap(root, {
    key: `${cc}/${regionId}`, title: region.name, crumb: cname(country), back: `#/map/${cc}`, svg: region.svg, areas, unplaced,
    total: rCount.bottles, kind: 'sub-regions', unplacedLabel: t('{region}, no sub-region', { region: region.name }), source: country.source,
    whisky: kind === 'whisky',
  });
}

// Back ("‹") steps through history instead of pushing a new entry, so Insights → map → Italy → ‹ → ‹ ends on
// Insights again. Each map page remembers which page opened it (history.state.mapFrom).
const isMapHash = (hash) => /^#\/map(\/|$)/.test(hash || '');
window.addEventListener('hashchange', (e) => {
  if (!isMapHash(location.hash) || history.state?.mapFrom !== undefined) return;
  history.replaceState({ ...(history.state || {}), mapFrom: new URL(e.oldURL).hash || '#/' }, '');
});

// up: the parent map (country → list, region → country), or null on the list (→ the page that opened the map).
// A map opened straight from another page (e.g. the country link on a bottle) goes back to that page.
function goBack(up) {
  const from = history.state?.mapFrom;
  if (from === up || (from && !isMapHash(from))) history.back();
  else location.replace(up || '#/insights');
}

function header(title, subtitle, back) {
  return h('header', { class: 'top top-back' },
    h('button', { class: 'back', onclick: () => goBack(back), 'aria-label': t('Back') }, '‹'),
    h('div', {}, h('h1', { class: 'title' }, title), subtitle ? h('p', { class: 'subtitle' }, subtitle) : null,
      together ? h('p', { class: 'subtitle' }, t('Together: {who}', { who: together })) : null));
}

// #/map (wine) and #/map/whisky — the countries that have a map, and how many bottles come from the rest.
function countriesView(root, m, counts, kind, whiskyOn) {
  const list = m.countries.filter((c) => c.kind === kind).map((c) => ({ c, n: counts.country[c.id]?.bottles || 0 }))
    .sort((a, b) => b.n - a.n || cname(a.c).localeCompare(cname(b.c)));
  const others = new Map();
  for (const r of counts.other) {
    const name = String(r.country || '').trim() || t('Country not set');
    others.set(name, (others.get(name) || 0) + (Number(r.bottles) || 0));
  }
  const kindSwitch = whiskyOn ? h('div', { class: 'seg map-kind', role: 'group', 'aria-label': t('Wine or whisky') },
    [['wine', 'Wine', '#/map'], ['whisky', 'Whisky', '#/map/whisky']].map(([k, label, href]) =>
      h('a', { class: `seg-btn${kind === k ? ' on' : ''}`, href, 'aria-current': kind === k ? 'page' : null }, t(label)))) : null;
  mount(root,
    header(kind === 'whisky' ? t('Whisky map') : t('Wine map'),
      kind === 'whisky' ? t('Your whisky by country and region') : t('Your wine by country and region'), null),
    kindSwitch,
    h('ul', { class: 'map-list' }, list.map(({ c, n }) => h('li', {},
      h('a', { class: 'map-row', href: `#/map/${c.id}` },
        h('span', { class: 'map-row-name' }, cname(c)),
        h('span', { class: 'map-row-count' }, n ? bottlesLabel(n) : t('none yet')),
        h('span', { class: 'menu-go', 'aria-hidden': 'true' }, '›'))))),
    others.size ? h('section', { class: 'block' },
      h('h2', {}, t('No map yet')),
      h('ul', { class: 'map-list map-list-quiet' }, [...others].sort((a, b) => b[1] - a[1]).map(([name, n]) =>
        h('li', {}, h('div', { class: 'map-row' }, h('span', { class: 'map-row-name' }, name),
          h('span', { class: 'map-row-count' }, bottlesLabel(n))))))) : null);
}

// A map with its areas shaded by bottles, the list of areas under it, and the bottles of the selected one.
async function drawMap(root, o) {
  const figure = h('figure', { class: 'map-figure' }, h('div', { class: 'map-loading' }, t('Loading map…')));
  const listEl = h('ul', { class: 'map-list' });
  const picked = h('section', { class: 'block map-picked', 'aria-live': 'polite' });
  const subtitle = [o.crumb, o.total ? bottlesLabel(o.total) : t('No bottles from here yet')].filter(Boolean).join(' · ');
  mount(root, header(o.title, subtitle, o.back), figure, listEl, picked,
    h('p', { class: 'hint map-source' }, o.whisky
      ? `${t('Whisky regions are drawn roughly; a distillery’s region comes from your data first.')} ${o.source}.`
      : `${t('Borders follow municipal lines, so they are close to (not exactly) the official areas.')} ${o.source}.`));

  const max = Math.max(0, ...o.areas.map((a) => a.bottles));
  const level = (n) => (!n ? 0 : Math.min(4, 1 + Math.floor(3 * Math.sqrt(n / max) - 1e-9)));
  const byId = Object.fromEntries(o.areas.map((a) => [a.id, a]));
  const UNPLACED = '_unplaced';

  let svg;
  const choose = (id, { scroll = true } = {}) => {
    const a = byId[id];
    if (a?.href) { location.hash = a.href; return; }
    selected[o.key] = selected[o.key] === id ? null : id;
    const cur = selected[o.key];
    svg?.querySelectorAll('.area').forEach((p) => p.classList.toggle('sel', p.dataset.id === cur));
    listEl.querySelectorAll('.map-row').forEach((r) => r.classList.toggle('sel', r.dataset.id === cur));
    showPicked(cur, scroll);
  };

  const showPicked = (id, scroll) => {
    if (!id) { mount(picked); return; }
    const isUnplaced = id === UNPLACED;
    const a = isUnplaced ? { name: o.unplacedLabel, rows: o.unplaced, bottles: o.unplaced.reduce((n, r) => n + Number(r.bottles), 0) } : byId[id];
    mount(picked,
      h('div', { class: 'block-head' }, h('h2', {}, a.name), h('span', { class: 'hint' }, bottlesLabel(a.bottles))),
      a.rows.length ? h('div', { class: 'list' }, a.rows.map(cellarRow))
        : h('p', { class: 'empty-inline' }, together ? t('No bottles from here in these cellars.') : t('No bottles from here in your cellar.')));
    if (scroll) picked.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // The list under the map: every area with bottles first, then the rest; areas with a map get a ›.
  const sorted = [...o.areas].sort((a, b) => b.bottles - a.bottles || a.name.localeCompare(b.name));
  const areaRow = (a) => h('li', {}, h(a.href ? 'a' : 'button', {
      class: `map-row${a.bottles ? '' : ' map-row-empty'}`, 'data-id': a.id, type: a.href ? null : 'button',
      href: a.href || null, onclick: a.href ? null : () => choose(a.id) },
      h('span', { class: `map-swatch lvl-${level(a.bottles)}`, 'aria-hidden': 'true' }),
      h('span', { class: 'map-row-name' }, a.name),
      h('span', { class: 'map-row-count' }, a.bottles ? String(a.bottles) : '–'),
      a.href ? h('span', { class: 'menu-go', 'aria-hidden': 'true' }, '›') : h('span')));
  // Areas you have bottles from (and areas with their own map) first; the rest folds away.
  const shown = sorted.filter((a) => a.bottles || a.href);
  const rest = sorted.filter((a) => !a.bottles && !a.href);
  const more = rest.length > 3 && shown.length ? h('li', {}, h('button', { type: 'button', class: 'map-more',
    onclick: (e) => { e.currentTarget.parentNode.replaceWith(...rest.map(areaRow)); } },
    o.kind === 'regions' ? t('Show {n} more regions with no bottles', { n: rest.length }) : t('Show {n} more sub-regions with no bottles', { n: rest.length }))) : null;
  mount(listEl,
    shown.map(areaRow),
    more || rest.map(areaRow),
    o.unplaced.length ? h('li', {}, h('button', { type: 'button', class: 'map-row map-row-unplaced', 'data-id': UNPLACED,
      onclick: () => choose(UNPLACED) },
      h('span', { class: 'map-swatch', 'aria-hidden': 'true' }),
      h('span', { class: 'map-row-name' }, o.unplacedLabel),
      h('span', { class: 'map-row-count' }, String(o.unplaced.reduce((n, r) => n + Number(r.bottles), 0))),
      h('span'))) : null);

  // The SVG is our own static file; parse it as XML and adopt the nodes (no innerHTML).
  try {
    const doc = new DOMParser().parseFromString(await mapSvg(o.svg), 'image/svg+xml');
    svg = document.importNode(doc.documentElement, true);
  } catch (e) {
    mount(figure, h('p', { class: 'empty-inline' }, e.message || t('Could not load the map.')));
    return;
  }
  svg.removeAttribute('role');
  svg.setAttribute('aria-label', t('Map of {name}', { name: o.title }));
  for (const p of svg.querySelectorAll('.area')) {
    const a = byId[p.dataset.id];
    if (!a) continue;
    p.classList.add(`lvl-${level(a.bottles)}`);
    if (a.href) p.classList.add('has-map');
    p.setAttribute('tabindex', '0');
    p.setAttribute('role', a.href ? 'link' : 'button');
    p.setAttribute('aria-label', `${a.name}: ${bottlesLabel(a.bottles)}${a.href ? t(', open map') : ''}`);
    p.addEventListener('click', () => choose(a.id, { scroll: !a.href }));
    p.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(a.id); } });
  }
  mount(figure, svg);
  labels(svg, o.areas, level, figure.clientWidth || 360);
  if (selected[o.key] && (byId[selected[o.key]] || selected[o.key] === UNPLACED)) {
    const id = selected[o.key]; selected[o.key] = null; choose(id, { scroll: false });
  }
}

// Names and count badges on the map. Sizes are in map units, worked out from the drawn width so the text is
// ~12 px on any screen. Placed most bottles first; a label that would overlap one already placed is skipped
// (the list under the map still names every area).
function labels(svg, areas, level, widthPx) {
  const W = Number(svg.viewBox.baseVal?.width) || 1000;
  const u = W / widthPx;
  const fs = 12 * u, r = 10 * u, pad = 3 * u;
  const g = document.createElementNS(SVG_NS, 'g');
  g.setAttribute('class', 'labels');
  g.setAttribute('aria-hidden', 'true');
  const boxes = [];
  const free = (b) => !boxes.some((o) => b.x < o.x + o.w && o.x < b.x + b.w && b.y < o.y + o.h && o.y < b.y + b.h);
  const order = [...areas].filter((a) => a.label && (a.bottles || !a.small))
    .sort((a, b) => b.bottles - a.bottles || Number(a.small) - Number(b.small));
  const el = (tag, attrs, text) => {
    const e = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text !== undefined) e.textContent = text;
    return e;
  };
  for (const a of order) {
    let [x, y] = a.label;
    const count = a.bottles ? String(a.bottles) : '';
    const badgeW = count ? Math.max(2 * r, (count.length * 0.62 * fs) + 2 * pad) : 0;
    const textW = a.name.length * 0.56 * fs;
    // Badge centred on the label point with the name to its right (or the name centred when there's no
    // badge). Near the edge of the map the whole label slides inwards so the name isn't cut off.
    const fullW = count ? badgeW + 4 * u + textW : textW;
    let left = count ? x - badgeW / 2 : x - textW / 2;
    left = Math.max(pad, Math.min(left, W - fullW - pad));
    const box = { x: left - pad, y: y - r - pad, w: fullW + 2 * pad, h: 2 * r + 2 * pad };
    if (!free(box)) {
      if (!count) continue;
      // No room for the name: keep the count badge alone if that fits.
      const small = { x: x - badgeW / 2 - pad, y: y - r - pad, w: badgeW + 2 * pad, h: 2 * r + 2 * pad };
      if (!free(small)) continue;
      boxes.push(small);
      g.append(el('rect', { class: 'badge', x: x - badgeW / 2, y: y - r, width: badgeW, height: 2 * r, rx: r }),
        el('text', { class: 'badge-n', x, y, 'font-size': fs }, count));
      continue;
    }
    boxes.push(box);
    if (count) {
      g.append(el('rect', { class: 'badge', x: left, y: y - r, width: badgeW, height: 2 * r, rx: r }),
        el('text', { class: 'badge-n', x: left + badgeW / 2, y, 'font-size': fs }, count),
        el('text', { class: 'name', x: left + badgeW + 4 * u, y, 'font-size': fs }, a.name));
    } else {
      g.append(el('text', { class: 'name name-quiet', x: left, y, 'font-size': fs }, a.name));
    }
  }
  svg.append(g);
}
