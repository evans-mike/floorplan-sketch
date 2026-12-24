// Stateless agent-first MCP protocol core for Footprint.
// Reuses the exact geometry, units, state, and SVG rendering engines used by the browser app.
import {
  DEFAULT_WALL_HEIGHT_MM,
  MM_PER_FOOT,
  MM_PER_METER,
  formatLength,
  formatArea,
  parseLength,
} from './units.js';
import {
  ROOM_TINTS,
  getStoryRooms,
  getStoryBaseZ,
  hasSecondStory,
  roomStory,
} from './state.js';
import {
  computePlanMetrics,
  overlapsAny,
  findNonOverlappingGroupOffset,
  roomPerimeterMm,
} from './geometry.js';
import { buildStandaloneSheetSvg } from './svg-render.js';
import {
  MAX_ROOMS,
  MIN_DIM_MM,
  normalizeProject,
  encodePlanToken,
  decodePlanToken,
  buildPlanUrl,
} from './plan-codec.js';

export const MCP_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
export const DEFAULT_ORIGIN = 'https://footprint.putchapajamazon.com';

export const FOOTPRINT_RULES_MARKDOWN = `# Footprint Architectural Drafting Rules (MCP)

Footprint is a rectangular architectural floorplan and orthographic elevation sketcher.

## Coordinate System & Geometry
- **Plan view (top-down)**: \`+X\` points **East** (right), \`+Y\` points **South** (down). Origin \`(0, 0)\` is typically the northwest corner of the first room.
- **Elevations**: \`+Z\` points **Up** from ground (\`baseZ = 0\`).
- **Canonical storage**: Millimeters (\`1 ft = 304.8 mm\`, \`1 in = 25.4 mm\`, \`1 m = 1000 mm\`).
- **Flexible inputs**: Length fields accept either formatted strings (\`"16' 0\\""\`, \`"14.5'"\`, \`"12' 6\\""\`, \`"4.5m"\`, \`"420cm"\`) or plain numbers (interpreted as **feet** when \`unitSystem = "imperial"\` and **meters** when \`unitSystem = "metric"\`).
- **Minimum room size**: \`6"\` (\`152.4 mm\`). Maximum rooms per plan: \`${MAX_ROOMS}\`.
- **Default wall height**: \`8' 0"\` (\`2438.4 mm\`) unless overridden.

## Core Invariants
1. **Per-story non-overlap**: Rooms on the **same story** cannot overlap interiors. Flush wall-to-wall touching (within \`0.5 mm\`) is encouraged and merges shared walls automatically when calculating exterior perimeter.
2. **Relative placement (recommended)**: Instead of computing coordinates by hand, pass \`relativeTo: { room: "Living room", side: "east" | "west" | "north" | "south", align?: "start" | "center" | "end", gap?: 0 }\`.
   - \`side: "east"\` places the new room flush to the right of the anchor room (\`x = anchor.x + anchor.width\`).
   - \`side: "south"\` places the new room flush below the anchor room (\`y = anchor.y + anchor.depth\`).
   - \`align\`: for east/west sides, \`"start"\` aligns north edges, \`"center"\` centers vertically, \`"end"\` aligns south edges. For north/south sides, \`"start"\` aligns west edges, \`"center"\` centers horizontally, \`"end"\` aligns east edges.
3. **Multi-story stacking**:
   - Story \`1\` rooms default to \`baseZ = 0\`.
   - Story \`2\` rooms default to \`baseZ\` equal to Story 1's tallest wall height (e.g., \`9' 0"\` if Living room is 9' tall, or \`8' 0"\` default) and can align directly above Story 1 rooms at the same \`(x, y)\`.
4. **Wash tints**: \`slate\`, \`sage\`, \`ochre\`, \`mist\`, \`rose\`, \`indigo\`.

## Stateless Workflow
Every tool returns a compact \`planToken\` and a clickable \`url\` (\`https://footprint.putchapajamazon.com/#p=<planToken>\`).
Pass \`planToken\` (or the full \`url\`) into subsequent tools (\`add_room\`, \`update_room\`, \`remove_room\`, \`inspect_plan\`, \`render_sheet\`) to iterate without needing accounts or auth.
`;

function parseDimInput(val, unitSystem, fallback = null) {
  if (val === undefined || val === null || val === '') return fallback;
  if (typeof val === 'number' && Number.isFinite(val)) {
    return unitSystem === 'metric' ? val * MM_PER_METER : val * MM_PER_FOOT;
  }
  const parsed = parseLength(String(val), unitSystem);
  if (parsed === null || !Number.isFinite(parsed)) {
    throw new Error(`Could not parse dimension "${val}" for ${unitSystem} units`);
  }
  return parsed;
}

