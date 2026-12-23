// Canvas pointer interactions (Plan, Front Elevation, Side Elevation) and keyboard shortcuts.
import { DEFAULT_WALL_HEIGHT_MM } from './units.js';
import { generateId, computeBounds, getStoryRooms, getStoryBaseZ, roomStory } from './state.js';
import {
  snapAxisPoint,
  getPlanCandidates,
  getElevationZCandidates,
  snapMovedRoom,
} from './snap.js';
import {
  overlapsAny,
  groupOverlapsAny,
  clampDrawRect,
  resolveMovePosition,
  resolveGroupMoveOffset,
  resolveAxisMove,
  clampResizeRect,
} from './geometry.js';

export function attachCanvasInteractions(ctx) {
  const { app, el, MIN_ROOM_MM } = ctx;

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
    // 10 screen pixels converted to world mm for zoom-independent magnetic snapping
    return 10 / app.camera.pxPerMm;
  }

  function snapOpts(e) {
    return {
      thresholdMm: snapThresholdMm(),
      gridStepMm: app.snapStepMm,
      gridEnabled: app.snapEnabled,
      bypass: e.altKey,
    };
  }

  // =========================================================================
  // PLAN INTERACTION:
  //   - 1 click + drag on empty canvas => Draw new rectangle immediately
  //   - 1 click + drag on existing room => Select & move immediately
  //   - 1 click + drag on resize handle => Resize immediately
  // =========================================================================
  // Suppress browser context menu on Plan SVG so right-click drag pans cleanly
  el.planSvg.addEventListener('contextmenu', (e) => {
    e.preventDefault();
  });

  el.planSvg.addEventListener('pointerdown', (e) => {
    if (ctx.isReadOnly()) return;
    if (e.button === 1 || e.button === 2 || app.tool === 'pan' || app.spacePanning) {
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
      ctx.renderAll();
      return;
    }

    if (action === 'move' && roomId) {
      const room = app.project.rooms.find((r) => r.id === roomId);
      if (!room) return;
      e.preventDefault();

      // Ctrl/Cmd + Click toggles multiselect without starting a drag
      if (e.ctrlKey || e.metaKey) {
        ctx.toggleSelection(room.id);
        return;
      }

      el.planSvg.setPointerCapture(e.pointerId);

      // Dragging any room inside an active 2+ selection moves the entire group together
      if (app.selectedIds.length > 1 && app.selectedIds.includes(room.id)) {
        const selectedRooms = ctx.getSelectedRooms();
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const r of selectedRooms) {
          minX = Math.min(minX, r.x);
          minY = Math.min(minY, r.y);
          maxX = Math.max(maxX, r.x + r.width);
          maxY = Math.max(maxY, r.y + r.depth);
        }
        app.drag = {
          type: 'plan-group-move',
          clickedRoomId: room.id,
          roomIds: selectedRooms.map((r) => r.id),
          origRooms: selectedRooms.map((r) => ({ ...r })),
          groupBounds: { x: minX, y: minY, width: maxX - minX, depth: maxY - minY },
          lastOffset: { dx: 0, dy: 0 },
          startX: pt.x,
          startY: pt.y,
          hasMoved: false,
          snapshot: structuredClone(app.project.rooms),
        };
        ctx.renderAll();
        return;
      }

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
      ctx.renderAll();
      return;
    }

    // Empty space in Sketch mode => 1-click drag to draw a new rectangle
    e.preventDefault();
    ctx.deactivateInlineLabel({ blur: true });
    el.planSvg.setPointerCapture(e.pointerId);
    const { xCandidates, yCandidates } = getPlanCandidates(app.project.rooms);
    const opts = snapOpts(e);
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
      story: app.activeStory,
      x: sx.value,
      y: sy.value,
      width: 0,
      depth: 0,
      height: app.project.defaultWallHeightMm || DEFAULT_WALL_HEIGHT_MM,
      baseZ: getStoryBaseZ(app.project, app.activeStory),
    };
    ctx.renderAll();
  });

  el.planSvg.addEventListener('pointermove', (e) => {
    if (ctx.isReadOnly()) return;
    if (!app.drag) {
      const hoverRoom = e.target.closest?.('[data-room-id]');
      const nextHov = hoverRoom ? hoverRoom.dataset.roomId : null;
      if (nextHov !== app.hoveredId) {
        app.hoveredId = nextHov;
        ctx.renderOverlays();
      }
      return;
    }

    if (app.drag.type === 'pan') {
      app.camera.panX = app.drag.origPanX + (e.clientX - app.drag.startClientX);
      app.camera.panY = app.drag.origPanY + (e.clientY - app.drag.startClientY);
      ctx.renderCanvases();
      return;
    }

    const pt = screenToPlanWorld(el.planSvg, e.clientX, e.clientY);
    const opts = snapOpts(e);

    if (app.drag.type === 'plan-draw') {
      // Snap to ALL rooms (including 1st-floor ghost underlay) while blocking overlap only on active story
      const { xCandidates, yCandidates } = getPlanCandidates(app.project.rooms);
      const sx = snapAxisPoint(pt.x, xCandidates, opts);
      const sy = snapAxisPoint(pt.y, yCandidates, opts);

      const sameStoryRooms = getStoryRooms(app.project.rooms, app.activeStory);
      const clamped = clampDrawRect(
        app.drag.anchorX,
        app.drag.anchorY,
        sx.value,
        sy.value,
        sameStoryRooms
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
        x: sx.guide
          ? [{ pos: sx.guide.pos, from: Math.min(y1, sx.guide.refStart), to: Math.max(y2, sx.guide.refEnd) }]
          : [],
        y: sy.guide
          ? [{ pos: sy.guide.pos, from: Math.min(x1, sy.guide.refStart), to: Math.max(x2, sy.guide.refEnd) }]
          : [],
      };
      ctx.renderOverlays();
      ctx.renderMetricsAndTitleBlock();
      return;
    }

    if (app.drag.type === 'plan-group-move') {
      const dx = pt.x - app.drag.startX;
      const dy = pt.y - app.drag.startY;
      if (!app.drag.hasMoved && Math.hypot(dx, dy) * app.camera.pxPerMm < 3) {
        return;
      }
      if (!app.drag.hasMoved) {
        app.drag.hasMoved = true;
        app.history.push(app.drag.snapshot);
      }
      const excludeSet = new Set(app.drag.roomIds);
      const otherAllRooms = app.project.rooms.filter((r) => !excludeSet.has(r.id));
      const gb = app.drag.groupBounds;
      const snapped = snapMovedRoom(
        gb.x + dx,
        gb.y + dy,
        gb.width,
        gb.depth,
        otherAllRooms,
        null,
        opts
      );
      const desiredOffset = { dx: snapped.x - gb.x, dy: snapped.y - gb.y };
      const targetStory = roomStory(app.drag.origRooms[0]);
      const sameStoryRooms = getStoryRooms(app.project.rooms, targetStory);
      const resolved = resolveGroupMoveOffset(
        app.drag.origRooms,
        app.drag.lastOffset,
        desiredOffset,
        sameStoryRooms,
        excludeSet
      );
      app.drag.lastOffset = { dx: resolved.dx, dy: resolved.dy };
      const origById = new Map(app.drag.origRooms.map((r) => [r.id, r]));
      for (const r of app.project.rooms) {
        const orig = origById.get(r.id);
        if (orig) {
          r.x = orig.x + resolved.dx;
          r.y = orig.y + resolved.dy;
        }
      }
      app.snapGuides = snapped.guides;
      ctx.renderAll();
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
      const sameStoryRooms = getStoryRooms(app.project.rooms, roomStory(room));
      const resolved = resolveMovePosition(
        { x: room.x, y: room.y, width: room.width, depth: room.depth },
        { x: snapped.x, y: snapped.y, width: room.width, depth: room.depth },
        sameStoryRooms,
        room.id
      );
      room.x = resolved.x;
      room.y = resolved.y;
      app.snapGuides = snapped.guides;
      ctx.renderAll();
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

      const sameStoryRooms = getStoryRooms(app.project.rooms, roomStory(room));
      const clamped = clampResizeRect(
        { x: room.x, y: room.y, width: room.width, depth: room.depth },
        { x: left, y: top, width: right - left, depth: bottom - top },
        h,
        sameStoryRooms,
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
      ctx.renderAll();
    }
  });

  function finishPlanPointer() {
    if (!app.drag) return;
    const d = app.drag;
    app.drag = null;
    app.snapGuides = null;
    el.planSvg.classList.remove('cursor-grabbing');

    if (d.type === 'plan-draw') {
      const rect = app.draftRect;
      app.draftRect = null;
      const sameStoryRooms = getStoryRooms(app.project.rooms, app.activeStory);
      if (
        rect &&
        rect.width >= MIN_ROOM_MM &&
        rect.depth >= MIN_ROOM_MM &&
        !overlapsAny(rect, sameStoryRooms)
      ) {
        app.history.push(app.project.rooms);
        const newRoom = {
          id: generateId('room'),
          name: ctx.nextRoomName(),
          story: app.activeStory,
          x: rect.x,
          y: rect.y,
          width: rect.width,
          depth: rect.depth,
          height: app.project.defaultWallHeightMm || DEFAULT_WALL_HEIGHT_MM,
          baseZ: getStoryBaseZ(app.project, app.activeStory),
          tint: ctx.nextRoomTint(),
        };
        app.project.rooms.push(newRoom);
        app.selectedId = newRoom.id;
        ctx.scheduleSave();
        ctx.renderAll();
        ctx.activateInlineLabel({ selectAll: true });
        return;
      }
      ctx.renderAll();
      return;
    }

    if (d.type === 'plan-group-move') {
      if (d.hasMoved) {
        ctx.scheduleSave();
        ctx.renderAll();
      } else {
        // Plain click on one room of a multi-selection collapses to that room & opens inline label
        app.selectedId = d.clickedRoomId;
        ctx.renderAll();
        ctx.activateInlineLabel({ selectAll: true });
      }
      return;
    }

    if (d.type === 'plan-move') {
      if (d.hasMoved) {
        ctx.scheduleSave();
        ctx.renderAll();
      } else {
        // Simple click on an existing rectangle => activate inline cursor to label it!
        ctx.renderAll();
        ctx.activateInlineLabel({ selectAll: true });
      }
      return;
    }

    if (d.type === 'plan-resize' && d.hasMoved) {
      ctx.scheduleSave();
      ctx.renderAll();
      return;
    }

    ctx.renderCanvases();
  }

  el.planSvg.addEventListener('pointerup', finishPlanPointer);
  el.planSvg.addEventListener('pointercancel', finishPlanPointer);
  el.planSvg.addEventListener('pointerleave', () => {
    if (!app.drag && app.hoveredId) {
      app.hoveredId = null;
      ctx.renderOverlays();
    }
  });

  // Wheel zoom centered on cursor (syncs across all 3 orthographic views)
  el.planSvg.addEventListener(
    'wheel',
    (e) => {
      if (ctx.isReadOnly()) return;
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
      ctx.renderCanvases();
    },
    { passive: false }
  );

  // =========================================================================
  // FRONT ELEVATION INTERACTION (South/North)
  // =========================================================================
  el.frontSvg.addEventListener('pointerdown', (e) => {
    if (ctx.isReadOnly()) return;
    if (e.button !== 0) return;
    const target = e.target;
    const action = target.dataset?.action;
    const roomId = target.dataset?.roomId;
    if (!roomId) {
      app.selectedId = null;
      ctx.renderAll();
      return;
    }
    const room = app.project.rooms.find((r) => r.id === roomId);
    if (!room) return;

    e.preventDefault();
    if (action !== 'elev-resize' && (e.ctrlKey || e.metaKey)) {
      ctx.toggleSelection(room.id);
      return;
    }

    el.frontSvg.setPointerCapture(e.pointerId);
    app.activeStory = roomStory(room);
    app.selectedId = room.id;

    const rect = el.frontSvg.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const elev = ctx.getElevationLayout();
    const worldX = (sx - elev.frontPanX) / elev.pxPerMm;
    const worldZ = (elev.groundY - sy) / elev.pxPerMm;

    if (action === 'elev-resize') {
      app.drag = {
        type: 'front-resize',
        roomId: room.id,
        handle: target.dataset.handle,
        orig: { ...room },
        startX: worldX,
        startZ: worldZ,
        elev,
        hasMoved: false,
        snapshot: structuredClone(app.project.rooms),
      };
    } else {
      app.drag = {
        type: 'front-move',
        roomId: room.id,
        orig: { ...room },
        startX: worldX,
        elev,
        hasMoved: false,
        snapshot: structuredClone(app.project.rooms),
      };
    }
    ctx.renderAll();
  });

  el.frontSvg.addEventListener('pointermove', (e) => {
    if (ctx.isReadOnly()) return;
    if (!app.drag) {
      const hoverRoom = e.target.closest?.('[data-room-id]');
      const nextHov = hoverRoom ? hoverRoom.dataset.roomId : null;
      if (nextHov !== app.hoveredId) {
        app.hoveredId = nextHov;
        ctx.renderOverlays();
      }
      return;
    }
    if (app.drag.type !== 'front-resize' && app.drag.type !== 'front-move') return;

    const room = app.project.rooms.find((r) => r.id === app.drag.roomId);
    if (!room) return;

    const rect = el.frontSvg.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const elev = app.drag.elev;
    const worldX = (sx - elev.frontPanX) / elev.pxPerMm;
    const worldZ = (elev.groundY - sy) / elev.pxPerMm;
    const opts = {
      thresholdMm: 10 / elev.pxPerMm,
      gridStepMm: app.snapStepMm,
      gridEnabled: app.snapEnabled,
      bypass: e.altKey,
    };

    if (app.drag.type === 'front-move') {
      const dx = worldX - app.drag.startX;
      if (!app.drag.hasMoved && Math.abs(dx) * elev.pxPerMm < 3) return;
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
      const sameStoryRooms = getStoryRooms(app.project.rooms, roomStory(room));
      room.x = resolveAxisMove(room, 'x', snapped.x, sameStoryRooms);
      app.snapGuides = { x: snapped.guides.x, y: [], z: [] };
      ctx.renderAll();
      return;
    }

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
      const sameStoryRooms = getStoryRooms(app.project.rooms, roomStory(room));
      const clamped = clampResizeRect(
        { x: room.x, y: room.y, width: room.width, depth: room.depth },
        { x: newLeft, y: room.y, width: right - newLeft, depth: room.depth },
        'w',
        sameStoryRooms,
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
      const sameStoryRooms = getStoryRooms(app.project.rooms, roomStory(room));
      const clamped = clampResizeRect(
        { x: room.x, y: room.y, width: room.width, depth: room.depth },
        { x: orig.x, y: room.y, width: newRight - orig.x, depth: room.depth },
        'e',
        sameStoryRooms,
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
    ctx.renderAll();
  });

  function finishElevationPointer() {
    if (!app.drag) return;
    const d = app.drag;
    app.drag = null;
    app.snapGuides = null;
    if (d.hasMoved) {
      ctx.scheduleSave();
      ctx.renderAll();
    } else if (d.type === 'front-move' || d.type === 'side-move') {
      ctx.renderAll();
      ctx.activateInlineLabel({ selectAll: true });
    } else {
      ctx.renderAll();
    }
  }

  el.frontSvg.addEventListener('pointerup', finishElevationPointer);
  el.frontSvg.addEventListener('pointercancel', finishElevationPointer);
  el.frontSvg.addEventListener('pointerleave', () => {
    if (!app.drag && app.hoveredId) {
      app.hoveredId = null;
      ctx.renderOverlays();
    }
  });

  // =========================================================================
  // SIDE ELEVATION INTERACTION (East/West — upright side-by-side with South/North)
  // =========================================================================
  el.sideSvg.addEventListener('pointerdown', (e) => {
    if (ctx.isReadOnly()) return;
    if (e.button !== 0) return;
    const target = e.target;
    const action = target.dataset?.action;
    const roomId = target.dataset?.roomId;
    if (!roomId) {
      app.selectedId = null;
      ctx.renderAll();
      return;
    }
    const room = app.project.rooms.find((r) => r.id === roomId);
    if (!room) return;

    e.preventDefault();
    if (action !== 'elev-resize' && (e.ctrlKey || e.metaKey)) {
      ctx.toggleSelection(room.id);
      return;
    }

    el.sideSvg.setPointerCapture(e.pointerId);
    app.activeStory = roomStory(room);
    app.selectedId = room.id;

    const rect = el.sideSvg.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const elev = ctx.getElevationLayout();
    const worldY = (sx - elev.sidePanU) / elev.pxPerMm;
    const worldZ = (elev.groundY - sy) / elev.pxPerMm;

    if (action === 'elev-resize') {
      app.drag = {
        type: 'side-resize',
        roomId: room.id,
        handle: target.dataset.handle,
        orig: { ...room },
        startY: worldY,
        startZ: worldZ,
        elev,
        hasMoved: false,
        snapshot: structuredClone(app.project.rooms),
      };
    } else {
      app.drag = {
        type: 'side-move',
        roomId: room.id,
        orig: { ...room },
        startY: worldY,
        elev,
        hasMoved: false,
        snapshot: structuredClone(app.project.rooms),
      };
    }
    ctx.renderAll();
  });

  el.sideSvg.addEventListener('pointermove', (e) => {
    if (ctx.isReadOnly()) return;
    if (!app.drag) {
      const hoverRoom = e.target.closest?.('[data-room-id]');
      const nextHov = hoverRoom ? hoverRoom.dataset.roomId : null;
      if (nextHov !== app.hoveredId) {
        app.hoveredId = nextHov;
        ctx.renderOverlays();
      }
      return;
    }
    if (app.drag.type !== 'side-resize' && app.drag.type !== 'side-move') return;

    const room = app.project.rooms.find((r) => r.id === app.drag.roomId);
    if (!room) return;

    const rect = el.sideSvg.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const elev = app.drag.elev;
    const worldY = (sx - elev.sidePanU) / elev.pxPerMm;
    const worldZ = (elev.groundY - sy) / elev.pxPerMm;
    const opts = {
      thresholdMm: 10 / elev.pxPerMm,
      gridStepMm: app.snapStepMm,
      gridEnabled: app.snapEnabled,
      bypass: e.altKey,
    };

    if (app.drag.type === 'side-move') {
      const dy = worldY - app.drag.startY;
      if (!app.drag.hasMoved && Math.abs(dy) * elev.pxPerMm < 3) return;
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
      const sameStoryRooms = getStoryRooms(app.project.rooms, roomStory(room));
      room.y = resolveAxisMove(room, 'y', snapped.y, sameStoryRooms);
      app.snapGuides = { x: [], y: snapped.guides.y, z: [] };
      ctx.renderAll();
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
      const sameStoryRooms = getStoryRooms(app.project.rooms, roomStory(room));
      const clamped = clampResizeRect(
        { x: room.x, y: room.y, width: room.width, depth: room.depth },
        { x: room.x, y: newTop, width: room.width, depth: bottom - newTop },
        'n',
        sameStoryRooms,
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
      const sameStoryRooms = getStoryRooms(app.project.rooms, roomStory(room));
      const clamped = clampResizeRect(
        { x: room.x, y: room.y, width: room.width, depth: room.depth },
        { x: room.x, y: orig.y, width: room.width, depth: newBottom - orig.y },
        's',
        sameStoryRooms,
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
    ctx.renderAll();
  });

  el.sideSvg.addEventListener('pointerup', finishElevationPointer);
  el.sideSvg.addEventListener('pointercancel', finishElevationPointer);
  el.sideSvg.addEventListener('pointerleave', () => {
    if (!app.drag && app.hoveredId) {
      app.hoveredId = null;
      ctx.renderOverlays();
    }
  });
}

export function attachKeyboardShortcuts(ctx) {
  const { app } = ctx;

  window.addEventListener('keydown', (e) => {
    if (ctx.isReadOnly()) return;
    const tag = document.activeElement?.tagName;
    const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

    if (e.code === 'Space' && !typing && !app.spacePanning) {
      e.preventDefault();
      app.spacePanning = true;
      ctx.updateToolbarState();
      return;
    }

    if (typing) return;

    const mod = e.metaKey || e.ctrlKey;
    const key = e.key.toLowerCase();

    if (mod && key === 'z' && !e.shiftKey) {
      e.preventDefault();
      ctx.doUndo();
      return;
    }
    if ((mod && key === 'z' && e.shiftKey) || (mod && key === 'y')) {
      e.preventDefault();
      ctx.doRedo();
      return;
    }
    if (mod && key === 'c') {
      if (ctx.copySelectedRooms()) e.preventDefault();
      return;
    }
    if (mod && key === 'x') {
      if (ctx.cutSelectedRooms()) e.preventDefault();
      return;
    }
    if (mod && key === 'v') {
      if (ctx.pasteRooms()) e.preventDefault();
      return;
    }
    if (mod && key === 'a') {
      e.preventDefault();
      ctx.selectAllActiveStory();
      return;
    }
    if (mod && key === 'd') {
      e.preventDefault();
      ctx.duplicateSelectedRooms();
      return;
    }

    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (app.selectedIds.length > 0) {
        e.preventDefault();
        ctx.deleteSelectedRooms();
      }
      return;
    }

    if (e.key === 'Escape') {
      app.selectedId = null;
      ctx.renderAll();
      return;
    }

    if (!mod && (key === 'v' || key === 'r')) {
      app.tool = 'sketch';
      ctx.updateToolbarState();
      return;
    }
    if (!mod && key === 'h') {
      app.tool = 'pan';
      ctx.updateToolbarState();
      return;
    }
    if (!mod && key === 's') {
      app.snapEnabled = !app.snapEnabled;
      ctx.updateToolbarState();
      return;
    }
    if (!mod && key === 'e') {
      app.showElevations = !app.showElevations;
      ctx.updateToolbarState();
      requestAnimationFrame(() => ctx.fitToView());
      return;
    }
    if (!mod && key === 'p') {
      app.showPerimeterDims = !app.showPerimeterDims;
      ctx.updateToolbarState();
      ctx.renderCanvases();
      return;
    }
    if (!mod && e.key === '1') {
      ctx.setActiveStory(1);
      return;
    }
    if (!mod && e.key === '2') {
      ctx.setActiveStory(2);
      return;
    }
    if (!mod && e.key === '0') {
      ctx.fitToView();
      return;
    }

    // Arrow keys nudge selected room(s) by snap increment (respecting per-story non-overlap)
    if (app.selectedIds.length > 0 && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
      const selectedRooms = ctx.getSelectedRooms();
      if (selectedRooms.length === 0) return;
      e.preventDefault();
      const step = app.snapEnabled ? app.snapStepMm : 25.4;
      let dx = 0;
      let dy = 0;
      if (e.key === 'ArrowLeft') dx = -step;
      if (e.key === 'ArrowRight') dx = step;
      if (e.key === 'ArrowUp') dy = -step;
      if (e.key === 'ArrowDown') dy = step;

      const targetStory = roomStory(selectedRooms[0]);
      const sameStoryRooms = getStoryRooms(app.project.rooms, targetStory);
      const excludeIds = new Set(selectedRooms.map((r) => r.id));
      if (groupOverlapsAny(selectedRooms, dx, dy, sameStoryRooms, excludeIds)) {
        ctx.showToast('Cannot overlap another room');
        return;
      }
      app.history.push(app.project.rooms);
      for (const r of selectedRooms) {
        r.x += dx;
        r.y += dy;
      }
      ctx.scheduleSave();
      ctx.renderAll();
    }
  });

  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space' && app.spacePanning) {
      app.spacePanning = false;
      ctx.updateToolbarState();
    }
  });
}
