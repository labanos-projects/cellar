// Asking before anything goes to Google Gemini (Apple guideline 5.1.2(i): disclose and get permission
// before sharing personal data with a third-party AI). The server enforces it too: scan, voice, price
// and picture look-ups answer 403 {reason:'ai_consent'} until the member said yes (me.php).
//
//   hasAiConsent()     – what we know from the session
//   askAiConsent()     – the sheet; resolves true when the member allows it (and saves that)
//   ensureAiConsent()  – true at once if already allowed, else asks
//   aiConsentBlock()   – the same explanation inline, for screens that can't work without it (scan)
import { h, toast } from './dom.js';
import { api, session } from './api.js';
import './consent.css';
import { t } from './i18n.js';

export const PRIVACY_URL = 'https://labanos.dk/cellar/app/privacy.html';

export const hasAiConsent = () => !!session.get()?.ai_consent;

function remember(on) {
  const s = session.get();
  if (s) session.set({ ...s, ai_consent: on });
}

export async function setAiConsent(on) {
  const r = await api.setAiConsent(on);
  remember(!!r.ai_consent);
  return !!r.ai_consent;
}

export const privacyLink = (text = t('Privacy policy')) =>
  h('a', { class: 'link', href: PRIVACY_URL, target: '_blank', rel: 'noopener' }, text);

// What is sent, to whom, and what for. Kept in one place so the sheet, the scan screen and
// More → Account & privacy say the same thing.
export const aiExplanation = () => h('div', { class: 'consent-text' },
  h('p', {}, t('Cellar uses '), h('strong', {}, 'Google Gemini'), t(', an AI service from Google, for:')),
  h('ul', {},
    h('li', {}, h('strong', {}, t('Label scanning')), t(' – the label photo you take or pick')),
    h('li', {}, h('strong', {}, t('Voice')), t(' – your recording or typed request, plus a short list of the wines in your cellar so it can tell which bottle you mean')),
    h('li', {}, h('strong', {}, t('Look-ups')), t(' – the wine’s name and vintage, to find shop prices, pictures and details'))),
  h('p', {}, t('Only what’s needed for that one request is sent. Google doesn’t use it to train or improve its products, and keeps it only for a limited time to prevent abuse.')),
  h('p', { class: 'hint' }, t('You can change your mind any time under More → Account & privacy. Adding bottles by hand works either way. '), privacyLink(t('Read the privacy policy'))));

let open = null;   // one sheet at a time; a second ask joins the first

export function askAiConsent() {
  if (open) return open;
  open = new Promise((resolve) => {
    const err = h('p', { class: 'form-error', role: 'alert' });
    const dlg = h('dialog', { class: 'sheet consent', 'aria-labelledby': 'consent-title' });
    const done = (ok) => { dlg.close(); dlg.remove(); open = null; resolve(ok); };
    const allow = h('button', { type: 'button', class: 'btn btn-primary', onclick: async () => {
      allow.disabled = true; err.textContent = '';
      try { await setAiConsent(true); done(true); }
      catch (ex) { err.textContent = ex.message || t('That didn’t work — try again.'); allow.disabled = false; }
    } }, t('Allow'));
    dlg.append(h('div', { class: 'sheet-form' },
      h('h2', { class: 'sheet-title', id: 'consent-title' }, t('Use Google Gemini?')),
      aiExplanation(), err,
      h('div', { class: 'sheet-actions' },
        h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => done(false) }, t('Not now')), allow)));
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); done(false); });
    document.body.append(dlg);
    dlg.showModal();
    allow.focus();
  });
  return open;
}

export const ensureAiConsent = () => hasAiConsent() ? Promise.resolve(true) : askAiConsent();

// Inline version for the scan screen: explanation + Allow, and a way to add by hand instead.
export function aiConsentBlock(onAllowed) {
  const err = h('p', { class: 'form-error', role: 'alert' });
  const allow = h('button', { type: 'button', class: 'btn btn-primary btn-wide', onclick: async () => {
    allow.disabled = true; err.textContent = '';
    try { await setAiConsent(true); toast('Thanks — scanning is on.'); onAllowed(); }
    catch (ex) { err.textContent = ex.message || t('That didn’t work — try again.'); allow.disabled = false; }
  } }, t('Allow and scan'));
  return h('section', { class: 'block consent-block' },
    h('h2', { class: 'block-title' }, t('Scanning uses Google Gemini')),
    aiExplanation(), err, allow,
    h('a', { class: 'btn btn-ghost btn-wide', href: '#/add' }, t('Add a bottle by hand instead')));
}