function findRoomByRef(rooms, ref) {
  if (!ref) return null;
  const q = String(ref).trim().toLowerCase();
  return (
    rooms.find((r) => r.id.toLowerCase() === q) ||
    rooms.find((r) => r.name.trim().toLowerCase() === q) ||
    null
  );
}

function resolveRelativePosition(anchor, width, depth, rel, unitSystem) {
  const side = String(rel.side || '').toLowerCase();
  const align = String(rel.align || 'start').toLowerCase();
  const gapMm = parseDimInput(rel.gap ?? 0, unitSystem, 0);

  let x = anchor.x;
  let y = anchor.y;

  if (side === 'east' || side === 'right') {
    x = anchor.x + anchor.width + gapMm;
    if (align === 'center') y = anchor.y + (anchor.depth - depth) / 2;
    else if (align === 'end' || align === 'south' || align === 'bottom') y = anchor.y + anchor.depth - depth;
    else y = anchor.y;
  } else if (side === 'west' || side === 'left') {
    x = anchor.x - width - gapMm;
    if (align === 'center') y = anchor.y + (anchor.depth - depth) / 2;
    else if (align === 'end' || align === 'south' || align === 'bottom') y = anchor.y + anchor.depth - depth;
    else y = anchor.y;
  } else if (side === 'south' || side === 'below' || side === 'bottom') {
    y = anchor.y + anchor.depth + gapMm;
    if (align === 'center') x = anchor.x + (anchor.width - width) / 2;
    else if (align === 'end' || align === 'east' || align === 'right') x = anchor.x + anchor.width - width;
    else x = anchor.x;
  } else if (side === 'north' || side === 'above' || side === 'top') {
    y = anchor.y - depth - gapMm;
    if (align === 'center') x = anchor.x + (anchor.width - width) / 2;
    else if (align === 'end' || align === 'east' || align === 'right') x = anchor.x + anchor.width - width;
    else x = anchor.x;
  } else if (side === 'above-story' || side === 'over' || side === 'align') {
    // Same (x, y) footprint — ideal for aligning 2nd-story rooms over 1st-story rooms
    x = anchor.x;
    y = anchor.y;
  } else {
    throw new Error(`Invalid relativeTo.side "${rel.side}". Use "east", "west", "north", "south", or "over".`);
  }

  return { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
}

function summarizeRoom(r, u) {
  return {
    id: r.id,
    name: r.name,
    story: roomStory(r),
    width: formatLength(r.width, u),
    depth: formatLength(r.depth, u),
    height: formatLength(r.height, u),
    baseZ: formatLength(r.baseZ || 0, u),
    x: formatLength(r.x, u),
    y: formatLength(r.y, u),
    area: formatArea(r.width, r.depth, u),
    perimeter: formatLength(roomPerimeterMm(r), u),
    tint: r.tint,
    mm: {
      x: r.x,
      y: r.y,
      width: r.width,
      depth: r.depth,
      height: r.height,
      baseZ: r.baseZ || 0,
    },
  };
}

function formatAreaValue(areaMm2, u) {
  if (u === 'metric') {
    return `${(areaMm2 / (MM_PER_METER * MM_PER_METER)).toFixed(1)} m²`;
  }
  const sqft = areaMm2 / (MM_PER_FOOT * MM_PER_FOOT);
  return `${sqft >= 100 ? Math.round(sqft) : Number(sqft.toFixed(1))} sq ft`;
}

export function computeSummaryMetrics(project) {
  const u = project.unitSystem;
  const s1 = getStoryRooms(project.rooms, 1);
  const s2 = getStoryRooms(project.rooms, 2);
  const m1 = computePlanMetrics(s1);
  const m2 = computePlanMetrics(s2);
  const totalAreaMm2 = m1.netAreaMm2 + m2.netAreaMm2;

  return {
    unitSystem: u,
    roomCount: project.rooms.length,
    stories: hasSecondStory(project) ? [1, 2] : [1],
    totalArea: formatAreaValue(totalAreaMm2, u),
    totalAreaSqFt: Number((totalAreaMm2 / (MM_PER_FOOT * MM_PER_FOOT)).toFixed(2)),
    totalAreaSqM: Number((totalAreaMm2 / (MM_PER_METER * MM_PER_METER)).toFixed(2)),
    story1: {
      roomCount: s1.length,
      area: formatAreaValue(m1.netAreaMm2, u),
      exteriorPerimeter: formatLength(m1.totalPerimeterMm, u),
      footprint:
        s1.length > 0
          ? `${formatLength(m1.boundingWidthMm, u, { compact: true })} × ${formatLength(m1.boundingDepthMm, u, { compact: true })}`
          : null,
    },
    ...(s2.length > 0
      ? {
          story2: {
            roomCount: s2.length,
            area: formatAreaValue(m2.netAreaMm2, u),
            exteriorPerimeter: formatLength(m2.totalPerimeterMm, u),
            baseZ: formatLength(getStoryBaseZ(project, 2), u),
            footprint: `${formatLength(m2.boundingWidthMm, u, { compact: true })} × ${formatLength(m2.boundingDepthMm, u, { compact: true })}`,
          },
        }
      : {}),
  };
}

export function validateProjectGeometry(project) {
  const conflicts = [];
  for (const story of [1, 2]) {
    const storyRooms = getStoryRooms(project.rooms, story);
    for (let i = 0; i < storyRooms.length; i++) {
      for (let j = i + 1; j < storyRooms.length; j++) {
        const a = storyRooms[i];
        const b = storyRooms[j];
        if (overlapsAny(a, [b])) {
          conflicts.push({
            story,
            roomA: { id: a.id, name: a.name },
            roomB: { id: b.id, name: b.name },
            message: `Story ${story}: "${a.name}" overlaps "${b.name}"`,
          });
        }
      }
    }
  }
  return { valid: conflicts.length === 0, conflicts };
}

function suggestFlushPosition(candidate, blocker, sameStory) {
  const faceCandidates = [
    { x: blocker.x + blocker.width, y: candidate.y },
    { x: candidate.x, y: blocker.y + blocker.depth },
    { x: blocker.x - candidate.width, y: candidate.y },
    { x: candidate.x, y: blocker.y - candidate.depth },
  ];
  const valid = faceCandidates.filter(
    (pos) => !overlapsAny({ ...candidate, x: pos.x, y: pos.y }, sameStory)
  );
  if (valid.length > 0) {
    valid.sort(
      (a, b) =>
        Math.hypot(a.x - candidate.x, a.y - candidate.y) -
        Math.hypot(b.x - candidate.x, b.y - candidate.y)
    );
    return { x: Math.round(valid[0].x * 10) / 10, y: Math.round(valid[0].y * 10) / 10 };
  }
  const off = findNonOverlappingGroupOffset([candidate], sameStory, { allowExact: false });
  return {
    x: Math.round((candidate.x + off.dx) * 10) / 10,
    y: Math.round((candidate.y + off.dy) * 10) / 10,
  };
}

function buildRoomFromSpec(spec, project, existingRooms, idx) {
  const u = project.unitSystem;
  const story = spec.story === 2 ? 2 : 1;
  const width = parseDimInput(spec.width, u);
  const depth = parseDimInput(spec.depth, u);
  if (!width || width < MIN_DIM_MM) {
    throw new Error(`Room "${spec.name || idx + 1}" width must be at least 6" (152.4 mm)`);
  }
  if (!depth || depth < MIN_DIM_MM) {
    throw new Error(`Room "${spec.name || idx + 1}" depth must be at least 6" (152.4 mm)`);
  }

  const height = parseDimInput(spec.height ?? spec.wallHeight, u, project.defaultWallHeightMm);
  if (height < MIN_DIM_MM) {
    throw new Error(`Room "${spec.name || idx + 1}" height must be at least 6" (152.4 mm)`);
  }

  const defaultBaseZ =
    story === 2
      ? getStoryBaseZ({ ...project, rooms: existingRooms }, 2)
      : 0;
  const baseZ = parseDimInput(spec.baseZ, u, defaultBaseZ);

  let x;
  let y;
  if (spec.relativeTo) {
    const anchor = findRoomByRef(existingRooms, spec.relativeTo.room || spec.relativeTo.roomId);
    if (!anchor) {
      throw new Error(
        `relativeTo anchor room "${spec.relativeTo.room || spec.relativeTo.roomId}" not found. Place anchor rooms earlier in the list.`
      );
    }
    ({ x, y } = resolveRelativePosition(anchor, width, depth, spec.relativeTo, u));
  } else if (spec.x !== undefined || spec.y !== undefined) {
    x = parseDimInput(spec.x ?? 0, u, 0);
    y = parseDimInput(spec.y ?? 0, u, 0);
  } else {
    const sameStory = getStoryRooms(existingRooms, story);
    if (sameStory.length === 0) {
      x = 0;
      y = 0;
    } else {
      const candidate = { x: 0, y: 0, width, depth };
      const off = findNonOverlappingGroupOffset([candidate], sameStory, { allowExact: true });
      x = off.dx;
      y = off.dy;
    }
  }

  const sameStory = getStoryRooms(existingRooms, story);
  const candidate = {
    id: `room_${idx + 1}`,
    name: String(spec.name || `Room ${idx + 1}`).trim().slice(0, 80),
    story,
    x: Math.round(x * 10) / 10,
    y: Math.round(y * 10) / 10,
    width: Math.round(width * 10) / 10,
    depth: Math.round(depth * 10) / 10,
    height: Math.round(height * 10) / 10,
    baseZ: Math.round(Math.max(0, baseZ) * 10) / 10,
    tint: ROOM_TINTS.some((t) => t.id === spec.tint)
      ? spec.tint
      : ROOM_TINTS[idx % ROOM_TINTS.length].id,
  };

  const blocker = overlapsAny(candidate, sameStory);
  if (blocker) {
    const suggested = suggestFlushPosition(candidate, blocker, sameStory);
    if (spec.autoPlace) {
      candidate.x = suggested.x;
      candidate.y = suggested.y;
    } else {
      const suggestedX = formatLength(suggested.x, u);
      const suggestedY = formatLength(suggested.y, u);
      const err = new Error(
        `Overlap error on Story ${story}: "${candidate.name}" (${formatLength(candidate.width, u)} × ${formatLength(candidate.depth, u)} at x=${formatLength(candidate.x, u)}, y=${formatLength(candidate.y, u)}) overlaps "${blocker.name}" (x=${formatLength(blocker.x, u)}..${formatLength(blocker.x + blocker.width, u)}, y=${formatLength(blocker.y, u)}..${formatLength(blocker.y + blocker.depth, u)}). Suggested non-overlapping position: x=${suggestedX}, y=${suggestedY} (or pass autoPlace: true / relativeTo).`
      );
      err.conflict = {
        story,
        blockingRoom: summarizeRoom(blocker, u),
        suggestedPosition: {
          x: suggestedX,
          y: suggestedY,
          xMm: suggested.x,
          yMm: suggested.y,
        },
      };
      throw err;
    }
  }

  return candidate;
}

async function formatPlanPayload(project, origin, extra = {}) {
  const norm = normalizeProject(project, { preserveIds: true });
  const planToken = await encodePlanToken(norm);
  const url = buildPlanUrl(planToken, origin);
  return {
    name: norm.name,
    unitSystem: norm.unitSystem,
    defaultWallHeight: formatLength(norm.defaultWallHeightMm, norm.unitSystem),
    url,
    planToken,
    metrics: computeSummaryMetrics(norm),
    validation: validateProjectGeometry(norm),
    rooms: norm.rooms.map((r) => summarizeRoom(r, norm.unitSystem)),
    ...extra,
  };
}

const ROOM_SPEC_SCHEMA = {
  type: 'object',
  required: ['name', 'width', 'depth'],
  properties: {
    name: { type: 'string', description: 'Room label (e.g. "Living room", "Kitchen", "Primary suite")' },
    width: {
      oneOf: [{ type: 'string' }, { type: 'number' }],
      description: 'East-West width (X). String like "16\' 0\\"", "14.5\'", "4.2m" or number (feet for imperial, meters for metric).',
    },
    depth: {
      oneOf: [{ type: 'string' }, { type: 'number' }],
      description: 'North-South depth (Y). String like "14\' 0\\"", "3.8m" or number (feet for imperial, meters for metric).',
    },
    height: {
      oneOf: [{ type: 'string' }, { type: 'number' }],
      description: 'Wall height (Z). Defaults to plan defaultWallHeight (8\' 0").',
    },
    story: { type: 'integer', enum: [1, 2], description: 'Story number (1 or 2). Defaults to 1.' },
    baseZ: {
      oneOf: [{ type: 'string' }, { type: 'number' }],
      description: 'Floor elevation above ground. Defaults to 0 for story 1, or top of story 1 for story 2.',
    },
    x: {
      oneOf: [{ type: 'string' }, { type: 'number' }],
      description: 'Explicit X coordinate (East). Omit when using relativeTo or autoPlace.',
    },
    y: {
      oneOf: [{ type: 'string' }, { type: 'number' }],
      description: 'Explicit Y coordinate (South). Omit when using relativeTo or autoPlace.',
    },
    relativeTo: {
      type: 'object',
      description: 'Place this room flush adjacent to (or directly above) an existing room.',
      required: ['room', 'side'],
      properties: {
        room: { type: 'string', description: 'Name or ID of an existing room.' },
        side: {
          type: 'string',
          enum: ['east', 'west', 'north', 'south', 'over'],
          description: 'Side of anchor room ("over" aligns exact X/Y for 2nd-story stacking).',
        },
        align: {
          type: 'string',
          enum: ['start', 'center', 'end'],
          description: 'Edge alignment along the shared wall. Defaults to "start" (north or west edge).',
        },
        gap: {
          oneOf: [{ type: 'string' }, { type: 'number' }],
          description: 'Optional gap between rooms (defaults to 0 for flush wall-to-wall).',
        },
      },
    },
    autoPlace: {
      type: 'boolean',
      description: 'If true and the requested position overlaps, automatically snap to the nearest non-overlapping flush position.',
    },
    tint: {
      type: 'string',
      enum: ROOM_TINTS.map((t) => t.id),
      description: 'Architectural wash color.',
    },
  },
};

export const MCP_TOOLS = [
  {
    name: 'get_rules',
    description:
      'Return Footprint drafting rules: coordinate system (+X East, +Y South, +Z Up), imperial/metric unit syntax, non-overlap invariant, 2nd-story stacking, wash tints, and relative placement guide.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'build_plan',
    description:
      'Create a complete 1- or 2-story architectural floorplan in one call, validating per-story non-overlap, calculating exact net square footage & shared-wall exterior perimeter, and returning a clickable Footprint URL (https://footprint.putchapajamazon.com/#p=...) plus planToken for follow-up edits.',
    inputSchema: {
      type: 'object',
      required: ['rooms'],
      properties: {
        name: { type: 'string', description: 'Plan title (e.g. "2BR Cabin Floorplan").' },
        unitSystem: { type: 'string', enum: ['imperial', 'metric'], description: 'Defaults to "imperial".' },
        defaultWallHeight: {
          oneOf: [{ type: 'string' }, { type: 'number' }],
          description: 'Default wall height (defaults to 8\' 0" / 2.44m).',
        },
        rooms: {
          type: 'array',
          minItems: 1,
          maxItems: MAX_ROOMS,
          items: ROOM_SPEC_SCHEMA,
          description: 'Ordered list of rooms. Rooms can reference earlier rooms via relativeTo.',
        },
      },
    },
  },
  {
    name: 'inspect_plan',
    description:
      'Decode an existing Footprint planToken or share URL (https://footprint.putchapajamazon.com/#p=...) and return its rooms, calculated 1F/2F/total area, exterior perimeter, footprint bounds, and overlap validation.',
    inputSchema: {
      type: 'object',
      required: ['planToken'],
      properties: {
        planToken: { type: 'string', description: 'Opaque planToken or full Footprint URL containing #p=...' },
      },
    },
  },
  {
    name: 'add_room',
    description:
      'Add a room to an existing Footprint plan (via planToken or URL), supporting relativeTo flush placement or explicit coordinates, enforcing per-story non-overlap, and returning updated planToken, clickable URL, and metrics.',
    inputSchema: {
      type: 'object',
      required: ['planToken', 'room'],
      properties: {
        planToken: { type: 'string', description: 'Existing planToken or Footprint URL.' },
        room: ROOM_SPEC_SCHEMA,
      },
    },
  },
  {
    name: 'update_room',
    description:
      'Modify an existing room (rename, resize width/depth/height, change floor elevation, move via x/y or relativeTo, change story or tint), validating non-overlap and returning the updated planToken, URL, and metrics.',
    inputSchema: {
      type: 'object',
      required: ['planToken', 'room'],
      properties: {
        planToken: { type: 'string', description: 'Existing planToken or Footprint URL.' },
        room: { type: 'string', description: 'Target room name or ID.' },
        updates: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            width: { oneOf: [{ type: 'string' }, { type: 'number' }] },
            depth: { oneOf: [{ type: 'string' }, { type: 'number' }] },
            height: { oneOf: [{ type: 'string' }, { type: 'number' }] },
            baseZ: { oneOf: [{ type: 'string' }, { type: 'number' }] },
            story: { type: 'integer', enum: [1, 2] },
            x: { oneOf: [{ type: 'string' }, { type: 'number' }] },
            y: { oneOf: [{ type: 'string' }, { type: 'number' }] },
            relativeTo: ROOM_SPEC_SCHEMA.properties.relativeTo,
            tint: ROOM_SPEC_SCHEMA.properties.tint,
          },
        },
      },
    },
  },
  {
    name: 'remove_room',
    description:
      'Remove a room by name or ID from an existing Footprint plan and return updated planToken, URL, and recalculated area/perimeter metrics.',
    inputSchema: {
      type: 'object',
      required: ['planToken', 'room'],
      properties: {
        planToken: { type: 'string', description: 'Existing planToken or Footprint URL.' },
        room: { type: 'string', description: 'Room name or ID to remove.' },
      },
    },
  },
  {
    name: 'render_sheet',
    description:
      'Render the standalone architectural SVG drawing sheet (Plan view with perimeter dimensions + South/North & East/West upright elevations + title block) for an existing planToken or URL.',
    inputSchema: {
      type: 'object',
      required: ['planToken'],
      properties: {
        planToken: { type: 'string', description: 'Existing planToken or Footprint URL.' },
        activeStory: { type: 'integer', enum: [1, 2], description: 'Story to highlight in Plan view (defaults to 1).' },
        showElevations: { type: 'boolean', description: 'Include orthographic elevations (defaults to true).' },
        frontDirection: { type: 'string', enum: ['south', 'north'], description: 'Defaults to "south".' },
        sideDirection: { type: 'string', enum: ['east', 'west'], description: 'Defaults to "east".' },
        showPerimeterDims: { type: 'boolean', description: 'Include exterior perimeter dimension chains (defaults to true).' },
      },
    },
  },
];

