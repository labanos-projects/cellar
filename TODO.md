# TODO

## Done
- [x] Schema skeleton: producers, wines, grapes, vintages, market prices, locations, bottles, tastings, sessions
- [x] API: auth, wines, vintages, bottles (add / list / summary / remove / edit), locations
- [x] PHP deploy workflow to labanos.dk/cellar

## Next — get it live
- [x] Deploy renders `db_connect.php` from org-level `ONE_COM_DB_*` secrets, with smoke test + rollback
- [x] First deploy live — all `cellar_` tables created
- [ ] Delete the retired `deploy/` folder and the unused `app/src/views/places.js` (GitHub connector can’t delete files)
- [ ] Consider moving `di` to the `ONE_COM_DB_*` secrets too (its `db_connect.php` is still hand-managed)

## Frontend v1 (app/, Vite, Capacitor-ready) — live at labanos.dk/cellar/app/
- [x] Login, cellar list (search, style chips, place filter, sort incl. "drink first")
- [x] Drinking-window band + status (keep / ready / peak / drink soon / past)
- [x] Vintage detail: bottles grouped, take out (drank / gifted / sold / lost + note, or "added by mistake" = delete, with a how-many stepper), move, edit window
- [x] Add bottles: find wine or create new → vintage/NV, qty, size, place, price, vendor, date
- [x] Drunk history (by month), places (add / edit / delete), log out
- [ ] Old hashed files pile up in `cellar/app/assets/` on the server — clear by hand now and then
- [x] Danish UI text: Danish + English, More → Language (automatic = phone/browser language), flag `language` (2026-12-18)
- [ ] Language, later: mails from the server (sign-up, invites, reset) and Gemini's own sentences (voice replies, scan notes) are
      still English; iOS permission texts (camera/mic) need a `da.lproj/InfoPlist.strings`; region names on the maps stay as in the manifest
