# Footprint — Architectural Floorplan & Elevation Sketcher

A fast, browser-based tool for sketching and aligning non-overlapping rectangular floorplans with real architectural dimensions, live orthographic side elevations, calculated square footage, exterior perimeter dimensions, SVG persistence in `localStorage`, and PNG/SVG export.

## Features

- **Fast unified sketching**:
  - **1 click + drag on empty canvas** draws a new rectangular room with live dimensions, area, and perimeter updating immediately.
  - **1 click + hold/drag on a room** selects and moves it with magnetic edge/center snapping and red-pencil alignment guides.
  - **Non-overlapping collision clamping**: rooms snap cleanly wall-to-wall and cannot overlap.
- **Real dimensions (Imperial & Metric)**: toggle cleanly between feet/inches (`12' 6"`, `sq ft`) and metric (`3.81 m`, `m²`), with flexible numeric input parsing (`14' 6"`, `14.5'`, `4.2m`, `420cm`).
- **Orthographic elevations (default 8' walls)**:
  - **South / North elevation** directly below the Plan (aligned 1:1 on X).
  - **East / West elevation** directly to the right of the Plan (aligned 1:1 on Y, with an optional Upright toggle).
  - Edit wall heights, floor elevations, widths, and depths directly from the elevation handles — synced live across all views.
- **Calculated square footage & exterior perimeter**: exact footprint area and shared-wall-aware exterior perimeter segments rendered directly on the sheet and title block.
- **Local storage SVG persistence & PNG export**: auto-saves editable state and standalone composite SVG sheets in `localStorage`, with one-click 2x high-DPI PNG and SVG downloads.
- **Tailwind CSS v4**: styled with Tailwind utility classes (`src/input.css` → `dist/tailwind.css`), no custom component CSS.

## Local Development

```bash
npm install
npm run dev
# builds Tailwind CSS and serves at http://127.0.0.1:4173
```

## Tests (Playwright)

```bash
npm test
```

## Deploy to Netlify

Includes `netlify.toml` (`command = "npm run build"`, `publish = "."`). Connect the repository in Netlify and deploy directly.

See [CONTEXT.md](./CONTEXT.md) for architecture notes and future UI migration guidance (including **React + shadcn/ui** when expanding beyond the MVP).
