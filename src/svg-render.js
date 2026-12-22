import {
  formatLength,
  formatArea,
  getGridSpacing,
  MM_PER_FOOT,
  MM_PER_METER,
} from './units.js';
import { getTint, computeBounds, getStoryRooms, roomStory } from './state.js';
import { computePlanMetrics } from './geometry.js';

export function escapeXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtAreaFromMm2(areaMm2, unitSystem) {
  if (unitSystem === 'metric') {
    const sqm = areaMm2 / (MM_PER_METER * MM_PER_METER);
    return `${sqm.toFixed(1)} m²`;
  }
  const sqft = areaMm2 / (MM_PER_FOOT * MM_PER_FOOT);
  const rounded = sqft >= 100 ? Math.round(sqft) : Number(sqft.toFixed(1));
  return `${rounded} sq ft`;
}

/**
 * Architectural dimension line with 45° tick marks and extension lines.
 * Coordinates are in screen pixels.
 */
function renderArchDimension({
  x1,
  y1,
  x2,
  y2,
  offset,
  side, // 'top' | 'bottom' | 'left' | 'right'
  label,
  color = '#132233',
  extColor = '#7C8FA3',
  fontSize = 11,
  fontWeight = 500,
  showExtensions = true,
  tickSize = 4,
}) {
  const horizontal = side === 'top' || side === 'bottom';
  let dx1, dy1, dx2, dy2, tx, ty, rotate = 0;

  if (horizontal) {
    const dir = side === 'top' ? -1 : 1;
    dx1 = x1;
    dx2 = x2;
    dy1 = y1 + dir * offset;
    dy2 = y2 + dir * offset;
    tx = (dx1 + dx2) / 2;
    ty = dy1 + (side === 'top' ? -5 : 13);
  } else {
    const dir = side === 'left' ? -1 : 1;
    dx1 = x1 + dir * offset;
    dx2 = x2 + dir * offset;
    dy1 = y1;
    dy2 = y2;
    tx = dx1 + (side === 'left' ? -6 : 6);
    ty = (dy1 + dy2) / 2;
    rotate = side === 'left' ? -90 : 90;
  }

  const lenPx = Math.hypot(dx2 - dx1, dy2 - dy1);
  if (lenPx < 14) return '';

  const extGap = 4;
  const extOver = 5;
  let extSvg = '';
  if (showExtensions) {
    if (horizontal) {
      const dir = side === 'top' ? -1 : 1;
      extSvg = `
        <line x1="${x1.toFixed(1)}" y1="${(y1 + dir * extGap).toFixed(1)}" x2="${dx1.toFixed(1)}" y2="${(dy1 + dir * extOver).toFixed(1)}" stroke="${extColor}" stroke-width="0.9"/>
        <line x1="${x2.toFixed(1)}" y1="${(y2 + dir * extGap).toFixed(1)}" x2="${dx2.toFixed(1)}" y2="${(dy2 + dir * extOver).toFixed(1)}" stroke="${extColor}" stroke-width="0.9"/>`;
    } else {
      const dir = side === 'left' ? -1 : 1;
      extSvg = `
        <line x1="${(x1 + dir * extGap).toFixed(1)}" y1="${y1.toFixed(1)}" x2="${(dx1 + dir * extOver).toFixed(1)}" y2="${dy1.toFixed(1)}" stroke="${extColor}" stroke-width="0.9"/>
        <line x1="${(x2 + dir * extGap).toFixed(1)}" y1="${y2.toFixed(1)}" x2="${(dx2 + dir * extOver).toFixed(1)}" y2="${dy2.toFixed(1)}" stroke="${extColor}" stroke-width="0.9"/>`;
    }
  }

  const t = tickSize;
  const ticks = `
    <line x1="${(dx1 - t).toFixed(1)}" y1="${(dy1 + t).toFixed(1)}" x2="${(dx1 + t).toFixed(1)}" y2="${(dy1 - t).toFixed(1)}" stroke="${color}" stroke-width="1.35"/>
    <line x1="${(dx2 - t).toFixed(1)}" y1="${(dy2 + t).toFixed(1)}" x2="${(dx2 + t).toFixed(1)}" y2="${(dy2 - t).toFixed(1)}" stroke="${color}" stroke-width="1.35"/>`;

  const textTransform = rotate ? ` transform="rotate(${rotate} ${tx.toFixed(1)} ${ty.toFixed(1)})"` : '';
  const textBaseline = rotate ? 'central' : 'auto';
  const labelWidth = label.length * fontSize * 0.62 + 8;

  const halo = rotate
    ? `<rect x="${(tx - labelWidth / 2).toFixed(1)}" y="${(ty - fontSize * 0.65).toFixed(1)}" width="${labelWidth.toFixed(1)}" height="${(fontSize * 1.3).toFixed(1)}" rx="2" fill="#F7F9FB" fill-opacity="0.92" transform="rotate(${rotate} ${tx.toFixed(1)} ${ty.toFixed(1)})"/>`
    : `<rect x="${(tx - labelWidth / 2).toFixed(1)}" y="${(ty - fontSize + 1).toFixed(1)}" width="${labelWidth.toFixed(1)}" height="${(fontSize * 1.25).toFixed(1)}" rx="2" fill="#F7F9FB" fill-opacity="0.92"/>`;

  return `<g class="arch-dim" pointer-events="none">
    ${extSvg}
    <line x1="${dx1.toFixed(1)}" y1="${dy1.toFixed(1)}" x2="${dx2.toFixed(1)}" y2="${dy2.toFixed(1)}" stroke="${color}" stroke-width="1"/>
    ${ticks}
    ${halo}
    <text x="${tx.toFixed(1)}" y="${ty.toFixed(1)}" text-anchor="middle" dominant-baseline="${textBaseline}"${textTransform}
      fill="${color}" font-family="'IBM Plex Mono', ui-monospace, monospace" font-size="${fontSize}" font-weight="${fontWeight}">${escapeXml(label)}</text>
  </g>`;
}

// =========================================================================
// PLAN VIEW — SEPARATE GRID, ROOMS, AND OVERLAY LAYERS
// =========================================================================

export function renderPlanGridLayer({ unitSystem, view }) {
  const { panX, panY, pxPerMm, width, height } = view;
  const toX = (mm) => mm * pxPerMm + panX;
  const toY = (mm) => mm * pxPerMm + panY;

  const { minor, major } = getGridSpacing(unitSystem, pxPerMm);
  const startX = Math.floor(-panX / pxPerMm / minor) * minor;
  const endX = Math.ceil((width - panX) / pxPerMm / minor) * minor;
  const startY = Math.floor(-panY / pxPerMm / minor) * minor;
  const endY = Math.ceil((height - panY) / pxPerMm / minor) * minor;

  const minorPaths = [];
  const majorPaths = [];

  for (let x = startX; x <= endX + 0.1; x += minor) {
    const sx = toX(x);
    if (sx < -1 || sx > width + 1) continue;
    const isMajor = Math.abs(Math.round(x / major) * major - x) < 1;
    const line = `M${sx.toFixed(1)} 0V${height}`;
    if (isMajor) majorPaths.push(line);
    else minorPaths.push(line);
  }
  for (let y = startY; y <= endY + 0.1; y += minor) {
    const sy = toY(y);
    if (sy < -1 || sy > height + 1) continue;
    const isMajor = Math.abs(Math.round(y / major) * major - y) < 1;
    const line = `M0 ${sy.toFixed(1)}H${width}`;
    if (isMajor) majorPaths.push(line);
    else minorPaths.push(line);
  }

  const parts = [];
  if (minorPaths.length) {
    parts.push(`<path d="${minorPaths.join('')}" stroke="#E3EAF1" stroke-width="0.75" fill="none"/>`);
  }
  if (majorPaths.length) {
    parts.push(`<path d="${majorPaths.join('')}" stroke="#CFD9E3" stroke-width="1" fill="none"/>`);
  }
  const ox = toX(0);
  const oy = toY(0);
  if (ox >= -20 && ox <= width + 20 && oy >= -20 && oy <= height + 20) {
    parts.push(
      `<line x1="${(ox - 7).toFixed(1)}" y1="${oy.toFixed(1)}" x2="${(ox + 7).toFixed(1)}" y2="${oy.toFixed(1)}" stroke="#9CB0C4" stroke-width="1"/>` +
        `<line x1="${ox.toFixed(1)}" y1="${(oy - 7).toFixed(1)}" x2="${ox.toFixed(1)}" y2="${(oy + 7).toFixed(1)}" stroke="#9CB0C4" stroke-width="1"/>`
    );
  }
  return parts.join('\n');
}