export const MCP_RESOURCES = [
  {
    uri: 'footprint://rules',
    name: 'Footprint Drafting Rules',
    description: 'Coordinate system, unit parsing, non-overlap rules, relative placement, and 2nd-story stacking rules.',
    mimeType: 'text/markdown',
  },
];

export const MCP_PROMPTS = [
  {
    name: 'sketch_floorplan',
    description: 'Guide an agent to draft a valid, non-overlapping architectural floorplan in Footprint and return a live editable link.',
    arguments: [
      { name: 'brief', description: 'Plain-English description of the space (e.g. "2-bedroom 1100 sq ft cottage with kitchen, living room, bath, and mudroom").', required: true },
      { name: 'unitSystem', description: '"imperial" (default) or "metric".', required: false },
      { name: 'stories', description: '1 (default) or 2.', required: false },
    ],
  },
];

async function executeTool(name, args = {}, origin = DEFAULT_ORIGIN) {
  if (name === 'get_rules') {
    return {
      content: [{ type: 'text', text: FOOTPRINT_RULES_MARKDOWN }],
      structuredContent: {
        coordinateSystem: { x: 'East (+)', y: 'South (+)', z: 'Up (+)' },
        defaultWallHeightMm: DEFAULT_WALL_HEIGHT_MM,
        minRoomMm: MIN_DIM_MM,
        maxRooms: MAX_ROOMS,
        tints: ROOM_TINTS.map((t) => t.id),
      },
    };
  }

  if (name === 'build_plan') {
    const unitSystem = args.unitSystem === 'metric' ? 'metric' : 'imperial';
    const defaultWallHeightMm = parseDimInput(
      args.defaultWallHeight,
      unitSystem,
      DEFAULT_WALL_HEIGHT_MM
    );
    const project = {
      name: String(args.name || 'Untitled plan').trim().slice(0, 80),
      unitSystem,
      defaultWallHeightMm,
      stories: [1],
      rooms: [],
    };
    const roomSpecs = Array.isArray(args.rooms) ? args.rooms : [];
    if (roomSpecs.length === 0) {
      throw new Error('rooms array must contain at least one room');
    }
    if (roomSpecs.length > MAX_ROOMS) {
      throw new Error(`Maximum of ${MAX_ROOMS} rooms per plan`);
    }

    for (let i = 0; i < roomSpecs.length; i++) {
      const built = buildRoomFromSpec(roomSpecs[i], project, project.rooms, i);
      project.rooms.push(built);
      if (built.story === 2 && !project.stories.includes(2)) {
        project.stories = [1, 2];
        project.story2BaseZMm = getStoryBaseZ(project, 2);
      }
    }

    const payload = await formatPlanPayload(project, origin);
    return {
      content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
      structuredContent: payload,
    };
  }

  if (name === 'inspect_plan') {
    const project = await decodePlanToken(args.planToken);
    const payload = await formatPlanPayload(project, origin);
    return {
      content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
      structuredContent: payload,
    };
  }

  if (name === 'add_room') {
    const project = await decodePlanToken(args.planToken);
    if (project.rooms.length >= MAX_ROOMS) {
      throw new Error(`Plan already has the maximum of ${MAX_ROOMS} rooms`);
    }
    const built = buildRoomFromSpec(args.room || {}, project, project.rooms, project.rooms.length);
    project.rooms.push(built);
    if (built.story === 2 && !project.stories.includes(2)) {
      project.stories = [1, 2];
      project.story2BaseZMm = getStoryBaseZ(project, 2);
    }
    const payload = await formatPlanPayload(project, origin, {
      addedRoom: summarizeRoom(built, project.unitSystem),
    });
    return {
      content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
      structuredContent: payload,
    };
  }

  if (name === 'update_room') {
    const project = await decodePlanToken(args.planToken);
    const target = findRoomByRef(project.rooms, args.room);
    if (!target) {
      throw new Error(`Room "${args.room}" not found on plan`);
    }
    const u = project.unitSystem;
    const upd = args.updates || {};
    const others = project.rooms.filter((r) => r.id !== target.id);

    const nextStory = upd.story === 2 ? 2 : upd.story === 1 ? 1 : roomStory(target);
    const nextWidth = upd.width !== undefined ? parseDimInput(upd.width, u) : target.width;
    const nextDepth = upd.depth !== undefined ? parseDimInput(upd.depth, u) : target.depth;
    const nextHeight = upd.height !== undefined ? parseDimInput(upd.height, u) : target.height;
    const nextBaseZ =
      upd.baseZ !== undefined
        ? parseDimInput(upd.baseZ, u)
        : nextStory !== roomStory(target)
          ? getStoryBaseZ({ ...project, rooms: others }, nextStory)
          : target.baseZ || 0;

    if (nextWidth < MIN_DIM_MM || nextDepth < MIN_DIM_MM || nextHeight < MIN_DIM_MM) {
      throw new Error('Room width, depth, and height must each be at least 6" (152.4 mm)');
    }

    let nextX = upd.x !== undefined ? parseDimInput(upd.x, u) : target.x;
    let nextY = upd.y !== undefined ? parseDimInput(upd.y, u) : target.y;
    if (upd.relativeTo) {
      const anchor = findRoomByRef(others, upd.relativeTo.room || upd.relativeTo.roomId);
      if (!anchor) {
        throw new Error(`relativeTo anchor room "${upd.relativeTo.room || upd.relativeTo.roomId}" not found`);
      }
      ({ x: nextX, y: nextY } = resolveRelativePosition(anchor, nextWidth, nextDepth, upd.relativeTo, u));
    }

    const candidate = {
      ...target,
      name: upd.name !== undefined ? String(upd.name).trim().slice(0, 80) || target.name : target.name,
      story: nextStory,
      x: Math.round(nextX * 10) / 10,
      y: Math.round(nextY * 10) / 10,
      width: Math.round(nextWidth * 10) / 10,
      depth: Math.round(nextDepth * 10) / 10,
      height: Math.round(nextHeight * 10) / 10,
      baseZ: Math.round(Math.max(0, nextBaseZ) * 10) / 10,
      tint: upd.tint && ROOM_TINTS.some((t) => t.id === upd.tint) ? upd.tint : target.tint,
    };

    const sameStoryOthers = getStoryRooms(others, nextStory);
    const blocker = overlapsAny(candidate, sameStoryOthers);
    if (blocker) {
      const suggested = suggestFlushPosition(candidate, blocker, sameStoryOthers);
      throw new Error(
        `Updated "${candidate.name}" overlaps "${blocker.name}" on Story ${nextStory}. Suggested position: x=${formatLength(suggested.x, u)}, y=${formatLength(suggested.y, u)}.`
      );
    }

    Object.assign(target, candidate);
    if (nextStory === 2 && !project.stories.includes(2)) {
      project.stories = [1, 2];
      project.story2BaseZMm = getStoryBaseZ(project, 2);
    }

    const payload = await formatPlanPayload(project, origin, {
      updatedRoom: summarizeRoom(target, project.unitSystem),
    });
    return {
      content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
      structuredContent: payload,
    };
  }

  if (name === 'remove_room') {
    const project = await decodePlanToken(args.planToken);
    const target = findRoomByRef(project.rooms, args.room);
    if (!target) {
      throw new Error(`Room "${args.room}" not found on plan`);
    }
    project.rooms = project.rooms.filter((r) => r.id !== target.id);
    const payload = await formatPlanPayload(project, origin, {
      removedRoom: target.name,
    });
    return {
      content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
      structuredContent: payload,
    };
  }

  if (name === 'render_sheet') {
    const project = await decodePlanToken(args.planToken);
    const story2BaseZMm = hasSecondStory(project) ? getStoryBaseZ(project, 2) : null;
    const svg = buildStandaloneSheetSvg(project, {
      showElevations: args.showElevations !== false,
      frontDirection: args.frontDirection === 'north' ? 'north' : 'south',
      sideDirection: args.sideDirection === 'west' ? 'west' : 'east',
      showPerimeterDims: args.showPerimeterDims !== false,
      activeStory: args.activeStory === 2 ? 2 : 1,
      story2BaseZMm,
    });
    const planToken = await encodePlanToken(project);
    const url = buildPlanUrl(planToken, origin);
    const metrics = computeSummaryMetrics(project);
    return {
      content: [
        { type: 'text', text: JSON.stringify({ url, metrics, svgBytes: svg.length }, null, 2) },
        { type: 'text', text: svg },
      ],
      structuredContent: { url, metrics, svg },
    };
  }

  throw Object.assign(new Error(`Unknown tool "${name}"`), { code: -32601 });
}

