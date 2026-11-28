# TODO

## Done
- [x] Schema skeleton: producers, wines, grapes, vintages, market prices, locations, bottles, tastings, sessions
- [x] API: auth, wines, vintages, bottles (add / list / summary / remove / edit), locations
- [x] PHP deploy workflow to labanos.dk/cellar

## Next — get it live
- [x] Deploy renders `db_connect.php` from org-level DB_* secrets (no manual server steps)
- [ ] First deploy + smoke test (`GET auth.php` should return 401)
- [ ] Consider the same secret-rendered `db_connect.php` for `di` (still hand-managed there)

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
