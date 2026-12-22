// Entry point & orchestration controller for Footprint.
import { SNAP_PRESETS, MM_PER_FOOT } from './units.js';
import { ROOM_TINTS, generateId, computeBounds, HistoryStack } from './state.js';
import { findNonOverlappingDuplicatePos } from './geometry.js';
import {
  renderPlanViewSvg,
  renderFrontElevationSvg,
  renderSideElevationSvg,
  buildStandaloneSheetSvg,
} from './svg-render.js';
import { saveProject, loadInitialProject, getStorageSummary } from './storage.js';
import { attachCanvasInteractions, attachKeyboardShortcuts } from './interactions.js';
import {
  renderMetricsAndTitleBlock,
  renderInspector,
  renderRoomList,
  renderSavedPlansList,
  updateToolbarState,
  setupControls,
} from './ui.js';

const MIN_ROOM_MM = 152.4; // 6"

const app = {
  project: null,
  history: new HistoryStack(60),
  selectedId: null,
  hoveredId: null,

  tool: 'sketch',
  spacePanning: false,

  showElevations: true,
  showPerimeterDims: true,
  frontDirection: 'south',
  sideDirection: 'east',
  sideMode: 'aligned',

  snapEnabled: true,
  snapStepMm: 6 * 25.4,

  camera: {
    pxPerMm: 0.045,
    panX: 100,
    panY: 90,
  },

  drag: null,
  draftRect: null,
  snapGuides: null,
  saveTimer: null,
  inlineEditing: false,
  inlineDirty: false,
  inlineUndoPushed: false,
};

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
  inlineRoomLabel: document.getElementById('inline-room-label'),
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
  return `Room ${app.project.rooms.length + 1}`;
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

function updateStorageDisplay() {
  const { kb, svgCount } = getStorageSummary();
  el.tbStorageInfo.textContent = `${svgCount} SVG${svgCount === 1 ? '' : 's'} · ${kb} KB`;
}

function positionInlineLabel() {
  const input = el.inlineRoomLabel;
  const room = getSelectedRoom();
  if (!input || !room || !app.inlineEditing || app.drag) {
    if (input) input.classList.add('hidden');
    return;
  }
  const planSize = getSvgSize(el.planSvg);
  const rx = room.x * app.camera.pxPerMm + app.camera.panX;
  const ry = room.y * app.camera.pxPerMm + app.camera.panY;
  const rw = room.width * app.camera.pxPerMm;
  const rh = room.depth * app.camera.pxPerMm;
  const cx = rx + rw / 2;
  const cy = ry + rh / 2;

  if (cx < 20 || cx > planSize.width - 20 || cy < 16 || cy > planSize.height - 16) {
    input.classList.add('hidden');
    return;
  }

  const svgRect = el.planSvg.getBoundingClientRect();
  const paneRect = el.planSvg.parentElement.getBoundingClientRect();
  const offsetTop = svgRect.top - paneRect.top;
  const offsetLeft = svgRect.left - paneRect.left;
  const showFull = rw >= 66 && rh >= 46;
  const labelY = showFull ? cy - 18 : cy - 8;
  const widthPx = Math.max(88, Math.min(180, Math.round(rw - 12)));

  input.style.left = `${(offsetLeft + cx).toFixed(1)}px`;
  input.style.top = `${(offsetTop + labelY).toFixed(1)}px`;
  input.style.width = `${widthPx}px`;
  if (document.activeElement !== input) {
    input.value = room.name;
  }
  input.classList.remove('hidden');
}

function activateInlineLabel({ selectAll = true } = {}) {
  const room = getSelectedRoom();
  const input = el.inlineRoomLabel;
  if (!room || !input) return;
  app.inlineEditing = true;
  app.inlineDirty = false;
  app.inlineUndoPushed = false;
  input.value = room.name;
  renderCanvases();
  input.focus({ preventScroll: true });
  if (selectAll) {
    input.select();
  }
}

function deactivateInlineLabel({ blur = true } = {}) {
  if (!app.inlineEditing && el.inlineRoomLabel.classList.contains('hidden')) return;
  app.inlineEditing = false;
  app.inlineDirty = false;
  app.inlineUndoPushed = false;
  el.inlineRoomLabel.classList.add('hidden');
  if (blur && document.activeElement === el.inlineRoomLabel) {
    el.inlineRoomLabel.blur();
  }
  renderCanvases();
}

function renderCanvases() {
  const planSize = getSvgSize(el.planSvg);
  const hideLabelRoomId =
    app.inlineEditing && !app.drag && app.selectedId ? app.selectedId : null;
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
    hideLabelRoomId,
    draftRect: app.draftRect,
    snapGuides: app.snapGuides,
    showPerimeterDims: app.showPerimeterDims,
    interactive: true,
  });
  positionInlineLabel();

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

  const zoomPct = Math.round((app.camera.pxPerMm / 0.045) * 100);
  el.zoomReadout.textContent = `${zoomPct}%`;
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
  app.camera.panX =
    (planSize.width - bounds.width * app.camera.pxPerMm) / 2 - bounds.minX * app.camera.pxPerMm;
  app.camera.panY =
    (planSize.height - bounds.depth * app.camera.pxPerMm) / 2 - bounds.minY * app.camera.pxPerMm;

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
  renderSavedPlansList(ctx);
}

function scheduleSave() {
  el.tbSavedIndicator.textContent = 'Saving…';
  clearTimeout(app.saveTimer);
  app.saveTimer = setTimeout(() => {
    persistNow();
  }, 220);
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
  activateInlineLabel({ selectAll: true });
}

function deleteSelectedRoom() {
  const room = getSelectedRoom();
  if (!room) return;
  app.history.push(app.project.rooms);
  app.project.rooms = app.project.rooms.filter((r) => r.id !== room.id);
  app.selectedId = null;
  deactivateInlineLabel({ blur: true });
  scheduleSave();
  renderAll();
}

function renderAll() {
  renderCanvases();
  renderMetricsAndTitleBlock(ctx);
  renderInspector(ctx);
  renderRoomList(ctx);
  updateToolbarState(ctx);
}

const ctx = {
  app,
  el,
  MIN_ROOM_MM,
  showToast,
  getSvgSize,
  getGroundYFront,
  getGroundXSide,
  getSelectedRoom,
  nextRoomName,
  nextRoomTint,
  populateSnapOptions,
  updateStorageDisplay,
  renderCanvases,
  positionInlineLabel,
  activateInlineLabel,
  deactivateInlineLabel,
  renderMetricsAndTitleBlock: () => renderMetricsAndTitleBlock(ctx),
  updateToolbarState: () => updateToolbarState(ctx),
  fitToView,
  persistNow,
  scheduleSave,
  doUndo,
  doRedo,
  duplicateSelectedRoom,
  deleteSelectedRoom,
  renderAll,
};

const resizeObserver = new ResizeObserver(() => {
  renderCanvases();
});
resizeObserver.observe(el.sheetGrid);

window.__footprintApp = app;

function init() {
  app.project = loadInitialProject();
  el.projectNameInput.value = app.project.name;
  populateSnapOptions();
  setupControls(ctx);
  attachCanvasInteractions(ctx);
  attachKeyboardShortcuts(ctx);

  requestAnimationFrame(() => {
    fitToView();
    persistNow();
  });
}

init();
