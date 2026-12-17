import { t } from './i18n.js';

// Records what you say and hands back a small WAV for Gemini to listen to.
// No live transcript and no stop-on-silence: you talk at your own pace and tap when done.
// Gemini hears the audio together with your own cellar list, so foreign wine names spoken
// with a Danish or English accent can be matched to how they're actually spelled.
// Works in Chrome/Android, Safari on iOS and (later) a Capacitor WebView — all have getUserMedia.
const MAX_SECONDS = 60;
const RATE = 16000; // plenty for speech, keeps the upload small (~32 KB per second)

export const canRecord = () => !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);

// start() → recorder with level(0..1), seconds(), stop() → Promise<{base64, mime, seconds}>, cancel()
export async function startRecording({ onTick, onLimit } = {}) {
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
  } catch (e) {
    throw new Error(e?.name === 'NotAllowedError' ? t('Allow the microphone for this site to use voice.') : t('Couldn’t start the microphone.'));
  }
  const mime = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'].find((m) => MediaRecorder.isTypeSupported?.(m)) || '';
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };

  // Level meter (for the pulsing ring only — nothing is transcribed while you speak).
  const Ctx = window.AudioContext || window.webkitAudioContext;
  const ctx = new Ctx();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 512;
  ctx.createMediaStreamSource(stream).connect(analyser);
  const buf = new Uint8Array(analyser.fftSize);
  const level = () => {
    analyser.getByteTimeDomainData(buf);
    let sum = 0;
    for (const v of buf) sum += (v - 128) ** 2;
    return Math.min(1, Math.sqrt(sum / buf.length) / 40);
  };

  const t0 = Date.now();
  const seconds = () => (Date.now() - t0) / 1000;
  const tick = setInterval(() => {
    onTick?.(level(), seconds());
    if (seconds() >= MAX_SECONDS) onLimit?.();
  }, 80);
  rec.start(250);

  const cleanup = () => { clearInterval(tick); stream.getTracks().forEach((t) => t.stop()); ctx.close?.(); };

  return {
    seconds,
    cancel() { try { rec.stop(); } catch {} cleanup(); },
    stop() {
      return new Promise((resolve, reject) => {
        rec.onstop = async () => {
          cleanup();
          const blob = new Blob(chunks, { type: rec.mimeType || mime || 'audio/webm' });
          const secs = seconds();
          if (secs < 0.6 || blob.size < 1000) { reject(new Error(t('That was very short — tap the mic and try again.'))); return; }
          try { resolve({ ...(await toWav(blob)), seconds: secs }); }
          catch {
            // Couldn't decode in the browser: send the recording as it is.
            const type = blob.type.startsWith('audio/mp4') ? 'audio/m4a' : blob.type.split(';')[0] || 'audio/webm';
            resolve({ base64: await toBase64(blob), mime: type, seconds: secs });
          }
        };
        rec.stop();
      });
    },
  };
}

async function toWav(blob) {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  const ctx = new Ctx();
  const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
  ctx.close?.();
  const frames = Math.ceil(decoded.duration * RATE);
  const off = new OfflineAudioContext(1, frames, RATE);
  const src = off.createBufferSource();
  src.buffer = decoded;
  src.connect(off.destination);
  src.start();
  const pcm = (await off.startRendering()).getChannelData(0);
  const out = new DataView(new ArrayBuffer(44 + pcm.length * 2));
  const str = (o, s) => { for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); out.setUint32(4, 36 + pcm.length * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true);
  out.setUint32(24, RATE, true); out.setUint32(28, RATE * 2, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true);
  str(36, 'data'); out.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i])) * 0x7fff, true);
  return { base64: await toBase64(new Blob([out], { type: 'audio/wav' })), mime: 'audio/wav' };
}

function toBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}
