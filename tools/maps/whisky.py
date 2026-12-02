#!/usr/bin/env python3
"""Whisky maps: Scotland's whisky regions (+ a map of the Islands), added to the manifest build.py wrote.

    python3 tools/maps/build.py && python3 tools/maps/whisky.py

Run after build.py: it reuses its helpers and appends a country with "kind": "whisky" to
app/public/maps/manifest.json (countries without a kind are wine maps).

Regions follow the Scotch Whisky Regulations 2009 (Highland, Lowland, Speyside, Islay, Campbeltown), with
the Islands shown on their own as most bottlings and books do. Whisky regions aren't made of council areas,
so they are cut out of Scotland's land with rough lon/lat polygons:
  parts: whole islands whose centre is inside a polygon (no slivers along the coast)
  clip:  the land inside a polygon (for mainland lines: Kintyre, Speyside, the Highland Line; Skye)
  rest:  whatever land is left
Applied in order; land already taken stays with the first region.

`producers` are distilleries (matched against the cellar's producer, i.e. the distillery). The app uses them
only when the region field doesn't name a region (or names one whose sub-areas it can't place).
"""
import json, os, sys

from shapely.geometry import shape, Polygon, MultiPolygon
from shapely.ops import unary_union

sys.path.insert(0, os.path.dirname(__file__))
from build import DATA, OUT, Proj, simplify_features, write_svg, label_point, area_px  # noqa: E402

NE_FILE = 'ne_10m_admin_1.geojson'
# Natural Earth 10m admin-1 (public domain), pinned to a fixed commit. Downloaded here if missing.
NE_URL = ('https://raw.githubusercontent.com/nvkelso/natural-earth-vector/ca96624a56bd078437bca8184e78163e5039ad19/'
          'geojson/ne_10m_admin_1_states_provinces.geojson')
SOURCE = ('Coastline and council areas: Natural Earth (public domain). Regions after the Scotch Whisky Regulations 2009, '
          'Islands shown separately')

