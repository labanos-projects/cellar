// Public pages that work without a session: request access, forgot password,
// and the pages behind the mailed links (confirm email, approve, new password).
// Mailed links only open these pages; nothing happens until a button is tapped,
// so mail scanners that open links can't confirm or approve anything.
import { h, mount, go } from '../dom.js';
import { privacyLink } from '../consent.js';
import { api, session } from '../api.js';

// Same look as the login screen, with a way back to it.
function shell(root, title, sub, ...content) {
  mount(root, h('div', { class: 'login' },
    h('div', { class: 'login-mark' }, h('img', { src: './icon.svg', alt: '', width: 56, height: 56 })),
    h('h1', { class: 'login-title' }, title),
    sub ? h('p', { class: 'login-sub' }, sub) : null,
    ...content,
    h('p', { class: 'access-back' }, h('a', { class: 'link', href: '#/' }, '← Back to log in'))));
}

const done = (root, title, ...lines) => shell(root, title, null, ...lines.map((l) => h('p', { class: 'access-text' }, l)));

const busy = (btn, on, label) => { btn.disabled = on; btn.textContent = label; };

const errText = (ex) => ex.message || 'Something went wrong. Please try again.';

export function signupView(root) {
  const err = h('p', { class: 'form-error', role: 'alert' });
  const name = h('input', { name: 'name', autocomplete: 'name', required: true, maxlength: 100 });
  const email = h('input', { type: 'email', name: 'email', autocomplete: 'email', inputmode: 'email', required: true });
  const pass = h('input', { type: 'password', name: 'password', autocomplete: 'new-password', required: true, minlength: 8 });
  const note = h('textarea', { name: 'note', rows: 2, maxlength: 500, placeholder: 'So Peter knows it’s you' });
  // Honeypot: hidden from people, filled in by bots.
  const website = h('input', { name: 'website', tabindex: '-1', autocomplete: 'off' });
  const btn = h('button', { class: 'btn btn-primary btn-wide', type: 'submit' }, 'Request access');

  const form = h('form', { class: 'login-form', onsubmit: async (e) => {
    e.preventDefault();
    err.textContent = ''; busy(btn, true, 'Sending…');
    try {
      await api.signup({ name: name.value.trim(), email: email.value.trim(), password: pass.value,
        note: note.value.trim(), website: website.value });
      done(root, 'Check your inbox',
        `We’ve sent a link to ${email.value.trim()}. Open it to confirm your email.`,
        'After that, Peter gets your request, and you’ll get a mail as soon as you’re in.',
        'Nothing there? Check your spam folder.');
    } catch (ex) {
      err.textContent = errText(ex); busy(btn, false, 'Request access');
    }
  } },
    h('label', { class: 'field' }, h('span', {}, 'Name'), name),
    h('label', { class: 'field' }, h('span', {}, 'Email'), email),
    h('label', { class: 'field' }, h('span', {}, 'Password'), pass,
      h('small', { class: 'hint' }, 'At least 8 characters. You’ll use it to log in once you’re approved.')),
    h('label', { class: 'field' }, h('span', {}, 'How do you know Peter? (optional)'), note),
    h('label', { class: 'hp', 'aria-hidden': 'true' }, 'Website', website),
    err, btn,
    h('p', { class: 'hint' }, 'By asking for access you agree to how Cellar handles your data: ', privacyLink('privacy policy'), '.'));

  shell(root, 'Request access', 'Cellar is a small private test. Ask for access and Peter will let you in.', form);
}

export function forgotView(root) {
  const err = h('p', { class: 'form-error', role: 'alert' });
  const email = h('input', { type: 'email', name: 'email', autocomplete: 'email', inputmode: 'email', required: true });
  const btn = h('button', { class: 'btn btn-primary btn-wide', type: 'submit' }, 'Send reset link');
  const form = h('form', { class: 'login-form', onsubmit: async (e) => {
    e.preventDefault();
    err.textContent = ''; busy(btn, true, 'Sending…');
    try {
      await api.forgot(email.value.trim());
      done(root, 'Check your inbox',
        `If ${email.value.trim()} has access to Cellar, a link to choose a new password is on its way.`,
        'The link works for an hour.');
    } catch (ex) {
      err.textContent = errText(ex); busy(btn, false, 'Send reset link');
    }
  } },
    h('label', { class: 'field' }, h('span', {}, 'Email'), email), err, btn);
  shell(root, 'Forgot password', 'We’ll mail you a link to choose a new one.', form);
}