export function renderPlanRoomsLayer({
  rooms,
  underlayRooms = [],
  unitSystem,
  view,
  selectedId,
  hideLabelRoomId = null,
  showPerimeterDims = true,
  interactive = true,
}) {
  const { panX, panY, pxPerMm } = view;
  const toX = (mm) => mm * pxPerMm + panX;
  const toY = (mm) => mm * pxPerMm + panY;

  const parts = [];

  // 1. Optional 1st-floor ghost underlay when editing 2nd story
  if (underlayRooms.length > 0) {
    parts.push(`<g class="underlay-layer" data-testid="story-underlay" pointer-events="none">`);
    for (const r of underlayRooms) {
      const rx = toX(r.x);
      const ry = toY(r.y);
      const rw = r.width * pxPerMm;
      const rh = r.depth * pxPerMm;
      parts.push(
        `<rect x="${rx.toFixed(1)}" y="${ry.toFixed(1)}" width="${rw.toFixed(1)}" height="${rh.toFixed(1)}" ` +
          `fill="#CBD7E3" fill-opacity="0.22" stroke="#7E93A8" stroke-width="1.2" stroke-dasharray="5 3"/>`
      );
      if (rw >= 60 && rh >= 26) {
        parts.push(
          `<text x="${(rx + rw / 2).toFixed(1)}" y="${(ry + rh / 2 + 3).toFixed(1)}" text-anchor="middle" fill="#8296AA" ` +
            `font-family="'IBM Plex Sans', sans-serif" font-size="10.5" font-weight="500">${escapeXml(r.name)} (1F)</text>`
        );
      }
    }
    parts.push(`</g>`);
  }

  // 2. Active-story rooms
  parts.push(`<g class="rooms-layer">`);
  for (const r of rooms) {
    const tint = getTint(r.tint);
    const rx = toX(r.x);
    const ry = toY(r.y);
    const rw = r.width * pxPerMm;
    const rh = r.depth * pxPerMm;
    const isSel = r.id === selectedId;

    const stroke = isSel ? '#1B5E9E' : '#132233';
    const strokeW = isSel ? 2.4 : 1.75;
    const wallInset = Math.min(3.5, rw / 8, rh / 8);

    const wLabel = formatLength(r.width, unitSystem, { compact: true });
    const dLabel = formatLength(r.depth, unitSystem, { compact: true });
    const areaLabel = formatArea(r.width, r.depth, unitSystem);

    const showFullText = rw >= 66 && rh >= 46;
    const showCompactText = !showFullText && rw >= 36 && rh >= 24;

    parts.push(`<g class="room-node${isSel ? ' is-selected' : ''}" data-room-id="${escapeXml(r.id)}" data-story="${roomStory(r)}" data-view="plan">`);
    parts.push(
      `<rect x="${rx.toFixed(1)}" y="${ry.toFixed(1)}" width="${rw.toFixed(1)}" height="${rh.toFixed(1)}" ` +
        `fill="${tint.fill}" fill-opacity="${isSel ? '0.92' : '0.84'}" stroke="${stroke}" stroke-width="${strokeW}" ` +
        `class="room-body cursor-grab active:cursor-grabbing" data-action="move" data-room-id="${escapeXml(r.id)}"/>`
    );
    if (rw > 14 && rh > 14) {
      parts.push(
        `<rect x="${(rx + wallInset).toFixed(1)}" y="${(ry + wallInset).toFixed(1)}" ` +
          `width="${(rw - wallInset * 2).toFixed(1)}" height="${(rh - wallInset * 2).toFixed(1)}" ` +
          `fill="none" stroke="${stroke}" stroke-opacity="0.2" stroke-width="0.75" pointer-events="none"/>`
      );
    }

    const cx = rx + rw / 2;
    const cy = ry + rh / 2;
    const hideName = r.id === hideLabelRoomId;

    if (showFullText) {
      parts.push(
        (hideName
          ? ''
          : `<text x="${cx.toFixed(1)}" y="${(cy - 10).toFixed(1)}" text-anchor="middle" fill="#132233" ` +
            `font-family="'IBM Plex Sans', system-ui, sans-serif" font-size="12.5" font-weight="600" pointer-events="none">${escapeXml(r.name)}</text>`) +
          `<text x="${cx.toFixed(1)}" y="${(cy + 5).toFixed(1)}" text-anchor="middle" fill="#3B4E63" ` +
          `font-family="'IBM Plex Mono', ui-monospace, monospace" font-size="10.5" pointer-events="none">${escapeXml(wLabel)} × ${escapeXml(dLabel)}</text>` +
          `<text x="${cx.toFixed(1)}" y="${(cy + 19).toFixed(1)}" text-anchor="middle" fill="#1B5E9E" ` +
          `font-family="'IBM Plex Mono', ui-monospace, monospace" font-size="10" font-weight="500" pointer-events="none">${escapeXml(areaLabel)}</text>`
      );
    } else if (showCompactText) {
      parts.push(
        (hideName
          ? ''
          : `<text x="${cx.toFixed(1)}" y="${(cy - 2).toFixed(1)}" text-anchor="middle" fill="#132233" ` +
            `font-family="'IBM Plex Sans', system-ui, sans-serif" font-size="10.5" font-weight="600" pointer-events="none">${escapeXml(r.name)}</text>`) +
          `<text x="${cx.toFixed(1)}" y="${(cy + 10).toFixed(1)}" text-anchor="middle" fill="#1B5E9E" ` +
          `font-family="'IBM Plex Mono', ui-monospace, monospace" font-size="9" pointer-events="none">${escapeXml(areaLabel)}</text>`
      );
    }

    if (isSel && interactive) {
      const hs = 7;
      const handles = [
        { k: 'nw', x: rx, y: ry, cur: 'nwse-resize' },
        { k: 'n', x: rx + rw / 2, y: ry, cur: 'ns-resize' },
        { k: 'ne', x: rx + rw, y: ry, cur: 'nesw-resize' },
        { k: 'e', x: rx + rw, y: ry + rh / 2, cur: 'ew-resize' },
        { k: 'se', x: rx + rw, y: ry + rh, cur: 'nwse-resize' },
        { k: 's', x: rx + rw / 2, y: ry + rh, cur: 'ns-resize' },
        { k: 'sw', x: rx, y: ry + rh, cur: 'nesw-resize' },
        { k: 'w', x: rx, y: ry + rh / 2, cur: 'ew-resize' },
      ];
      for (const h of handles) {
        parts.push(
          `<rect x="${(h.x - hs / 2).toFixed(1)}" y="${(h.y - hs / 2).toFixed(1)}" width="${hs}" height="${hs}" ` +
            `fill="#FFFFFF" stroke="#1B5E9E" stroke-width="1.6" style="cursor:${h.cur}" ` +
            `data-action="resize" data-handle="${h.k}" data-room-id="${escapeXml(r.id)}"/>`
        );
      }
    }

    parts.push(`</g>`);
  }
  parts.push(`</g>`);

  // 3. Exterior Perimeter Dimension Chains for active story
  if (showPerimeterDims && rooms.length > 0) {
    const metrics = computePlanMetrics(rooms);
    parts.push(`<g class="perimeter-dims-layer" pointer-events="none">`);

    const segOffset = 20;
    const minSegPx = 22;

    const northSegs = metrics.segments.filter((s) => s.side === 'N');
    const southSegs = metrics.segments.filter((s) => s.side === 'S');
    const westSegs = metrics.segments.filter((s) => s.side === 'W');
    const eastSegs = metrics.segments.filter((s) => s.side === 'E');

    for (const seg of metrics.segments) {
      const sx1 = toX(seg.x1);
      const sy1 = toY(seg.y1);
      const sx2 = toX(seg.x2);
      const sy2 = toY(seg.y2);
      if (Math.hypot(sx2 - sx1, sy2 - sy1) < minSegPx) continue;

      const isOuterEnvelope =
        (seg.side === 'N' && Math.abs(seg.y1 - metrics.minY) < 1) ||
        (seg.side === 'S' && Math.abs(seg.y1 - metrics.maxY) < 1) ||
        (seg.side === 'W' && Math.abs(seg.x1 - metrics.minX) < 1) ||
        (seg.side === 'E' && Math.abs(seg.x1 - metrics.maxX) < 1);

      const sideMap = { N: 'top', S: 'bottom', W: 'left', E: 'right' };
      parts.push(
        renderArchDimension({
          x1: sx1,
          y1: sy1,
          x2: sx2,
          y2: sy2,
          offset: isOuterEnvelope ? segOffset : 12,
          side: sideMap[seg.side],
          label: formatLength(seg.length, unitSystem, { compact: !isOuterEnvelope }),
          color: isOuterEnvelope ? '#2B3E52' : '#4E6378',
          extColor: '#90A4B8',
          fontSize: isOuterEnvelope ? 10.5 : 9.5,
          fontWeight: 500,
          tickSize: isOuterEnvelope ? 3.5 : 2.5,
        })
      );
    }

    const hasFullNorth = northSegs.some(
      (s) => Math.abs(s.y1 - metrics.minY) < 1 && Math.abs(s.length - metrics.boundingWidthMm) < 1
    );
    const hasFullSouth = southSegs.some(
      (s) => Math.abs(s.y1 - metrics.maxY) < 1 && Math.abs(s.length - metrics.boundingWidthMm) < 1
    );
    const hasFullWest = westSegs.some(
      (s) => Math.abs(s.x1 - metrics.minX) < 1 && Math.abs(s.length - metrics.boundingDepthMm) < 1
    );
    const hasFullEast = eastSegs.some(
      (s) => Math.abs(s.x1 - metrics.maxX) < 1 && Math.abs(s.length - metrics.boundingDepthMm) < 1
    );

    if (!hasFullNorth && metrics.boundingWidthMm > 1) {
      parts.push(
        renderArchDimension({
          x1: toX(metrics.minX),
          y1: toY(metrics.minY),
          x2: toX(metrics.maxX),
          y2: toY(metrics.minY),
          offset: 44,
          side: 'top',
          label: formatLength(metrics.boundingWidthMm, unitSystem),
          color: '#132233',
          extColor: '#6D8196',
          fontSize: 11,
          fontWeight: 600,
          tickSize: 4,
        })
      );
    }

    if (!hasFullWest && metrics.boundingDepthMm > 1) {
      parts.push(
        renderArchDimension({
          x1: toX(metrics.minX),
          y1: toY(metrics.minY),
          x2: toX(metrics.minX),
          y2: toY(metrics.maxY),
          offset: 44,
          side: 'left',
          label: formatLength(metrics.boundingDepthMm, unitSystem),
          color: '#132233',
          extColor: '#6D8196',
          fontSize: 11,
          fontWeight: 600,
          tickSize: 4,
        })
      );
    }

    if (hasFullNorth && !hasFullSouth && southSegs.length > 1 && metrics.boundingWidthMm > 1) {
      parts.push(
        renderArchDimension({
          x1: toX(metrics.minX),
          y1: toY(metrics.maxY),
          x2: toX(metrics.maxX),
          y2: toY(metrics.maxY),
          offset: 44,
          side: 'bottom',
          label: formatLength(metrics.boundingWidthMm, unitSystem),
          color: '#132233',
          extColor: '#6D8196',
          fontSize: 11,
          fontWeight: 600,
          tickSize: 4,
        })
      );
    }

    if (hasFullWest && !hasFullEast && eastSegs.length > 1 && metrics.boundingDepthMm > 1) {
      parts.push(
        renderArchDimension({
          x1: toX(metrics.maxX),
          y1: toY(metrics.minY),
          x2: toX(metrics.maxX),
          y2: toY(metrics.maxY),
          offset: 44,
          side: 'right',
          label: formatLength(metrics.boundingDepthMm, unitSystem),
          color: '#132233',
          extColor: '#6D8196',
          fontSize: 11,
          fontWeight: 600,
          tickSize: 4,
        })
      );
    }

    parts.push(`</g>`);
  }

  return parts.join('\n');
}

