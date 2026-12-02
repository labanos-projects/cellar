# Region maps

Clickable wine-region maps for the app (`#/map`, behind the `region_maps` flag):
a country map with its wine regions, and for some regions a map of their sub-regions
(Burgundy → Chablis, Côte de Nuits …).

The SVGs are **generated, not committed**. `deploy-app.yml` runs these before `vite build`:

    pip install shapely==2.2.0 && npm i -g mapshaper@0.8.17
    python3 tools/maps/fetch.py     # open boundary data → tools/maps/.data/ (git-ignored, cached in CI)
    python3 tools/maps/build.py     # → app/public/maps/{cc}.svg, {cc}/{region}.svg, manifest.json

Run the same locally before `npm run dev` if you want the maps in dev.

## Changing the maps
Everything is in `regions.py`: regions are made of départements / provinces, sub-regions of
communes / comuni / municipios (by name, by whole unit, or by a rough lon/lat polygon). `build.py`
prints the names it can't find (usually villages that merged into another commune). Add aliases when
the cellar data spells a place differently — the app matches region, sub-region and appellation
against them (`app/src/regions.js`), so counts follow.

New country: add a dict to `regions.py` and a loader branch in `build.py` (`load()`), plus its source
line in `SOURCES`.

## Data and licences
- France: IGN Admin Express via [france-geojson](https://github.com/gregoiredavid/france-geojson) — Licence Ouverte (Etalab)
- Italy: ISTAT via [openpolis/geojson-italy](https://github.com/openpolis/geojson-italy) — CC BY 4.0
- Spain: IGN España via [es-atlas](https://github.com/martgnz/es-atlas) — CC BY 4.0

The app shows the source line under each map. Sources are pinned to fixed commits in `fetch.py`, so a
build is reproducible.

Borders follow municipal lines, so sub-regions are close to — not exactly — the appellation borders.
