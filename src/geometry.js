// Exact axis-aligned rectangle union metrics:
// - Net footprint area (handles touching and overlapping rooms without double-counting)
// - Gross room area sum
// - Exact exterior perimeter length (shared interior walls excluded)
// - Merged exterior perimeter wall segments (North, South, East, West runs) for architectural dimension chains

const EPS = 0.05; // 0.05 mm dedupe tolerance

function uniqueSorted(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const out = [];
  for (const v of sorted) {
    if (out.length === 0 || v - out[out.length - 1] > EPS) {
      out.push(v);
    }
  }
  return out;
}

/**
 * Compute exact footprint union area, exterior perimeter, and merged outer wall segments.
 * Each segment: { side: 'N'|'S'|'E'|'W', x1, y1, x2, y2, length }
 */
export function computePlanMetrics(rooms) {
  if (!rooms || rooms.length === 0) {
    return {
      roomCount: 0,
      grossAreaMm2: 0,
      netAreaMm2: 0,
      totalPerimeterMm: 0,
      boundingWidthMm: 0,
      boundingDepthMm: 0,
      segments: [],
      hasOverlap: false,
    };
  }

  let grossAreaMm2 = 0;
  const xsRaw = [];
  const ysRaw = [];

  for (const r of rooms) {
    if (r.width <= EPS || r.depth <= EPS) continue;
    grossAreaMm2 += r.width * r.depth;
    xsRaw.push(r.x, r.x + r.width);
    ysRaw.push(r.y, r.y + r.depth);
  }

  const xs = uniqueSorted(xsRaw);
  const ys = uniqueSorted(ysRaw);
  const nx = xs.length - 1;
  const ny = ys.length - 1;

  if (nx <= 0 || ny <= 0) {
    return {
      roomCount: rooms.length,
      grossAreaMm2: 0,
      netAreaMm2: 0,
      totalPerimeterMm: 0,
      boundingWidthMm: 0,
      boundingDepthMm: 0,
      segments: [],
      hasOverlap: false,
    };
  }

  // Build occupancy grid [ix][iy]
  const occupied = Array.from({ length: nx }, () => new Uint8Array(ny));
  for (const r of rooms) {
    const rx1 = r.x;
    const rx2 = r.x + r.width;
    const ry1 = r.y;
    const ry2 = r.y + r.depth;
    for (let ix = 0; ix < nx; ix++) {
      const cx = (xs[ix] + xs[ix + 1]) / 2;
      if (cx < rx1 - EPS || cx > rx2 + EPS) continue;
      for (let iy = 0; iy < ny; iy++) {
        const cy = (ys[iy] + ys[iy + 1]) / 2;
        if (cy >= ry1 - EPS && cy <= ry2 + EPS) {
          occupied[ix][iy] = 1;
        }
      }
    }
  }

  // Sum exact net union area
  let netAreaMm2 = 0;
  for (let ix = 0; ix < nx; ix++) {
    const w = xs[ix + 1] - xs[ix];
    for (let iy = 0; iy < ny; iy++) {
      if (occupied[ix][iy]) {
        netAreaMm2 += w * (ys[iy + 1] - ys[iy]);
      }
    }
  }

  // Extract boundary edges on all 4 sides and merge contiguous collinear runs
  const segments = [];

  // Horizontal edges: North (top of cell, empty above) & South (bottom of cell, empty below)
  for (let iy = 0; iy <= ny; iy++) {
    // North facing boundary at y = ys[iy]: cell below (iy) is occupied, cell above (iy-1) is empty
    let runStart = null;
    for (let ix = 0; ix <= nx; ix++) {
      const isBoundary =
        ix < nx &&
        iy < ny &&
        occupied[ix][iy] === 1 &&
        (iy === 0 || occupied[ix][iy - 1] === 0);
      if (isBoundary && runStart === null) {
        runStart = xs[ix];
      } else if (!isBoundary && runStart !== null) {
        const runEnd = xs[ix];
        segments.push({
          side: 'N',
          x1: runStart,
          y1: ys[iy],
          x2: runEnd,
          y2: ys[iy],
          length: runEnd - runStart,
        });
        runStart = null;
      }
    }

    // South facing boundary at y = ys[iy]: cell above (iy-1) is occupied, cell below (iy) is empty
    runStart = null;
    for (let ix = 0; ix <= nx; ix++) {
      const isBoundary =
        ix < nx &&
        iy > 0 &&
        occupied[ix][iy - 1] === 1 &&
        (iy === ny || occupied[ix][iy] === 0);
      if (isBoundary && runStart === null) {
        runStart = xs[ix];
      } else if (!isBoundary && runStart !== null) {
        const runEnd = xs[ix];
        segments.push({
          side: 'S',
          x1: runStart,
          y1: ys[iy],
          x2: runEnd,
          y2: ys[iy],
          length: runEnd - runStart,
        });
        runStart = null;
      }
    }
  }

  // Vertical edges: West (left of cell, empty left) & East (right of cell, empty right)
  for (let ix = 0; ix <= nx; ix++) {
    // West facing boundary at x = xs[ix]: cell right (ix) occupied, cell left (ix-1) empty
    let runStart = null;
    for (let iy = 0; iy <= ny; iy++) {
      const isBoundary =
        iy < ny &&
        ix < nx &&
        occupied[ix][iy] === 1 &&
        (ix === 0 || occupied[ix - 1][iy] === 0);
      if (isBoundary && runStart === null) {
        runStart = ys[iy];
      } else if (!isBoundary && runStart !== null) {
        const runEnd = ys[iy];
        segments.push({
          side: 'W',
          x1: xs[ix],
          y1: runStart,
          x2: xs[ix],
          y2: runEnd,
          length: runEnd - runStart,
        });
        runStart = null;
      }
    }

    // East facing boundary at x = xs[ix]: cell left (ix-1) occupied, cell right (ix) empty
    runStart = null;
    for (let iy = 0; iy <= ny; iy++) {
      const isBoundary =
        iy < ny &&
        ix > 0 &&
        occupied[ix - 1][iy] === 1 &&
        (ix === nx || occupied[ix][iy] === 0);
      if (isBoundary && runStart === null) {
        runStart = ys[iy];
      } else if (!isBoundary && runStart !== null) {
        const runEnd = ys[iy];
        segments.push({
          side: 'E',
          x1: xs[ix],
          y1: runStart,
          x2: xs[ix],
          y2: runEnd,
          length: runEnd - runStart,
        });
        runStart = null;
      }
    }
  }

  const totalPerimeterMm = segments.reduce((sum, s) => sum + s.length, 0);
  const boundingWidthMm = xs[xs.length - 1] - xs[0];
  const boundingDepthMm = ys[ys.length - 1] - ys[0];

  return {
    roomCount: rooms.length,
    grossAreaMm2,
    netAreaMm2,
    totalPerimeterMm,
    boundingWidthMm,
    boundingDepthMm,
    minX: xs[0],
    maxX: xs[xs.length - 1],
    minY: ys[0],
    maxY: ys[ys.length - 1],
    segments,
    hasOverlap: grossAreaMm2 - netAreaMm2 > 100, // > 1 cm² overlap
  };
}

