#!/usr/bin/env python3
"""Builds the wine region maps: app/public/maps/<cc>.svg, <cc>/<region>.svg and manifest.json.

    python3 tools/maps/fetch.py          # downloads the open data into tools/maps/.data (not committed)
    python3 tools/maps/build.py          # writes app/public/maps/

Needs shapely (pip install shapely) and mapshaper (npm i -g mapshaper) for topology-safe simplification.
Definitions live in regions.py. Everything is drawn from the same projection per map, and the manifest
carries each shape's label point in that map's coordinates, so the app can put names and bottle counts on it.
"""
import html, json, math, os, re, subprocess, sys, tempfile, unicodedata
from collections import defaultdict

from shapely.geometry import shape, mapping, Point, Polygon, MultiPolygon, box
from shapely.ops import unary_union, polylabel
from shapely import affinity

sys.path.insert(0, os.path.dirname(__file__))
from regions import COUNTRIES  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, '.data')
OUT = os.path.abspath(os.path.join(HERE, '..', '..', 'app', 'public', 'maps'))
WIDTH = 1000  # every SVG is 1000 units wide; height follows the shape of the area

SOURCES = {
    'fr': 'Communes and départements: IGN Admin Express via france-geojson (Licence Ouverte / Etalab)',
    'it': 'Comuni and provinces: ISTAT via openpolis/geojson-italy (CC BY 4.0)',
    'es': 'Municipios and provinces: IGN España via es-atlas (CC BY 4.0)',
}


# ---------------------------------------------------------------- names

def norm(s):
    s = unicodedata.normalize('NFKD', str(s)).encode('ascii', 'ignore').decode().lower()
    s = s.replace('œ', 'oe')
    s = re.sub(r"[’'`\-_/.,()]", ' ', s)
    return re.sub(r'\s+', ' ', s).strip()


def name_keys(name):
    """All the ways a place may be written: 'Labastida/Bastida', 'Seca, La' → 'la seca', 'Oyón-Oion'."""
    keys = set()
    for part in re.split(r'/', name):
        part = part.strip()
        m = re.match(r'^(.*), (la|el|los|las|les|l\'|els|a|o|os|as)$', part, re.I)
        if m:
            part = f"{m.group(2)} {m.group(1)}"
        keys.add(norm(part))
    keys.add(norm(name))
    return keys | {strip_article(k) for k in keys}


def strip_article(k):
    # Some datasets drop the article ('Riceys' for Les Riceys, 'Mesnil-sur-Oger'), so match without it.
    return re.sub(r'^(le|la|les|l|el|los|las|els|lo|il|i|gli)\s+', '', k)


# ---------------------------------------------------------------- data

