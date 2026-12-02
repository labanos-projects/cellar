# Region maps

Clickable wine-region maps for the app (`#/map`, behind the `region_maps` flag):
a country map with its wine regions, and for some regions a map of their sub-regions
(Burgundy → Chablis, Côte de Nuits …).

The SVGs are **generated, not committed**. `deploy-app.yml` runs these before `vite build`:

    pip install shapely==2.2.0 && npm i -g mapshaper@0.8.17
    python3 tools/maps/fetch.py     # open boundary data → tools/maps/.data/ (git-ignored, cached in CI)
    python3 tools/maps/build.py     # → app/public/maps/{cc}.svg, {cc}/{region}.svg, manifest.json
    python3 tools/maps/whisky.py    # + whisky maps (Scotland, Islands) appended to manifest.json

Run the same locally before `npm run dev` if you want the maps in dev.

## Changing the maps
Everything is in `regions.py`: regions are made of départements / provinces, sub-regions of
communes / comuni / municipios (by name, by whole unit, or by a rough lon/lat polygon). `build.py`
prints the names it can't find (usually villages that merged into another commune). Add aliases when
the cellar data spells a place differently — the app matches region, sub-region and appellation
against them (`app/src/regions.js`), so counts follow.

New country: add a dict to `regions.py` and a loader branch in `build.py` (`load()`), plus its source
line in `SOURCES`.

## Whisky maps
`whisky.py` (Scotland): Highland, Lowland, Speyside, Islay, Campbeltown (Scotch Whisky Regulations 2009) plus
Islands, and a map of the Islands (Orkney, Skye & Raasay, Mull, Jura, Arran, Outer Hebrides). Whisky regions
don't follow council areas, so they're cut out of the coastline with rough polygons (`parts` = whole islands,
`clip` = land inside a polygon, `rest` = what's left). Countries in the manifest carry `"kind": "whisky"`.
Each area also lists `producers` (distilleries): the app uses them when the region field doesn't say
(Talisker → Islands / Skye). Shetland is left out.

## Data and licences
- France: IGN Admin Express via [france-geojson](https://github.com/gregoiredavid/france-geojson) — Licence Ouverte (Etalab)
- Italy: ISTAT via [openpolis/geojson-italy](https://github.com/openpolis/geojson-italy) — CC BY 4.0
- Spain: IGN España via [es-atlas](https://github.com/martgnz/es-atlas) — CC BY 4.0
- Scotland: [Natural Earth](https://www.naturalearthdata.com/) 10m admin-1 — public domain (downloaded by whisky.py)

The app shows the source line under each map. Sources are pinned to fixed commits in `fetch.py`, so a
build is reproducible.

Borders follow municipal lines, so sub-regions are close to — not exactly — the appellation borders.
