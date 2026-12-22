import {
  DEFAULT_WALL_HEIGHT_MM,
  SNAP_PRESETS,
  MM_PER_FOOT,
  MM_PER_METER,
  formatLength,
  formatArea,
  parseLength,
} from './units.js';
import {
  ROOM_TINTS,
  generateId,
  createBlankProject,
  computeBounds,
  HistoryStack,
  getTint,
} from './state.js';
import {
  snapAxisPoint,
  getPlanCandidates,
  getElevationZCandidates,
  snapMovedRoom,
} from './snap.js';
import {
  computePlanMetrics,
  roomPerimeterMm,
  overlapsAny,
  clampDrawRect,
  resolveMovePosition,
  resolveAxisMove,
  clampResizeRect,
  findNonOverlappingDuplicatePos,
} from './geometry.js';
import {
  renderPlanViewSvg,
  renderFrontElevationSvg,
  renderSideElevationSvg,
  buildStandaloneSheetSvg,
} from './svg-render.js';
import {
  listProjects,
  loadProject,
  loadProjectSvg,
  saveProject,
  deleteProject,
  loadInitialProject,
  getStorageSummary,
} from './storage.js';
import { downloadPng, downloadSvg } from './export.js';

// Minimum room dimension (1 ft / 30 cm) to prevent accidental micro-clicks creating junk rectangles
const MIN_ROOM_MM = 152.4; // 6"

const app = {
  project: null,
  history: new HistoryStack(60),
  selectedId: null,
  hoveredId: null,

  // Interaction tool: 'sketch' (unified: drag empty to draw, drag room to move) or 'pan'
  tool: 'sketch',
  spacePanning: false,

  // View options
  showElevations: true,
  showPerimeterDims: true,
  frontDirection: 'south', // 'south' | 'north'
  sideDirection: 'east',   // 'east' | 'west'
  sideMode: 'aligned',     // 'aligned' | 'upright'

  // Snap config
  snapEnabled: true,
  snapStepMm: 6 * 25.4, // 6" default in imperial

  // Shared orthographic camera (pxPerMm is uniform across Plan, Front, and Side!)
  camera: {
    pxPerMm: 0.045,
    panX: 100,
    panY: 90,
  },

  // Active pointer interaction
  drag: null,
  draftRect: null,
  snapGuides: null,

  // Debounced SVG save timer
  saveTimer: null,
};

// DOM references
const el = {
  projectNameInput: document.getElementById('project-name-input'),
  toolSketch: document.getElementById('tool-sketch'),
  toolPan: document.getElementById('tool-pan'),
  unitImperial: document.getElementById('unit-imperial'),
  unitMetric: document.getElementById('unit-metric'),
  toggleSnap: document.getElementById('toggle-snap'),
  snapStepSelect: document.getElementById('snap-step-select'),
  toggleElevations: document.getElementById('toggle-elevations'),
  togglePerimeter: document.getElementById('toggle-perimeter'),
  btnFit: document.getElementById('btn-fit'),
  btnUndo: document.getElementById('btn-undo'),
  btnRedo: document.getElementById('btn-redo'),
  btnNewBlank: document.getElementById('btn-new-blank'),
  btnDownloadSvg: document.getElementById('btn-download-svg'),
  btnDownloadPng: document.getElementById('btn-download-png'),

  sheetGrid: document.getElementById('sheet-grid'),
  sidePane: document.getElementById('side-pane'),
  frontPane: document.getElementById('front-pane'),
  titleblockPane: document.getElementById('titleblock-pane'),
  planSvg: document.getElementById('plan-svg'),
  frontSvg: document.getElementById('front-svg'),
  sideSvg: document.getElementById('side-svg'),
  zoomReadout: document.getElementById('zoom-readout'),

  frontTitle: document.getElementById('front-title'),
  frontHint: document.getElementById('front-hint'),
  sideTitle: document.getElementById('side-title'),
  btnFrontDir: document.getElementById('btn-front-dir'),
  btnSideDir: document.getElementById('btn-side-dir'),
  btnSideMode: document.getElementById('btn-side-mode'),

  tbProjectName: document.getElementById('tb-project-name'),
  tbSavedIndicator: document.getElementById('tb-saved-indicator'),
  tbWallDefault: document.getElementById('tb-wall-default'),
  tbStorageInfo: document.getElementById('tb-storage-info'),
  metricTotalArea: document.getElementById('metric-total-area'),
  metricTotalPerimeter: document.getElementById('metric-total-perimeter'),
  metricOverallBounds: document.getElementById('metric-overall-bounds'),
  metricRoomCount: document.getElementById('metric-room-count'),

  roomActions: document.getElementById('room-actions'),
  btnDupRoom: document.getElementById('btn-dup-room'),
  btnDelRoom: document.getElementById('btn-del-room'),
  noSelectionState: document.getElementById('no-selection-state'),
  defaultWallInput: document.getElementById('default-wall-input'),
  roomForm: document.getElementById('room-form'),
  roomName: document.getElementById('room-name'),
  roomWidth: document.getElementById('room-width'),
  roomDepth: document.getElementById('room-depth'),
  roomHeight: document.getElementById('room-height'),
  roomBaseZ: document.getElementById('room-basez'),
  roomX: document.getElementById('room-x'),
  roomY: document.getElementById('room-y'),
  roomCalcArea: document.getElementById('room-calc-area'),
  roomCalcPerim: document.getElementById('room-calc-perim'),
  tintSwatches: document.getElementById('tint-swatches'),

  roomList: document.getElementById('room-list'),
  roomListSummary: document.getElementById('room-list-summary'),
  savedList: document.getElementById('saved-list'),
  btnSaveCopy: document.getElementById('btn-save-copy'),
  toast: document.getElementById('toast'),
};

function showToast(msg) {
  el.toast.textContent = msg;
  el.toast.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => {
    el.toast.classList.add('hidden');
  }, 2400);
}

function getSvgSize(svgEl) {
  const rect = svgEl.getBoundingClientRect();
  return {
    width: Math.max(100, Math.round(rect.width)),
    height: Math.max(80, Math.round(rect.height)),
  };
}

function getGroundYFront() {
  const { height } = getSvgSize(el.frontSvg);
  return Math.max(48, height - 30);
}

function getGroundXSide() {
  return 34;
}

function getSelectedRoom() {
  return app.project.rooms.find((r) => r.id === app.selectedId) || null;
}

function nextRoomName() {
  const count = app.project.rooms.length + 1;
  return `Room ${count}`;
}

function nextRoomTint() {
  return ROOM_TINTS[app.project.rooms.length % ROOM_TINTS.length].id;
}

function populateSnapOptions() {
  const presets = SNAP_PRESETS[app.project.unitSystem];
  el.snapStepSelect.innerHTML = '';
  for (const p of presets) {
    const opt = document.createElement('option');
    opt.value = String(p.mm);
    opt.textContent = p.label;
    el.snapStepSelect.appendChild(opt);
  }
  // Pick closest preset to current snapStepMm or sensible default (index 2: 6" / 10cm)
  let best = presets[2];
  let bestDiff = Infinity;
  for (const p of presets) {
    const d = Math.abs(p.mm - app.snapStepMm);
    if (d < bestDiff) {
      bestDiff = d;
      best = p;
    }
  }
  app.snapStepMm = best.mm;
  el.snapStepSelect.value = String(best.mm);
}

