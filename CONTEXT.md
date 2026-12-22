# Footprint — Project Context

## Overview

Footprint is a fast, browser-based architectural floorplan and orthographic elevation sketcher built as a static web app (Netlify-ready). The MVP focuses on rapid sketching and alignment of non-overlapping rectangular rooms with real dimensions, live orthographic elevations, calculated square footage, exterior perimeter dimensions, SVG persistence in `localStorage`, and PNG/SVG export.

## Core Interaction & Geometry Invariants

- **Unified 1-click sketching** (`src/app.js`):
  - Press + drag on empty Plan canvas draws a new rectangle immediately, displaying live dimensions, area, and perimeter before release.
  - Press + hold/drag on an existing room selects and moves it with magnetic grid and edge/center snapping (`src/snap.js`).
- **Non-overlapping rectangles** (`src/geometry.js`):
  - Touching flush wall-to-wall is allowed (0.5 mm tolerance); interior overlap is prohibited across drawing, moving, resizing, duplicating, arrow-nudging, and inspector numeric edits.
- **Exact canonical units** (`src/units.js`):
  - All internal coordinates are stored in millimeters (`1 in = 25.4 mm`, `1 ft = 304.8 mm`, default wall height `8' 0" = 2438.4 mm`).
  - Imperial (`ft/in`, `sq ft`) and Metric (`m`, `m²`) are pure display/input projections over the same canonical model.
- **Shared-wall-aware metrics** (`src/geometry.js`):
  - Coordinate-compression union computes exact net footprint area, exact exterior perimeter length (excluding shared interior walls), and merged North/South/East/West exterior wall segments for architectural dimension chains.
- **Orthographic multi-view sync** (`src/svg-render.js`):
  - Full-width Plan (top) above two side-by-side upright elevations — **South / North** (bottom-left) and **East / West** (bottom-right), always showing 2 elevations at a time — sharing a uniform vertical scale (`pxPerMm`) and aligned ground/story datum lines.
- **SVG storage & export** (`src/storage.js`, `src/export.js`):
  - Each project saves both editable geometry JSON and its rendered standalone composite `<svg>` sheet into `localStorage` (`footprint:v1:*`). PNG export rasterizes the standalone sheet SVG at 2x scale.

## Styling & Future UI Direction

- **Current prototype**: Styled with **Tailwind CSS v4** (`src/input.css` → `dist/tailwind.css`) with no custom component stylesheet; all layout and controls use Tailwind utility classes.
- **Future UI evolution (React + shadcn/ui)**: If this grows beyond the rectangular MVP (e.g., adding doors, windows, fixtures, layer trees, property popovers, modals, or multi-story management), **present React + shadcn/ui (Tailwind + Radix primitives)** as the recommended upgrade path before adding complex hand-rolled DOM UI.
