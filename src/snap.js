// Magnetic snapping engine for Plan (X/Y) and Elevations (Z).
// Snaps both to active grid increment and to neighboring room edges & centers.

export function snapToGrid(valueMm, gridStepMm) {
  if (!gridStepMm || gridStepMm <= 0) return valueMm;
  return Math.round(valueMm / gridStepMm) * gridStepMm;
}

/**
 * Snap a single coordinate along an axis (X, Y, or Z) against candidate reference lines.
 * Returns { value, guide } where guide is null or { pos, refStart, refEnd, kind }.
 */
export function snapAxisPoint(rawMm, candidates, { thresholdMm, gridStepMm, gridEnabled, bypass }) {
  if (bypass) {
    return { value: rawMm, guide: null };
  }

  let bestDist = thresholdMm;
  let bestCandidate = null;

  for (const c of candidates) {
    const dist = Math.abs(rawMm - c.pos);
    if (dist <= bestDist) {
      bestDist = dist;
      bestCandidate = c;
    }
  }

  if (bestCandidate) {
    return { value: bestCandidate.pos, guide: bestCandidate };
  }

  if (gridEnabled && gridStepMm > 0) {
    return { value: snapToGrid(rawMm, gridStepMm), guide: null };
  }

  return { value: rawMm, guide: null };
}

/**
 * Collect X/Y alignment candidates from all other rooms.
 */
export function getPlanCandidates(rooms, excludeId = null) {
  const xCandidates = [];
  const yCandidates = [];

  for (const r of rooms) {
    if (r.id === excludeId) continue;
    const x1 = r.x;
    const x2 = r.x + r.width;
    const xc = r.x + r.width / 2;
    const y1 = r.y;
    const y2 = r.y + r.depth;
    const yc = r.y + r.depth / 2;

    xCandidates.push(
      { pos: x1, refStart: y1, refEnd: y2, kind: 'edge', roomId: r.id },
      { pos: x2, refStart: y1, refEnd: y2, kind: 'edge', roomId: r.id },
      { pos: xc, refStart: y1, refEnd: y2, kind: 'center', roomId: r.id }
    );
    yCandidates.push(
      { pos: y1, refStart: x1, refEnd: x2, kind: 'edge', roomId: r.id },
      { pos: y2, refStart: x1, refEnd: x2, kind: 'edge', roomId: r.id },
      { pos: yc, refStart: x1, refEnd: x2, kind: 'center', roomId: r.id }
    );
  }

  return { xCandidates, yCandidates };
}

/**
 * Collect Z (vertical height/base) alignment candidates from all other rooms + ground plane.
 */
export function getElevationZCandidates(rooms, excludeId = null) {
  const zCandidates = [{ pos: 0, kind: 'ground', roomId: null }];
  for (const r of rooms) {
    if (r.id === excludeId) continue;
    const b = r.baseZ || 0;
    const t = b + r.height;
    zCandidates.push(
      { pos: b, kind: 'edge', roomId: r.id },
      { pos: t, kind: 'edge', roomId: r.id }
    );
  }
  return zCandidates;
}

/**
 * Snap a moving rectangle (x, y, width, depth) in Plan view.
 * Checks left edge, right edge, and center against xCandidates;
 * checks top edge, bottom edge, and center against yCandidates.
 * Returns { x, y, guides: { x: [], y: [] } }.
 */
export function snapMovedRoom(rawX, rawY, width, depth, rooms, excludeId, opts) {
  const { thresholdMm, gridStepMm, gridEnabled, bypass } = opts;
  if (bypass) {
    return { x: rawX, y: rawY, guides: { x: [], y: [] } };
  }

  const { xCandidates, yCandidates } = getPlanCandidates(rooms, excludeId);

  // Best X snap across left edge, right edge, center
  const xTests = [
    { offset: 0, label: 'edge' },
    { offset: width, label: 'edge' },
    { offset: width / 2, label: 'center' },
  ];

  let bestXDist = thresholdMm;
  let snappedX = null;
  let xMatchPos = null;

  for (const test of xTests) {
    const val = rawX + test.offset;
    for (const c of xCandidates) {
      // Only snap center to center, or edge to edge
      if (test.label === 'center' && c.kind !== 'center') continue;
      if (test.label === 'edge' && c.kind === 'center') continue;
      const dist = Math.abs(val - c.pos);
      if (dist < bestXDist) {
        bestXDist = dist;
        snappedX = c.pos - test.offset;
        xMatchPos = c.pos;
      }
    }
  }

  const finalX =
    snappedX !== null ? snappedX : gridEnabled ? snapToGrid(rawX, gridStepMm) : rawX;

  // Best Y snap across top edge, bottom edge, center
  const yTests = [
    { offset: 0, label: 'edge' },
    { offset: depth, label: 'edge' },
    { offset: depth / 2, label: 'center' },
  ];

  let bestYDist = thresholdMm;
  let snappedY = null;
  let yMatchPos = null;

  for (const test of yTests) {
    const val = rawY + test.offset;
    for (const c of yCandidates) {
      if (test.label === 'center' && c.kind !== 'center') continue;
      if (test.label === 'edge' && c.kind === 'center') continue;
      const dist = Math.abs(val - c.pos);
      if (dist < bestYDist) {
        bestYDist = dist;
        snappedY = c.pos - test.offset;
        yMatchPos = c.pos;
      }
    }
  }

  const finalY =
    snappedY !== null ? snappedY : gridEnabled ? snapToGrid(rawY, gridStepMm) : rawY;

  // Gather all guides that actually align at finalX / finalY (e.g. both flush wall + aligned top)
  const xGuides = [];
  const yGuides = [];
  const eps = 0.5; // 0.5 mm tolerance

  if (xMatchPos !== null) {
    xGuides.push({
      axis: 'x',
      pos: xMatchPos,
      from: Math.min(finalY, ...xCandidates.filter((c) => Math.abs(c.pos - xMatchPos) < eps).map((c) => c.refStart)),
      to: Math.max(finalY + depth, ...xCandidates.filter((c) => Math.abs(c.pos - xMatchPos) < eps).map((c) => c.refEnd)),
    });
  }
  if (yMatchPos !== null) {
    yGuides.push({
      axis: 'y',
      pos: yMatchPos,
      from: Math.min(finalX, ...yCandidates.filter((c) => Math.abs(c.pos - yMatchPos) < eps).map((c) => c.refStart)),
      to: Math.max(finalX + width, ...yCandidates.filter((c) => Math.abs(c.pos - yMatchPos) < eps).map((c) => c.refEnd)),
    });
  }

  return {
    x: finalX,
    y: finalY,
    guides: { x: xGuides, y: yGuides },
  };
}