function fitToView() {
  const planSize = getSvgSize(el.planSvg);
  const bounds = computeBounds(app.project.rooms);
  const margin = 76;

  const availW = Math.max(100, planSize.width - margin * 2);
  const availH = Math.max(100, planSize.height - margin * 2);

  let pxPerMm = Math.min(
    availW / Math.max(bounds.width, 3000),
    availH / Math.max(bounds.depth, 3000)
  );

  // Ensure wall heights comfortably fit in front & side elevation panes
  if (app.showElevations) {
    const frontSize = getSvgSize(el.frontSvg);
    const sideSize = getSvgSize(el.sideSvg);
    const maxZ = Math.max(bounds.maxZ, 9 * MM_PER_FOOT);
    const maxElevScale = Math.min(
      Math.max(40, frontSize.height - 62) / maxZ,
      Math.max(40, sideSize.width - 62) / maxZ
    );
    pxPerMm = Math.min(pxPerMm, maxElevScale);
  }

  app.camera.pxPerMm = Math.max(0.006, Math.min(pxPerMm, 0.22));
  app.camera.panX = (planSize.width - bounds.width * app.camera.pxPerMm) / 2 - bounds.minX * app.camera.pxPerMm;
  app.camera.panY = (planSize.height - bounds.depth * app.camera.pxPerMm) / 2 - bounds.minY * app.camera.pxPerMm;

  renderAll();
}

function persistNow() {
  clearTimeout(app.saveTimer);
  const svgMarkup = buildStandaloneSheetSvg(app.project, {
    showElevations: app.showElevations,
    frontDirection: app.frontDirection,
    sideDirection: app.sideDirection,
    showPerimeterDims: app.showPerimeterDims,
  });
  const res = saveProject(app.project, svgMarkup);
  if (!res.ok) {
    el.tbSavedIndicator.textContent = 'Storage full';
    showToast('Browser storage full — delete old plans to keep saving');
  } else if (!res.svgSaved) {
    el.tbSavedIndicator.textContent = 'Saved (no SVG)';
    showToast('Storage nearly full — plan saved without SVG thumbnail');
  } else {
    el.tbSavedIndicator.textContent = 'Saved SVG';
  }
  updateStorageDisplay();
  renderSavedPlansList();
}

function scheduleSave() {
  el.tbSavedIndicator.textContent = 'Saving…';
  clearTimeout(app.saveTimer);
  app.saveTimer = setTimeout(() => {
    persistNow();
  }, 220);
}

function updateStorageDisplay() {
  const { kb, svgCount } = getStorageSummary();
  el.tbStorageInfo.textContent = `${svgCount} SVG${svgCount === 1 ? '' : 's'} · ${kb} KB`;
}

// Render all SVG canvases + metrics + inspector
function renderAll() {
  renderCanvases();
  renderMetricsAndTitleBlock();
  renderInspector();
  renderRoomList();
  updateToolbarState();
}

function renderCanvases() {
  const planSize = getSvgSize(el.planSvg);
  el.planSvg.setAttribute('viewBox', `0 0 ${planSize.width} ${planSize.height}`);
  el.planSvg.innerHTML = renderPlanViewSvg({
    rooms: app.project.rooms,
    unitSystem: app.project.unitSystem,
    view: {
      panX: app.camera.panX,
      panY: app.camera.panY,
      pxPerMm: app.camera.pxPerMm,
      width: planSize.width,
      height: planSize.height,
    },
    selectedId: app.selectedId,
    hoveredId: app.hoveredId,
    draftRect: app.draftRect,
    snapGuides: app.snapGuides,
    showPerimeterDims: app.showPerimeterDims,
    interactive: true,
  });

  if (app.showElevations) {
    const frontSize = getSvgSize(el.frontSvg);
    el.frontSvg.setAttribute('viewBox', `0 0 ${frontSize.width} ${frontSize.height}`);
    el.frontSvg.innerHTML = renderFrontElevationSvg({
      rooms: app.project.rooms,
      unitSystem: app.project.unitSystem,
      view: {
        panX: app.camera.panX,
        pxPerMm: app.camera.pxPerMm,
        width: frontSize.width,
        height: frontSize.height,
      },
      groundY: getGroundYFront(),
      direction: app.frontDirection,
      selectedId: app.selectedId,
      hoveredId: app.hoveredId,
      snapGuides: app.snapGuides,
      interactive: true,
    });

    const sideSize = getSvgSize(el.sideSvg);
    el.sideSvg.setAttribute('viewBox', `0 0 ${sideSize.width} ${sideSize.height}`);
    el.sideSvg.innerHTML = renderSideElevationSvg({
      rooms: app.project.rooms,
      unitSystem: app.project.unitSystem,
      view: {
        panY: app.camera.panY,
        pxPerMm: app.camera.pxPerMm,
        width: sideSize.width,
        height: sideSize.height,
      },
      groundOffset: getGroundXSide(),
      direction: app.sideDirection,
      mode: app.sideMode,
      selectedId: app.selectedId,
      hoveredId: app.hoveredId,
      snapGuides: app.snapGuides,
      interactive: true,
    });
  }

  // Zoom percentage relative to 0.045 px/mm baseline
  const zoomPct = Math.round((app.camera.pxPerMm / 0.045) * 100);
  el.zoomReadout.textContent = `${zoomPct}%`;
}

function renderMetricsAndTitleBlock() {
  const rooms = app.project.rooms;
  const u = app.project.unitSystem;
  // Include live draftRect if actively drawing so square footage & perimeter update immediately!
  const effectiveRooms =
    app.draftRect && app.draftRect.width >= 20 && app.draftRect.depth >= 20
      ? [...rooms, app.draftRect]
      : rooms;
  const metrics = computePlanMetrics(effectiveRooms);

  const areaText =
    u === 'metric'
      ? `${(metrics.netAreaMm2 / (MM_PER_METER * MM_PER_METER)).toFixed(1)} m²`
      : `${metrics.netAreaMm2 / (MM_PER_FOOT * MM_PER_FOOT) >= 100 ? Math.round(metrics.netAreaMm2 / (MM_PER_FOOT * MM_PER_FOOT)) : Number((metrics.netAreaMm2 / (MM_PER_FOOT * MM_PER_FOOT)).toFixed(1))} sq ft`;

  el.metricTotalArea.textContent = areaText;
  el.metricTotalPerimeter.textContent = formatLength(metrics.totalPerimeterMm, u);
  el.metricOverallBounds.textContent =
    effectiveRooms.length > 0
      ? `${formatLength(metrics.boundingWidthMm, u, { compact: true })} × ${formatLength(metrics.boundingDepthMm, u, { compact: true })}`
      : '—';
  el.metricRoomCount.textContent = String(effectiveRooms.length);

  const defaultWallLabel = formatLength(
    app.project.defaultWallHeightMm || DEFAULT_WALL_HEIGHT_MM,
    u,
    { compact: true }
  );
  el.tbProjectName.textContent = app.project.name || 'Untitled plan';
  el.tbWallDefault.textContent = `Default wall ${defaultWallLabel}`;
  if (el.frontHint) {
    el.frontHint.textContent = `Drag top edge to change wall height (default ${formatLength(
      app.project.defaultWallHeightMm || DEFAULT_WALL_HEIGHT_MM,
      u
    )})`;
  }
}

function renderInspector() {
  const room = getSelectedRoom();
  const u = app.project.unitSystem;

  if (!room) {
    el.roomActions.classList.add('hidden');
    el.roomForm.classList.add('hidden');
    el.noSelectionState.classList.remove('hidden');
    if (document.activeElement !== el.defaultWallInput) {
      el.defaultWallInput.value = formatLength(
        app.project.defaultWallHeightMm || DEFAULT_WALL_HEIGHT_MM,
        u
      );
    }
    return;
  }

  el.roomActions.classList.remove('hidden');
  el.roomForm.classList.remove('hidden');
  el.noSelectionState.classList.add('hidden');

  const setIfNotFocused = (input, val) => {
    if (document.activeElement !== input) {
      input.value = val;
      input.removeAttribute('aria-invalid');
    }
  };

  setIfNotFocused(el.roomName, room.name);
  setIfNotFocused(el.roomWidth, formatLength(room.width, u));
  setIfNotFocused(el.roomDepth, formatLength(room.depth, u));
  setIfNotFocused(el.roomHeight, formatLength(room.height, u));
  setIfNotFocused(el.roomBaseZ, formatLength(room.baseZ || 0, u));
  setIfNotFocused(el.roomX, formatLength(room.x, u));
  setIfNotFocused(el.roomY, formatLength(room.y, u));

  el.roomCalcArea.textContent = formatArea(room.width, room.depth, u);
  el.roomCalcPerim.textContent = formatLength(roomPerimeterMm(room), u);

  // Highlight active tint swatch
  for (const btn of el.tintSwatches.querySelectorAll('[data-tint]')) {
    const active = btn.dataset.tint === room.tint;
    btn.classList.toggle('ring-2', active);
    btn.classList.toggle('ring-ink', active);
    btn.classList.toggle('ring-offset-1', active);
    btn.setAttribute('aria-checked', String(active));
  }
}

