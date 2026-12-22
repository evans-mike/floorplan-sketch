// Playwright browser-weight, memory, DOM, and interaction latency benchmark suite.
// Run with: npm run bench
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';

async function getCdpMetrics(cdp) {
  await cdp.send('HeapProfiler.enable');
  await cdp.send('HeapProfiler.collectGarbage');
  const { metrics } = await cdp.send('Performance.getMetrics');
  const map = Object.fromEntries(metrics.map((m) => [m.name, m.value]));
  return {
    jsHeapUsedMB: Number((map.JSHeapUsedSize / (1024 * 1024)).toFixed(2)),
    jsHeapTotalMB: Number((map.JSHeapTotalSize / (1024 * 1024)).toFixed(2)),
    domNodes: Math.round(map.Nodes || 0),
    jsEventListeners: Math.round(map.JSEventListeners || 0),
    layoutCount: Math.round(map.LayoutCount || 0),
    recalcStyleCount: Math.round(map.RecalcStyleCount || 0),
    scriptDurationMs: Number(((map.ScriptDuration || 0) * 1000).toFixed(1)),
  };
}

async function seedRooms(page, countPerStory, stories = 1) {
  await page.evaluate(({ countPerStory, stories }) => {
    const app = window.__footprintApp;
    const rooms = [];
    const tints = ['slate', 'sage', 'ochre', 'mist', 'rose', 'indigo'];
    const ft = 304.8;
    const cols = Math.ceil(Math.sqrt(countPerStory));

    for (let s = 1; s <= stories; s++) {
      for (let i = 0; i < countPerStory; i++) {
        const col = i % cols;
        const row = Math.floor(i / cols);
        rooms.push({
          id: `bench_s${s}_${i}`,
          name: `${s}F Room ${i + 1}`,
          story: s,
          x: col * 10 * ft,
          y: row * 10 * ft,
          width: 10 * ft,
          depth: 10 * ft,
          height: 8 * ft,
          baseZ: s === 2 ? 8 * ft : 0,
          tint: tints[i % tints.length],
        });
      }
    }

    app.project.stories = stories === 2 ? [1, 2] : [1];
    app.project.story2BaseZMm = stories === 2 ? 8 * ft : null;
    app.project.rooms = rooms;
    app.selectedId = null;
    app.hoveredId = null;
    app.activeStory = stories === 2 ? 2 : 1;
    // Trigger full fit + save via Fit button
    document.getElementById('btn-fit').click();
  }, { countPerStory, stories });

  await page.waitForTimeout(350);
}

