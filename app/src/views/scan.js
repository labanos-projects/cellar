import { h, mount, toast, go } from '../dom.js';
import { api } from '../api.js';
import { purchasePrice } from '../price.js';
import { STYLES, SIZES, SPIRIT_SIZES, SPIRIT_TYPES, capsule, vintageLabel, origin, releaseLabel } from '../wine.js';
import { has } from '../features.js';
import { releaseFields } from './release.js';
import '../whisky.css';
import { shrinkPhoto } from '../photo.js';
import { watchSheet } from '../watch.js';
import { hasAiConsent, aiConsentBlock } from '../consent.js';
import { t, tn } from '../i18n.js';

// Scan mode: photo → Gemini reads the label → confirm → saved → next bottle.
// Built for entering a whole cellar in one go: the currency sticks
// between scans, and "Scan next bottle" goes straight back to the camera.
const CUR_KEY = 'cellar_scan_currency';
// Wine / Whisky switch (whisky flag only): the scan asks Gemini for just that kind's fields,
// which is much quicker than asking for both. Sticks between scans and visits.
const KIND_KEY = 'cellar_scan_kind';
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
  let lastShot = null;

  const scanKind = () => has('whisky') && store.get(KIND_KEY) === 'spirit' ? 'spirit' : 'wine';
  const kindSwitch = () => {
    if (!has('whisky')) return null;
    const btn = (k, label) => h('button', { type: 'button', class: `seg-btn${scanKind() === k ? ' on' : ''}`, 'aria-pressed': String(scanKind() === k),
      onclick: (e) => {
        store.set(KIND_KEY, k);
        for (const b of e.target.parentNode.children) { const on = b === e.target; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
      } }, t(label));
    return h('div', { class: 'seg scan-kind', role: 'group', 'aria-label': t('What are you scanning?') }, btn('wine', 'Wine'), btn('spirit', 'Whisky'));
  };

  const header = () => h('header', { class: 'top top-back' },
    h('button', { class: 'back', onclick: () => go('/add'), 'aria-label': t('Back') }, '‹'),
    h('div', {}, h('h1', { class: 'title' }, t(watchMode ? 'Watch a wine' : browseMode ? 'Found online' : byText ? 'Look up a wine' : 'Scan labels')),
      h('p', { class: 'subtitle' }, sessionCount ? t('{n} added this session', { n: sessionCount }) : byText ? t('Found with Google search.') : t('Photograph the front label, straight on.'))));

  const shootButtons = (primaryLabel = t('Take photo')) => h('div', { class: 'shoot' },
    kindSwitch(),
    h('button', { class: 'btn btn-primary btn-wide btn-shoot', type: 'button', onclick: () => camera.click() },
      cameraIcon(), primaryLabel),
    h('button', { class: 'link', type: 'button', onclick: () => library.click() }, t('Choose from photos')));

  const idle = () => mount(body,
    h('div', { class: 'scan-intro' },
      h('div', { class: 'scan-frame', 'aria-hidden': 'true' }, h('span'), h('span'), h('span'), h('span')),
      h('p', { class: 'hint' }, t('Fill the frame with the label. Good light, no glare. One bottle per photo.'))),
    shootButtons());

  async function readText(text) {
    mount(body, h('div', { class: 'scan-reading' },
      h('p', { class: 'quote' }, `“${text}”`),
      h('p', { class: 'reading', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), t('Looking it up…'))));
    try {
      review(await api.lookUp(text), null);
    } catch (e) {
      mount(body, h('p', { class: 'quote' }, `“${text}”`), h('div', { class: 'scan-error' }, h('p', { class: 'form-error' }, e.message),
        h('a', { class: 'btn btn-primary btn-wide', href: '#/add' }, t('Search again')), shootButtons(t('Scan the label instead'))));
    }
  }

  async function read(file) {
    let shot;
    try { shot = await shrinkPhoto(file); }
    catch { mount(body, errorBox(t('That file isn’t a photo this browser can open.'))); return; }
    lastShot = shot;
    readShot(shot, scanKind());
  }

  async function readShot(shot, kind) {
    mount(body, h('div', { class: 'scan-reading' },
      h('img', { class: 'scan-photo', src: shot.previewUrl, alt: t('Your photo') }),
      h('p', { class: 'reading', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), t('Reading the label…'))));
    try {
      const res = await api.scan(shot.base64, has('whisky') ? kind : null);
      review(res, shot.previewUrl, has('whisky') ? kind : null);
    } catch (e) {
      mount(body, h('img', { class: 'scan-photo', src: shot.previewUrl, alt: t('Your photo') }), errorBox(e.message));
    }
  }

  function errorBox(msg) {
    return h('div', { class: 'scan-error' }, h('p', { class: 'form-error' }, msg), shootButtons(t('Try another photo')));
  }

  function review({ label, matches, photo_url }, previewUrl, scannedAs = null) {
    // Read as wine but it's a whisky (or the other way round): offer to read the same photo again
    // as the right kind, so the kind-specific fields (bottling details / drinking window) get filled.
    const other = scannedAs && label.kind !== scannedAs && lastShot ? label.kind : null;
    const rescan = other ? h('p', { class: 'scan-note conf-medium' },
      other === 'spirit' ? t('This looks like a whisky. ') : t('This looks like a wine. '),
      h('button', { type: 'button', class: 'link', onclick: () => { store.set(KIND_KEY, other); readShot(lastShot, other); } },
        other === 'spirit' ? t('Read it again as whisky') : t('Read it again as wine'))) : null;
    const err = h('p', { class: 'form-error', role: 'alert' });
    const field = (label_, input, cls = '') => h('label', { class: `field ${cls}` }, h('span', {}, t(label_)), input);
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
      bottler: h('input', { value: label.bottler || '', placeholder: t('Leave empty if the distillery bottled it'), autocomplete: 'off' }),
      spirit_type: h('input', { value: label.spirit_type || '', list: 'scan-spirit-types', placeholder: 'Single malt', autocomplete: 'off' }),
    };
    // Whisky (behind the flag): distillery instead of producer, bottler + type instead of appellation/classification/grapes.
    const producerLabel = h('span', {}, t('Producer')), nameLabel = h('span', {}, t('Wine'));
    const appellationField = field('Appellation', w.appellation);
    const wineOnly = [appellationField, h('div', { class: 'grid-2' }, field('Classification', w.classification), field('Grapes', w.grapes))];
    const spiritOnly = [h('div', { class: 'grid-2' }, field('Bottled by', w.bottler), field('Type', w.spirit_type))];
    const newFields = h('div', { class: 'new-wine' },
      h('div', { class: 'grid-2' }, h('label', { class: 'field' }, producerLabel, w.producer), h('label', { class: 'field' }, nameLabel, w.name)),
      h('div', { class: 'grid-2' }, field('Style', w.style), field('Country', w.country)),
      h('div', { class: 'grid-2' }, field('Region', w.region), appellationField),
      wineOnly[1], ...spiritOnly,
      h('datalist', { id: 'scan-spirit-types' }, SPIRIT_TYPES.map((x) => h('option', { value: x }))));
    w.style.addEventListener('change', () => sync());

    const opt = (value, title, sub, style) => h('label', { class: `pick${choice === value ? ' on' : ''}` },
      h('input', { type: 'radio', name: 'wine', value, checked: choice === value,
        onchange: () => { choice = value; sync(); } }),
      capsule(style),
      h('span', { class: 'pick-text' }, h('span', { class: 'pick-title' }, title), h('small', {}, sub)));
    const isWhisky = label.kind === 'spirit' && has('whisky');
    const whichText = (sp) => (sp ? t('Which whisky is this?') : t('Which wine is this?'));
    const whichLabel = h('span', {}, whichText(isWhisky));
    const picks = h('div', { class: 'picks', role: 'radiogroup', 'aria-label': whichText(isWhisky) },
      matches.map((m) => opt(String(m.wine_id), `${m.producer_name} ${m.name}`,
        m.in_cellar ? tn(m.in_cellar, 'In your cellar · {n} bottle', 'In your cellar · {n} bottles')
          : isSp(m) ? t('Known whisky — check the bottling below')
          : m.vintage ? t('Known wine, this vintage too') : t('Known wine — details already filled in'), m.style)),
      opt('new', matches.length ? t(isWhisky ? 'A different whisky' : 'A different wine') : `${label.producer} ${label.wine_name}`.trim() || t(isWhisky ? 'New whisky' : 'New wine'),
        t(matches.length ? (isWhisky ? 'Add it as a new whisky' : 'Add it as a new wine') : (isWhisky ? 'New whisky — check the details below' : 'New wine — check the details below')), label.style));
    // Is the chosen (or new) bottle a whisky? Only when the whisky flag is on; otherwise everything stays wine.
    function isSp(m) { return has('whisky') && (m.kind === 'spirit' || m.style === 'whisky'); }
    const spirit = () => {
      if (choice === 'new') return has('whisky') && w.style.value === 'whisky';
      const m = matches.find((x) => String(x.wine_id) === choice);
      return !!m && isSp(m);
    };
    const sync = () => {
      for (const p of picks.children) p.classList.toggle('on', p.querySelector('input').checked);
      newFields.hidden = choice !== 'new';
      const m = matches.find((x) => String(x.wine_id) === choice);
      const hasWindow = m?.vintage && (m.vintage.drink_from || m.vintage.drink_until);
      const sp = spirit();
      if (winBox) { winBox.hidden = !!hasWindow || sp; }
      // Wine ⇄ whisky: labels, which fields show, the vintage vs. the bottling, bottle sizes.
      producerLabel.textContent = sp ? t('Distillery') : t('Producer');
      nameLabel.textContent = sp ? t('Name') : t('Wine');
      for (const el of wineOnly) el.hidden = sp;
      for (const el of spiritOnly) el.hidden = !sp;
      whichLabel.textContent = whichText(sp);
      vintageRow.hidden = sp; relBox.hidden = !sp;
      year.required = !sp && !nv.checked;
      setSizes(sp);
    };

    // ── This bottle ──────────────────────────────────────────────────────
    const nv = h('input', { type: 'checkbox', checked: label.is_non_vintage || (!label.vintage && label.kind === 'spirit') });
    const year = h('input', { type: 'number', inputmode: 'numeric', min: 1900, max: new Date().getFullYear() + 1,
      value: label.vintage || '', required: !nv.checked, disabled: nv.checked, placeholder: t('Year') });
    nv.addEventListener('change', () => { year.disabled = nv.checked; year.required = !nv.checked; });
    const vintageRow = h('div', { class: 'grid-2 align-end' }, field('Vintage', year), h('label', { class: 'check' }, nv, h('span', {}, t('Non-vintage'))));
    // Whisky: the bottling (distilled/bottled year, age, strength, cask), filled from the label.
    // The server reuses a known bottling with the same details, so a match doesn't make a duplicate.
    const rel = releaseFields({ vintage: label.vintage, bottled_year: label.bottled_year, age_years: label.age_years,
      alcohol_pct: label.alcohol_pct, cask: label.cask, cask_no: label.cask_no, edition: label.edition });
    const relBox = h('div', { class: 'field release-new', hidden: true }, h('span', {}, t('This bottling')), rel.el);
    // Wine: the vintage year. Whisky: the bottling fields. Same shape for addBottles and ensureVintage.
    const which = () => spirit() ? rel.values() : { vintage: nv.checked ? 0 : Number(year.value) };
    const whichLabelText = (v) => spirit() ? releaseLabel(v) : vintageLabel(v.vintage);

    let qty = 1;
    const qtyOut = h('output', { class: 'qty-val' }, '1');
    const setQty = (n) => { qty = Math.min(120, Math.max(1, n)); qtyOut.textContent = String(qty); price.update(); };
    const stepper = h('div', { class: 'stepper' },
      h('button', { type: 'button', class: 'btn btn-small', onclick: () => setQty(qty - 1), 'aria-label': t('One less') }, '−'), qtyOut,
      h('button', { type: 'button', class: 'btn btn-small', onclick: () => setQty(qty + 1), 'aria-label': t('One more') }, '+'),
      h('button', { type: 'button', class: 'link', onclick: () => setQty(6) }, '6'),
      h('button', { type: 'button', class: 'link', onclick: () => setQty(12) }, '12'));

    const size = h('select');
    let sizesFor = null;
    const setSizes = (sp) => {
      if (sizesFor === sp) return;
      sizesFor = sp;
      const list = sp ? SPIRIT_SIZES : SIZES;
      const want = label.size_ml === (sp ? 750 : 700) ? (sp ? 700 : 750) : label.size_ml; // the model's default for the other kind
      const opts = list.some(([ml]) => ml === want) ? list : [...list, [want, `${want / 10} cl`]];
      mount(size, opts.map(([ml, l]) => h('option', { value: ml, selected: ml === want }, l)));
    };
    const currency = h('select', { onchange: (e) => store.set(CUR_KEY, e.target.value) },
      ['DKK', 'EUR', 'SEK', 'NOK', 'USD', 'GBP', 'CHF'].map((c) => h('option', { value: c, selected: c === (said?.price && said.currency ? said.currency : (store.get(CUR_KEY) || 'DKK')) }, c)));
    const price = purchasePrice(() => qty, currency, { value: said?.price ?? '', total: said?.price_for === 'total' });
    const vendor = h('input', { placeholder: t('Optional'), autocomplete: 'off', value: said?.vendor || '' });
    const startQty = said?.qty || (said ? hintQty : 0);
    if (startQty) setQty(startQty);

    // Searched or spoken (no photo): look for a picture of the bottle online while you check the rest.
    let found = null;
    const useFound = h('input', { type: 'checkbox', checked: true });
    const foundBox = previewUrl ? null : h('div', { class: 'found-pic' },
      h('p', { class: 'searching' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), t('Looking for a picture of the label…')));
    const lookForPicture = () => {
      found = null;
      mount(foundBox, h('p', { class: 'searching' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), t('Looking for a picture of the label…')));
      const none = (msg) => { found = null; mount(foundBox, h('p', { class: 'searching' }, msg, ' ',
        h('button', { class: 'link', type: 'button', onclick: lookForPicture }, t('Try again')))); };
      api.findLabel({ producer: label.producer, wine: label.wine_name, vintage: label.vintage, appellation: label.appellation,
        region: label.region, country: label.country })
        .then((r) => {
          if (!r.image_url || !/^https?:/i.test(r.image_url)) { none(t('No picture found online.')); return; }
          found = r;
          mount(foundBox,
            linkedImg(r.image_url, 'found-img', () => none(t('The picture didn’t load.'))),
            h('label', { class: 'check found-use' }, useFound,
              h('span', {}, t('Use this picture until I take my own'), h('small', {}, t('From {host} — linked, not copied', { host: r.credit_host })))));
        })
        .catch(() => none(t('Couldn’t look for a picture.')));
    };
    if (foundBox) lookForPicture();

    const useWin = h('input', { type: 'checkbox', checked: true });
    const winBox = label.drink_from || label.drink_until
      ? h('label', { class: 'check window-suggest' }, useWin,
          h('span', {}, t('Use suggested drinking window {from}–{until}', { from: label.drink_from || '?', until: label.drink_until || '?' }),
            h('small', {}, previewUrl ? t('An estimate from the label; you can edit it later.') : t('An estimate; you can edit it later.'))))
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
              name: val('name'), style, kind: style === 'whisky' ? 'spirit' : style === label.style ? label.kind : 'wine',
              country: val('country'), region: val('region'), subregion: label.subregion,
              ...(spirit() ? { bottler: val('bottler') || null, spirit_type: val('spirit_type') || null }
                : { appellation: val('appellation'), classification: val('classification'),
                    grapes: val('grapes').split(',').map((s) => s.trim()).filter(Boolean) }),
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
        if (winBox && !winBox.hidden && useWin.checked && !v.drink_from && !v.drink_until) {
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
      btn.className = 'btn btn-primary btn-wide'; btn.textContent = t('Add to cellar');
      watchBtn.className = 'btn btn-ghost btn-wide';
      box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } }, watchMode ? t('Add to cellar instead') : t('Add to cellar'));
    // Watch instead of buying: makes sure the wine and vintage exist, then asks which vintage(s) and a target price.
    const watchBtn = h('button', { class: `btn ${watchMode ? 'btn-primary' : 'btn-ghost'} btn-wide`, type: 'button', onclick: async () => {
      err.textContent = '';
      if (!spirit() && !nv.checked && !year.value) { err.textContent = t('Add the vintage, or tick Non-vintage.'); year.focus(); return; }
      watchBtn.disabled = true;
      try {
        const w_ = which();
        const { wineId, wineName } = await resolveWine();
        const vintage = w_.vintage;
        const vt = await api.ensureVintage({ wine_id: wineId, ...w_ });
        await fillGaps(vt.id);
        watchSheet({ wineId, name: wineName, vintageId: vt.id, vintage, onDone: () => go('/watch') });
      } catch (ex) { err.textContent = ex.message; }
      finally { watchBtn.disabled = false; }
    } }, watchMode ? t('Add to watchlist') : browseMode ? t('Watch it') : t('Watch instead'));
    const form = h('form', { class: 'form', onsubmit: async (e) => {
      e.preventDefault(); err.textContent = ''; btn.disabled = true; btn.textContent = t('Saving…');
      try {
        const w_ = which();
        const { wineId, wineName } = await resolveWine();
        const res = await api.addBottles({
          wine_id: wineId, ...w_, qty, size_ml: Number(size.value),
          purchase_price: price.perBottle(), purchase_currency: currency.value, vendor: vendor.value, photo_url,
        });
        await fillGaps(res.vintage_id);
        sessionCount += qty;
        saved({ name: wineName, what: whichLabelText(w_), qty, vintageId: res.vintage_id, previewUrl });
      } catch (ex) {
        err.textContent = ex.message; btn.disabled = false; btn.textContent = t('Add to cellar');
      }
    } },
      h('div', { class: `scan-head${previewUrl ? '' : ' no-photo'}` },
        previewUrl ? h('img', { class: 'scan-thumb', src: previewUrl, alt: '' }) : null,
        h('div', {},
          h('p', { class: 'producer' }, label.producer || t('Unknown producer')),
          h('p', { class: 'wine-name' }, label.wine_name || t('Unknown wine')),
          h('p', { class: 'meta' }, (label.kind === 'spirit'
            ? [origin(label), label.age_years ? t('{n} yo', { n: String(label.age_years).replace('.', ',') }) : null, label.bottled_year || label.vintage || null,
               label.alcohol_pct ? `${String(label.alcohol_pct).replace('.', ',')}%` : null]
            : [origin(label), label.vintage ? String(label.vintage) : (label.is_non_vintage ? t('NV') : t('Vintage not found'))]).filter(Boolean).join(', ')),
          label.query ? h('p', { class: 'meta quote-small' }, t('You said “{q}”', { q: label.query })) : null)),
      label.confidence !== 'high' || label.notes
        ? h('p', { class: `scan-note conf-${label.confidence}` },
            label.confidence === 'low' ? t('Hard to read — please check everything. ') : label.confidence === 'medium' ? t('Please check the details. ') : '',
            label.notes)
        : null,
      rescan,
      h('div', { class: 'field' }, whichLabel, picks),
      newFields,
      vintageRow, relBox,
      h('div', { class: 'form buy-box', hidden: watchMode || browseMode },
        h('div', { class: 'field' }, h('span', {}, 'How many'), stepper),
        field('Size', size),
        h('div', { class: 'grid-price align-end' }, price.el, field('Currency', currency)), price.hint,
        field('Bought from', vendor)),
      foundBox,
      winBox,
      err, watchMode ? [watchBtn, btn] : [btn, watchBtn],
      previewUrl
        ? h('button', { class: 'btn btn-ghost btn-wide', type: 'button', onclick: () => camera.click() }, t('Retake photo'))
        : h('a', { class: 'btn btn-ghost btn-wide', href: '#/add' }, t('Search again')));
    mount(body, form);
    sync();
    window.scrollTo(0, 0);
  }

  function saved({ name, what, qty: n, vintageId, previewUrl }) {
    mount(root, header(), body, camera, library);
    mount(body, h('div', { class: `scan-saved${previewUrl ? '' : ' no-photo'}` },
      previewUrl ? h('img', { class: 'scan-thumb', src: previewUrl, alt: '' }) : null,
      h('div', {},
        h('p', { class: 'saved-title' }, t('Added {n} × {name} {what}', { n, name, what })),
        h('a', { class: 'link', href: `#/v/${vintageId}` }, t('Open it')))),
      previewUrl ? shootButtons(t('Scan next bottle')) : h('a', { class: 'btn btn-primary btn-wide', href: '#/add' }, t('Add another')),
      previewUrl ? h('a', { class: 'link link-center', href: '#/add' }, t('Search or speak instead')) : shootButtons(t('Scan a label')),
      h('a', { class: 'btn btn-ghost btn-wide', href: '#/' }, t('Done')));
    toast('Added to your cellar.');
  }

  mount(root, header(), body, camera, library);
  const start = () => { if (byText) readText(byText); else idle(); };
  // Photos and look-ups go to Google Gemini: ask first (the server checks too).
  if (hasAiConsent()) start(); else mount(body, aiConsentBlock(start));
}

// A picture on someone else's site: loaded from there, no referrer sent, quietly hidden if it breaks.
export function linkedImg(src, cls, onFail) {
  return h('img', { class: cls, src, alt: t('Label'), loading: 'lazy', referrerpolicy: 'no-referrer', onerror: onFail });
}

function cameraIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('class', 'icon');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', 'M4 8h3l2-3h6l2 3h3v11H4zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z');
  svg.append(p);
  return svg;
}
