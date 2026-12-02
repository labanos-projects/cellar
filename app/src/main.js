import '@fontsource-variable/source-serif-4';
import './styles.css';
import { h, mount, go } from './dom.js';
import { session, setUnauthorizedHandler } from './api.js';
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
import './friends.css';
import { refreshFeatures } from './features.js';
import './access.css';
import { signupView, forgotView, confirmView, approveView, resetView } from './views/access.js';
import { openAssistant, micIcon } from './assistant.js';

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
  [/^\/insights$/, insightsView, 'cellar'],
  [/^\/map(?:\/([a-z]{2}|whisky)(?:\/([a-z0-9-]+))?)?$/, mapView, 'cellar'],
];

// Cellar: three bottles, one in front (same shape as public/icon.svg).
const TABS = [
  ['cellar', '#/', 'Cellar', 'M8 12C7.4 11 7 10.4 7 9V5.5H5V9C5 10.5 2.5 11 2.5 13V21.5H8M16 12C16.6 11 17 10.4 17 9V5.5H19V9C19 10.5 21.5 11 21.5 13V21.5H16M10.5 2.5H13.5V6.5C13.5 8.5 16 9 16 11.5V21.5H8V11.5C8 9 10.5 8.5 10.5 6.5ZM10 15h4'],
  ['add', '#/add', 'Add', 'M12 5v14M5 12h14'],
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

// Pages that work with or without a session (the approve link opens on Peter's
// phone while he is logged in). '#/confirm?t=…' → view(root, { t }).
const PUBLIC = {
  '/signup': signupView,
  '/forgot': forgotView,
  '/confirm': confirmView,
  '/approve': approveView,
  '/reset': (root, q) => resetView(root, q, render),
};

function render() {
  const [pubPath, qs] = location.hash.replace(/^#/, '').split('?');
  if (PUBLIC[pubPath]) {
    window.scrollTo(0, 0);
    Promise.resolve(PUBLIC[pubPath](app, Object.fromEntries(new URLSearchParams(qs || '')))).catch(() => {});
    return;
  }
  // An invite link opened while logged out: log in first, then land on the invite.
  if (!session.get()?.token) { mount(app, loginView({ onLogin: () => { if (pubPath !== '/friend') go('/'); render(); },
    note: pubPath === '/friend' ? 'Log in to answer the friend invite. New here? Request access first, then open the link again.' : null })); return; }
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
    h('a', { href, class: `tab${key === tab ? ' active' : ''}`, 'aria-current': key === tab ? 'page' : false },
      icon(d), h('span', {}, label));
  // The mic in the middle opens the voice assistant from any screen.
  const nav = h('nav', { class: 'tabs with-mic', 'aria-label': 'Main' },
    TABS.slice(0, 2).map(tabLink),
    h('div', { class: 'tab-mic' }, h('button', { type: 'button', 'aria-label': 'Voice: add, drink or find',
      onclick: () => openAssistant({ onChange: render }) }, micIcon())),
    TABS.slice(2).map(tabLink));
  mount(app, main, nav);
  window.scrollTo(0, 0);
  Promise.resolve(view(main, ...params)).catch((e) => {
    mount(main, h('div', { class: 'empty' }, h('p', {}, e.message || 'Something went wrong.'),
      h('button', { class: 'btn', onclick: render }, 'Try again')));
  });
}

window.addEventListener('hashchange', render);
render();

// Pick up feature flags switched on since last time: now, and when the app comes back.
refreshFeatures(render, { force: true });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refreshFeatures(render); });