function renderRoomList() {
  const rooms = app.project.rooms;
  const u = app.project.unitSystem;
  el.roomListSummary.textContent = String(rooms.length);
  el.roomList.innerHTML = '';

  if (rooms.length === 0) {
    const li = document.createElement('li');
    li.className = 'font-mono text-[11.5px] text-muted py-1 px-0.5';
    li.textContent = 'No rooms yet — drag on the plan to draw.';
    el.roomList.appendChild(li);
    return;
  }

  for (const r of rooms) {
    const tint = getTint(r.tint);
    const isSel = r.id === app.selectedId;
    const li = document.createElement('li');
    li.className = `flex items-center gap-2 px-2 py-1.5 rounded border cursor-pointer ${
      isSel
        ? 'bg-blueprint-soft border-[#B4D2EE]'
        : 'border-transparent hover:bg-vellum'
    }`;
    li.dataset.roomId = r.id;
    li.innerHTML = `
      <span class="w-2.5 h-2.5 rounded-[2px] border shrink-0" style="background:${tint.fill};border-color:${tint.stroke}"></span>
      <span class="font-medium flex-1 min-w-0 truncate" data-role="name"></span>
      <span class="font-mono text-[11px] text-muted whitespace-nowrap">${formatArea(r.width, r.depth, u)}</span>
    `;
    li.querySelector('[data-role="name"]').textContent = r.name;
    li.addEventListener('click', () => {
      app.selectedId = r.id;
      renderAll();
    });
    li.addEventListener('mouseenter', () => {
      app.hoveredId = r.id;
      renderCanvases();
    });
    li.addEventListener('mouseleave', () => {
      if (app.hoveredId === r.id) {
        app.hoveredId = null;
        renderCanvases();
      }
    });
    el.roomList.appendChild(li);
  }
}

