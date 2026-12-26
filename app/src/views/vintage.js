import { h, mount, toast, go, AS_TYPED } from '../dom.js';
import { api } from '../api.js';
import { capsule, windowBand, vintageLabel, sizeLabel, styleLabel, money, isSpirit, releaseLabel, abvLabel } from '../wine.js';
import { has } from '../features.js';
import { mapManifest, countryOf } from '../regions.js';
import { releaseSheet } from './release.js';
import { wineSheet, moveSheet } from './editwine.js';
import { sheet } from '../sheet.js';
import { priceBlock } from './prices.js';
import { linkedImg } from './scan.js';
import { shrinkPhoto } from '../photo.js';
import { watchSheet } from '../watch.js';
import { t, tn } from '../i18n.js';

const REMOVE_AS = [['consumed', 'Drank it'], ['gifted', 'Gave it away'], ['sold', 'Sold it'], ['lost', 'Broken or lost']];
const STATUS_TEXT = { consumed: 'Enjoyed', gifted: 'Given away', sold: 'Sold', lost: 'Broken or lost' };

export async function vintageView(root, id) {
  const v = await api.vintage(id);
  const [wine, bottles, gone, watched] = await Promise.all([
    api.wine(v.wine_id),
    api.bottles({ vintage_id: id }),
    api.bottles({ vintage_id: id, status: 'removed' }),
    api.watchlist().catch(() => []),
  ]);
  const reload = () => vintageView(root, id);
  const spirit = isSpirit(wine);

  // Take out (kept as history) — or "Added by mistake", which deletes the bottle rows outright.
  const removeSheet = (ids) => {
    const note = h('textarea', { rows: 3, placeholder: t('Occasion, who you shared it with, how it tasted…') });
    const noteField = h('label', { class: 'field' }, h('span', {}, t('Note (optional)')), note);
    const mistakeHint = h('p', { class: 'hint', hidden: true },
      t('Removes it from your cellar completely, as if it was never added. It won’t show in your history. The wine itself stays in the app.'));
    let as = 'consumed';
    let qty = 1;
    const qtyOut = h('output', { class: 'qty-val', 'aria-live': 'polite' }, '1');
    const title = () => as === 'mistake'
      ? (qty > 1 ? t('Remove {n} bottles', { n: qty }) : t('Remove a bottle'))
      : (qty > 1 ? t('Take out {n} bottles', { n: qty }) : t('Take out a bottle'));
    const update = () => {
      qtyOut.textContent = String(qty);
      const mistake = as === 'mistake';
      noteField.hidden = mistake; mistakeHint.hidden = !mistake;
      const dlg = document.querySelector('dialog.sheet[open]');
      if (!dlg) return;
      dlg.querySelector('.sheet-title').textContent = title();
      const ok = dlg.querySelector('button[type=submit]');
      ok.textContent = mistake ? t('Remove') : t('Take out');
      ok.classList.toggle('btn-danger', mistake); ok.classList.toggle('btn-primary', !mistake);
    };
    const choices = h('div', { class: 'choices', role: 'radiogroup', 'aria-label': t('What happened') },
      [...REMOVE_AS, ['mistake', 'Added by mistake']].map(([k, label]) => h('button', { type: 'button', role: 'radio', class: `choice${k === as ? ' on' : ''}`,
        'aria-checked': String(k === as),
        onclick: (e) => { as = k; for (const c of choices.children) { c.classList.remove('on'); c.setAttribute('aria-checked', 'false'); }
          e.currentTarget.classList.add('on'); e.currentTarget.setAttribute('aria-checked', 'true'); update(); } }, t(label))));
    const setQty = (n) => { qty = Math.max(1, Math.min(ids.length, n)); update(); };
    const stepper = ids.length > 1 ? h('div', { class: 'field' }, h('span', {}, t('How many')),
      h('div', { class: 'stepper' },
        h('button', { type: 'button', class: 'btn btn-small', onclick: () => setQty(qty - 1), 'aria-label': t('One less') }, '−'), qtyOut,
        h('button', { type: 'button', class: 'btn btn-small', onclick: () => setQty(qty + 1), 'aria-label': t('One more') }, '+'))) : null;
    sheet(title(), [choices, stepper, noteField, mistakeHint], { confirm: t('Take out'), onConfirm: async () => {
      const pickIds = ids.slice(0, qty);
      if (as === 'mistake') {
        await api.deleteBottles(pickIds);
        toast(qty > 1 ? t('{n} bottles removed.', { n: qty }) : t('Bottle removed.'));
      } else {
        await api.removeBottles({ ids: pickIds, status: as, note: note.value });
        toast(as === 'consumed' ? t('Cheers! Moved to History.') : t('Taken out of the cellar.'));
      }
      reload();
    } });
  };

  // My note: private to you, one per wine/bottling, stays when the bottles are gone.
  const noteSheet = () => {
    const text = h('textarea', { rows: 6, maxlength: 4000, placeholder: t('Where you bought it, what to pair it with, how it tasted…') }, v.my_note || '');
    text.value = v.my_note || '';
    sheet(v.my_note ? t('Edit my note') : t('Add a note'), [text, h('p', { class: 'hint' }, t('Only you can see it. Empty it to delete.'))],
      { confirm: t('Save note'), onConfirm: async () => {
        await api.saveNote(Number(id), text.value);
        toast(text.value.trim() ? t('Note saved.') : t('Note deleted.'));
        reload();
      } });
  };
  const noteBlock = h('section', { class: 'block my-note' },
    h('div', { class: 'block-head' }, h('h2', {}, t('My note')),
      h('button', { class: 'link', onclick: noteSheet }, v.my_note ? t('Edit') : t('Add'))),
    v.my_note
      ? [h('p', { class: 'note-text', style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: '0 0 4px' } }, v.my_note), v.my_note_at ? h('small', { class: 'hint' }, t('Updated {date}', { date: String(v.my_note_at).slice(0, 10) })) : null]
      : h('p', { class: 'empty-inline' }, t('No note yet.')));

  // Ratings: your own 100-point score (private) and expert scores (shared).
  const num = (x) => String(Number(x)).replace('.', ',');
  const myRatingSheet = () => {
    const input = h('input', { type: 'text', inputmode: 'decimal', value: v.my_rating != null ? num(v.my_rating) : '', placeholder: t('e.g. 91') });
    sheet('My rating', [h('label', { class: 'field' }, h('span', {}, t('Points out of 100')), input),
      h('p', { class: 'hint' }, t('Only you see it. Empty it to remove.'))],
      { confirm: t('Save rating'), onConfirm: async () => {
        await api.saveMyRating(Number(id), input.value.trim() ? input.value.trim() : null);
        toast(input.value.trim() ? t('Rating saved.') : t('Rating removed.'));
        reload();
      } });
  };
  const expertSheet = async (r = null) => {
    const list = await api.experts(spirit ? 'whisky' : 'wine').catch(() => []);
    // Search-as-you-type: up to 6 suggestions (name or publication), or "Add … as a new expert".
    const fold = (x) => String(x || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    let chosen = r ? list.find((e) => e.id === r.expert_id) || null : null; // an expert, 'new', or null
    const who = h('input', { ...AS_TYPED, type: 'search', value: r?.expert || '', placeholder: t('Search experts, e.g. Suckling or Vinous') });
    const picked = h('small', { class: 'hint' });
    const sugg = h('div', { class: 'release-pick', role: 'listbox', 'aria-label': t('Experts') });
    const newName = h('input', { placeholder: t('e.g. Antonio Galloni'), autocomplete: 'off' });
    const newPub = h('input', { placeholder: t('e.g. Vinous'), autocomplete: 'off' });
    const newScale = h('select', {}, h('option', { value: 100 }, t('100 points')), h('option', { value: 20 }, t('20 points')));
    const newFor = h('select', {}, h('option', { value: spirit ? 'whisky' : 'wine' }, spirit ? t('Whisky') : t('Wine')), h('option', { value: 'both' }, t('Wine and whisky')));
    const newBox = h('div', { class: 'new-wine', hidden: true },
      h('div', { class: 'grid-2' }, h('label', { class: 'field' }, h('span', {}, t('Name')), newName), h('label', { class: 'field' }, h('span', {}, t('Publication')), newPub)),
      h('div', { class: 'grid-2' }, h('label', { class: 'field' }, h('span', {}, t('Scale')), newScale), h('label', { class: 'field' }, h('span', {}, t('Rates')), newFor)));
    const describe = (e) => [e.publication, e.scale === 20 ? t('20-point scale') : null].filter(Boolean).join(' · ');
    const choose = (e) => {
      chosen = e;
      newBox.hidden = e !== 'new';
      if (e === 'new') { newName.value = who.value.trim(); picked.textContent = t('New expert — add the details below.'); }
      else if (e) { who.value = e.name; picked.textContent = describe(e); }
      else picked.textContent = '';
      sugg.replaceChildren();
    };
    const suggest = () => {
      const q = fold(who.value.trim());
      const exact = list.find((e) => fold(e.name) === q);
      if (exact) { choose(exact); return; }
      chosen = null; newBox.hidden = true; picked.textContent = '';
      if (!q) { sugg.replaceChildren(); return; }
      const hits = list.filter((e) => fold(e.name).includes(q) || fold(e.publication).includes(q)).slice(0, 6);
      sugg.replaceChildren(
        ...hits.map((e) => h('button', { type: 'button', class: 'release-opt', role: 'option', onclick: () => choose(e) },
          h('span', {}, e.name), h('small', {}, describe(e)))),
        h('button', { type: 'button', class: 'release-opt', role: 'option', onclick: () => choose('new') },
          h('span', {}, t('+ Add “{name}” as a new expert', { name: who.value.trim() }))));
    };
    who.addEventListener('input', suggest);
    if (chosen) picked.textContent = describe(chosen);
    const score = h('input', { type: 'text', inputmode: 'decimal', value: r ? num(r.score) : '', placeholder: t('e.g. 91') });
    const text = h('input', { value: r?.score_text || '', placeholder: t('e.g. 90-92') });
    const note = h('textarea', { rows: 2, maxlength: 500, placeholder: t('Source: issue, date, batch … (optional)') });
    note.value = r?.note || '';
    const del = r ? h('button', { type: 'button', class: 'link link-danger', onclick: async () => {
      if (!confirm(t('Delete {name}’s score?', { name: r.expert }))) return;
      await api.deleteExpertRating(r.id); document.querySelector('dialog.sheet[open]')?.remove(); toast('Score deleted.'); reload();
    } }, t('Delete this score')) : null;
    sheet(r ? t('{name}’s score', { name: r.expert }) : t('Add expert rating'), [
      h('label', { class: 'field' }, h('span', {}, t('Expert')), who, picked), sugg, newBox,
      h('div', { class: 'grid-2' }, h('label', { class: 'field' }, h('span', {}, t('Score')), score), h('label', { class: 'field' }, h('span', {}, t('As written')), text)),
      h('label', { class: 'field' }, h('span', {}, t('Note')), note),
      h('p', { class: 'hint' }, spirit ? t('Expert scores are shared: everyone with this whisky sees them.') : t('Expert scores are shared: everyone with this wine sees them.')), del],
      { confirm: t('Save score'), onConfirm: async () => {
        const body = { vintage_id: Number(id), score: score.value.trim(), score_text: text.value, note: note.value };
        if (chosen === 'new') body.expert = { name: newName.value, publication: newPub.value, scale: Number(newScale.value), applies_to: newFor.value };
        else if (chosen) body.expert_id = chosen.id;
        else throw new Error(who.value.trim() ? t('Pick an expert from the suggestions, or add them as a new expert.') : t('Search for the expert first.'));
        await api.saveExpertRating(body);
        toast('Score saved.');
        reload();
      } });
  };
  // Expert scores come best first; show the top few and fold the rest behind "Show N more".
  const SHOW_EXPERTS = 3;
  const moreExperts = Math.max(0, (v.expert_ratings || []).length - SHOW_EXPERTS);
  const ratingsBlock = h('section', { class: 'block ratings' },
    h('div', { class: 'block-head' }, h('h2', {}, t('Ratings')),
      h('button', { class: 'link', onclick: () => expertSheet() }, t('Add expert rating'))),
    h('ul', { class: 'bottles' },
      h('li', { class: 'bottle' },
        h('div', { class: 'bottle-main' }, h('span', {}, t('My rating')), h('small', {}, v.my_rating != null ? t('Only you see this') : t('Not rated yet'))),
        h('button', { class: 'btn btn-small', onclick: myRatingSheet, 'aria-label': t('Edit my rating') },
          v.my_rating != null ? h('strong', {}, num(v.my_rating)) : t('Rate'))),
      (v.expert_ratings || []).map((r, i) => h('li', { class: 'bottle', hidden: i >= SHOW_EXPERTS },
        h('div', { class: 'bottle-main' },
          h('span', {}, r.expert, r.publication ? h('small', { style: { display: 'inline', marginLeft: '6px' } }, r.publication) : null),
          r.note ? h('small', {}, r.note) : null),
        h('button', { class: 'btn btn-small', onclick: () => expertSheet(r), 'aria-label': t('Edit {name}’s score', { name: r.expert }) },
          h('strong', {}, r.score_text && r.score_text !== num(r.score) ? r.score_text : num(r.score)),
          r.scale === 20 ? '/20' : ''))),
      moreExperts > 0 ? h('li', { class: 'more-row' }, h('button', { type: 'button', class: 'link', 'aria-expanded': 'false', onclick: (e) => {
        const btn = e.currentTarget, open = btn.getAttribute('aria-expanded') !== 'true';
        btn.closest('ul').querySelectorAll('li.bottle').forEach((li, i) => { if (i > SHOW_EXPERTS) li.hidden = !open; }); // i 0 = My rating
        btn.setAttribute('aria-expanded', String(open));
        btn.textContent = open ? t('Show fewer') : t('Show {n} more', { n: moreExperts });
      } }, t('Show {n} more', { n: moreExperts }))) : null));

  const windowSheet = () => {
    const f = (name, label) => h('label', { class: 'field field-year' }, h('span', {}, label),
      h('input', { type: 'number', inputmode: 'numeric', min: 1900, max: 2200, name, value: v[name] || '' }));
    const fields = [f('drink_from', t('Drink from')), f('drink_until', t('Drink by')), f('peak_from', t('Peak from')), f('peak_until', t('Peak until'))];
    sheet('Drinking window', [h('div', { class: 'grid-2' }, fields),
      h('p', { class: 'hint' }, t('Years. Leave peak empty if you don’t know it.'))],
      { confirm: t('Save window'), onConfirm: async (box) => {
        const body = { window_source: 'manual' };
        for (const i of box.querySelectorAll('input')) body[i.name] = i.value ? Number(i.value) : null;
        await api.updateVintage(id, body);
        toast('Drinking window saved.');
        reload();
      } });
  };

  // ── Label picture: your own photo, or a linked one from a producer/shop page ──
  const img = /^https?:/i.test(v.label_image_url || '') ? v.label_image_url : null;
  const linked = !!(img && v.label_image_credit);
  const creditHost = linked ? (() => { try { return new URL(v.label_image_credit).hostname.replace(/^www\./, ''); } catch { return ''; } })() : '';
  const camIn = h('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true, onchange: async (e) => {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    try {
      toast('Saving photo…');
      const shot = await shrinkPhoto(f);
      const { url } = await api.uploadPhoto(shot.base64);
      await api.updateVintage(id, { label_image_url: url, label_image_credit: null });
      toast('Label photo saved.');
      reload();
    } catch (ex) { toast(ex.message, 'err'); }
  } });
  const findBtn = h('button', { class: 'link', type: 'button', onclick: async () => {
    findBtn.disabled = true; findBtn.textContent = t('Looking…');
    try {
      const r = await api.findLabel({ vintage_id: id });
      if (!r.image_url || !/^https?:/i.test(r.image_url)) { toast('No picture found online this time. Try again, or take your own when you open the case.'); return; }
      sheet('Use this picture?', [
        linkedImg(r.image_url, 'found-img'),
        h('p', { class: 'hint' }, t('From {host}. It’s linked, not copied, and your own photo replaces it whenever you take one.', { host: r.credit_host })),
      ], { confirm: t('Use it'), onConfirm: async () => {
        await api.updateVintage(id, { label_image_url: r.image_url, label_image_credit: r.credit_url });
        toast('Picture added.');
        reload();
      } });
    } catch (ex) { toast(ex.message, 'err'); }
    finally { findBtn.disabled = false; findBtn.textContent = t('Find a picture online'); }
  } }, t('Find a picture online'));
  const picActions = h('div', { class: 'pic-actions' },
    h('button', { class: 'link', type: 'button', onclick: () => camIn.click() },
      img ? (linked ? t('Use my own photo') : t('Retake photo')) : t('Take a label photo')),
    img ? null : findBtn,
    camIn);

  // Watching this vintage, or any vintage of the wine? The specific one wins.
  const mine = watched.filter((e) => e.wine_id === Number(v.wine_id));
  const watch = mine.find((e) => e.vintage_id === Number(id)) || mine.find((e) => e.vintage_id === null);
  const watchName = `${wine.producer_name} ${wine.name}`;
  const watchBtn = h('button', { class: `link watch-btn${watch ? ' on' : ''}`, type: 'button',
    onclick: () => watch ? watchSheet({ entry: watch, name: watchName, onDone: reload })
      : watchSheet({ wineId: Number(v.wine_id), name: watchName, vintageId: Number(id), vintage: v.vintage, onDone: reload }) },
    watch ? (watch.vintage_id ? t('★ Watching') : t('★ Watching all vintages')) : t('☆ Watch'));

  // Origin: "Chablis, France". The country becomes a link to its region map once the map list has
  // loaded (only when that country has a map of the right kind and the maps are switched on for you).
  const countryEl = wine.country ? h('span', {}, wine.country) : null;
  const originOf = (place) => place || countryEl
    ? h('span', {}, place || null, place && countryEl ? ', ' : null, countryEl) : '';
  if (countryEl && has('region_maps')) {
    mapManifest().then((m) => {
      const c = countryOf(wine.country, m);
      if (!c || (c.kind === 'whisky') !== spirit || (spirit && !has('whisky'))) return;
      countryEl.replaceWith(h('a', { class: 'origin-map', href: `#/map/${c.id}`, 'aria-label': t('{country}: open the map', { country: wine.country }),
        style: { color: 'var(--garnet)', fontWeight: '600', textUnderlineOffset: '3px' } }, wine.country));
    }).catch(() => {});
  }

  // Whisky: the size(s) of my bottles of this bottling, standard 70 cl included ("70 cl", "70 cl, 5 cl").
  const cl = (ml) => (ml >= 1000 ? `${String(ml / 1000).replace('.', ',')} l` : `${String(ml / 10).replace('.', ',')} cl`);
  const sizes = [...new Set((bottles.length ? bottles : gone).map((b) => Number(b.size_ml)).filter(Boolean))]
    .sort((a, b) => b - a).map(cl).join(', ');
  const grapes = (wine.grapes || []).map((g) => g.percent ? `${g.name} ${g.percent}%` : g.name).join(', ');
  const facts = spirit ? [
    ['Type', wine.spirit_type],
    ['Bottled by', wine.bottler],
    ['Origin', originOf(wine.region)],
    ['Distilled', Number(v.vintage) ? String(v.vintage) : ''],
    ['Bottled', Number(v.bottled_year) ? String(v.bottled_year) : ''],
    ['Age', Number(v.age_years) ? t('{n} years', { n: String(Number(v.age_years)).replace('.', ',') }) : t('No age statement')],
    ['Strength', abvLabel(v)],
    ['Bottle size', sizes],
    ['Cask', v.cask],
    ['Cask no.', v.cask_no],
    ['Edition', v.edition],
    ['Notes', v.notes],
  ].filter(([, val]) => val) : [
    ['Style', styleLabel(wine.style)],
    ['Origin', originOf(wine.appellation || wine.region)],
    ['Classification', wine.classification],
    ['Grapes', grapes],
    ['Alcohol', v.alcohol_pct ? `${Number(v.alcohol_pct)}%` : ''],
  ].filter(([, val]) => val);

  mount(root,
    h('header', { class: 'top top-back' },
      h('button', { class: 'back', onclick: () => history.length > 1 ? history.back() : go('/'), 'aria-label': t('Back') }, '‹'),
      h('div', {}), watchBtn),
    h('section', { class: `label-card${img ? ' has-photo' : ''}` },
      capsule(wine.style),
      h('div', {},
        h('p', { class: 'producer' }, wine.producer_name),
        h('h1', { class: 'wine-title' }, wine.name),
        spirit && wine.bottler ? h('p', { class: 'bottler' }, t('Bottled by {name}', { name: wine.bottler })) : null,
        h('p', { class: 'vintage-big' }, spirit ? releaseLabel(v) : vintageLabel(v.vintage))),
      img ? h('div', { class: 'label-photo' },
        h('a', { href: linked ? v.label_image_credit : img, target: '_blank', rel: 'noopener noreferrer' },
          linkedImg(img, linked ? 'is-linked' : '', (e) => { e.target.closest('.label-card')?.classList.remove('has-photo'); e.target.closest('.label-photo')?.remove(); })),
        linked ? h('small', { class: 'credit' }, creditHost) : null) : null),
    picActions,
    ratingsBlock,
    noteBlock,
    // Whisky: the bottling details are what you look for first.
    spirit ? h('section', { class: 'block' },
      h('div', { class: 'block-head' }, h('h2', {}, t('About this bottling')),
        has('whisky') ? h('button', { class: 'link', onclick: () => releaseSheet({ wine, v, onDone: reload }) }, t('Edit')) : null),
      h('dl', { class: 'facts' }, facts.map(([k, val]) => [h('dt', {}, t(k)), h('dd', {}, val)]))) : null,
    spirit ? null : h('section', { class: 'block' },
      h('div', { class: 'block-head' }, h('h2', {}, t('Drinking window')),
        h('button', { class: 'link', onclick: windowSheet }, v.drink_from || v.drink_until ? t('Edit') : t('Set'))),
      windowBand(v)),
    priceBlock(id, Number((bottles[0] || gone[0])?.size_ml) || 750),
    has('friends') ? friendsBlock(id) : null,
    h('section', { class: 'block' },
      h('div', { class: 'block-head' },
        h('h2', {}, bottles.length ? t('In the cellar ({n})', { n: bottles.length }) : t('In the cellar')),
        h('a', { class: 'link', href: `#/add/${id}` }, t('Add more'))),
      bottles.length
        ? [h('ul', { class: 'bottles' }, groupBottles(bottles).map((g) => { const b = g[0]; return h('li', { class: 'bottle' },
            h('div', { class: 'bottle-main' },
              h('span', {}, tn(g.length, '{n} bottle', '{n} bottles'),
                sizeLabel(Number(b.size_ml), spirit) ? `, ${sizeLabel(Number(b.size_ml), spirit)}` : ''),
              h('small', {}, [money(b.purchase_price, b.purchase_currency), b.vendor,
                b.purchase_date && t('bought {date}', { date: b.purchase_date })].filter(Boolean).join(', ') || t('No purchase details'))),
            h('button', { class: 'btn btn-small', onclick: () => removeSheet(g.map((x) => x.id)) }, t('Take out'))); })),
          h('button', { class: 'btn btn-primary btn-wide', onclick: () => removeSheet([bottles[0].id]) }, spirit ? t('Finished a bottle') : t('Drink one'))]
        : h('p', { class: 'empty-inline' }, t('None left.'))),
    spirit ? null : h('section', { class: 'block' },
      h('div', { class: 'block-head' }, h('h2', {}, t('About this wine')),
        h('button', { class: 'link', onclick: () => wineSheet({ wine, v, onDone: reload }) }, t('Edit'))),
      facts.length ? h('dl', { class: 'facts' }, facts.map(([k, val]) => [h('dt', {}, t(k)), h('dd', {}, val)]))
        : h('p', { class: 'empty-inline' }, t('No details yet.'))),
    gone.length ? h('section', { class: 'block' }, h('h2', {}, t('Already enjoyed')),
      h('ul', { class: 'history' }, gone.map((b) => h('li', {},
        h('span', {}, `${t(STATUS_TEXT[b.status] || b.status)} ${(b.removed_at || '').slice(0, 10)}`),
        b.removal_note ? h('small', {}, b.removal_note) : null)))) : null,
    h('p', { class: 'fix-wrong', style: { textAlign: 'center', margin: '8px 0 28px' } },
      h('button', { class: 'link', type: 'button', onclick: () => moveSheet({ wine, v }) },
        spirit ? t('Picked the wrong whisky? Move my bottles') : t('Picked the wrong wine? Move my bottles'))),
  );
}

