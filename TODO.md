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

## Frontend v1 (app/, Vite, Capacitor-ready) — live at labanos.dk/cellar/app/
- [x] Login, cellar list (search, style chips, place filter, sort incl. "drink first")
- [x] Drinking-window band + status (keep / ready / peak / drink soon / past)
- [x] Vintage detail: bottles grouped, take out (drank / gifted / sold / lost + note), move, edit window
- [x] Add bottles: find wine or create new → vintage/NV, qty, size, place, price, vendor, date
- [x] Drunk history (by month), places (add / edit / delete), log out
- [ ] Old hashed files pile up in `cellar/app/assets/` on the server — clear by hand now and then
- [ ] Danish UI text? (currently English)
- [ ] Edit wine details (producer, region, grapes) from the detail page
- [ ] Cellar value summary (sum of purchase prices)

## Capacitor (App Store / Play) — when ready
- [ ] `npx cap init` + iOS/Android projects (see app/README.md)
- [ ] Camera plugin for label photos, Preferences plugin for the session
- [ ] Verify CORS from `capacitor://localhost` (possible duplicate Allow-Origin header from PHP + .htaccess)
- [ ] Real app icons / splash

## Later
- [ ] Label photo → image recognition to prefill wine/vintage (photo upload endpoint + storage)
- [ ] tastings.php endpoint
- [ ] External data: drinking windows, market prices (importer → `cellar_market_prices`), LWIN matching
- [ ] Critic / community ratings table
- [ ] Cellar value over time (market price × bottles in cellar)
- [ ] Whisky: uses `kind='spirit'`, `style='whisky'` — check what extra fields are needed (cask, ABV per batch)