export function renderPlanOverlayLayer({
  rooms,
  unitSystem,
  view,
  selectedId,
  hoveredId,
  draftRect,
  snapGuides,
}) {
  const { panX, panY, pxPerMm, width, height } = view;
  const toX = (mm) => mm * pxPerMm + panX;
  const toY = (mm) => mm * pxPerMm + panY;

  const parts = [];

  // Hover highlight outline (drawn in overlay so hovering never touches room DOM!)
  if (hoveredId && hoveredId !== selectedId) {
    const hRoom = rooms.find((r) => r.id === hoveredId);
    if (hRoom) {
      const tint = getTint(hRoom.tint);
      parts.push(
        `<rect x="${toX(hRoom.x).toFixed(1)}" y="${toY(hRoom.y).toFixed(1)}" ` +
          `width="${(hRoom.width * pxPerMm).toFixed(1)}" height="${(hRoom.depth * pxPerMm).toFixed(1)}" ` +
          `fill="none" stroke="${tint.stroke}" stroke-width="2.2" pointer-events="none"/>`
      );
    }
  }

  // Projection lines from selected or hovered room to bottom & right sheet edges
  const focusId = selectedId || hoveredId;
  const focusRoom = rooms.find((r) => r.id === focusId);
  if (focusRoom) {
    const fx1 = toX(focusRoom.x);
    const fx2 = toX(focusRoom.x + focusRoom.width);
    const fy1 = toY(focusRoom.y);
    const fy2 = toY(focusRoom.y + focusRoom.depth);
    parts.push(`<g class="projection-lines" pointer-events="none" stroke="#1B5E9E" stroke-opacity="0.32" stroke-width="1" stroke-dasharray="4 4">
      <line x1="${fx1.toFixed(1)}" y1="${fy2.toFixed(1)}" x2="${fx1.toFixed(1)}" y2="${height}"/>
      <line x1="${fx2.toFixed(1)}" y1="${fy2.toFixed(1)}" x2="${fx2.toFixed(1)}" y2="${height}"/>
      <line x1="${fx2.toFixed(1)}" y1="${fy1.toFixed(1)}" x2="${width}" y2="${fy1.toFixed(1)}"/>
      <line x1="${fx2.toFixed(1)}" y1="${fy2.toFixed(1)}" x2="${width}" y2="${fy2.toFixed(1)}"/>
    </g>`);
  }

  // Draft rectangle while drawing (renders live dimensions, area & perimeter immediately)
  if (draftRect && (draftRect.width > 1 || draftRect.depth > 1)) {
    const dx = toX(draftRect.x);
    const dy = toY(draftRect.y);
    const dw = draftRect.width * pxPerMm;
    const dh = draftRect.depth * pxPerMm;
    const wTxt = formatLength(draftRect.width, unitSystem);
    const dTxt = formatLength(draftRect.depth, unitSystem);
    const aTxt = formatArea(draftRect.width, draftRect.depth, unitSystem);
    const pTxt = formatLength(2 * (draftRect.width + draftRect.depth), unitSystem, { compact: true });

    const topDim =
      dw >= 24
        ? renderArchDimension({
            x1: dx,
            y1: dy,
            x2: dx + dw,
            y2: dy,
            offset: 16,
            side: 'top',
            label: wTxt,
            color: '#1B5E9E',
            extColor: '#6999C6',
            fontSize: 10.5,
            fontWeight: 600,
            tickSize: 3,
          })
        : '';
    const leftDim =
      dh >= 24
        ? renderArchDimension({
            x1: dx,
            y1: dy,
            x2: dx,
            y2: dy + dh,
            offset: 16,
            side: 'left',
            label: dTxt,
            color: '#1B5E9E',
            extColor: '#6999C6',
            fontSize: 10.5,
            fontWeight: 600,
            tickSize: 3,
          })
        : '';

    parts.push(`<g class="draft-rect" data-testid="draft-rect" pointer-events="none">
      <rect x="${dx.toFixed(1)}" y="${dy.toFixed(1)}" width="${dw.toFixed(1)}" height="${dh.toFixed(1)}"
        fill="#1B5E9E" fill-opacity="0.14" stroke="#1B5E9E" stroke-width="2" stroke-dasharray="6 4"/>
      ${topDim}
      ${leftDim}
      <g transform="translate(${(dx + dw / 2).toFixed(1)}, ${(dy + dh / 2).toFixed(1)})">
        <rect x="-72" y="-22" width="144" height="42" rx="4" fill="#132233" fill-opacity="0.93"/>
        <text x="0" y="-5" text-anchor="middle" fill="#FFFFFF" font-family="'IBM Plex Mono', monospace" font-size="11" font-weight="600">${escapeXml(wTxt)} × ${escapeXml(dTxt)}</text>
        <text x="0" y="11" text-anchor="middle" fill="#9FD0FF" font-family="'IBM Plex Mono', monospace" font-size="10">${escapeXml(aTxt)} · P ${escapeXml(pTxt)}</text>
      </g>
    </g>`);
  }

  // Magnetic snap guides (red-pencil markup)
  if (snapGuides && (snapGuides.x?.length || snapGuides.y?.length)) {
    parts.push(`<g class="snap-guides" pointer-events="none">`);
    for (const g of snapGuides.x || []) {
      const gx = toX(g.pos);
      const y1 = g.from !== undefined ? toY(g.from) - 18 : 0;
      const y2 = g.to !== undefined ? toY(g.to) + 18 : height;
      parts.push(
        `<line x1="${gx.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${gx.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="#C94A38" stroke-width="1.2" stroke-dasharray="4 3"/>`
      );
    }
    for (const g of snapGuides.y || []) {
      const gy = toY(g.pos);
      const x1 = g.from !== undefined ? toX(g.from) - 18 : 0;
      const x2 = g.to !== undefined ? toX(g.to) + 18 : width;
      parts.push(
        `<line x1="${x1.toFixed(1)}" y1="${gy.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${gy.toFixed(1)}" stroke="#C94A38" stroke-width="1.2" stroke-dasharray="4 3"/>`
      );
    }
    parts.push(`</g>`);
  }

  return parts.join('\n');
}

