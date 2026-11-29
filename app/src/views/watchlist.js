import { h, mount, toast } from '../dom.js';
import { api } from '../api.js';
import { sheet } from '../sheet.js';
import { capsule, vintageLabel } from '../wine.js';
import { watchSheet, scopeText, kr } from '../watch.js';
import { lookUp } from './scan.js';

// Watchlist: wines you follow in shops. Prices are checked when you press "Check prices"
// (one wine at a time, each a Google search through Gemini). Wines with news come first.
const day = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const today = () => new Date().toISOString().slice(0, 10);
const FLAG_ICON = { target: '🎯', drop: '📉', stock: '🛒', vintage: '🆕' };

export async function watchlistView(root) {
  let entries = await api.watchlist();
  let running = false;
  const list = h('div', { class: 'list' });
  const progress = h('p', { class: 'searching', hidden: true, role: 'status' });
  const checkBtn = h('button', { class: 'btn btn-primary btn-wide', onclick: () => checkAll() }, 'Check prices');
  const subtitle = h('p', { class: 'subtitle' });

  const sorted = () => [...entries].sort((a, b) =>
    (b.flags.length > 0) - (a.flags.length > 0) ||
    `${a.producer_name} ${a.wine_name}`.localeCompare(`${b.producer_name} ${b.wine_name}`) ||
    (a.vintage || 0) - (b.vintage || 0));

  const name = (e) => `${e.producer_name} ${e.wine_name}`;
  const replace = (r) => { entries = r ? entries.map((x) => (x.id === r.id ? r : x)) : entries; draw(); };

  const open = (e) => watchSheet({ entry: e, name: name(e), onDone: (r) => {
    if (r === null) entries = entries.filter((x) => x.id !== e.id);
    replace(r);
  } });

  const row = (e) => {
    const best = e.best;
    return h('button', { type: 'button', class: `wine-row watch-row${e.flags.length ? ' has-news' : ''}`, onclick: () => open(e) },
      capsule(e.style),
      h('div', { class: 'wine-main' },
        h('span', { class: 'producer' }, e.producer_name),
        h('span', { class: 'wine-name' }, e.wine_name),
        h('span', { class: 'meta' }, [scopeText(e), e.owned ? `${e.owned} in cellar` : '', e.target_price ? `target ${kr(e.target_price)}` : '']
          .filter(Boolean).join(' · ')),
        e.note ? h('span', { class: 'meta meta-note' }, e.note) : null,
        e.flags.length ? h('div', { class: 'flags' }, e.flags.map((f) =>
          h('span', { class: `flag flag-${f.key}` }, h('span', { 'aria-hidden': 'true' }, FLAG_ICON[f.key] || '•'), f.text))) : null),
      h('div', { class: 'wine-side' },
        best ? h('span', { class: 'watch-price' }, kr(best.price_home)) : h('span', { class: 'meta' }, e.checked_on ? 'None found' : 'Not checked'),
        best ? h('span', { class: 'size' }, best.shop) : null,
        best && !e.vintage_id ? h('span', { class: 'size' }, vintageLabel(best.vintage)) : null,
        e.checked_on ? h('span', { class: 'size' }, day(e.checked_on)) : null));
  };

  const draw = () => {
    const news = entries.filter((e) => e.flags.length).length;
    const lastDays = entries.map((e) => e.checked_on).filter(Boolean).sort();
    subtitle.textContent = entries.length
      ? [`${entries.length} wine${entries.length === 1 ? '' : 's'}`, news ? `${news} with news` : '',
         lastDays.length ? `last check ${day(lastDays[lastDays.length - 1])}` : 'not checked yet'].filter(Boolean).join(' · ')
      : 'Wines you follow in shops.';
    checkBtn.hidden = !entries.length;
    if (!entries.length) {
      mount(list, h('div', { class: 'empty' },
        h('p', {}, 'Nothing on your watchlist yet.'),
        h('span', {}, 'Open a wine and tap Watch, or look one up here.'),
        h('button', { class: 'btn btn-primary', onclick: addSheet }, 'Look up a wine to watch')));
      return;
    }
    mount(list, sorted().map(row));
  };

  async function checkAll() {
    if (running) return;
    running = true; checkBtn.disabled = true; progress.hidden = false;
    const todo = sorted();
    let news = 0, failed = 0, skipped = 0;
    for (const [i, e] of todo.entries()) {
      mount(progress, h('span', { class: 'spinner', 'aria-hidden': 'true' }), `Checking ${i + 1} of ${todo.length}: ${name(e)}…`);
      try {
        const r = await api.checkWatch(e.id, false);
        if (r.cached) skipped++;
        if (r.flags.length) news++;
        replace(r);
      } catch (ex) {
        failed++;
        if (ex.status === 503) { toast(ex.message, 'err'); break; }
      }
    }
    running = false; checkBtn.disabled = false; progress.hidden = true;
    toast([news ? `${news} with news` : 'No news', skipped ? `${skipped} already checked today` : '',
      failed ? `${failed} couldn’t be checked` : ''].filter(Boolean).join(', ') + '.', failed ? 'err' : 'ok');
  }

  const addSheet = () => {
    const q = h('input', { required: true, placeholder: 'e.g. Tignanello 2021, or Giacomo Conterno Barolo' });
    sheet('Watch a wine', [
      h('label', { class: 'field' }, h('span', {}, 'Which wine?'), q),
      h('p', { class: 'hint' }, 'It’s looked up online. Check the details, then tap Add to watchlist.'),
    ], { confirm: 'Look it up', onConfirm: async () => { lookUp(q.value, { watch: true }); } });
  };

  mount(root,
    h('header', { class: 'top' },
      h('div', {}, h('h1', { class: 'title' }, 'Watchlist'), subtitle),
      h('button', { class: 'btn btn-primary btn-round', onclick: addSheet, 'aria-label': 'Watch a wine' }, '+')),
    checkBtn, progress,
    h('p', { class: 'hint watch-hint', hidden: !entries.length || entries.some((e) => e.checked_on === today()) },
      'Prices are looked up with Google search when you press Check prices. Each wine is checked once a day.'),
    list);
  draw();
}
