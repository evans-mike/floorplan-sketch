// Stateless, URL-safe deflate-raw + base64url codec for sharing & agent-driving Footprint plans.
// Works identically in modern browsers and Node.js (uses standard Web CompressionStream APIs).
import { DEFAULT_WALL_HEIGHT_MM } from './units.js';
import { ROOM_TINTS, generateId, roomStory } from './state.js';

export const MAX_TOKEN_CHARS = 32768;
export const MAX_DECODED_BYTES = 65536;
export const MAX_ROOMS = 100;
export const MIN_DIM_MM = 152.4; // 6"
export const MAX_DIM_MM = 300000; // ~984 ft
export const MAX_COORD_MM = 1000000;

const VALID_TINTS = new Set(ROOM_TINTS.map((t) => t.id));

function bytesToBase64Url(bytes) {
  let base64;
  if (typeof Buffer !== 'undefined') {
    base64 = Buffer.from(bytes).toString('base64');
  } else {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) {
      bin += String.fromCharCode(bytes[i]);
    }
    base64 = btoa(bin);
  }
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(str) {
  const cleaned = String(str || '').trim();
  if (!cleaned || cleaned.length > MAX_TOKEN_CHARS) {
    throw new Error('Plan token is empty or exceeds maximum allowed size');
  }
  if (!/^[A-Za-z0-9_-]+$/.test(cleaned)) {
    throw new Error('Plan token contains invalid base64url characters');
  }
  const padded = cleaned.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (cleaned.length % 4)) % 4);
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(padded, 'base64'));
  }
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