- [ ] Language: retire the `language` flag once Peter has tried it; then make the logged-out screens follow the device language too
- [x] Edit wine details from the wine page ("About this wine" → Edit: producer, name, style, origin, grapes; a new vintage year moves your bottles)
- [x] "Picked the wrong wine? Move my bottles" on the wine page: search the right wine (or add a new one), bottles + history + note + rating move; nothing changes for other users
- [ ] Clean-up: catalogue wines/producers left with no bottles, notes or watchers after a fix (e.g. a typo'd duplicate) — admin list or periodic sweep
- [ ] Later: remove a wine from History when it has no real history (e.g. bottles taken out by mistake, leftovers from a wrong pick)
- [ ] When the app scales up: rethink editing the shared catalogue (`cellar_wines`) — today any user's fix changes it for everyone (e.g. suggested edits / per-user overrides / moderation)
- [x] History page: search at the top (producer, wine, region, vintage, note, shop; accents ignored, every word must match)
- [ ] Cellar value summary (sum of purchase prices)

## Label scanning (Gemini)
- [x] Scan mode: camera → Gemini reads label → match catalogue → confirm qty/place/price → scan next
- [x] Label photo stored and shown on the wine page; estimated drinking window offered
- [x] Add org secret `GEMINI_API_KEY` (Peter)
- [ ] Tune prompt/model after the first ~20 real bottles (try `gemini-3.5-flash-lite` if cost matters)
- [x] Add by search (online lookup with Google): "6 × Brangero Monvigliero 2019, 1200 kr for all"
- [x] Voice assistant (tab-bar mic): add / drink / move / find with a review card per action
- [ ] Voice: take magnums/halves into account when taking out (removal assumes 75 cl)
- [x] Voice records audio and Gemini listens with the cellar as context (no browser speech-to-text)
- [x] Capacitor: NSMicrophoneUsageDescription for the mic (iOS; RECORD_AUDIO when Android is added)
- [x] Label pictures for searched wines: linked from producer/shop pages, own photo replaces it
- [ ] Before App Store: don't show linked pictures to other users (own photos / media kits only)
- [ ] Back-label scan (grapes, ABV) / several bottles in one photo

## Prices & watchlist
- [x] Purchase price per bottle or "for all" (case) on scan + add
- [x] Retail price lookup with Gemini + Google Search → `cellar_market_prices`, shown on the wine page
- [x] Watchlist tab: track wines (owned or not, one or any vintage), target price, note, "Watch instead" from scan/look-up
- [x] Manual "Check prices" with flags: target, price drop, new shop / back in stock, new vintage
- [x] Drunk and Places moved under a More tab
- [ ] Voice: "watch …" as its own action (today: add → Watch instead on the confirm screen)
- [x] Ratings: my own 100-pt rating + shared expert scores typed in by users (experts table, search/add)
- [x] My note per wine/bottling
- [x] Cellar insights (button next to the bottle count)
- [ ] Critic ratings from a source (Robert Parker subscription; web search for publicly quoted scores is one option)
- [ ] Weekly scheduled refresh of watched wines (GitHub Actions cron → PHP endpoint) + alert when at/below target
- [ ] Price chart over time on the wine page

## Friends / sign-up
- [x] "Request access" on the login screen → confirm email → approve/reject mail to labanos@gmail.com → welcome mail
- [x] `cellar_members` gate (friends can't log into investtracker), forgot/reset password (cellar-only)
- [x] Friends (flag `friends`): invite by email or link, mutual read-only shared cellars, Mine | Friends view with "who's coming" + ready-to-drink, "In friends' cellars" on the wine page, opt-in sharing of prices/ratings
- [ ] Friends later: "I'll bring this" for a planned evening, comparison/leaderboard on Insights, notifications, share drinking history (opt-in)
- [x] Mailbox at one.com + org secrets `SMTP_HOST` / `SMTP_USER` / `SMTP_PASS` (set up with the sign-up flow)
- [ ] Check SPF/DKIM for labanos.dk so the mails don't land in spam
- [ ] Admin list of members/requests in the app (today: approve from the mail; disable via SQL)
- [ ] investtracker: `portfolios.php` GET lists every user's portfolios without auth/user filter (out of scope here)

## Feature flags (live: `whisky`, `mcp`)
- [x] Retired `region_maps`, `friends`, `value` (2026-12-09): on for everyone via `RETIRED_FEATURES`
- [ ] Drop the leftover checks for those three (`has('friends')`, `require_feature(…, 'value')`, `feature_on(…, 'value')` in mcp_lib …) when that code is touched
- [x] Flags per user / admins / everyone + min app version; More → Features admin screen; `X-App-Version` header
- [x] Whisky model + screens behind `whisky`: distillery / expression / release (distilled, bottled, age, ABV, cask, cask no., edition, bottler)
- [ ] Whisky: label scan + voice + look-up should fill the release fields (today they create the expression only)
- [ ] Whisky: opened bottles / fill level, tasting notes
- [ ] Whisky: shop price lookup prompt is wine-worded — check results for whisky
- [ ] Turn `whisky` on for everyone, then remove the flag

## Region maps
- [x] Generated SVG maps (tools/maps): France, Italy, Spain → regions; sub-region maps for Champagne, Loire, Burgundy, Rhône,
      Languedoc-Roussillon, Bordeaux, Piedmont, Veneto, Tuscany, Sicily, Castilla y León, Rioja, Catalonia (commune level)
- [x] `#/map` (from Insights and More): areas shaded by bottles + count badges, tap → sub-map or that area's bottles
- [x] Alias layer in `app/src/regions.js` (Bourgogne = Burgundy, Barolo → Langhe, Pauillac → Médoc …)
- [x] Whisky maps (`whisky.py`): Scotland (Highland, Lowland, Speyside, Islay, Campbeltown, Islands) + Islands map; Wine / Whisky toggle on `#/map`
- [x] More wine countries (`world.py`): Portugal, Germany, Austria, Hungary, Greece, Switzerland, USA, Canada, Argentina, Chile,
      Australia, New Zealand, South Africa; sub-maps for California, Oregon, Washington, New York, Mendoza, Western Cape,
      South Australia, Victoria, NSW, Western Australia, Niederösterreich, Burgenland, Steiermark
- [ ] `tools/maps/regions.py`, Penedès communes: the "Mas" + "llorenç" entry has one `l` too many, so that commune isn't found
- [ ] Maybe: whisky maps for Ireland, Japan, USA (Kentucky)
- [ ] Maybe: third level (Langhe → Barolo / Barbaresco villages, Côte de Nuits → villages)

## iOS app (Capacitor) — TestFlight first, Android later
Hybrid: the same `app/` build runs on the web and in the iOS app (`app/ios/`, see app/README.md).
- [x] Phase 1: Capacitor 9 + iOS project (SPM), permission texts, icon/splash, `src/native.js`
      (session in Preferences, outside links in an in-app browser, resume), `npm run ios`, maps via `npm run maps`
- [x] CORS from a foreign origin checked live 2026-12-11 (GET, POST + preflight OK) — no duplicate-header problem
- [ ] First run on Peter's Mac: Simulator, then his iPhone (set the signing team once in Xcode)
- [ ] Phase 2: native camera (`@capacitor/camera`), share sheet for invites, haptics, offline screen
- [ ] Universal links (apple-app-site-association on labanos.dk) so mail/invite/photo links open the app
- [x] Account deletion in the app (Apple 5.1.1(v)) — More → Account & privacy, me.php (2026-12-11)
- [x] Consent before Gemini (Apple 5.1.2(i)), enforced server-side + privacy policy page (2026-12-11)
- [ ] Peter: read privacy.html once (it names him as controller, labanos@gmail.com as contact)
- [x] Demo account for App Review: labanos+review@gmail.com (users.id 10, cellar-only; Peter has the password) —
      32 bottles / 15 catalogue wines with own label photos, 4 in history, a note, a rating, a watchlist entry; no AI consent
      (so the reviewer sees the consent step). Deleting it in the app removes all of it (2026-12-11)
- [x] Apple Developer Program (Peter, individual, approved 2026-12-12)
- [x] App Store Connect app + API key secrets (2026-12-12)
- [x] First TestFlight build: 0.3.0 (104), 2026-12-12. Archive unsigned, signed at export (no test device needed)
- [x] Beta App Review submitted 2026-12-12 with the demo account; the 7 existing members added as external testers by email
- [ ] Before **April 2027**: build with Xcode 27 / iOS 27 SDK (Apple's warning on upload) — pick Xcode 27 on the macos-26
      runner (`sudo xcode-select -s /Applications/Xcode_27*.app`) or a newer runner image, and check Capacitor supports it
- [x] CI: `.github/workflows/ios-testflight.yml` (macos-26, cloud signing with the API key, no certificates in the repo; manual run or tag `ios-v*`)
- [x] Android project (`app/android/`, Capacitor 9), icons/splash, permissions, CI → signed .aab (2026-12-17)
- [x] Account-deletion web page for Google (`delete-account.html`)
- [ ] Peter: Play Console account + identity check, app, upload key secrets, first .aab uploaded by hand to Internal testing
- [ ] First run on a real Android phone (camera, mic, back button, status bar, login kept after restart)
- [x] Service account (`PLAY_SERVICE_ACCOUNT_JSON`): CI uploads to the internal track itself (first auto upload: build 111, 2026-12-18)
- [ ] Before a public Play release: closed test with ≥12 testers opted in for 14 days in a row (new personal account rule)

## Later
- [ ] tastings.php endpoint
- [ ] External data: drinking windows, market prices (importer → `cellar_market_prices`), LWIN matching
- [ ] Cellar value over time (market price × bottles in cellar)
- [ ] Whisky: uses `kind='spirit'`, `style='whisky'` — check what extra fields are needed (cask, ABV per batch)
- [x] Bottle-level places removed from the app for now (cellar = one place); data model kept for later

## AI assistants (MCP, flag `mcp`)
- [x] `mcp.php` MCP server with 12 tools (search, details, overview, history, catalogue, watchlist; add / take out / delete, note, rating, watch)
- [x] Access tokens (More → AI assistants): create, show once with setup snippets, revoke, last used
- [x] OAuth 2.1 sign-in (CIMD + DCR, PKCE, iss, rotating refresh tokens) so ChatGPT and the Claude apps can connect; Connected apps list
- [x] Tried live from Claude web and Gemini (2026-12-09) — both connect and use the tools
- [ ] Try ChatGPT (needs a paid plan); check `cellar_oauth_log` if a client can't connect
- [x] Token revocation endpoint (RFC 7009); refresh tokens kept for confidential clients (Gemini)
- [ ] Maybe: validate ChatGPT's mTLS client certificate
- [ ] Maybe: expert-score tool, edit drinking window, label image to the assistant, price check tool (spends Gemini)
