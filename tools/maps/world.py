#!/usr/bin/env python3
"""More wine countries for the region maps: Portugal, Germany, Austria, Hungary, Greece, Switzerland, USA, Canada,
Argentina, Chile, Australia, New Zealand, South Africa. Definitions in regions_world.py.

    python3 tools/maps/build.py && python3 tools/maps/world.py && python3 tools/maps/whisky.py

Run after build.py (it reuses its helpers) and appends these countries to app/public/maps/manifest.json.
Downloads its own data into tools/maps/.data (pinned to fixed commits / package versions).

A country is drawn from one set of "units" (states, districts, municipalities …). Each region picks units with
rules, in order (a unit goes to the first region that claims it):
  units:     unit names (accents, case, hyphens and ", Landkreis"-style suffixes ignored)
  parents:   every unit inside these first-level areas (Natural Earth admin-1 names: states, Länder …)
  districts: every unit inside these areas of another dataset ({'src': …, 'names': […]})
  within:    every unit whose centre is inside a rough lon/lat polygon
  exclude:   names to leave out again
A region can have a sub-map: 'sub_units' (a finer dataset; the units inside the region are used) and 'sub'
(sub-regions with the same rules). Unclaimed units stay grey.
"""
import io, json, os, re, sys, tarfile, urllib.request

from shapely.geometry import shape, box, Polygon, MultiPolygon
from shapely.ops import unary_union
from shapely import affinity

sys.path.insert(0, os.path.dirname(__file__))
from build import (DATA, OUT, Proj, simplify_features, write_svg, label_point, area_px,  # noqa: E402
                   norm, name_keys, strip_article, topo_layers)
from regions_world import COUNTRIES  # noqa: E402

# Pinned sources.
GB_SHA = '8ce2700661a28ee944350e2b329bbabb58d2ff83'
GB_URL = 'https://media.githubusercontent.com/media/wmgeolab/geoBoundaries/' + GB_SHA + \
         '/releaseData/gbOpen/{cc}/{lv}/geoBoundaries-{cc}-{lv}_simplified.geojson'
US_ATLAS = 'https://registry.npmjs.org/us-atlas/-/us-atlas-3.0.1.tgz'
NE_FILE = 'ne_10m_admin_1.geojson'  # downloaded by whisky.py's fetch() (same pinned file)


def get(url):
    with urllib.request.urlopen(url, timeout=300) as r:
        return r.read()


def cached(name, url_or_fn):
    path = os.path.join(DATA, name)
    if not os.path.exists(path):
        print('↓', name)
        os.makedirs(DATA, exist_ok=True)
        data = url_or_fn() if callable(url_or_fn) else get(url_or_fn)
        open(path, 'wb').write(data)
    return path


def us_atlas():
    with tarfile.open(fileobj=io.BytesIO(get(US_ATLAS))) as t:
        return t.extractfile('package/counties-10m.json').read()


# ---------------------------------------------------------------- units

_ne = None
_cache = {}


def ne_features():
    global _ne
    if _ne is None:
        from whisky import fetch as fetch_ne
        fetch_ne()
        _ne = json.load(open(os.path.join(DATA, NE_FILE)))['features']
    return _ne


def keys_for(name):
    """name_keys() plus the name without a ', Landkreis' / ', Stadtkreis' / '(Land)'-style tail."""
    ks = set(name_keys(name))
    short = re.sub(r',.*$|\s*\([^)]*\)$', '', name).strip()
    if short != name:
        ks |= name_keys(short)
    return ks


def load(src, opts=None):
    """src: 'ne:PRT' | 'gb:PRT:ADM2' | 'us:states' | 'us:counties' → [{'name', 'geom', 'pt', 'keys'}]"""
    opts = opts or {}
    key = (src, json.dumps(opts, sort_keys=True))
    if key in _cache:
        return _cache[key]
    kind, *rest = src.split(':')
    out = []
    if kind == 'ne':
        for f in ne_features():
            p = f['properties']
            if p.get('adm0_a3') == rest[0]:
                out.append({'name': p['name'], 'geom': shape(f['geometry']), 'alt': [p.get('name_en') or '']})
    elif kind == 'gb':
        cc, lv = rest
        path = cached(f'gb-{cc}-{lv}.geojson', GB_URL.format(cc=cc, lv=lv))
        for f in json.load(open(path))['features']:
            if f['geometry']:
                out.append({'name': f['properties']['shapeName'], 'geom': shape(f['geometry']), 'alt': []})
    elif kind == 'us':
        path = cached('us-counties-10m.json', us_atlas)
        layers = _cache.setdefault(('us-layers',), topo_layers(path))
        for f in layers[rest[0]]:
            if f['geometry']:
                out.append({'name': f['properties']['name'], 'geom': shape(f['geometry']), 'alt': [],
                            'fips': str(f.get('id') or f['properties'].get('id') or '')})
    for u in out:
        if not u['geom'].is_valid:
            u['geom'] = u['geom'].buffer(0)
        # Overseas bits moved next to the mainland (Madeira, Azores) and far-off parts left out.
        for (x0, y0, x1, y1), dx, dy in opts.get('shift', []):
            pt = u['geom'].representative_point()
            if x0 <= pt.x <= x1 and y0 <= pt.y <= y1:
                u['geom'] = affinity.translate(u['geom'], dx, dy)
        if opts.get('clip'):
            u['geom'] = u['geom'].intersection(box(*opts['clip']))
        u['pt'] = u['geom'].representative_point() if not u['geom'].is_empty else None
        u['keys'] = set().union(*(keys_for(n) for n in [u['name'], *u['alt']] if n))
    if opts.get('bbox'):
        x0, y0, x1, y1 = opts['bbox']
        out = [u for u in out if u['pt'] is not None and x0 <= u['pt'].x <= x1 and y0 <= u['pt'].y <= y1]
    out = [u for u in out if u['pt'] is not None and not u['geom'].is_empty]
    _cache[key] = out
    return out


