// DOM UI rendering and control bindings (toolbar, inspector, room list, saved plans, metrics).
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
  getTint,
  getStoryRooms,
  getStoryBaseZ,
  hasSecondStory,
  roomStory,
} from './state.js';
import { computePlanMetrics, roomPerimeterMm, overlapsAny } from './geometry.js';
import { buildStandaloneSheetSvg } from './svg-render.js';
import { listProjects, loadProject, loadProjectSvg, deleteProject } from './storage.js';
import { downloadPng, downloadSvg } from './export.js';

export function populateSnapOptions(ctx) {
  const { app, el } = ctx;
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

function formatAreaVal(areaMm2, u) {
  if (u === 'metric') {
    return `${(areaMm2 / (MM_PER_METER * MM_PER_METER)).toFixed(1)} m²`;
  }
  const sqft = areaMm2 / (MM_PER_FOOT * MM_PER_FOOT);
  return `${sqft >= 100 ? Math.round(sqft) : Number(sqft.toFixed(1))} sq ft`;
}

export function renderMetricsAndTitleBlock(ctx) {
  const { app, el } = ctx;
  const allRooms = app.project.rooms;
  const u = app.project.unitSystem;
  const hasDraft = app.draftRect && app.draftRect.width >= 20 && app.draftRect.depth >= 20;

  const story1Rooms = [
    ...getStoryRooms(allRooms, 1),
    ...(hasDraft && app.activeStory === 1 ? [app.draftRect] : []),
  ];
  const story2Rooms = [
    ...getStoryRooms(allRooms, 2),
    ...(hasDraft && app.activeStory === 2 ? [app.draftRect] : []),
  ];

  const m1 = computePlanMetrics(story1Rooms);
  const m2 = computePlanMetrics(story2Rooms);
  const activeMetrics = app.activeStory === 2 ? m2 : m1;
  const activeCount = app.activeStory === 2 ? story2Rooms.length : story1Rooms.length;
  const totalAreaMm2 = m1.netAreaMm2 + m2.netAreaMm2;

  el.metricTotalArea.textContent = formatAreaVal(totalAreaMm2, u);
  if (story2Rooms.length > 0) {
    el.metricAreaBreakdown.textContent = `1F ${formatAreaVal(m1.netAreaMm2, u)} · 2F ${formatAreaVal(m2.netAreaMm2, u)}`;
    el.metricAreaBreakdown.classList.remove('hidden');
  } else {
    el.metricAreaBreakdown.classList.add('hidden');
  }

  el.metricTotalPerimeter.textContent = formatLength(activeMetrics.totalPerimeterMm, u);
  el.metricOverallBounds.textContent =
    activeCount > 0
      ? `${formatLength(activeMetrics.boundingWidthMm, u, { compact: true })} × ${formatLength(
          activeMetrics.boundingDepthMm,
          u,
          { compact: true }
        )}`
      : '—';
  el.metricRoomCount.textContent = String(story1Rooms.length + story2Rooms.length);

  const defaultWallMm = app.project.defaultWallHeightMm || DEFAULT_WALL_HEIGHT_MM;
  el.tbProjectName.textContent = app.project.name || 'Untitled plan';
  el.tbWallDefault.textContent = `Default wall ${formatLength(defaultWallMm, u, { compact: true })}`;
  if (el.frontHint) {
    el.frontHint.textContent = `Drag top edge to change wall height (default ${formatLength(defaultWallMm, u)})`;
  }
}

export function renderInspector(ctx) {
  const { app, el } = ctx;
  const selectedRooms = ctx.getSelectedRooms();
  const room = ctx.getSelectedRoom();
  const u = app.project.unitSystem;

  if (selectedRooms.length === 0) {
    el.inspectorTitle.textContent = 'Selected room';
    el.roomActions.classList.add('hidden');
    el.roomForm.classList.add('hidden');
    el.multiSelectionState.classList.add('hidden');
    el.noSelectionState.classList.remove('hidden');
    if (document.activeElement !== el.defaultWallInput) {
      el.defaultWallInput.value = formatLength(
        app.project.defaultWallHeightMm || DEFAULT_WALL_HEIGHT_MM,
        u
      );
    }
    return;
  }

  if (selectedRooms.length > 1) {
    el.inspectorTitle.textContent = `${selectedRooms.length} rooms selected`;
    el.roomActions.classList.remove('hidden');
    el.roomForm.classList.add('hidden');
    el.noSelectionState.classList.add('hidden');
    el.multiSelectionState.classList.remove('hidden');
    const metrics = computePlanMetrics(selectedRooms);
    el.multiCalcArea.textContent = formatAreaVal(metrics.netAreaMm2, u);
    el.multiCalcBounds.textContent = `${formatLength(metrics.boundingWidthMm, u, { compact: true })} × ${formatLength(
      metrics.boundingDepthMm,
      u,
      { compact: true }
    )}`;
    return;
  }

  el.inspectorTitle.textContent = 'Selected room';
  el.roomActions.classList.remove('hidden');
  el.roomForm.classList.remove('hidden');
  el.noSelectionState.classList.add('hidden');
  el.multiSelectionState.classList.add('hidden');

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

  for (const btn of el.tintSwatches.querySelectorAll('[data-tint]')) {
    const active = btn.dataset.tint === room.tint;
    btn.classList.toggle('ring-2', active);
    btn.classList.toggle('ring-ink', active);
    btn.classList.toggle('ring-offset-1', active);
    btn.setAttribute('aria-checked', String(active));
  }
}

export function renderRoomList(ctx) {
  const { app, el } = ctx;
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

  const multiStory = hasSecondStory(app.project);
  for (const r of rooms) {
    const tint = getTint(r.tint);
    const isSel = app.selectedIds.includes(r.id);
    const st = roomStory(r);
    const li = document.createElement('li');
    li.className = `flex items-center gap-2 px-2 py-1.5 rounded border cursor-pointer ${
      isSel ? 'bg-blueprint-soft border-[#B4D2EE]' : 'border-transparent hover:bg-vellum'
    }`;
    li.dataset.roomId = r.id;

    const dot = document.createElement('span');
    dot.className = 'w-2.5 h-2.5 rounded-[2px] border shrink-0';
    dot.style.background = tint.fill;
    dot.style.borderColor = tint.stroke;

    const name = document.createElement('span');
    name.className = 'font-medium flex-1 min-w-0 truncate';
    name.textContent = r.name;

    li.append(dot, name);

    if (multiStory) {
      const badge = document.createElement('span');
      badge.className =
        'px-1 rounded bg-desk font-mono text-[10px] font-medium text-muted shrink-0';
      badge.textContent = `${st}F`;
      li.append(badge);
    }

    const meta = document.createElement('span');
    meta.className = 'font-mono text-[11px] text-muted whitespace-nowrap';
    meta.textContent = formatArea(r.width, r.depth, u);

    li.append(meta);
    li.addEventListener('click', (e) => {
      if (ctx.isReadOnly()) return;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        ctx.toggleSelection(r.id);
        return;
      }
      if (app.activeStory !== st) {
        app.activeStory = st;
      }
      app.selectedId = r.id;
      ctx.renderAll();
      ctx.activateInlineLabel({ selectAll: true });
    });
    li.addEventListener('mouseenter', () => {
      if (ctx.isReadOnly()) return;
      app.hoveredId = r.id;
      ctx.renderOverlays();
    });
    li.addEventListener('mouseleave', () => {
      if (app.hoveredId === r.id) {
        app.hoveredId = null;
        ctx.renderOverlays();
      }
    });
    el.roomList.appendChild(li);
  }
}