export function renderPlanViewSvg(opts) {
  return [
    `<g class="grid-layer" pointer-events="none">${renderPlanGridLayer(opts)}</g>`,
    `<g class="content-layer">${renderPlanRoomsLayer(opts)}</g>`,
    `<g class="overlay-layer" pointer-events="none">${renderPlanOverlayLayer(opts)}</g>`,
  ].join('\n');
}

// =========================================================================
// FRONT ELEVATION (SOUTH / NORTH) — STACKED MULTI-STORY + LAYERED
// =========================================================================

export function renderFrontGridLayer({ unitSystem, view, groundY, story2BaseZMm = null }) {
  const { panX, pxPerMm, width, height } = view;
  const toX = (mm) => mm * pxPerMm + panX;
  const toZ = (zMm) => groundY - zMm * pxPerMm;

  const { minor, major } = getGridSpacing(unitSystem, pxPerMm);
  const startX = Math.floor(-panX / pxPerMm / minor) * minor;
  const endX = Math.ceil((width - panX) / pxPerMm / minor) * minor;

  const minorPaths = [];
  const majorPaths = [];

  for (let x = startX; x <= endX + 0.1; x += minor) {
    const sx = toX(x);
    if (sx < -1 || sx > width + 1) continue;
    const isMajor = Math.abs(Math.round(x / major) * major - x) < 1;
    const line = `M${sx.toFixed(1)} 0V${groundY.toFixed(1)}`;
    if (isMajor) majorPaths.push(line);
    else minorPaths.push(line);
  }

  const maxVisibleZ = Math.max(groundY / pxPerMm, 3500);
  const zStep = unitSystem === 'metric' ? 500 : 2 * MM_PER_FOOT;
  const zMajor = unitSystem === 'metric' ? 1000 : 4 * MM_PER_FOOT;
  for (let z = zStep; z <= maxVisibleZ; z += zStep) {
    const sy = toZ(z);
    if (sy < 0) break;
    const isMajor = Math.abs(Math.round(z / zMajor) * zMajor - z) < 1;
    const line = `M0 ${sy.toFixed(1)}H${width}`;
    if (isMajor) majorPaths.push(line);
    else minorPaths.push(line);
  }

  const parts = [];
  if (minorPaths.length) parts.push(`<path d="${minorPaths.join('')}" stroke="#E6ECF2" stroke-width="0.7" fill="none"/>`);
  if (majorPaths.length) parts.push(`<path d="${majorPaths.join('')}" stroke="#D3DCE6" stroke-width="0.95" fill="none"/>`);

  // Datum reference: 2nd floor level when multi-story, otherwise 8' std wall datum
  const datumZ = story2BaseZMm || 8 * MM_PER_FOOT;
  const datumY = toZ(datumZ);
  if (datumY > 12 && datumY < groundY - 8) {
    const datumTag = story2BaseZMm
      ? `2nd flr ${formatLength(story2BaseZMm, unitSystem, { compact: true })}`
      : `${formatLength(8 * MM_PER_FOOT, unitSystem, { compact: true })} std`;
    parts.push(
      `<line x1="0" y1="${datumY.toFixed(1)}" x2="${width}" y2="${datumY.toFixed(1)}" stroke="#8FA8C2" stroke-width="${story2BaseZMm ? '1' : '0.8'}" stroke-dasharray="3 3"/>` +
        `<text x="8" y="${(datumY - 3).toFixed(1)}" fill="#657D96" font-family="'IBM Plex Mono', monospace" font-size="9">${escapeXml(datumTag)}</text>`
    );
  }

  // Ground plane & earth hatch
  const groundLabel = unitSystem === 'metric' ? '0.00 m ground' : `0' 0" ground`;
  parts.push(`<g class="ground-datum">
    <rect x="0" y="${groundY.toFixed(1)}" width="${width}" height="${Math.max(0, height - groundY).toFixed(1)}" fill="#EDF2F6"/>
    <line x1="0" y1="${groundY.toFixed(1)}" x2="${width}" y2="${groundY.toFixed(1)}" stroke="#132233" stroke-width="2"/>`);
  const hatchLines = [];
  for (let hx = -10; hx < width + 14; hx += 12) {
    hatchLines.push(`M${hx} ${groundY.toFixed(1)}L${hx - 8} ${(groundY + 9).toFixed(1)}`);
  }
  parts.push(`<path d="${hatchLines.join('')}" stroke="#B7C6D4" stroke-width="0.9" fill="none"/>`);
  parts.push(
    `<text x="8" y="${(groundY + 18).toFixed(1)}" fill="#56687A" font-family="'IBM Plex Mono', monospace" font-size="9.5">${escapeXml(groundLabel)}</text>`
  );
  parts.push(`</g>`);

  return parts.join('\n');
}

