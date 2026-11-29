import { h, mount } from '../dom.js';
import { api, session } from '../api.js';

// "More" tab: the screens you don't need every day, plus the account.
const ITEMS = [
  ['#/history', 'Drunk', 'Bottles you’ve taken out, by month'],
  ['#/places', 'Places', 'Fridges, racks and off-site storage'],
];

export function moreView(root) {
  const logout = async () => { try { await api.logout(); } catch {} session.clear(); location.hash = '#/'; location.reload(); };
  mount(root,
    h('header', { class: 'top' }, h('div', {}, h('h1', { class: 'title' }, 'More'))),
    h('ul', { class: 'menu' }, ITEMS.map(([href, label, sub]) => h('li', {},
      h('a', { class: 'menu-item', href }, h('span', { class: 'menu-text' }, h('span', { class: 'place-name' }, label), h('small', {}, sub)),
        h('span', { class: 'menu-go', 'aria-hidden': 'true' }, '›'))))),
    h('section', { class: 'block account' },
      h('p', { class: 'hint' }, `Logged in as ${session.get()?.email || ''}`),
      h('button', { class: 'btn btn-ghost', onclick: logout }, 'Log out')));
}

// Back button for screens that live under More.
export const backToMore = (title, subtitle) => h('header', { class: 'top top-back' },
  h('button', { class: 'back', onclick: () => { location.hash = '#/more'; }, 'aria-label': 'Back' }, '‹'),
  h('div', {}, h('h1', { class: 'title' }, title), subtitle ? h('p', { class: 'subtitle' }, subtitle) : null));