export function roomPerimeterMm(room) {
  return 2 * (room.width + room.depth);
}

export function roomAreaMm2(room) {
  return room.width * room.depth;
}

const OVERLAP_EPS = 0.5; // 0.5 mm tolerance so flush wall-to-wall touching is always allowed

export function rectsOverlap(a, b) {
  return (
    a.x < b.x + b.width - OVERLAP_EPS &&
    a.x + a.width > b.x + OVERLAP_EPS &&
    a.y < b.y + b.depth - OVERLAP_EPS &&
    a.y + a.depth > b.y + OVERLAP_EPS
  );
}

export function overlapsAny(candidate, rooms, excludeId = null) {
  for (const r of rooms) {
    if (r.id === excludeId) continue;
    if (rectsOverlap(candidate, r)) return r;
  }
  return null;
}

/**
 * Clamp a newly drawn rectangle anchored at (anchorX, anchorY) dragged toward (targetX, targetY)
 * so it stops flush against any existing room rather than overlapping it.
 */
export function clampDrawRect(anchorX, anchorY, targetX, targetY, rooms) {
  let tx = targetX;
  let ty = targetY;

  // Iteratively resolve blocking rooms (up to 6 passes for corner stacks)
  for (let pass = 0; pass < 6; pass++) {
    const rect = {
      x: Math.min(anchorX, tx),
      y: Math.min(anchorY, ty),
      width: Math.abs(tx - anchorX),
      depth: Math.abs(ty - anchorY),
    };
    const blocker = overlapsAny(rect, rooms);
    if (!blocker) break;

    // Candidate clamp along X (stopping flush against blocker's nearest vertical wall)
    const clampedTx = tx >= anchorX ? Math.min(tx, blocker.x) : Math.max(tx, blocker.x + blocker.width);
    // Candidate clamp along Y (stopping flush against blocker's nearest horizontal wall)
    const clampedTy = ty >= anchorY ? Math.min(ty, blocker.y) : Math.max(ty, blocker.y + blocker.depth);

    const dxCost = Math.abs(tx - clampedTx);
    const dyCost = Math.abs(ty - clampedTy);

    // Choose whichever clamp preserves more area (or minimal pullback) and actually resolves overlap
    const optX = {
      x: Math.min(anchorX, clampedTx),
      y: Math.min(anchorY, ty),
      width: Math.abs(clampedTx - anchorX),
      depth: Math.abs(ty - anchorY),
    };
    const optY = {
      x: Math.min(anchorX, tx),
      y: Math.min(anchorY, clampedTy),
      width: Math.abs(tx - anchorX),
      depth: Math.abs(clampedTy - anchorY),
    };

    const xClear = !rectsOverlap(optX, blocker);
    const yClear = !rectsOverlap(optY, blocker);

    if (xClear && yClear) {
      if (dxCost <= dyCost) tx = clampedTx;
      else ty = clampedTy;
    } else if (xClear) {
      tx = clampedTx;
    } else if (yClear) {
      ty = clampedTy;
    } else {
      tx = clampedTx;
      ty = clampedTy;
    }
  }

  const finalRect = {
    x: Math.min(anchorX, tx),
    y: Math.min(anchorY, ty),
    width: Math.abs(tx - anchorX),
    depth: Math.abs(ty - anchorY),
  };

  if (overlapsAny(finalRect, rooms)) {
    return { x: anchorX, y: anchorY, width: 0, depth: 0, blocked: true };
  }
  return { ...finalRect, blocked: tx !== targetX || ty !== targetY };
}