async function readStreamWithLimit(stream, maxBytes) {
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error('Decoded plan exceeds maximum allowed byte size');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function deflateRaw(bytes) {
  const cs = new CompressionStream('deflate-raw');
  const writer = cs.writable.getWriter();
  writer.write(bytes);
  writer.close();
  return readStreamWithLimit(cs.readable, MAX_DECODED_BYTES);
}

async function inflateRaw(bytes) {
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  writer.write(bytes);
  writer.close();
  return readStreamWithLimit(ds.readable, MAX_DECODED_BYTES);
}

function roundMm(val) {
  return Math.round(Number(val) * 10) / 10;
}

function clampNum(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function sanitizeString(val, fallback, maxLen = 80) {
  const s = typeof val === 'string' ? val.trim() : '';
  return (s || fallback).slice(0, maxLen);
}

export function normalizeProject(raw, { preserveIds = false } = {}) {
  const unitSystem = raw?.unitSystem === 'metric' ? 'metric' : 'imperial';
  const defaultWallHeightMm = roundMm(
    clampNum(raw?.defaultWallHeightMm, MIN_DIM_MM, 50000, DEFAULT_WALL_HEIGHT_MM)
  );
  const rawRooms = Array.isArray(raw?.rooms) ? raw.rooms : [];
  if (rawRooms.length > MAX_ROOMS) {
    throw new Error(`Plan exceeds maximum of ${MAX_ROOMS} rooms`);
  }

  const rooms = rawRooms.map((r, idx) => {
    const story = roomStory(r);
    const tint = VALID_TINTS.has(r?.tint) ? r.tint : ROOM_TINTS[idx % ROOM_TINTS.length].id;
    const id =
      preserveIds && typeof r?.id === 'string' && r.id.trim()
        ? r.id.trim().slice(0, 48)
        : `room_${idx + 1}`;
    return {
      id,
      name: sanitizeString(r?.name, `Room ${idx + 1}`),
      story,
      x: roundMm(clampNum(r?.x, -MAX_COORD_MM, MAX_COORD_MM, 0)),
      y: roundMm(clampNum(r?.y, -MAX_COORD_MM, MAX_COORD_MM, 0)),
      width: roundMm(clampNum(r?.width, MIN_DIM_MM, MAX_DIM_MM, 3048)),
      depth: roundMm(clampNum(r?.depth, MIN_DIM_MM, MAX_DIM_MM, 3048)),
      height: roundMm(clampNum(r?.height, MIN_DIM_MM, 50000, defaultWallHeightMm)),
      baseZ: roundMm(clampNum(r?.baseZ, 0, 100000, 0)),
      tint,
    };
  });

  const has2 =
    (Array.isArray(raw?.stories) && raw.stories.includes(2)) || rooms.some((r) => r.story === 2);

  const project = {
    id:
      preserveIds && typeof raw?.id === 'string' && raw.id.trim()
        ? raw.id.trim().slice(0, 64)
        : generateId('plan'),
    name: sanitizeString(raw?.name, 'Untitled plan'),
    unitSystem,
    defaultWallHeightMm,
    stories: has2 ? [1, 2] : [1],
    updatedAt: Date.now(),
    rooms,
  };

  if (Number.isFinite(raw?.story2BaseZMm) && raw.story2BaseZMm > 0) {
    project.story2BaseZMm = roundMm(clampNum(raw.story2BaseZMm, MIN_DIM_MM, 100000, defaultWallHeightMm));
  }

  return project;
}

/**
 * Encode a Footprint project into a compact URL-safe token (deflate-raw + base64url).
 */
export async function encodePlanToken(project) {
  const norm = normalizeProject(project, { preserveIds: true });
  const compact = {
    v: 1,
    n: norm.name,
    u: norm.unitSystem === 'metric' ? 'm' : 'i',
    wh: norm.defaultWallHeightMm,
    ...(norm.stories.includes(2) ? { s2: 1 } : {}),
    ...(norm.story2BaseZMm ? { s2z: norm.story2BaseZMm } : {}),
    r: norm.rooms.map((rm) => [
      rm.name,
      rm.story,
      rm.x,
      rm.y,
      rm.width,
      rm.depth,
      rm.height,
      rm.baseZ,
      rm.tint,
    ]),
  };
  const jsonBytes = new TextEncoder().encode(JSON.stringify(compact));
  const compressed = await deflateRaw(jsonBytes);
  return bytesToBase64Url(compressed);
}

/**
 * Extract a planToken from either a raw token string or a full URL / hash containing `#p=...`.
 */
export function extractPlanToken(tokenOrUrl) {
  const raw = String(tokenOrUrl || '').trim();
  if (!raw) throw new Error('Missing planToken or plan URL');
  const hashMatch = raw.match(/(?:^|[#&?])p=([A-Za-z0-9_-]+)/);
  if (hashMatch) return hashMatch[1];
  return raw;
}

/**
 * Decode a compact planToken (or URL containing `#p=...`) into a normalized Footprint project.
 */
export async function decodePlanToken(tokenOrUrl) {
  const token = extractPlanToken(tokenOrUrl);
  const compressed = base64UrlToBytes(token);
  const jsonBytes = await inflateRaw(compressed);
  const parsed = JSON.parse(new TextDecoder().decode(jsonBytes));

  if (!parsed || parsed.v !== 1 || !Array.isArray(parsed.r)) {
    throw new Error('Unsupported or malformed Footprint plan token');
  }
  if (parsed.r.length > MAX_ROOMS) {
    throw new Error(`Plan exceeds maximum of ${MAX_ROOMS} rooms`);
  }

  const rooms = parsed.r.map((tuple, idx) => {
    if (!Array.isArray(tuple) || tuple.length < 7) {
      throw new Error(`Malformed room entry at index ${idx}`);
    }
    return {
      id: `room_${idx + 1}`,
      name: tuple[0],
      story: tuple[1] === 2 ? 2 : 1,
      x: tuple[2],
      y: tuple[3],
      width: tuple[4],
      depth: tuple[5],
      height: tuple[6],
      baseZ: tuple[7] ?? 0,
      tint: tuple[8] ?? ROOM_TINTS[idx % ROOM_TINTS.length].id,
    };
  });

  return normalizeProject(
    {
      name: parsed.n,
      unitSystem: parsed.u === 'm' ? 'metric' : 'imperial',
      defaultWallHeightMm: parsed.wh,
      stories: parsed.s2 ? [1, 2] : [1],
      story2BaseZMm: parsed.s2z,
      rooms,
    },
    { preserveIds: true }
  );
}

export function buildPlanUrl(token, origin = 'https://footprint.putchapajamazon.com') {
  const base = String(origin || 'https://footprint.putchapajamazon.com').replace(/\/+$/, '');
  return `${base}/#p=${token}`;
}
