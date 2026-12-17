// Feature flags in the app. The server decides (php/feature_lib.php) and sends the
// keys that are on for this user with auth.php; we keep them with the session.
//
//   import { has } from './features.js';
//   if (has('whisky')) …
//
// Flags are refreshed when the app starts and when it comes back to the foreground
// (at most every few minutes), so switching one on reaches people without a re-login.
import { api, session } from './api.js';

export const has = (key) => (session.get()?.features || []).includes(key);
export const isAdmin = () => !!session.get()?.is_admin;

const EVERY_MS = 5 * 60 * 1000;
let lastCheck = 0;

// Re-reads the flags; calls onChange() if anything that affects the UI changed.
export async function refreshFeatures(onChange, { force = false } = {}) {
  const s = session.get();
  if (!s?.token) return;
  if (!force && Date.now() - lastCheck < EVERY_MS) return;
  lastCheck = Date.now();
  let me;
  try { me = await api.me(); } catch { return; } // offline or logged out: keep what we have
  const cur = session.get();
  if (!cur?.token) return;
  const before = JSON.stringify([cur.features || null, !!cur.is_admin, cur.language || null]);
  const next = { ...cur, name: me.name, email: me.email, is_admin: !!me.is_admin, features: me.features || [], ai_consent: !!me.ai_consent,
    language: me.language || null };
  session.set(next);
  if (JSON.stringify([next.features, next.is_admin, next.language]) !== before) onChange?.();
}
