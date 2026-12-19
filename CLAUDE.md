# CLAUDE.md — Cellar

Personal wine cellar tracker (whisky later). Same "labanos.dk framework" as
`di` and `investtracker`: plain-JS frontend (`app/`, built with Vite, Capacitor-ready)
+ self-contained PHP endpoints on `labanos.dk/cellar` + the shared MySQL schema.

## Stack
- **Backend:** PHP under `php/`. Every endpoint `require_once`s `lib.php`, which sets
  JSON + CORS headers, connects (`db_connect.php`), runs `run_migrations()` and provides
  helpers (`require_user`, `fail`, `out`, `body`, `method`, `pick`, `update_row`).
- **Database:** shared labanos.dk MySQL (one schema with di / investtracker / fitness_buddy).
  **Every table this app owns is prefixed `cellar_`.**
- **Frontend:** `app/` — plain JS ES modules + **Vite** (unlike di: the build step is there
  so the app can be wrapped with **Capacitor** for the App Store / Play later). Relative base,
  hash routing, absolute API base, bearer-token auth, safe-area CSS. See `app/README.md`.
  Live at `https://labanos.dk/cellar/app/` (`labanos.dk/cellar/` redirects there), deployed by
  `.github/workflows/deploy-app.yml` (build → SFTP → smoke test). No UI framework; keep it that
  way unless we agree otherwise. Text goes in via `h()` (never innerHTML).
- **iOS app (hybrid, 2026-12-11):** the same build is wrapped by **Capacitor 9** in `app/ios/` (SPM, bundle id
  `dk.labanos.cellar`, iPhone only, portrait). The **web app must keep working unchanged**: anything native goes in
  `app/src/native.js` (`isNative`, `platform`, `startNative()`; plugins imported only when native). Today: session mirrored
  to `@capacitor/preferences`, outside links → `@capacitor/browser`, `resume` → refresh flags. `npm run ios` on Peter's Mac
  (maps from the live site via `npm run maps`). Permission texts in `ios/App/App/Info.plist`. Keep `MARKETING_VERSION` =
  `app/package.json` version. Capacitor CLI needs Node 24 (CI uses 24). Road to TestFlight: TODO.md.
  **TestFlight builds**: `.github/workflows/ios-testflight.yml` (manual run or tag `ios-v*`; var `APPLE_TEAM_ID`, secrets
  `ASC_KEY_ID`/`ASC_ISSUER_ID`/`ASC_KEY_P8`; build number = run number + 100). Bump `package.json` version for each release.
- **Android app (2026-12-17):** same build wrapped in `app/android/` (Capacitor 9, application id `dk.labanos.cellar`,
  portrait, minSdk 26 / target 37). Camera, mic permissions in `AndroidManifest.xml` (asked at first use by the web view);
  versionName read from `app/package.json`, versionCode from `ANDROID_VERSION_CODE` (CI: run number + 100). `SystemBars`
  style LIGHT (dark icons on our light background) in capacitor.config.json. Icons/splash generated from the iOS assets.
  `npm run android` (Android Studio). **Play builds**: `.github/workflows/android-play.yml` (manual run or tag `android-v*`;
  secrets `ANDROID_KEYSTORE_BASE64` + `ANDROID_KEYSTORE_PASSWORD`, alias `upload`; optional `PLAY_SERVICE_ACCOUNT_JSON` uploads
  to the internal track, otherwise download the .aab from the run). PRs touching `app/android/` get an unsigned build check.
  Google needs a web page for account deletion: `app/public/delete-account.html` → `https://labanos.dk/cellar/app/delete-account.html`.
- **Cloud Run (migration, 2026-12-19):** the same `php/` also runs as a container on Google Cloud (project
  `labanos-platform`, see the platform repo + project doc `claude/migration-plan-gcp.md`). `docker/Dockerfile` (php-apache,
  files under `/cellar/`), `docker/entrypoint.sh` + `render-config.php` fill the `%%…%%` config placeholders from env at start.
  `.github/workflows/cloud-run.yml`: push to main (php/, docker/) → **staging** (`cellar-staging`) then **prod**, manual run → staging|prod.
  DB = Cloud SQL `labanos-mysql` via `/cloudsql/…` socket (`DB_HOST` starting with `/` = socket in db_connect.php), database
  `cellar_<env>`, password from Secret Manager; `uploads/` = Cloud Storage bucket `labanos-platform-cellar-<env>-files`
  mounted by Cloud Run; `CELLAR_BASE_URL` = the service URL (prod: `https://api.labanos.dk/cellar`).
  **CUTOVER DONE 2026-12-19: the live API is Cloud Run `cellar-prod` at `https://api.labanos.dk/cellar`** (domain mapping;
  check with the read-only `domain-status.yml`). The app's `BACKENDS.live` points there (0.4.0). one.com's PHP is
  **read-only** (`READ_ONLY` file in the live dir → lib.php refuses writes with 503 "moved"); the web frontend still lives on
  one.com. A push to main deploys PHP to **staging, then prod** (prod only after staging passed its smoke test); a manual run deploys one.
  `sync-staging.yml` target prod (confirm "prod") would overwrite prod with one.com's old data — only for a re-cutover.
  `db_migrate.php` creates a minimal `users` table when missing (no-op on one.com).
  **Staging data**: `.github/workflows/sync-staging.yml` (manual) copies one.com → `cellar_staging` (read-only export over SSH:
  `tools/sync/export.php` piped into php in the live dir; `tools/sync/import.php` runs the migrations, then replaces all rows in
  one transaction, only shared columns, refuses non-`_staging` DBs; users = only the ones Cellar refers to, no `api_token`) and
  `uploads/` → the staging bucket. Sessions are copied too, so a live login works on staging. Changes on staging are overwritten
  by the next sync. **Backend switch** (admins): More → Backend (`backend()`/`setBackend()` in api.js, localStorage per device).
  In the container `.htaccess` skips its CORS headers (`IfDefine CELLAR_CONTAINER`) — under mod_php they'd double lib.php's.
  While one.com's PoW is on, deploy-php/deploy-app smoke tests check over SSH instead of HTTP.
