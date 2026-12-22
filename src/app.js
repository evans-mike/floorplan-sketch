// Application entry point: shared state, orthographic camera, layered SVG rendering, persistence, and history.
import { MM_PER_FOOT } from './units.js';
import {
  ROOM_TINTS,
  generateId,
  computeBounds,
  HistoryStack,
  getStoryRooms,
  getStoryBaseZ,
  hasSecondStory,
  roomStory,
} from './state.js';
import { findNonOverlappingDuplicatePos } from './geometry.js';
import {
  renderPlanGridLayer,
  renderPlanRoomsLayer,
  renderPlanOverlayLayer,
  renderFrontGridLayer,
  renderFrontRoomsLayer,
  renderFrontOverlayLayer,
  renderSideGridLayer,
  renderSideRoomsLayer,
  renderSideOverlayLayer,
  buildStandaloneSheetSvg,
} from './svg-render.js';
import { saveProject, loadInitialProject, getStorageSummary } from './storage.js';
import { attachCanvasInteractions, attachKeyboardShortcuts } from './interactions.js';
import {
  populateSnapOptions,
  renderMetricsAndTitleBlock,
  renderInspector,
  renderRoomList,
  renderSavedPlansList,
  updateToolbarState,
  setupControls,
} from './ui.js';

const MIN_ROOM_MM = 152.4; // 6" minimum room size

const app = {
  project: null,
  history: new HistoryStack(60),
  selectedId: null,
  hoveredId: null,
  activeStory: 1,

  tool: 'sketch',
  spacePanning: false,

  showElevations: true,
  showPerimeterDims: true,
  frontDirection: 'south', // 'south' | 'north'
  sideDirection: 'east',   // 'east' | 'west'

  snapEnabled: true,
  snapStepMm: 6 * 25.4, // 6" default in imperial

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

  // Cache keys so static grid layers are only rebuilt when camera/viewport/unit changes
  _gridKeys: { plan: '', front: '', side: '' },
};

