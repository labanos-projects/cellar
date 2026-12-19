// API client. The base URL is absolute on purpose: inside a Capacitor shell the
// page origin is capacitor://localhost, so relative URLs would not reach the server.
// Override at build time with VITE_API_BASE (used for local testing). Live = api.labanos.dk (Cloud Run).
import { saveSession } from './native.js';
import { t } from './i18n.js';

// Admins can point this device at the Google Cloud staging backend (migration test, see the platform repo):
// More → Backend. Kept in localStorage per device; a VITE_API_BASE build ignores it.
export const BACKENDS = {
  live: 'https://api.labanos.dk/cellar',   // Google Cloud Run prod (since the cutover); one.com is read-only
  staging: 'https://cellar-staging-nqmkadep6q-ew.a.run.app/cellar',
};
const BACKEND_KEY = 'cellar_backend';
export function backend() {
  if (import.meta.env.VITE_API_BASE) return 'live';
  try { return localStorage.getItem(BACKEND_KEY) === 'staging' ? 'staging' : 'live'; } catch { return 'live'; }
}
export function setBackend(b) { try { b === 'staging' ? localStorage.setItem(BACKEND_KEY, 'staging') : localStorage.removeItem(BACKEND_KEY); } catch {} }
const base = () => (import.meta.env.VITE_API_BASE || BACKENDS[backend()]).replace(/\/$/, '');
const KEY = 'cellar_session';
export const APP_VERSION = __APP_VERSION__;

// localStorage is what the app reads; in the iOS app saveSession() also keeps a native copy (native.js).
export const session = {
  get() { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; } },
  set(s) { const v = JSON.stringify(s); try { localStorage.setItem(KEY, v); } catch {} saveSession(v); },
  clear() { try { localStorage.removeItem(KEY); } catch {} saveSession(null); },
};

export class ApiError extends Error {
  constructor(status, message, data) { super(message); this.status = status; this.data = data; }
}

// One place to react to an expired session (main.js sets this).
let onUnauthorized = () => {};
export function setUnauthorizedHandler(fn) { onUnauthorized = fn; }

// Gemini endpoints answer 403 {reason:'ai_consent'} until the member said yes (consent.js sets this):
// the handler asks, and when the answer is yes the request is sent once more.
let onNeedsConsent = null;
export function setConsentHandler(fn) { onNeedsConsent = fn; }

async function call(method, path, { query, body } = {}, retried = false) {
  const url = new URL(`${base()}/${path}`);
  for (const [k, v] of Object.entries(query || {})) if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, v);
  // PUT/DELETE travel as POST + _method, which works on every shared host.
  let realMethod = method;
  if (method === 'PUT' || method === 'DELETE') { url.searchParams.set('_method', method); realMethod = 'POST'; }
  const headers = { 'Content-Type': 'application/json', 'X-App-Version': APP_VERSION };
  const token = session.get()?.token;
  if (token) headers.Authorization = `Bearer ${token}`;

  let res;
  try {
    res = await fetch(url, { method: realMethod, headers, body: body ? JSON.stringify(body) : undefined });
  } catch {
    throw new ApiError(0, t('Can’t reach the server. Check your connection and try again.'));
  }
  let data = null;
  try { data = await res.json(); } catch {}
  if (!res.ok) {
    if (res.status === 401 && path !== 'auth.php' && path !== 'account.php') onUnauthorized();
    if (res.status === 403 && data?.reason === 'ai_consent' && onNeedsConsent && !retried) {
      if (await onNeedsConsent()) return call(method, path, { query, body }, true);
      throw new ApiError(403, t('That needs Google Gemini, which you haven’t allowed. You can allow it under More → Account & privacy.'), data);
    }
    // Server messages are English; the ones in the dictionary are shown in the app's language.
    throw new ApiError(res.status, data?.error ? t(data.error) : t('Request failed ({status})', { status: res.status }), data);
  }
  return data;
}

