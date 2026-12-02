// Friends (flag 'friends'): invite by mail or link, answer invites, see who you share with,
// and choose what friends may see besides your bottles. Sharing is mutual and read-only.
import { h, mount, toast, go } from '../dom.js';
import { api } from '../api.js';
import { sheet } from '../sheet.js';
import { backToMore } from './more.js';
import { showShared } from './cellar.js';

const when = (s) => { try { return new Date(String(s).replace(' ', 'T')).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }); } catch { return ''; } };
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export async function friendsView(root) {
  let data;
  try { data = await api.friends(); }
  catch (e) {
    if (e.status === 404) { mount(root, backToMore('Friends'), h('p', { class: 'empty-inline' }, 'Friends isn’t switched on for you yet.')); return; }
    throw e;
  }
  const reload = () => friendsView(root);
  const { friends, incoming, outgoing, settings } = data;

  const answer = async (action, id, name) => {
    await api.answerFriend(action, { id });
    toast(action === 'accept' ? `You and ${name} now share cellars.` : 'Invite declined.');
    reload();
  };

  const incomingBlock = incoming.length ? h('section', { class: 'block' },
    h('h2', {}, 'Invites for you'),
    h('ul', { class: 'fr-list' }, incoming.map((i) => h('li', { class: 'fr-item fr-invite' },
      h('div', { class: 'fr-main' }, h('span', { class: 'fr-name' }, i.from_name),
        h('small', {}, `wants to share cellars · ${when(i.created_at)}`)),
      h('div', { class: 'fr-actions' },
        h('button', { class: 'btn btn-small btn-ghost', onclick: () => answer('decline', i.id, i.from_name) }, 'Decline'),
        h('button', { class: 'btn btn-small btn-primary', onclick: () => answer('accept', i.id, i.from_name) }, 'Accept')))))) : null;

  const removeSheet = (f) => sheet(`Stop sharing with ${f.name}?`,
    h('p', { class: 'hint' }, `You won’t see each other’s cellars any more. You can invite ${f.name} again later.`),
    { confirm: 'Stop sharing', danger: true, onConfirm: async () => { await api.removeFriend(f.id); toast(`No longer sharing with ${f.name}.`); reload(); } });

  const friendsBlock = h('section', { class: 'block' },
    h('div', { class: 'block-head' }, h('h2', {}, friends.length ? `Your friends (${friends.length})` : 'Your friends'),
      friends.length ? h('button', { class: 'link', onclick: () => showShared() }, 'See all cellars') : null),
    friends.length
      ? h('ul', { class: 'fr-list' }, friends.map((f) => h('li', { class: 'fr-item' },
          h('button', { type: 'button', class: 'fr-main fr-open', onclick: () => showShared({ only: f.id }) },
            h('span', { class: 'fr-name' }, f.name),
            h('small', {}, `${plural(f.bottles, 'bottle', 'bottles')} · friends since ${when(f.since)}`)),
          h('button', { class: 'btn btn-small btn-ghost', onclick: () => removeSheet(f), 'aria-label': `Stop sharing with ${f.name}` }, 'Remove'))))
      : h('p', { class: 'hint' }, 'Invite a friend below. Once they accept, you can both see each other’s bottles — handy for picking wine for an evening together. Nobody can change anyone else’s cellar.'));

  // Invite by mail …
  const email = h('input', { type: 'email', inputmode: 'email', autocomplete: 'off', placeholder: 'friend@example.com', 'aria-label': 'Friend’s email', required: true });
  const sendBtn = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Send invite');
  const err = h('p', { class: 'form-error', role: 'alert' });
  const form = h('form', { class: 'fr-invite-form', onsubmit: async (e) => {
    e.preventDefault(); err.textContent = ''; sendBtn.disabled = true;
    try {
      await api.inviteFriend(email.value.trim());
      toast(`Invite sent to ${email.value.trim()}.`);
      reload();
    } catch (ex) { err.textContent = ex.message; sendBtn.disabled = false; }
  } }, email, sendBtn);

  // … or by a link to paste anywhere (single use).
  const linkOut = h('div', { class: 'fr-link', hidden: true });
  const linkBtn = h('button', { class: 'btn btn-wide', type: 'button', onclick: async () => {
    linkBtn.disabled = true;
    try {
      const { url } = await api.friendLink();
      const text = 'Let’s share wine cellars in Cellar:';
      let shared = false;
      if (navigator.share) { try { await navigator.share({ title: 'Cellar invite', text, url }); shared = true; } catch {} }
      if (!shared) { try { await navigator.clipboard.writeText(url); toast('Invite link copied.'); } catch {} }
      const field = h('input', { readonly: true, value: url, 'aria-label': 'Invite link', onfocus: (e) => e.target.select() });
      mount(linkOut, field, h('p', { class: 'hint' }, 'Works once, for 30 days. Whoever opens it first and accepts becomes your friend.'));
      linkOut.hidden = false;
    } catch (ex) { toast(ex.message, 'err'); }
    linkBtn.disabled = false;
  } }, 'Create invite link');

  const inviteBlock = h('section', { class: 'block' },
    h('h2', {}, 'Invite a friend'),
    form, err,
    h('p', { class: 'hint' }, 'Not in Cellar yet? They get a mail with a link to request access, and your invite waits for them.'),
    h('div', { class: 'fr-or' }, h('span', {}, 'or')),
    linkBtn, linkOut);

  const outgoingBlock = outgoing.length ? h('section', { class: 'block' },
    h('h2', {}, 'Waiting for an answer'),
    h('ul', { class: 'fr-list' }, outgoing.map((o) => h('li', { class: 'fr-item' },
      h('div', { class: 'fr-main' }, h('span', { class: 'fr-name fr-email' }, o.email), h('small', {}, `sent ${when(o.created_at)}`)),
      h('button', { class: 'btn btn-small btn-ghost', onclick: async () => { await api.cancelInvite(o.id); toast('Invite withdrawn.'); reload(); } }, 'Withdraw'))))) : null;

  // What friends see. The bottles always; prices and own ratings only if you say so.
  const toggle = (key, label, sub) => h('label', { class: 'fr-toggle' },
    h('span', { class: 'menu-text' }, h('span', {}, label), h('small', {}, sub)),
    h('input', { type: 'checkbox', checked: !!settings[key], onchange: async (e) => {
      const on = e.target.checked;
      try { await api.shareSettings({ [key]: on }); toast(on ? 'Friends can see it now.' : 'Hidden from friends.'); }
      catch (ex) { e.target.checked = !on; toast(ex.message, 'err'); }
    } }));
  const settingsBlock = h('section', { class: 'block' },
    h('h2', {}, 'What friends can see'),
    h('p', { class: 'hint fr-always' }, 'Always: the wines and whiskies in your cellar, vintage, how many bottles and the drinking window. Never: your notes, shops, dates or history.'),
    toggle('share_prices', 'What I paid', 'Average purchase price per bottle'),
    toggle('share_ratings', 'My ratings', 'Your own 100-point scores'));

  mount(root, backToMore('Friends', 'Share cellars, read-only'), incomingBlock, friendsBlock, inviteBlock, outgoingBlock, settingsBlock);
}

