# CLAUDE.md — Cellar

Personal wine cellar tracker (whisky later). Same "labanos.dk framework" as
`di` and `investtracker`: static vanilla-JS frontend (GitHub Pages, not built yet)
+ self-contained PHP endpoints on `labanos.dk/cellar` + the shared MySQL schema.

## Stack
- **Backend:** PHP under `php/`. Every endpoint `require_once`s `lib.php`, which sets
  JSON + CORS headers, connects (`db_connect.php`), runs `run_migrations()` and provides
  helpers (`require_user`, `fail`, `out`, `body`, `method`, `pick`, `update_row`).
- **Database:** shared labanos.dk MySQL (one schema with di / investtracker / fitness_buddy).
  **Every table this app owns is prefixed `cellar_`.**
- **Frontend:** not started. Plan: plain HTML/JS at repo root, no bundler (same as di).
- **Default branch:** `main`.
- **Deploy:** `.github/workflows/deploy-php.yml` uploads the files in `DEPLOY_FILES` to
  one.com `webroots/www/cellar` (= `https://labanos.dk/cellar/`) on pushes to `main` touching
  `php/`. **Add new endpoints to that list.** The repo's `db_connect.php` is a template
  (host hardcoded `localhost`, name/user/pass as placeholders). After upload, the workflow runs
  `deploy/render_db_connect.sh` **on the server**, which copies the `DB_NAME/DB_USER/DB_PASS`
  define() lines verbatim from di's live `www/di/db_connect.php`. So DB credentials are in no
  repo and no GitHub secret, and nothing is done by hand. (The org `DB_*` secrets did not match
  what PHP uses — 1045 — and `DB_HOST` there is the SSH-side address for di's migrate.yml.)
  Only the org-level `SFTP_*` secrets are used. Live backups: `~/cellar-backups/<timestamp>/` (chmod 700).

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

User data (owned by `users.id`, always filtered by the session user):
- `cellar_locations` — fridge, rack, off-site storage
- `cellar_bottles` — **one row per physical bottle**: vintage, size, location/position,
  purchase price/currency/date/vendor, `status` (in_cellar, consumed, gifted, sold, lost).
  Taking a bottle out sets status + `removed_at` — rows are kept as history.
- `cellar_tastings` — personal notes/ratings (100-pt), optionally tied to a bottle. No endpoint yet.

Auth:
- Logins use the **shared `users` table** (same credentials as investtracker), but sessions
  live in `cellar_sessions` (SHA-256 of a bearer token, 180 days). We deliberately do NOT
  touch `users.api_token` — investtracker rotates it on login, so sharing it would log you out
  of one app when you log into the other.
- Every endpoint calls `require_user($pdo)`; nothing is public.

Schema lives in `php/db_migrate.php` (idempotent `CREATE TABLE IF NOT EXISTS`; later
changes as guarded `ALTER`s in try/catch, like di).

## Endpoints (see header comment in each file)
`auth.php` · `wines.php` · `vintages.php` · `bottles.php` · `locations.php`

## Database — how I (Claude) work with it
- App credentials come from di's live config at deploy (see Deploy). Never commit them.
- SELECT freely. INSERT/UPDATE/DELETE: show a SELECT preview + exact statement and wait
  for an explicit "yes". DROP/ALTER/TRUNCATE/GRANT: never from chat — migration + PR.

## Working agreements
- Branch `claude/<topic>` from `main`, small PRs. Peter prefers Claude merges once done.
- Out-of-scope findings → GitHub issue. Keep `TODO.md` current.
- Local testing: MariaDB + `php -S` with a copy of the prod `users` table works well.