// Bottles bought together are shown as one line with a count.
function groupBottles(bottles) {
  const groups = new Map();
  for (const b of bottles) {
    const key = [b.size_ml, b.purchase_price, b.purchase_currency, b.vendor, b.purchase_date, b.notes].join('|');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(b);
  }
  return [...groups.values()];
}

// "In friends' cellars": who else has this vintage (flag 'friends'). Filled in when it arrives;
// stays hidden when no friend has it.
function friendsBlock(id) {
  const box = h('section', { class: 'block', hidden: true });
  api.shared({ vintage_id: id }).then(({ people, rows }) => {
    const name = Object.fromEntries(people.map((p) => [p.id, p]));
    const theirs = rows.filter((r) => !name[r.owner_id]?.me);
    if (!theirs.length) return;
    const per = new Map();
    for (const r of theirs) per.set(r.owner_id, (per.get(r.owner_id) || 0) + r.bottles);
    mount(box, h('h2', {}, t('In friends’ cellars')),
      h('ul', { class: 'fr-list' }, [...per].map(([oid, n]) => {
        const mine = theirs.filter((r) => r.owner_id === oid);
        const paid = mine.find((r) => r.avg_purchase_price != null);
        const rated = mine.find((r) => r.owner_rating != null);
        return h('li', { class: 'fr-item' }, h('div', { class: 'fr-main' },
          h('span', { class: 'fr-name' }, name[oid]?.name || '?'),
          h('small', {}, [tn(n, '{n} bottle', '{n} bottles'),
            paid ? t('paid {price}', { price: money(paid.avg_purchase_price, paid.currencies) }) : null,
            rated ? t('rated {n}', { n: String(Number(rated.owner_rating)).replace('.', ',') }) : null].filter(Boolean).join(' · '))));
      })));
    box.hidden = false;
  }).catch(() => {});
  return box;
}