/**
 * Resolve a dragged move from lastValid -> desired so the moving room never overlaps another room.
 * Allows jumping across obstacles to empty space, or sliding flush along neighboring walls.
 */
export function resolveMovePosition(lastValid, desired, rooms, excludeId) {
  if (!overlapsAny(desired, rooms, excludeId)) {
    return { x: desired.x, y: desired.y, blocked: false };
  }

  const candidates = [];

  // 1. Axis-aligned slides from lastValid
  const slideX = { ...desired, y: lastValid.y };
  if (!overlapsAny(slideX, rooms, excludeId)) candidates.push(slideX);

  const slideY = { ...desired, x: lastValid.x };
  if (!overlapsAny(slideY, rooms, excludeId)) candidates.push(slideY);

  // 2. Push flush to each of the 4 exterior faces of the blocking room
  const blocker = overlapsAny(desired, rooms, excludeId);
  if (blocker) {
    const faceOpts = [
      { ...desired, x: blocker.x - desired.width },             // flush left of blocker
      { ...desired, x: blocker.x + blocker.width },             // flush right of blocker
      { ...desired, y: blocker.y - desired.depth },             // flush above blocker
      { ...desired, y: blocker.y + blocker.depth },             // flush below blocker
    ];
    for (const opt of faceOpts) {
      if (!overlapsAny(opt, rooms, excludeId)) {
        candidates.push(opt);
      }
    }
  }

  if (candidates.length > 0) {
    // Pick candidate closest to desired cursor position
    let best = candidates[0];
    let bestDist = Infinity;
    for (const c of candidates) {
      const d = Math.hypot(c.x - desired.x, c.y - desired.y);
      if (d < bestDist) {
        bestDist = d;
        best = c;
      }
    }
    return { x: best.x, y: best.y, blocked: true };
  }

  return { x: lastValid.x, y: lastValid.y, blocked: true };
}

/**
 * 1D move resolution along a single axis ('x' or 'y') for Front/Side elevation dragging.
 * Allows jumping past an obstacle to open space, or clamps dead-flush against the blocking face.
 */
