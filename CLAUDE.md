# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Status

Scaffolded with Vite + TypeScript (vanilla-ts template) and Three.js. Implementation follows [STEP.md](STEP.md); check it for what's done and what's next.

No LICENSE file yet — the user has deliberately deferred that decision (repo will be public). Don't add one without asking. All dependencies chosen so far are MIT/Apache-2.0, so the choice stays unconstrained.

## Dependencies of note

- **satellite.js is pinned to `6.0.2`**, not latest. Versions 7.x bundle a WASM/multi-threaded propagator whose worker build breaks Vite's production build (`Top-level await ... iife` error via `worker-import-meta-url`). 6.0.2 is the last pure-JS release and has no such issue — don't upgrade past it without re-testing `npm run build`.
- **Map rendering (`src/map.ts`) uses `world-atlas` + `d3-geo` + `topojson-client`**, not OpenStreetMap tiles. The land outlines are Natural Earth data (public domain) bundled at build time — no runtime network dependency, no OSM tile-usage-policy/attribution concerns. Keep it this way; don't switch to live OSM/Leaflet tiles without discussing licensing/ToS with the user first.
- **Own-location on the map uses `navigator.geolocation`** (device GPS), not a geocoding API. Place-name search was intentionally deferred — a geocoder (e.g. Nominatim) would need ToS/rate-limit review before adding.
- **Map land data resolution is variable/lazy** (`src/map.ts`): `world-atlas`'s 110m data (55KB, bundled statically) is used for the default world view; the 50m data (~740KB) is fetched via dynamic `import()` — a separate code-split chunk — only once the map is zoomed past `k > 3` (`ensureHighResLand()`). Don't switch the default world view to 50m/10m — that would cost every visitor the extra download even if they never zoom in.

## Bulk satellite rendering (~16,000 satellites)

`public/data/active-satellites.tle` is a **static snapshot** of CelesTrak's full "active satellites" group (~2.6MB raw TLE text, ~880KB gzipped — GitHub Pages serves gzip automatically). It is fetched same-origin at runtime by `src/bulk-satellites.ts` and parsed in yielding batches so the main thread doesn't block.

