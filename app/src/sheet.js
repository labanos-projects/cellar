import { h } from './dom.js';
import { t } from './i18n.js';

// Bottom sheet built on <dialog>: native focus trapping and Esc-to-close,
// and it reads like a native action sheet once the app is wrapped.
export function sheet(title, body, { confirm = t('Save'), onConfirm, danger = false } = {}) {
  const err = h('p', { class: 'form-error', role: 'alert' });
  const ok = h('button', { type: 'submit', class: `btn ${danger ? 'btn-danger' : 'btn-primary'}` }, confirm);
  const dlg = h('dialog', { class: 'sheet' });
  const close = () => { dlg.close(); dlg.remove(); };
  const form = h('form', { method: 'dialog', onsubmit: async (e) => {
    e.preventDefault();
    err.textContent = ''; ok.disabled = true;
    try { await onConfirm(form); close(); }
    catch (ex) { err.textContent = ex.message || t('That didn’t work.'); ok.disabled = false; }
  } },
    h('h2', { class: 'sheet-title' }, title),
    body, err,
    h('div', { class: 'sheet-actions' },
      h('button', { type: 'button', class: 'btn btn-ghost', onclick: close }, t('Cancel')), ok));
  dlg.append(form);
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) close(); });
  document.body.append(dlg);
  dlg.showModal();
  dlg.querySelector('input, textarea, select')?.focus();
  return dlg;
}
