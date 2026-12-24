# Footprint

[![Live App](https://img.shields.io/badge/Live-footprint.putchapajamazon.com-1B5E9E?style=flat-square)](https://footprint.putchapajamazon.com)
[![License: MIT](https://img.shields.io/badge/License-MIT-132233?style=flat-square)](LICENSE)
[![Tailwind CSS v4](https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white)](https://tailwindcss.com)
[![Playwright Tests](https://img.shields.io/badge/Playwright-15_E2E_tests-2EAD33?style=flat-square&logo=playwright&logoColor=white)](tests/floorplan.spec.mjs)
[![MCP](https://img.shields.io/badge/MCP-Streamable_HTTP-132233?style=flat-square)](https://footprint.putchapajamazon.com/mcp)
[![Netlify](https://img.shields.io/badge/Deployed_on-Netlify-00C7B7?style=flat-square&logo=netlify&logoColor=white)](https://footprint.putchapajamazon.com)

**A fast, browser-based architectural floorplan and orthographic elevation sketcher.**

![Footprint two-story floorplan and upright side-by-side elevations](docs/preview.png)

---

## Why Footprint

Footprint is built for sketching and aligning rectangular floorplans at drafting speed—with real dimensions, live square footage and exterior perimeter math, synchronized upright elevations directly below your plan, and a zero-auth MCP server so AI agents can draft plans directly into shareable links.

- **1-click draw, 1-click hold to move** — drag empty space to sketch a room with immediate live dimensions; hold and drag any room to snap flush wall-to-wall; right-click drag to pan.
- **Multiselect & group copy/paste** — `Ctrl/Cmd + Click` to select 2+ rooms, drag or nudge them as a group, and `Ctrl/Cmd + C / X / V` to copy, cut, and paste single rooms or multi-room groups with non-overlapping placement (including aligned cross-story pasting from 1F → 2F).
- **Instant inline labeling** — selecting or finishing a rectangle places an active cursor directly on the room label so you can type a name and hit `Enter` without leaving the canvas.
- **Non-overlapping per-story geometry** — magnetic grid and edge/center snapping clamps cleanly against neighboring walls with zero accidental overlap.
- **Synced upright elevations (default 8' walls)** — two upright elevations sit side-by-side directly below the Plan (**South / North** on the left, **East / West** on the right, always two at a time) sharing the exact same ground line and height scale so you can edit wall heights (`Z`), floor elevations, widths, and depths directly from either view.
- **Second story support** — add a 2nd floor stacked cleanly above the 1st story in elevations, with a dashed 1st-floor ghost underlay and cross-story wall snapping in Plan view.
- **Calculated square footage & exterior perimeter** — exact footprint area (with `1F` / `2F` breakdown) and shared-wall-aware exterior perimeter dimension chains with architectural 45° tick marks.
- **Imperial & Metric** — switch seamlessly between `ft / in` (`sq ft`) and Metric (`m`, `m²`) with flexible numeric input parsing (`14' 6"`, `14.5'`, `4.2m`, `420cm`).
- **Local SVG storage & high-DPI export** — auto-saves editable state and standalone composite SVG sheets in `localStorage`, with one-click SVG and 2x PNG downloads (with embedded IBM Plex fonts).
- **Mobile read-only presentation** — phones render a clean, scrollable architectural sheet (Plan, Title Block stats, South/North & East/West elevations, Room Schedule, unit switcher, and PNG download) while keeping editing focused on desktop.
- **Agent-first MCP server (`/mcp`)** — open, zero-auth Streamable HTTP MCP endpoint at `https://footprint.putchapajamazon.com/mcp` sharing the exact same geometry, non-overlap, and SVG engines so AI agents can draft plans with relative placement (`east`, `south`, `over`), inspect metrics, and return clickable `#p=...` URLs.

---

## Agent / MCP Integration

Connect any Streamable HTTP MCP client (Claude, Cursor, Antigravity, VS Code) directly to `https://footprint.putchapajamazon.com/mcp` — **no auth or API key required**:

```json
{
  "mcpServers": {
    "footprint": {
      "url": "https://footprint.putchapajamazon.com/mcp"
    }
  }
}
```

- **Resource**: `footprint://rules` (coordinate axes `+X` East / `+Y` South / `+Z` Up, unit syntax, non-overlap & 2nd-story rules)
- **Prompt**: `sketch_floorplan`
- **Tools**: `get_rules`, `build_plan`, `inspect_plan`, `add_room`, `update_room`, `remove_room`, `render_sheet`
- **Bidirectional sharing**: Every MCP response returns a compressed, clickable URL (`https://footprint.putchapajamazon.com/#p=...`) that loads straight into the browser without overwriting existing local plans; click **Link** in the toolbar to copy a `#p=...` link to pass a hand-drawn plan back to an agent.

Quick check with `curl`:

```bash
curl -s https://footprint.putchapajamazon.com/mcp
```

---

## Controls & Shortcuts

| Action | Control |
|---|---|
| Draw a room | Left-click + drag on empty Plan canvas |
| Move a room (or selected group) | Left-click + hold & drag on a room |
| Multiselect rooms | `Ctrl/Cmd + Click` rooms (or `Ctrl/Cmd + A` for active story) |
| Copy / Cut / Paste (1 or 2+ rooms) | `Ctrl/Cmd + C` / `Ctrl/Cmd + X` / `Ctrl/Cmd + V` |
| Label a selected room | Start typing immediately, then `Enter` |
| Pan sheet | Right-click + drag, middle-click + drag, or `Space` + drag |
| Zoom | Scroll wheel (centered on cursor) |
| Bypass snap | Hold `Alt` while drawing, moving, or resizing |
| Switch stories | `1` / `2` (or toolbar story switcher) |
| Nudge selected room(s) | Arrow keys (`↑` `↓` `←` `→`) |
| Undo / Redo | `Ctrl/Cmd + Z` / `Ctrl/Cmd + Shift + Z` |
| Duplicate / Delete selection | `Ctrl/Cmd + D` / `Delete` |
| Toggle Elevations / Perimeter / Snap | `E` / `P` / `S` |
| Fit sheet to view | `0` |

---

## Local Development & Tests

Zero frontend framework—pure ES modules styled with **Tailwind CSS v4** and tested end-to-end with **Playwright**.

```bash
npm install
npm run dev    # builds Tailwind CSS and serves at http://127.0.0.1:4173
npm test       # builds Tailwind CSS, runs MCP unit tests, and runs all 15 Playwright tests
npm run bench  # runs Playwright CDP memory, DOM, payload & drag benchmarks
```

> **Featherweight baseline**: ~203 KB decoded local payload (19.4 KB Tailwind CSS), ~3.2 MB JS heap, `0.03–0.13 ms` area/perimeter geometry math — see [BENCHMARKS.md](BENCHMARKS.md) for 4 / 20 / 50-room baselines and budgets.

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
  plan-codec.js         Stateless deflate-raw + base64url #p=... plan URL codec (browser & Node)
  mcp-core.js           Stateless MCP Streamable HTTP engine (tools, footprint://rules, prompts)
  input.css             Tailwind v4 @theme tokens (zero custom component CSS)
netlify/functions/
  mcp.mjs               Netlify Function v2 serving POST/GET /mcp
tests/
  mcp.test.mjs          MCP Streamable HTTP & geometry protocol tests
  floorplan.spec.mjs    Playwright end-to-end suite
```

## License

[MIT](LICENSE) © 2026 Mike Evans

See [CONTEXT.md](CONTEXT.md) for geometry invariants and the planned **React + shadcn/ui** path if expanding beyond the rectangular MVP, [AGENTS.md](AGENTS.md) for agent guidance, and [HOSTING.md](HOSTING.md) for Netlify + Cloudflare setup.