**Why a static snapshot instead of fetching CelesTrak at runtime:** confirmed by testing that CelesTrak's `gp.php?GROUP=...` bulk endpoint 403s a client IP after a handful of requests in quick succession. If every visitor's browser fetched it live, visitors sharing a network (e.g. a museum's wifi) would start getting blocked for each other. Do not switch this to a runtime `fetch()` to celestrak.org without solving that problem first (e.g. a server-side proxy — which would break the "no backend" design principle — or a much longer client-side cache).

**Daily refresh:** a TLE's accuracy decays with distance from its embedded epoch, and very old ones fail SGP4 outright (at 142 days, 615 of 16,104 did; `point-cloud.ts` hides those). So `.github/workflows/deploy.yml` runs daily at 18:17 UTC, calls `npm run update-data` (`scripts/update-tle.mjs`), then builds and deploys. The script downloads and validates CelesTrak's active group, and rewrites both `active-satellites.tle` and the TLE lines in `src/tle-data.ts`. The downloaded data is deliberately **not committed** (~900KB compressed per day would bloat history), so the copy in the repo is only a fallback and for local dev; refresh it by running `npm run update-data` locally, but not repeatedly (rate limit). If the download fails, scheduled/manual runs stop without deploying, leaving the previous day's site up; pushes fall back to the live site's TLE file, then the repo's copy. GitHub disables scheduled workflows in public repos after 60 days without repo activity; re-enable from the Actions tab.

**Rendering architecture** (this scale breaks the per-satellite-Mesh / per-marker-DOM-node approach used for the curated list):
- 3D view: all bulk satellites share one `THREE.Points` (`src/point-cloud.ts`) — a single draw call, not one Mesh per satellite.
- Map view: bulk satellites are drawn on a `<canvas>` layer (`src/map.ts`), not SVG DOM circles — thousands of DOM nodes redrawn every frame would stall the main thread.
- Only the curated/named list (`src/satellite.ts` objects) is individually selectable/raycastable and gets SVG markers on the map. The bulk cloud is display-only by design (no per-point click target) — that was a deliberate scope cut, not an oversight.
- SGP4 propagation for the full bulk set is spread across ~30 frames in round-robin (`UPDATE_SLICES` in `point-cloud.ts`) rather than recomputed every frame, to bound per-frame CPU cost. Measured performance (desktop Chromium, full ~16k satellites, all groups on): 120fps 3D / 118fps map, load+parse+group ~640ms — comfortable headroom, but this hasn't been measured on an actual older iPhone. As a proxy, Chrome DevTools CPU throttling (`Emulation.setCPUThrottlingRate` via CDP) at 4x/6x showed 3D holding steady at 120fps (GPU-bound `THREE.Points` draw, cheap regardless of CPU speed) while the map view dropped to ~72fps/~49fps (Canvas 2D `ctx.arc()` per-dot redraw is CPU-bound on the main thread, unlike WebGL) — still comfortably usable, but confirms the map view is the one to watch on weaker hardware, and that the existing density selector is the right first lever to reach for if a real device ever struggles.
- The UI's density selector (`DENSITY_OPTIONS` in `src/ui.ts`) lets the user stride-sample down from "全部" if a device struggles, applied per-group so small groups (e.g. Iridium, 80 satellites) don't vanish at low density. The map view gets visually cluttered (land obscured) at full density with all groups on — that's expected, not a bug; the density control exists partly for that reason.
- **Both 3D position and map lat/lon are extrapolated every frame from the last SGP4 sample**, in `point-cloud.ts`. On a satellite's round-robin turn, `recompute()` keeps its ECI position+velocity from that SGP4 call; every frame in between, `extrapolate()` computes `lastPosition + velocity × dt` for the 3D position (follows the orbit's curve, not a straight chord, since it uses SGP4's real velocity vector) and derives lat/lon from that same extrapolated position via `approximateGeodetic()` — a cheap spherical-Earth `atan2`-only formula, not the library's `eciToGeodetic` (which iteratively accounts for WGS84 oblateness). The error from ignoring oblateness is ≤~0.2°, invisible at this scale.
  - **This replaced an earlier, broken attempt at lerping lat/lon between two stored samples** (`prevLat/nextLat` + a time-fraction lerp). That approach had a logic bug: the interpolation window `[prevUpdateMs, lastUpdateMs]` is always in the *past* by the time a later frame reads it (since `lastUpdateMs` is set to the current time *at* the recompute, and every subsequent frame's `date` is later than that) — so the fraction was always clamped to 1, meaning it silently never interpolated at all and looked exactly as choppy as no smoothing. Caught by the user reporting the map still looked choppy after that "fix." If you're tempted to re-introduce a prev/next-sample lerp anywhere in this codebase, make sure the sampled window actually straddles "now" — extrapolation (last known state + rate × elapsed) doesn't have this failure mode and is what's used here instead.
  - `eciToGeodetic` was measured to be expensive enough that calling it for all ~16k records every frame dropped 3D from 120fps to ~47fps — that's why `approximateGeodetic` exists instead of just calling the precise function more often. Don't swap it back in without re-profiling.

## Map zoom/pan (`src/map.ts`)

The map view supports pinch-zoom, wheel-zoom, and drag-pan, plus an auto-zoom triggered by "現在地を表示" (zooms to ~500km across, centered on the user, latitude-corrected for equirectangular longitude compression — see the `k = EARTH_CIRCUMFERENCE_KM * cos(lat) / LOCATE_ZOOM_TARGET_KM` formula in `zoomToLocation`).

**Two different transform strategies are used for different layers, deliberately:**
- The land `<path>` is wrapped in a `<g>` with an SVG `transform="translate(x,y) scale(k)"` — cheap (no path-geometry recomputation) and correct because the land shape has no stroke that would visually distort under scaling.
- Satellite markers (curated SVG circles, bulk canvas dots, own-location marker) are **not** put inside a scaled group — their `cx`/`cy` (or canvas draw position) are recomputed every update via `worldToScreen()`. Their radius is set explicitly in JS too (`zoomRadiusBonus()` in `map.ts`), not inherited from any transform — it grows with zoom (capped) so markers stay easy to see/tap when close up, without literally scaling 1:1 with `k` (which would make them huge at `k` up to `MAX_ZOOM=200`). If you add a new marker type to the map, follow this pattern (manual `worldToScreen` + explicit radius), not the land path's group-transform pattern — otherwise it'll balloon to a huge circle at high zoom instead of a controlled size.

**Name labels** for the curated/named satellites (`<text class="satellite-label">` in `updateMarkers()`) only render once `view.k > LABEL_MIN_ZOOM` (5) — at world view there isn't room to label even 10 satellites legibly, let alone anything more. The bulk cloud (Starlink etc.) is intentionally never labeled, even zoomed in — those names (`STARLINK-38086` etc.) aren't individually meaningful to a visitor, and labeling thousands of moving dots would be real complexity for little educational payoff. If that's ever wanted, it needs its own on-screen-culling logic first (only label bulk dots actually within the viewport, not all loaded records) — don't naively extend the curated-satellite label loop to the bulk array.

Pan/zoom is implemented with the raw Pointer Events API (multi-pointer tracking for pinch), not a library — the gesture math (zoom-at-cursor, zoom-at-pinch-midpoint) is in `map.ts`'s pointerdown/pointermove handlers.

**Follow mode**: selecting a satellite while in map mode shows a "🎯 追従" button next to the selection label. Toggling it on calls `mapView.zoomToLocation()` once (same closeup as "現在地を表示"), then every frame in `main.ts`'s `animate()` calls `mapView.panTo(lat, lon)` — which recenters `x`/`y` on the satellite's current geodetic position **without** touching `k`, so a manual pinch/wheel zoom during follow just changes how close you're tracking rather than fighting the recenter. Follow is cancelled on: selecting a different satellite/deselecting (`selectSatellite` in `main.ts`), a manual single-finger drag (`map.ts` calls the `onManualPan` callback passed into `createMapView` from within the drag branch of its pointermove handler — deliberately not from the pinch/wheel-zoom branches, since those shouldn't cancel it), or pressing "🌐 全体表示に戻す" (`resetZoom` in `main.ts` — resetting to world view while still auto-recentering on the satellite would be a contradictory state, so it cancels follow too). `toggleFollow()` and `resetZoom()` in `main.ts` both call `ui.setZoomed(mapView.isZoomed())` after changing the transform — if you add another path that changes zoom, remember this call, or the "🌐 全体表示に戻す" button's visibility will silently desync from actual zoom state (caught once already: follow-mode's initial `zoomToLocation()` call was missing it, so the reset button never appeared after starting a follow). Follow state itself isn't reset when switching to the 3D view and back — tracking resumes since satellite `geodetic` keeps updating every frame regardless of view mode.

