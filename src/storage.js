// LocalStorage persistence storing both editable project geometry and rendered SVG sheets.
import { createStarterProject } from './state.js';

const KEY_INDEX = 'footprint:v1:index';
const KEY_ACTIVE = 'footprint:v1:activeId';
const KEY_PROJECT_PREFIX = 'footprint:v1:project:';
const KEY_SVG_PREFIX = 'footprint:v1:svg:';

function safeGet(key) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key, val) {
  try {
    window.localStorage.setItem(key, val);
    return true;
  } catch {
    return false;
  }
}

function safeRemove(key) {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

export function listProjects() {
  const raw = safeGet(KEY_INDEX);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function loadProject(id) {
  const raw = safeGet(KEY_PROJECT_PREFIX + id);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function loadProjectSvg(id) {
  return safeGet(KEY_SVG_PREFIX + id);
}

export function saveProject(project, renderedSvg = null) {
  project.updatedAt = Date.now();
  const projectSaved = safeSet(KEY_PROJECT_PREFIX + project.id, JSON.stringify(project));
  let svgSaved = true;
  if (renderedSvg) {
    svgSaved = safeSet(KEY_SVG_PREFIX + project.id, renderedSvg);
  }

  const index = listProjects().filter((item) => item.id !== project.id);
  index.unshift({
    id: project.id,
    name: project.name,
    roomCount: (project.rooms || []).length,
    unitSystem: project.unitSystem || 'imperial',
    updatedAt: project.updatedAt,
  });
  const indexSaved = safeSet(KEY_INDEX, JSON.stringify(index));
  safeSet(KEY_ACTIVE, project.id);
  return { ok: projectSaved && indexSaved, svgSaved };
}

export function deleteProject(id) {
  safeRemove(KEY_PROJECT_PREFIX + id);
  safeRemove(KEY_SVG_PREFIX + id);
  const index = listProjects().filter((item) => item.id !== id);
  safeSet(KEY_INDEX, JSON.stringify(index));
  return index;
}

export function getActiveProjectId() {
  return safeGet(KEY_ACTIVE);
}

export function setActiveProjectId(id) {
  safeSet(KEY_ACTIVE, id);
}

export function loadInitialProject() {
  const activeId = getActiveProjectId();
  if (activeId) {
    const existing = loadProject(activeId);
    if (existing) return existing;
  }
  const index = listProjects();
  if (index.length > 0) {
    const first = loadProject(index[0].id);
    if (first) return first;
  }
  const starter = createStarterProject();
  saveProject(starter);
  return starter;
}

export function getStorageSummary() {
  let bytes = 0;
  let svgCount = 0;
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith('footprint:v1:')) {
        const v = window.localStorage.getItem(k) || '';
        bytes += (k.length + v.length) * 2;
        if (k.startsWith(KEY_SVG_PREFIX)) svgCount++;
      }
    }
  } catch {
    // ignore
  }
  return {
    kb: Math.max(1, Math.round(bytes / 1024)),
    svgCount,
  };
}
