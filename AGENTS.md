# GTL Weather App (`gtlwoodworking.com.au/weather/`)

Personal weather dashboard for **72 Broad Gully Road** (Diamond Creek, Melbourne, Australia) powered by an Ecowitt weather station and hosted privately at `https://www.gtlwoodworking.com.au/weather/`.

## Architecture (Zero-Build Production App)

- **`web/index.html`** — Main 4D Time-Machine Thermal House dashboard (desktop + zero-scroll mobile).
- **`web/weather-engine.js`** — Ecowitt API client, metric conversions (`km/h`, `hPa`), Hailwood-Horrobin woodshop EMC calculator, cool-change advisor, pressure trend, time-machine snapshots, and interval table helpers.
- **`web/manifest.webmanifest` & `web/favicon.svg`** — PWA Home-Screen support.
- **`public/api/ecowitt.php`** — Server-side PHP 8.2 proxy on VentraIP. Reads real Ecowitt credentials and `share_keys` from `/home/timeless/weather_config.php` (outside `public_html`). Validates `X-Weather-Key` via `hash_equals()` and allowlists only `list`, `info`, `history`, `real_time`.
- **`public/.htaccess`** — Sets `Options -Indexes`, `X-Robots-Tag: noindex, nofollow, noarchive`, and `Referrer-Policy: no-referrer`.
- **Legacy Angular source (`src/`)** — Historical only; live production deploys directly from `web/` and `public/`.

## Property Layout & Sensor Mapping

Always preserve this exact property layout in the 4D Thermal Cutaway SVG:
- **Outdoor (`outdoor`)** — Yard weather station (Temperature, Feels Like, Dew Point, RH, Wind, Solar/UV, Barometer, Rainfall).
- **Office (`temp_and_humidity_ch2`)** — Standalone ~10 m² studio pod outside the house (left side, **pitched gable roof**).
- **Main House (center, clean pitched roof — no roof mast/steeple):**
  - Ground floor (same level): **Living Room** (`indoor`) + **Bedroom** (`temp_and_humidity_ch5`).
  - Lower level directly below: **Dungeon** (`temp_and_humidity_ch3`) + **Subfloor** (`temp_and_humidity_ch4`).
- **Woodshop Shed (`temp_and_humidity_ch1`)** — Detached ~35 m² workshop (right side, pitched gable roof, proportionally ~3× larger than the 10 m² Office, displays live **Timber EMC %**).

## UX & Standing Rules

- **Zero-scroll mobile home screen:** Keep the mobile `4D House` tab fitting cleanly inside a single `390×844` (`100dvh`) viewport with no vertical scrolling.
- **Exact tabular history:** Keep the always-accessible Exact Historical Table (`1h`, `30m`, `15m`, `5m` intervals; `°C`, `%`, `Both` columns) with click-to-time-travel rows so Gerard can read exact past temps without hovering a chart.
- **Zero-friction private access:** Visitors open the private `?key=...` link with no login prompt; the key persists in `localStorage` so bookmarks and Add-to-Home-Screen keep working.
- **Security & privacy:** Never commit secrets, Ecowitt keys, share keys, or `.env` files to Git. Keep `noindex, nofollow` and `no-referrer` headers intact.

## Deployment

- **Direct-push preference:** When Gerard requests a tweak (including from mobile via Antigravity Remote), commit and push directly to `master` — no Pull Request is required.
- Pushing to `master` automatically deploys `web/` and `public/` to `https://www.gtlwoodworking.com.au/weather/` via `.github/workflows/deploy.yml` (IPv4-only Python FTPS via `deploy@gtlwoodworking.com.au` into `/weather/`).
- From WSL on Gerard's PC, `npm run deploy` (`bash deploy/deploy.sh`) also deploys directly over SSH/rsync.