Fixing this surfaced a genuine layout bug (found via Playwright, not by eye): `#selection-label` used to be centered top (`left:50%`), and `#filter-panel` is anchored top-right at up to `45vw` wide — on realistic phone widths the two overlap enough that the filter panel silently swallowed clicks on the follow button. Fixed by moving `#selection-label` to top-left instead of centering it, giving it a `max-width` of `calc(100vw - min(220px, 45vw) - 48px)` so it can never grow wide enough to reach the panel regardless of satellite name length (long names ellipsis via `text-overflow`), and `box-sizing: border-box` on it — without that last one, `max-width` only constrains the content box and silently under-clamps by the padding+border amount, which is what caused the fix not to take effect on the first attempt. If you're tempted to re-center `#selection-label`, re-check for overlap with the filter panel at ~375–430px viewport widths first.

## Simulation speed (`timeScale` in `main.ts`)

User-adjustable via the "速さ" `<select>` in `src/ui.ts` (`TIME_SCALE_OPTIONS`), not a fixed constant. `main.ts` derives the simulated `Date` fed to every satellite's `update()` from `{ real: performance.now(), sim: <epoch ms> }` plus `elapsedRealMs * timeScale` (see `getSimulatedDate()`). When the speed changes, `onTimeScaleChange()` re-anchors that pair to the *current* simulated instant before swapping `timeScale` — this is what prevents the simulated clock from jumping when you change speed mid-session. If you touch this logic, preserve that re-anchoring; recomputing from the original start time with a new multiplier would cause a visible time jump.

