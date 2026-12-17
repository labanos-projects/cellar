// App text in more languages (flag 'language'). English is written in the code and is also the key:
//
//   import { t, tn } from './i18n.js';

//   t('Save')                                  → 'Gem' in Danish
//   t('Logged in as {email}', { email })       → placeholders in {braces}
//   tn(n, '{n} bottle', '{n} bottles')         → picks the form by n ({n} is filled in)
//
// A string missing from the dictionary shows in English, so nothing breaks when new text is added —
// add the Danish to src/i18n/da.js in the same change. Call t() when drawing, never at module level
// (the language can change while the app runs).
//
// Which language: the member's choice (More → Language, saved on the server: me.php), else the
// phone/browser language if we have it, else English. Logged out (login, sign-up …): the language last
// used on this device. With the flag off everything stays English.
import { session } from './api.js';
import da from './i18n/da.js';

const DICTS = { da };
export const LANGUAGES = [['da', 'Dansk'], ['en', 'English']];
const LOCALES = { da: 'da-DK', en: 'en-GB' };
const LAST = 'cellar_lang';

// First of the device's preferred languages that the app has, else English.
export function deviceLanguage() {
  const list = (navigator.languages && navigator.languages.length) ? navigator.languages : [navigator.language];
  for (const l of list) {
    const code = String(l || '').slice(0, 2).toLowerCase();
    if (LANGUAGES.some(([c]) => c === code)) return code;
  }
  return 'en';
}

function resolve() {
  const s = session.get();
  if (s?.token) {
    if (!(s.features || []).includes('language')) return 'en';
    return LANGUAGES.some(([c]) => c === s.language) ? s.language : deviceLanguage();
  }
  try { return localStorage.getItem(LAST) || 'en'; } catch { return 'en'; }
}

let current = null;
const listeners = [];
// Modules with ready-made label lists (wine.js) rebuild them here when the language is worked out.
export const onLangChange = (fn) => { listeners.push(fn); };
function setCurrent(l) { current = l; for (const fn of listeners) fn(l); }
export const lang = () => { if (!current) setCurrent(resolve()); return current; };
export const locale = () => LOCALES[lang()] || 'en-GB';

// Works out the language again (after login, a flag change or a new choice). True if it changed.
export function refreshLang() {
  const before = current;
  setCurrent(resolve());
  document.documentElement.lang = current;
  if (session.get()?.token) { try { localStorage.setItem(LAST, current); } catch {} }
  return before !== null && before !== current;
}

export function t(text, vars) {
  const l = lang();
  let out = (l !== 'en' && DICTS[l]?.[text]) || text;
  if (vars) out = out.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
  return out;
}

export const tn = (n, one, other, vars = {}) => t(n === 1 ? one : other, { n, ...vars });

// Numbers in the app's language (1.234,5 in Danish).
export const num = (n, opts) => { try { return Number(n).toLocaleString(locale(), opts); } catch { return String(n); } };
