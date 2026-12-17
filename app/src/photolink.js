import { h, toast } from './dom.js';
import { api } from './api.js';
import { sheet } from './sheet.js';
import { shrinkPhoto } from './photo.js';
import { t } from './i18n.js';

// #/v/123?photo=1 — the link an AI assistant hands out (MCP photo_upload_link) after the user photographed a
// bottle in the chat: the assistant can't pass the photo on, so the app asks for it here. No capture attribute,
// so the phone offers the camera roll (where the chat photo is) as well as the camera.
export function offerPhoto(id, done) {
  const input = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async (e) => {
    const f = e.target.files?.[0];
    input.remove();
    if (!f) return;
    try {
      toast('Saving photo…');
      const shot = await shrinkPhoto(f);
      const { url } = await api.uploadPhoto(shot.base64);
      await api.updateVintage(id, { label_image_url: url, label_image_credit: null });
      toast('Label photo saved.');
      done();
    } catch (ex) { toast(ex.message, 'err'); }
  } });
  document.body.append(input);
  sheet('Add your photo', [
    h('p', { class: 'hint' }, t('Pick the photo of this bottle from your camera roll, or take a new one. It replaces a picture linked from the web.')),
  ], { confirm: t('Choose photo'), onConfirm: () => input.click() });
}