function renderSavedPlansList() {
  const items = listProjects();
  el.savedList.innerHTML = '';
  for (const item of items) {
    const isActive = item.id === app.project.id;
    const svgThumb = loadProjectSvg(item.id);
    const li = document.createElement('li');
    li.className = `flex items-center gap-2 p-1.5 rounded border cursor-pointer ${
      isActive
        ? 'border-blueprint bg-blueprint-soft'
        : 'border-line bg-vellum hover:border-slate-400'
    }`;
    li.dataset.projectId = item.id;
    const thumbWrap = document.createElement('div');
    thumbWrap.className =
      'w-11 h-8.5 border border-line bg-white rounded-[2px] overflow-hidden shrink-0 flex items-center justify-center';
    thumbWrap.setAttribute('aria-hidden', 'true');
    if (svgThumb) {
      const img = document.createElement('img');
      img.alt = '';
      img.className = 'w-full h-full object-contain block';
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgThumb)}`;
      thumbWrap.appendChild(img);
    }

    const meta = document.createElement('div');
    meta.className = 'flex-1 min-w-0';
    const nameEl = document.createElement('span');
    nameEl.className = 'block font-medium text-xs truncate';
    nameEl.textContent = item.name || 'Untitled plan';
    const subEl = document.createElement('span');
    subEl.className = 'block font-mono text-[10.5px] text-muted';
    subEl.textContent = `${item.roomCount} room${item.roomCount === 1 ? '' : 's'} · ${item.unitSystem === 'metric' ? 'm' : 'ft'}`;
    meta.append(nameEl, subEl);

    li.append(thumbWrap, meta);

    let delBtn = null;
    if (items.length > 1) {
      delBtn = document.createElement('button');
      delBtn.className =
        'border-0 bg-transparent text-muted hover:text-coral hover:bg-coral/10 cursor-pointer px-1.5 py-0.5 rounded-[3px] text-sm leading-none';
      delBtn.dataset.role = 'del';
      delBtn.title = 'Delete saved plan';
      delBtn.setAttribute('aria-label', 'Delete saved plan');
      delBtn.textContent = '×';
      li.appendChild(delBtn);
    }

    li.addEventListener('click', (e) => {
      if (e.target.closest('[data-role="del"]')) return;
      if (item.id === app.project.id) return;
      const loaded = loadProject(item.id);
      if (loaded) {
        app.project = loaded;
        app.selectedId = null;
        app.hoveredId = null;
        app.history.reset();
        el.projectNameInput.value = app.project.name;
        populateSnapOptions();
        fitToView();
        renderSavedPlansList();
        showToast(`Loaded "${app.project.name}"`);
      }
    });
    if (delBtn) {
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const remaining = deleteProject(item.id);
        if (item.id === app.project.id && remaining.length > 0) {
          app.project = loadProject(remaining[0].id);
          app.selectedId = null;
          app.history.reset();
          el.projectNameInput.value = app.project.name;
          fitToView();
        }
        renderSavedPlansList();
        updateStorageDisplay();
        showToast('Deleted plan');
      });
    }
    el.savedList.appendChild(li);
  }
}

function setSegActive(btn, active) {
  btn.classList.toggle('bg-white', active);
  btn.classList.toggle('text-ink', active);
  btn.classList.toggle('shadow-xs', active);
  btn.classList.toggle('bg-transparent', !active);
  btn.classList.toggle('text-muted', !active);
}

function setToggleActive(btn, active) {
  btn.classList.toggle('bg-blueprint-soft', active);
  btn.classList.toggle('border-blueprint', active);
  btn.classList.toggle('text-blueprint', active);
  btn.classList.toggle('bg-white', !active);
  btn.classList.toggle('border-line', !active);
  btn.classList.toggle('text-ink', !active);
}

function updateToolbarState() {
  setSegActive(el.toolSketch, app.tool === 'sketch');
  setSegActive(el.toolPan, app.tool === 'pan');

  const isPanMode = app.tool === 'pan' || app.spacePanning;
  el.planSvg.classList.toggle('cursor-grab', isPanMode);
  el.planSvg.classList.toggle('cursor-crosshair', !isPanMode);

  setSegActive(el.unitImperial, app.project.unitSystem === 'imperial');
  setSegActive(el.unitMetric, app.project.unitSystem === 'metric');

  setToggleActive(el.toggleSnap, app.snapEnabled);
  el.toggleSnap.setAttribute('aria-pressed', String(app.snapEnabled));

  setToggleActive(el.toggleElevations, app.showElevations);
  el.toggleElevations.setAttribute('aria-pressed', String(app.showElevations));

  el.sidePane.classList.toggle('hidden', !app.showElevations);
  el.frontPane.classList.toggle('hidden', !app.showElevations);
  el.titleblockPane.classList.toggle('hidden', !app.showElevations);
  el.sheetGrid.classList.toggle('grid-cols-1!', !app.showElevations);
  el.sheetGrid.classList.toggle('grid-rows-1!', !app.showElevations);

  setToggleActive(el.togglePerimeter, app.showPerimeterDims);
  el.togglePerimeter.setAttribute('aria-pressed', String(app.showPerimeterDims));

  el.frontTitle.textContent =
    app.frontDirection === 'south' ? 'South elevation' : 'North elevation';
  el.sideTitle.textContent =
    app.sideDirection === 'east' ? 'East elevation' : 'West elevation';
  el.btnSideMode.textContent = app.sideMode === 'aligned' ? 'Aligned' : 'Upright';

  el.btnUndo.disabled = !app.history.canUndo;
  el.btnRedo.disabled = !app.history.canRedo;
}

function screenToPlanWorld(svgEl, clientX, clientY) {
  const rect = svgEl.getBoundingClientRect();
  const sx = clientX - rect.left;
  const sy = clientY - rect.top;
  return {
    sx,
    sy,
    x: (sx - app.camera.panX) / app.camera.pxPerMm,
    y: (sy - app.camera.panY) / app.camera.pxPerMm,
  };
}

function snapThresholdMm() {
  // 10 screen pixels converted to world mm for crisp, zoom-independent magnetic snapping
  return 10 / app.camera.pxPerMm;
}

// =========================================================================
// PLAN INTERACTION:
//   - 1 click + drag on empty canvas => Draw new rectangle immediately!
//   - 1 click + drag on existing room => Select & move immediately!
//   - 1 click + drag on resize handle => Resize immediately!
// =========================================================================
el.planSvg.addEventListener('pointerdown', (e) => {
  if (e.button === 1 || app.tool === 'pan' || app.spacePanning) {
    e.preventDefault();
    el.planSvg.setPointerCapture(e.pointerId);
    el.planSvg.classList.add('cursor-grabbing');
    app.drag = {
      type: 'pan',
      startClientX: e.clientX,
      startClientY: e.clientY,
      origPanX: app.camera.panX,
      origPanY: app.camera.panY,
    };
    return;
  }

  if (e.button !== 0) return;

  const target = e.target;
  const action = target.dataset?.action;
  const roomId = target.dataset?.roomId;
  const pt = screenToPlanWorld(el.planSvg, e.clientX, e.clientY);

  if (action === 'resize' && roomId) {
    const room = app.project.rooms.find((r) => r.id === roomId);
    if (!room) return;
    e.preventDefault();
    el.planSvg.setPointerCapture(e.pointerId);
    app.selectedId = room.id;
    app.drag = {
      type: 'plan-resize',
      roomId: room.id,
      handle: target.dataset.handle,
      orig: { ...room },
      startX: pt.x,
      startY: pt.y,
      hasMoved: false,
      snapshot: structuredClone(app.project.rooms),
    };
    renderAll();
    return;
  }

  if (action === 'move' && roomId) {
    const room = app.project.rooms.find((r) => r.id === roomId);
    if (!room) return;
    e.preventDefault();
    el.planSvg.setPointerCapture(e.pointerId);
    app.selectedId = room.id;
    app.drag = {
      type: 'plan-move',
      roomId: room.id,
      orig: { ...room },
      startX: pt.x,
      startY: pt.y,
      hasMoved: false,
      snapshot: structuredClone(app.project.rooms),
    };
    renderAll();
    return;
  }

  // Empty space in Sketch mode => 1-click drag to draw a new rectangle!
  e.preventDefault();
  el.planSvg.setPointerCapture(e.pointerId);
  const { xCandidates, yCandidates } = getPlanCandidates(app.project.rooms);
  const opts = {
    thresholdMm: snapThresholdMm(),
    gridStepMm: app.snapStepMm,
    gridEnabled: app.snapEnabled,
    bypass: e.altKey,
  };
  const sx = snapAxisPoint(pt.x, xCandidates, opts);
  const sy = snapAxisPoint(pt.y, yCandidates, opts);

  app.selectedId = null;
  app.drag = {
    type: 'plan-draw',
    anchorX: sx.value,
    anchorY: sy.value,
    startClientX: e.clientX,
    startClientY: e.clientY,
  };
  app.draftRect = {
    id: '__draft__',
    x: sx.value,
    y: sy.value,
    width: 0,
    depth: 0,
    height: app.project.defaultWallHeightMm || DEFAULT_WALL_HEIGHT_MM,
    baseZ: 0,
  };
  renderAll();
});

el.planSvg.addEventListener('pointermove', (e) => {
  if (!app.drag) {
    const hoverRoom = e.target.closest?.('[data-room-id]');
    const nextHov = hoverRoom ? hoverRoom.dataset.roomId : null;
    if (nextHov !== app.hoveredId) {
      app.hoveredId = nextHov;
      renderCanvases();
    }
    return;
  }

  if (app.drag.type === 'pan') {
    app.camera.panX = app.drag.origPanX + (e.clientX - app.drag.startClientX);
    app.camera.panY = app.drag.origPanY + (e.clientY - app.drag.startClientY);
    renderCanvases();
    return;
  }

  const pt = screenToPlanWorld(el.planSvg, e.clientX, e.clientY);
  const bypass = e.altKey;
  const opts = {
    thresholdMm: snapThresholdMm(),
    gridStepMm: app.snapStepMm,
    gridEnabled: app.snapEnabled,
    bypass,
  };

  if (app.drag.type === 'plan-draw') {
    const { xCandidates, yCandidates } = getPlanCandidates(app.project.rooms);
    const sx = snapAxisPoint(pt.x, xCandidates, opts);
    const sy = snapAxisPoint(pt.y, yCandidates, opts);

    const clamped = clampDrawRect(
      app.drag.anchorX,
      app.drag.anchorY,
      sx.value,
      sy.value,
      app.project.rooms
    );

    app.draftRect.x = clamped.x;
    app.draftRect.y = clamped.y;
    app.draftRect.width = clamped.width;
    app.draftRect.depth = clamped.depth;

    const x1 = clamped.x;
    const x2 = clamped.x + clamped.width;
    const y1 = clamped.y;
    const y2 = clamped.y + clamped.depth;

    app.snapGuides = {
      x: sx.guide ? [{ pos: sx.guide.pos, from: Math.min(y1, sx.guide.refStart), to: Math.max(y2, sx.guide.refEnd) }] : [],
      y: sy.guide ? [{ pos: sy.guide.pos, from: Math.min(x1, sy.guide.refStart), to: Math.max(x2, sy.guide.refEnd) }] : [],
    };
    renderCanvases();
    renderMetricsAndTitleBlock();
    return;
  }

  if (app.drag.type === 'plan-move') {
    const room = app.project.rooms.find((r) => r.id === app.drag.roomId);
    if (!room) return;
    const dx = pt.x - app.drag.startX;
    const dy = pt.y - app.drag.startY;
    if (!app.drag.hasMoved && Math.hypot(dx, dy) * app.camera.pxPerMm < 3) {
      return;
    }
    if (!app.drag.hasMoved) {
      app.drag.hasMoved = true;
      app.history.push(app.drag.snapshot);
    }
    const snapped = snapMovedRoom(
      app.drag.orig.x + dx,
      app.drag.orig.y + dy,
      room.width,
      room.depth,
      app.project.rooms,
      room.id,
      opts
    );
    const resolved = resolveMovePosition(
      { x: room.x, y: room.y, width: room.width, depth: room.depth },
      { x: snapped.x, y: snapped.y, width: room.width, depth: room.depth },
      app.project.rooms,
      room.id
    );
    room.x = resolved.x;
    room.y = resolved.y;
    app.snapGuides = snapped.guides;
    renderAll();
    return;
  }

  if (app.drag.type === 'plan-resize') {
    const room = app.project.rooms.find((r) => r.id === app.drag.roomId);
    if (!room) return;
    const { xCandidates, yCandidates } = getPlanCandidates(app.project.rooms, room.id);
    const h = app.drag.handle;
    const orig = app.drag.orig;

    let left = orig.x;
    let right = orig.x + orig.width;
    let top = orig.y;
    let bottom = orig.y + orig.depth;
    const xGuides = [];
    const yGuides = [];

    if (h.includes('w')) {
      const s = snapAxisPoint(pt.x, xCandidates, opts);
      left = Math.min(right - MIN_ROOM_MM, s.value);
      if (s.guide) xGuides.push({ pos: s.guide.pos, from: Math.min(top, s.guide.refStart), to: Math.max(bottom, s.guide.refEnd) });
    }
    if (h.includes('e')) {
      const s = snapAxisPoint(pt.x, xCandidates, opts);
      right = Math.max(left + MIN_ROOM_MM, s.value);
      if (s.guide) xGuides.push({ pos: s.guide.pos, from: Math.min(top, s.guide.refStart), to: Math.max(bottom, s.guide.refEnd) });
    }
    if (h.includes('n')) {
      const s = snapAxisPoint(pt.y, yCandidates, opts);
      top = Math.min(bottom - MIN_ROOM_MM, s.value);
      if (s.guide) yGuides.push({ pos: s.guide.pos, from: Math.min(left, s.guide.refStart), to: Math.max(right, s.guide.refEnd) });
    }
    if (h.includes('s')) {
      const s = snapAxisPoint(pt.y, yCandidates, opts);
      bottom = Math.max(top + MIN_ROOM_MM, s.value);
      if (s.guide) yGuides.push({ pos: s.guide.pos, from: Math.min(left, s.guide.refStart), to: Math.max(right, s.guide.refEnd) });
    }

    const clamped = clampResizeRect(
      { x: room.x, y: room.y, width: room.width, depth: room.depth },
      { x: left, y: top, width: right - left, depth: bottom - top },
      h,
      app.project.rooms,
      room.id,
      MIN_ROOM_MM
    );
    const changed =
      Math.abs(clamped.x - room.x) > 0.1 ||
      Math.abs(clamped.y - room.y) > 0.1 ||
      Math.abs(clamped.width - room.width) > 0.1 ||
      Math.abs(clamped.depth - room.depth) > 0.1;
    if (changed && !app.drag.hasMoved) {
      app.drag.hasMoved = true;
      app.history.push(app.drag.snapshot);
    }
    room.x = clamped.x;
    room.y = clamped.y;
    room.width = clamped.width;
    room.depth = clamped.depth;
    app.snapGuides = { x: xGuides, y: yGuides };
    renderAll();
  }
});

function finishPlanPointer(e) {
  if (!app.drag) return;
  const d = app.drag;
  app.drag = null;
  app.snapGuides = null;
  el.planSvg.classList.remove('cursor-grabbing');

  if (d.type === 'plan-draw') {
    const rect = app.draftRect;
    app.draftRect = null;
    if (
      rect &&
      rect.width >= MIN_ROOM_MM &&
      rect.depth >= MIN_ROOM_MM &&
      !overlapsAny(rect, app.project.rooms)
    ) {
      app.history.push(app.project.rooms);
      const newRoom = {
        id: generateId('room'),
        name: nextRoomName(),
        x: rect.x,
        y: rect.y,
        width: rect.width,
        depth: rect.depth,
        height: app.project.defaultWallHeightMm || DEFAULT_WALL_HEIGHT_MM,
        baseZ: 0,
        tint: nextRoomTint(),
      };
      app.project.rooms.push(newRoom);
      app.selectedId = newRoom.id;
      scheduleSave();
    }
    renderAll();
    return;
  }

  if ((d.type === 'plan-move' || d.type === 'plan-resize') && d.hasMoved) {
    scheduleSave();
    renderAll();
    return;
  }

  renderCanvases();
}

el.planSvg.addEventListener('pointerup', finishPlanPointer);
el.planSvg.addEventListener('pointercancel', finishPlanPointer);
el.planSvg.addEventListener('pointerleave', () => {
  if (!app.drag && app.hoveredId) {
    app.hoveredId = null;
    renderCanvases();
  }
});

// Wheel zoom centered on cursor (syncs across all 3 orthographic views!)
el.planSvg.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    const rect = el.planSvg.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
    const nextScale = Math.max(0.006, Math.min(0.28, app.camera.pxPerMm * factor));
    const ratio = nextScale / app.camera.pxPerMm;

    app.camera.panX = mx - (mx - app.camera.panX) * ratio;
    app.camera.panY = my - (my - app.camera.panY) * ratio;
    app.camera.pxPerMm = nextScale;
    renderCanvases();
  },
  { passive: false }
);

// =========================================================================
// FRONT ELEVATION INTERACTION (South/North):
//   - Click room => select
//   - Drag top handle => edit wall height (Z)
//   - Drag bottom handle => edit floor elevation (baseZ)
//   - Drag left/right handles => edit X / width (synced with Plan!)
//   - Drag body => move horizontally along X
// =========================================================================
el.frontSvg.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  const target = e.target;
  const action = target.dataset?.action;
  const roomId = target.dataset?.roomId;
  if (!roomId) {
    app.selectedId = null;
    renderAll();
    return;
  }
  const room = app.project.rooms.find((r) => r.id === roomId);
  if (!room) return;

  e.preventDefault();
  el.frontSvg.setPointerCapture(e.pointerId);
  app.selectedId = room.id;

  const rect = el.frontSvg.getBoundingClientRect();
  const sx = e.clientX - rect.left;
  const sy = e.clientY - rect.top;
  const worldX = (sx - app.camera.panX) / app.camera.pxPerMm;
  const worldZ = (getGroundYFront() - sy) / app.camera.pxPerMm;

  if (action === 'elev-resize') {
    app.drag = {
      type: 'front-resize',
      roomId: room.id,
      handle: target.dataset.handle,
      orig: { ...room },
      startX: worldX,
      startZ: worldZ,
      hasMoved: false,
      snapshot: structuredClone(app.project.rooms),
    };
  } else {
    app.drag = {
      type: 'front-move',
      roomId: room.id,
      orig: { ...room },
      startX: worldX,
      hasMoved: false,
      snapshot: structuredClone(app.project.rooms),
    };
  }
  renderAll();
});

el.frontSvg.addEventListener('pointermove', (e) => {
  if (!app.drag) {
    const hoverRoom = e.target.closest?.('[data-room-id]');
    const nextHov = hoverRoom ? hoverRoom.dataset.roomId : null;
    if (nextHov !== app.hoveredId) {
      app.hoveredId = nextHov;
      renderCanvases();
    }
    return;
  }
  if (app.drag.type !== 'front-resize' && app.drag.type !== 'front-move') return;

  const room = app.project.rooms.find((r) => r.id === app.drag.roomId);
  if (!room) return;

  const rect = el.frontSvg.getBoundingClientRect();
  const sx = e.clientX - rect.left;
  const sy = e.clientY - rect.top;
  const worldX = (sx - app.camera.panX) / app.camera.pxPerMm;
  const worldZ = (getGroundYFront() - sy) / app.camera.pxPerMm;

  const opts = {
    thresholdMm: snapThresholdMm(),
    gridStepMm: app.snapStepMm,
    gridEnabled: app.snapEnabled,
    bypass: e.altKey,
  };

  if (app.drag.type === 'front-move') {
    const dx = worldX - app.drag.startX;
    if (!app.drag.hasMoved && Math.abs(dx) * app.camera.pxPerMm < 3) return;
    if (!app.drag.hasMoved) {
      app.drag.hasMoved = true;
      app.history.push(app.drag.snapshot);
    }
    const snapped = snapMovedRoom(
      app.drag.orig.x + dx,
      room.y,
      room.width,
      room.depth,
      app.project.rooms,
      room.id,
      opts
    );
    room.x = resolveAxisMove(room, 'x', snapped.x, app.project.rooms);
    app.snapGuides = { x: snapped.guides.x, y: [], z: [] };
    renderAll();
    return;
  }

  // front-resize
  const h = app.drag.handle;
  const orig = app.drag.orig;
  const zGuides = [];
  const xGuides = [];
  const prevState = { x: room.x, width: room.width, height: room.height, baseZ: room.baseZ || 0 };

  if (h === 'top') {
    const zCands = getElevationZCandidates(app.project.rooms, room.id);
    const s = snapAxisPoint(worldZ, zCands, opts);
    const baseZ = orig.baseZ || 0;
    const newTop = Math.max(baseZ + MIN_ROOM_MM, s.value);
    room.height = newTop - baseZ;
    if (s.guide) zGuides.push(s.guide.pos);
  } else if (h === 'bottom') {
    const zCands = getElevationZCandidates(app.project.rooms, room.id);
    const s = snapAxisPoint(worldZ, zCands, opts);
    const origTop = (orig.baseZ || 0) + orig.height;
    const newBase = Math.max(0, Math.min(origTop - MIN_ROOM_MM, s.value));
    room.baseZ = newBase;
    room.height = origTop - newBase;
    if (s.guide) zGuides.push(s.guide.pos);
  } else if (h === 'left') {
    const { xCandidates } = getPlanCandidates(app.project.rooms, room.id);
    const s = snapAxisPoint(worldX, xCandidates, opts);
    const right = orig.x + orig.width;
    const newLeft = Math.min(right - MIN_ROOM_MM, s.value);
    const clamped = clampResizeRect(
      { x: room.x, y: room.y, width: room.width, depth: room.depth },
      { x: newLeft, y: room.y, width: right - newLeft, depth: room.depth },
      'w',
      app.project.rooms,
      room.id,
      MIN_ROOM_MM
    );
    room.x = clamped.x;
    room.width = clamped.width;
    if (s.guide) xGuides.push({ pos: s.guide.pos });
  } else if (h === 'right') {
    const { xCandidates } = getPlanCandidates(app.project.rooms, room.id);
    const s = snapAxisPoint(worldX, xCandidates, opts);
    const newRight = Math.max(orig.x + MIN_ROOM_MM, s.value);
    const clamped = clampResizeRect(
      { x: room.x, y: room.y, width: room.width, depth: room.depth },
      { x: orig.x, y: room.y, width: newRight - orig.x, depth: room.depth },
      'e',
      app.project.rooms,
      room.id,
      MIN_ROOM_MM
    );
    room.width = clamped.width;
    if (s.guide) xGuides.push({ pos: s.guide.pos });
  }

  const changed =
    Math.abs(room.x - prevState.x) > 0.1 ||
    Math.abs(room.width - prevState.width) > 0.1 ||
    Math.abs(room.height - prevState.height) > 0.1 ||
    Math.abs((room.baseZ || 0) - prevState.baseZ) > 0.1;
  if (changed && !app.drag.hasMoved) {
    app.drag.hasMoved = true;
    app.history.push(app.drag.snapshot);
  }

  app.snapGuides = { x: xGuides, y: [], z: zGuides };
  renderAll();
});

function finishElevationPointer() {
  if (!app.drag) return;
  const d = app.drag;
  app.drag = null;
  app.snapGuides = null;
  if (d.hasMoved) {
    scheduleSave();
  }
  renderAll();
}

el.frontSvg.addEventListener('pointerup', finishElevationPointer);
el.frontSvg.addEventListener('pointercancel', finishElevationPointer);
el.frontSvg.addEventListener('pointerleave', () => {
  if (!app.drag && app.hoveredId) {
    app.hoveredId = null;
    renderCanvases();
  }
});

// =========================================================================
// SIDE ELEVATION INTERACTION (East/West):
//   - Aligned mode: +Z rightward from groundX, Y matches Plan Y!
//   - Upright mode: +Z upward from bottom ground line!
// =========================================================================
el.sideSvg.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  const target = e.target;
  const action = target.dataset?.action;
  const roomId = target.dataset?.roomId;
  if (!roomId) {
    app.selectedId = null;
    renderAll();
    return;
  }
  const room = app.project.rooms.find((r) => r.id === roomId);
  if (!room) return;

  e.preventDefault();
  el.sideSvg.setPointerCapture(e.pointerId);
  app.selectedId = room.id;

  const rect = el.sideSvg.getBoundingClientRect();
  const sx = e.clientX - rect.left;
  const sy = e.clientY - rect.top;

  if (app.sideMode === 'upright') {
    if (action === 'elev-resize') {
      app.drag = {
        type: 'side-resize',
        mode: 'upright',
        roomId: room.id,
        handle: target.dataset.handle,
        orig: { ...room },
        startSy: sy,
        hasMoved: false,
        snapshot: structuredClone(app.project.rooms),
      };
    }
    renderAll();
    return;
  }

  const worldY = (sy - app.camera.panY) / app.camera.pxPerMm;
  const worldZ = (sx - getGroundXSide()) / app.camera.pxPerMm;

  if (action === 'elev-resize') {
    app.drag = {
      type: 'side-resize',
      mode: 'aligned',
      roomId: room.id,
      handle: target.dataset.handle,
      orig: { ...room },
      startY: worldY,
      startZ: worldZ,
      hasMoved: false,
      snapshot: structuredClone(app.project.rooms),
    };
  } else {
    app.drag = {
      type: 'side-move',
      roomId: room.id,
      orig: { ...room },
      startY: worldY,
      hasMoved: false,
      snapshot: structuredClone(app.project.rooms),
    };
  }
  renderAll();
});

el.sideSvg.addEventListener('pointermove', (e) => {
  if (!app.drag) {
    const hoverRoom = e.target.closest?.('[data-room-id]');
    const nextHov = hoverRoom ? hoverRoom.dataset.roomId : null;
    if (nextHov !== app.hoveredId) {
      app.hoveredId = nextHov;
      renderCanvases();
    }
    return;
  }
  if (app.drag.type !== 'side-resize' && app.drag.type !== 'side-move') return;

  const room = app.project.rooms.find((r) => r.id === app.drag.roomId);
  if (!room) return;

  const rect = el.sideSvg.getBoundingClientRect();
  const sx = e.clientX - rect.left;
  const sy = e.clientY - rect.top;

  const opts = {
    thresholdMm: snapThresholdMm(),
    gridStepMm: app.snapStepMm,
    gridEnabled: app.snapEnabled,
    bypass: e.altKey,
  };

  if (app.drag.type === 'side-resize' && app.drag.mode === 'upright') {
    const sideSize = getSvgSize(el.sideSvg);
    const bounds = computeBounds(app.project.rooms);
    const usableW = Math.max(60, sideSize.width - 56);
    const scale = Math.min(app.camera.pxPerMm, usableW / Math.max(bounds.depth, 3000));
    const groundY = sideSize.height - 34;
    const worldZ = (groundY - sy) / scale;
    const zCands = getElevationZCandidates(app.project.rooms, room.id);
    const s = snapAxisPoint(worldZ, zCands, opts);
    const baseZ = app.drag.orig.baseZ || 0;
    const nextHeight = Math.max(MIN_ROOM_MM, s.value - baseZ);
    if (Math.abs(nextHeight - room.height) > 0.1 && !app.drag.hasMoved) {
      app.drag.hasMoved = true;
      app.history.push(app.drag.snapshot);
    }
    room.height = nextHeight;
    renderAll();
    return;
  }

  const worldY = (sy - app.camera.panY) / app.camera.pxPerMm;
  const worldZ = (sx - getGroundXSide()) / app.camera.pxPerMm;

  if (app.drag.type === 'side-move') {
    const dy = worldY - app.drag.startY;
    if (!app.drag.hasMoved && Math.abs(dy) * app.camera.pxPerMm < 3) return;
    if (!app.drag.hasMoved) {
      app.drag.hasMoved = true;
      app.history.push(app.drag.snapshot);
    }
    const snapped = snapMovedRoom(
      room.x,
      app.drag.orig.y + dy,
      room.width,
      room.depth,
      app.project.rooms,
      room.id,
      opts
    );
    room.y = resolveAxisMove(room, 'y', snapped.y, app.project.rooms);
    app.snapGuides = { x: [], y: snapped.guides.y, z: [] };
    renderAll();
    return;
  }

  const h = app.drag.handle;
  const orig = app.drag.orig;
  const zGuides = [];
  const yGuides = [];
  const prevState = { y: room.y, depth: room.depth, height: room.height, baseZ: room.baseZ || 0 };

  if (h === 'top') {
    const zCands = getElevationZCandidates(app.project.rooms, room.id);
    const s = snapAxisPoint(worldZ, zCands, opts);
    const baseZ = orig.baseZ || 0;
    const newTop = Math.max(baseZ + MIN_ROOM_MM, s.value);
    room.height = newTop - baseZ;
    if (s.guide) zGuides.push(s.guide.pos);
  } else if (h === 'bottom') {
    const zCands = getElevationZCandidates(app.project.rooms, room.id);
    const s = snapAxisPoint(worldZ, zCands, opts);
    const origTop = (orig.baseZ || 0) + orig.height;
    const newBase = Math.max(0, Math.min(origTop - MIN_ROOM_MM, s.value));
    room.baseZ = newBase;
    room.height = origTop - newBase;
    if (s.guide) zGuides.push(s.guide.pos);
  } else if (h === 'yStart') {
    const { yCandidates } = getPlanCandidates(app.project.rooms, room.id);
    const s = snapAxisPoint(worldY, yCandidates, opts);
    const bottom = orig.y + orig.depth;
    const newTop = Math.min(bottom - MIN_ROOM_MM, s.value);
    const clamped = clampResizeRect(
      { x: room.x, y: room.y, width: room.width, depth: room.depth },
      { x: room.x, y: newTop, width: room.width, depth: bottom - newTop },
      'n',
      app.project.rooms,
      room.id,
      MIN_ROOM_MM
    );
    room.y = clamped.y;
    room.depth = clamped.depth;
    if (s.guide) yGuides.push({ pos: s.guide.pos });
  } else if (h === 'yEnd') {
    const { yCandidates } = getPlanCandidates(app.project.rooms, room.id);
    const s = snapAxisPoint(worldY, yCandidates, opts);
    const newBottom = Math.max(orig.y + MIN_ROOM_MM, s.value);
    const clamped = clampResizeRect(
      { x: room.x, y: room.y, width: room.width, depth: room.depth },
      { x: room.x, y: orig.y, width: room.width, depth: newBottom - orig.y },
      's',
      app.project.rooms,
      room.id,
      MIN_ROOM_MM
    );
    room.depth = clamped.depth;
    if (s.guide) yGuides.push({ pos: s.guide.pos });
  }

  const changed =
    Math.abs(room.y - prevState.y) > 0.1 ||
    Math.abs(room.depth - prevState.depth) > 0.1 ||
    Math.abs(room.height - prevState.height) > 0.1 ||
    Math.abs((room.baseZ || 0) - prevState.baseZ) > 0.1;
  if (changed && !app.drag.hasMoved) {
    app.drag.hasMoved = true;
    app.history.push(app.drag.snapshot);
  }

  app.snapGuides = { x: [], y: yGuides, z: zGuides };
  renderAll();
});

el.sideSvg.addEventListener('pointerup', finishElevationPointer);
el.sideSvg.addEventListener('pointercancel', finishElevationPointer);
el.sideSvg.addEventListener('pointerleave', () => {
  if (!app.drag && app.hoveredId) {
    app.hoveredId = null;
    renderCanvases();
  }
});

// =========================================================================
// INSPECTOR & TOOLBAR BINDINGS
// =========================================================================
function bindDimensionInput(inputEl, onCommit, { minMm = -Infinity } = {}) {
  let skipNextChange = false;
  const commit = () => {
    const parsed = parseLength(inputEl.value, app.project.unitSystem);
    if (parsed === null || parsed < minMm) {
      inputEl.setAttribute('aria-invalid', 'true');
      return;
    }
    inputEl.removeAttribute('aria-invalid');
    onCommit(parsed);
  };
  inputEl.addEventListener('change', () => {
    if (skipNextChange) {
      skipNextChange = false;
      return;
    }
    commit();
  });
  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      skipNextChange = true;
      commit();
      inputEl.blur();
      // Reset flag in case blur didn't fire change (e.g. unchanged value)
      setTimeout(() => {
        skipNextChange = false;
      }, 0);
    }
  });
}

function setupControls() {
  // Tint swatches
  el.tintSwatches.innerHTML = '';
  for (const t of ROOM_TINTS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'w-6 h-6 rounded-full border-0 cursor-pointer p-0';
    btn.dataset.tint = t.id;
    btn.title = t.label;
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-label', t.label);
    btn.style.background = t.fill;
    btn.style.boxShadow = `inset 0 0 0 1px ${t.stroke}`;
    btn.addEventListener('click', () => {
      const room = getSelectedRoom();
      if (!room) return;
      app.history.push(app.project.rooms);
      room.tint = t.id;
      scheduleSave();
      renderAll();
    });
    el.tintSwatches.appendChild(btn);
  }

  // Project name
  el.projectNameInput.addEventListener('input', () => {
    app.project.name = el.projectNameInput.value.trim() || 'Untitled plan';
    el.tbProjectName.textContent = app.project.name;
    scheduleSave();
  });

  // Tools
  el.toolSketch.addEventListener('click', () => {
    app.tool = 'sketch';
    updateToolbarState();
  });
  el.toolPan.addEventListener('click', () => {
    app.tool = 'pan';
    updateToolbarState();
  });

  // Units
  const setUnits = (nextUnit) => {
    if (app.project.unitSystem === nextUnit) return;
    app.project.unitSystem = nextUnit;
    populateSnapOptions();
    scheduleSave();
    renderAll();
  };
  el.unitImperial.addEventListener('click', () => setUnits('imperial'));
  el.unitMetric.addEventListener('click', () => setUnits('metric'));

  // Snap
  el.toggleSnap.addEventListener('click', () => {
    app.snapEnabled = !app.snapEnabled;
    updateToolbarState();
  });
  el.snapStepSelect.addEventListener('change', () => {
    app.snapStepMm = parseFloat(el.snapStepSelect.value) || app.snapStepMm;
  });

  // View toggles
  el.toggleElevations.addEventListener('click', () => {
    app.showElevations = !app.showElevations;
    updateToolbarState();
    requestAnimationFrame(() => fitToView());
  });
  el.togglePerimeter.addEventListener('click', () => {
    app.showPerimeterDims = !app.showPerimeterDims;
    updateToolbarState();
    renderCanvases();
  });
  el.btnFit.addEventListener('click', () => fitToView());

  // Elevation direction & side mode
  el.btnFrontDir.addEventListener('click', () => {
    app.frontDirection = app.frontDirection === 'south' ? 'north' : 'south';
    updateToolbarState();
    renderCanvases();
  });
  el.btnSideDir.addEventListener('click', () => {
    app.sideDirection = app.sideDirection === 'east' ? 'west' : 'east';
    updateToolbarState();
    renderCanvases();
  });
  el.btnSideMode.addEventListener('click', () => {
    app.sideMode = app.sideMode === 'aligned' ? 'upright' : 'aligned';
    updateToolbarState();
    renderCanvases();
  });

  // Undo / Redo
  el.btnUndo.addEventListener('click', doUndo);
  el.btnRedo.addEventListener('click', doRedo);

  // New Blank Plan
  el.btnNewBlank.addEventListener('click', () => {
    persistNow();
    const n = listProjects().length + 1;
    app.project = createBlankProject(`Floorplan ${n}`, app.project.unitSystem);
    app.selectedId = null;
    app.hoveredId = null;
    app.history.reset();
    el.projectNameInput.value = app.project.name;
    persistNow();
    fitToView();
    showToast('Started blank floorplan');
  });

  // Save Copy
  el.btnSaveCopy.addEventListener('click', () => {
    persistNow();
    const copy = structuredClone(app.project);
    copy.id = generateId('plan');
    copy.name = `${app.project.name} (copy)`;
    app.project = copy;
    el.projectNameInput.value = app.project.name;
    persistNow();
    renderAll();
    showToast(`Saved "${app.project.name}"`);
  });

  // Downloads
  el.btnDownloadSvg.addEventListener('click', () => {
    const svg = buildStandaloneSheetSvg(app.project, {
      showElevations: app.showElevations,
      frontDirection: app.frontDirection,
      sideDirection: app.sideDirection,
      showPerimeterDims: app.showPerimeterDims,
    });
    downloadSvg(svg, app.project.name);
    showToast('Downloaded SVG sheet');
  });

  el.btnDownloadPng.addEventListener('click', async () => {
    try {
      const svg = buildStandaloneSheetSvg(app.project, {
        showElevations: app.showElevations,
        frontDirection: app.frontDirection,
        sideDirection: app.sideDirection,
        showPerimeterDims: app.showPerimeterDims,
      });
      await downloadPng(svg, app.project.name, 2);
      showToast('Downloaded PNG sheet');
    } catch (err) {
      showToast('PNG export failed');
      console.error(err);
    }
  });

  // Inspector room fields
  el.roomName.addEventListener('input', () => {
    const room = getSelectedRoom();
    if (!room) return;
    room.name = el.roomName.value;
    scheduleSave();
    renderCanvases();
    renderRoomList();
  });

  bindDimensionInput(
    el.roomWidth,
    (mm) => {
      const room = getSelectedRoom();
      if (!room) return;
      if (overlapsAny({ ...room, width: mm }, app.project.rooms, room.id)) {
        el.roomWidth.setAttribute('aria-invalid', 'true');
        showToast('Cannot overlap another room');
        return;
      }
      app.history.push(app.project.rooms);
      room.width = mm;
      scheduleSave();
      renderAll();
    },
    { minMm: MIN_ROOM_MM }
  );

  bindDimensionInput(
    el.roomDepth,
    (mm) => {
      const room = getSelectedRoom();
      if (!room) return;
      if (overlapsAny({ ...room, depth: mm }, app.project.rooms, room.id)) {
        el.roomDepth.setAttribute('aria-invalid', 'true');
        showToast('Cannot overlap another room');
        return;
      }
      app.history.push(app.project.rooms);
      room.depth = mm;
      scheduleSave();
      renderAll();
    },
    { minMm: MIN_ROOM_MM }
  );

  bindDimensionInput(
    el.roomHeight,
    (mm) => {
      const room = getSelectedRoom();
      if (!room) return;
      app.history.push(app.project.rooms);
      room.height = mm;
      scheduleSave();
      renderAll();
    },
    { minMm: MIN_ROOM_MM }
  );

  bindDimensionInput(
    el.roomBaseZ,
    (mm) => {
      const room = getSelectedRoom();
      if (!room) return;
      app.history.push(app.project.rooms);
      room.baseZ = mm;
      scheduleSave();
      renderAll();
    },
    { minMm: 0 }
  );

  bindDimensionInput(el.roomX, (mm) => {
    const room = getSelectedRoom();
    if (!room) return;
    if (overlapsAny({ ...room, x: mm }, app.project.rooms, room.id)) {
      el.roomX.setAttribute('aria-invalid', 'true');
      showToast('Cannot overlap another room');
      return;
    }
    app.history.push(app.project.rooms);
    room.x = mm;
    scheduleSave();
    renderAll();
  });

  bindDimensionInput(el.roomY, (mm) => {
    const room = getSelectedRoom();
    if (!room) return;
    if (overlapsAny({ ...room, y: mm }, app.project.rooms, room.id)) {
      el.roomY.setAttribute('aria-invalid', 'true');
      showToast('Cannot overlap another room');
      return;
    }
    app.history.push(app.project.rooms);
    room.y = mm;
    scheduleSave();
    renderAll();
  });

  bindDimensionInput(
    el.defaultWallInput,
    (mm) => {
      app.project.defaultWallHeightMm = mm;
      scheduleSave();
      renderMetricsAndTitleBlock();
      showToast(`Default wall height set to ${formatLength(mm, app.project.unitSystem)}`);
    },
    { minMm: MIN_ROOM_MM }
  );

  // Room duplicate & delete
  el.btnDupRoom.addEventListener('click', duplicateSelectedRoom);
  el.btnDelRoom.addEventListener('click', deleteSelectedRoom);
}

function doUndo() {
  const prev = app.history.undo(app.project.rooms);
  if (!prev) return;
  app.project.rooms = prev;
  if (!app.project.rooms.some((r) => r.id === app.selectedId)) {
    app.selectedId = null;
  }
  scheduleSave();
  renderAll();
}

function doRedo() {
  const next = app.history.redo(app.project.rooms);
  if (!next) return;
  app.project.rooms = next;
  if (!app.project.rooms.some((r) => r.id === app.selectedId)) {
    app.selectedId = null;
  }
  scheduleSave();
  renderAll();
}

function duplicateSelectedRoom() {
  const room = getSelectedRoom();
  if (!room) return;
  app.history.push(app.project.rooms);
  const pos = findNonOverlappingDuplicatePos(room, app.project.rooms);
  const copy = {
    ...structuredClone(room),
    id: generateId('room'),
    name: `${room.name} 2`,
    x: pos.x,
    y: pos.y,
  };
  app.project.rooms.push(copy);
  app.selectedId = copy.id;
  scheduleSave();
  renderAll();
}

function deleteSelectedRoom() {
  const room = getSelectedRoom();
  if (!room) return;
  app.history.push(app.project.rooms);
  app.project.rooms = app.project.rooms.filter((r) => r.id !== room.id);
  app.selectedId = null;
  scheduleSave();
  renderAll();
}

// Keyboard shortcuts
window.addEventListener('keydown', (e) => {
  const tag = document.activeElement?.tagName;
  const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

  if (e.code === 'Space' && !typing && !app.spacePanning) {
    e.preventDefault();
    app.spacePanning = true;
    updateToolbarState();
    return;
  }

  if (typing) return;

  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
    e.preventDefault();
    doUndo();
    return;
  }
  if ((mod && e.key.toLowerCase() === 'z' && e.shiftKey) || (mod && e.key.toLowerCase() === 'y')) {
    e.preventDefault();
    doRedo();
    return;
  }
  if (mod && e.key.toLowerCase() === 'd') {
    e.preventDefault();
    duplicateSelectedRoom();
    return;
  }

  if (e.key === 'Delete' || e.key === 'Backspace') {
    if (app.selectedId) {
      e.preventDefault();
      deleteSelectedRoom();
    }
    return;
  }

  if (e.key === 'Escape') {
    app.selectedId = null;
    renderAll();
    return;
  }

  if (e.key.toLowerCase() === 'v' || e.key.toLowerCase() === 'r') {
    app.tool = 'sketch';
    updateToolbarState();
    return;
  }
  if (e.key.toLowerCase() === 'h') {
    app.tool = 'pan';
    updateToolbarState();
    return;
  }
  if (e.key.toLowerCase() === 's' && !mod) {
    app.snapEnabled = !app.snapEnabled;
    updateToolbarState();
    return;
  }
  if (e.key.toLowerCase() === 'e') {
    app.showElevations = !app.showElevations;
    updateToolbarState();
    requestAnimationFrame(() => fitToView());
    return;
  }
  if (e.key.toLowerCase() === 'p') {
    app.showPerimeterDims = !app.showPerimeterDims;
    updateToolbarState();
    renderCanvases();
    return;
  }
  if (e.key === '0') {
    fitToView();
    return;
  }

  // Arrow keys nudge selected room by snap increment (respecting non-overlap)
  if (app.selectedId && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
    const room = getSelectedRoom();
    if (!room) return;
    e.preventDefault();
    const step = app.snapEnabled ? app.snapStepMm : 25.4;
    let nextX = room.x;
    let nextY = room.y;
    if (e.key === 'ArrowLeft') nextX -= step;
    if (e.key === 'ArrowRight') nextX += step;
    if (e.key === 'ArrowUp') nextY -= step;
    if (e.key === 'ArrowDown') nextY += step;
    if (overlapsAny({ ...room, x: nextX, y: nextY }, app.project.rooms, room.id)) {
      showToast('Cannot overlap another room');
      return;
    }
    app.history.push(app.project.rooms);
    room.x = nextX;
    room.y = nextY;
    scheduleSave();
    renderAll();
  }
});

window.addEventListener('keyup', (e) => {
  if (e.code === 'Space' && app.spacePanning) {
    app.spacePanning = false;
    updateToolbarState();
  }
});

// Re-render smoothly when viewport resizes
const resizeObserver = new ResizeObserver(() => {
  renderCanvases();
});
resizeObserver.observe(el.sheetGrid);

// Expose minimal read/debug hook for automated testing if needed
window.__footprintApp = app;

// Boot
function init() {
  app.project = loadInitialProject();
  el.projectNameInput.value = app.project.name;
  populateSnapOptions();
  setupControls();

  // Wait one frame for layout measurements, then fit & persist initial SVG
  requestAnimationFrame(() => {
    fitToView();
    persistNow();
  });
}

init();
