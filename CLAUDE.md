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
  `php/`. **Add new endpoints to that list.** The repo's `db_connect.php` only has
  placeholders; the workflow fills them from the org-level **`ONE_COM_DB_HOST/_NAME/_USER/_PASS`**
  secrets on the runner and uploads it with the rest — nothing is done by hand and credentials are
  never committed. (The older org `DB_*` secrets belong to di's migrate.yml and don't work from PHP.)
  After upload a **smoke test** expects `401` from `auth.php`; otherwise it restores the previous
  `db_connect.php` from the backup and fails the run. SFTP uses the org-level `SFTP_*` secrets.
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
- App credentials come from the `ONE_COM_DB_*` secrets at deploy (see Deploy). Never commit them.
- SELECT freely. INSERT/UPDATE/DELETE: show a SELECT preview + exact statement and wait
  for an explicit "yes". DROP/ALTER/TRUNCATE/GRANT: never from chat — migration + PR.

## Working agreements
- Branch `claude/<topic>` from `main`, small PRs. Peter prefers Claude merges once done.
- Out-of-scope findings → GitHub issue. Keep `TODO.md` current.
- Local testing: MariaDB + `php -S` with a copy of the prod `users` table works well.
