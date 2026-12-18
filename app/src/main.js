import '@fontsource-variable/source-serif-4';
import './styles.css';
import { h, mount, go } from './dom.js';
import { session, setUnauthorizedHandler, setConsentHandler } from './api.js';
import { askAiConsent, ensureAiConsent } from './consent.js';
import { accountView } from './views/account.js';
import { feedbackView } from './views/feedback.js';
import { loginView } from './views/login.js';
import { cellarView } from './views/cellar.js';
import { vintageView } from './views/vintage.js';
import { addView } from './views/add.js';
import { historyView } from './views/history.js';
import { scanView } from './views/scan.js';
import { watchlistView } from './views/watchlist.js';
import { moreView } from './views/more.js';
import { featuresView } from './views/features.js';
import { insightsView } from './views/insights.js';
import { mapView } from './views/map.js';
import { friendsView, friendAcceptView } from './views/friends.js';
import { assistantsView } from './views/assistants.js';
import './friends.css';
import { refreshFeatures } from './features.js';
import './access.css';
import { signupView, forgotView, confirmView, approveView, resetView } from './views/access.js';
import { openAssistant } from './assistant.js';
import { offerPhoto } from './photolink.js';
import { startNative } from './native.js';
import { t, refreshLang } from './i18n.js';

// Hash routing: works the same on a web host, from a file and in Capacitor.
const routes = [
  [/^\/$/, cellarView, 'cellar'],
  [/^\/v\/(\d+)$/, vintageView, 'cellar'],
  [/^\/add(?:\/(\d+))?$/, addView, 'add'],
  [/^\/scan$/, scanView, 'add'],
  [/^\/watch$/, watchlistView, 'watch'],
  [/^\/more$/, moreView, 'more'],
  [/^\/history$/, historyView, 'more'],
  [/^\/features$/, featuresView, 'more'],
  [/^\/friends$/, friendsView, 'more'],
  [/^\/friend$/, friendAcceptView, 'more'],   // #/friend?t=… (invite link; the view reads t itself)
  [/^\/assistants$/, assistantsView, 'more'],
  [/^\/account$/, accountView, 'more'],
  [/^\/feedback$/, feedbackView, 'more'],
  [/^\/insights$/, insightsView, 'cellar'],
  [/^\/map(?:\/([a-z]{2}|whisky)(?:\/([a-z0-9-]+))?)?$/, mapView, 'cellar'],
];

// The big button in the middle: camera → scan a label (the main way to add). Voice sits in the tab row.
const CAMERA = 'M3 8.5a2 2 0 0 1 2-2h2.2l1.5-2h6.6l1.5 2H19a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM12 9.6a3.7 3.7 0 1 0 0 7.4 3.7 3.7 0 0 0 0-7.4';
const MIC = 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3';

// Cellar: three bottles, one in front (same shape as public/icon.svg).
const TABS = [
  ['cellar', '#/', 'Cellar', 'M8 12C7.4 11 7 10.4 7 9V5.5H5V9C5 10.5 2.5 11 2.5 13V21.5H8M16 12C16.6 11 17 10.4 17 9V5.5H19V9C19 10.5 21.5 11 21.5 13V21.5H16M10.5 2.5H13.5V6.5C13.5 8.5 16 9 16 11.5V21.5H8V11.5C8 9 10.5 8.5 10.5 6.5ZM10 15h4'],
  ['watch', '#/watch', 'Watchlist', 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6'],
  ['more', '#/more', 'More', 'M4 7h16M4 12h16M4 17h16'],
];

const icon = (d) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', d); svg.append(p);
  return svg;
};

const app = document.getElementById('app');

setUnauthorizedHandler(() => { session.clear(); render(); });
setConsentHandler(askAiConsent);

// Pages that work with or without a session (the approve link opens on Peter's
// phone while he is logged in). '#/confirm?t=…' → view(root, { t }).
const PUBLIC = {
  '/signup': signupView,
  '/forgot': forgotView,
  '/confirm': confirmView,
  '/approve': approveView,
  '/reset': (root, q) => resetView(root, q, render),
};

// Scroll: a new page starts at the top, but going back to a page (browser back, or its tab in the
// tab bar) puts you where you were. Tapping the tab of the page you're on scrolls it to the top.
const scrollAt = {};          // hash → scrollY when you left it
let shownHash = null;         // the page on screen
let restoreNext = false;      // set by tab taps
// Each history entry gets a number the first time we show it; an entry that already has one is a
// back/forward visit. (popstate can't tell: Chrome fires it for every hash link too.)
let entrySeq = Number(history.state?.entry) || 0;
const isReturnVisit = () => {
  if (history.state?.entry !== undefined) return true;
  history.replaceState({ ...(history.state || {}), entry: ++entrySeq }, '');
  return false;
};
const hashNow = () => location.hash || '#/';
const toTop = () => window.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });

