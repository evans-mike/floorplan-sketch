import { test, expect } from '@playwright/test';
import { handleMcpMessage } from '../src/mcp-core.js';

// Helper to convert world coordinates (in feet) to screen coordinates inside plan-svg
async function worldFeetToPlanScreen(page, xFt, yFt) {
  return page.evaluate(({ xFt, yFt }) => {
    const app = window.__footprintApp;
    const rect = document.getElementById('plan-svg').getBoundingClientRect();
    const mmX = xFt * 304.8;
    const mmY = yFt * 304.8;
    return {
      x: rect.left + mmX * app.camera.pxPerMm + app.camera.panX,
      y: rect.top + mmY * app.camera.pxPerMm + app.camera.panY,
    };
  }, { xFt, yFt });
}

test.describe('Footprint floorplan & elevation sketcher', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await expect(page.getByTestId('plan-svg')).toBeVisible();
    // Wait for initial requestAnimationFrame fit & save
    await page.waitForFunction(() => {
      const keys = Object.keys(localStorage);
      return keys.some((k) => k.startsWith('footprint:v1:svg:'));
    });
  });

  test('renders starter floorplan, orthographic elevations, square footage, perimeter, and saves SVG to localStorage', async ({ page }) => {
    // Starter plan has:
    // Living 16x14 (224), Kitchen 12x10 (120), Bedroom 12x12 (144), Bath 8x8 (64) => 552 sq ft
    // Exact exterior perimeter (including re-entrant notch between Kitchen & Bath):
    // 28 + 10 + 12 + 4 + 4 + 8 + 8 + 4 + 12 + 26 = 116' 0"
    await expect(page.getByTestId('metric-total-area')).toHaveText('552 sq ft');
    await expect(page.getByTestId('metric-total-perimeter')).toHaveText(`116' 0"`);
    await expect(page.getByTestId('metric-room-count')).toHaveText('4');

    // All 3 orthographic views render the 4 rooms
    await expect(page.locator('#plan-svg .room-node')).toHaveCount(4);
    await expect(page.locator('#front-svg .elev-room')).toHaveCount(4);
    await expect(page.locator('#side-svg .elev-room')).toHaveCount(4);

    // Architectural perimeter dimension lines exist on Plan SVG
    const dimCount = await page.locator('#plan-svg .arch-dim').count();
    expect(dimCount).toBeGreaterThanOrEqual(6);

    // Standalone SVG is stored in localStorage
    const storedSvg = await page.evaluate(() => {
      const key = Object.keys(localStorage).find((k) => k.startsWith('footprint:v1:svg:'));
      return key ? localStorage.getItem(key) : null;
    });
    expect(storedSvg).toContain('<svg');
    expect(storedSvg).toContain('Plan view (Top)');
    expect(storedSvg).toContain('South elevation');
    expect(storedSvg).toContain('East elevation');
    expect(storedSvg).toContain('552 sq ft');

    // Verify Title Block sits to the right of Plan (top row) and East elevation sits beside South (bottom row)
    const planBox = await page.locator('#plan-pane').boundingBox();
    const tbBox = await page.locator('#titleblock-pane').boundingBox();
    expect(Math.abs(planBox.y - tbBox.y)).toBeLessThan(4);
    expect(tbBox.x).toBeGreaterThan(planBox.x + planBox.width - 2);

    const frontBox = await page.locator('#front-pane').boundingBox();
    const sideBox = await page.locator('#side-pane').boundingBox();
    expect(Math.abs(frontBox.y - sideBox.y)).toBeLessThan(4);
    expect(sideBox.x).toBeGreaterThan(frontBox.x + frontBox.width - 2);
  });

  test('1-click drag on blank canvas draws a rectangle with immediate live dimensions, 8 ft default walls, area, and perimeter', async ({ page }) => {
    await page.getByRole('button', { name: 'New blank' }).click();
    await expect(page.getByTestId('metric-room-count')).toHaveText('0');
    await expect(page.getByTestId('metric-total-area')).toHaveText('0 sq ft');

    // 1-click drag from (2', 2') to (14', 12') => 12' x 10' = 120 sq ft, perimeter = 44' 0"
    const p1 = await worldFeetToPlanScreen(page, 2, 2);
    const p2 = await worldFeetToPlanScreen(page, 14, 12);

    await page.mouse.move(p1.x, p1.y);
    await page.mouse.down();
    await page.mouse.move(p2.x, p2.y, { steps: 10 });

    // Live dimensions render immediately BEFORE mouseup!
    const draft = page.getByTestId('draft-rect');
    await expect(draft).toBeVisible();
    await expect(draft).toContainText(`12' 0" × 10' 0"`);
    await expect(draft).toContainText('120 sq ft');
    await expect(page.getByTestId('metric-total-area')).toHaveText('120 sq ft');
    await expect(page.getByTestId('metric-total-perimeter')).toHaveText(`44' 0"`);

    await page.mouse.up();

    // Committed immediately with default 8' 0" wall height
    await expect(page.locator('#plan-svg .room-node')).toHaveCount(1);
    await expect(page.locator('#front-svg .elev-room')).toHaveCount(1);
    await expect(page.locator('#side-svg .elev-room')).toHaveCount(1);
    await expect(page.getByTestId('input-room-width')).toHaveValue(`12' 0"`);
    await expect(page.getByTestId('input-room-depth')).toHaveValue(`10' 0"`);
    await expect(page.getByTestId('input-room-height')).toHaveValue(`8' 0"`);
    await expect(page.getByTestId('room-calc-area')).toHaveText('120 sq ft');
    await expect(page.getByTestId('room-calc-perim')).toHaveText(`44' 0"`);
  });

  test('1-click hold and drag moves a rectangle, snaps flush to neighbor, and recalculates shared-wall exterior perimeter', async ({ page }) => {
    await page.getByRole('button', { name: 'New blank' }).click();

    // Draw Room 1: 10' x 10' at (0, 0)
    const r1a = await worldFeetToPlanScreen(page, 0, 0);
    const r1b = await worldFeetToPlanScreen(page, 10, 10);
    await page.mouse.move(r1a.x, r1a.y);
    await page.mouse.down();
    await page.mouse.move(r1b.x, r1b.y, { steps: 8 });
    await page.mouse.up();

    // Draw Room 2: 10' x 10' at (14, 0) — 4' gap initially
    const r2a = await worldFeetToPlanScreen(page, 14, 0);
    const r2b = await worldFeetToPlanScreen(page, 24, 10);
    await page.mouse.move(r2a.x, r2a.y);
    await page.mouse.down();
    await page.mouse.move(r2b.x, r2b.y, { steps: 8 });
    await page.mouse.up();

    // Two separate 10x10 rooms => 200 sq ft, perimeter = 40 + 40 = 80' 0"
    await expect(page.getByTestId('metric-total-area')).toHaveText('200 sq ft');
    await expect(page.getByTestId('metric-total-perimeter')).toHaveText(`80' 0"`);

    // 1-click hold on Room 2 center (19', 5') and drag left to snap flush at x=10' (center 15', 5')
    const from = await worldFeetToPlanScreen(page, 19, 5);
    const to = await worldFeetToPlanScreen(page, 15, 5);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 12 });
    await page.mouse.up();

    // Now flush wall-to-wall forming a 20' x 10' footprint => 200 sq ft, exterior perimeter drops to 60' 0"!
    await expect(page.getByTestId('metric-total-area')).toHaveText('200 sq ft');
    await expect(page.getByTestId('metric-total-perimeter')).toHaveText(`60' 0"`);
    await expect(page.getByTestId('metric-overall-bounds')).toHaveText(`20' × 10'`);
  });

  test('prohibits overlapping rectangles when drawing, moving, resizing, and editing dimensions', async ({ page }) => {
    await page.getByRole('button', { name: 'New blank' }).click();

    // Draw Room 1: 10' x 10' at (0, 0)
    const r1a = await worldFeetToPlanScreen(page, 0, 0);
    const r1b = await worldFeetToPlanScreen(page, 10, 10);
    await page.mouse.move(r1a.x, r1a.y);
    await page.mouse.down();
    await page.mouse.move(r1b.x, r1b.y, { steps: 8 });
    await page.mouse.up();

    // Try drawing Room 2 starting at (14, 0) and dragging straight THROUGH Room 1 to (4, 10)
    // Should clamp flush at x=10' (4' wide x 10' deep) without overlapping Room 1!
    const r2a = await worldFeetToPlanScreen(page, 14, 0);
    const r2b = await worldFeetToPlanScreen(page, 4, 10);
    await page.mouse.move(r2a.x, r2a.y);
    await page.mouse.down();
    await page.mouse.move(r2b.x, r2b.y, { steps: 10 });
    await page.mouse.up();

    await expect(page.locator('#plan-svg .room-node')).toHaveCount(2);
    // Room 2 clamped to 4' x 10' => total 140 sq ft, zero overlap
    await expect(page.getByTestId('metric-total-area')).toHaveText('140 sq ft');

    // Now try dragging Room 2 directly on top of Room 1 (from center 12', 5' to 5', 5')
    const dragFrom = await worldFeetToPlanScreen(page, 12, 5);
    const dragInto = await worldFeetToPlanScreen(page, 5, 5);
    await page.mouse.move(dragFrom.x, dragFrom.y);
    await page.mouse.down();
    await page.mouse.move(dragInto.x, dragInto.y, { steps: 10 });
    await page.mouse.up();

    // Verify programmatically that NO two rooms overlap
    const hasOverlap = await page.evaluate(() => {
      const rooms = window.__footprintApp.project.rooms;
      for (let i = 0; i < rooms.length; i++) {
        for (let j = i + 1; j < rooms.length; j++) {
          const a = rooms[i];
          const b = rooms[j];
          if (
            a.x < b.x + b.width - 0.5 &&
            a.x + a.width > b.x + 0.5 &&
            a.y < b.y + b.depth - 0.5 &&
            a.y + a.depth > b.y + 0.5
          ) {
            return true;
          }
        }
      }
      return false;
    });
    expect(hasOverlap).toBe(false);

    // Also try typing an overlapping position via inspector
    const room1 = page.locator('#plan-svg .room-node').first();
    await room1.click();
    await page.getByTestId('input-room-width').fill(`12' 0"`);
    await page.getByTestId('input-room-width').press('Enter');
    // Since Room 2 sits flush at x=10', widening Room 1 to 12' is rejected!
    await expect(page.getByTestId('input-room-width')).toHaveAttribute('aria-invalid', 'true');
  });

  test('edits wall height directly in Front Elevation and syncs live across Side Elevation and Inspector', async ({ page }) => {
    await page.getByRole('button', { name: 'New blank' }).click();

    // Draw a 12' x 10' room (default 8' wall height)
    const p1 = await worldFeetToPlanScreen(page, 2, 2);
    const p2 = await worldFeetToPlanScreen(page, 14, 12);
    await page.mouse.move(p1.x, p1.y);
    await page.mouse.down();
    await page.mouse.move(p2.x, p2.y, { steps: 8 });
    await page.mouse.up();

    await expect(page.getByTestId('input-room-height')).toHaveValue(`8' 0"`);

    // Drag the top handle in Front Elevation upward to raise the wall to 10' 0"
    const topHandle = page.locator('#front-svg [data-action="elev-resize"][data-handle="top"]');
    await expect(topHandle).toBeVisible();
    const box = await topHandle.boundingBox();
    const pxFor2Ft = await page.evaluate(() => {
      const app = window.__footprintApp;
      const frontRect = document.getElementById('front-svg').getBoundingClientRect();
      const sideRect = document.getElementById('side-svg').getBoundingClientRect();
      const groundY = Math.max(48, Math.round(frontRect.height) - 30);
      const room = app.project.rooms[0];
      const elevScale = Math.max(
        0.006,
        Math.min(
          app.camera.pxPerMm,
          Math.max(40, Math.round(frontRect.width) - 88) / Math.max(room.width, 3000),
          Math.max(40, Math.round(sideRect.width) - 88) / Math.max(room.depth, 3000),
          Math.max(40, groundY - 28) / (9 * 304.8)
        )
      );
      return 2 * 304.8 * elevScale;
    });

    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - pxFor2Ft, { steps: 10 });
    await page.mouse.up();

    await expect(page.getByTestId('input-room-height')).toHaveValue(`10' 0"`);
    // Both Front and upright Side elevation labels reflect 10' immediately
    await expect(page.locator('#front-svg .elev-room')).toContainText(`H 10'`);
    await expect(page.locator('#side-svg .elev-room')).toContainText(`H 10'`);

    // Now edit wall height directly from the upright Side Elevation (drag top handle upward by +2' -> 12' 0")
    const sideHeightHandle = page.locator('#side-svg [data-action="elev-resize"][data-handle="top"]');
    await expect(sideHeightHandle).toBeVisible();
    const sBox = await sideHeightHandle.boundingBox();
    const pxFor2FtAfter = await page.evaluate(() => {
      const app = window.__footprintApp;
      const frontRect = document.getElementById('front-svg').getBoundingClientRect();
      const sideRect = document.getElementById('side-svg').getBoundingClientRect();
      const groundY = Math.max(48, Math.round(frontRect.height) - 30);
      const room = app.project.rooms[0];
      const elevScale = Math.max(
        0.006,
        Math.min(
          app.camera.pxPerMm,
          Math.max(40, Math.round(frontRect.width) - 88) / Math.max(room.width, 3000),
          Math.max(40, Math.round(sideRect.width) - 88) / Math.max(room.depth, 3000),
          Math.max(40, groundY - 28) / Math.max(room.height, 9 * 304.8)
        )
      );
      return 2 * 304.8 * elevScale;
    });
    await page.mouse.move(sBox.x + sBox.width / 2, sBox.y + sBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(sBox.x + sBox.width / 2, sBox.y + sBox.height / 2 - pxFor2FtAfter, { steps: 10 });
    await page.mouse.up();

    await expect(page.getByTestId('input-room-height')).toHaveValue(`12' 0"`);
    await expect(page.locator('#front-svg .elev-room')).toContainText(`H 12'`);
    await expect(page.locator('#side-svg .elev-room')).toContainText(`H 12'`);
  });

  test('toggles between Imperial (ft/in) and Metric (m / m²) cleanly', async ({ page }) => {
    await expect(page.getByTestId('metric-total-area')).toContainText('sq ft');
    await expect(page.getByTestId('metric-total-perimeter')).toContainText(`'`);

    await page.getByRole('button', { name: 'Metric' }).click();

    await expect(page.getByTestId('metric-total-area')).toContainText('m²');
    await expect(page.getByTestId('metric-total-perimeter')).toContainText('m');
    // 552 sq ft = 51.28 m² => 51.3 m²
    await expect(page.getByTestId('metric-total-area')).toHaveText('51.3 m²');
    // Ground datum labels switch cleanly to metric (both upright elevations show 0.00 m ground)
    await expect(page.locator('#front-svg')).toContainText('0.00 m ground');
    await expect(page.locator('#side-svg')).toContainText('0.00 m ground');

    await page.getByRole('button', { name: 'ft / in' }).click();
    await expect(page.getByTestId('metric-total-area')).toHaveText('552 sq ft');
    await expect(page.locator('#front-svg')).toContainText(`0' 0" ground`);
  });

  test('supports single-step Undo/Redo after inspector Enter edit, Duplicate, Delete, and Plan-only toggle', async ({ page }) => {
    await page.getByRole('button', { name: 'New blank' }).click();

    // Draw a 10' x 10' room
    const p1 = await worldFeetToPlanScreen(page, 0, 0);
    const p2 = await worldFeetToPlanScreen(page, 10, 10);
    await page.mouse.move(p1.x, p1.y);
    await page.mouse.down();
    await page.mouse.move(p2.x, p2.y, { steps: 8 });
    await page.mouse.up();

    // Edit width via inspector + Enter (must only push ONE undo entry!)
    await page.getByTestId('input-room-width').fill(`14' 0"`);
    await page.getByTestId('input-room-width').press('Enter');
    await expect(page.getByTestId('metric-total-area')).toHaveText('140 sq ft');

    // Single Undo restores 10' x 10' (100 sq ft) immediately
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByTestId('metric-total-area')).toHaveText('100 sq ft');

    // Redo restores 140 sq ft
    await page.getByRole('button', { name: 'Redo' }).click();
    await expect(page.getByTestId('metric-total-area')).toHaveText('140 sq ft');

    // Duplicate places a non-overlapping adjacent room (total 280 sq ft)
    await page.getByRole('button', { name: 'Duplicate' }).click();
    await expect(page.locator('#plan-svg .room-node')).toHaveCount(2);
    await expect(page.getByTestId('metric-total-area')).toHaveText('280 sq ft');

    // Delete removes the duplicate
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.locator('#plan-svg .room-node')).toHaveCount(1);

    // Toggle Elevations off -> Plan-only mode hides elevation panes cleanly
    await page.getByRole('button', { name: 'Elevations' }).click();
    await expect(page.locator('#front-pane')).toBeHidden();
    await expect(page.locator('#side-pane')).toBeHidden();

    // Toggle Elevations back on + switch South -> North and East -> West (only 2 elevations shown at once)
    await page.getByRole('button', { name: 'Elevations' }).click();
    await expect(page.locator('#side-pane')).toBeVisible();
    await page.getByRole('button', { name: 'North', exact: true }).click();
    await expect(page.locator('#front-title')).toHaveText('North elevation');
    await page.getByRole('button', { name: 'West', exact: true }).click();
    await expect(page.locator('#side-title')).toHaveText('West elevation');
    await expect(page.locator('#front-pane, #side-pane')).toHaveCount(2);

    // Saved thumbnail uses isolated <img> instead of inline <svg>
    await expect(page.locator('#saved-list img')).toHaveCount(2);
  });

  test('persists drawn rooms and SVG in localStorage across reload and exports PNG & SVG downloads', async ({ page }) => {
    await page.getByRole('button', { name: 'New blank' }).click();

    const p1 = await worldFeetToPlanScreen(page, 0, 0);
    const p2 = await worldFeetToPlanScreen(page, 10, 8);
    await page.mouse.move(p1.x, p1.y);
    await page.mouse.down();
    await page.mouse.move(p2.x, p2.y, { steps: 8 });
    await page.mouse.up();

    // Wait for debounced save to finish
    await expect(page.locator('#tb-saved-indicator')).toHaveText('Saved SVG');

    // Reload page and confirm room persists
    await page.reload();
    await expect(page.locator('#plan-svg .room-node')).toHaveCount(1);
    await expect(page.getByTestId('metric-total-area')).toHaveText('80 sq ft');
    await expect(page.getByTestId('metric-total-perimeter')).toHaveText(`36' 0"`);

    // Verify SVG download
    const svgDownloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'SVG', exact: true }).click();
    const svgDownload = await svgDownloadPromise;
    expect(svgDownload.suggestedFilename()).toMatch(/\.svg$/);

    // Verify PNG download
    const pngDownloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download PNG' }).click();
    const pngDownload = await pngDownloadPromise;
    expect(pngDownload.suggestedFilename()).toMatch(/\.png$/);
  });

  test('supports Plan resize handle clamping, Alt snap bypass, 1D elevation drag clamping, and keyboard shortcuts', async ({ page }) => {
    await page.getByRole('button', { name: 'New blank' }).click();

    // Draw Room 1: 10' x 10' at (0, 0)
    const r1a = await worldFeetToPlanScreen(page, 0, 0);
    const r1b = await worldFeetToPlanScreen(page, 10, 10);
    await page.mouse.move(r1a.x, r1a.y);
    await page.mouse.down();
    await page.mouse.move(r1b.x, r1b.y, { steps: 6 });
    await page.mouse.up();

    // Draw Room 2: 8' x 10' at (14, 0) (4' gap)
    const r2a = await worldFeetToPlanScreen(page, 14, 0);
    const r2b = await worldFeetToPlanScreen(page, 22, 10);
    await page.mouse.move(r2a.x, r2a.y);
    await page.mouse.down();
    await page.mouse.move(r2b.x, r2b.y, { steps: 6 });
    await page.mouse.up();

    // Drag Room 2's west resize handle past x=10' (to x=6') -> clamps flush at x=10' (12' x 10')
    const westHandle = page.locator('#plan-svg [data-action="resize"][data-handle="w"]');
    const wBox = await westHandle.boundingBox();
    const targetX = await worldFeetToPlanScreen(page, 6, 5);
    await page.mouse.move(wBox.x + wBox.width / 2, wBox.y + wBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(targetX.x, wBox.y + wBox.height / 2, { steps: 10 });
    await page.mouse.up();

    await expect(page.getByTestId('input-room-width')).toHaveValue(`12' 0"`);
    await expect(page.getByTestId('metric-total-area')).toHaveText('220 sq ft');

    // Keyboard Undo (Ctrl+Z) restores 8' 0" width (180 sq ft)
    await page.keyboard.press('Control+z');
    await expect(page.getByTestId('metric-total-area')).toHaveText('180 sq ft');

    // Drag Room 2 horizontally in Front Elevation toward Room 1 (past x=10') -> 1D clamp stops flush at x=10'!
    const frontRoom2 = page.locator('#front-svg .elev-room.is-selected .elev-body');
    const fBox = await frontRoom2.boundingBox();
    const pxFor8Ft = await page.evaluate(() => 8 * 304.8 * window.__footprintApp.camera.pxPerMm);
    await page.mouse.move(fBox.x + fBox.width / 2, fBox.y + fBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(fBox.x + fBox.width / 2 - pxFor8Ft, fBox.y + fBox.height / 2, { steps: 10 });
    await page.mouse.up();

    // Room 2 now sits flush at x=10' (overall 18' x 10', perimeter 56' 0")
    await expect(page.getByTestId('metric-total-perimeter')).toHaveText(`56' 0"`);

    // ArrowLeft nudge into Room 1 is blocked (cannot overlap)
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator('#toast')).toContainText('Cannot overlap another room');

    // ArrowRight nudges Room 2 away by 6" (snap step) -> perimeter splits back to 40' + 36' = 76' 0"
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('metric-total-perimeter')).toHaveText(`76' 0"`);

    // Keyboard Delete removes Room 2
    await page.keyboard.press('Delete');
    await expect(page.locator('#plan-svg .room-node')).toHaveCount(1);

    // Alt-key snap bypass draws a non-6"-grid width (e.g. fractional inches)
    const a1 = await worldFeetToPlanScreen(page, 12.17, 1.13);
    const a2 = await worldFeetToPlanScreen(page, 18.42, 7.38);
    await page.keyboard.down('Alt');
    await page.mouse.move(a1.x, a1.y);
    await page.mouse.down();
    await page.mouse.move(a2.x, a2.y, { steps: 6 });
    await page.mouse.up();
    await page.keyboard.up('Alt');

    const altWidth = await page.getByTestId('input-room-width').inputValue();
    // 6.25' = 6' 3", not a multiple of 6"
    expect(altWidth).not.toMatch(/0"|6"$/);

    // Right-click drag engages pan cleanly without drawing or moving rooms
    const beforePan = await page.evaluate(() => ({
      panX: window.__footprintApp.camera.panX,
      panY: window.__footprintApp.camera.panY,
      rooms: window.__footprintApp.project.rooms.length,
    }));
    const panStart = await worldFeetToPlanScreen(page, 5, 5);
    await page.mouse.move(panStart.x, panStart.y);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(panStart.x + 80, panStart.y + 45, { steps: 6 });
    await page.mouse.up({ button: 'right' });

    const afterPan = await page.evaluate(() => ({
      panX: window.__footprintApp.camera.panX,
      panY: window.__footprintApp.camera.panY,
      rooms: window.__footprintApp.project.rooms.length,
    }));
    expect(afterPan.panX).toBeCloseTo(beforePan.panX + 80, 1);
    expect(afterPan.panY).toBeCloseTo(beforePan.panY + 45, 1);
    expect(afterPan.rooms).toBe(beforePan.rooms);
  });

  test('activates an inline cursor on a selected rectangle so typing labels it immediately', async ({ page }) => {
    await page.getByRole('button', { name: 'New blank' }).click();

    // Draw a 12' x 10' rectangle -> inline label cursor activates immediately
    const p1 = await worldFeetToPlanScreen(page, 2, 2);
    const p2 = await worldFeetToPlanScreen(page, 14, 12);
    await page.mouse.move(p1.x, p1.y);
    await page.mouse.down();
    await page.mouse.move(p2.x, p2.y, { steps: 6 });
    await page.mouse.up();

    const inlineInput = page.getByTestId('inline-room-label');
    await expect(inlineInput).toBeVisible();
    await expect(inlineInput).toBeFocused();

    // Verify inline input is actually positioned inside the selected room rectangle
    const roomBox = await page.locator('#plan-svg .room-node .room-body').first().boundingBox();
    const inputBox = await inlineInput.boundingBox();
    expect(inputBox.x + inputBox.width / 2).toBeGreaterThan(roomBox.x);
    expect(inputBox.x + inputBox.width / 2).toBeLessThan(roomBox.x + roomBox.width);
    expect(inputBox.y + inputBox.height / 2).toBeGreaterThan(roomBox.y);
    expect(inputBox.y + inputBox.height / 2).toBeLessThan(roomBox.y + roomBox.height);

    // Type immediately to label the room and press Enter
    await page.keyboard.type('Home office');
    await page.keyboard.press('Enter');

    await expect(inlineInput).toBeHidden();
    await expect(page.locator('#plan-svg .room-node')).toContainText('Home office');
    await expect(page.locator('#front-svg .elev-room')).toContainText('Home office');
    await expect(page.locator('#room-name')).toHaveValue('Home office');

    // Click existing rectangle -> cursor activates again for instant relabeling
    await page.locator('#plan-svg .room-node').first().click();
    await expect(inlineInput).toBeVisible();
    await expect(inlineInput).toBeFocused();
    await page.keyboard.type('Guest suite');
    await page.keyboard.press('Enter');

    await expect(page.locator('#plan-svg .room-node')).toContainText('Guest suite');
    await expect(page.locator('#side-svg .elev-room')).toContainText('Guest suite');

    // Sidebar rename pushes a single Undo snapshot (parity with inline labeling)
    await page.locator('#room-name').fill('Library');
    await expect(page.locator('#plan-svg .room-node')).toContainText('Library');
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.locator('#plan-svg .room-node')).toContainText('Guest suite');
  });

  test('supports adding a second story with 1st-floor underlay, stacked elevations, and combined square footage', async ({ page }) => {
    // Starter plan has 4 rooms on 1st story totaling 552 sq ft (Living is 9' tall -> 2nd floor baseZ = 9' 0")
    await page.getByRole('button', { name: '+ 2nd story' }).click();

    await expect(page.locator('#story-2-btn')).toHaveText('2nd');
    await expect(page.getByTestId('story-underlay')).toBeVisible();
    // 2nd story Plan starts with 0 rooms on 2F, while elevations still show all 4 1F rooms
    await expect(page.locator('#plan-svg .room-node')).toHaveCount(0);
    await expect(page.locator('#front-svg .elev-room')).toHaveCount(4);

    // Draw a 16' x 14' Primary Suite directly above the 1st-floor Living Room (snapping to 1F walls!)
    const p1 = await worldFeetToPlanScreen(page, 0, 0);
    const p2 = await worldFeetToPlanScreen(page, 16, 14);
    await page.mouse.move(p1.x, p1.y);
    await page.mouse.down();
    await page.mouse.move(p2.x, p2.y, { steps: 8 });
    await page.mouse.up();
    await page.keyboard.type('Primary suite');
    await page.keyboard.press('Enter');

    // 2nd story room sits at baseZ = 9' 0" above the 9' living room, default height = 8' 0"
    await expect(page.locator('#plan-svg .room-node')).toHaveCount(1);
    await expect(page.locator('#front-svg .elev-room')).toHaveCount(5);
    await expect(page.locator('#side-svg .elev-room')).toHaveCount(5);
    await expect(page.getByTestId('input-room-basez')).toHaveValue(`9' 0"`);
    await expect(page.getByTestId('input-room-height')).toHaveValue(`8' 0"`);

    // Combined Total Area = 552 + 224 = 776 sq ft with 1F / 2F breakdown
    await expect(page.getByTestId('metric-total-area')).toHaveText('776 sq ft');
    await expect(page.getByTestId('metric-area-breakdown')).toContainText('1F 552 sq ft · 2F 224 sq ft');
    // 2nd floor perimeter = 2*(16+14) = 60' 0"
    await expect(page.getByTestId('metric-total-perimeter')).toHaveText(`60' 0"`);

    // Switch back to 1st floor -> shows original 4 rooms and 116' 0" 1F perimeter
    await page.getByRole('button', { name: '1st', exact: true }).click();
    await expect(page.locator('#plan-svg .room-node')).toHaveCount(4);
    await expect(page.getByTestId('metric-total-perimeter')).toHaveText(`116' 0"`);
    await expect(page.getByTestId('metric-total-area')).toHaveText('776 sq ft');
  });

  test('supports single-room Ctrl+C/X/V copy-cut-paste on same story and across stories', async ({ page }) => {
    await page.getByRole('button', { name: 'New blank' }).click();

    // Draw a 10' x 8' room at (0, 0) -> inline label cursor activates immediately
    const p1 = await worldFeetToPlanScreen(page, 0, 0);
    const p2 = await worldFeetToPlanScreen(page, 10, 8);
    await page.mouse.move(p1.x, p1.y);
    await page.mouse.down();
    await page.mouse.move(p2.x, p2.y, { steps: 6 });
    await page.mouse.up();

    // Immediately press Ctrl+C then Ctrl+V while inline label is untouched (shortcut pass-through!)
    await expect(page.getByTestId('inline-room-label')).toBeFocused();
    await page.keyboard.press('Control+c');
    await page.keyboard.press('Control+v');

    await expect(page.locator('#plan-svg .room-node')).toHaveCount(2);
    await expect(page.getByTestId('metric-total-area')).toHaveText('160 sq ft');

    // Consecutive Ctrl+V tiles a 3rd non-overlapping room cleanly (240 sq ft)
    await page.keyboard.press('Control+v');
    await expect(page.locator('#plan-svg .room-node')).toHaveCount(3);
    await expect(page.getByTestId('metric-total-area')).toHaveText('240 sq ft');

    // Cut (Ctrl+X) removes the selected 3rd room; Ctrl+V restores it cleanly
    await page.keyboard.press('Control+x');
    await expect(page.locator('#plan-svg .room-node')).toHaveCount(2);
    await expect(page.getByTestId('metric-total-area')).toHaveText('160 sq ft');

    await page.keyboard.press('Control+v');
    await expect(page.locator('#plan-svg .room-node')).toHaveCount(3);
    await expect(page.getByTestId('metric-total-area')).toHaveText('240 sq ft');

    // Cross-story paste: copy on 1st story, switch to 2nd story, paste at exact aligned (x, y) & 2F baseZ
    const srcPos = await page.evaluate(() => {
      const r = window.__footprintApp.project.rooms.find((rm) => rm.id === window.__footprintApp.selectedId);
      return { x: r.x, y: r.y };
    });
    await page.keyboard.press('Control+c');
    await page.getByRole('button', { name: '+ 2nd story' }).click();
    await expect(page.locator('#plan-svg .room-node')).toHaveCount(0);

    await page.keyboard.press('Control+v');
    await expect(page.locator('#plan-svg .room-node')).toHaveCount(1);
    await expect(page.getByTestId('input-room-basez')).toHaveValue(`8' 0"`);
    const pastedPos = await page.evaluate(() => {
      const r = window.__footprintApp.project.rooms.find((rm) => rm.id === window.__footprintApp.selectedId);
      return { x: r.x, y: r.y, story: r.story };
    });
    expect(pastedPos.story).toBe(2);
    expect(Math.abs(pastedPos.x - srcPos.x)).toBeLessThan(1);
    expect(Math.abs(pastedPos.y - srcPos.y)).toBeLessThan(1);
  });

  test('supports Ctrl+Click multiselect, multi-room copy/paste (2+ rooms), group move, and group delete/undo', async ({ page }) => {
    // Starter plan has 4 rooms: Living room (16x14), Kitchen (12x10), Bedroom (12x12), Bath (8x8)
    const livingBody = page.locator('#plan-svg .room-node', { hasText: 'Living room' }).locator('.room-body');
    const kitchenBody = page.locator('#plan-svg .room-node', { hasText: 'Kitchen' }).locator('.room-body');

    // Click Living room, then Ctrl+Click Kitchen -> 2 rooms selected
    await livingBody.click();
    await kitchenBody.click({ modifiers: ['Control'] });

    await expect(page.locator('#plan-svg .room-node.is-selected')).toHaveCount(2);
    await expect(page.locator('#inspector-title')).toHaveText('2 rooms selected');
    await expect(page.getByTestId('multi-selection-state')).toBeVisible();
    await expect(page.getByTestId('multi-calc-area')).toHaveText('344 sq ft');
    await expect(page.locator('#plan-svg .multi-select-box')).toHaveCount(1);

    // Copy & Paste 2-room group -> 6 rooms total, relative offset between Living & Kitchen preserved, zero overlap!
    await page.keyboard.press('Control+c');
    await page.keyboard.press('Control+v');

    await expect(page.locator('#plan-svg .room-node')).toHaveCount(6);
    await expect(page.locator('#plan-svg .room-node.is-selected')).toHaveCount(2);
    await expect(page.getByTestId('metric-total-area')).toHaveText('896 sq ft'); // 552 + 344

    // Verify pasted pair kept exact relative offset (Kitchen sits flush right of Living: dx = 16', dy = 0)
    const groupCheck = await page.evaluate(() => {
      const app = window.__footprintApp;
      const pasted = app.selectedIds.map((id) => app.project.rooms.find((r) => r.id === id));
      const pLiving = pasted.find((r) => r.name.startsWith('Living'));
      const pKitchen = pasted.find((r) => r.name.startsWith('Kitchen'));
      // Check pairwise non-overlap across all 6 rooms
      let anyOverlap = false;
      for (let i = 0; i < app.project.rooms.length; i++) {
        for (let j = i + 1; j < app.project.rooms.length; j++) {
          const a = app.project.rooms[i];
          const b = app.project.rooms[j];
          if (
            a.x < b.x + b.width - 0.5 &&
            a.x + a.width > b.x + 0.5 &&
            a.y < b.y + b.depth - 0.5 &&
            a.y + a.depth > b.y + 0.5
          ) {
            anyOverlap = true;
          }
        }
      }
      return {
        relXFt: Math.round((pKitchen.x - pLiving.x) / 304.8),
        relYFt: Math.round((pKitchen.y - pLiving.y) / 304.8),
        anyOverlap,
      };
    });
    expect(groupCheck.relXFt).toBe(16);
    expect(groupCheck.relYFt).toBe(0);
    expect(groupCheck.anyOverlap).toBe(false);

    // Delete removes both selected pasted rooms in one Undo step; Ctrl+Z restores both
    await page.keyboard.press('Delete');
    await expect(page.locator('#plan-svg .room-node')).toHaveCount(4);
    await expect(page.getByTestId('metric-total-area')).toHaveText('552 sq ft');

    await page.keyboard.press('Control+z');
    await expect(page.locator('#plan-svg .room-node')).toHaveCount(6);
    await expect(page.getByTestId('metric-total-area')).toHaveText('896 sq ft');
  });

  test('renders a clean, read-only architectural presentation view on mobile viewports', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await expect(page.locator('#plan-svg .room-node')).toHaveCount(4);

    // Mobile read-only banner is visible; desktop edit controls & inspector are hidden
    await expect(page.getByTestId('mobile-readonly-banner')).toBeVisible();
    await expect(page.locator('#tool-sketch')).toBeHidden();
    await expect(page.locator('#room-inspector-section')).toBeHidden();

    // Zero horizontal overflow on phone width
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);

    // Plan, Title Block stats, and both elevations render cleanly with non-squashed dimensions
    const boxes = await Promise.all([
      page.locator('#plan-pane').boundingBox(),
      page.locator('#titleblock-pane').boundingBox(),
      page.locator('#front-pane').boundingBox(),
      page.locator('#side-pane').boundingBox(),
    ]);
    for (const box of boxes) {
      expect(box.width).toBeGreaterThan(340);
      expect(box.height).toBeGreaterThan(150);
    }

    // Read-only guard: dragging or clicking Plan canvas does NOT create or select rooms
    const planBox = boxes[0];
    await page.mouse.move(planBox.x + 20, planBox.y + 50);
    await page.mouse.down();
    await page.mouse.move(planBox.x + 120, planBox.y + 150, { steps: 5 });
    await page.mouse.up();
    await expect(page.locator('#plan-svg .room-node')).toHaveCount(4);
    await expect(page.locator('#plan-svg .room-node.is-selected')).toHaveCount(0);

    // Viewing controls (Metric toggle & elevation view switcher) still work cleanly on mobile
    await page.getByRole('button', { name: 'Metric' }).click();
    await expect(page.getByTestId('metric-total-area')).toContainText('m²');
    await page.getByRole('button', { name: 'North', exact: true }).click();
    await expect(page.locator('#front-title')).toHaveText('North elevation');
  });

  test('loads an agent-generated MCP #p=... plan URL into the browser without overwriting prior saved plans', async ({ page }) => {
    // Generate a 2-story plan through the MCP protocol core (same code running at /mcp)
    const rpc = await handleMcpMessage({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'build_plan',
        arguments: {
          name: 'MCP Agent Cottage',
          unitSystem: 'imperial',
          rooms: [
            { name: 'Great room', width: 20, depth: 14, height: 9, tint: 'slate' },
            { name: 'Kitchen', width: 10, depth: 14, relativeTo: { room: 'Great room', side: 'east' }, tint: 'ochre' },
            { name: 'Loft', story: 2, width: 14, depth: 14, relativeTo: { room: 'Great room', side: 'over' }, tint: 'sage' },
          ],
        },
      },
    });
    const { planToken } = rpc.result.structuredContent;

    // Wait for initial starter plan to persist, then navigate to the agent-generated #p=... URL
    await expect(page.locator('#tb-saved-indicator')).toHaveText('Saved SVG');
    await page.goto(`/#p=${planToken}`);

    await expect(page.locator('#project-name-input')).toHaveValue('MCP Agent Cottage');
    await expect(page.locator('#plan-svg .room-node')).toHaveCount(2); // 2 rooms on 1st story
    await expect(page.locator('#front-svg .elev-room')).toHaveCount(3); // all 3 rooms stacked in elevation
    // 1F: 280 + 140 = 420 sq ft; 2F: 196 sq ft; total = 616 sq ft; 1F outer perimeter: 2*(30+14) = 88' 0"
    await expect(page.getByTestId('metric-total-area')).toHaveText('616 sq ft');
    await expect(page.getByTestId('metric-area-breakdown')).toContainText('1F 420 sq ft · 2F 196 sq ft');
    await expect(page.getByTestId('metric-total-perimeter')).toHaveText(`88' 0"`);

    // Prior starter plan is preserved in Saved in browser alongside the newly imported MCP plan
    await expect(page.locator('#saved-list li')).toHaveCount(2);
  });
});