P = Polygon
SCOTLAND = {
  'id': 'sc', 'name': 'Scotland', 'kind': 'whisky', 'aliases': ['Scotland', 'Skotland', 'Scotch', 'United Kingdom', 'UK'],
  'regions': [
    {'id': 'islay', 'name': 'Islay', 'aliases': ['Islay'],
     'parts': [P([(-6.6, 55.5), (-6.07, 55.5), (-6.02, 55.75), (-6.05, 55.86), (-6.12, 55.98), (-6.6, 55.98)])],
     'producers': ['Ardbeg', 'Lagavulin', 'Laphroaig', 'Bowmore', 'Bruichladdich', 'Port Charlotte', 'Octomore', 'Caol Ila',
                   'Bunnahabhain', 'Kilchoman', 'Ardnahoe', 'Port Ellen', 'Mac-Talla', 'Finlaggan', 'Portintruan']},
    {'id': 'islands', 'name': 'Islands', 'aliases': ['Islands', 'Island', 'Island Single Malt', 'Isles'],
     'parts': [P([(-5.5, 55.4), (-5.0, 55.4), (-5.0, 55.75), (-5.5, 55.75)]),       # Arran
               P([(-6.1, 55.8), (-5.65, 55.8), (-5.65, 56.2), (-6.1, 56.2)]),       # Jura
               P([(-6.5, 56.2), (-5.6, 56.2), (-5.6, 56.7), (-6.5, 56.7)]),         # Mull
               P([(-6.9, 56.95), (-5.6, 56.95), (-5.6, 57.75), (-6.9, 57.75)]),     # Skye, Raasay
               P([(-3.5, 58.65), (-2.3, 58.65), (-2.3, 59.42), (-3.5, 59.42)]),     # Orkney
               P([(-7.8, 56.75), (-6.1, 56.75), (-6.1, 58.6), (-7.8, 58.6)])],      # Outer Hebrides
     'producers': ['Talisker', 'Torabhaig', 'Highland Park', 'Scapa', 'Jura', 'Isle of Jura', 'Tobermory', 'Ledaig',
                   'Arran', 'Isle of Arran', 'Lochranza', 'Lagg', 'Abhainn Dearg', 'Isle of Harris', 'Harris', 'Raasay',
                   'Isle of Raasay', 'Tiree'],
     # Skye is joined to the mainland in this data (the Skye Bridge), so it's cut off at the Kyle as well.
     'clip': P([(-6.9, 56.95), (-5.79, 56.98), (-5.72, 57.27), (-5.86, 57.36), (-5.97, 57.75), (-6.9, 57.75)]),
     # The Islands get their own map: one area per island group.
     'sub': [
       {'id': 'arran', 'name': 'Arran', 'aliases': ['Arran', 'Isle of Arran'], 'box': (-5.5, 55.4, -5.0, 55.75),
        'producers': ['Arran', 'Isle of Arran', 'Lochranza', 'Lagg']},
       {'id': 'jura', 'name': 'Jura', 'aliases': ['Jura', 'Isle of Jura'], 'box': (-6.1, 55.8, -5.65, 56.2),
        'producers': ['Jura', 'Isle of Jura']},
       {'id': 'mull', 'name': 'Mull', 'aliases': ['Mull', 'Isle of Mull', 'Tobermory'], 'box': (-6.5, 56.2, -5.6, 56.7),
        'producers': ['Tobermory', 'Ledaig']},
       {'id': 'skye', 'name': 'Skye & Raasay', 'aliases': ['Skye', 'Isle of Skye', 'Raasay', 'Isle of Raasay'],
        'box': (-6.9, 56.95, -5.6, 57.75), 'producers': ['Talisker', 'Torabhaig', 'Raasay', 'Isle of Raasay']},
       {'id': 'orkney', 'name': 'Orkney', 'aliases': ['Orkney', 'Orkney Islands'], 'box': (-3.5, 58.65, -2.3, 59.42),
        'producers': ['Highland Park', 'Scapa']},
       {'id': 'hebrides', 'name': 'Outer Hebrides', 'aliases': ['Outer Hebrides', 'Lewis', 'Harris', 'Isle of Harris', 'Hebrides'],
        # Not a box: Skye's west end reaches as far west as Lewis's east coast.
        'poly': [(-7.8, 56.75), (-7.0, 56.75), (-7.0, 57.72), (-6.1, 57.72), (-6.1, 58.6), (-7.8, 58.6)],
        'producers': ['Abhainn Dearg', 'Isle of Harris', 'Harris']},
     ]},
    {'id': 'campbeltown', 'name': 'Campbeltown', 'aliases': ['Campbeltown', 'Kintyre'],
     'clip': P([(-5.95, 55.25), (-5.2, 55.25), (-5.33, 55.87), (-5.6, 55.92), (-5.95, 55.8)]),
     'producers': ['Springbank', 'Hazelburn', 'Longrow', 'Glen Scotia', 'Glengyle', 'Kilkerran']},
    {'id': 'speyside', 'name': 'Speyside', 'aliases': ['Speyside', 'Spey'],
     # Moray + Badenoch & Strathspey, roughly: the Spey valley from Laggan to the sea, plus Elgin and Keith.
     'clip': P([(-3.8, 57.68), (-3.25, 57.75), (-2.78, 57.72), (-2.7, 57.55), (-2.85, 57.35), (-3.05, 57.15), (-3.45, 57.0),
                (-4.05, 56.95), (-4.4, 56.98), (-4.3, 57.15), (-4.0, 57.35), (-3.9, 57.52)]),
     'producers': ['Macallan', 'The Macallan', 'Glenfiddich', 'Balvenie', 'Glenlivet', 'Glenfarclas', 'Aberlour', 'Mortlach',
                   'Cragganmore', 'Craigellachie', 'Glen Grant', 'Glen Moray', 'Benriach', 'Glen Elgin', 'Longmorn', 'Strathisla',
                   'Aultmore', 'Tamdhu', 'Knockando', 'Cardhu', 'Glenrothes', 'Speyburn', 'Benromach', 'Tomintoul', 'Dailuaine',
                   'Linkwood', 'Glen Keith', 'Tormore', 'Glenallachie', 'Kininvie', 'Ballindalloch', 'Dufftown', 'Inchgower',
                   'Glentauchers', 'Miltonduff', 'Mannochmore', 'Glenburgie', 'Strathmill', 'Allt-a-Bhainne', 'Braeval',
                   'Tamnavulin', 'Glenlossie', 'Benrinnes', 'Dalmunach', 'Roseisle', 'Speyside Distillery', 'Glendullan',
                   'Wardhead', 'Imperial', 'Caperdonich', 'Coleburn', 'Convalmore', 'Glen Spey', 'Auchroisk', 'Kinrara']},
    {'id': 'lowland', 'name': 'Lowland', 'aliases': ['Lowland', 'Lowlands'],
     # South of the Highland Line, roughly Greenock to Dundee.
     'clip': P([(-5.3, 54.5), (-1.0, 54.5), (-1.0, 56.6), (-2.6, 56.55), (-2.95, 56.47), (-3.4, 56.38), (-3.85, 56.2),
                (-4.3, 56.05), (-4.6, 55.97), (-4.85, 55.95), (-4.9, 55.65), (-5.3, 55.55)]),
     'producers': ['Auchentoshan', 'Glenkinchie', 'Bladnoch', 'Rosebank', 'Daftmill', 'Kingsbarns', 'Lindores', 'Annandale',
                   'Ailsa Bay', 'Inchdairnie', 'Cameronbridge', 'Girvan', 'Clydeside', 'Holyrood', 'Borders', 'Littlemill',
                   'St Magdalene', 'Glasgow Distillery', 'Eden Mill', 'Port Dundas', 'North British', 'Strathclyde']},
    {'id': 'highland', 'name': 'Highland', 'aliases': ['Highland', 'Highlands', 'Northern Highlands', 'Western Highlands',
                                                       'Eastern Highlands', 'Southern Highlands'],
     'rest': True,
     'producers': ['Clynelish', 'Brora', 'Dalmore', 'Glenmorangie', 'Oban', 'Ben Nevis', 'Edradour', 'Ballechin', 'Aberfeldy',
                   'Blair Athol', 'Deanston', 'Glengoyne', 'Loch Lomond', 'Old Pulteney', 'Pulteney', 'Balblair', 'Glen Ord',
                   'Tomatin', 'Ardmore', 'GlenDronach', 'Fettercairn', 'Royal Lochnagar', 'Glen Garioch', 'Tullibardine',
                   'Dalwhinnie', 'Teaninich', 'Wolfburn', 'Ardnamurchan', 'Glenturret', 'Strathearn', 'Knockdhu', 'anCnoc',
                   'Glencadam', 'Royal Brackla', 'Glen Deveron', 'Macduff', 'Loch Ewe', 'Glenglassaugh', 'Tomatin',
                   'Dalwhinnie', 'Glenesk', 'Lochside', 'North Port', 'Glen Albyn', 'Glen Mhor', 'Millburn']},
  ],
}