export function resolveAxisMove(room, axis, desiredPos, rooms) {
  const candidate = axis === 'x' ? { ...room, x: desiredPos } : { ...room, y: desiredPos };
  const blocker = overlapsAny(candidate, rooms, room.id);
  if (!blocker) return desiredPos;

  const currentPos = axis === 'x' ? room.x : room.y;
  const size = axis === 'x' ? room.width : room.depth;
  const bStart = axis === 'x' ? blocker.x : blocker.y;
  const bEnd = axis === 'x' ? blocker.x + blocker.width : blocker.y + blocker.depth;

  const opts = [bStart - size, bEnd];
  const valid = opts.filter((pos) => {
    const test = axis === 'x' ? { ...room, x: pos } : { ...room, y: pos };
    return !overlapsAny(test, rooms, room.id);
  });

  if (valid.length === 0) return currentPos;
  valid.sort((a, b) => Math.abs(a - desiredPos) - Math.abs(b - desiredPos));
  return valid[0];
}

/**
 * Clamp a resized room so dragged edges stop flush against neighboring walls without overlapping.
 */
export function clampResizeRect(lastValid, desired, handle, rooms, excludeId, minMm) {
  if (!overlapsAny(desired, rooms, excludeId)) {
    return { ...desired, blocked: false };
  }

  let left = desired.x;
  let right = desired.x + desired.width;
  let top = desired.y;
  let bottom = desired.y + desired.depth;

  for (let pass = 0; pass < 6; pass++) {
    const cur = { x: left, y: top, width: right - left, depth: bottom - top };
    const blocker = overlapsAny(cur, rooms, excludeId);
    if (!blocker) break;

    const options = [];
    if (handle.includes('e')) {
      const r = Math.max(left + minMm, blocker.x);
      if (r < right) options.push({ left, right: r, top, bottom, dist: right - r });
    }
    if (handle.includes('w')) {
      const l = Math.min(right - minMm, blocker.x + blocker.width);
      if (l > left) options.push({ left: l, right, top, bottom, dist: l - left });
    }
    if (handle.includes('s')) {
      const b = Math.max(top + minMm, blocker.y);
      if (b < bottom) options.push({ left, right, top, bottom: b, dist: bottom - b });
    }
    if (handle.includes('n')) {
      const t = Math.min(bottom - minMm, blocker.y + blocker.depth);
      if (t > top) options.push({ left, right, top: t, bottom, dist: t - top });
    }

    const validOpts = options.filter(
      (o) =>
        o.right - o.left >= minMm - 0.1 &&
        o.bottom - o.top >= minMm - 0.1 &&
        !rectsOverlap({ x: o.left, y: o.top, width: o.right - o.left, depth: o.bottom - o.top }, blocker)
    );

    if (validOpts.length === 0) {
      return { ...lastValid, blocked: true };
    }

    validOpts.sort((a, b) => a.dist - b.dist);
    ({ left, right, top, bottom } = validOpts[0]);
  }

  const finalRect = { x: left, y: top, width: right - left, depth: bottom - top };
  if (
    finalRect.width < minMm - 0.1 ||
    finalRect.depth < minMm - 0.1 ||
    overlapsAny(finalRect, rooms, excludeId)
  ) {
    return { ...lastValid, blocked: true };
  }
  return { ...finalRect, blocked: true };
}

/**
 * Find the nearest non-overlapping adjacent position for duplicating a room.
 */
export function findNonOverlappingDuplicatePos(room, rooms) {
  const attempts = [
    { x: room.x + room.width, y: room.y },
    { x: room.x, y: room.y + room.depth },
    { x: room.x - room.width, y: room.y },
    { x: room.x, y: room.y - room.depth },
  ];
  for (const pos of attempts) {
    if (!overlapsAny({ ...room, x: pos.x, y: pos.y }, rooms)) {
      return pos;
    }
  }
  // Fallback: place to the right of entire bounding box
  let maxX = room.x + room.width;
  for (const r of rooms) {
    maxX = Math.max(maxX, r.x + r.width);
  }
  return { x: maxX, y: room.y };
}

/**
 * Returns true if any room in groupRooms shifted by (dx, dy) overlaps any room in existingRooms.
 */