export function confirmView(root, { t }) {
  const err = h('p', { class: 'form-error', role: 'alert' });
  const btn = h('button', { class: 'btn btn-primary btn-wide', type: 'button', onclick: async () => {
    err.textContent = ''; busy(btn, true, 'Confirming…');
    try {
      const r = await api.confirmEmail(t);
      done(root, `Thanks, ${r.name.split(' ')[0]}!`,
        'Your email is confirmed. Peter has your request now.',
        'You’ll get a mail as soon as you’re let in — then just log in with your email and password.');
    } catch (ex) {
      err.textContent = errText(ex); busy(btn, false, 'Confirm my email');
    }
  } }, 'Confirm my email');
  shell(root, 'Confirm your email', 'One tap and your request goes to Peter.', err, btn);
}

export async function approveView(root, { t }) {
  shell(root, 'Access request', 'Loading…');
  let r;
  try { r = await api.decision(t); } catch (ex) { done(root, 'Access request', errText(ex)); return; }
  if (r.status !== 'pending') { done(root, 'Access request', `This request has already been ${r.status}.`); return; }

  const err = h('p', { class: 'form-error', role: 'alert' });
  const decide = (decision) => async () => {
    err.textContent = ''; approve.disabled = reject.disabled = true;
    try {
      await api.decide(t, decision);
      done(root, decision === 'approve' ? `${r.name.split(' ')[0]} is in` : 'Request rejected',
        decision === 'approve'
          ? `${r.name} can log in now and has been sent a welcome mail. Their cellar starts empty.`
          : `${r.name} has been sent a short, polite mail.`);
    } catch (ex) {
      err.textContent = errText(ex); approve.disabled = reject.disabled = false;
    }
  };
  const approve = h('button', { class: 'btn btn-primary btn-wide', type: 'button', onclick: decide('approve') }, 'Approve');
  const reject = h('button', { class: 'btn btn-ghost btn-wide link-danger', type: 'button', onclick: decide('reject') }, 'Reject');
  shell(root, 'Access request', null,
    h('dl', { class: 'access-card' },
      h('dt', {}, 'Name'), h('dd', {}, r.name),
      h('dt', {}, 'Email'), h('dd', {}, r.email),
      h('dt', {}, 'Note'), h('dd', {}, r.note || '—'),
      h('dt', {}, 'Asked'), h('dd', {}, new Date(r.created_at.replace(' ', 'T')).toLocaleString())),
    err, approve, reject);
}

export async function resetView(root, { t }, onLogin) {
  shell(root, 'New password', 'Loading…');
  let r;
  try { r = await api.checkReset(t); } catch (ex) {
    done(root, 'New password', errText(ex), h('a', { class: 'link', href: '#/forgot' }, 'Send a new link'));
    return;
  }
  const err = h('p', { class: 'form-error', role: 'alert' });
  const user = h('input', { type: 'email', autocomplete: 'username', value: r.email, readonly: true, class: 'hp' });
  const pass = h('input', { type: 'password', name: 'password', autocomplete: 'new-password', required: true, minlength: 8 });
  const btn = h('button', { class: 'btn btn-primary btn-wide', type: 'submit' }, 'Save and log in');
  const form = h('form', { class: 'login-form', onsubmit: async (e) => {
    e.preventDefault();
    err.textContent = ''; busy(btn, true, 'Saving…');
    try {
      const u = await api.resetPassword(t, pass.value);
      session.set({ token: u.token, name: u.name, email: u.email });
      go('/'); onLogin();
    } catch (ex) {
      err.textContent = errText(ex); busy(btn, false, 'Save and log in');
    }
  } },
    user,
    h('label', { class: 'field' }, h('span', {}, 'New password'), pass,
      h('small', { class: 'hint' }, 'At least 8 characters. Other devices will be logged out.')),
    err, btn);
  shell(root, 'New password', `For ${r.email}`, form);
}
