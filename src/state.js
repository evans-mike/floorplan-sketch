import { DEFAULT_WALL_HEIGHT_MM, feetToMm } from './units.js';

export const ROOM_TINTS = [
  { id: 'slate', label: 'Slate wash', fill: '#E3EDF6', stroke: '#1B5E9E' },
  { id: 'sage', label: 'Sage wash', fill: '#E4EFEA', stroke: '#2B6E57' },
  { id: 'ochre', label: 'Sand wash', fill: '#F4EDE0', stroke: '#8C6229' },
  { id: 'mist', label: 'Cool mist', fill: '#EAEFF4', stroke: '#425568' },
  { id: 'rose', label: 'Clay tint', fill: '#F3E7E5', stroke: '#96473E' },
  { id: 'indigo', label: 'Blueprint', fill: '#E4E8F5', stroke: '#364A8C' },
];

export function generateId(prefix = 'r') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function createStarterProject() {
  return {
    id: generateId('plan'),
    name: 'Studio floorplan',
    unitSystem: 'imperial',
    defaultWallHeightMm: DEFAULT_WALL_HEIGHT_MM,
    updatedAt: Date.now(),
    rooms: [
      {
        id: generateId('room'),
        name: 'Living room',
        x: 0,
        y: 0,
        width: feetToMm(16),
        depth: feetToMm(14),
        height: feetToMm(9), // Slightly taller vaulted living space so elevations look expressive right away!
        baseZ: 0,
        tint: 'slate',
      },
      {
        id: generateId('room'),
        name: 'Kitchen',
        x: feetToMm(16),
        y: 0,
        width: feetToMm(12),
        depth: feetToMm(10),
        height: feetToMm(8),
        baseZ: 0,
        tint: 'ochre',
      },
      {
        id: generateId('room'),
        name: 'Bedroom',
        x: 0,
        y: feetToMm(14),
        width: feetToMm(12),
        depth: feetToMm(12),
        height: feetToMm(8),
        baseZ: 0,
        tint: 'sage',
      },
      {
        id: generateId('room'),
        name: 'Bath',
        x: feetToMm(12),
        y: feetToMm(14),
        width: feetToMm(8),
        depth: feetToMm(8),
        height: feetToMm(8),
        baseZ: 0,
        tint: 'mist',
      },
    ],
  };
}

export function createBlankProject(name = 'Untitled plan', unitSystem = 'imperial') {
  return {
    id: generateId('plan'),
    name,
    unitSystem,
    defaultWallHeightMm: DEFAULT_WALL_HEIGHT_MM,
    updatedAt: Date.now(),
    rooms: [],
  };
}

export function getTint(tintId) {
  return ROOM_TINTS.find((t) => t.id === tintId) || ROOM_TINTS[0];
}

export function computeBounds(rooms) {
  if (!rooms || rooms.length === 0) {
    return {
      minX: 0,
      maxX: feetToMm(28),
      minY: 0,
      maxY: feetToMm(24),
      minZ: 0,
      maxZ: feetToMm(10),
      width: feetToMm(28),
      depth: feetToMm(24),
      height: feetToMm(10),
      empty: true,
    };
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = 0;
  let maxZ = feetToMm(8);

  for (const r of rooms) {
    minX = Math.min(minX, r.x);
    maxX = Math.max(maxX, r.x + r.width);
    minY = Math.min(minY, r.y);
    maxY = Math.max(maxY, r.y + r.depth);
    minZ = Math.min(minZ, r.baseZ || 0);
    maxZ = Math.max(maxZ, (r.baseZ || 0) + r.height);
  }

  return {
    minX,
    maxX,
    minY,
    maxY,
    minZ,
    maxZ,
    width: Math.max(1, maxX - minX),
    depth: Math.max(1, maxY - minY),
    height: Math.max(1, maxZ - minZ),
    empty: false,
  };
}

export class HistoryStack {
  constructor(limit = 60) {
    this.limit = limit;
    this.past = [];
    this.future = [];
  }

  reset() {
    this.past = [];
    this.future = [];
  }

  push(roomsSnapshot) {
    this.past.push(structuredClone(roomsSnapshot));
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
  }

  undo(currentRooms) {
    if (this.past.length === 0) return null;
    this.future.push(structuredClone(currentRooms));
    return this.past.pop();
  }

  redo(currentRooms) {
    if (this.future.length === 0) return null;
    this.past.push(structuredClone(currentRooms));
    return this.future.pop();
  }

  get canUndo() {
    return this.past.length > 0;
  }

  get canRedo() {
    return this.future.length > 0;
  }
}