export const api = {
  login: (email, password) => call('POST', 'auth.php', { body: { email, password } }),
  me: () => call('GET', 'auth.php'),
  logout: () => call('DELETE', 'auth.php'),

  // Own account (me.php): AI consent, account info and deleting the account.
  account: () => call('GET', 'me.php'),
  feedback: (body) => call('POST', 'feedback.php', { body }),
  setAiConsent: (consent) => call('POST', 'me.php', { body: { action: 'ai_consent', consent } }),
  setLanguage: (language) => call('POST', 'me.php', { body: { action: 'language', language } }),
  deleteAccount: (password) => call('POST', 'me.php', { body: { action: 'delete', password } }),

  // Sign-up, approval and password reset (account.php — no session needed).
  signup: (b) => call('POST', 'account.php', { body: { action: 'signup', ...b } }),
  confirmEmail: (token) => call('POST', 'account.php', { body: { action: 'confirm', token } }),
  decision: (t) => call('GET', 'account.php', { query: { action: 'decision', t } }),
  decide: (token, decision) => call('POST', 'account.php', { body: { action: 'decide', token, decision } }),
  forgot: (email) => call('POST', 'account.php', { body: { action: 'forgot', email } }),
  checkReset: (t) => call('GET', 'account.php', { query: { action: 'reset', t } }),
  resetPassword: (token, password) => call('POST', 'account.php', { body: { action: 'reset', token, password } }),

  cellar: (q = {}) => call('GET', 'bottles.php', { query: q }),
  bottles: (q = {}) => call('GET', 'bottles.php', { query: { view: 'list', ...q } }),
  addBottles: (b) => call('POST', 'bottles.php', { body: b }),
  removeBottles: (b) => call('POST', 'bottles.php', { query: { action: 'remove' }, body: b }),
  deleteBottles: (ids) => call('POST', 'bottles.php', { query: { action: 'delete' }, body: { ids } }),
  moveBottles: (b) => call('POST', 'bottles.php', { query: { action: 'move' }, body: b }),
  updateBottle: (id, b) => call('PUT', 'bottles.php', { query: { id }, body: b }),

  searchWines: (q) => call('GET', 'wines.php', { query: { q, limit: 20 } }),
  wine: (id) => call('GET', 'wines.php', { query: { id } }),
  createWine: (b) => call('POST', 'wines.php', { body: b }),
  updateWine: (id, b) => call('PUT', 'wines.php', { query: { id }, body: b }),
  vintage: (id) => call('GET', 'vintages.php', { query: { id } }),
  updateVintage: (id, b) => call('PUT', 'vintages.php', { query: { id }, body: b }),
  saveNote: (vintage_id, note) => call('POST', 'vintages.php', { query: { action: 'note' }, body: { vintage_id, note } }),
  experts: (kind) => call('GET', 'vintages.php', { query: { action: 'experts', for: kind } }),
  saveMyRating: (vintage_id, rating) => call('POST', 'vintages.php', { query: { action: 'my_rating' }, body: { vintage_id, rating } }),
  saveExpertRating: (b) => call('POST', 'vintages.php', { query: { action: 'expert_rating' }, body: b }),
  deleteExpertRating: (id) => call('POST', 'vintages.php', { query: { action: 'expert_rating_delete' }, body: { id } }),

  scan: (image, kind) => call('POST', 'scan.php', { body: kind ? { image, kind } : { image } }),
  lookUp: (text) => call('POST', 'scan.php', { body: { text } }),
  voice: (body) => call('POST', 'voice.php', { body }),
  findLabel: (body) => call('POST', 'label_image.php', { body }),
  uploadPhoto: (image) => call('POST', 'photo.php', { body: { image } }),
  prices: (vintage_id, size_ml) => call('GET', 'prices.php', { query: { vintage_id, size_ml } }),
  checkPrices: (vintage_id, size_ml, force) => call('POST', 'prices.php', { body: { vintage_id, size_ml, force: force ? 1 : 0 } }),
  // Cellar value (flag 'value'): the whole cellar, or one vintage + size.
  cellarValue: () => call('GET', 'value.php'),
  vintageValue: (vintage_id, size_ml) => call('GET', 'value.php', { query: { vintage_id, size_ml } }),
  // My own value (private): wins over shop prices and estimates in my cellar.
  saveMyValue: (b) => call('POST', 'value.php', { body: { ...b, mine: 1 } }),
  removeMyValue: (vintage_id, size_ml) => call('POST', 'value.php', { body: { vintage_id, size_ml, mine: 1, delete: 1 } }),

  ensureVintage: (b) => call('POST', 'vintages.php', { body: b }),

  watchlist: () => call('GET', 'watchlist.php'),
  watch: (b) => call('POST', 'watchlist.php', { body: b }),
  updateWatch: (id, b) => call('PUT', 'watchlist.php', { query: { id }, body: b }),
  unwatch: (id) => call('DELETE', 'watchlist.php', { query: { id } }),
  checkWatch: (id, force) => call('POST', 'watchlist.php', { query: { action: 'check' }, body: { id, force: force ? 1 : 0 } }),

  // Friends (flag 'friends'): mutual, read-only sharing of cellars.
  friends: () => call('GET', 'friends.php'),
  inviteFriend: (email) => call('POST', 'friends.php', { body: { action: 'invite', email } }),
  friendLink: () => call('POST', 'friends.php', { body: { action: 'link' } }),
  friendInvite: (t) => call('GET', 'friends.php', { query: { action: 'invite', t } }),
  answerFriend: (action, b) => call('POST', 'friends.php', { body: { action, ...b } }),   // accept | decline
  cancelInvite: (id) => call('POST', 'friends.php', { body: { action: 'cancel', id } }),
  removeFriend: (user_id) => call('POST', 'friends.php', { body: { action: 'remove', user_id } }),
  shareSettings: (b) => call('PUT', 'friends.php', { body: b }),
  shared: (q = {}) => call('GET', 'shared.php', { query: q }),

  // AI assistants (flag 'mcp'): access tokens for the MCP server.
  tokens: () => call('GET', 'tokens.php'),
  createToken: (name) => call('POST', 'tokens.php', { body: { name } }),
  revokeToken: (id) => call('DELETE', 'tokens.php', { query: { id } }),
  disconnectApp: (app) => call('DELETE', 'tokens.php', { query: { app } }),

  // Feature flags admin (admins only).
  features: () => call('GET', 'features.php'),
  setRollout: (key, b) => call('PUT', 'features.php', { query: { key }, body: b }),
  setFeatureUser: (key, user_id, enabled) => call('POST', 'features.php', { body: { key, user_id, enabled } }),

};
