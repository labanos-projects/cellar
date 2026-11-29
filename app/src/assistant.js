import { h, mount, toast } from './dom.js';
import { api } from './api.js';
import { capsule, vintageLabel, origin, windowBand } from './wine.js';
import { canRecord, startRecording } from './voice.js';
import { lookUp } from './views/scan.js';
import './assistant.css';

// The voice assistant behind the mic in the tab bar. Record (or type) → voice.php, where Gemini
// listens to the recording with your cellar as context, turns it into actions → one review card per action → nothing changes until you confirm a card.
// Add hands off to the online lookup and its confirm screen; find only reads.
const STATUS = [['consumed', 'Drank it'], ['gifted', 'Gave it away'], ['sold', 'Sold it'], ['lost', 'Broken or lost']];
const DONE_TEXT = { consumed: 'Marked as drunk', gifted: 'Marked as given away', sold: 'Marked as sold', lost: 'Marked as broken or lost' };
const wineTitle = (c) => `${c.producer_name} ${c.wine_name} ${vintageLabel(c.vintage)}`;

export function openAssistant({ onChange } = {}) {
  let changed = false;
  const dlg = h('dialog', { class: 'sheet assistant', 'aria-label': 'Voice assistant' });
  const close = () => { rec?.cancel(); rec = null; dlg.close(); dlg.remove(); if (changed) onChange?.(); };
  const body = h('div', { class: 'assistant-body' });

  // ── Input: record (tap to start, tap to stop) or type ───────────────────────
  let rec = null, starting = false;
  const status = h('p', { class: 'rec-status', role: 'status', 'aria-live': 'polite' });
  const clock = h('span', { class: 'rec-clock', 'aria-hidden': 'true' });
  const typed = h('input', { type: 'text', class: 'search', placeholder: 'Or type it…', enterkeyhint: 'send', autocomplete: 'off',
    onkeydown: (e) => { if (e.key === 'Enter' && typed.value.trim()) { e.preventDefault(); run({ text: typed.value.trim() }); } } });
  const mic = h('button', { type: 'button', class: 'mic mic-big', 'aria-label': 'Start recording' }, micIcon());
  mic.addEventListener('click', () => { if (starting) return; if (rec) finish(); else record(); });

  async function record() {
    status.textContent = ''; starting = true;
    try {
      rec = await startRecording({
        onTick: (lvl, secs) => {
          mic.style.setProperty('--level', lvl.toFixed(2));
          clock.textContent = `${Math.floor(secs / 60)}:${String(Math.floor(secs % 60)).padStart(2, '0')}`;
        },
        onLimit: () => finish(),
      });
    } catch (e) { rec = null; status.textContent = e.message; return; } finally { starting = false; }
    if (!dlg.open) { rec.cancel(); rec = null; return; } // sheet closed while the mic was starting
    mic.classList.add('on'); mic.setAttribute('aria-label', 'Stop recording — I’m done');
    status.textContent = 'I’m listening. Take your time — tap when you’re done.';
  }
  async function finish() {
    const r = rec; rec = null;
    mic.classList.remove('on'); mic.style.removeProperty('--level');
    try { run({ recording: await r.stop() }); }
    catch (e) { status.textContent = e.message; clock.textContent = ''; mic.setAttribute('aria-label', 'Start recording'); }
  }

  const examples = h('ul', { class: 'examples' },
    ['“Drak en Brangero 2019 med Anders – den var fantastisk”', '“6 Monvigliero 2019, 1200 kr for dem alle”',
      '“Flyt to Barolo til vinkøleskabet”', '“What should I drink soon?”'].map((t) => h('li', {}, t)));

  function listen({ autostart = true, prefill = '' } = {}) {
    typed.value = prefill; status.textContent = ''; clock.textContent = '';
    mount(body,
      canRecord() ? h('div', { class: 'listen' }, mic, clock) : h('p', { class: 'hint' }, 'This browser can’t record, but you can type (or use your keyboard’s mic).'),
      status,
      typed,
      h('p', { class: 'hint' }, 'Add, drink, move or find. For example:'), examples);
    if (prefill) { typed.focus(); typed.setSelectionRange(prefill.length, prefill.length); }
    else if (autostart && canRecord()) record(); else typed.focus();
  }

  // ── Understanding ──────────────────────────────────────────────────────
  async function run({ text, recording }) {
    rec?.cancel(); rec = null;
    mount(body, text ? h('p', { class: 'said' }, `“${text}”`) : null,
      h('p', { class: 'searching' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }),
        recording ? 'Listening to that and working out what you mean…' : 'Working out what you mean…'));
    try {
      const res = await api.voice(recording ? { audio: recording.base64, mime: recording.mime } : { text });
      mount(body,
        h('div', { class: 'heard' },
          h('p', { class: 'said' }, `“${res.text}”`),
          h('button', { type: 'button', class: 'link', onclick: () => listen({ prefill: res.text }) }, 'Not quite? Edit')),
        res.reply ? h('p', { class: 'reply' }, res.reply) : null,
        res.actions.map((a) => actionCard(a, res)),
        h('div', { class: 'sheet-actions' },
          h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => listen() }, 'Say something else'),
          h('button', { type: 'button', class: 'btn', onclick: close }, 'Close')));
    } catch (e) {
      mount(body, text ? h('p', { class: 'said' }, `“${text}”`) : null, h('p', { class: 'form-error' }, e.message),
        h('div', { class: 'sheet-actions' },
          text ? h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => listen({ prefill: text }) }, 'Edit') : null,
          h('button', { type: 'button', class: 'btn btn-primary', onclick: () => listen() }, 'Try again')));
    }
  }

  // ── Review cards ───────────────────────────────────────────────────────
  function actionCard(a, res) {
    if (a.type === 'add') return addCard(a);
    if (a.type === 'find') return findCard(a);
    if (a.type === 'remove' || a.type === 'move') {
      if (!a.candidates.length) return h('div', { class: 'card' }, h('p', { class: 'card-kind' }, a.type === 'remove' ? 'Take out' : 'Move'),
        h('p', {}, 'I couldn’t find that wine in your cellar.'));
      return changeCard(a, res.places);
    }
    return h('div', { class: 'card' }, h('p', {}, 'I didn’t catch an action there. Try “drank…”, “bought…”, “move…” or “do I have…”.'));
  }

  function addCard(a) {
    return h('div', { class: 'card' },
      h('p', { class: 'card-kind' }, 'Add to cellar'),
      h('p', { class: 'card-what' }, a.text),
      h('button', { type: 'button', class: 'btn btn-primary btn-wide', onclick: () => { close(); lookUp(a.text); } }, 'Look it up and review'));
  }

  function findCard(a) {
    if (!a.candidates.length) return h('div', { class: 'card' }, h('p', {}, 'Nothing in your cellar matches.'));
    return h('div', { class: 'card card-find' },
      h('p', { class: 'card-kind' }, `${a.candidates.length} in your cellar`),
      h('div', { class: 'list' }, a.candidates.map((c) => h('a', { class: 'wine-row', href: `#/v/${c.vintage_id}`, onclick: close },
        capsule(c.style),
        h('div', { class: 'wine-main' }, h('span', { class: 'producer' }, c.producer_name), h('span', { class: 'wine-name' }, c.wine_name),
          h('span', { class: 'meta' }, origin(c)), c.places ? h('span', { class: 'meta meta-place' }, c.places) : null, windowBand(c)),
        h('div', { class: 'wine-side' }, h('span', { class: 'vintage' }, vintageLabel(c.vintage)), h('span', { class: 'count' }, `× ${c.in_cellar}`))))));
  }

  // Take out / move: pick the wine if ambiguous, adjust, confirm.
  function changeCard(a, places) {
    const isRemove = a.type === 'remove';
    let pick = a.candidates[0];
    let qty = Math.min(a.qty, pick.in_cellar);
    const err = h('p', { class: 'form-error', role: 'alert' });
    const qtyOut = h('output', { class: 'qty-val' }, String(qty));
    const setQty = (n) => { qty = Math.max(1, Math.min(pick.in_cellar, n)); qtyOut.textContent = String(qty); btn.textContent = label(); };
    const label = () => isRemove ? `Take out ${qty}` : `Move ${qty}`;

    const choices = a.candidates.length > 1 ? h('div', { class: 'picks', role: 'radiogroup', 'aria-label': 'Which one?' },
      a.candidates.map((c, i) => h('label', { class: `pick${i === 0 ? ' on' : ''}` },
        h('input', { type: 'radio', name: `pick-${a.type}-${a.candidates[0].vintage_id}`, checked: i === 0, onchange: (e) => {
          pick = c; for (const p of choices.children) p.classList.toggle('on', p.contains(e.target)); setQty(qty); } }),
        capsule(c.style),
        h('span', { class: 'pick-text' }, h('span', { class: 'pick-title' }, wineTitle(c)),
          h('small', {}, `${c.in_cellar} in cellar${c.places ? `, ${c.places}` : ''}`))))) : null;
    const single = a.candidates.length === 1 ? h('div', { class: 'wine-row wine-chosen' }, capsule(pick.style),
      h('div', { class: 'wine-main' }, h('span', { class: 'producer' }, pick.producer_name), h('span', { class: 'wine-name' }, `${pick.wine_name} ${vintageLabel(pick.vintage)}`),
        h('span', { class: 'meta' }, `${pick.in_cellar} in cellar${pick.places ? `, ${pick.places}` : ''}`))) : null;

    const stepper = h('div', { class: 'stepper' },
      h('button', { type: 'button', class: 'btn btn-small', onclick: () => setQty(qty - 1), 'aria-label': 'One less' }, '−'), qtyOut,
      h('button', { type: 'button', class: 'btn btn-small', onclick: () => setQty(qty + 1), 'aria-label': 'One more' }, '+'));

    let how = a.status || 'consumed';
    const hows = isRemove ? h('div', { class: 'choices', role: 'radiogroup', 'aria-label': 'What happened' },
      STATUS.map(([k, t]) => h('button', { type: 'button', role: 'radio', class: `choice${k === how ? ' on' : ''}`, 'aria-checked': String(k === how),
        onclick: (e) => { how = k; for (const c of hows.children) { c.classList.toggle('on', c === e.currentTarget); c.setAttribute('aria-checked', String(c === e.currentTarget)); } } }, t))) : null;
    const note = isRemove ? h('textarea', { rows: 2, placeholder: 'Note (optional)' }) : null;
    if (note) note.value = a.note || '';
    const to = !isRemove ? h('select', {}, h('option', { value: '' }, 'Choose a place'),
      places.map((p) => h('option', { value: p.id, selected: p.id === a.to_location_id }, p.name))) : null;

    const btn = h('button', { type: 'button', class: 'btn btn-primary btn-wide', onclick: async () => {
      err.textContent = ''; btn.disabled = true;
      try {
        if (isRemove) {
          await api.removeBottles({ vintage_id: pick.vintage_id, qty, status: how, note: note.value.trim() });
          finish(`${DONE_TEXT[how]}: ${qty} × ${wineTitle(pick)}`);
        } else {
          if (!to.value) throw new Error('Choose where they go.');
          const bottles = await api.bottles({ vintage_id: pick.vintage_id });
          const movable = bottles.filter((b) => String(b.location_id || '') !== to.value).slice(0, qty);
          if (!movable.length) throw new Error('They’re already there.');
          for (const b of movable) await api.updateBottle(b.id, { location_id: Number(to.value) });
          finish(`Moved ${movable.length} × ${wineTitle(pick)} to ${to.selectedOptions[0].textContent}`);
        }
      } catch (e) { err.textContent = e.message; btn.disabled = false; }
    } }, label());

    const card = h('div', { class: 'card' },
      h('p', { class: 'card-kind' }, isRemove ? 'Take out of the cellar' : 'Move bottles'),
      choices || single,
      h('div', { class: 'field' }, h('span', {}, 'How many'), stepper),
      hows,
      note,
      to ? h('label', { class: 'field' }, h('span', {}, 'To'), to) : null,
      err, btn);

    function finish(msg) {
      changed = true;
      mount(card, h('p', { class: 'card-done' }, `✓ ${msg}`),
        h('a', { class: 'link', href: `#/v/${pick.vintage_id}`, onclick: close }, 'Open it'));
      toast(msg);
    }
    return card;
  }

  dlg.append(h('div', { class: 'assistant-inner' }, h('h2', { class: 'sheet-title' }, 'Tell me'), body));
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) close(); });
  document.body.append(dlg);
  dlg.showModal();
  listen();
}

export function micIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3');
  svg.append(p);
  return svg;
}
