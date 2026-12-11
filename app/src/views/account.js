import { h, mount, toast } from '../dom.js';
import { api, session } from '../api.js';
import { backToMore } from './more.js';
import { aiExplanation, privacyLink, setAiConsent } from '../consent.js';
import { sheet } from '../sheet.js';
import '../consent.css';

// More → Account & privacy: Google Gemini on/off, the privacy policy, and deleting the account
// (Apple 5.1.1(v): an app with sign-up must let you delete the account from inside the app).
export async function accountView(root) {
  mount(root, backToMore('Account & privacy'), h('p', { class: 'hint' }, 'Loading…'));
  const info = await api.account();
  const s = session.get();
  if (s) session.set({ ...s, ai_consent: !!info.ai_consent });

  // ── Google Gemini ──────────────────────────────────────────────────────────
  const aiBlock = h('section', { class: 'block' });
  const drawAi = (on) => mount(aiBlock,
    h('div', { class: 'block-head' }, h('h2', {}, 'AI features'),
      h('span', { class: `status${on ? ' on' : ''}` }, on ? 'Allowed' : 'Off')),
    aiExplanation(),
    h('button', { type: 'button', class: `btn ${on ? 'btn-ghost' : 'btn-primary'}`, onclick: async (e) => {
      e.target.disabled = true;
      try {
        const now = await setAiConsent(!on);
        toast(now ? 'Google Gemini is allowed.' : 'Google Gemini is off. Scanning, voice and look-ups are paused.');
        drawAi(now);
      } catch (ex) { toast(ex.message, 'err'); e.target.disabled = false; }
    } }, on ? 'Stop using Google Gemini' : 'Allow Google Gemini'));
  drawAi(!!info.ai_consent);

  // ── Privacy ────────────────────────────────────────────────────────────────
  const privacy = h('section', { class: 'block' },
    h('h2', {}, 'Privacy'),
    h('p', {}, 'What Cellar stores, who sees it and how long it’s kept.'),
    h('p', {}, privacyLink('Read the privacy policy')));

  // ── Delete account ─────────────────────────────────────────────────────────
  const c = info.counts || {};
  const n = (k, one, many) => `${c[k] || 0} ${(c[k] || 0) === 1 ? one : many}`;
  const danger = h('section', { class: 'block danger-zone' },
    h('h2', {}, 'Delete your account'),
    h('p', {}, 'This removes everything that is yours in Cellar, for good:'),
    h('ul', {},
      h('li', {}, `${n('bottles', 'bottle', 'bottles')} and their history`),
      h('li', {}, `${n('notes', 'note', 'notes')} and ${n('ratings', 'rating', 'ratings')} of your own, and your own values`),
      h('li', {}, `${n('watchlist', 'wine', 'wines')} on your watchlist`),
      h('li', {}, `${n('friends', 'friend', 'friends')} (they’ll no longer see your cellar) and invites`),
      h('li', {}, `${n('apps', 'connected AI assistant', 'connected AI assistants')} and access tokens`)),
    h('p', { class: 'hint' }, 'Wines, expert scores and label photos you added to the shared catalogue stay for others, without your name. ',
      info.shared_login ? 'Your login is also used by other labanos.dk apps, so it stays — only your Cellar data goes.' : 'Your login is deleted too.'),
    info.only_admin
      ? h('p', { class: 'form-error' }, 'You’re the only admin, so the account can’t be deleted until someone else is an admin.')
      : h('button', { type: 'button', class: 'btn btn-danger', onclick: confirmDelete }, 'Delete my account…'));

  function confirmDelete() {
    const pass = h('input', { type: 'password', name: 'password', autocomplete: 'current-password', required: true });
    sheet('Delete your account?', h('div', { class: 'consent-text' },
      h('p', {}, 'This can’t be undone. Type your password to confirm.'),
      h('label', { class: 'field' }, h('span', {}, 'Password'), pass)),
    { confirm: 'Delete for good', danger: true, onConfirm: async () => {
      await api.deleteAccount(pass.value);
      session.clear();
      try { sessionStorage.setItem('cellar_deleted', '1'); } catch {}
      history.replaceState(null, '', '#/');   // no hashchange, so the login note survives until the reload
      location.reload();
    } });
  }

  mount(root, backToMore('Account & privacy', session.get()?.email || ''), h('div', { class: 'acct' }, aiBlock, privacy, danger));
}
