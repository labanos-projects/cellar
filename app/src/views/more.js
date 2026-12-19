import { h, mount, toast } from '../dom.js';
import { api, session, APP_VERSION, backend, setBackend } from '../api.js';
import { isAdmin, has } from '../features.js';
import { isNative, platform, appBuild } from '../native.js';
import { sheet } from '../sheet.js';
import { t, lang, LANGUAGES, deviceLanguage, refreshLang } from '../i18n.js';

// "More" tab: the screens you don't need every day, plus the account.
const ITEMS = [
  ['#/history', 'History', 'Bottles that have left the cellar, by month'],
];
const MAP_ITEM = ['#/map', 'Wine map', 'Your wine by country, region and sub-region'];
const FRIENDS_ITEM = ['#/friends', 'Friends', 'Invite friends and see each other’s cellars'];
const AI_ITEM = ['#/assistants', 'AI assistants', 'Use your cellar from Claude, ChatGPT and other assistants'];
const FEEDBACK_ITEM = ['#/feedback', 'Send feedback', 'Report a problem or suggest something'];
const ACCOUNT_ITEM = ['#/account', 'Account & privacy', 'AI features, privacy policy, delete your account'];
const LANGUAGE_ITEM = ['#/more', 'Language', null];
const ADMIN_ITEMS = [
  ['#/features', 'Features', 'Switch new features on for you, testers or everyone'],
  ['#/more', 'Backend', null],
];

export function moreView(root) {
  const logout = async () => { try { await api.logout(); } catch {} session.clear(); location.hash = '#/'; location.reload(); };
  // Language (flag 'language'): the sub line says what's in use now.
  const langName = (c) => (LANGUAGES.find(([k]) => k === c) || [c, c])[1];
  const chosen = session.get()?.language || null;
  const langSub = chosen ? langName(chosen) : t('Automatic ({language})', { language: langName(lang()) });
  const item = ([href, label, sub]) => h('li', {},
    h('a', { class: 'menu-item', href, onclick: label === 'Language' ? (e) => { e.preventDefault(); languageSheet(); }
      : label === 'Backend' ? (e) => { e.preventDefault(); backendSheet(); } : null },
      h('span', { class: 'menu-text' }, h('span', { class: 'place-name' }, t(label)),
        h('small', {}, label === 'Language' ? langSub : label === 'Backend' ? backendName(backend()) : t(sub))),
      h('span', { class: 'menu-go', 'aria-hidden': 'true' }, '›')));
  mount(root,
    h('header', { class: 'top' }, h('div', {}, h('h1', { class: 'title' }, t('More')))),
    h('ul', { class: 'menu' }, [...(has('friends') ? [FRIENDS_ITEM] : []), ...(has('region_maps') ? [MAP_ITEM] : []), ...ITEMS, ...(has('mcp') ? [AI_ITEM] : []), FEEDBACK_ITEM, ACCOUNT_ITEM,
      ...(has('language') ? [LANGUAGE_ITEM] : []), ...(isAdmin() ? ADMIN_ITEMS : [])].map(item)),
    h('section', { class: 'block account' },
      h('p', { class: 'hint' }, t('Logged in as {email}', { email: session.get()?.email || '' }), h('br'),
        t('App version {v}', { v: appBuild() ? `${APP_VERSION} (${appBuild()})` : APP_VERSION }), isNative ? ` · ${t(platform === 'ios' ? 'iOS app' : 'Android app')}` : '',
        backend() === 'staging' ? ` · ${t('Staging backend')}` : ''),
      h('button', { class: 'btn btn-ghost', onclick: logout }, t('Log out'))));
}

// Pick the app's language: automatic (the phone/browser language when we have it, else English) or a fixed one.
// Saved on the account, so it follows you to other devices; the app redraws in the new language at once.
function languageSheet() {
  const cur = session.get()?.language || '';
  const dev = deviceLanguage();
  const devName = (LANGUAGES.find(([k]) => k === dev) || [dev, dev])[1];
  const opts = [['', t('Automatic'), t('Follows your phone or browser — now {language}', { language: devName })],
    ...LANGUAGES.map(([k, name]) => [k, name, null])];
  const box = h('div', { class: 'picks', role: 'radiogroup', 'aria-label': t('Language') },
    opts.map(([k, name, sub]) => h('label', { class: `pick${k === cur ? ' on' : ''}` },
      h('input', { type: 'radio', name: 'language', value: k, checked: k === cur,
        onchange: () => { for (const p of box.children) p.classList.toggle('on', p.querySelector('input').checked); } }),
      h('span', { 'aria-hidden': 'true' }),   // the capsule column of .pick
      h('span', { class: 'pick-text' }, h('span', { class: 'pick-title', lang: k || null }, name), sub ? h('small', {}, sub) : null))));
  sheet(t('Language'), [box], { onConfirm: async (form) => {
    const val = form.querySelector('input[name=language]:checked')?.value || null;
    const r = await api.setLanguage(val);
    session.set({ ...session.get(), language: r.language || null });
    refreshLang();
    toast(t('Language saved.'));
    window.dispatchEvent(new HashChangeEvent('hashchange'));   // redraw this screen (and the tab bar) in the new language
  } });
}

// Admins only: which server this device talks to. Staging = the Google Cloud copy (Cloud Run + Cloud SQL), filled with a
// copy of the live data by the "Sync one.com → staging" workflow. Changes made there are NOT copied back, and the next
// sync overwrites them. Switching reloads the app; the login usually carries over (sessions are part of the copy).
const backendName = (b) => (b === 'staging' ? t('Staging (Google Cloud)') : t('Live (labanos.dk)'));
function backendSheet() {
  const cur = backend();
  const box = h('div', { class: 'picks', role: 'radiogroup', 'aria-label': t('Backend') },
    ['live', 'staging'].map((k) => h('label', { class: `pick${k === cur ? ' on' : ''}` },
      h('input', { type: 'radio', name: 'backend', value: k, checked: k === cur,
        onchange: () => { for (const p of box.children) p.classList.toggle('on', p.querySelector('input').checked); } }),
      h('span', { 'aria-hidden': 'true' }),
      h('span', { class: 'pick-text' }, h('span', { class: 'pick-title' }, backendName(k)),
        k === 'staging' ? h('small', {}, t('A test copy of the data. Changes there are not kept.')) : null))));
  sheet(t('Backend'), [box], { onConfirm: async (form) => {
    const val = form.querySelector('input[name=backend]:checked')?.value || 'live';
    if (val === cur) return;
    setBackend(val);
    location.hash = '#/';
    location.reload();
  } });
}

// Back button for screens that live under More.
export const backToMore = (title, subtitle) => h('header', { class: 'top top-back' },
  h('button', { class: 'back', onclick: () => { location.hash = '#/more'; }, 'aria-label': t('Back') }, '‹'),
  h('div', {}, h('h1', { class: 'title' }, title), subtitle ? h('p', { class: 'subtitle' }, subtitle) : null));