def assign_parents(units, parent_src, opts=None):
    parents = load(parent_src, opts)
    for u in units:
        u['parent'] = next((p for p in parents if p['geom'].contains(u['pt'])), None)


# ---------------------------------------------------------------- rules

def pick(rules_list, pool, report, where):
    """[(rule, [units])] in order; each unit goes to the first rule that claims it."""
    taken = set()
    out = []
    for r in rules_list:
        chosen = []
        for want in dict.fromkeys(r.get('units', [])):
            k = strip_article(norm(want))
            hits = [i for i, u in enumerate(pool) if k in u['keys']]
            if not hits:
                report.append(f"  {where}/{r['id']}: no unit '{want}'")
            chosen += hits
        if r.get('parents'):
            ps = {strip_article(norm(p)) for p in r['parents']}
            found = set()
            for i, u in enumerate(pool):
                par = u.get('parent')
                if par is not None and par['keys'] & ps:
                    chosen.append(i)
                    found |= par['keys'] & ps
            for p in ps - found:
                report.append(f"  {where}/{r['id']}: no units in parent '{p}'")
        if r.get('districts'):
            d = r['districts']
            areas = load(d['src'])
            for want in d['names']:
                k = strip_article(norm(want))
                shapes = [a['geom'] for a in areas if k in a['keys']]
                if not shapes:
                    report.append(f"  {where}/{r['id']}: no district '{want}'")
                    continue
                g = unary_union(shapes)
                chosen += [i for i, u in enumerate(pool) if g.contains(u['pt'])]
        if r.get('within'):
            poly = Polygon(r['within'])
            chosen += [i for i, u in enumerate(pool) if poly.contains(u['pt'])]
        if r.get('all'):
            chosen += list(range(len(pool)))
        ex = {strip_article(norm(x)) for x in r.get('exclude', [])}
        chosen = [i for i in dict.fromkeys(chosen) if i not in taken and not (pool[i]['keys'] & ex)]
        taken.update(chosen)
        if not chosen:
            report.append(f"  {where}/{r['id']}: EMPTY")
        out.append((r, [pool[i] for i in chosen]))
    rest = [u for i, u in enumerate(pool) if i not in taken]
    return out, rest


def merged(units, close=0.0):
    g = unary_union([u['geom'] for u in units])
    if close:
        # Close hairline gaps between neighbouring municipalities; keep real holes (another region inside).
        g = g.buffer(close, join_style=2).buffer(-close, join_style=2)
        polys = g.geoms if isinstance(g, MultiPolygon) else [g]
        g = unary_union([Polygon(p.exterior, [i for i in p.interiors if Polygon(i).area > 40 * close * close])
                         for p in polys if p.area > 1e-6])
    return g


# ---------------------------------------------------------------- maps