def fetch():
    import urllib.request
    dst = os.path.join(DATA, NE_FILE)
    if not os.path.exists(dst):
        print('↓', NE_FILE)
        os.makedirs(DATA, exist_ok=True)
        with urllib.request.urlopen(NE_URL, timeout=300) as r:
            open(dst, 'wb').write(r.read())


def land():
    """Scotland's land as polygon parts (Shetland and Fair Isle left out: no whisky, and they'd stretch the map)."""
    feats = json.load(open(os.path.join(DATA, NE_FILE)))['features']
    scot = [shape(f['geometry']) for f in feats
            if f['properties'].get('admin') == 'United Kingdom' and f['properties'].get('geonunit') == 'Scotland']
    g = unary_union([s if s.is_valid else s.buffer(0) for s in scot])
    parts = g.geoms if isinstance(g, MultiPolygon) else [g]
    return [p for p in parts if p.representative_point().y < 59.45]


def build_scotland(report):
    parts = land()
    taken = []          # geometries already given to a region
    shapes = {}
    for r in SCOTLAND['regions']:
        free = unary_union(parts).difference(unary_union(taken)) if taken else unary_union(parts)
        if 'parts' in r or 'clip' in r:
            g = unary_union([p for p in parts if any(poly.contains(p.representative_point()) for poly in r.get('parts', []))])
            g = g.difference(unary_union(taken)) if taken else g
            if 'clip' in r:
                g = unary_union([g, free.intersection(r['clip'])])
        else:
            g = free
        g = unary_union([p for p in (g.geoms if hasattr(g, 'geoms') else [g]) if isinstance(p, Polygon) and p.area > 1e-5])
        shapes[r['id']] = g
        taken.append(g)
    simp = dict(simplify_features([(rid, g) for rid, g in shapes.items()], 25))
    proj = Proj(unary_union(list(simp.values())).bounds, pad=0.03)
    size = write_svg(os.path.join(OUT, 'sc.svg'), proj, [], list(simp.items()), 'Scotland')
    report.append(f"sc.svg  {size // 1024} kB, {len(simp)} whisky regions")

    man = {'id': 'sc', 'name': SCOTLAND['name'], 'kind': 'whisky', 'aliases': SCOTLAND['aliases'], 'source': SOURCE,
           'svg': 'sc.svg', 'regions': []}
    for r in SCOTLAND['regions']:
        e = {'id': r['id'], 'name': r['name'], 'aliases': r['aliases'], 'producers': r.get('producers', []),
             'label': label_point(simp[r['id']], proj), 'small': area_px(simp[r['id']], proj) < 900}
        if r.get('sub'):
            e.update(build_islands(r, shapes[r['id']], report))
        man['regions'].append(e)
    return man


