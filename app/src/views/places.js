import { h, mount, toast } from '../dom.js';
import { api, session } from '../api.js';
import { sheet } from '../sheet.js';

export async function placesView(root) {
  const places = await api.locations();
  const reload = () => placesView(root);

  const edit = (p) => {
    const name = h('input', { required: true, value: p?.name || '', placeholder: 'e.g. Wine fridge' });
    const desc = h('input', { value: p?.description || '', placeholder: 'Optional, e.g. kitchen, 24 bottles' });
    sheet(p ? 'Edit place' : 'New place', [
      h('label', { class: 'field' }, h('span', {}, 'Name'), name),
      h('label', { class: 'field' }, h('span', {}, 'Description'), desc),
    ], { confirm: p ? 'Save place' : 'Add place', onConfirm: async () => {
      const body = { name: name.value, description: desc.value };
      if (p) await api.updateLocation(p.id, body); else await api.createLocation(body);
      toast(p ? 'Place saved.' : 'Place added.');
      reload();
    } });
  };

  const remove = (p) => sheet(`Delete ${p.name}?`, [
    h('p', {}, Number(p.bottle_count)
      ? `${p.bottle_count} bottle${p.bottle_count == 1 ? '' : 's'} there will stay in your cellar without a place.`
      : 'No bottles are stored there.'),
  ], { confirm: 'Delete place', danger: true, onConfirm: async () => {
    await api.deleteLocation(p.id); toast('Place deleted.'); reload();
  } });

  const logout = async () => { try { await api.logout(); } catch {} session.clear(); location.hash = '#/'; location.reload(); };

  mount(root,
    h('header', { class: 'top' },
      h('div', {}, h('h1', { class: 'title' }, 'Places'), h('p', { class: 'subtitle' }, 'Where your bottles are kept.')),
      h('button', { class: 'btn btn-primary btn-round', onclick: () => edit(null), 'aria-label': 'New place' }, '+')),
    places.length
      ? h('ul', { class: 'places' }, places.map((p) => h('li', { class: 'place' },
          h('div', { class: 'place-main' }, h('span', { class: 'place-name' }, p.name),
            h('small', {}, [p.description, `${p.bottle_count} bottle${p.bottle_count == 1 ? '' : 's'}`].filter(Boolean).join(', '))),
          h('button', { class: 'link', onclick: () => edit(p) }, 'Edit'),
          h('button', { class: 'link link-danger', onclick: () => remove(p) }, 'Delete'))))
      : h('div', { class: 'empty' }, h('p', {}, 'No places yet. Add your wine fridge, racks or off-site storage.'),
          h('button', { class: 'btn btn-primary', onclick: () => edit(null) }, 'Add a place')),
    h('section', { class: 'block account' },
      h('p', { class: 'hint' }, `Logged in as ${session.get()?.email || ''}`),
      h('button', { class: 'btn btn-ghost', onclick: logout }, 'Log out')));
}
