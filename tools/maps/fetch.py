#!/usr/bin/env python3
"""Downloads the open boundary data build.py needs into tools/maps/.data/ (git-ignored)."""
import io, os, tarfile, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, '.data')

# Pinned to fixed commits, so the same definitions always give the same maps.
FR = 'https://raw.githubusercontent.com/gregoiredavid/france-geojson/5d34ee6d0140c29f785fdb047d9329f1aab58833'
IT = 'https://raw.githubusercontent.com/openpolis/geojson-italy/ba3347df3a53352891109f8198c597a0273684c0'
FILES = {
    # IGN Admin Express, simplified — Licence Ouverte (Etalab)
    'fr_dep.geojson': f'{FR}/departements-version-simplifiee.geojson',
    'fr_com.geojson': f'{FR}/communes.geojson',
    # ISTAT — CC BY 4.0
    'it_all.topo.json': f'{IT}/topojson/limits_IT_all.topo.json',
}
ES_ATLAS = 'https://registry.npmjs.org/es-atlas/-/es-atlas-0.6.0.tgz'  # IGN España — CC BY 4.0


def get(url):
    with urllib.request.urlopen(url, timeout=180) as r:
        return r.read()


def main():
    os.makedirs(DATA, exist_ok=True)
    for name, url in FILES.items():
        dst = os.path.join(DATA, name)
        if not os.path.exists(dst):
            print('↓', name)
            open(dst, 'wb').write(get(url))
    dst = os.path.join(DATA, 'es_municipalities.json')
    if not os.path.exists(dst):
        print('↓ es-atlas')
        with tarfile.open(fileobj=io.BytesIO(get(ES_ATLAS))) as t:
            open(dst, 'wb').write(t.extractfile('package/es/municipalities.json').read())
    print('data ready in', DATA)


if __name__ == '__main__':
    main()
