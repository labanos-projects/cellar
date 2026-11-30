import { h, mount, toast } from '../dom.js';
import { api, APP_VERSION } from '../api.js';
import { backToMore } from './more.js';
import { refreshFeatures } from '../features.js';
import '../features.css';

// More → Features (admins only): roll each flag out to nobody, admins or everyone,
// optionally only from an app version, and switch it on/off for single people.
const ROLLOUTS = [['off', 'Off'], ['admins', 'Admins'], ['everyone', 'Everyone']];
const OVERRIDES = [[null, 'Default'], [true, 'On'], [false, 'Off']];

const seg = (options, current, onPick, label) => h('div', { class: 'seg', role: 'group', 'aria-label': label },
  options.map(([value, text]) => h('button', {
    type: 'button', class: `seg-btn${value === current ? ' on' : ''}`, 'aria-pressed': value === current ? 'true' : 'false',
    onclick: () => { if (value !== current) onPick(value); },
  }, text)));

export async function featuresView(root) {
  mount(root, backToMore('Features', 'Switch new things on before everyone sees them'), h('p', { class: 'empty-inline' }, 'Loading…'));
  let data;
  try { data = await api.features(); } catch (e) {
    if (e.status === 403) { mount(root, backToMore('Features'), h('p', { class: 'empty-inline' }, 'Only admins can change features.')); return; }
    throw e;
  }

  // Every change answers with the whole listing, so just redraw from it.
  const apply = async (p) => {
    try { data = await p; draw(); refreshFeatures(null, { force: true }); }
    catch (e) { toast(e.message, 'err'); draw(); }
  };

  const draw = () => {
    mount(root, backToMore('Features', 'Switch new things on before everyone sees them'),
      data.features.length ? null : h('p', { class: 'empty-inline' }, 'No feature flags right now.'),
      data.features.map((f) => {
        const effective = (m) => {
          const o = f.users[m.id];
          if (o !== undefined) return o;
          return f.rollout === 'everyone' || (f.rollout === 'admins' && m.is_admin);
        };
        const minInput = h('input', { type: 'text', inputmode: 'decimal', placeholder: 'any', value: f.min_app_version || '',
          'aria-label': 'Minimum app version', class: 'feat-min',
          onchange: (e) => apply(api.setRollout(f.key, { min_app_version: e.target.value.trim() || null })) });
        const onCount = data.members.filter((m) => m.status === 'active' && effective(m)).length;
        return h('section', { class: 'block feat' },
          h('div', { class: 'block-head' }, h('h2', {}, f.key), h('span', { class: 'hint' }, `${onCount} of ${data.members.filter((m) => m.status === 'active').length} on`)),
          h('p', { class: 'hint' }, f.description),
          h('div', { class: 'feat-row' }, h('span', { class: 'feat-label' }, 'Rollout'),
            seg(ROLLOUTS, f.rollout, (v) => apply(api.setRollout(f.key, { rollout: v })), `Rollout for ${f.key}`)),
          h('label', { class: 'feat-row' }, h('span', { class: 'feat-label' }, 'From app version'), minInput),
          h('ul', { class: 'feat-users' }, data.members.map((m) => h('li', { class: `feat-user${m.status !== 'active' ? ' disabled' : ''}` },
            h('span', { class: 'feat-who' },
              h('span', {}, m.name || m.email, m.is_admin ? h('small', { class: 'feat-tag' }, 'admin') : null),
              h('small', { class: effective(m) ? 'feat-on' : 'feat-off' }, effective(m) ? 'On' : 'Off')),
            seg(OVERRIDES, f.users[m.id] ?? null, (v) => apply(api.setFeatureUser(f.key, m.id, v)), `${f.key} for ${m.name || m.email}`)))));
      }),
      h('p', { class: 'hint feat-foot' }, `This app: version ${APP_VERSION}. People get changes the next time they open the app.`));
  };
  draw();
}
