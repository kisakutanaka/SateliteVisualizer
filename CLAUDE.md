# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Status

Scaffolded with Vite + TypeScript (vanilla-ts template) and Three.js. Implementation follows [STEP.md](STEP.md); check it for what's done and what's next.

No LICENSE file yet — the user has deliberately deferred that decision (repo will be public). Don't add one without asking. All dependencies chosen so far are MIT/Apache-2.0, so the choice stays unconstrained.

## Dependencies of note

- **satellite.js is pinned to `6.0.2`**, not latest. Versions 7.x bundle a WASM/multi-threaded propagator whose worker build breaks Vite's production build (`Top-level await ... iife` error via `worker-import-meta-url`). 6.0.2 is the last pure-JS release and has no such issue — don't upgrade past it without re-testing `npm run build`.
- **Map rendering (`src/map.ts`) uses `world-atlas` + `d3-geo` + `topojson-client`**, not OpenStreetMap tiles. The land outlines are Natural Earth data (public domain) bundled at build time — no runtime network dependency, no OSM tile-usage-policy/attribution concerns. Keep it this way; don't switch to live OSM/Leaflet tiles without discussing licensing/ToS with the user first.
- **Own-location on the map uses `navigator.geolocation`** (device GPS), not a geocoding API. Place-name search was intentionally deferred — a geocoder (e.g. Nominatim) would need ToS/rate-limit review before adding.

## Commands

- `npm run dev` — start the Vite dev server
- `npm run build` — type-check (`tsc`) then production build to `dist/`
- `npm run preview` — preview the production build locally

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
