import { h, mount, toast, go } from '../dom.js';
import { api } from '../api.js';
import { purchasePrice } from '../price.js';
import { STYLES, SIZES, capsule, vintageLabel, origin } from '../wine.js';
import { shrinkPhoto } from '../photo.js';
import { watchSheet } from '../watch.js';

// Scan mode: photo → Gemini reads the label → confirm → saved → next bottle.
// Built for entering a whole cellar in one go: the currency sticks
// between scans, and "Scan next bottle" goes straight back to the camera.
const CUR_KEY = 'cellar_scan_currency';
const store = {
  get: (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
};
let sessionCount = 0;

// Search/voice hand-off from the Add screen: the text is looked up online and lands
// in the same confirm screen as a label photo.
// { watch: true } opens it for the watchlist instead of the cellar.
// { browse: true } is "just looking it up" (voice find → search online): the details first, buying fields
// hidden until you tap Add to cellar, Watch as the other option.
// { qty } is what the voice assistant already understood; it's used when the lookup doesn't
// pick a quantity out of the text again (the voice step often keeps the number apart from the words).
let pending = null;
export function lookUp(text, { watch = false, browse = false, qty = 0 } = {}) { pending = { text, watch, browse, qty }; go('/scan'); }

export async function scanView(root) {
  const byText = pending?.text || null;
  const watchMode = !!pending?.watch;
  const browseMode = !watchMode && !!pending?.browse;
  const hintQty = Number(pending?.qty) || 0;
  pending = null;

  // One pair of file inputs for the whole screen: camera and photo library.
  // capture="environment" opens the rear camera directly on phones.
  const camera = h('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true });
  const library = h('input', { type: 'file', accept: 'image/*', hidden: true });
  const onPick = (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) read(f); };
  camera.addEventListener('change', onPick);
  library.addEventListener('change', onPick);
  const body = h('div', { class: 'scan-body' });

  const header = () => h('header', { class: 'top top-back' },
    h('button', { class: 'back', onclick: () => go('/add'), 'aria-label': 'Back' }, '‹'),
    h('div', {}, h('h1', { class: 'title' }, watchMode ? 'Watch a wine' : browseMode ? 'Found online' : byText ? 'Look up a wine' : 'Scan labels'),
      h('p', { class: 'subtitle' }, sessionCount ? `${sessionCount} added this session` : byText ? 'Found with Google search.' : 'Photograph the front label, straight on.')));

  const shootButtons = (primaryLabel = 'Take photo') => h('div', { class: 'shoot' },
    h('button', { class: 'btn btn-primary btn-wide btn-shoot', type: 'button', onclick: () => camera.click() },
      cameraIcon(), primaryLabel),
    h('button', { class: 'link', type: 'button', onclick: () => library.click() }, 'Choose from photos'));

  const idle = () => mount(body,
    h('div', { class: 'scan-intro' },
      h('div', { class: 'scan-frame', 'aria-hidden': 'true' }, h('span'), h('span'), h('span'), h('span')),
      h('p', { class: 'hint' }, 'Fill the frame with the label. Good light, no glare. One bottle per photo.')),
    shootButtons());

  async function readText(text) {
    mount(body, h('div', { class: 'scan-reading' },
      h('p', { class: 'quote' }, `“${text}”`),
      h('p', { class: 'reading', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), 'Looking it up…')));
    try {
      review(await api.lookUp(text), null);
    } catch (e) {
      mount(body, h('p', { class: 'quote' }, `“${text}”`), h('div', { class: 'scan-error' }, h('p', { class: 'form-error' }, e.message),
        h('a', { class: 'btn btn-primary btn-wide', href: '#/add' }, 'Search again'), shootButtons('Scan the label instead')));
    }
  }

  async function read(file) {
    let shot;
    try { shot = await shrinkPhoto(file); }
    catch { mount(body, errorBox('That file isn’t a photo this browser can open.')); return; }
    mount(body, h('div', { class: 'scan-reading' },
      h('img', { class: 'scan-photo', src: shot.previewUrl, alt: 'Your photo' }),
      h('p', { class: 'reading', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), 'Reading the label…')));
    try {
      const res = await api.scan(shot.base64);
      review(res, shot.previewUrl);
    } catch (e) {
      mount(body, h('img', { class: 'scan-photo', src: shot.previewUrl, alt: 'Your photo' }), errorBox(e.message));
    }
  }

  function errorBox(msg) {
    return h('div', { class: 'scan-error' }, h('p', { class: 'form-error' }, msg), shootButtons('Try another photo'));
  }

  function review({ label, matches, photo_url }, previewUrl) {
    const err = h('p', { class: 'form-error', role: 'alert' });
    const field = (label_, input, cls = '') => h('label', { class: `field ${cls}` }, h('span', {}, label_), input);
    const said = label.said || null;
    const best = matches[0];
    let choice = best && best.score >= 85 ? String(best.wine_id) : 'new';

    // ── Which wine is it? ────────────────────────────────────────────────
    const w = {
      producer: h('input', { required: true, value: label.producer }),
      name: h('input', { required: true, value: label.wine_name }),
      style: h('select', {}, STYLES.map(([k, l]) => h('option', { value: k, selected: k === label.style }, l))),
      country: h('input', { value: label.country }),
      region: h('input', { value: label.region }),
      appellation: h('input', { value: label.appellation }),
      classification: h('input', { value: label.classification }),
      grapes: h('input', { value: label.grapes.join(', ') }),
    };
    const newFields = h('div', { class: 'new-wine' },
      h('div', { class: 'grid-2' }, field('Producer', w.producer), field('Wine', w.name)),
      h('div', { class: 'grid-2' }, field('Style', w.style), field('Country', w.country)),
      h('div', { class: 'grid-2' }, field('Region', w.region), field('Appellation', w.appellation)),
      h('div', { class: 'grid-2' }, field('Classification', w.classification), field('Grapes', w.grapes)));

    const opt = (value, title, sub, style) => h('label', { class: `pick${choice === value ? ' on' : ''}` },
      h('input', { type: 'radio', name: 'wine', value, checked: choice === value,
        onchange: () => { choice = value; sync(); } }),
      capsule(style),
      h('span', { class: 'pick-text' }, h('span', { class: 'pick-title' }, title), h('small', {}, sub)));
    const picks = h('div', { class: 'picks', role: 'radiogroup', 'aria-label': 'Which wine is this?' },
      matches.map((m) => opt(String(m.wine_id), `${m.producer_name} ${m.name}`,
        m.in_cellar ? `In your cellar · ${m.in_cellar} ${m.in_cellar === 1 ? 'bottle' : 'bottles'}`
          : m.vintage ? 'Known wine, this vintage too' : 'Known wine — details already filled in', m.style)),
      opt('new', matches.length ? 'A different wine' : `${label.producer} ${label.wine_name}`.trim() || 'New wine',
        matches.length ? 'Add it as a new wine' : 'New wine — check the details below', label.style));
    const sync = () => {
      for (const p of picks.children) p.classList.toggle('on', p.querySelector('input').checked);
      newFields.hidden = choice !== 'new';
      const m = matches.find((x) => String(x.wine_id) === choice);
      const hasWindow = m?.vintage && (m.vintage.drink_from || m.vintage.drink_until);
      if (winBox) { winBox.hidden = !!hasWindow; }
    };

    // ── This bottle ──────────────────────────────────────────────────────
    const nv = h('input', { type: 'checkbox', checked: label.is_non_vintage || (!label.vintage && label.kind === 'spirit') });
    const year = h('input', { type: 'number', inputmode: 'numeric', min: 1900, max: new Date().getFullYear() + 1,
      value: label.vintage || '', required: !nv.checked, disabled: nv.checked, placeholder: 'Year' });
    nv.addEventListener('change', () => { year.disabled = nv.checked; year.required = !nv.checked; });

    let qty = 1;
    const qtyOut = h('output', { class: 'qty-val' }, '1');
    const setQty = (n) => { qty = Math.min(120, Math.max(1, n)); qtyOut.textContent = String(qty); price.update(); };
    const stepper = h('div', { class: 'stepper' },
      h('button', { type: 'button', class: 'btn btn-small', onclick: () => setQty(qty - 1), 'aria-label': 'One less' }, '−'), qtyOut,
      h('button', { type: 'button', class: 'btn btn-small', onclick: () => setQty(qty + 1), 'aria-label': 'One more' }, '+'),
      h('button', { type: 'button', class: 'link', onclick: () => setQty(6) }, '6'),
      h('button', { type: 'button', class: 'link', onclick: () => setQty(12) }, '12'));

    const sizes = SIZES.some(([ml]) => ml === label.size_ml) ? SIZES : [...SIZES, [label.size_ml, `${label.size_ml / 10} cl`]];
    const size = h('select', {}, sizes.map(([ml, l]) => h('option', { value: ml, selected: ml === label.size_ml }, l)));
    const currency = h('select', { onchange: (e) => store.set(CUR_KEY, e.target.value) },
      ['DKK', 'EUR', 'SEK', 'NOK', 'USD', 'GBP', 'CHF'].map((c) => h('option', { value: c, selected: c === (said?.price && said.currency ? said.currency : (store.get(CUR_KEY) || 'DKK')) }, c)));
    const price = purchasePrice(() => qty, currency, { value: said?.price ?? '', total: said?.price_for === 'total' });
    const vendor = h('input', { placeholder: 'Optional', autocomplete: 'off', value: said?.vendor || '' });
    const startQty = said?.qty || (said ? hintQty : 0);
    if (startQty) setQty(startQty);

    // Searched or spoken (no photo): look for a picture of the bottle online while you check the rest.
    let found = null;
    const useFound = h('input', { type: 'checkbox', checked: true });
    const foundBox = previewUrl ? null : h('div', { class: 'found-pic' },
      h('p', { class: 'searching' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), 'Looking for a picture of the label…'));
    const lookForPicture = () => {
      found = null;
      mount(foundBox, h('p', { class: 'searching' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), 'Looking for a picture of the label…'));
      const none = (msg) => { found = null; mount(foundBox, h('p', { class: 'searching' }, msg, ' ',
        h('button', { class: 'link', type: 'button', onclick: lookForPicture }, 'Try again'))); };
      api.findLabel({ producer: label.producer, wine: label.wine_name, vintage: label.vintage, appellation: label.appellation,
        region: label.region, country: label.country })
        .then((r) => {
          if (!r.image_url || !/^https?:/i.test(r.image_url)) { none('No picture found online.'); return; }
          found = r;
          mount(foundBox,
            linkedImg(r.image_url, 'found-img', () => none('The picture didn’t load.')),
            h('label', { class: 'check found-use' }, useFound,
              h('span', {}, 'Use this picture until I take my own', h('small', {}, `From ${r.credit_host} — linked, not copied`))));
        })
        .catch(() => none('Couldn’t look for a picture.'));
    };
    if (foundBox) lookForPicture();

    const useWin = h('input', { type: 'checkbox', checked: true });
    const winBox = label.drink_from || label.drink_until
      ? h('label', { class: 'check window-suggest' }, useWin,
          h('span', {}, `Use suggested drinking window ${label.drink_from || '?'}–${label.drink_until || '?'}`,
            h('small', {}, previewUrl ? 'An estimate from the label; you can edit it later.' : 'An estimate; you can edit it later.')))
      : null;

    // The chosen catalogue wine, or the new one created from the fields above.
    async function resolveWine() {
        let wineId = Number(choice), wineName;
        if (choice === 'new') {
          const val = (k) => w[k].value.trim();
          const style = val('style');
          try {
            const wine = await api.createWine({
              producer: { name: val('producer'), country: val('country'), region: val('region') },
              name: val('name'), style, kind: style === 'whisky' ? 'spirit' : label.kind,
              country: val('country'), region: val('region'), subregion: label.subregion, appellation: val('appellation'),
              classification: val('classification'), grapes: val('grapes').split(',').map((s) => s.trim()).filter(Boolean),
            });
            wineId = wine.id; wineName = `${wine.producer_name} ${wine.name}`;
          } catch (ex) {
            if (ex.status === 409 && ex.data?.id) wineId = ex.data.id; else throw ex;
          }
        }
        wineName ||= (() => { const m = matches.find((x) => x.wine_id === wineId); return m ? `${m.producer_name} ${m.name}` : `${w.producer.value} ${w.name.value}`; })();
        return { wineId, wineName };
    }

    // Fill gaps on the vintage only — never overwrite what's already there.
    async function fillGaps(vintageId) {
        const v = await api.vintage(vintageId);
        const patch = {};
        if (winBox && useWin.checked && !v.drink_from && !v.drink_until) {
          if (label.drink_from) patch.drink_from = label.drink_from;
          if (label.drink_until) patch.drink_until = label.drink_until;
          patch.window_source = 'Estimate from label scan';
        }
        if (photo_url && !v.label_image_url) patch.label_image_url = photo_url;
        else if (!photo_url && found && useFound.checked && !v.label_image_url) {
          patch.label_image_url = found.image_url; patch.label_image_credit = found.credit_url;
        }
        if (label.alcohol_pct && !v.alcohol_pct) patch.alcohol_pct = label.alcohol_pct;
        if (Object.keys(patch).length) await api.updateVintage(vintageId, patch);
    }

    // In watch and browse mode the bottle fields are hidden; the first tap on "Add to cellar (instead)" shows them.
    const btn = h('button', { class: `btn ${watchMode ? 'btn-ghost' : 'btn-primary'} btn-wide`, type: 'submit', onclick: (e) => {
      const box = form.querySelector('.buy-box');
      if (!box?.hidden) return;
      e.preventDefault(); box.hidden = false;
      btn.className = 'btn btn-primary btn-wide'; btn.textContent = 'Add to cellar';
      watchBtn.className = 'btn btn-ghost btn-wide';
      box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } }, watchMode ? 'Add to cellar instead' : 'Add to cellar');
    // Watch instead of buying: makes sure the wine and vintage exist, then asks which vintage(s) and a target price.
    const watchBtn = h('button', { class: `btn ${watchMode ? 'btn-primary' : 'btn-ghost'} btn-wide`, type: 'button', onclick: async () => {
      err.textContent = '';
      if (!nv.checked && !year.value) { err.textContent = 'Add the vintage, or tick Non-vintage.'; year.focus(); return; }
      watchBtn.disabled = true;
      try {
        const { wineId, wineName } = await resolveWine();
        const vintage = nv.checked ? 0 : Number(year.value);
        const vt = await api.ensureVintage({ wine_id: wineId, vintage });
        await fillGaps(vt.id);
        watchSheet({ wineId, name: wineName, vintageId: vt.id, vintage, onDone: () => go('/watch') });
      } catch (ex) { err.textContent = ex.message; }
      finally { watchBtn.disabled = false; }
    } }, watchMode ? 'Add to watchlist' : browseMode ? 'Watch it' : 'Watch instead');
    const form = h('form', { class: 'form', onsubmit: async (e) => {
      e.preventDefault(); err.textContent = ''; btn.disabled = true; btn.textContent = 'Saving…';
      try {
        const { wineId, wineName } = await resolveWine();
        const vintage = nv.checked ? 0 : Number(year.value);
        const res = await api.addBottles({
          wine_id: wineId, vintage, qty, size_ml: Number(size.value),
          purchase_price: price.perBottle(), purchase_currency: currency.value, vendor: vendor.value, photo_url,
        });
        await fillGaps(res.vintage_id);
        sessionCount += qty;
        saved({ name: wineName, vintage, qty, vintageId: res.vintage_id, previewUrl });
      } catch (ex) {
        err.textContent = ex.message; btn.disabled = false; btn.textContent = 'Add to cellar';
      }
    } },
      h('div', { class: `scan-head${previewUrl ? '' : ' no-photo'}` },
        previewUrl ? h('img', { class: 'scan-thumb', src: previewUrl, alt: '' }) : null,
        h('div', {},
          h('p', { class: 'producer' }, label.producer || 'Unknown producer'),
          h('p', { class: 'wine-name' }, label.wine_name || 'Unknown wine'),
          h('p', { class: 'meta' }, [origin(label), label.vintage ? String(label.vintage) : (label.is_non_vintage ? 'NV' : 'Vintage not found')].filter(Boolean).join(', ')),
          label.query ? h('p', { class: 'meta quote-small' }, `You said “${label.query}”`) : null)),
      label.confidence !== 'high' || label.notes
        ? h('p', { class: `scan-note conf-${label.confidence}` },
            label.confidence === 'low' ? 'Hard to read — please check everything. ' : label.confidence === 'medium' ? 'Please check the details. ' : '',
            label.notes)
        : null,
      h('div', { class: 'field' }, h('span', {}, 'Which wine is this?'), picks),
      newFields,
      h('div', { class: 'grid-2 align-end' }, field('Vintage', year), h('label', { class: 'check' }, nv, h('span', {}, 'Non-vintage'))),
      h('div', { class: 'form buy-box', hidden: watchMode || browseMode },
        h('div', { class: 'field' }, h('span', {}, 'How many'), stepper),
        field('Size', size),
        h('div', { class: 'grid-price align-end' }, price.el, field('Currency', currency)), price.hint,
        field('Bought from', vendor)),
      foundBox,
      winBox,
      err, watchMode ? [watchBtn, btn] : [btn, watchBtn],
      previewUrl
        ? h('button', { class: 'btn btn-ghost btn-wide', type: 'button', onclick: () => camera.click() }, 'Retake photo')
        : h('a', { class: 'btn btn-ghost btn-wide', href: '#/add' }, 'Search again'));
    mount(body, form);
    sync();
    window.scrollTo(0, 0);
  }

  function saved({ name, vintage, qty: n, vintageId, previewUrl }) {
    mount(root, header(), body, camera, library);
    mount(body, h('div', { class: `scan-saved${previewUrl ? '' : ' no-photo'}` },
      previewUrl ? h('img', { class: 'scan-thumb', src: previewUrl, alt: '' }) : null,
      h('div', {},
        h('p', { class: 'saved-title' }, `Added ${n} × ${name} ${vintageLabel(vintage)}`),
        h('a', { class: 'link', href: `#/v/${vintageId}` }, 'Open it'))),
      previewUrl ? shootButtons('Scan next bottle') : h('a', { class: 'btn btn-primary btn-wide', href: '#/add' }, 'Add another'),
      previewUrl ? h('a', { class: 'link link-center', href: '#/add' }, 'Search or speak instead') : shootButtons('Scan a label'),
      h('a', { class: 'btn btn-ghost btn-wide', href: '#/' }, 'Done'));
    toast('Added to your cellar.');
  }

  mount(root, header(), body, camera, library);
  if (byText) readText(byText); else idle();
}

// A picture on someone else's site: loaded from there, no referrer sent, quietly hidden if it breaks.
export function linkedImg(src, cls, onFail) {
  return h('img', { class: cls, src, alt: 'Label', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: onFail });
}

function cameraIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('class', 'icon');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', 'M4 8h3l2-3h6l2 3h3v11H4zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z');
  svg.append(p);
  return svg;
}
