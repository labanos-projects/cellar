import { h, mount, toast } from '../dom.js';
import { api, session } from '../api.js';
import { backToMore } from './more.js';
import { aiExplanation, privacyLink, setAiConsent } from '../consent.js';
import { sheet } from '../sheet.js';
import '../consent.css';
import { t, tn } from '../i18n.js';

// More → Account & privacy: Google Gemini on/off, the privacy policy, and deleting the account
// (Apple 5.1.1(v): an app with sign-up must let you delete the account from inside the app).
export async function accountView(root) {
  mount(root, backToMore(t('Account & privacy')), h('p', { class: 'hint' }, t('Loading…')));
  const info = await api.account();
  const s = session.get();
  if (s) session.set({ ...s, ai_consent: !!info.ai_consent });

  // ── Google Gemini ──────────────────────────────────────────────────────────
  const aiBlock = h('section', { class: 'block' });
  const drawAi = (on) => mount(aiBlock,
    h('div', { class: 'block-head' }, h('h2', {}, t('AI features')),
      h('span', { class: `status${on ? ' on' : ''}` }, on ? t('Allowed') : t('Off'))),
    aiExplanation(),
    h('button', { type: 'button', class: `btn ${on ? 'btn-ghost' : 'btn-primary'}`, onclick: async (e) => {
      e.target.disabled = true;
      try {
        const now = await setAiConsent(!on);
        toast(now ? t('Google Gemini is allowed.') : t('Google Gemini is off. Scanning, voice and look-ups are paused.'));
        drawAi(now);
      } catch (ex) { toast(ex.message, 'err'); e.target.disabled = false; }
    } }, on ? t('Stop using Google Gemini') : t('Allow Google Gemini')));
  drawAi(!!info.ai_consent);

  // ── Privacy ────────────────────────────────────────────────────────────────
  const privacy = h('section', { class: 'block' },
    h('h2', {}, t('Privacy')),
    h('p', {}, t('What Cellar stores, who sees it and how long it’s kept.')),
    h('p', {}, privacyLink(t('Read the privacy policy'))));

  // ── Delete account ─────────────────────────────────────────────────────────
  const c = info.counts || {};
  const n = (k, one, many) => tn(c[k] || 0, `{n} ${one}`, `{n} ${many}`);
  const danger = h('section', { class: 'block danger-zone' },
    h('h2', {}, t('Delete your account')),
    h('p', {}, t('This removes everything that is yours in Cellar, for good:')),
    h('ul', {},
      h('li', {}, t('{x} and their history', { x: n('bottles', 'bottle', 'bottles') })),
      h('li', {}, t('{x} and {y} of your own, and your own values', { x: n('notes', 'note', 'notes'), y: n('ratings', 'rating', 'ratings') })),
      h('li', {}, t('{x} on your watchlist', { x: n('watchlist', 'wine', 'wines') })),
      h('li', {}, t('{x} (they’ll no longer see your cellar) and invites', { x: n('friends', 'friend', 'friends') })),
      h('li', {}, t('{x} and access tokens', { x: n('apps', 'connected AI assistant', 'connected AI assistants') }))),
    h('p', { class: 'hint' }, t('Wines, expert scores and label photos you added to the shared catalogue stay for others, without your name. '),
      info.shared_login ? t('Your login is also used by other labanos.dk apps, so it stays — only your Cellar data goes.') : t('Your login is deleted too.')),
    info.only_admin
      ? h('p', { class: 'form-error' }, t('You’re the only admin, so the account can’t be deleted until someone else is an admin.'))
      : h('button', { type: 'button', class: 'btn btn-danger', onclick: confirmDelete }, t('Delete my account…')));

  function confirmDelete() {
    const pass = h('input', { type: 'password', name: 'password', autocomplete: 'current-password', required: true });
    sheet('Delete your account?', h('div', { class: 'consent-text' },
      h('p', {}, t('This can’t be undone. Type your password to confirm.')),
      h('label', { class: 'field' }, h('span', {}, t('Password')), pass)),
    { confirm: t('Delete for good'), danger: true, onConfirm: async () => {
      await api.deleteAccount(pass.value);
      session.clear();
      try { sessionStorage.setItem('cellar_deleted', '1'); } catch {}
      history.replaceState(null, '', '#/');   // no hashchange, so the login note survives until the reload
      location.reload();
    } });
  }

  mount(root, backToMore(t('Account & privacy'), session.get()?.email || ''), h('div', { class: 'acct' }, aiBlock, privacy, danger));
}
