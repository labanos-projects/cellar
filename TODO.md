# TODO

## Done
- [x] Schema skeleton: producers, wines, grapes, vintages, market prices, locations, bottles, tastings, sessions
- [x] API: auth, wines, vintages, bottles (add / list / summary / remove / edit), locations
- [x] PHP deploy workflow to labanos.dk/cellar

## Next — get it live
- [x] Deploy builds `db_connect.php` on the server from di's live config (no manual steps, no DB secrets)
- [ ] First deploy + smoke test (`GET auth.php` should return 401)
- [ ] Org `DB_*` secrets don't match the live app credentials (1045) — check what di's migrate.yml actually uses them for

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