function render() {
  refreshLang();   // after a login, a flag change or a new choice under More → Language
  const [pubPath, qs] = location.hash.replace(/^#/, '').split('?');
  if (PUBLIC[pubPath]) {
    window.scrollTo(0, 0);
    Promise.resolve(PUBLIC[pubPath](app, Object.fromEntries(new URLSearchParams(qs || '')))).catch(() => {});
    return;
  }
  // An invite link (or an assistant's photo link) opened while logged out: log in first, then land on it.
  if (!session.get()?.token) { mount(app, loginView({ onLogin: () => { if (pubPath !== '/friend' && !/^\/v\/\d+$/.test(pubPath)) go('/'); render(); },
    note: pubPath === '/friend' ? t('Log in to answer the friend invite. New here? Request access first, then open the link again.') : null })); return; }
  // Just logged in (or an older session): fetch flags + admin status, redraw when they arrive.
  if (!Array.isArray(session.get().features)) refreshFeatures(render, { force: true });
  const path = pubPath || '/';
  let view = cellarView, params = [], tab = 'cellar';
  for (const [re, v, t] of routes) {
    const m = path.match(re);
    if (m) { view = v; params = m.slice(1); tab = t; break; }
  }
  const main = h('main', { class: 'screen', id: 'screen' });
  const tabLink = ([key, href, label, d]) =>
    h('a', { href, class: `tab${key === tab ? ' active' : ''}`, 'aria-current': key === tab ? 'page' : false,
      onclick: (e) => { if (hashNow() === href) { e.preventDefault(); toTop(); } else restoreNext = true; } },
      icon(d), h('span', {}, t(label)));
  // Middle: the camera opens label scanning (Add screens count as its tab). Voice (add, drink or find
  // by speaking) is the second tab and opens the assistant sheet from any screen.
  const nav = h('nav', { class: 'tabs with-mic', 'aria-label': t('Main') },
    tabLink(TABS[0]),
    h('button', { type: 'button', class: 'tab tab-btn', 'aria-label': t('Voice: add, drink or find'),
      onclick: async () => { if (await ensureAiConsent()) openAssistant({ onChange: render }); } }, icon(MIC), h('span', {}, t('Voice'))),
    h('div', { class: 'tab-mic' }, h('a', { href: '#/scan', class: tab === 'add' ? 'active' : '', 'aria-label': t('Scan a label'),
      'aria-current': tab === 'add' ? 'page' : false }, icon(CAMERA))),
    TABS.slice(1).map(tabLink));
  // Remember where we were on the page we're leaving; a redraw of the same page (e.g. new feature flags) keeps its place.
  const here = hashNow();
  if (!here.startsWith('#/feedback')) { try { sessionStorage.setItem('cellar_last_route', here); } catch {} }
  if (shownHash) scrollAt[shownHash] = window.scrollY;
  const back = isReturnVisit();
  const restore = (restoreNext || back || shownHash === here) ? scrollAt[here] || 0 : 0;
  restoreNext = false;
  shownHash = here;
  mount(app, main, nav);
  window.scrollTo(0, 0);
  // #/v/N?photo=1 from an AI assistant: once the wine page is up, ask for the photo (once — the flag is dropped).
  const wantPhoto = view === vintageView && new URLSearchParams(qs || '').get('photo') === '1';
  if (wantPhoto) history.replaceState(history.state, '', `#${path}`);
  Promise.resolve(view(main, ...params)).then(() => {
    if (restore && hashNow() === here) window.scrollTo(0, restore);
    if (wantPhoto) offerPhoto(Number(params[0]), render);
  }).catch((e) => {
    mount(main, h('div', { class: 'empty' }, h('p', {}, e.message || t('Something went wrong.')),
      h('button', { class: 'btn', onclick: render }, t('Try again'))));
  });
}

// In the iOS app, native setup (saved login, outside links, resume) runs first; on the web this resolves at once.
// Never wait more than 2 s for it: a hung plugin must not leave the app blank.
const nativeReady = startNative({ onResume: () => refreshFeatures(render) }).catch(() => {});
Promise.race([nativeReady, new Promise((r) => setTimeout(r, 2000))]).finally(() => {
  window.addEventListener('hashchange', render);
  render();

  // Pick up feature flags switched on since last time: now, and when the app comes back.
  refreshFeatures(render, { force: true });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refreshFeatures(render); });
});