export function renderFrontRoomsLayer({
  rooms,
  unitSystem,
  view,
  groundY,
  direction = 'south',
  selectedId,
  interactive = true,
}) {
  const { panX, pxPerMm } = view;
  const toX = (mm) => mm * pxPerMm + panX;
  const toZ = (zMm) => groundY - zMm * pxPerMm;

  const sorted = [...rooms].sort((a, b) => {
    if (a.id === selectedId) return 1;
    if (b.id === selectedId) return -1;
    if (direction === 'south') {
      return (a.y + a.depth) - (b.y + b.depth);
    }
    return b.y - a.y;
  });

  const parts = [`<g class="elevation-rooms">`];
  for (const r of sorted) {
    const tint = getTint(r.tint);
    const rx = toX(r.x);
    const rw = r.width * pxPerMm;
    const baseZ = r.baseZ || 0;
    const topY = toZ(baseZ + r.height);
    const botY = toZ(baseZ);
    const rh = Math.max(2, botY - topY);

    const isSel = r.id === selectedId;
    const stroke = isSel ? '#1B5E9E' : '#132233';
    const strokeW = isSel ? 2.3 : 1.6;

    parts.push(`<g class="elev-room${isSel ? ' is-selected' : ''}" data-room-id="${escapeXml(r.id)}" data-story="${roomStory(r)}" data-view="front">`);
    parts.push(
      `<rect x="${rx.toFixed(1)}" y="${topY.toFixed(1)}" width="${rw.toFixed(1)}" height="${rh.toFixed(1)}" ` +
        `fill="${tint.fill}" fill-opacity="1" stroke="${stroke}" stroke-width="${strokeW}" ` +
        `class="elev-body cursor-grab active:cursor-grabbing" data-action="elev-move" data-view="front" data-room-id="${escapeXml(r.id)}"/>`
    );

    if (rh > 8) {
      parts.push(
        `<line x1="${rx.toFixed(1)}" y1="${(topY + 3).toFixed(1)}" x2="${(rx + rw).toFixed(1)}" y2="${(topY + 3).toFixed(1)}" stroke="${stroke}" stroke-opacity="0.22" stroke-width="0.8" pointer-events="none"/>`
      );
    }

    const hTxt = formatLength(r.height, unitSystem, { compact: true });
    if (rw >= 48 && rh >= 28) {
      const cx = rx + rw / 2;
      const cy = topY + rh / 2;
      parts.push(
        `<text x="${cx.toFixed(1)}" y="${(cy - 3).toFixed(1)}" text-anchor="middle" fill="#132233" ` +
          `font-family="'IBM Plex Sans', sans-serif" font-size="11" font-weight="600" pointer-events="none">${escapeXml(r.name)}</text>` +
          `<text x="${cx.toFixed(1)}" y="${(cy + 10).toFixed(1)}" text-anchor="middle" fill="#1B5E9E" ` +
          `font-family="'IBM Plex Mono', monospace" font-size="9.5" pointer-events="none">H ${escapeXml(hTxt)}</text>`
      );
    }

    if (isSel && interactive) {
      const hs = 7;
      const handles = [
        { k: 'top', x: rx + rw / 2, y: topY, cur: 'ns-resize' },
        { k: 'bottom', x: rx + rw / 2, y: botY, cur: 'ns-resize' },
        { k: 'left', x: rx, y: topY + rh / 2, cur: 'ew-resize' },
        { k: 'right', x: rx + rw, y: topY + rh / 2, cur: 'ew-resize' },
      ];
      for (const h of handles) {
        parts.push(
          `<rect x="${(h.x - hs / 2).toFixed(1)}" y="${(h.y - hs / 2).toFixed(1)}" width="${hs}" height="${hs}" ` +
            `fill="#FFFFFF" stroke="#1B5E9E" stroke-width="1.6" style="cursor:${h.cur}" ` +
            `data-action="elev-resize" data-view="front" data-handle="${h.k}" data-room-id="${escapeXml(r.id)}"/>`
        );
      }

      parts.push(
        renderArchDimension({
          x1: rx + rw,
          y1: topY,
          x2: rx + rw,
          y2: botY,
          offset: 18,
          side: 'right',
          label: formatLength(r.height, unitSystem),
          color: '#1B5E9E',
          extColor: '#6999C6',
          fontSize: 10,
          fontWeight: 600,
          tickSize: 3,
        })
      );
    }

    parts.push(`</g>`);
  }
  parts.push(`</g>`);

  if (rooms.length > 0 && !selectedId) {
    const b = computeBounds(rooms);
    const maxTopY = toZ(b.maxZ);
    const rightX = toX(b.maxX);
    parts.push(
      renderArchDimension({
        x1: rightX,
        y1: maxTopY,
        x2: rightX,
        y2: groundY,
        offset: 20,
        side: 'right',
        label: formatLength(b.maxZ, unitSystem),
        color: '#2B3E52',
        extColor: '#8FA3B8',
        fontSize: 10,
        fontWeight: 600,
        tickSize: 3.5,
      })
    );
  }

  return parts.join('\n');
}

export function renderFrontOverlayLayer({ rooms, view, groundY, selectedId, hoveredId, snapGuides }) {
  const { panX, pxPerMm, width } = view;
  const toX = (mm) => mm * pxPerMm + panX;
  const toZ = (zMm) => groundY - zMm * pxPerMm;
  const parts = [];

  if (hoveredId && hoveredId !== selectedId) {
    const r = rooms.find((item) => item.id === hoveredId);
    if (r) {
      const tint = getTint(r.tint);
      const baseZ = r.baseZ || 0;
      const topY = toZ(baseZ + r.height);
      const botY = toZ(baseZ);
      parts.push(
        `<rect x="${toX(r.x).toFixed(1)}" y="${topY.toFixed(1)}" width="${(r.width * pxPerMm).toFixed(1)}" height="${Math.max(2, botY - topY).toFixed(1)}" fill="none" stroke="${tint.stroke}" stroke-width="2.1"/>`
      );
    }
  }

  const focusId = selectedId || hoveredId;
  const focusRoom = rooms.find((r) => r.id === focusId);
  if (focusRoom) {
    const fx1 = toX(focusRoom.x);
    const fx2 = toX(focusRoom.x + focusRoom.width);
    const topY = toZ((focusRoom.baseZ || 0) + focusRoom.height);
    parts.push(`<g class="projection-lines" stroke="#1B5E9E" stroke-opacity="0.35" stroke-width="1" stroke-dasharray="4 4">
      <line x1="${fx1.toFixed(1)}" y1="0" x2="${fx1.toFixed(1)}" y2="${topY.toFixed(1)}"/>
      <line x1="${fx2.toFixed(1)}" y1="0" x2="${fx2.toFixed(1)}" y2="${topY.toFixed(1)}"/>
    </g>`);
  }

  if (snapGuides) {
    parts.push(`<g class="snap-guides">`);
    for (const zPos of snapGuides.z || []) {
      const sy = toZ(zPos);
      parts.push(
        `<line x1="0" y1="${sy.toFixed(1)}" x2="${width}" y2="${sy.toFixed(1)}" stroke="#C94A38" stroke-width="1.2" stroke-dasharray="4 3"/>`
      );
    }
    for (const g of snapGuides.x || []) {
      const sx = toX(g.pos);
      parts.push(
        `<line x1="${sx.toFixed(1)}" y1="0" x2="${sx.toFixed(1)}" y2="${groundY.toFixed(1)}" stroke="#C94A38" stroke-width="1.2" stroke-dasharray="4 3"/>`
      );
    }
    parts.push(`</g>`);
  }

  return parts.join('\n');
}

export function renderFrontElevationSvg(opts) {
  return [
    `<g class="grid-layer" pointer-events="none">${renderFrontGridLayer(opts)}</g>`,
    `<g class="content-layer">${renderFrontRoomsLayer(opts)}</g>`,
    `<g class="overlay-layer" pointer-events="none">${renderFrontOverlayLayer(opts)}</g>`,
  ].join('\n');
}

// =========================================================================
// SIDE ELEVATION (EAST / WEST) — STACKED MULTI-STORY + LAYERED
// =========================================================================

export function renderSideGridLayer({
  unitSystem,
  view,
  groundOffset,
  direction = 'east',
  mode = 'aligned',
  story2BaseZMm = null,
}) {
  const { panY, pxPerMm, width, height } = view;

  if (mode !== 'aligned') {
    const groundY = height - 34;
    const uprightGroundLabel =
      unitSystem === 'metric'
        ? `0 m ground (upright ${direction})`
        : `0' ground (upright ${direction})`;
    return `<g class="ground-datum">
      <rect x="0" y="${groundY.toFixed(1)}" width="${width}" height="${Math.max(0, height - groundY).toFixed(1)}" fill="#EDF2F6"/>
      <line x1="0" y1="${groundY.toFixed(1)}" x2="${width}" y2="${groundY.toFixed(1)}" stroke="#132233" stroke-width="2"/>
      <text x="8" y="${(groundY + 18).toFixed(1)}" fill="#56687A" font-family="'IBM Plex Mono', monospace" font-size="9.5">${escapeXml(uprightGroundLabel)}</text>
    </g>`;
  }

  const groundX = groundOffset;
  const toY = (mm) => mm * pxPerMm + panY;
  const toZ = (zMm) => groundX + zMm * pxPerMm;

  const { minor, major } = getGridSpacing(unitSystem, pxPerMm);
  const startY = Math.floor(-panY / pxPerMm / minor) * minor;
  const endY = Math.ceil((height - panY) / pxPerMm / minor) * minor;

  const minorPaths = [];
  const majorPaths = [];

  for (let y = startY; y <= endY + 0.1; y += minor) {
    const sy = toY(y);
    if (sy < -1 || sy > height + 1) continue;
    const isMajor = Math.abs(Math.round(y / major) * major - y) < 1;
    const line = `M${groundX.toFixed(1)} ${sy.toFixed(1)}H${width}`;
    if (isMajor) majorPaths.push(line);
    else minorPaths.push(line);
  }

  const maxVisibleZ = Math.max((width - groundX) / pxPerMm, 3500);
  const zStep = unitSystem === 'metric' ? 500 : 2 * MM_PER_FOOT;
  const zMajor = unitSystem === 'metric' ? 1000 : 4 * MM_PER_FOOT;
  for (let z = zStep; z <= maxVisibleZ; z += zStep) {
    const sx = toZ(z);
    if (sx > width) break;
    const isMajor = Math.abs(Math.round(z / zMajor) * zMajor - z) < 1;
    const line = `M${sx.toFixed(1)} 0V${height}`;
    if (isMajor) majorPaths.push(line);
    else minorPaths.push(line);
  }

  const parts = [];
  if (minorPaths.length) parts.push(`<path d="${minorPaths.join('')}" stroke="#E6ECF2" stroke-width="0.7" fill="none"/>`);
  if (majorPaths.length) parts.push(`<path d="${majorPaths.join('')}" stroke="#D3DCE6" stroke-width="0.95" fill="none"/>`);

  const datumZ = story2BaseZMm || 8 * MM_PER_FOOT;
  const datumX = toZ(datumZ);
  if (datumX > groundX + 10 && datumX < width - 12) {
    const label = story2BaseZMm
      ? `2F`
      : formatLength(8 * MM_PER_FOOT, unitSystem, { compact: true });
    parts.push(
      `<line x1="${datumX.toFixed(1)}" y1="0" x2="${datumX.toFixed(1)}" y2="${height}" stroke="#8FA8C2" stroke-width="${story2BaseZMm ? '1' : '0.8'}" stroke-dasharray="3 3"/>` +
        `<text x="${(datumX + 4).toFixed(1)}" y="14" fill="#657D96" font-family="'IBM Plex Mono', monospace" font-size="9">${escapeXml(label)}</text>`
    );
  }

  const sideGroundLabel = unitSystem === 'metric' ? '0 m ground' : `0' ground`;
  parts.push(`<g class="ground-datum">
    <rect x="0" y="0" width="${groundX.toFixed(1)}" height="${height}" fill="#EDF2F6"/>
    <line x1="${groundX.toFixed(1)}" y1="0" x2="${groundX.toFixed(1)}" y2="${height}" stroke="#132233" stroke-width="2"/>`);
  const hatchLines = [];
  for (let hy = -10; hy < height + 14; hy += 12) {
    hatchLines.push(`M${groundX.toFixed(1)} ${hy}L${(groundX - 9).toFixed(1)} ${hy + 8}`);
  }
  parts.push(`<path d="${hatchLines.join('')}" stroke="#B7C6D4" stroke-width="0.9" fill="none"/>`);
  parts.push(
    `<text x="${(groundX - 14).toFixed(1)}" y="${(height - 10).toFixed(1)}" transform="rotate(-90 ${(groundX - 14).toFixed(1)} ${(height - 10).toFixed(1)})" fill="#56687A" font-family="'IBM Plex Mono', monospace" font-size="9">${escapeXml(sideGroundLabel)}</text>`
  );
  parts.push(`</g>`);

  return parts.join('\n');
}