const el = {
  projectNameInput: document.getElementById('project-name-input'),
  toolSketch: document.getElementById('tool-sketch'),
  toolPan: document.getElementById('tool-pan'),
  unitImperial: document.getElementById('unit-imperial'),
  unitMetric: document.getElementById('unit-metric'),
  story1Btn: document.getElementById('story-1-btn'),
  story2Btn: document.getElementById('story-2-btn'),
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
  elevationsRow: document.getElementById('elevations-row'),
  sidePane: document.getElementById('side-pane'),
  frontPane: document.getElementById('front-pane'),
  titleblockPane: document.getElementById('titleblock-pane'),
  planTitle: document.getElementById('plan-title'),
  planSvg: document.getElementById('plan-svg'),
  inlineRoomLabel: document.getElementById('inline-room-label'),
  frontSvg: document.getElementById('front-svg'),
  sideSvg: document.getElementById('side-svg'),
  zoomReadout: document.getElementById('zoom-readout'),

  frontTitle: document.getElementById('front-title'),
  frontHint: document.getElementById('front-hint'),
  sideTitle: document.getElementById('side-title'),
  btnElevSouth: document.getElementById('btn-elev-south'),
  btnElevNorth: document.getElementById('btn-elev-north'),
  btnElevEast: document.getElementById('btn-elev-east'),
  btnElevWest: document.getElementById('btn-elev-west'),

  tbProjectName: document.getElementById('tb-project-name'),
  tbSavedIndicator: document.getElementById('tb-saved-indicator'),
  tbWallDefault: document.getElementById('tb-wall-default'),
  tbStorageInfo: document.getElementById('tb-storage-info'),
  metricTotalArea: document.getElementById('metric-total-area'),
  metricAreaBreakdown: document.getElementById('metric-area-breakdown'),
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

const svgLayers = {
  plan: {
    grid: el.planSvg.querySelector('[data-layer="grid"]'),
    content: el.planSvg.querySelector('[data-layer="content"]'),
    overlay: el.planSvg.querySelector('[data-layer="overlay"]'),
  },
  front: {
    grid: el.frontSvg.querySelector('[data-layer="grid"]'),
    content: el.frontSvg.querySelector('[data-layer="content"]'),
    overlay: el.frontSvg.querySelector('[data-layer="overlay"]'),
  },
  side: {
    grid: el.sideSvg.querySelector('[data-layer="grid"]'),
    content: el.sideSvg.querySelector('[data-layer="content"]'),
    overlay: el.sideSvg.querySelector('[data-layer="overlay"]'),
  },
};

function getSvgSize(svgEl) {
  const rect = svgEl.getBoundingClientRect();
  return {
    width: Math.max(100, Math.round(rect.width)),
    height: Math.max(80, Math.round(rect.height)),
  };
}

function getGroundYElev() {
  const { height } = getSvgSize(el.frontSvg);
  return Math.max(48, height - 30);
}

/**
 * Shared vertical scale and centered horizontal pans for the two side-by-side upright elevations
 * (South/North on left, East/West on right) so ground lines and wall heights align 1:1 horizontally!
 */
function getElevationLayout() {
  const frontSize = getSvgSize(el.frontSvg);
  const sideSize = getSvgSize(el.sideSvg);
  const groundY = getGroundYElev();
  const bounds = computeBounds(app.project.rooms);
  const minElevZ = hasSecondStory(app.project)
    ? getStoryBaseZ(app.project, 2) + (app.project.defaultWallHeightMm || 8 * MM_PER_FOOT)
    : 9 * MM_PER_FOOT;
  const maxZ = Math.max(bounds.maxZ, minElevZ);

  const pxPerMm = Math.max(
    0.006,
    Math.min(
      app.camera.pxPerMm,
      Math.max(40, frontSize.width - 88) / Math.max(bounds.width, 3000),
      Math.max(40, sideSize.width - 88) / Math.max(bounds.depth, 3000),
      Math.max(40, groundY - 28) / maxZ
    )
  );

  const frontPanX = (frontSize.width - bounds.width * pxPerMm) / 2 - bounds.minX * pxPerMm;
  const sidePanU = (sideSize.width - bounds.depth * pxPerMm) / 2 - bounds.minY * pxPerMm;

  return { frontSize, sideSize, groundY, pxPerMm, frontPanX, sidePanU };
}

function showToast(msg) {
  el.toast.textContent = msg;
  el.toast.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => {
    el.toast.classList.add('hidden');
  }, 2400);
}

function getSelectedRoom() {
  return app.project.rooms.find((r) => r.id === app.selectedId) || null;
}

function getActiveStoryRooms() {
  return getStoryRooms(app.project.rooms, app.activeStory);
}

function getUnderlayRooms() {
  return app.activeStory === 2 ? getStoryRooms(app.project.rooms, 1) : [];
}

function nextRoomName() {
  const count = app.project.rooms.length + 1;
  return app.activeStory === 2 ? `2F Room ${getStoryRooms(app.project.rooms, 2).length + 1}` : `Room ${count}`;
}

function nextRoomTint() {
  return ROOM_TINTS[app.project.rooms.length % ROOM_TINTS.length].id;
}

function updateStorageDisplay() {
  const { kb, svgCount } = getStorageSummary();
  el.tbStorageInfo.textContent = `${svgCount} SVG${svgCount === 1 ? '' : 's'} · ${kb} KB`;
}