function jsonRpcError(id, code, message, data) {
  return {
    jsonrpc: '2.0',
    id: id ?? null,
    error: { code, message, ...(data !== undefined ? { data } : {}) },
  };
}

/**
 * Handle a single JSON-RPC 2.0 MCP message.
 * Returns `null` for notifications (caller responds with HTTP 202).
 */
export async function handleMcpMessage(msg, { origin = DEFAULT_ORIGIN } = {}) {
  if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return jsonRpcError(msg?.id, -32600, 'Invalid JSON-RPC 2.0 request');
  }

  const { id, method, params } = msg;
  const isNotification = id === undefined;

  if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
    return null;
  }

  if (method === 'initialize') {
    const reqVersion = params?.protocolVersion;
    const protocolVersion = MCP_PROTOCOL_VERSIONS.includes(reqVersion)
      ? reqVersion
      : MCP_PROTOCOL_VERSIONS[0];
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion,
        capabilities: {
          tools: {},
          resources: {},
          prompts: {},
        },
        serverInfo: {
          name: 'footprint-mcp',
          title: 'Footprint Architectural Floorplan Sketcher',
          version: '1.0.0',
        },
        instructions:
          'Footprint draws non-overlapping rectangular floorplans with synced elevations. Call get_rules (or read footprint://rules) for geometry rules, then use build_plan with relativeTo placement (east/west/north/south/over) to generate a valid plan and return the clickable Footprint URL to the user.',
      },
    };
  }

  if (method === 'ping') {
    return { jsonrpc: '2.0', id, result: {} };
  }

  if (method === 'tools/list') {
    return { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } };
  }

  if (method === 'tools/call') {
    const toolName = params?.name;
    const toolArgs = params?.arguments || {};
    try {
      const result = await executeTool(toolName, toolArgs, origin);
      return { jsonrpc: '2.0', id, result };
    } catch (err) {
      if (err?.code === -32601) {
        return jsonRpcError(id, -32601, err.message);
      }
      // Tool-level domain errors (like overlap conflicts) return isError: true per MCP spec
      return {
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{ type: 'text', text: err.message }],
          ...(err.conflict ? { structuredContent: { error: err.message, conflict: err.conflict } } : {}),
        },
      };
    }
  }

  if (method === 'resources/list') {
    return { jsonrpc: '2.0', id, result: { resources: MCP_RESOURCES } };
  }

  if (method === 'resources/read') {
    const uri = params?.uri;
    if (uri === 'footprint://rules') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          contents: [
            {
              uri: 'footprint://rules',
              mimeType: 'text/markdown',
              text: FOOTPRINT_RULES_MARKDOWN,
            },
          ],
        },
      };
    }
    return jsonRpcError(id, -32002, `Resource not found: ${uri}`);
  }

  if (method === 'prompts/list') {
    return { jsonrpc: '2.0', id, result: { prompts: MCP_PROMPTS } };
  }

  if (method === 'prompts/get') {
    if (params?.name === 'sketch_floorplan') {
      const brief = params?.arguments?.brief || 'A compact studio apartment with living room, kitchen, bedroom, and bath';
      const unitSystem = params?.arguments?.unitSystem === 'metric' ? 'metric' : 'imperial';
      const stories = Number(params?.arguments?.stories) === 2 ? 2 : 1;
      return {
        jsonrpc: '2.0',
        id,
        result: {
          description: 'Draft a non-overlapping architectural floorplan using Footprint MCP tools.',
          messages: [
            {
              role: 'user',
              content: {
                type: 'text',
                text: `Design a functional ${stories}-story floorplan in ${unitSystem} units for: ${brief}.\n\nSteps:\n1. Follow Footprint rules (+X East, +Y South, +Z Up, flush wall-to-wall rooms, zero overlap per story, 8' default walls).\n2. Call build_plan using relativeTo placement (east/west/north/south/over) so shared walls align cleanly.\n3. Verify total area, exterior perimeter, and zero conflicts, then share the clickable Footprint URL with the user.`,
              },
            },
          ],
        },
      };
    }
    return jsonRpcError(id, -32602, `Unknown prompt: ${params?.name}`);
  }

  if (isNotification) return null;
  return jsonRpcError(id, -32601, `Method not found: ${method}`);
}

export function getDiscoveryInfo(origin = DEFAULT_ORIGIN) {
  const endpoint = `${String(origin).replace(/\/+$/, '')}/mcp`;
  return {
    name: 'footprint-mcp',
    title: 'Footprint Architectural Floorplan Sketcher (Stateless MCP)',
    version: '1.0.0',
    transport: 'streamable-http',
    auth: 'none',
    endpoint,
    protocolVersions: MCP_PROTOCOL_VERSIONS,
    clientConfigExample: {
      mcpServers: {
        footprint: {
          url: endpoint,
        },
      },
    },
    tools: MCP_TOOLS.map((t) => ({ name: t.name, description: t.description })),
    resources: MCP_RESOURCES,
    prompts: MCP_PROMPTS.map((p) => ({ name: p.name, description: p.description })),
  };
}
