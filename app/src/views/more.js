import { h, mount } from '../dom.js';
import { api, session, APP_VERSION } from '../api.js';
import { isAdmin, has } from '../features.js';

// "More" tab: the screens you don't need every day, plus the account.
const ITEMS = [
  ['#/history', 'Drunk', 'Bottles you’ve taken out, by month'],
];
// Behind feature flags: [flag, href, label, sub]
const FLAG_ITEMS = [
  ['insights', '#/insights', 'Insights', 'How your cellar splits by type, country, grapes …'],
];
const ADMIN_ITEMS = [
  ['#/features', 'Features', 'Switch new features on for you, testers or everyone'],
];

export function moreView(root) {
  const logout = async () => { try { await api.logout(); } catch {} session.clear(); location.hash = '#/'; location.reload(); };
  mount(root,
    h('header', { class: 'top' }, h('div', {}, h('h1', { class: 'title' }, 'More'))),
    h('ul', { class: 'menu' }, [...FLAG_ITEMS.filter(([f]) => has(f)).map(([, ...it]) => it), ...ITEMS, ...(isAdmin() ? ADMIN_ITEMS : [])].map(([href, label, sub]) => h('li', {},
      h('a', { class: 'menu-item', href }, h('span', { class: 'menu-text' }, h('span', { class: 'place-name' }, label), h('small', {}, sub)),
        h('span', { class: 'menu-go', 'aria-hidden': 'true' }, '›'))))),
    h('section', { class: 'block account' },
      h('p', { class: 'hint' }, `Logged in as ${session.get()?.email || ''}`, h('br'), `App version ${APP_VERSION}`),
      h('button', { class: 'btn btn-ghost', onclick: logout }, 'Log out')));
}

// Back button for screens that live under More.
export const backToMore = (title, subtitle) => h('header', { class: 'top top-back' },
  h('button', { class: 'back', onclick: () => { location.hash = '#/more'; }, 'aria-label': 'Back' }, '‹'),
  h('div', {}, h('h1', { class: 'title' }, title), subtitle ? h('p', { class: 'subtitle' }, subtitle) : null));