- **Default branch:** `main`.
- **Deploy (legacy, one.com — manual runs only since 2026-12-19):** `.github/workflows/deploy-php.yml` uploads the files in `DEPLOY_FILES` to
  one.com `webroots/www/cellar` (= `https://labanos.dk/cellar/`) on pushes to `main` touching
  `php/`. **Add new endpoints to that list.** The repo's `db_connect.php` only has
  placeholders; the workflow fills them from the org-level **`ONE_COM_DB_HOST/_NAME/_USER/_PASS`**
  secrets on the runner and uploads it with the rest — nothing is done by hand and credentials are
  never committed. (The older org `DB_*` secrets belong to di's migrate.yml and don't work from PHP.)
  After upload a **smoke test** expects `401` from `auth.php`; otherwise it restores the previous
  `db_connect.php` from the backup and fails the run. SFTP uses the org-level `SFTP_*` secrets.
  Mail settings come from the `SMTP_*` secrets the same way (see Auth).
  Live backups: `~/cellar-backups/<timestamp>/` (chmod 700). `deploy/` is retired and can be deleted.

## Data model
Catalogue (shared metadata, any logged-in user can add/edit):
- `cellar_producers` — winery / château / distillery (unique on name+country)
- `cellar_wines` — a label independent of vintage: producer, cuvée name, `kind` (wine|spirit),
  `style` (red, white, rose, orange, sparkling, dessert, fortified, whisky, other), origin
  (country/region/subregion/appellation/classification), `lwin7`, `external_ids` JSON
- `cellar_grapes` + `cellar_wine_grapes` — blend with optional percent
- `cellar_vintages` — wine × year. `vintage = 0` means NV. Drinking window
  (`drink_from/until`, `peak_from/until`, `window_source`), `lwin11`, label image