def build_country(c, report):
    units = load(c['units'], c.get('opts'))
    if c.get('parents'):
        assign_parents(units, c['parents'], c.get('opts'))
    picks, rest = pick(c['regions'], units, report, c['id'])
    close = c.get('close', 0.0)
    shapes = {r['id']: merged(us, close) for r, us in picks if us}
    # Grey background: what's left, merged per first-level area when we know them (state lines, not 2000 villages).
    bg_groups = {}
    for u in rest:
        par = u.get('parent')
        bg_groups.setdefault(par['name'] if par else u['name'], []).append(u)
    bg = {f'bg:{k}': merged(us, close) for k, us in bg_groups.items()}
    pct = c.get('simplify', 15)
    simp = dict(simplify_features([(f'r:{k}', g) for k, g in shapes.items()] + list(bg.items()), pct))
    allg = unary_union(list(simp.values()))
    proj = Proj(allg.bounds, pad=0.03)
    size = write_svg(os.path.join(OUT, f"{c['id']}.svg"), proj,
                     [('unit', g) for k, g in simp.items() if k.startswith('bg:')],
                     [(k[2:], g) for k, g in simp.items() if k.startswith('r:')], c['name'])
    report.append(f"{c['id']}.svg  {size // 1024} kB, {len(shapes)} regions")
    man = {'id': c['id'], 'name': c['name'], 'aliases': c['aliases'], 'source': c['source'],
           'svg': f"{c['id']}.svg", 'regions': []}
    for r, us in picks:
        if f"r:{r['id']}" not in simp:
            continue
        e = {'id': r['id'], 'name': r['name'], 'aliases': r.get('aliases', [r['name']]),
             'label': label_point(simp[f"r:{r['id']}"], proj), 'small': area_px(simp[f"r:{r['id']}"], proj) < 900}
        if r.get('sub'):
            e.update(build_sub(c, r, shapes[r['id']], allg_raw=unary_union([u['geom'] for u in units]), report=report))
        man['regions'].append(e)
    return man


def build_sub(c, r, region_shape, allg_raw, report):
    subs_units = load(r['sub_units'], r.get('sub_opts'))
    inside = region_shape.buffer(0.01)
    # Clip to the region: some datasets merge same-named units from different provinces into one shape.
    pool = [dict(u, geom=u['geom'].intersection(inside)) for u in subs_units if inside.contains(u['pt'])]
    picks, rest = pick(r['sub'], pool, report, f"{c['id']}/{r['id']}")
    close = r.get('sub_close', 0.002)
    shapes = [(s, merged(us, close)) for s, us in picks if us]
    minx, miny, maxx, maxy = unary_union([g for _, g in shapes]).bounds
    import math
    k = math.cos(math.radians((miny + maxy) / 2))
    w, hgt = (maxx - minx) * k, maxy - miny
    m = max(w, hgt) * 0.12
    W, H = w + 2 * m, hgt + 2 * m
    if H < W * 0.75: H = W * 0.75
    if W < H * 0.75: W = H * 0.75
    cx, cy = (minx + maxx) / 2, (miny + maxy) / 2
    frame = box(cx - W / 2 / k, cy - H / 2, cx + W / 2 / k, cy + H / 2)
    rest_in = unary_union([u['geom'] for u in rest]) if rest else None
    bg = []
    if rest_in is not None and not rest_in.is_empty:
        bg.append(('in', rest_in.intersection(frame)))
    outside = allg_raw.difference(region_shape.buffer(0.005)).intersection(frame)
    if not outside.is_empty:
        bg.append(('out', outside))
    simp_bg = dict(simplify_features(bg, 25))
    simp = dict(simplify_features([(s['id'], g) for s, g in shapes], 25))
    proj = Proj(frame.bounds, pad=0.0)
    path = f"{c['id']}/{r['id']}.svg"
    size = write_svg(os.path.join(OUT, path), proj,
                     [('unit in' if k == 'in' else 'unit', g) for k, g in simp_bg.items()],
                     [(s['id'], simp[s['id']]) for s, _ in shapes if s['id'] in simp], r['name'])
    report.append(f"{path}  {size // 1024} kB, {len(simp)} sub-regions")
    return {'svg': path, 'sub': [
        {'id': s['id'], 'name': s['name'], 'aliases': s.get('aliases', [s['name']]),
         'label': label_point(simp[s['id']], proj), 'small': area_px(simp[s['id']], proj) < 900}
        for s, _ in shapes if s['id'] in simp]}


def main():
    report = []
    only = sys.argv[1:]
    path = os.path.join(OUT, 'manifest.json')
    manifest = json.load(open(path))
    ids = {c['id'] for c in COUNTRIES}
    built = [build_country(c, report) for c in COUNTRIES if not only or c['id'] in only]
    manifest['countries'] = [x for x in manifest['countries'] if x['id'] not in {b['id'] for b in built}]
    # Wine countries before the whisky ones, in the order of regions_world.py.
    wine = [x for x in manifest['countries'] if x.get('kind', 'wine') == 'wine' and x['id'] not in ids]
    other = [x for x in manifest['countries'] if x.get('kind', 'wine') != 'wine']
    kept = [x for x in manifest['countries'] if x['id'] in ids]
    order = {c['id']: i for i, c in enumerate(COUNTRIES)}
    manifest['countries'] = wine + sorted(kept + built, key=lambda x: order[x['id']]) + other
    json.dump(manifest, open(path, 'w'), ensure_ascii=False, separators=(',', ':'))
    print('\n'.join(report))


if __name__ == '__main__':
    main()