test.describe('Footprint browser weight & memory benchmarks', () => {
  test('collects payload, memory, DOM, storage, and drag latency baselines', async ({ page, context }) => {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Performance.enable');

    // 1. Cold load + resource weight
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    const navStart = Date.now();
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForFunction(() =>
      Object.keys(localStorage).some((k) => k.startsWith('footprint:v1:svg:'))
    );
    const loadWallMs = Date.now() - navStart;

    const payload = await page.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0];
      const resources = performance.getEntriesByType('resource');
      const localRes = resources.filter((r) => r.name.startsWith(location.origin));
      const extRes = resources.filter((r) => !r.name.startsWith(location.origin));

      const sum = (list, key) => list.reduce((acc, r) => acc + (r[key] || 0), 0);
      const docTransfer = nav?.transferSize || 0;
      const docDecoded = nav?.decodedBodySize || 0;

      return {
        localRequestCount: localRes.length + 1,
        localTransferKB: Number(((docTransfer + sum(localRes, 'transferSize')) / 1024).toFixed(1)),
        localDecodedKB: Number(((docDecoded + sum(localRes, 'decodedBodySize')) / 1024).toFixed(1)),
        externalRequestCount: extRes.length,
        domContentLoadedMs: Number((nav?.domContentLoadedEventEnd || 0).toFixed(1)),
        loadEventMs: Number((nav?.loadEventEnd || 0).toFixed(1)),
        breakdown: [
          { name: 'index.html', decodedKB: Number((docDecoded / 1024).toFixed(1)) },
          ...localRes.map((r) => ({
            name: new URL(r.name).pathname.replace(/^\//, ''),
            decodedKB: Number(((r.decodedBodySize || 0) / 1024).toFixed(1)),
          })),
        ].sort((a, b) => b.decodedKB - a.decodedKB),
      };
    });

    // Helper to benchmark a scene configuration
    async function measureScenario(label, countPerStory, stories, skipSeed = false) {
      if (!skipSeed) {
        await seedRooms(page, countPerStory, stories);
      }

      const cdpBefore = await getCdpMetrics(cdp);
      const svgStats = await page.evaluate(() => {
        const count = (id) => document.querySelectorAll(`#${id} *`).length;
        const svgKey = Object.keys(localStorage).find((k) => k.startsWith('footprint:v1:svg:'));
        const projKey = Object.keys(localStorage).find((k) => k.startsWith('footprint:v1:project:'));
        const svgBytes = svgKey ? (localStorage.getItem(svgKey) || '').length : 0;
        const projBytes = projKey ? (localStorage.getItem(projKey) || '').length : 0;
        return {
          totalRooms: window.__footprintApp.project.rooms.length,
          planSvgElements: count('plan-svg'),
          frontSvgElements: count('front-svg'),
          sideSvgElements: count('side-svg'),
          storedSvgKB: Number((svgBytes / 1024).toFixed(1)),
          storedJsonKB: Number((projBytes / 1024).toFixed(1)),
        };
      });

      // Benchmark 1: Hover across rooms (tests overlay-only path!)
      const roomBoxes = await page.locator('#plan-svg .room-node .room-body').evaluateAll((els) =>
        els.slice(0, 8).map((el) => {
          const r = el.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        })
      );
      const hoverBefore = await getCdpMetrics(cdp);
      const tHover0 = performance.now();
      for (const pt of roomBoxes) {
        await page.mouse.move(pt.x, pt.y);
      }
      const hoverMs = Number((performance.now() - tHover0).toFixed(1));
      const hoverAfter = await getCdpMetrics(cdp);

      // Benchmark 2: Live 1-click draw drag (15 pointermove steps in empty space, then cancel via tiny revert / undo)
      const planRect = await page.locator('#plan-svg').boundingBox();
      const drawStart = { x: planRect.x + 28, y: planRect.y + 28 };
      const drawEnd = { x: planRect.x + 120, y: planRect.y + 110 };
      const tDraw0 = performance.now();
      await page.mouse.move(drawStart.x, drawStart.y);
      await page.mouse.down();
      await page.mouse.move(drawEnd.x, drawEnd.y, { steps: 15 });
      const drawDragMs = Number((performance.now() - tDraw0).toFixed(1));
      await page.mouse.up();
      await page.keyboard.press('Escape');
      // Undo the drawn bench room so scene stays clean
      await page.getByRole('button', { name: 'Undo' }).click();

      // Benchmark 3: Move drag on first room (15 pointermove steps)
      const firstBox = await page.locator('#plan-svg .room-node .room-body').first().boundingBox();
      const tMove0 = performance.now();
      await page.mouse.move(firstBox.x + firstBox.width / 2, firstBox.y + firstBox.height / 2);
      await page.mouse.down();
      await page.mouse.move(
        firstBox.x + firstBox.width / 2 - 40,
        firstBox.y + firstBox.height / 2 - 30,
        { steps: 15 }
      );
      const moveDragMs = Number((performance.now() - tMove0).toFixed(1));
      await page.mouse.up();
      await page.getByRole('button', { name: 'Undo' }).click();

      // Benchmark 4: Pure in-browser render & standalone SVG build timings (no Playwright IPC overhead)
      const inPageTimings = await page.evaluate(async () => {
        const mod = await import('/src/svg-render.js');
        const app = window.__footprintApp;

        // Measure pure standalone SVG sheet build
        const tSvg0 = performance.now();
        mod.buildStandaloneSheetSvg(app.project, {
          showElevations: true,
          frontDirection: app.frontDirection,
          sideDirection: app.sideDirection,
          showPerimeterDims: true,
          activeStory: app.activeStory,
        });
        const standaloneSvgBuildMs = Number((performance.now() - tSvg0).toFixed(2));

        // Measure pure geometry union metrics (area + exterior perimeter segments)
        const geom = await import('/src/geometry.js');
        const tGeom0 = performance.now();
        for (let i = 0; i < 20; i++) {
          geom.computePlanMetrics(app.project.rooms);
        }
        const computeMetricsAvgMs = Number(((performance.now() - tGeom0) / 20).toFixed(3));

        return { standaloneSvgBuildMs, computeMetricsAvgMs };
      });

      const cdpAfter = await getCdpMetrics(cdp);

      return {
        label,
        ...svgStats,
        jsHeapUsedMB: cdpAfter.jsHeapUsedMB,
        jsHeapTotalMB: cdpAfter.jsHeapTotalMB,
        domNodes: cdpBefore.domNodes,
        jsEventListeners: cdpBefore.jsEventListeners,
        hoverTotalMs: hoverMs,
        hoverStepAvgMs: roomBoxes.length ? Number((hoverMs / roomBoxes.length).toFixed(2)) : 0,
        hoverLayoutsDelta: Math.max(0, hoverAfter.layoutCount - hoverBefore.layoutCount),
        drawDrag15StepsMs: drawDragMs,
        drawStepAvgMs: Number((drawDragMs / 15).toFixed(2)),
        moveDrag15StepsMs: moveDragMs,
        moveStepAvgMs: Number((moveDragMs / 15).toFixed(2)),
        ...inPageTimings,
      };
    }

    const scenarios = [];
    scenarios.push(await measureScenario('Starter (4 rooms, 1F)', 4, 1, true));
    scenarios.push(await measureScenario('Medium house (20 rooms, 2F)', 10, 2, false));
    scenarios.push(await measureScenario('Large building (50 rooms, 2F)', 25, 2, false));

    const results = {
      capturedAt: new Date().toISOString(),
      viewport: '1440x900',
      loadWallMs,
      payload,
      scenarios,
    };

    const outPath = path.resolve(process.cwd(), 'benchmark-results.json');
    fs.writeFileSync(outPath, JSON.stringify(results, null, 2));
    console.log('\n=== FOOTPRINT BENCHMARK RESULTS ===');
    console.log(JSON.stringify(results, null, 2));

    // Regression guardrails (baseline budgets for future features)
    expect(payload.localDecodedKB).toBeLessThan(260);
    expect(scenarios[0].jsHeapUsedMB).toBeLessThan(12);
    expect(scenarios[2].jsHeapUsedMB).toBeLessThan(20);
    expect(scenarios[2].standaloneSvgBuildMs).toBeLessThan(25);
    expect(scenarios[2].computeMetricsAvgMs).toBeLessThan(10);
  });
});