export function renderSideRoomsLayer({
  rooms,
  unitSystem,
  view,
  groundOffset,
  direction = 'east',
  mode = 'aligned',
  selectedId,
  interactive = true,
}) {
  const { panY, pxPerMm, width, height } = view;
  const parts = [];

  if (mode === 'aligned') {
    const groundX = groundOffset;
    const toY = (mm) => mm * pxPerMm + panY;
    const toZ = (zMm) => groundX + zMm * pxPerMm;

    const sorted = [...rooms].sort((a, b) => {
      if (a.id === selectedId) return 1;
      if (b.id === selectedId) return -1;
      if (direction === 'east') {
        return (a.x + a.width) - (b.x + b.width);
      }
      return b.x - a.x;
    });

    parts.push(`<g class="elevation-rooms">`);
    for (const r of sorted) {
      const tint = getTint(r.tint);
      const ry = toY(r.y);
      const rh = r.depth * pxPerMm;
      const baseZ = r.baseZ || 0;
      const leftX = toZ(baseZ);
      const rightX = toZ(baseZ + r.height);
      const rw = Math.max(2, rightX - leftX);

      const isSel = r.id === selectedId;
      const stroke = isSel ? '#1B5E9E' : '#132233';
      const strokeW = isSel ? 2.3 : 1.6;

      parts.push(`<g class="elev-room${isSel ? ' is-selected' : ''}" data-room-id="${escapeXml(r.id)}" data-story="${roomStory(r)}" data-view="side">`);
      parts.push(
        `<rect x="${leftX.toFixed(1)}" y="${ry.toFixed(1)}" width="${rw.toFixed(1)}" height="${rh.toFixed(1)}" ` +
          `fill="${tint.fill}" fill-opacity="1" stroke="${stroke}" stroke-width="${strokeW}" ` +
          `class="elev-body cursor-grab active:cursor-grabbing" data-action="elev-move" data-view="side" data-room-id="${escapeXml(r.id)}"/>`
      );

      if (rw > 8) {
        parts.push(
          `<line x1="${(rightX - 3).toFixed(1)}" y1="${ry.toFixed(1)}" x2="${(rightX - 3).toFixed(1)}" y2="${(ry + rh).toFixed(1)}" stroke="${stroke}" stroke-opacity="0.22" stroke-width="0.8" pointer-events="none"/>`
        );
      }

      const hTxt = formatLength(r.height, unitSystem, { compact: true });
      if (rh >= 54 && rw >= 28) {
        const cx = leftX + rw / 2;
        const cy = ry + rh / 2;
        parts.push(
          `<g transform="rotate(90 ${cx.toFixed(1)} ${cy.toFixed(1)})" pointer-events="none">` +
            `<text x="${cx.toFixed(1)}" y="${(cy - 3).toFixed(1)}" text-anchor="middle" fill="#132233" font-family="'IBM Plex Sans', sans-serif" font-size="10.5" font-weight="600">${escapeXml(r.name)}</text>` +
            `<text x="${cx.toFixed(1)}" y="${(cy + 9).toFixed(1)}" text-anchor="middle" fill="#1B5E9E" font-family="'IBM Plex Mono', monospace" font-size="9">H ${escapeXml(hTxt)}</text>` +
          `</g>`
        );
      }

      if (isSel && interactive) {
        const hs = 7;
        const handles = [
          { k: 'top', x: rightX, y: ry + rh / 2, cur: 'ew-resize' },
          { k: 'bottom', x: leftX, y: ry + rh / 2, cur: 'ew-resize' },
          { k: 'yStart', x: leftX + rw / 2, y: ry, cur: 'ns-resize' },
          { k: 'yEnd', x: leftX + rw / 2, y: ry + rh, cur: 'ns-resize' },
        ];
        for (const h of handles) {
          parts.push(
            `<rect x="${(h.x - hs / 2).toFixed(1)}" y="${(h.y - hs / 2).toFixed(1)}" width="${hs}" height="${hs}" ` +
              `fill="#FFFFFF" stroke="#1B5E9E" stroke-width="1.6" style="cursor:${h.cur}" ` +
              `data-action="elev-resize" data-view="side" data-handle="${h.k}" data-room-id="${escapeXml(r.id)}"/>`
          );
        }

        parts.push(
          renderArchDimension({
            x1: leftX,
            y1: ry,
            x2: rightX,
            y2: ry,
            offset: 16,
            side: 'top',
            label: formatLength(r.height, unitSystem),
            color: '#1B5E9E',
            extColor: '#6999C6',
            fontSize: 10,
            fontWeight: 600,
            tickSize: 3,
          })
        );
      }

      parts.push(`</g>`);
    }
    parts.push(`</g>`);
    return parts.join('\n');
  }

  // Upright Side Elevation mode
  const bounds = computeBounds(rooms);
  const pad = 28;
  const usableW = Math.max(60, width - pad * 2);
  const usableH = Math.max(60, height - 64);
  const scale = Math.min(
    pxPerMm,
    usableW / Math.max(bounds.depth, 3000),
    usableH / Math.max(bounds.maxZ, 9 * MM_PER_FOOT)
  );
  const groundY = height - 34;
  const offsetX = pad + (usableW - bounds.depth * scale) / 2 - bounds.minY * scale;

  const toU = (yMm) => yMm * scale + offsetX;
  const toZ = (zMm) => groundY - zMm * scale;

  const sorted = [...rooms].sort((a, b) => {
    if (a.id === selectedId) return 1;
    if (b.id === selectedId) return -1;
    return direction === 'east' ? (a.x + a.width) - (b.x + b.width) : b.x - a.x;
  });

  parts.push(`<g class="elevation-rooms">`);
  for (const r of sorted) {
    const tint = getTint(r.tint);
    const rx = toU(r.y);
    const rw = r.depth * scale;
    const baseZ = r.baseZ || 0;
    const topY = toZ(baseZ + r.height);
    const botY = toZ(baseZ);
    const rh = Math.max(2, botY - topY);
    const isSel = r.id === selectedId;
    const stroke = isSel ? '#1B5E9E' : '#132233';

    parts.push(`<g class="elev-room${isSel ? ' is-selected' : ''}" data-room-id="${escapeXml(r.id)}" data-story="${roomStory(r)}" data-view="side-upright">`);
    parts.push(
      `<rect x="${rx.toFixed(1)}" y="${topY.toFixed(1)}" width="${rw.toFixed(1)}" height="${rh.toFixed(1)}" ` +
        `fill="${tint.fill}" fill-opacity="1" stroke="${stroke}" stroke-width="${isSel ? 2.2 : 1.5}" ` +
        `data-action="select-only" data-room-id="${escapeXml(r.id)}"/>`
    );
    if (rw >= 40 && rh >= 24) {
      parts.push(
        `<text x="${(rx + rw / 2).toFixed(1)}" y="${(topY + rh / 2 - 2).toFixed(1)}" text-anchor="middle" fill="#132233" font-family="'IBM Plex Sans', sans-serif" font-size="10.5" font-weight="600" pointer-events="none">${escapeXml(r.name)}</text>` +
          `<text x="${(rx + rw / 2).toFixed(1)}" y="${(topY + rh / 2 + 10).toFixed(1)}" text-anchor="middle" fill="#1B5E9E" font-family="'IBM Plex Mono', monospace" font-size="9" pointer-events="none">H ${escapeXml(formatLength(r.height, unitSystem, { compact: true }))}</text>`
      );
    }
    if (isSel && interactive) {
      const hs = 7;
      parts.push(
        `<rect x="${(rx + rw / 2 - hs / 2).toFixed(1)}" y="${(topY - hs / 2).toFixed(1)}" width="${hs}" height="${hs}" fill="#FFFFFF" stroke="#1B5E9E" stroke-width="1.6" style="cursor:ns-resize" data-action="elev-resize" data-view="side-upright" data-handle="top" data-room-id="${escapeXml(r.id)}"/>`
      );
    }
    parts.push(`</g>`);
  }
  parts.push(`</g>`);
  return parts.join('\n');
}