export function groupOverlapsAny(groupRooms, dx, dy, existingRooms, excludeIds = null) {
  for (const g of groupRooms) {
    const shifted = { x: g.x + dx, y: g.y + dy, width: g.width, depth: g.depth };
    for (const r of existingRooms) {
      if (excludeIds && excludeIds.has(r.id)) continue;
      if (rectsOverlap(shifted, r)) return r;
    }
  }
  return null;
}

/**
 * Find a non-overlapping (dx, dy) translation for pasting or duplicating 1+ rooms
 * while preserving their exact relative geometry.
 */
export function findNonOverlappingGroupOffset(groupRooms, existingRooms, { allowExact = true } = {}) {
  if (!groupRooms || groupRooms.length === 0) return { dx: 0, dy: 0 };

  if (allowExact && !groupOverlapsAny(groupRooms, 0, 0, existingRooms)) {
    return { dx: 0, dy: 0 };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of groupRooms) {
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.width);
    maxY = Math.max(maxY, r.y + r.depth);
  }
  const groupW = maxX - minX;
  const groupD = maxY - minY;

  const attempts = [];
  for (let k = 1; k <= 6; k++) {
    attempts.push(
      { dx: k * groupW, dy: 0 },
      { dx: 0, dy: k * groupD },
      { dx: -k * groupW, dy: 0 },
      { dx: 0, dy: -k * groupD }
    );
  }

  for (const offset of attempts) {
    if (!groupOverlapsAny(groupRooms, offset.dx, offset.dy, existingRooms)) {
      return offset;
    }
  }

  // Guaranteed fallback: place flush to the right of all existing rooms on this story
  let sheetMaxX = maxX;
  for (const r of existingRooms) {
    sheetMaxX = Math.max(sheetMaxX, r.x + r.width);
  }
  return { dx: sheetMaxX - minX, dy: 0 };
}

/**
 * Resolve a dragged multi-room group move from lastValidOffset -> desiredOffset
 * so no moved room overlaps any unselected room on the same story.
 */
export function resolveGroupMoveOffset(origRooms, lastValidOffset, desiredOffset, existingRooms, excludeIds) {
  if (!groupOverlapsAny(origRooms, desiredOffset.dx, desiredOffset.dy, existingRooms, excludeIds)) {
    return { dx: desiredOffset.dx, dy: desiredOffset.dy, blocked: false };
  }

  const candidates = [];
  // 1. Axis-aligned slides from lastValidOffset
  if (!groupOverlapsAny(origRooms, desiredOffset.dx, lastValidOffset.dy, existingRooms, excludeIds)) {
    candidates.push({ dx: desiredOffset.dx, dy: lastValidOffset.dy });
  }
  if (!groupOverlapsAny(origRooms, lastValidOffset.dx, desiredOffset.dy, existingRooms, excludeIds)) {
    candidates.push({ dx: lastValidOffset.dx, dy: desiredOffset.dy });
  }

  // 2. Push flush against any blocking room's 4 faces
  for (const g of origRooms) {
    const shifted = { x: g.x + desiredOffset.dx, y: g.y + desiredOffset.dy, width: g.width, depth: g.depth };
    for (const r of existingRooms) {
      if (excludeIds && excludeIds.has(r.id)) continue;
      if (!rectsOverlap(shifted, r)) continue;
      const faceOffsets = [
        { dx: r.x - g.width - g.x, dy: desiredOffset.dy },
        { dx: r.x + r.width - g.x, dy: desiredOffset.dy },
        { dx: desiredOffset.dx, dy: r.y - g.depth - g.y },
        { dx: desiredOffset.dx, dy: r.y + r.depth - g.y },
      ];
      for (const opt of faceOffsets) {
        if (!groupOverlapsAny(origRooms, opt.dx, opt.dy, existingRooms, excludeIds)) {
          candidates.push(opt);
        }
      }
    }
  }

  if (candidates.length > 0) {
    let best = candidates[0];
    let bestDist = Infinity;
    for (const c of candidates) {
      const d = Math.hypot(c.dx - desiredOffset.dx, c.dy - desiredOffset.dy);
      if (d < bestDist) {
        bestDist = d;
        best = c;
      }
    }
    return { dx: best.dx, dy: best.dy, blocked: true };
  }

  return { dx: lastValidOffset.dx, dy: lastValidOffset.dy, blocked: true };
}
