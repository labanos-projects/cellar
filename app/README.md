# Cellar app (frontend)

Plain JavaScript (ES modules) + Vite. No UI framework. Live at
`https://labanos.dk/cellar/app/`, deployed by `.github/workflows/deploy-app.yml`
on every push to `main` that touches `app/`.

```sh
npm install
npm run dev                                         # talks to the live API
VITE_API_BASE=http://127.0.0.1:8099 npm run dev     # or a local `php -S` API
npm run build                                       # → dist/
```

## Built to be wrapped by Capacitor later

The app is already shaped the way Capacitor wants it, so wrapping it is additive:

| Requirement                                   | How it's handled here |
|-----------------------------------------------|-----------------------|
| Static build in one folder                    | `vite build` → `dist/` (this becomes `webDir`) |
| Works from `capacitor://localhost`            | `base: './'` (relative assets), **hash routing** (`#/v/12`) |
| API reachable from a non-web origin           | Absolute `API_BASE` (`src/api.js`), bearer token (no cookies), API sends `Access-Control-Allow-Origin: *` |
| Native look on notched phones                 | `viewport-fit=cover` + `env(safe-area-inset-*)`, bottom tab bar |
| Native-feeling sheets                         | `<dialog>`-based bottom sheets (`src/sheet.js`) |

When it's time:

```sh
npm i @capacitor/core @capacitor/cli @capacitor/ios @capacitor/android
npx cap init Cellar dk.labanos.cellar --web-dir dist
npm run build && npx cap add ios && npx cap add android
npx cap sync && npx cap open ios
```

Then swap web APIs for plugins where it helps: `@capacitor/camera` for label photos
(the web version already uses `<input type="file" capture="environment">`, which opens the camera),
`@capacitor/preferences` instead of `localStorage` for the session, `@capacitor/haptics`
for "Drink one". Check CORS once on a device. Both PHP and `.htaccess` currently set
`Access-Control-Allow-Origin`, which may produce a duplicated header cross-origin.

## Structure

- `src/main.js` — hash router, tab bar, session-expiry handling
- `src/api.js` — API client (PUT/DELETE sent as POST `?_method=`, works on any host)
- `src/dom.js` — `h()` element builder (text only, never innerHTML), toast, helpers
- `src/wine.js` — styles, sizes, drinking-window status and the band component
- `src/sheet.js` — bottom-sheet dialog
- `src/photo.js` — shrinks camera photos on the device before upload (EXIF-orientation safe)
- `src/views/` — `login`, `cellar` (list), `vintage` (detail), `add`, `scan`, `history`, `places`