export function renderSideOverlayLayer({
  rooms,
  view,
  groundOffset,
  mode = 'aligned',
  selectedId,
  hoveredId,
  snapGuides,
}) {
  if (mode !== 'aligned') return '';
  const { panY, pxPerMm, width, height } = view;
  const groundX = groundOffset;
  const toY = (mm) => mm * pxPerMm + panY;
  const toZ = (zMm) => groundX + zMm * pxPerMm;
  const parts = [];

  if (hoveredId && hoveredId !== selectedId) {
    const r = rooms.find((item) => item.id === hoveredId);
    if (r) {
      const tint = getTint(r.tint);
      const baseZ = r.baseZ || 0;
      const leftX = toZ(baseZ);
      const rightX = toZ(baseZ + r.height);
      parts.push(
        `<rect x="${leftX.toFixed(1)}" y="${toY(r.y).toFixed(1)}" width="${Math.max(2, rightX - leftX).toFixed(1)}" height="${(r.depth * pxPerMm).toFixed(1)}" fill="none" stroke="${tint.stroke}" stroke-width="2.1"/>`
      );
    }
  }

  const focusId = selectedId || hoveredId;
  const focusRoom = rooms.find((r) => r.id === focusId);
  if (focusRoom) {
    const fy1 = toY(focusRoom.y);
    const fy2 = toY(focusRoom.y + focusRoom.depth);
    const baseX = toZ(focusRoom.baseZ || 0);
    parts.push(`<g class="projection-lines" stroke="#1B5E9E" stroke-opacity="0.35" stroke-width="1" stroke-dasharray="4 4">
      <line x1="0" y1="${fy1.toFixed(1)}" x2="${baseX.toFixed(1)}" y2="${fy1.toFixed(1)}"/>
      <line x1="0" y1="${fy2.toFixed(1)}" x2="${baseX.toFixed(1)}" y2="${fy2.toFixed(1)}"/>
    </g>`);
  }

  if (snapGuides) {
    parts.push(`<g class="snap-guides">`);
    for (const zPos of snapGuides.z || []) {
      const sx = toZ(zPos);
      parts.push(
        `<line x1="${sx.toFixed(1)}" y1="0" x2="${sx.toFixed(1)}" y2="${height}" stroke="#C94A38" stroke-width="1.2" stroke-dasharray="4 3"/>`
      );
    }
    for (const g of snapGuides.y || []) {
      const sy = toY(g.pos);
      parts.push(
        `<line x1="${groundX.toFixed(1)}" y1="${sy.toFixed(1)}" x2="${width}" y2="${sy.toFixed(1)}" stroke="#C94A38" stroke-width="1.2" stroke-dasharray="4 3"/>`
      );
    }
    parts.push(`</g>`);
  }

  return parts.join('\n');
}

export function renderSideElevationSvg(opts) {
  return [
    `<g class="grid-layer" pointer-events="none">${renderSideGridLayer(opts)}</g>`,
    `<g class="content-layer">${renderSideRoomsLayer(opts)}</g>`,
    `<g class="overlay-layer" pointer-events="none">${renderSideOverlayLayer(opts)}</g>`,
  ].join('\n');
}

// =========================================================================
// STANDALONE ARCHITECTURAL SHEET SVG (localStorage + SVG/PNG export)
// =========================================================================

