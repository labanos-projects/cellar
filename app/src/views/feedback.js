import { h, mount, toast } from '../dom.js';
import { api, APP_VERSION } from '../api.js';
import { backToMore } from './more.js';
import { platform, appBuild } from '../native.js';
import { shrinkPhoto } from '../photo.js';
import { t, lang, deviceLanguage } from '../i18n.js';

// More → Send feedback: a text box and an optional screenshot. The server mails it to Peter with the
// details below, so a bug report says which build, phone and OS it came from without asking the tester.
// @capacitor/device works on the web too (it reads the user agent there).
async function details() {
  const c = {
    app_version: APP_VERSION,
    build: appBuild() || (platform === 'web' ? 'web' : ''),
    platform,
    language: lang(),
    device_language: deviceLanguage() || navigator.language || '',
    screen: `${window.screen?.width || ''}×${window.screen?.height || ''} @${window.devicePixelRatio || 1}x, view ${window.innerWidth}×${window.innerHeight}`,
    route: (() => { try { return sessionStorage.getItem('cellar_last_route') || ''; } catch { return ''; } })(),
    online: navigator.onLine ? 'yes' : 'no',
  };
  try { c.timezone = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch {}
  try {
    const { Device } = await import('@capacitor/device');
    const d = await Device.getInfo();
    Object.assign(c, { os: d.operatingSystem, os_version: d.osVersion, manufacturer: d.manufacturer, model: d.model,
      virtual: d.isVirtual ? 'yes' : 'no', webview: d.webViewVersion });
  } catch {}
  c.user_agent = navigator.userAgent;
  return c;
}

export async function feedbackView(root) {
  const ctx = await details();
  let shot = null;   // { base64, previewUrl }

  const text = h('textarea', { rows: 7, maxlength: 5000, required: true, class: 'feedback-text',
    placeholder: t('What happened, and what did you expect? Or an idea for Cellar.') });
  const preview = h('div', { class: 'feedback-shot' });
  const file = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async (e) => {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    try { shot = await shrinkPhoto(f, 1600, 0.85); drawShot(); }
    catch { toast(t('The screenshot couldn’t be read.'), 'err'); }
  } });
  const drawShot = () => mount(preview, shot
    ? h('div', { class: 'feedback-shot-row' },
        h('img', { src: shot.previewUrl, alt: t('Screenshot'), class: 'feedback-thumb' }),
        h('button', { type: 'button', class: 'link', onclick: () => { shot = null; drawShot(); } }, t('Remove screenshot')))
    : h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => file.click() }, t('Add a screenshot')));
  drawShot();

  const detailRows = [
    [t('App version'), ctx.build && ctx.build !== 'web' ? `${ctx.app_version} (${ctx.build})` : ctx.app_version],
    [t('Device'), [ctx.manufacturer, ctx.model].filter(Boolean).join(' ')],
    [t('System'), [ctx.os, ctx.os_version].filter(Boolean).join(' ')],
  ].filter(([, v]) => v);

  const err = h('p', { class: 'form-error', role: 'alert' });
  const send = h('button', { type: 'submit', class: 'btn btn-primary btn-wide' }, t('Send feedback'));
  const form = h('form', { class: 'block feedback', onsubmit: async (e) => {
    e.preventDefault();
    err.textContent = '';
    if (!text.value.trim()) { err.textContent = t('Please describe what happened.'); return; }
    send.disabled = true; send.textContent = t('Sending…');
    try {
      await api.feedback({ message: text.value.trim(), screenshot: shot?.base64 || null, context: ctx });
      toast(t('Thanks! Your feedback is on its way.'));
      location.hash = '#/more';
    } catch (ex) {
      err.textContent = ex.message; send.disabled = false; send.textContent = t('Send feedback');
    }
  } },
    h('label', { class: 'field' }, h('span', {}, t('Your message')), text),
    h('p', { class: 'hint' }, t('A screenshot helps: take one of the problem first, then add it here.')),
    preview, file,
    h('details', { class: 'feedback-details' },
      h('summary', {}, t('Sent along with your message')),
      h('ul', {}, detailRows.map(([k, v]) => h('li', {}, h('strong', {}, `${k}: `), v)),
        h('li', {}, t('Your name and email, the screen you came from, language and screen size.')))),
    err, send);

  mount(root, backToMore(t('Send feedback'), t('Report a problem or suggest something.')), form);
  text.focus();
}
