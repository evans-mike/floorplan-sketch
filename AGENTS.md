# AGENTS.md

Instructions for coding agents working in `floorplan-sketch` (**Footprint**).

## Quick commands

- **Build CSS**: `npm run build` (compiles `src/input.css` → `dist/tailwind.css` via `@tailwindcss/cli` v4)
- **Local dev**: `npm run dev` (builds Tailwind CSS and serves on `http://127.0.0.1:4173`)
- **End-to-end & MCP tests**: `npm test` (builds Tailwind CSS, runs `tests/mcp.test.mjs`, and runs Playwright tests in `tests/floorplan.spec.mjs`)
- **MCP protocol tests only**: `npm run test:mcp`
- **Performance & memory benchmarks**: `npm run bench` (runs `tests/benchmark.spec.mjs` against budgets recorded in `BENCHMARKS.md`)

Always run `npm test` after modifying geometry, rendering, interactions, or UI state.

## Architecture & Module Map

Zero-framework ES modules (`type: "module"`), styled exclusively with **Tailwind CSS v4** utility classes (`src/input.css` defines only `@theme` tokens — do not reintroduce hand-written component CSS).

| File | Responsibility |
|---|---|
| `index.html` | App shell, toolbar, orthographic 2×2 drafting sheet (`#plan-svg`, `#front-svg`, `#side-svg`, title block), inspector sidebar |
| `src/app.js` | Shared state, camera (`fitToView`), layered SVG updates (`grid` / `content` / `overlay`), inline label positioning, undo/redo, persistence |
| `src/interactions.js` | Pointer, wheel, and keyboard handlers (1-click draw, 1-click hold/move, resize, right-click pan, `Alt` snap bypass, elevation drag) |
| `src/ui.js` | Inspector form bindings, story switcher, room list, saved plans list (`<img>` data-URI thumbnails), metrics & title block |
| `src/svg-render.js` | Pure SVG layer generators for Plan, Front/Rear Elevation (South/North), upright Side Elevation (East/West), and standalone export sheet |
| `src/geometry.js` | Exact rectangle union math (net area, exterior perimeter excluding shared walls, merged perimeter segments) & non-overlap collision solvers |
| `src/snap.js` | Magnetic grid + edge/center alignment snapping (cross-story snap to 1st-floor underlay) |
| `src/units.js` | Millimeter canonical math (`1 in = 25.4 mm`, default wall `8' 0" = 2438.4 mm`), imperial/metric formatting & flexible input parsing |
| `src/state.js` | Project/room factories, story helpers (`roomStory`, `getStoryRooms`, `getStoryBaseZ`, `hasSecondStory`), `HistoryStack` |
| `src/storage.js` | `localStorage` persistence (`footprint:v1:*`) storing editable JSON + standalone composite `<svg>` markup with quota status reporting |
| `src/export.js` | SVG download and 2x high-DPI PNG export with inline base64 IBM Plex fonts |
| `src/plan-codec.js` | Stateless `deflate-raw` + base64url `#p=...` URL codec shared by browser and MCP server |
| `src/mcp-core.js` | Zero-auth Streamable HTTP MCP engine (`get_rules`, `build_plan`, `inspect_plan`, `add_room`, `update_room`, `remove_room`, `render_sheet`, `footprint://rules`, `sketch_floorplan`) |
| `netlify/functions/mcp.mjs` | Netlify Function v2 handler exposing `/mcp` with CORS and payload guardrails |

## Core Invariants (Do Not Break)

1. **Canonical units**: Store all coordinates and lengths in **millimeters**. Imperial (`ft/in`, `sq ft`) and Metric (`m`, `m²`) are display/input projections only.
2. **Unified fast-sketch UX**:
   - Empty Plan canvas + drag draws a new rectangle immediately with live dimensions before `pointerup`.
   - Existing room + hold/drag moves it immediately.
   - Right-click drag (or middle-click / Space+drag) pans the sheet.
   - Selecting or finishing a rectangle opens an active inline label cursor while preserving single-keystroke shortcuts (`Arrow`, `Delete`, `Ctrl+Z`, `Ctrl+C/X/V`, `Ctrl+D`) before typing.
   - `Ctrl/Cmd + Click` toggles multi-room selection (`app.selectedIds`) for group move, group duplicate/delete, and multi-room copy/paste (`Ctrl/Cmd + C / X / V`).
   - Mobile viewports (`< 768px`, `isReadOnly()`) render a clean read-only architectural presentation sheet (Plan, Title Block, Elevations, Room Schedule) with editing interactions disabled.
3. **Per-story non-overlap**: Flush wall-to-wall touching (0.5 mm tolerance) is allowed; interior overlap between rooms on the **same story** is prohibited across drawing, moving, resizing, duplicating, arrow-nudging, and inspector edits.
4. **Multi-story elevations**: Story 1 sits on `baseZ = 0`; Story 2 defaults to sitting on top of Story 1 (`getStoryBaseZ`) and renders Story 1 as a dashed ghost underlay in Plan view while stacking both stories vertically in Front & Side Elevations.
5. **Layered SVG rendering**: Keep `<g data-layer="grid">`, `<g data-layer="content">`, and `<g data-layer="overlay">` separate. Hover and live draft-rect drags should only call `renderOverlays()` without rebuilding static grid/room DOM.
6. **Safe thumbnails & no secrets**: Render stored SVGs in the sidebar via `<img src="data:image/svg+xml,...">`, never raw `innerHTML`. Never commit API tokens.

## Future UI Direction

See `CONTEXT.md`. When expanding beyond the rectangular MVP (doors, windows, fixtures, layer trees, dialogs, multi-story properties), **present React + shadcn/ui (Tailwind + Radix primitives)** as the recommended upgrade path before adding complex hand-rolled DOM chrome.

## Deployment

Hosted on Netlify (`floorplan-sketch-pjz`) at `https://footprint.putchapajamazon.com` (see `HOSTING.md`). Pushing to `main` triggers Netlify's automatic build (`npm run build`, publish `.`).
