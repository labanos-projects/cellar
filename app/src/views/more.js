import { h, mount } from '../dom.js';
import { api, session, APP_VERSION } from '../api.js';
import { isAdmin, has } from '../features.js';
import { isNative, platform } from '../native.js';

// "More" tab: the screens you don't need every day, plus the account.
const ITEMS = [
  ['#/history', 'History', 'Bottles that have left the cellar, by month'],
];
const MAP_ITEM = ['#/map', 'Wine map', 'Your wine by country, region and sub-region'];
const FRIENDS_ITEM = ['#/friends', 'Friends', 'Invite friends and see each other’s cellars'];
const AI_ITEM = ['#/assistants', 'AI assistants', 'Use your cellar from Claude, ChatGPT and other assistants'];
const ACCOUNT_ITEM = ['#/account', 'Account & privacy', 'AI features, privacy policy, delete your account'];
const ADMIN_ITEMS = [
  ['#/features', 'Features', 'Switch new features on for you, testers or everyone'],
];

export function moreView(root) {
  const logout = async () => { try { await api.logout(); } catch {} session.clear(); location.hash = '#/'; location.reload(); };
  mount(root,
    h('header', { class: 'top' }, h('div', {}, h('h1', { class: 'title' }, 'More'))),
    h('ul', { class: 'menu' }, [...(has('friends') ? [FRIENDS_ITEM] : []), ...(has('region_maps') ? [MAP_ITEM] : []), ...ITEMS, ...(has('mcp') ? [AI_ITEM] : []), ACCOUNT_ITEM, ...(isAdmin() ? ADMIN_ITEMS : [])].map(([href, label, sub]) => h('li', {},
      h('a', { class: 'menu-item', href }, h('span', { class: 'menu-text' }, h('span', { class: 'place-name' }, label), h('small', {}, sub)),
        h('span', { class: 'menu-go', 'aria-hidden': 'true' }, '›'))))),
    h('section', { class: 'block account' },
      h('p', { class: 'hint' }, `Logged in as ${session.get()?.email || ''}`, h('br'), `App version ${APP_VERSION}${isNative ? ` · ${platform === 'ios' ? 'iOS' : 'Android'} app` : ''}`),
      h('button', { class: 'btn btn-ghost', onclick: logout }, 'Log out')));
}

// Back button for screens that live under More.
export const backToMore = (title, subtitle) => h('header', { class: 'top top-back' },
  h('button', { class: 'back', onclick: () => { location.hash = '#/more'; }, 'aria-label': 'Back' }, '‹'),
  h('div', {}, h('h1', { class: 'title' }, title), subtitle ? h('p', { class: 'subtitle' }, subtitle) : null));