export function renderSavedPlansList(ctx) {
  const { app, el } = ctx;
  const items = listProjects();
  el.savedList.innerHTML = '';

  for (const item of items) {
    const isActive = item.id === app.project.id;
    const svgThumb = loadProjectSvg(item.id);
    const li = document.createElement('li');
    li.className = `flex items-center gap-2 p-1.5 rounded border cursor-pointer ${
      isActive ? 'border-blueprint bg-blueprint-soft' : 'border-line bg-vellum hover:border-slate-400'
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
    subEl.textContent = `${item.roomCount} room${item.roomCount === 1 ? '' : 's'} · ${
      item.unitSystem === 'metric' ? 'm' : 'ft'
    }`;
    meta.append(nameEl, subEl);

    li.append(thumbWrap, meta);

    let delBtn = null;
    if (items.length > 1) {
      delBtn = document.createElement('button');
      delBtn.className =
        'border-0 bg-transparent text-muted hover:text-coral hover:bg-coral/10 cursor-pointer px-1.5 py-0.5 rounded-[3px] text-sm leading-none max-md:hidden';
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
        ctx.populateSnapOptions();
        ctx.fitToView();
        renderSavedPlansList(ctx);
        ctx.showToast(`Loaded "${app.project.name}"`);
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
          ctx.fitToView();
        }
        renderSavedPlansList(ctx);
        ctx.updateStorageDisplay();
        ctx.showToast('Deleted plan');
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

export function updateToolbarState(ctx) {
  const { app, el } = ctx;
  setSegActive(el.toolSketch, app.tool === 'sketch');
  setSegActive(el.toolPan, app.tool === 'pan');

  const isPanMode = app.tool === 'pan' || app.spacePanning;
  el.planSvg.classList.toggle('cursor-grab', isPanMode);
  el.planSvg.classList.toggle('cursor-crosshair', !isPanMode);

  setSegActive(el.unitImperial, app.project.unitSystem === 'imperial');
  setSegActive(el.unitMetric, app.project.unitSystem === 'metric');

  const secondEnabled = hasSecondStory(app.project);
  setSegActive(el.story1Btn, app.activeStory === 1);
  setSegActive(el.story2Btn, app.activeStory === 2);
  el.story2Btn.textContent = secondEnabled ? '2nd' : '+ 2nd story';
  el.planTitle.textContent = secondEnabled
    ? `Plan view (${app.activeStory === 2 ? '2nd story' : '1st story'})`
    : 'Plan view (Top)';

  setToggleActive(el.toggleSnap, app.snapEnabled);
  el.toggleSnap.setAttribute('aria-pressed', String(app.snapEnabled));

  setToggleActive(el.toggleElevations, app.showElevations);
  el.toggleElevations.setAttribute('aria-pressed', String(app.showElevations));

  el.elevationsRow.classList.toggle('hidden', !app.showElevations);
  el.sheetGrid.classList.toggle('grid-rows-1!', !app.showElevations);

  setToggleActive(el.togglePerimeter, app.showPerimeterDims);
  el.togglePerimeter.setAttribute('aria-pressed', String(app.showPerimeterDims));

  el.frontTitle.textContent =
    app.frontDirection === 'south' ? 'South elevation' : 'North elevation';
  el.sideTitle.textContent =
    app.sideDirection === 'east' ? 'East elevation' : 'West elevation';

  setSegActive(el.btnElevSouth, app.frontDirection === 'south');
  setSegActive(el.btnElevNorth, app.frontDirection === 'north');
  setSegActive(el.btnElevEast, app.sideDirection === 'east');
  setSegActive(el.btnElevWest, app.sideDirection === 'west');

  el.btnUndo.disabled = !app.history.canUndo;
  el.btnRedo.disabled = !app.history.canRedo;
}

export function setupControls(ctx) {
  const { app, el, MIN_ROOM_MM } = ctx;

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
        setTimeout(() => {
          skipNextChange = false;
        }, 0);
      }
    });
  }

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
      const room = ctx.getSelectedRoom();
      if (!room) return;
      app.history.push(app.project.rooms);
      room.tint = t.id;
      ctx.scheduleSave();
      ctx.renderAll();
    });
    el.tintSwatches.appendChild(btn);
  }

  el.projectNameInput.addEventListener('input', () => {
    app.project.name = el.projectNameInput.value.trim() || 'Untitled plan';
    el.tbProjectName.textContent = app.project.name;
    ctx.scheduleSave();
  });

  el.toolSketch.addEventListener('click', () => {
    app.tool = 'sketch';
    updateToolbarState(ctx);
  });
  el.toolPan.addEventListener('click', () => {
    app.tool = 'pan';
    updateToolbarState(ctx);
  });

  const setUnits = (nextUnit) => {
    if (app.project.unitSystem === nextUnit) return;
    app.project.unitSystem = nextUnit;
    ctx.populateSnapOptions();
    ctx.scheduleSave();
    ctx.renderAll();
  };
  el.unitImperial.addEventListener('click', () => setUnits('imperial'));
  el.unitMetric.addEventListener('click', () => setUnits('metric'));

  el.story1Btn.addEventListener('click', () => ctx.setActiveStory(1));
  el.story2Btn.addEventListener('click', () => ctx.setActiveStory(2));

  el.toggleSnap.addEventListener('click', () => {
    app.snapEnabled = !app.snapEnabled;
    updateToolbarState(ctx);
  });
  el.snapStepSelect.addEventListener('change', () => {
    app.snapStepMm = parseFloat(el.snapStepSelect.value) || app.snapStepMm;
  });

  el.toggleElevations.addEventListener('click', () => {
    app.showElevations = !app.showElevations;
    updateToolbarState(ctx);
    requestAnimationFrame(() => ctx.fitToView());
  });
  el.togglePerimeter.addEventListener('click', () => {
    app.showPerimeterDims = !app.showPerimeterDims;
    updateToolbarState(ctx);
    ctx.renderCanvases();
  });
  el.btnFit.addEventListener('click', () => ctx.fitToView());

  el.btnElevSouth.addEventListener('click', () => {
    app.frontDirection = 'south';
    updateToolbarState(ctx);
    ctx.renderCanvases();
  });
  el.btnElevNorth.addEventListener('click', () => {
    app.frontDirection = 'north';
    updateToolbarState(ctx);
    ctx.renderCanvases();
  });
  el.btnElevEast.addEventListener('click', () => {
    app.sideDirection = 'east';
    updateToolbarState(ctx);
    ctx.renderCanvases();
  });
  el.btnElevWest.addEventListener('click', () => {
    app.sideDirection = 'west';
    updateToolbarState(ctx);
    ctx.renderCanvases();
  });

  el.btnUndo.addEventListener('click', ctx.doUndo);
  el.btnRedo.addEventListener('click', ctx.doRedo);

  el.btnNewBlank.addEventListener('click', () => {
    ctx.persistNow();
    const n = listProjects().length + 1;
    app.project = createBlankProject(`Floorplan ${n}`, app.project.unitSystem);
    app.activeStory = 1;
    app.selectedId = null;
    app.hoveredId = null;
    app.history.reset();
    ctx.deactivateInlineLabel({ blur: true });
    el.projectNameInput.value = app.project.name;
    ctx.persistNow();
    ctx.fitToView();
    ctx.showToast('Started blank floorplan');
  });

  el.btnSaveCopy.addEventListener('click', () => {
    ctx.persistNow();
    const copy = structuredClone(app.project);
    copy.id = generateId('plan');
    copy.name = `${app.project.name} (copy)`;
    app.project = copy;
    el.projectNameInput.value = app.project.name;
    ctx.persistNow();
    ctx.renderAll();
    ctx.showToast(`Saved "${app.project.name}"`);
  });

  el.btnCopyLink.addEventListener('click', () => {
    ctx.copyShareLink();
  });

  el.btnDownloadSvg.addEventListener('click', () => {
    const svg = buildStandaloneSheetSvg(app.project, {
      showElevations: app.showElevations,
      frontDirection: app.frontDirection,
      sideDirection: app.sideDirection,
      showPerimeterDims: app.showPerimeterDims,
      activeStory: app.activeStory,
      story2BaseZMm: hasSecondStory(app.project) ? getStoryBaseZ(app.project, 2) : null,
    });
    downloadSvg(svg, app.project.name);
    ctx.showToast('Downloaded SVG sheet');
  });

  el.btnDownloadPng.addEventListener('click', async () => {
    try {
      const svg = buildStandaloneSheetSvg(app.project, {
        showElevations: app.showElevations,
        frontDirection: app.frontDirection,
        sideDirection: app.sideDirection,
        showPerimeterDims: app.showPerimeterDims,
        activeStory: app.activeStory,
        story2BaseZMm: hasSecondStory(app.project) ? getStoryBaseZ(app.project, 2) : null,
      });
      await downloadPng(svg, app.project.name, 2);
      ctx.showToast('Downloaded PNG sheet');
    } catch (err) {
      ctx.showToast('PNG export failed');
      console.error(err);
    }
  });

  // Inline on-canvas room label input (active blinking cursor on selected rectangle)
  el.inlineRoomLabel.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    app.inlineDirty = true;
  });

  el.inlineRoomLabel.addEventListener('input', () => {
    const room = ctx.getSelectedRoom();
    if (!room) return;
    if (!app.inlineUndoPushed) {
      app.history.push(app.project.rooms);
      app.inlineUndoPushed = true;
    }
    app.inlineDirty = true;
    room.name = el.inlineRoomLabel.value;
    if (document.activeElement !== el.roomName) {
      el.roomName.value = room.name;
    }
    ctx.scheduleSave();
    ctx.renderCanvases();
    renderRoomList(ctx);
  });

  el.inlineRoomLabel.addEventListener('keydown', (e) => {
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === 'Enter' || e.key === 'Escape') {
      e.preventDefault();
      ctx.deactivateInlineLabel({ blur: true });
      return;
    }
    // Before typing into the inline label, keep canvas shortcuts seamless
    if (!app.inlineDirty) {
      const key = e.key.toLowerCase();
      if (mod && key === 'z' && !e.shiftKey) {
        e.preventDefault();
        ctx.deactivateInlineLabel({ blur: true });
        ctx.doUndo();
        return;
      }
      if ((mod && key === 'z' && e.shiftKey) || (mod && key === 'y')) {
        e.preventDefault();
        ctx.deactivateInlineLabel({ blur: true });
        ctx.doRedo();
        return;
      }
      if (mod && key === 'c') {
        e.preventDefault();
        ctx.copySelectedRooms();
        return;
      }
      if (mod && key === 'x') {
        e.preventDefault();
        ctx.cutSelectedRooms();
        return;
      }
      if (mod && key === 'v') {
        e.preventDefault();
        ctx.pasteRooms();
        return;
      }
      if (mod && key === 'd') {
        e.preventDefault();
        ctx.duplicateSelectedRooms();
        return;
      }
      if (e.key === 'Delete') {
        e.preventDefault();
        ctx.deleteSelectedRooms();
        return;
      }
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault();
        ctx.deactivateInlineLabel({ blur: true });
        window.dispatchEvent(new KeyboardEvent('keydown', { key: e.key, bubbles: true }));
        return;
      }
    }
    e.stopPropagation();
  });

  el.inlineRoomLabel.addEventListener('blur', () => {
    if (app.inlineEditing) {
      ctx.deactivateInlineLabel({ blur: false });
    }
  });

  // Sidebar room name input with single-step Undo parity per focus session
  let sidebarNameUndoPushed = false;
  let sidebarNameRoomId = null;
  el.roomName.addEventListener('focus', () => {
    sidebarNameUndoPushed = false;
    sidebarNameRoomId = app.selectedId;
  });
  el.roomName.addEventListener('blur', () => {
    sidebarNameUndoPushed = false;
    sidebarNameRoomId = null;
  });
  el.roomName.addEventListener('input', () => {
    const room = ctx.getSelectedRoom();
    if (!room) return;
    if (!sidebarNameUndoPushed || sidebarNameRoomId !== room.id) {
      app.history.push(app.project.rooms);
      sidebarNameUndoPushed = true;
      sidebarNameRoomId = room.id;
    }
    room.name = el.roomName.value;
    ctx.scheduleSave();
    ctx.renderCanvases();
    renderRoomList(ctx);
    updateToolbarState(ctx);
  });

  bindDimensionInput(
    el.roomWidth,
    (mm) => {
      const room = ctx.getSelectedRoom();
      if (!room) return;
      const sameStoryRooms = getStoryRooms(app.project.rooms, roomStory(room));
      if (overlapsAny({ ...room, width: mm }, sameStoryRooms, room.id)) {
        el.roomWidth.setAttribute('aria-invalid', 'true');
        ctx.showToast('Cannot overlap another room');
        return;
      }
      app.history.push(app.project.rooms);
      room.width = mm;
      ctx.scheduleSave();
      ctx.renderAll();
    },
    { minMm: MIN_ROOM_MM }
  );

  bindDimensionInput(
    el.roomDepth,
    (mm) => {
      const room = ctx.getSelectedRoom();
      if (!room) return;
      const sameStoryRooms = getStoryRooms(app.project.rooms, roomStory(room));
      if (overlapsAny({ ...room, depth: mm }, sameStoryRooms, room.id)) {
        el.roomDepth.setAttribute('aria-invalid', 'true');
        ctx.showToast('Cannot overlap another room');
        return;
      }
      app.history.push(app.project.rooms);
      room.depth = mm;
      ctx.scheduleSave();
      ctx.renderAll();
    },
    { minMm: MIN_ROOM_MM }
  );

  bindDimensionInput(
    el.roomHeight,
    (mm) => {
      const room = ctx.getSelectedRoom();
      if (!room) return;
      app.history.push(app.project.rooms);
      room.height = mm;
      ctx.scheduleSave();
      ctx.renderAll();
    },
    { minMm: MIN_ROOM_MM }
  );

  bindDimensionInput(
    el.roomBaseZ,
    (mm) => {
      const room = ctx.getSelectedRoom();
      if (!room) return;
      app.history.push(app.project.rooms);
      room.baseZ = mm;
      ctx.scheduleSave();
      ctx.renderAll();
    },
    { minMm: 0 }
  );

  bindDimensionInput(el.roomX, (mm) => {
    const room = ctx.getSelectedRoom();
    if (!room) return;
    const sameStoryRooms = getStoryRooms(app.project.rooms, roomStory(room));
    if (overlapsAny({ ...room, x: mm }, sameStoryRooms, room.id)) {
      el.roomX.setAttribute('aria-invalid', 'true');
      ctx.showToast('Cannot overlap another room');
      return;
    }
    app.history.push(app.project.rooms);
    room.x = mm;
    ctx.scheduleSave();
    ctx.renderAll();
  });

  bindDimensionInput(el.roomY, (mm) => {
    const room = ctx.getSelectedRoom();
    if (!room) return;
    const sameStoryRooms = getStoryRooms(app.project.rooms, roomStory(room));
    if (overlapsAny({ ...room, y: mm }, sameStoryRooms, room.id)) {
      el.roomY.setAttribute('aria-invalid', 'true');
      ctx.showToast('Cannot overlap another room');
      return;
    }
    app.history.push(app.project.rooms);
    room.y = mm;
    ctx.scheduleSave();
    ctx.renderAll();
  });

  bindDimensionInput(
    el.defaultWallInput,
    (mm) => {
      app.project.defaultWallHeightMm = mm;
      ctx.scheduleSave();
      renderMetricsAndTitleBlock(ctx);
      ctx.showToast(`Default wall height set to ${formatLength(mm, app.project.unitSystem)}`);
    },
    { minMm: MIN_ROOM_MM }
  );

  el.btnDupRoom.addEventListener('click', ctx.duplicateSelectedRoom);
  el.btnDelRoom.addEventListener('click', ctx.deleteSelectedRoom);
}
