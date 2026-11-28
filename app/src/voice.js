// Dictation with the browser's built-in speech recognition (Chrome/Android, Safari on iOS 14.5+).
// Returns null when the browser has none — the keyboard's own dictation mic still works then.
// In a Capacitor build this is where a native speech plugin would slot in.
const LANG_KEY = 'cellar_voice_lang';
export const LANGS = [['da-DK', 'DA'], ['en-GB', 'EN']];

export function voiceLang() { try { return localStorage.getItem(LANG_KEY) || 'da-DK'; } catch { return 'da-DK'; } }
export function setVoiceLang(l) { try { localStorage.setItem(LANG_KEY, l); } catch {} }

export function dictation({ onText, onFinal, onState }) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return null;
  let rec = null, finalText = '';

  function start() {
    rec = new SR();
    rec.lang = voiceLang();
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;
    finalText = '';
    rec.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) finalText += t; else interim += t;
      }
      onText((finalText + interim).trim());
    };
    rec.onerror = (e) => onState('error', e.error === 'not-allowed' ? 'Allow the microphone for this site to use voice.'
      : e.error === 'no-speech' ? 'Didn’t catch anything — try again.' : 'Voice input stopped. Try again or type it.');
    rec.onend = () => { onState('idle'); rec = null; if (finalText.trim()) onFinal(finalText.trim()); };
    onState('listening');
    rec.start();
  }
  return {
    toggle() { if (rec) rec.stop(); else start(); },
    stop() { if (rec) { rec.onend = null; rec.abort(); rec = null; onState('idle'); } },
  };
}
