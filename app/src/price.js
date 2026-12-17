import { h } from './dom.js';
import { money } from './wine.js';
import { t } from './i18n.js';

// Purchase price input that can take either the price per bottle or the total for
// all bottles (a discounted case of 6). Always optional. getQty() returns the
// current number of bottles; call update() when it changes.
export function purchasePrice(getQty, currencySelect, { value = '', total = false } = {}) {
  let mode = total ? 'total' : 'each';
  const input = h('input', { type: 'number', inputmode: 'decimal', min: 0, step: '0.01', placeholder: t('Optional'), value,
    'aria-label': t('Price'), oninput: () => update() });
  const hint = h('small', { class: 'hint', 'aria-live': 'polite' });
  const choice = (k, label) => h('button', { type: 'button', class: `seg-btn${k === mode ? ' on' : ''}`, 'aria-pressed': String(k === mode),
    onclick: (e) => { mode = k; for (const b of seg.children) { b.classList.toggle('on', b === e.currentTarget); b.setAttribute('aria-pressed', String(b === e.currentTarget)); } update(); } }, label);
  const seg = h('div', { class: 'seg', role: 'group', 'aria-label': t('Price is') }, choice('each', t('Per bottle')), choice('total', t('For all')));

  function update() {
    const q = getQty();
    seg.hidden = q <= 1;
    const v = parseFloat(input.value);
    hint.textContent = mode === 'total' && q > 1 && v > 0 ? t('{price} per bottle', { price: money(v / q, currencySelect.value) }) : '';
  }
  currencySelect.addEventListener('change', update);
  update();

  return {
    el: h('div', { class: 'field' }, h('div', { class: 'price-head' }, h('span', {}, t('Price paid')), seg), input),
    hint,
    update,
    perBottle() {
      const v = parseFloat(input.value);
      if (!(v > 0)) return null;
      return mode === 'total' && getQty() > 1 ? Math.round((v / getQty()) * 100) / 100 : v;
    },
  };
}