def topo_layers(path):
    """TopoJSON → {layer: [geojson features]} via mapshaper."""
    with tempfile.TemporaryDirectory() as d:
        subprocess.run(['mapshaper', '-i', path, '-o', d + '/', 'format=geojson'], check=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        out = {}
        for f in os.listdir(d):
            out[f.rsplit('.', 1)[0]] = json.load(open(os.path.join(d, f))).get('features', [])
        return out


def load(cc):
    """→ (units {code: {'name', 'admin', 'geom'}}, communes [{'name','unit','geom','pt'}])"""
    units, communes = {}, []
    if cc == 'fr':
        for f in json.load(open(os.path.join(DATA, 'fr_dep.geojson')))['features']:
            units[f['properties']['code']] = {'name': f['properties']['nom'], 'admin': None, 'geom': shape(f['geometry'])}
        for f in json.load(open(os.path.join(DATA, 'fr_com.geojson')))['features']:
            code = f['properties']['code']
            if code[:2] not in units:  # overseas
                continue
            communes.append({'name': f['properties']['nom'], 'unit': code[:2], 'geom': shape(f['geometry'])})
    elif cc == 'it':
        L = topo_layers(os.path.join(DATA, 'it_all.topo.json'))
        for f in L['provinces']:
            p = f['properties']
            units[p['prov_acr']] = {'name': p['prov_name'], 'admin': p['reg_name'], 'geom': shape(f['geometry'])}
        for f in L['municipalities']:
            p = f['properties']
            if not f['geometry']:
                continue
            communes.append({'name': p['name'], 'unit': p['prov_acr'], 'geom': shape(f['geometry'])})
    elif cc == 'es':
        L = topo_layers(os.path.join(DATA, 'es_municipalities.json'))
        ccaa = {f['properties']['name']: shape(f['geometry']) for f in L['autonomous_regions']}
        for f in L['provinces']:
            code = f['properties'].get('id') or f.get('id')
            g = shape(f['geometry'])
            if code in ('51', '52', '54'):  # Ceuta, Melilla, Gibraltar
                continue
            pt = g.representative_point()
            admin = next((n for n, cg in ccaa.items() if cg.contains(pt)), None)
            units[code] = {'name': f['properties']['name'], 'admin': admin, 'geom': g}
        for f in L['municipalities']:
            code = f['properties'].get('id') or f.get('id')
            if not f['geometry'] or not code:
                continue
            if code[:2] not in units:
                continue
            communes.append({'name': f['properties']['name'], 'unit': code[:2], 'geom': shape(f['geometry'])})
        # Canary Islands: moved next to the mainland (as on most maps of Spain).
        for u in units.values():
            if u['admin'] == 'Canarias':
                u['geom'] = affinity.translate(u['geom'], 7.5, 7.0)
        for c in communes:
            if units[c['unit']]['admin'] == 'Canarias':
                c['geom'] = affinity.translate(c['geom'], 7.5, 7.0)
    for c in communes:
        if not c['geom'].is_valid:
            c['geom'] = c['geom'].buffer(0)
        c['pt'] = c['geom'].representative_point()
        c['keys'] = name_keys(c['name'])
    for u in units.values():
        if not u['geom'].is_valid:
            u['geom'] = u['geom'].buffer(0)
    return units, communes


# ---------------------------------------------------------------- membership

def region_units(country, region, units):
    if 'units' in region:
        return list(region['units'])
    return [code for code, u in units.items() if u['admin'] == region['admin']]


def pick_subregions(region, communes, report):
    """→ [(sub, [commune])] in definition order; a commune goes to the first sub-region that claims it."""
    taken = set()
    out = []
    for sub in region.get('sub', []):
        su = set(sub.get('units', []))
        pool = [i for i, c in enumerate(communes) if c['unit'] in su]
        chosen = []
        if 'communes' in sub:
            for want in dict.fromkeys(sub['communes']):
                k = strip_article(norm(want))
                hits = [i for i in pool if k in communes[i]['keys']]
                if not hits:
                    report.append(f"  {region['id']}/{sub['id']}: no commune '{want}' in {sorted(su)}")
                chosen += hits
        if 'within' in sub:
            poly = Polygon(sub['within'])
            chosen += [i for i in pool if poly.contains(communes[i]['pt'])]
        if 'communes' not in sub and 'within' not in sub:
            chosen += pool  # whole departments / provinces
        ex = {norm(x) for x in sub.get('exclude', [])}
        chosen = [i for i in dict.fromkeys(chosen) if i not in taken and not (communes[i]['keys'] & ex)]
        taken.update(chosen)
        if not chosen:
            report.append(f"  {region['id']}/{sub['id']}: EMPTY")
        out.append((sub, [communes[i] for i in chosen]))
    return out


# ---------------------------------------------------------------- geometry → svg

def simplify_features(features, pct):
    """Topology-preserving simplification of a list of (key, geom) with mapshaper; shared borders stay shared."""
    if not features:
        return []
    fc = {'type': 'FeatureCollection', 'features': [
        {'type': 'Feature', 'properties': {'k': k}, 'geometry': mapping(g)} for k, g in features]}
    with tempfile.TemporaryDirectory() as d:
        src, dst = os.path.join(d, 'in.json'), os.path.join(d, 'out.json')
        json.dump(fc, open(src, 'w'))
        subprocess.run(['mapshaper', '-i', src, '-simplify', f'{pct}%', 'weighted', 'keep-shapes',
                        '-o', dst, 'format=geojson'], check=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        res = json.load(open(dst))['features']
    by = {}
    for f in res:
        if f['geometry']:
            by[f['properties']['k']] = shape(f['geometry'])
    return [(k, by[k]) for k, _ in features if k in by]


class Proj:
    """Equirectangular around the map's middle latitude, scaled to WIDTH."""
    def __init__(self, bounds, pad=0.04):
        minx, miny, maxx, maxy = bounds
        self.k = math.cos(math.radians((miny + maxy) / 2))
        w, hgt = (maxx - minx) * self.k, (maxy - miny)
        p = max(w, hgt) * pad
        self.x0, self.y1 = minx * self.k - p, maxy + p
        self.s = WIDTH / (w + 2 * p)
        self.height = round((hgt + 2 * p) * self.s)

    def xy(self, lon, lat):
        return ((lon * self.k - self.x0) * self.s, (self.y1 - lat) * self.s)


def path_d(geom, proj):
    polys = geom.geoms if isinstance(geom, MultiPolygon) else [geom] if isinstance(geom, Polygon) else \
        [g for g in getattr(geom, 'geoms', []) if isinstance(g, (Polygon, MultiPolygon))]
    parts = []
    for poly in polys:
        if isinstance(poly, MultiPolygon):
            parts.append(path_d(poly, proj))
            continue
        for ring in [poly.exterior, *poly.interiors]:
            pts = [proj.xy(x, y) for x, y in ring.coords]
            out, last = [], None
            for x, y in pts:
                q = (round(x, 1), round(y, 1))
                if q != last:
                    out.append(q)
                    last = q
            if len(out) < 4:
                continue
            parts.append('M' + 'L'.join(f'{x:g} {y:g}' for x, y in out[:-1]) + 'Z')
    return ''.join(parts)


def label_point(geom, proj):
    """Visual centre of the largest piece, in map coordinates."""
    g = max(geom.geoms, key=lambda p: p.area) if isinstance(geom, MultiPolygon) else geom
    try:
        pt = polylabel(g, tolerance=0.002)
    except Exception:
        pt = g.representative_point()
    x, y = proj.xy(pt.x, pt.y)
    return [round(x), round(y)]


def area_px(geom, proj):
    return geom.area * proj.k * proj.s * proj.s


def write_svg(path, proj, background, areas, title):
    """background: [(cls, geom)] drawn grey; areas: [(id, geom)] clickable."""
    out = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {WIDTH} {proj.height}" class="wine-map" role="img">',
           f'<title>{html.escape(title)}</title>', '<g class="bg">']
    for cls, g in background:
        d = path_d(g, proj)
        if d:
            out.append(f'<path class="{cls}" d="{d}" fill="#e6e2d8" stroke="#fff" stroke-width="1"/>')
    out.append('</g><g class="areas">')
    for rid, g in areas:
        d = path_d(g, proj)
        out.append(f'<path class="area" data-id="{rid}" d="{d}" fill="#c9b7a1" stroke="#fff" stroke-width="1.2"/>')
    out.append('</g></svg>')
    os.makedirs(os.path.dirname(path), exist_ok=True)
    open(path, 'w').write('\n'.join(out) + '\n')
    return os.path.getsize(path)


# ---------------------------------------------------------------- build

def build_country(country, report):
    cc = country['id']
    units, communes = load(cc)
    man = {'id': cc, 'name': country['name'], 'aliases': country['aliases'], 'source': SOURCES[cc],
           'svg': f'{cc}.svg', 'regions': []}

    # Country map: units merged into regions; units in no region stay grey.
    owner = {}
    regs = []
    for r in country['regions']:
        codes = region_units(country, r, units)
        if not codes:
            report.append(f"  {r['id']}: no units")
        for c in codes:
            owner.setdefault(c, r['id'])
        regs.append((r, codes))
    feats = [(f'r:{r["id"]}', unary_union([units[c]['geom'] for c in codes if owner.get(c) == r['id']]))
             for r, codes in regs]
    feats += [(f'u:{c}', u['geom']) for c, u in units.items() if c not in owner]
    simp = dict(simplify_features(feats, 12 if cc != 'fr' else 25))
    allg = unary_union([g for g in simp.values()])
    proj = Proj(allg.bounds, pad=0.03)
    bg = [('unit', g) for k, g in simp.items() if k.startswith('u:')]
    areas = [(k[2:], g) for k, g in simp.items() if k.startswith('r:') and not g.is_empty]
    size = write_svg(os.path.join(OUT, f'{cc}.svg'), proj, bg, areas, country['name'])
    report.append(f"{cc}.svg  {size // 1024} kB, {len(areas)} regions")
    region_geom = {k[2:]: g for k, g in simp.items() if k.startswith('r:')}

    for r, codes in regs:
        entry = {'id': r['id'], 'name': r['name'], 'aliases': r['aliases'],
                 'label': label_point(region_geom[r['id']], proj),
                 'small': area_px(region_geom[r['id']], proj) < 900}
        if r.get('sub'):
            entry.update(build_region(cc, r, codes, units, communes, report))
        man['regions'].append(entry)
    return man


def tidy(g):
    """Closes hairline gaps between communes and fills holes, so a sub-region reads as one area."""
    d = 0.004
    g = g.buffer(d, join_style=2).buffer(-d, join_style=2)
    polys = g.geoms if isinstance(g, MultiPolygon) else [g]
    return unary_union([Polygon(p.exterior) for p in polys if p.area > 1e-6])


def build_region(cc, r, codes, units, communes, report):
    picks = pick_subregions(r, communes, report)
    subs = [(s, tidy(unary_union([c['geom'] for c in cs]))) for s, cs in picks if cs]
    # Zoom onto the sub-regions (not the whole departments), with some room around them.
    minx, miny, maxx, maxy = unary_union([g for _, g in subs]).bounds
    k = math.cos(math.radians((miny + maxy) / 2))
    w, hgt = (maxx - minx) * k, maxy - miny
    m = max(w, hgt) * 0.12
    # Keep the frame between landscape 4:3 and portrait 3:4 so it fits a phone screen well.
    W, H = w + 2 * m, hgt + 2 * m
    if H < W * 0.75: H = W * 0.75
    if W < H * 0.75: W = H * 0.75
    cx, cy = (minx + maxx) / 2, (miny + maxy) / 2
    frame = box(cx - W / 2 / k, cy - H / 2, cx + W / 2 / k, cy + H / 2)
    # Background: every unit that touches the frame (neighbours give context), clipped to the frame.
    bg_units = [(f'u:{c}', u['geom'].intersection(frame)) for c, u in units.items() if u['geom'].intersects(frame)]
    simp = dict(simplify_features(bg_units, 30))
    simp.update(simplify_features([(f's:{s["id"]}', g) for s, g in subs], 30))
    proj = Proj(frame.bounds, pad=0.0)
    in_region = set(codes)
    bg = [('unit in' if k[2:] in in_region else 'unit', g) for k, g in simp.items() if k.startswith('u:')]
    areas = [(k[2:], g) for k, g in simp.items() if k.startswith('s:')]
    size = write_svg(os.path.join(OUT, cc, f"{r['id']}.svg"), proj, bg, areas, r['name'])
    report.append(f"{cc}/{r['id']}.svg  {size // 1024} kB, {len(areas)} sub-regions")
    sub_entries = []
    for s, _ in subs:
        g = simp.get(f"s:{s['id']}")
        if g is None:
            continue
        sub_entries.append({'id': s['id'], 'name': s['name'], 'aliases': s['aliases'],
                            'label': label_point(g, proj), 'small': area_px(g, proj) < 900})
    return {'svg': f"{cc}/{r['id']}.svg", 'sub': sub_entries}


def main():
    report = []
    manifest = {'version': 1, 'width': WIDTH, 'countries': []}
    only = sys.argv[1:]
    for country in COUNTRIES:
        if only and country['id'] not in only:
            continue
        manifest['countries'].append(build_country(country, report))
    if not only:
        json.dump(manifest, open(os.path.join(OUT, 'manifest.json'), 'w'), ensure_ascii=False, separators=(',', ':'))
    print('\n'.join(report))


if __name__ == '__main__':
    main()
