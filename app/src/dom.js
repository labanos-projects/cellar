import { t } from './i18n.js';

// Tiny DOM builder. Text always goes in as text nodes (never innerHTML),
// so data from the API can't inject markup.
//   h('button', { class: 'btn', onclick: fn }, 'Save')
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v === null || v === undefined) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function mount(root, ...children) {
  root.replaceChildren();
  append(root, children);
}

let toastTimer;
export function toast(msg, kind = 'ok') {
  let t = document.getElementById('toast');
  if (!t) { t = h('div', { id: 'toast', role: 'status', 'aria-live': 'polite' }); document.body.append(t); }
  t.className = `toast toast-${kind} show`;
  t.textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

export const go = (path) => { location.hash = `#${path}`; };

export function debounce(fn, ms = 250) {
  let id;
  return (...a) => { clearTimeout(id); id = setTimeout(() => fn(...a), ms); };
}

// Spread into search fields: wine names aren't dictionary words, so the phone's keyboard must leave them alone
// ("argiano" is what was meant). String values on purpose: h() would drop a plain false.
export const AS_TYPED = { autocomplete: 'off', autocorrect: 'off', autocapitalize: 'none', spellcheck: 'false' };

// Wraps a search input with a clear (×) button that shows while there is text.
// Clearing fires an 'input' event, so the field's own handler runs as if the user had deleted the text.
export function clearable(input) {
  const btn = h('button', { type: 'button', class: 'search-clear', 'aria-label': t('Clear search'), hidden: !input.value,
    onclick: () => {
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.focus();
    } });
  input.addEventListener('input', () => { btn.hidden = !input.value; });
  return h('div', { class: 'search-wrap' }, input, btn);
}
