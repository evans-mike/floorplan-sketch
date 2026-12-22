# Benchmarks & Browser Weight Baselines

Baseline performance, memory, DOM, storage, and interaction latency metrics captured via Playwright + Chromium CDP (`Performance.getMetrics` after forced GC).

Re-run at any time to compare future features (doors, windows, fixtures, React + shadcn/ui migration) against this baseline:

```bash
npm run bench
```

Implemented in [tests/benchmark.spec.mjs](tests/benchmark.spec.mjs).

---

## Baseline Capture (2026-12-22)

- **Environment**: Headless Chromium (Linux, `1440×900` viewport, local HTTP server)
- **Commit baseline**: Zero-framework ES modules + Tailwind CSS v4 + layered SVG (`grid` / `content` / `overlay`)

### 1. Browser Payload & Load Weight (Cold Load)

| Metric | Measured | Budget |
|---|---:|---:|
| Local HTTP requests | 13 | ≤ 20 |
| Local decoded payload (all JS + HTML + Tailwind CSS + SVG) | **202.9 KB** | < 260 KB |
| Compiled `dist/tailwind.css` (minified) | **19.4 KB** | < 40 KB |
| External requests (Google Fonts) | 5 | — |
| `DOMContentLoaded` | **44.4 ms** | < 150 ms |
| `load` event | **46.7 ms** | < 200 ms |

<details>
<summary>Per-file decoded asset breakdown</summary>

| Asset | Decoded Size |
|---|---:|
| `src/svg-render.js` | 45.2 KB |
| `src/interactions.js` | 28.6 KB |
| `index.html` | 24.9 KB |
| `src/ui.js` | 24.8 KB |
| `src/app.js` | 20.5 KB |
| `dist/tailwind.css` | 19.4 KB |
| `src/geometry.js` | 14.4 KB |
| `src/units.js` | 6.5 KB |
| `src/snap.js` | 5.6 KB |
| `src/state.js` | 5.0 KB |
| `src/export.js` | 4.2 KB |
| `src/storage.js` | 3.1 KB |
| `favicon.svg` | 0.6 KB |

</details>

### 2. Memory, DOM & Storage Weight by Scene Scale

| Metric | Starter (4 rooms, 1F) | Medium house (20 rooms, 2F) | Large building (50 rooms, 2F) | Budget (50 rooms) |
|---|---:|---:|---:|---:|
| **JS Heap Used** (post-GC) | **3.15 MB** | **3.29 MB** | **3.39 MB** | < 20 MB |
| **JS Heap Total** | 3.89 MB | 4.14 MB | 4.14 MB | < 32 MB |
| **Plan SVG elements** | 129 | 154 | 242 | — |
| **Front Elevation SVG elements** | 41 | 121 | 271 | — |
| **Side Elevation SVG elements** | 41 | 121 | 271 | — |
| **Total Chromium DOM Nodes** | 2,227 | 4,512 | 5,941 | — |
| **JS Event Listeners** | 96 | 157 | 247 | — |
| **`localStorage` JSON size** | 0.8 KB | 2.8 KB | 6.8 KB | — |
| **`localStorage` standalone SVG** | 31.2 KB | 61.9 KB | 125.1 KB | < 250 KB |

### 3. Interaction & Geometry Latency

*(Drag/hover timings include Playwright IPC dispatch overhead of ~10 ms/step; `standaloneSvgBuildMs` and `computeMetricsAvgMs` are pure in-browser `performance.now()` timings.)*

| Metric | Starter (4 rooms, 1F) | Medium house (20 rooms, 2F) | Large building (50 rooms, 2F) | Budget (50 rooms) |
|---|---:|---:|---:|---:|
| **Geometry union (`computePlanMetrics`)** | **0.03 ms** | **0.01 ms** | **0.13 ms** | < 10 ms |
| **Standalone SVG sheet build** | **1.0 ms** | **1.4 ms** | **2.6 ms** | < 25 ms |
| **Hover avg / step** (overlay-only layer) | 10.5 ms | 14.0 ms | 15.0 ms | < 25 ms |
| **Live 1-click draw avg / step** (15 steps) | 18.9 ms | 19.0 ms | 28.0 ms | < 45 ms |
| **Room move drag avg / step** (15 steps) | 23.2 ms | 37.3 ms | 60.3 ms | — |

---

## Key Takeaways for Future Features

1. **Memory & geometry are practically free**: Going from 4 rooms (1F) to 50 rooms (2F) adds only **+0.24 MB** of JS heap, and exact coordinate-compression area/perimeter union runs in **0.13 ms**.
2. **Storage scaling**: At ~31–125 KB per stored standalone SVG, a browser's ~5 MB `localStorage` quota comfortably holds ~40–100 saved drawings. If drawings grow much richer (furniture/fixtures), consider generating SVG thumbnails at lower detail or migrating saved sheets to IndexedDB.
3. **First optimization target when scaling past 30+ rooms**: `moveStepAvgMs` scales from `23.2 ms` (4 rooms) to `60.3 ms` (50 rooms) because `plan-move` calls `renderAll()` (rebuilding the sidebar room list and all 3 SVG content layers) on every `pointermove`. Deferring `renderRoomList()` to `pointerup` and transforming the dragged `<g>` in the overlay layer will drop 50-room move drag to match hover/draw latency.
4. **React + shadcn/ui migration comparison**: If migrating the chrome to React + shadcn/ui (see [CONTEXT.md](CONTEXT.md)), run `npm run bench` before and after to track bundle payload delta (`localDecodedKB`), JS heap delta (`jsHeapUsedMB`), and drag step latency against this zero-framework baseline.