## Mobile viewport (`index.html`, safe-area insets)

`index.html`'s viewport meta tag includes `viewport-fit=cover` — required for Safari to populate the `env(safe-area-inset-top/right/bottom/left)` values that `src/style.css` uses throughout (selection label, filter panel, all the floating buttons). Without it, those `env()` calls silently resolve to their `0px` fallback on every device, notched or not, so the UI would sit flush against the very edge of the screen (under the notch/Dynamic Island, behind the home indicator) on a real iPhone — a bug that's invisible in a plain browser window or a Playwright viewport emulation without explicit safe-area-inset overrides, which is presumably how it shipped unnoticed initially. Don't drop `viewport-fit=cover` from the meta tag.

No physical iPhone has been used for verification (none was available) — testing to date has been Playwright driving Chromium with `hasTouch`/`isMobile` emulation across iPhone SE/14/14 Pro Max viewport sizes, plus CDP `Emulation.setCPUThrottlingRate` as a rough proxy for weaker hardware (see the bulk-satellite-rendering section above for those numbers). This catches layout overlap, touch-target sizing, and CPU-bound perf regressions, but can't catch anything specific to real Safari/WebKit or actual notch geometry — a real-device pass is still worth doing before treating this as done.

## Commands

- `npm run dev` — start the Vite dev server
- `npm run build` — type-check (`tsc`) then production build to `dist/`
- `npm run preview` — preview the production build locally
- `npm run update-data` — download the latest TLEs from CelesTrak (see the daily refresh note above)

No test suite or linter is configured yet.

## Deployment

Configured for GitHub Pages as a project site (`https://<user>.github.io/SateliteVisualizer/`):
- `vite.config.ts` sets `base: "/SateliteVisualizer/"` — must stay in sync with the repo name.
- `.github/workflows/deploy.yml` builds and deploys `dist/` to Pages on push to `main` (requires Pages set to "GitHub Actions" source in repo settings).

## Project Concept

A satellite orbit visualizer web app (人工衛星のビジュアライザー). Two core views:

1. **3D orbital view**: Earth at the center with artificial satellites orbiting around it.
2. **Ground-track / map view**: Using an exported map (e.g. from OpenStreetMap), show the shadow/point directly beneath each satellite, so the viewer can intuitively see what is currently flying overhead.

## Educational Goals

The app's purpose is education, not feature completeness:
- Help users understand how many satellites orbit Earth and what their orbits look like.
- Give an intuitive sense of what satellite is currently passing overhead at a given location.

## Design Principles (from Plan.md)

These constraints should guide all implementation decisions:

- **Browser-only, static hosting**: must run entirely client-side and be deployable to GitHub Pages (no backend).
- **Mobile-first**: must work well on iPhone.
- **TypeScript-based**.
- **Education over features**: prioritize educational clarity above all else.
- **UI simplicity**: keep the UI as simple as possible.
- **No scope creep**: do not add unnecessary features or decorative flourishes beyond what serves the educational goal.

When implementing features, weigh new additions against these principles — a feature that doesn't clearly serve the two educational goals above, or that complicates the UI, should generally be left out.