function positionInlineLabel() {
  const input = el.inlineRoomLabel;
  const room = getSelectedRoom();
  if (!input || !room || !app.inlineEditing || app.drag || roomStory(room) !== app.activeStory) {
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
  if (!room || !input || roomStory(room) !== app.activeStory) return;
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

/**
 * Fast overlay-only redraw for hover, draft rectangle drawing, and snap guides.
 * Avoids rebuilding static grid and room DOM layers on every pointermove!
 */
function renderOverlays() {
  const planSize = getSvgSize(el.planSvg);
  const activeRooms = getActiveStoryRooms();
  svgLayers.plan.overlay.innerHTML = renderPlanOverlayLayer({
    rooms: activeRooms,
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
  });

  if (app.showElevations) {
    const elev = getElevationLayout();
    svgLayers.front.overlay.innerHTML = renderFrontOverlayLayer({
      rooms: app.project.rooms,
      view: {
        panX: elev.frontPanX,
        pxPerMm: elev.pxPerMm,
        width: elev.frontSize.width,
        height: elev.frontSize.height,
      },
      groundY: elev.groundY,
      selectedId: app.selectedId,
      hoveredId: app.hoveredId,
      snapGuides: app.snapGuides,
    });

    svgLayers.side.overlay.innerHTML = renderSideOverlayLayer({
      rooms: app.project.rooms,
      view: {
        panU: elev.sidePanU,
        pxPerMm: elev.pxPerMm,
        width: elev.sideSize.width,
        height: elev.sideSize.height,
      },
      groundY: elev.groundY,
      selectedId: app.selectedId,
      hoveredId: app.hoveredId,
      snapGuides: app.snapGuides,
    });
  }
}

function renderCanvases() {
  const planSize = getSvgSize(el.planSvg);
  const activeRooms = getActiveStoryRooms();
  const underlayRooms = getUnderlayRooms();
  const story2BaseZMm = hasSecondStory(app.project) ? getStoryBaseZ(app.project, 2) : null;
  const hideLabelRoomId =
    app.inlineEditing && !app.drag && app.selectedId ? app.selectedId : null;

  el.planSvg.setAttribute('viewBox', `0 0 ${planSize.width} ${planSize.height}`);
  const planView = {
    panX: app.camera.panX,
    panY: app.camera.panY,
    pxPerMm: app.camera.pxPerMm,
    width: planSize.width,
    height: planSize.height,
  };

  const planGridKey = `${planView.panX.toFixed(1)}|${planView.panY.toFixed(1)}|${planView.pxPerMm.toFixed(5)}|${planSize.width}|${planSize.height}|${app.project.unitSystem}`;
  if (app._gridKeys.plan !== planGridKey) {
    svgLayers.plan.grid.innerHTML = renderPlanGridLayer({
      unitSystem: app.project.unitSystem,
      view: planView,
    });
    app._gridKeys.plan = planGridKey;
  }

  svgLayers.plan.content.innerHTML = renderPlanRoomsLayer({
    rooms: activeRooms,
    underlayRooms,
    unitSystem: app.project.unitSystem,
    view: planView,
    selectedId: app.selectedId,
    hideLabelRoomId,
    showPerimeterDims: app.showPerimeterDims,
    interactive: true,
  });

  if (app.showElevations) {
    const elev = getElevationLayout();
    const frontView = {
      panX: elev.frontPanX,
      pxPerMm: elev.pxPerMm,
      width: elev.frontSize.width,
      height: elev.frontSize.height,
    };
    el.frontSvg.setAttribute('viewBox', `0 0 ${elev.frontSize.width} ${elev.frontSize.height}`);

    const frontGridKey = `${frontView.panX.toFixed(1)}|${frontView.pxPerMm.toFixed(5)}|${elev.frontSize.width}|${elev.frontSize.height}|${elev.groundY}|${app.project.unitSystem}|${story2BaseZMm || 0}`;
    if (app._gridKeys.front !== frontGridKey) {
      svgLayers.front.grid.innerHTML = renderFrontGridLayer({
        unitSystem: app.project.unitSystem,
        view: frontView,
        groundY: elev.groundY,
        story2BaseZMm,
      });
      app._gridKeys.front = frontGridKey;
    }

    svgLayers.front.content.innerHTML = renderFrontRoomsLayer({
      rooms: app.project.rooms,
      unitSystem: app.project.unitSystem,
      view: frontView,
      groundY: elev.groundY,
      direction: app.frontDirection,
      selectedId: app.selectedId,
      interactive: true,
    });

    const sideView = {
      panU: elev.sidePanU,
      pxPerMm: elev.pxPerMm,
      width: elev.sideSize.width,
      height: elev.sideSize.height,
    };
    el.sideSvg.setAttribute('viewBox', `0 0 ${elev.sideSize.width} ${elev.sideSize.height}`);

    const sideGridKey = `${sideView.panU.toFixed(1)}|${sideView.pxPerMm.toFixed(5)}|${elev.sideSize.width}|${elev.sideSize.height}|${elev.groundY}|${app.project.unitSystem}|${story2BaseZMm || 0}`;
    if (app._gridKeys.side !== sideGridKey) {
      svgLayers.side.grid.innerHTML = renderSideGridLayer({
        unitSystem: app.project.unitSystem,
        view: sideView,
        groundY: elev.groundY,
        story2BaseZMm,
      });
      app._gridKeys.side = sideGridKey;
    }

    svgLayers.side.content.innerHTML = renderSideRoomsLayer({
      rooms: app.project.rooms,
      unitSystem: app.project.unitSystem,
      view: sideView,
      groundY: elev.groundY,
      direction: app.sideDirection,
      selectedId: app.selectedId,
      interactive: true,
    });
  }

  renderOverlays();
  positionInlineLabel();

  const zoomPct = Math.round((app.camera.pxPerMm / 0.045) * 100);
  el.zoomReadout.textContent = `${zoomPct}%`;
}

function setActiveStory(story) {
  const target = story === 2 ? 2 : 1;
  if (target === 2 && !hasSecondStory(app.project)) {
    app.project.stories = [1, 2];
    app.project.story2BaseZMm = getStoryBaseZ(app.project, 2);
    showToast('Added 2nd story — 1st floor shown as dashed underlay');
    scheduleSave();
  }
  if (app.activeStory !== target) {
    app.activeStory = target;
    const sel = getSelectedRoom();
    if (sel && roomStory(sel) !== target) {
      app.selectedId = null;
      deactivateInlineLabel({ blur: true });
    }
    fitToView();
  } else {
    renderAll();
  }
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

  app.camera.pxPerMm = Math.max(0.006, Math.min(pxPerMm, 0.22));
  app.camera.panX =
    (planSize.width - bounds.width * app.camera.pxPerMm) / 2 - bounds.minX * app.camera.pxPerMm;
  app.camera.panY =
    (planSize.height - bounds.depth * app.camera.pxPerMm) / 2 - bounds.minY * app.camera.pxPerMm;

  renderAll();
}

function persistNow() {
  clearTimeout(app.saveTimer);
  const story2BaseZMm = hasSecondStory(app.project) ? getStoryBaseZ(app.project, 2) : null;
  const svgMarkup = buildStandaloneSheetSvg(app.project, {
    showElevations: app.showElevations,
    frontDirection: app.frontDirection,
    sideDirection: app.sideDirection,
    showPerimeterDims: app.showPerimeterDims,
    activeStory: app.activeStory,
    story2BaseZMm,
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
    deactivateInlineLabel({ blur: true });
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
    deactivateInlineLabel({ blur: true });
  }
  scheduleSave();
  renderAll();
}

function duplicateSelectedRoom() {
  const room = getSelectedRoom();
  if (!room) return;
  app.history.push(app.project.rooms);
  const sameStory = getStoryRooms(app.project.rooms, roomStory(room));
  const pos = findNonOverlappingDuplicatePos(room, sameStory);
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
  getElevationLayout,
  getSelectedRoom,
  getActiveStoryRooms,
  nextRoomName,
  nextRoomTint,
  populateSnapOptions: () => populateSnapOptions(ctx),
  updateStorageDisplay,
  renderCanvases,
  renderOverlays,
  positionInlineLabel,
  activateInlineLabel,
  deactivateInlineLabel,
  setActiveStory,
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
  app.activeStory = 1;
  el.projectNameInput.value = app.project.name;
  populateSnapOptions(ctx);
  setupControls(ctx);
  attachCanvasInteractions(ctx);
  attachKeyboardShortcuts(ctx);

  requestAnimationFrame(() => {
    fitToView();
    persistNow();
  });
}

init();
