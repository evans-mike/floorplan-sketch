# Footprint

**A fast, browser-based architectural floorplan and orthographic elevation sketcher.**

[**Live App → floorplan.putchapajamazon.com**](https://floorplan.putchapajamazon.com)

![Footprint two-story floorplan and orthographic elevation sheet](docs/preview.png)

---

## Why Footprint

Footprint is built for sketching and aligning rectangular floorplans at drafting speed—with real dimensions, live square footage and exterior perimeter math, and synchronized architectural side elevations directly below and to the right of your plan.

- **1-click draw, 1-click hold to move** — drag empty space to sketch a room with immediate live dimensions; hold and drag any room to snap flush wall-to-wall; right-click drag to pan.
- **Instant inline labeling** — selecting or finishing a rectangle places an active cursor directly on the room label so you can type a name and hit `Enter` without leaving the canvas.
- **Non-overlapping per-story geometry** — magnetic grid and edge/center snapping clamps cleanly against neighboring walls with zero accidental overlap.
- **Synced orthographic elevations (default 8' walls)** — edit wall heights (`Z`), floor elevations, widths, and depths directly from the **South / North** elevation below and **East / West** elevation to the side (aligned 1:1 with the Plan, with an optional Upright toggle).
- **Second story support** — add a 2nd floor stacked cleanly above the 1st story in elevations, with a dashed 1st-floor ghost underlay and cross-story wall snapping in Plan view.
- **Calculated square footage & exterior perimeter** — exact footprint area (with `1F` / `2F` breakdown) and shared-wall-aware exterior perimeter dimension chains with architectural 45° tick marks.
- **Imperial & Metric** — switch seamlessly between `ft / in` (`sq ft`) and Metric (`m`, `m²`) with flexible numeric input parsing (`14' 6"`, `14.5'`, `4.2m`, `420cm`).
- **Local SVG storage & high-DPI export** — auto-saves editable state and standalone composite SVG sheets in `localStorage`, with one-click SVG and 2x PNG downloads (with embedded IBM Plex fonts).

---

## Controls & Shortcuts

| Action | Control |
|---|---|
| Draw a room | Left-click + drag on empty Plan canvas |
| Move a room | Left-click + hold & drag on a room |
| Label a selected room | Start typing immediately, then `Enter` |
| Pan sheet | Right-click + drag, middle-click + drag, or `Space` + drag |
| Zoom | Scroll wheel (centered on cursor) |
| Bypass snap | Hold `Alt` while drawing, moving, or resizing |
| Switch stories | `1` / `2` (or toolbar story switcher) |
| Nudge selected room | Arrow keys (`↑` `↓` `←` `→`) |
| Undo / Redo | `Ctrl/Cmd + Z` / `Ctrl/Cmd + Shift + Z` |
| Duplicate / Delete | `Ctrl/Cmd + D` / `Delete` |
| Toggle Elevations / Perimeter / Snap | `E` / `P` / `S` |
| Fit sheet to view | `0` |

---

## Local Development & Tests

Zero frontend framework—pure ES modules styled with **Tailwind CSS v4** and tested end-to-end with **Playwright**.

```bash
npm install
npm run dev    # builds Tailwind CSS and serves at http://127.0.0.1:4173
npm test       # builds Tailwind CSS and runs all 11 Playwright tests
```

## Architecture

```text
index.html              App shell, orthographic 2x2 sheet, inspector sidebar
src/
  app.js                State, camera, cached SVG layers (grid / content / overlay), history
  interactions.js       Plan & elevation pointer handlers, right-click pan, keyboard shortcuts
  ui.js                 Inspector forms, story switcher, room list, saved plans, metrics
  svg-render.js         Pure SVG layer renderers + standalone export sheet builder
  geometry.js           Exact rectangle union (net area, exterior perimeter) & collision clamping
  snap.js               Magnetic grid + cross-story edge/center snapping
  units.js              Millimeter canonical math, Imperial/Metric formatters & parser
  state.js              Room/project factories, story helpers, undo/redo stack
  storage.js            localStorage JSON + SVG persistence with quota handling
  export.js             SVG & 2x PNG export with embedded base64 IBM Plex fonts
  input.css             Tailwind v4 @theme tokens (zero custom component CSS)
tests/
  floorplan.spec.mjs    Playwright end-to-end suite
```

See [CONTEXT.md](CONTEXT.md) for geometry invariants and the planned **React + shadcn/ui** path if expanding beyond the rectangular MVP, [AGENTS.md](AGENTS.md) for agent guidance, and [HOSTING.md](HOSTING.md) for Netlify + Cloudflare setup.