// #/friend?t=… — the page behind an invite link. Nothing happens until a button is tapped
// (mail scanners open links).
export async function friendAcceptView(root) {
  const t = new URLSearchParams(location.hash.split('?')[1] || '').get('t') || '';
  const page = (...content) => mount(root, h('header', { class: 'top' }, h('div', {}, h('h1', { class: 'title' }, 'Friend invite'))), ...content);
  let inv;
  try { inv = await api.friendInvite(t); }
  catch (e) {
    page(h('p', { class: 'access-text' }, e.status === 404
      ? 'Friends isn’t switched on for you yet — ask Peter, then open the link again.'
      : e.message), h('a', { class: 'btn', href: '#/' }, 'Go to my cellar'));
    return;
  }
  if (inv.status === 'self') { page(h('p', { class: 'access-text' }, 'This is your own invite — send the link to a friend.'), h('a', { class: 'btn', href: '#/friends' }, 'Friends')); return; }
  if (inv.status === 'friends') { page(h('p', { class: 'access-text' }, `You and ${inv.from_name} already share cellars.`), h('a', { class: 'btn', href: '#/friends' }, 'Friends')); return; }

  const err = h('p', { class: 'form-error', role: 'alert' });
  const act = (action) => async (e) => {
    for (const b of e.currentTarget.parentNode.querySelectorAll('button')) b.disabled = true;
    try {
      await api.answerFriend(action, { token: t });
      if (action === 'accept') { toast(`You and ${inv.from_name} now share cellars.`); go('/friends'); }
      else { toast('Invite declined.'); go('/'); }
    } catch (ex) { err.textContent = ex.message; for (const b of root.querySelectorAll('.fr-answer button')) b.disabled = false; }
  };
  page(
    h('section', { class: 'fr-card' },
      h('p', { class: 'fr-card-title' }, `${inv.from_name} wants to share cellars with you`),
      h('p', { class: 'hint' }, 'You’ll both see each other’s bottles — the wines, vintages and how many. Nobody can change anyone else’s cellar, and either of you can stop sharing at any time.')),
    err,
    h('div', { class: 'fr-answer' },
      h('button', { class: 'btn btn-ghost', onclick: act('decline') }, 'Decline'),
      h('button', { class: 'btn btn-primary', onclick: act('accept') }, 'Accept')));
}