- `cellar_market_prices` — price development per vintage+size+source+date (for importers)
- **Whisky** (`kind='spirit'`, `style='whisky'`, UI behind the `whisky` flag): producer = **distillery**,
  `cellar_wines` = the **expression** (+ `spirit_type`, `bottler` — NULL = the distillery's own bottling),
  `cellar_vintages` = one **release/bottling**: `vintage` = distilled year (0 = unknown), `bottled_year`,
  `age_years` (NULL = NAS), `alcohol_pct`, `cask`, `cask_no`, `edition` (series, e.g. Springbank Society).
  Releases can share a distilled year (22 yo and 23 yo from 1994), so the unique key is
  `(wine_id, vintage, release_key)`; `release_key()` in catalog_lib.php = bottled|age|ABV|cask no. for spirits,
  `''` for wines (unchanged behaviour). `ensure_vintage()` picks the release from those fields;
  `refresh_release_key()` keeps it in step after edits (409 on a clash, the edit is rolled back).
  No drinking window for whisky; the list shows age (else distilled year, else NAS), bottler, region, ABV, cask.
  Bottling page: "About this bottling" + Edit sheet (`views/release.js`); Add: pick a known bottling or "Another bottling".

User data (owned by `users.id`, always filtered by the session user):
- `cellar_locations` — fridge, rack, off-site storage. **Parked (2026-11-30):** Peter treats the cellar as
  one place, so the app no longer shows places, a place filter, "Spot" or "Move". Table, columns and
  `locations.php` are kept so it can come back without a migration.
- `cellar_bottles` — **one row per physical bottle**: vintage, size, location/position,
  purchase price/currency/date/vendor, `status` (in_cellar, consumed, gifted, sold, lost).
  Taking a bottle out sets status + `removed_at` — rows are kept as history.
- `cellar_tastings` — personal notes/ratings (100-pt), optionally tied to a bottle. No endpoint yet (unused; see below).
- `cellar_notes` — **my note**: one private note per user × vintage (wine page "My note"), kept after the bottles are gone.
- `cellar_my_ratings` — **my rating**: private 100-point score per user × vintage (half points, comma decimal accepted).
- `cellar_experts` + `cellar_expert_ratings` — **expert scores, shared** with everyone: experts (name unique, `applies_to`
  wine|whisky|both, `scale` 100|20, publication), one score per vintage × expert (+ `score_text` as written, e.g. "95-97",
  note, `added_by`). Anyone can add an expert from the rating sheet (search with suggestions → "Add … as a new expert").
  The wine page shows My rating + the top 3 expert scores (best first, score/scale), the rest behind "Show N more".
  All via `vintages.php` (`action=note|experts|my_rating|expert_rating|expert_rating_delete`).
- `cellar_watchlist` — wines followed in shops, owned or not: `vintage_id` NULL = any vintage, optional
  `target_price` (DKK/bottle) + note, and what the last check noticed (`flags`, `last_offer_count`,
  `latest_vintage_seen`).

Auth:
- Logins use the **shared `users` table** (same credentials as investtracker), but sessions
  live in `cellar_sessions` (SHA-256 of a bearer token, 180 days). We deliberately do NOT
  touch `users.api_token` — investtracker rotates it on login, so sharing it would log you out
  of one app when you log into the other.
- **Only active `cellar_members` can log in.** A `users` row alone is not enough, because investtracker
  lets any `users` row log in and doesn't filter portfolios by user. So friends who sign up get a `users` row
  with `password_hash = '!cellar-only'` (password_verify is always false → it opens nothing else) and their
  real password in `cellar_members.password_hash`. NULL there = use `users.password_hash` (Peter's account).
  A password reset only ever writes `cellar_members.password_hash`, never investtracker's password.
  The first migration run made everyone with cellar data a member, plus `CELLAR_ADMIN_EMAIL` (labanos@gmail.com) as admin.
  Disable someone: `UPDATE cellar_members SET status='disabled'` (their sessions stop working at once).
- **Sign-up** (`account.php`, public; the mailed one-time tokens are the authorisation): "Request access" on
  the login screen → `cellar_signups` (unconfirmed) + confirm mail (24 h) → `#/confirm` → pending + mail to
  `CELLAR_ADMIN_EMAIL` with an approve link (14 days, Reply-To = the requester) → `#/approve` → approve
  (users row + member, "you're in" mail) or reject (short polite mail). Login answers 403 with
  `reason: unconfirmed|pending` for a request that isn't through. Forgot password → `#/forgot` → reset link (1 h)
  → `#/reset` (logs out other devices, logs in). Tokens live in `cellar_tokens` (SHA-256 only). Links point to
  the app with the token after `#`, and pages act only on a button tap (mail scanners open links).
  Same-answer replies so the forms don't reveal who has an account; honeypot field; ≤5 requests/hour/IP.
- **Mail**: `php/mail_lib.php` (`send_mail()`, a tiny SMTP client, plain text) with `mail_config.php`
  rendered at deploy from org secrets **`SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`** (+ optional `SMTP_PORT`
  [465], `SMTP_SECURE` [ssl|tls|none], `MAIL_FROM` [= SMTP_USER]). Missing → sign-up/forgot answer 503,
  nothing else breaks. Local testing: `/tmp/e2e/smtp_mock.py`-style catcher with `SMTP_SECURE=none`.
- Every other endpoint calls `require_user($pdo)`; only `account.php` is public.
- **Delete account** (Apple 5.1.1(v), 2026-12-11): More → **Account & privacy** (`views/account.js`) → password →
  `POST me.php {action:'delete', password}`. One transaction deletes everything the member owns (bottles + history, notes,
  own ratings/values, watchlist, places, tastings, friendships + invites sent/addressed, tokens, OAuth grants/codes/log,
  sign-ups + their mailed links, reset links, scan log, feature overrides, sessions, member row); shared catalogue rows stay
  with `created_by`/`added_by` → NULL. A cellar-only `users` row (`'!cellar-only'`) is deleted (anonymised if another app's
  FK blocks it); a **shared login (investtracker) keeps its users row**. The last active admin gets 409. Mails the member +
  `CELLAR_ADMIN_EMAIL` when mail is set up. **New user-owned tables must be added to the list in me.php.**
- **AI consent** (Apple 5.1.2(i), third-party AI): `cellar_members.ai_consent_at`. `require_ai_consent($pdo, $user)` (lib.php)
  → 403 `{reason:'ai_consent'}` in scan.php, voice.php, label_image.php and the live look-ups in prices.php / watchlist check
  (stored prices still load). `auth.php` returns `ai_consent`. App: `src/consent.js` — the scan screen shows the explanation
  inline, Voice asks first, and `api.js` turns any `ai_consent` 403 into the consent sheet + one retry. Withdraw under
  Account & privacy. **Any new Gemini call: start with `require_ai_consent()`** and keep the consent text + privacy.html true.
- **Privacy policy**: `app/public/privacy.html` → `https://labanos.dk/cellar/app/privacy.html` (also bundled in the iOS app);
  linked from login, sign-up, the consent sheet and Account & privacy. Update it (and its date) when data handling changes.

- **Feedback** (2026-12-18): More → **Send feedback** (`views/feedback.js`, ungated) → `POST feedback.php {message, screenshot?, context}`.
  Context comes from the app: version + native build (`appBuild()` in native.js), platform, `@capacitor/device` (OS, version, make, model,
  emulator, web view — works on the web from the user agent), language, screen size, last route (`sessionStorage.cellar_last_route`, set in
  main.js). The server mails `CELLAR_ADMIN_EMAIL` (Reply-To = member) with the screenshot as an attachment (`send_mail(…, $attachments)`
  in mail_lib.php, multipart/mixed) and keeps a row in `cellar_feedback` (no screenshot). ≤10/hour per member. Listed in privacy.html and me.php.

## Fixing mistakes (wine page)
- **Edit wine** (`views/editwine.js` → `wineSheet`, "About this wine" → Edit): typo fixes to the *shared* catalogue row
  (`PUT wines.php`). The sheet says how many other users own the wine (`others` from `GET wines.php?id`). Renaming the
  producer reuses an existing producer with that exact name. If producer + name now match another wine, the PUT answers
  **409 `{id}`** (nothing saved) and the app offers to move your bottles there. A different **vintage year** is never an
  edit of the shared vintage row — it moves only your bottles.
- **Picked the wrong wine?** (`moveSheet`, link at the bottom of the wine page): `POST bottles.php?action=move
  {from_vintage_id, to_vintage_id | to_wine_id [+ vintage]}` moves *all* your bottles of that vintage (history too), your
  note (appended if the target has one) and rating (kept if the target is already rated). Spirits keep their release fields.
  Catalogue rows are left alone, so other users are unaffected; orphans can be swept later (TODO).

## Languages (flag `language`, 2026-12-18)
- App text is **English in the code and English is the key**: `t('Save')`, `t('Logged in as {email}', { email })`,
  `tn(n, '{n} bottle', '{n} bottles')` from `app/src/i18n.js`. Danish lives in `app/src/i18n/da.js` (key → Danish, grouped by
  screen). A missing key shows in English, so nothing breaks — but **add the Danish for every new string in the same change**.
  Call `t()` when drawing, never at module level (keep constant lists in English and translate where they're shown; `wine.js`
  rebuilds `STYLES`/`SIZES`/`SPIRIT_SIZES` via `onLangChange`). Dates/numbers: `locale()` (da-DK / en-GB). Money stays da-DK.
- Which language: `cellar_members.language` ('da' | 'en' | NULL = automatic) set under **More → Language** (`me.php
  {action:'language'}`), returned by `auth.php`; automatic = first of `navigator.languages` we have, else English. Flag off → English.
  Logged out (login, sign-up …) → the language last used on that device (`localStorage.cellar_lang`), else English.
  `render()` calls `refreshLang()`, so a login, a flag change or a new choice redraws in the new language.
- Server messages stay English; `api.js` passes `data.error` through `t()`, so common ones have Danish in da.js ("server" group).
  Watchlist flag texts are matched and translated in `views/watchlist.js`. Not translated yet: mails, Gemini's own sentences,
  region names on the maps (country names are). iOS: `CFBundleLocalizations` [en, da] in Info.plist, otherwise the web view
  always reports English.

## Feature flags
- New things ship **dark** and are switched on per user, for admins, or for everyone — so testers don't see
  half-built work (`whisky` and `mcp` are the live flags; `insights`, `notes`, `ratings` were retired 2026-12-01; `region_maps`, `friends`, `value` on 2026-12-09 — those three are in `RETIRED_FEATURES`, always on, and their leftover checks in the code can be dropped when that code is touched). `php/feature_lib.php` has the list (`FEATURES`, key → description);
  **add a key there before using it**. State lives in `cellar_features` (`rollout` off|admins|everyone + optional
  `min_app_version`; no row = off) and `cellar_feature_users` (per-user on/off that wins over the rollout).
- Rules: app older than `min_app_version` (or no version sent) → off, even with an override; else the user
  override; else the rollout.
- PHP: `feature_on($pdo, $user, 'key')`, `require_feature(...)` (404). App: `has('key')` from `src/features.js`.
  `auth.php` returns `features` (keys that are on) + `is_admin`; the app keeps them in the session and refreshes
  on start and when it comes back to the foreground (≤ every 5 min).
- The app sends `X-App-Version` = `app/package.json` version (Vite define `__APP_VERSION__`). **Bump it** when a
  release needs a flag gated by version (matters once App Store builds exist; the web app is always current).
- Switch flags in the app: **More → Features** (admins only) or `features.php`. Gate the UI *and* any new
  write paths; additive DB columns can ship ungated. Retire a flag by moving its key from `FEATURES` to `RETIRED_FEATURES` (on for everyone,
  off the admin screen), then make the code unconditional as you go.

Schema lives in `php/db_migrate.php` (idempotent `CREATE TABLE IF NOT EXISTS`; later
changes as guarded `ALTER`s in try/catch, like di).

## Endpoints (see header comment in each file)
`auth.php` · `account.php` · `wines.php` · `vintages.php` · `bottles.php` · `locations.php` · `scan.php` · `prices.php` · `watchlist.php` · `voice.php` · `label_image.php` · `photo.php` · `features.php` · `friends.php` · `shared.php` · `value.php` · `mcp.php` · `tokens.php` · `oauth_meta.php` · `oauth_register.php` · `oauth_authorize.php` · `oauth_token.php` · `oauth_revoke.php` · `me.php` · `feedback.php`

## Label scanning
- App `#/scan`: phone camera via `<input capture>` → `src/photo.js` shrinks to 1456 px JPEG on the
  device → `scan.php` → **Gemini** (`gemini-3.8-flash`, thinking LOW, JSON output — see "Gemini output mode"
  below) → normalised fields + up to 3
  catalogue matches (fuzzy on producer + wine name) → user confirms → normal wines/bottles endpoints.
- Saving only **fills gaps** on the vintage (window, label photo, ABV) — never overwrites.
- Photos are stored in `cellar/uploads/labels/<sha1>.<ext>` on the server (not in the repo).
- Key: org-level secret **`GEMINI_API_KEY`**, rendered into `php/ai_config.php` at deploy
  (model name is set there too). Missing key → scan.php answers 503 "not set up"; nothing else breaks.
- Local testing: `/tmp/e2e/mock_gemini.py`-style mock + `GEMINI_API_BASE` pointed at it.
- **Search** (Add screen): local catalogue search as you type, plus "Look up “…”" (or Enter) which sends the
  text to `scan.php {text}` → Gemini + `google_search` identifies the wine and also picks out qty, price
  (per bottle / for all), currency and shop → same confirm screen as a photo (`lookUp()` in scan.js).
- **Voice assistant**: *Voice* tab (mic, second in the tab bar) → `src/assistant.js` (bottom sheet). It **records**
  (`src/voice.js`: getUserMedia + MediaRecorder, level ring + clock, no live transcript, no stop-on-silence;
  tap to stop, 60 s cap) and converts to 16 kHz mono WAV in the browser (falls back to webm/m4a) →
  `voice.php {audio, mime}` → Gemini **listens to the audio itself** together with a compact list of the
  user's cellar (vintage ids, names, counts, windows), so accented Italian/French/Spanish
  names map to the real spellings. Returns `heard` (clean transcript, editable in the sheet → re-run as
  `{text}`) and actions: add / remove (drank, gifted, sold, lost + note) / find / unknown. Server
  checks every id against the user's cellar. One **review card per action**; nothing changes until a card
  is confirmed. Add hands off to `lookUp()`; find is read-only. A text box works everywhere too.
- **Label pictures** (`php/label_lib.php`): `cellar_vintages.label_image_url` + `label_image_credit`
  (page it came from; NULL = your own photo). Own photos: `photo.php` (or a scan) → `uploads/labels/`.
  Linked pictures for wines you can't photograph yet (closed cases): `label_image.php` asks Gemini +
  `google_search` for the producer's product page and shop pages (+ shop URLs already in
  `cellar_market_prices`), fetches them safely (public hosts only, manual redirects, byte/time caps),
  reads schema.org Product image / og:image, probes sizes and prefers tall bottle shots from the producer.
  If that finds nothing it tries the pages the search actually visited (grounding redirect links — the
  model's own URLs are sometimes slightly wrong), then a second, shop-worded search. Gemini errors are soft
  (`gemini_json(..., $soft = true)`) and give `{image_url: null}`; the app offers "Try again".
  **Linked, never copied**: the app loads it from the source with `referrerpolicy=no-referrer`, shows the
  source host as a credit, hides it quietly if it breaks, and your own photo replaces it. Offered in the
  confirm screen of search/voice adds and via "Find a picture online" on the wine page. Before an App Store
  release: show only own photos (or producer media-kit images) to other users.
- Gemini calls go through `php/gemini_lib.php` (`gemini_json()`; output mode below).
- **Gemini output mode — currently plain JSON, not strict (since 2026-12-01).** `GEMINI_STRUCTURED = false` in
  gemini_lib.php: the schema is written into the prompt and the request uses JSON mode
  (`responseMimeType: application/json`, no schema); with `google_search` that's refused, so it falls back to free
  text (remembered in `uploads/gemini_cfg.json`). The answer is parsed and normalised as before, but the model is
  no longer *forced* to follow the schema. Strict mode (`responseFormat`, falling back to `responseJsonSchema`) is
  still in the code behind the flag.
  Why: on 2026-12-01 evening lookups timed out (85 s). A tiny fixed test prompt took 17–23 s in strict mode vs
  2–4 s plain, on our key. Cause not established: the account hit its spend cap that afternoon (credits added
  15:44, moved to Tier 2), and the 429 retries (5 s + 12 s) also slowed scans while capped.
  **Revisit:** run `GET features.php?action=gemini&gen=1` (admin, < 1 øre; times plain / responseFormat /
  jsonSchema / jsonMode). When strict is about as fast as plain, set `GEMINI_STRUCTURED = true` and update this note.
- Scan timing: `scan.php` returns `timing` (phase ms, Gemini calls + HTTP codes, retry wait, tokens, mode) and a
  `Server-Timing` header; also in the PHP error log as `scan timing:`. Errors now say timeout (N s) vs HTTP code.
- Scan screen (whisky flag on): **Wine | Whisky** switch → `scan.php {image, kind}` asks only for that kind's
  fields; if the label turns out to be the other kind the confirm screen offers "Read it again as …".

## Prices
- Purchase price is optional and stored **per bottle**; the forms let you type the total for all
  bottles ("For all") and divide it (`app/src/price.js`).
- Retail prices: `prices.php` asks Gemini with the **`google_search` tool** for current shop offers
  (Danish first, then EU), keeps only offers on sites the search actually visited (grounding
  metadata), and stores one row per shop per day in `cellar_market_prices` (cached per day; "Check
  again" forces a refresh and only replaces today's rows if something was found).
- Everything is shown in **DKK**: foreign offers and purchase prices are converted with ECB daily
  reference rates (`fx_rates()` in price_lib.php, cached a day in `uploads/fx.json`, 1-hour back-off if
  the ECB is unreachable). No per-user currency yet.
- Vintage page "Price" block: you paid vs. typical shop price, shop list collapsed by default, earlier checks.
- Lookup code is shared in `php/price_lib.php` (`find_offers()`, `store_offers()`, `price_report()`, FX).

## Cellar value
- `cellar_valuations` = one **estimate** per vintage + size, in DKK per bottle: `value`, `low`, `high`, `method`
  (retail | retail_other_vintage | auction | comparable), `confidence` (high|medium|low), one-line `basis`, `sources`
  (URLs joined by ` | `), `valued_on`. Shared catalogue data like `cellar_market_prices`, but kept apart so real shop offers
  and estimates never mix. Created by `value_migrate()` in `php/value_lib.php` (like the friends tables, not in db_migrate.php).
- **How a bottle's value is picked** (`vintage_values()` in value_lib.php): the newer of (1) the latest shop check in
  `cellar_market_prices` (median of that day's *shop* offers; auction rows only when no shop had it) and (2) the stored
  estimate; shop wins a tie; a shop check older than `SHOP_MAX_DAYS` (365) loses to any estimate. Neither: what you paid
  (`paid`, low confidence); else unvalued. For sold-out whisky the "shop" median is often a rare-whisky dealer's asking price,
  well above auction results. Peter chose to keep that (replacement cost, "for fun"); preferring auction results for spirits
  is a small change in `vintage_values()` if ever wanted.
- `cellar_value()` sums a user's in-cellar bottles (all / wine / spirit) with a low–high range and a split by method.
- `value.php`: GET (my cellar: totals + rows) · GET `?vintage_id&size_ml` (one, + `mine`) · POST `{mine:1,…}` my value ·
  POST an estimate / `{delete:1}` (admins).
- App (`app/src/value.js` + `value.css`): value card on Insights under the bottle count (own cellar only, not in Friends mode;
  "What it rests on" breakdown folded by default), a "Value ≈ … · method · confidence" line under the wine page's Price block
  (basis + source links folded), and **Value, highest/lowest first** sorts on the Cellar list (per bottle, unvalued last;
  each row shows its value while sorted that way).
- **My value** (private, like my rating): `cellar_my_values` (user × vintage × size: `value`, optional `low`/`high`, `note`).
  Wine page value line → "Set your value" / Edit (`valueSheet()` in value.js) → `POST value.php {mine: 1, …}`; "Remove my value"
  → `{mine: 1, delete: 1}`. For that user it **always wins** (method `mine`, "Your own value" in the breakdown) in the total,
  the sorts and the wine page, which still shows the shared value under it as "Estimate" (`value.shared`). Other users never
  see it. Researched/shared estimates stay curated: writing `cellar_valuations` via value.php is **admin-only**.
  (For a few hours on 2026-12-03 hand-set values were shared rows with method `manual`; none were saved, the ENUM value stays.)
- **Estimates are researched by Claude with web searches (no Gemini spend)**, written as a CSV for Peter, then inserted with
  `INSERT … ON DUPLICATE KEY UPDATE`. First run 2026-12-03: all of Peter's wine and Kasia's whisky. Rows with no live source
  say "Not looked up: …" in `basis` and are low confidence. Magnums were valued at 2.2× the 75 cl estimate. New bottles get a
  value once "Check prices" runs (Gemini) or Claude adds an estimate.

## Navigation & watchlist
- Tab bar: Cellar · Voice · **camera** (big centre button → `#/scan`, the main way to add; lit on the Add screens) · **Watchlist** · **More**
  (More holds Drunk, Features for admins, app version and log out). Add by name: "Search or speak instead" on the scan screen, or + on the Cellar tab.
- **Cellar insights** (`#/insights`, `views/insights.js`): icon button next to the bottle count on the Cellar tab. Bottle counts
  split by type/country/region/grapes/drinking window (wine) and region/country/distillery/type/age/bottling (whisky);
  "Not set" rows open the cellar filtered to bottles missing that field (`filterCellar({missing})`).
- Watch from the wine page (☆ Watch, this vintage or any vintage), from the scan/look-up confirm screen
  ("Watch instead"), or from the Watchlist's + (look-up in watch mode: `lookUp(text, { watch: true })`).
- **Manual refresh only** for now: "Check prices" runs `watchlist.php?action=check` one entry at a time
  (once a day per entry unless `force`). Any-vintage entries search all vintages and file offers under
  the right vintage (created in the catalogue if new).
- Flags: 🎯 at/under target (worked out live) · 📉 ≥10% under the usual price (median of earlier daily
  lows; fixed `DROP_SHARE`) · 🛒 back in shops / a shop not seen before · 🆕 newer vintage than seen before
  (any-vintage entries; first check sets the baseline). Removing is manual (Stop watching).
- Next: weekly scheduled check + email/push.

## Region maps
- `#/map` → countries, `#/map/fr` → France's wine regions, `#/map/fr/burgundy` → its sub-regions (`views/map.js`).
  Opened from a "Map" button on Insights and from More. Wine only for now (whisky regions = later toggle).
- Each area is shaded by bottles (5-step garnet scale, relative to the largest area on that map) with a count badge;
  tapping an area with its own map opens it, otherwise it lists those bottles (cellar rows) under the map. A list under
  the map names every area (tiny shapes, accessibility); areas without bottles fold away. "No region set" /
  "…, no sub-region" catch what can't be placed.
- **Maps are generated, not committed**: `tools/maps/regions.py` (definitions: regions = départements/provinces,
  sub-regions = communes by name / whole units / rough lon-lat polygon) → `build.py` (shapely + mapshaper) →
  `app/public/maps/{cc}.svg`, `{cc}/{region}.svg`, `manifest.json` (names, aliases, label points). `deploy-app.yml`
  runs fetch.py + build.py before `vite build`; source data is pinned to fixed commits (reproducible). See tools/maps/README.md.
- Placing a wine: `app/src/regions.js` matches the free-text origin fields against manifest aliases (accents/case and
  DOC/AOC words ignored, alias = prefix, longest wins): sub-region from subregion → appellation → region, else region.
  Add aliases in regions.py when the data spells a place differently. `bottles.php` list now includes `w.subregion`.
- SVGs are our own static files: parsed with DOMParser and adopted (no innerHTML). Labels/badges are drawn by the app
  (12 px at any width, greedy collision skip).

## Friends
- **Mutual, read-only** sharing of cellars. `cellar_friends` = one row per pair (`user_a < user_b`); helpers in
  `php/friend_lib.php` (`friend_ids`, `are_friends`, `add_friendship`), which also creates the friends tables
  (`friends_migrate()`, not in db_migrate.php). Either side can remove it; access ends at once.
- **Invites** (`friends.php`, `cellar_friend_invites`, SHA-256 tokens, single use, 30 days, ≤20/day per user):
  by **email** (same "ok" answer whatever the address, so it never reveals who has an account; a member gets an accept
  link, anyone else a *Request access* link + the accept link; mailed invites also show under *Invites for you* in the
  app once the email belongs to a member) or as a **link** (`email` NULL) to paste anywhere — `navigator.share` /
  clipboard. Link → `#/friend?t=…` (`friendAcceptView`); logged out → login screen with a note, then back to the invite.
  Nothing happens until Accept/Decline is tapped.
- **What friends see** (`shared.php`, its own SELECT so new bottle columns can't leak): wine, vintage, size, count,
  drinking window, expert scores. Purchase price only with `cellar_members.share_prices`, own rating only with
  `share_ratings` (both off by default, toggled on the Friends page). Never notes, shops, dates, places or history.
- **UI**: More → Friends (`views/friends.js`); Cellar tab **Mine | Friends** switch → combined list grouped by vintage+size
  with "You ×2 · Anders ×3", *Whose cellars* chips (pick who's coming), *Ready to drink* (ready/peak/soon/past; whisky
  always), sort incl. *Expert score*. Wine page: *In friends' cellars* block.
- **Insights and region maps follow the switch**: `cellarRows()` in `views/cellar.js` gives my cellar, or in Friends mode the
  combined rows of the picked cellars (`who` = "You and Anders", shown as "Together: …"). Insights rows open the
  Friends list filtered (kind / missing / search), with an insights icon next to the count there too.

## AI assistants / MCP (flag `mcp`)
- `php/mcp.php` is an **MCP server** (Streamable HTTP, *stateless*: every POST gets a plain JSON answer, no SSE stream,
  no `Mcp-Session-Id`; GET/DELETE → 405) so a user's own assistant can use their cellar. JSON-RPC: `initialize`
  (protocol 2025-11-25 … 2024-11-05, echoes the client's if supported), `ping`, `tools/list`, `tools/call`; notifications → 202;
  batches answered as arrays. Tools live in `php/mcp_lib.php` (`mcp_tools()` = definitions, `mcp_call()` = dispatch):
  read — `search_cellar` (words must all match; `drink` = hold|ready|peak|soon|past|unknown|drinkable), `get_wine`,
  `cellar_overview`, `drinking_history`, `search_catalogue`, `list_watchlist`; write — `add_bottles` (vintage_id | wine_id+vintage |
  producer+wine_name, reuses an existing producer+name, fills window/ABV gaps only, window_source 'AI assistant'),
  `remove_bottles`, `delete_bottles`, `set_note` (appends by default), `set_rating`, `watch_wine`. Whisky fields/kind only
  with the `whisky` flag. Answers are compact JSON text (nulls dropped) to save the assistant's context.
- **Tools added in `mcp.php` itself** (2026-12-10; they wrap `mcp_tools()`/`mcp_call()` via `mcp_all_tools()`/`mcp_all_call()`
  at the end of mcp.php — top-level `const`s used by them must sit at the *top* of the file, the script exits before the end):
  - **Expert scores** (shared): `list_experts` (read) and `set_expert_scores {vintage_id, scores[]}`; `add_bottles` also takes
    `expert_scores[]` so scores on an invoice/shop page go in with the bottles. A score item = `expert` | `expert_id`, `score`
    (number, or "95-97" / "17.5+" → midpoint/number + `score_text` as written; null deletes), `note`. Matching (`mcp_find_expert()`):
    exact name (case/accents ignored) → `MCP_EXPERT_ABBR` (RP/WA, JS, WS, WE, JD …) → a unique part of the name or publication,
    where an organisation-level row ("Decanter") beats a person writing for it ("Aldo Fiordelli (Decanter)"). Ambiguous → 409 with
    candidates; unknown → 404 with close names; a new expert only with `new_expert: true`. All scores are checked
    (`mcp_plan_scores()`) before anything is written, so a bad score adds no bottles either.
  - **Label pictures**: assistants can see a chat photo but can't pass its bytes to a tool. `set_label_picture {vintage_id, image_url?,
    page_url?}` links a picture like "Find a picture online" (linked not copied, page as credit, `probe_image`/`best_label_image`,
    ≥200 px, no Gemini) and never replaces the user's own photo. `photo_upload_link {vintage_id}` → `…/app/#/v/N?photo=1`; the app
    (`src/photolink.js`, hooked in `main.js`) opens the wine with an "Add your photo" sheet (camera roll or camera, existing
    photo.php upload), drops `?photo=1` from the address, and returns to the wine after a login. `add_bottles` takes
    `picture_url`/`picture_page` (gap only; a picture problem never undoes the add).
  - **Drinking window**: `set_drinking_window {vintage_id, drink_from, drink_until, peak_from, peak_until, source, clear}` replaces the
    whole window (source default 'AI assistant'; answer includes `was`). Checks: years 1900–2150, from ≤ until, peak inside the window,
    not ending before the vintage, not for whisky. `add_bottles` takes `peak_from`/`peak_until` (gap only, like drink_from/until).
- `fail()` in lib.php **throws `ApiError`** when `$GLOBALS['cellar_throw']` is set (only mcp.php sets it), so the shared
  helpers (`ensure_vintage`, `resolve_producer` …) become tool errors (`isError: true`) instead of ending the request.
- **Auth = access tokens**, not app sessions: `cellar_api_tokens` (SHA-256, `cellar_` prefix, name, last 4 chars, last used,
  `revoked_at`; ≤10 live per user; created by `mcp_migrate()`). They open **only** mcp.php; app sessions are refused there.
  Made/revoked in the app under **More → AI assistants** (`views/assistants.js`, `tokens.php`, needs an app session), which
  shows the token once with paste-ready setup for Claude Code, mcp.json tools and Claude Desktop (via `mcp-remote`).
  Disabled members and revoked tokens get 401 at once; flag off → 403.
- **OAuth 2.1 sign-in** (`php/oauth_lib.php` + `oauth_meta.php`, `oauth_register.php`, `oauth_authorize.php`, `oauth_token.php`) so
  ChatGPT (developer mode), the Claude apps (custom connectors) and other MCP clients connect with a Cellar login, no token to paste.
  - mcp.php's 401: `WWW-Authenticate: Bearer resource_metadata="…/oauth_meta.php?doc=resource", scope="cellar"`.
    Issuer = `https://labanos.dk/cellar` (exact string; `CELLAR_BASE_URL` env overrides it for local tests), resource =
    `…/cellar/mcp.php`, one scope `cellar`. AS metadata at `oauth_meta.php?doc=as`, and via rewrites at
    `labanos.dk/.well-known/{oauth-authorization-server,openid-configuration}/cellar` + `…/oauth-protected-resource/cellar/mcp.php`
    (php/wellknown/*.htaccess, put into the site root's `.well-known/<name>/` by deploy-php.yml on one.com and by docker/Dockerfile in the container)
    and `/cellar/.well-known/*` (php/.htaccess). The deploy run reports each URL as a notice/warning.
  - Clients: **CIMD** (`client_id` = https URL of a metadata document, fetched with `safe_fetch`, cached a day; must allow
    auth method `none`) — ChatGPT's default — or **DCR** (`dcr_…`; `none` = public + PKCE, or `client_secret_post|basic` with a
    `cellarcs_…` secret; ≤20/h/IP; https redirect URIs or http loopback, loopback port may vary). `cellar_oauth_clients`.
  - Authorize page: PHP-rendered HTML (CSP with nonce, no framing). Shows the app name + the host it returns to, then login
    (email/password, same rules as auth.php) or "Continue as …" using the app's session from localStorage (same origin).
    Needs the `mcp` flag. PKCE S256 only; bad client/redirect is shown, never redirected; every answer back carries
    `state` + `iss` (RFC 9207 → ChatGPT uses its stable redirect URI). Codes: `cellar_oauth_codes`, 10 min, single use.
  - Token endpoint: `authorization_code` / `refresh_token`; a consent is a **grant** (`cellar_oauth_grants`); access tokens are
    `cellar_api_tokens` rows with `grant_id` + `expires_at` (24 h) so mcp.php checks them like hand-made ones (and drops them
    when the grant is revoked); refresh tokens (`cellarrt_…`), 180 days sliding: **rotated for public clients**, kept as-is for
    confidential ones (Gemini's "persistent linking" drops the connection if it changes). Re-connecting the same app (same
    client, or same name + redirect URI) replaces the old grant. `oauth_revoke.php` (RFC 7009, in the metadata) ends the
    whole connection for any of its tokens — Gemini calls it on unlink.
  - Clients: **Claude web and Gemini tested live 2026-12-09** (Gemini custom apps work from Denmark on a personal account,
    although Google lists them as US-only). Gemini = DCR with a secret, redirect `oauth-redirect.googleusercontent.com/r/…`, asks
    for `openid profile email` — ignored, we grant `cellar`; finds the AS metadata at `/cellar/.well-known/oauth-authorization-server`.
    ChatGPT (CIMD by default, DCR optional) needs a paid plan — not tested yet.
  - App: More → AI assistants lists **Connected apps** (Disconnect = `DELETE tokens.php?app=N`) and how to add Cellar in ChatGPT
    and Claude. `cellar_oauth_log` (30 days) records register/authorize/token events and failures — read it when a client
    can't connect (no secrets stored).
- Local test: the official Python SDK (`pip install mcp`; `streamable_http_client` + an httpx2 client with the bearer header,
  or `OAuthClientProvider` for the whole OAuth flow — discovery, DCR, PKCE, iss check). `php -S` needs `PHP_CLI_SERVER_WORKERS=4`
  for CIMD (the server fetches from itself) and a router that mimics the .htaccess rewrites; define `CELLAR_TEST_ALLOW_LOCAL`
  to allow http://127.0.0.1 client metadata URLs.

## Database — how I (Claude) work with it
- Live data: Cloud SQL `cellar_prod` (app password from Secret Manager at runtime). Never commit credentials.
- My ad-hoc access: the platform's `claude-sql` service (`https://claude-sql-nqmkadep6q-ew.a.run.app/`, body
  `{"db": "cellar_prod", "sql": …, "params": […]}`, MySQL user `claude`, token in Secret Manager `claude-sql-token`).
  The older `labanos-db` tool / `labanos.dk/sql.php` reads the **frozen one.com copy** — don't trust it for Cellar data.
- SELECT freely. INSERT/UPDATE/DELETE: show a SELECT preview + exact statement and wait
  for an explicit "yes". DROP/ALTER/TRUNCATE/GRANT: never from chat — migration + PR.

## Working agreements
- Branch `claude/<topic>` from `main`, small PRs. Peter prefers Claude merges once done.
- Out-of-scope findings → GitHub issue. Keep `TODO.md` current.
- Local testing: MariaDB + `php -S` with a copy of the prod `users` table, the app built with
  `VITE_API_BASE=http://127.0.0.1:8099`, and Playwright (playwright-core + system Chrome) at a
  390×844 mobile viewport for end-to-end runs and screenshots.