export function buildStandaloneSheetSvg(project, options = {}) {
  const {
    showElevations = true,
    frontDirection = 'south',
    sideDirection = 'east',
    showPerimeterDims = true,
    activeStory = 1,
    story2BaseZMm = null,
  } = options;

  const allRooms = project.rooms || [];
  const story1Rooms = getStoryRooms(allRooms, 1);
  const story2Rooms = getStoryRooms(allRooms, 2);
  const activeRooms = activeStory === 2 ? story2Rooms : story1Rooms;
  const underlayRooms = activeStory === 2 ? story1Rooms : [];

  const unitSystem = project.unitSystem || 'imperial';
  const bounds = computeBounds(allRooms);
  const activeMetrics = computePlanMetrics(activeRooms);
  const story1Metrics = computePlanMetrics(story1Rooms);
  const story2Metrics = computePlanMetrics(story2Rooms);
  const combinedAreaMm2 = story1Metrics.netAreaMm2 + story2Metrics.netAreaMm2;

  const sheetPad = 24;
  const planW = showElevations ? 840 : 1080;
  const planH = showElevations ? 600 : 760;
  const elevH = showElevations ? 250 : 0;
  const sideW = showElevations ? 270 : 0;
  const gap = showElevations ? 14 : 0;
  const footerH = showElevations ? 0 : 84;

  const totalW = sheetPad * 2 + planW + gap + sideW;
  const totalH = sheetPad * 2 + planH + gap + elevH + footerH;

  const dimMargin = 74;
  const availPlanW = planW - dimMargin * 2;
  const availPlanH = planH - dimMargin * 2;
  let pxPerMm = Math.min(
    availPlanW / Math.max(bounds.width, 3000),
    availPlanH / Math.max(bounds.depth, 3000)
  );
  if (showElevations) {
    const maxZ = Math.max(bounds.maxZ, 8 * MM_PER_FOOT);
    const maxElevScale = Math.min((elevH - 72) / maxZ, (sideW - 72) / maxZ);
    pxPerMm = Math.min(pxPerMm, maxElevScale);
  }
  pxPerMm = Math.max(0.008, Math.min(pxPerMm, 0.14));

  const panX = (planW - bounds.width * pxPerMm) / 2 - bounds.minX * pxPerMm;
  const panY = (planH - bounds.depth * pxPerMm) / 2 - bounds.minY * pxPerMm;

  const planInner = renderPlanViewSvg({
    rooms: activeRooms,
    underlayRooms,
    unitSystem,
    view: { panX, panY, pxPerMm, width: planW, height: planH },
    selectedId: null,
    hoveredId: null,
    draftRect: null,
    snapGuides: null,
    showPerimeterDims,
    interactive: false,
  });

  const groundY = elevH - 36;
  const groundX = 36;

  const frontInner = showElevations
    ? renderFrontElevationSvg({
        rooms: allRooms,
        unitSystem,
        view: { panX, pxPerMm, width: planW, height: elevH },
        groundY,
        direction: frontDirection,
        story2BaseZMm: story2Rooms.length > 0 ? story2BaseZMm : null,
        selectedId: null,
        hoveredId: null,
        snapGuides: null,
        interactive: false,
      })
    : '';

  const sideInner = showElevations
    ? renderSideElevationSvg({
        rooms: allRooms,
        unitSystem,
        view: { panY, pxPerMm, width: sideW, height: planH },
        groundOffset: groundX,
        direction: sideDirection,
        mode: 'aligned',
        story2BaseZMm: story2Rooms.length > 0 ? story2BaseZMm : null,
        selectedId: null,
        hoveredId: null,
        snapGuides: null,
        interactive: false,
      })
    : '';

  const areaStr = fmtAreaFromMm2(combinedAreaMm2, unitSystem);
  const perimStr = formatLength(activeMetrics.totalPerimeterMm, unitSystem);
  const overallStr =
    activeRooms.length > 0
      ? `${formatLength(activeMetrics.boundingWidthMm, unitSystem, { compact: true })} × ${formatLength(activeMetrics.boundingDepthMm, unitSystem, { compact: true })}`
      : '—';
  const dateStr = new Date(project.updatedAt || Date.now()).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });

  const tbX = showElevations ? sheetPad + planW + gap : sheetPad;
  const tbY = showElevations ? sheetPad + planH + gap : sheetPad + planH + 12;
  const tbW = showElevations ? sideW : planW;
  const tbH = showElevations ? elevH : footerH - 12;

  const storiesLabel =
    story2Rooms.length > 0
      ? `2 stories (${activeStory === 2 ? '2nd' : '1st'} plan)`
      : unitSystem === 'imperial'
      ? 'Feet / inches'
      : 'Metric (m)';

  const titleBlockSvg = showElevations
    ? `<g transform="translate(${tbX}, ${tbY})">
        <rect width="${tbW}" height="${tbH}" fill="#FFFFFF" stroke="#132233" stroke-width="1.5"/>
        <rect width="${tbW}" height="34" fill="#132233"/>
        <text x="14" y="22" fill="#FFFFFF" font-family="'IBM Plex Sans', sans-serif" font-size="13" font-weight="600">${escapeXml(project.name || 'Untitled plan')}</text>
        <line x1="0" y1="96" x2="${tbW}" y2="96" stroke="#D5DFE9" stroke-width="1"/>
        <line x1="0" y1="156" x2="${tbW}" y2="156" stroke="#D5DFE9" stroke-width="1"/>
        <line x1="0" y1="204" x2="${tbW}" y2="204" stroke="#D5DFE9" stroke-width="1"/>
        <line x1="${tbW / 2}" y1="34" x2="${tbW / 2}" y2="156" stroke="#D5DFE9" stroke-width="1"/>

        <text x="14" y="54" fill="#56687A" font-family="'IBM Plex Sans', sans-serif" font-size="10">Total area</text>
        <text x="14" y="76" fill="#132233" font-family="'IBM Plex Mono', monospace" font-size="15" font-weight="600">${escapeXml(areaStr)}</text>

        <text x="${tbW / 2 + 12}" y="54" fill="#56687A" font-family="'IBM Plex Sans', sans-serif" font-size="10">Perimeter (${activeStory}F)</text>
        <text x="${tbW / 2 + 12}" y="76" fill="#132233" font-family="'IBM Plex Mono', monospace" font-size="15" font-weight="600">${escapeXml(perimStr)}</text>

        <text x="14" y="116" fill="#56687A" font-family="'IBM Plex Sans', sans-serif" font-size="10">Footprint (${activeStory}F)</text>
        <text x="14" y="138" fill="#132233" font-family="'IBM Plex Mono', monospace" font-size="12.5" font-weight="500">${escapeXml(overallStr)}</text>

        <text x="${tbW / 2 + 12}" y="116" fill="#56687A" font-family="'IBM Plex Sans', sans-serif" font-size="10">Rooms</text>
        <text x="${tbW / 2 + 12}" y="138" fill="#132233" font-family="'IBM Plex Mono', monospace" font-size="12.5" font-weight="500">${allRooms.length}</text>

        <text x="14" y="176" fill="#56687A" font-family="'IBM Plex Sans', sans-serif" font-size="10">Sheet &amp; default wall</text>
        <text x="14" y="193" fill="#132233" font-family="'IBM Plex Mono', monospace" font-size="11">${escapeXml(storiesLabel)} · ${escapeXml(formatLength(project.defaultWallHeightMm || 8 * MM_PER_FOOT, unitSystem, { compact: true }))}</text>

        <text x="14" y="226" fill="#56687A" font-family="'IBM Plex Sans', sans-serif" font-size="10">Footprint Architectural Sheet</text>
        <text x="${tbW - 14}" y="226" text-anchor="end" fill="#56687A" font-family="'IBM Plex Mono', monospace" font-size="10">${escapeXml(dateStr)}</text>
      </g>`
    : `<g transform="translate(${tbX}, ${tbY})">
        <rect width="${tbW}" height="${tbH}" fill="#FFFFFF" stroke="#132233" stroke-width="1.5"/>
        <text x="16" y="28" fill="#132233" font-family="'IBM Plex Sans', sans-serif" font-size="15" font-weight="600">${escapeXml(project.name || 'Untitled plan')}</text>
        <text x="16" y="50" fill="#56687A" font-family="'IBM Plex Sans', sans-serif" font-size="11">Floorplan sheet (${activeStory === 2 ? '2nd' : '1st'} story) · ${escapeXml(dateStr)}</text>
        <text x="${tbW - 16}" y="30" text-anchor="end" fill="#132233" font-family="'IBM Plex Mono', monospace" font-size="13" font-weight="600">Area ${escapeXml(areaStr)}   Perimeter ${escapeXml(perimStr)}</text>
        <text x="${tbW - 16}" y="50" text-anchor="end" fill="#56687A" font-family="'IBM Plex Mono', monospace" font-size="11">Overall ${escapeXml(overallStr)}   ${allRooms.length} rooms</text>
      </g>`;

  const planTitle =
    story2Rooms.length > 0 || activeStory === 2
      ? `Plan view (${activeStory === 2 ? '2nd story' : '1st story'})`
      : 'Plan view (Top)';
  const frontTitle = frontDirection === 'south' ? 'Front elevation (South)' : 'Rear elevation (North)';
  const sideTitle = sideDirection === 'east' ? 'Side elevation (East)' : 'Side elevation (West)';

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalW} ${totalH}" width="${totalW}" height="${totalH}">
  <rect width="${totalW}" height="${totalH}" fill="#E9EEF3"/>
  <!-- Plan View -->
  <g transform="translate(${sheetPad}, ${sheetPad})">
    <rect width="${planW}" height="${planH}" fill="#F7F9FB" stroke="#132233" stroke-width="1.5"/>
    <svg width="${planW}" height="${planH}" viewBox="0 0 ${planW} ${planH}">
      ${planInner}
    </svg>
    <rect x="10" y="10" width="168" height="22" rx="3" fill="#FFFFFF" fill-opacity="0.92" stroke="#CFD9E3"/>
    <text x="18" y="25" fill="#132233" font-family="'IBM Plex Sans', sans-serif" font-size="11" font-weight="600">${escapeXml(planTitle)}</text>
  </g>
  ${
    showElevations
      ? `<!-- Front Elevation -->
  <g transform="translate(${sheetPad}, ${sheetPad + planH + gap})">
    <rect width="${planW}" height="${elevH}" fill="#F7F9FB" stroke="#132233" stroke-width="1.5"/>
    <svg width="${planW}" height="${elevH}" viewBox="0 0 ${planW} ${elevH}">
      ${frontInner}
    </svg>
    <rect x="10" y="10" width="154" height="22" rx="3" fill="#FFFFFF" fill-opacity="0.92" stroke="#CFD9E3"/>
    <text x="18" y="25" fill="#132233" font-family="'IBM Plex Sans', sans-serif" font-size="11" font-weight="600">${escapeXml(frontTitle)}</text>
  </g>
  <!-- Side Elevation -->
  <g transform="translate(${sheetPad + planW + gap}, ${sheetPad})">
    <rect width="${sideW}" height="${planH}" fill="#F7F9FB" stroke="#132233" stroke-width="1.5"/>
    <svg width="${sideW}" height="${planH}" viewBox="0 0 ${sideW} ${planH}">
      ${sideInner}
    </svg>
    <rect x="44" y="10" width="144" height="22" rx="3" fill="#FFFFFF" fill-opacity="0.92" stroke="#CFD9E3"/>
    <text x="52" y="25" fill="#132233" font-family="'IBM Plex Sans', sans-serif" font-size="11" font-weight="600">${escapeXml(sideTitle)}</text>
  </g>`
      : ''
  }
  <!-- Title Block -->
  ${titleBlockSvg}
</svg>`;
}
