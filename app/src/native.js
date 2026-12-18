// The app runs both as a website (labanos.dk/cellar/app) and inside the iOS app (Capacitor).
// Everything native lives here and does nothing on the web, so the website behaves exactly as before.
//
//   isNative      – true inside the iOS/Android app
//   platform      – 'web' | 'ios' | 'android'
//   startNative() – call once before the first render; resolves at once on the web
//   saveSession() – mirrors the login to native storage (iOS may clear a web view's localStorage)
//   appBuild()    – the store build number (iOS CFBundleVersion / Android versionCode), null on the web
import { Capacitor } from '@capacitor/core';

export const isNative = Capacitor.isNativePlatform();
export const platform = Capacitor.getPlatform();

const SESSION_KEY = 'cellar_session';
let prefs = null;   // @capacitor/preferences, loaded only in the app
let build = null;   // native build number, read once at start

export const appBuild = () => build;

// Keep a copy of the session in native storage. localStorage is the one the app reads (it's
// synchronous); native storage is the backup that survives iOS clearing web view data.
export function saveSession(value) {
  if (!prefs) return;
  if (value == null) prefs.remove({ key: SESSION_KEY }).catch(() => {});
  else prefs.set({ key: SESSION_KEY, value }).catch(() => {});
}

export async function startNative({ onResume } = {}) {
  if (!isNative) return;
  const [{ Preferences }, { App }, { Browser }] = await Promise.all([
    import('@capacitor/preferences'), import('@capacitor/app'), import('@capacitor/browser'),
  ]);
  prefs = Preferences;
  try { build = (await App.getInfo()).build || null; } catch {}

  // Put the saved login back if the web view's storage was emptied.
  try {
    const { value } = await Preferences.get({ key: SESSION_KEY });
    let local = null;
    try { local = localStorage.getItem(SESSION_KEY); } catch {}
    if (value && !local) { try { localStorage.setItem(SESSION_KEY, value); } catch {} }
    else if (local && local !== value) saveSession(local);   // first start after an update: copy it over
  } catch {}

  // Links to other sites (shops, picture sources, help pages) open in an in-app Safari sheet
  // instead of replacing the app. In-app links (#/…) are left alone.
  document.addEventListener('click', (e) => {
    const a = e.target.closest?.('a[href]');
    if (!a || e.defaultPrevented) return;
    let url;
    try { url = new URL(a.getAttribute('href'), location.href); } catch { return; }
    if (!/^https?:$/.test(url.protocol) || url.origin === location.origin) return;
    e.preventDefault();
    Browser.open({ url: url.href }).catch(() => {});
  }, true);

  // Back in the foreground: refresh feature flags etc. (visibilitychange is not reliable in every web view).
  App.addListener('resume', () => onResume?.());

  // A link that opens the app (later: universal links for mail and invite links) → go to its #route.
  App.addListener('appUrlOpen', ({ url }) => {
    const i = url.indexOf('#');
    if (i >= 0) location.hash = url.slice(i);
  });
}