def build_islands(r, islands, report):
    """The Islands map: each island group, with the west coast of the mainland as grey context."""
    from shapely.geometry import box
    # Each island goes whole to the first group whose outline holds its centre (no island split in two).
    pieces = islands.geoms if isinstance(islands, MultiPolygon) else [islands]
    outline = {s['id']: Polygon(s['poly']) if 'poly' in s else box(*s['box']) for s in r['sub']}
    groups = {s['id']: [] for s in r['sub']}
    for piece in pieces:
        hit = next((s['id'] for s in r['sub'] if outline[s['id']].contains(piece.representative_point())), None)
        if hit:
            groups[hit].append(piece)
    subs = [(s, unary_union(groups[s['id']])) for s in r['sub'] if groups[s['id']]]
    minx, miny, maxx, maxy = unary_union([g for _, g in subs]).bounds
    frame = box(minx - 0.3, miny - 0.15, maxx + 0.3, maxy + 0.15)
    mainland = unary_union(land()).difference(islands).intersection(frame)
    bg = dict(simplify_features([('mainland', mainland)], 25))
    areas = dict(simplify_features([(s['id'], g) for s, g in subs], 30))
    proj = Proj(frame.bounds, pad=0.0)
    size = write_svg(os.path.join(OUT, 'sc', 'islands.svg'), proj, [('unit', g) for g in bg.values()],
                     [(s['id'], areas[s['id']]) for s, _ in subs if s['id'] in areas], 'Islands')
    report.append(f"sc/islands.svg  {size // 1024} kB, {len(areas)} islands")
    return {'svg': 'sc/islands.svg', 'sub': [
        {'id': s['id'], 'name': s['name'], 'aliases': s['aliases'], 'producers': s.get('producers', []),
         'label': label_point(areas[s['id']], proj), 'small': area_px(areas[s['id']], proj) < 900}
        for s, _ in subs if s['id'] in areas]}


def main():
    report = []
    fetch()
    path = os.path.join(OUT, 'manifest.json')
    manifest = json.load(open(path))
    manifest['countries'] = [c for c in manifest['countries'] if c.get('kind') != 'whisky']
    manifest['countries'].append(build_scotland(report))
    json.dump(manifest, open(path, 'w'), ensure_ascii=False, separators=(',', ':'))
    print('\n'.join(report))


if __name__ == '__main__':
    main()
