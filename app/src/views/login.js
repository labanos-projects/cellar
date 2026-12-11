import { h } from '../dom.js';
import { api, session } from '../api.js';
import { privacyLink } from '../consent.js';

export function loginView({ onLogin, note = null }) {
  let deleted = false;
  try { deleted = sessionStorage.getItem('cellar_deleted') === '1'; sessionStorage.removeItem('cellar_deleted'); } catch {}
  if (deleted) note = 'Your account has been deleted. Thanks for trying Cellar.';
  const err = h('p', { class: 'form-error', role: 'alert' });
  const email = h('input', { type: 'email', name: 'email', autocomplete: 'username', required: true, inputmode: 'email' });
  const pass = h('input', { type: 'password', name: 'password', autocomplete: 'current-password', required: true });
  const btn = h('button', { class: 'btn btn-primary btn-wide', type: 'submit' }, 'Log in');

  const form = h('form', { class: 'login-form', onsubmit: async (e) => {
    e.preventDefault();
    err.textContent = ''; btn.disabled = true; btn.textContent = 'Logging in…';
    try {
      const u = await api.login(email.value.trim(), pass.value);
      session.set({ token: u.token, name: u.name, email: u.email, is_admin: !!u.is_admin, features: u.features || [], ai_consent: !!u.ai_consent });
      onLogin();
    } catch (ex) {
      err.textContent = ex.status === 401 ? 'Wrong email or password.' : ex.message;
      btn.disabled = false; btn.textContent = 'Log in';
    }
  } },
    h('label', { class: 'field' }, h('span', {}, 'Email'), email),
    h('label', { class: 'field' }, h('span', {}, 'Password'), pass),
    err, btn,
    h('a', { class: 'link login-forgot', href: '#/forgot' }, 'Forgot password?'));

  return h('div', { class: 'login' },
    h('div', { class: 'login-mark' }, h('img', { src: './icon.svg', alt: '', width: 72, height: 72 })),
    h('h1', { class: 'login-title' }, 'Cellar'),
    h('p', { class: 'login-sub' }, note || 'Log in with your email and password.'),
    form,
    h('div', { class: 'login-alt' },
      h('span', {}, 'New here?'),
      h('a', { class: 'btn btn-wide', href: '#/signup' }, 'Request access')),
    h('p', { class: 'login-foot' }, privacyLink()));
}
