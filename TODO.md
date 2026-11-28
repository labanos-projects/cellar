# TODO

## Done
- [x] Schema skeleton: producers, wines, grapes, vintages, market prices, locations, bottles, tastings, sessions
- [x] API: auth, wines, vintages, bottles (add / list / summary / remove / edit), locations
- [x] PHP deploy workflow to labanos.dk/cellar

## Next — get it live
- [x] Deploy renders `db_connect.php` from org-level `ONE_COM_DB_*` secrets, with smoke test + rollback
- [x] First deploy live — all `cellar_` tables created
- [ ] Delete the retired `deploy/` folder (GitHub connector can't delete files)
- [ ] Consider moving `di` to the `ONE_COM_DB_*` secrets too (its `db_connect.php` is still hand-managed)

## Next — frontend v1 (vanilla JS, GitHub Pages)
- [ ] Login
- [ ] Cellar list (summary per vintage, filters: style, location, drink now)
- [ ] Add bottle: search wine → pick/create vintage → qty, price, location
- [ ] Remove bottle ("drank one") + optional tasting note
- [ ] Decide domain (cellar.labanos.dk?) + CNAME

## Later
- [ ] Label photo → image recognition to prefill wine/vintage (photo upload endpoint + storage)
- [ ] tastings.php endpoint
- [ ] External data: drinking windows, market prices (importer → `cellar_market_prices`), LWIN matching
- [ ] Critic / community ratings table
- [ ] Cellar value over time (market price × bottles in cellar)
- [ ] Whisky: uses `kind='spirit'`, `style='whisky'` — check what extra fields are needed (cask, ABV per batch)
