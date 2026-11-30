/**
 * savedExports.js — Saved exports library (local) + shared-export helpers.
 *
 * Every successful export is recorded here so it can be reopened and edited
 * later. Records live in IndexedDB (project snapshots can be large — never
 * localStorage). All pure helpers are node-testable; only the IndexedDB
 * wrapper touches the browser.
 */

export const SAVED_EXPORTS_DB_NAME = 'medscope-saved-exports';
export const SAVED_EXPORTS_STORE = 'exports';
export const SAVED_EXPORTS_DB_VERSION = 1;

// Firestore documents cap at 1 MiB; stay safely below it for public shares.
export const MAX_SHARED_PROJECT_BYTES = 900000;

export const EXPORT_VISIBILITIES = ['local', 'public'];

export function newExportId() {
  try {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  } catch (e) { /* fall through */ }
  return `exp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Human-readable scope label for a record, e.g. "Section 1 • Week 2",
 * "Section 1 • All weeks", "Week 2 • All sections", "Complete module".
 */
export function describeScope(scope, section, week, schedule) {
  const secId = section?.id ?? '?';
  const weekNum = week?.n ?? '?';
  if (scope === 'section_all_weeks') return `Section ${secId} • All weeks`;
  if (scope === 'week_all_sections') return `Week ${weekNum} • All sections`;
  if (scope === 'all') {
    const weeks = schedule?.weeks?.length || '?';
    const sections = schedule?.sections?.length || '?';
    return `Complete module • ${sections} sections × ${weeks} weeks`;
  }
  return `Section ${secId} • Week ${weekNum}`;
}

/**
 * Build a saved-export record from a finished export. `project` is the full
 * project snapshot (the same JSON as the _EDIT-FILE.json).
 */
export function buildSavedExportRecord({
  name,
  format,
  scopeLabel,
  pageCount = 1,
  project,
  projectFilename,
  visibility = 'local'
}) {
  if (!name || typeof name !== 'string') throw new Error('Saved export needs a name');
  if (!['pdf', 'jpg', 'png', 'canva'].includes(format)) throw new Error(`Unknown export format: ${format}`);
  if (!EXPORT_VISIBILITIES.includes(visibility)) throw new Error(`Unknown visibility: ${visibility}`);
  if (!project || typeof project !== 'object' || !Array.isArray(project.weeks)) {
    throw new Error('Saved export needs a project snapshot with weeks');
  }
  const now = Date.now();
  const projectJson = JSON.stringify(project);
  return {
    id: newExportId(),
    name,
    format,
    scope: scopeLabel || '',
    pageCount: Math.max(1, pageCount | 0),
    filename: name,
    projectFilename: projectFilename || name,
    project,
    projectSize: projectJson.length,
    visibility,
    sharedId: null,
    createdAt: now,
    updatedAt: now
  };
}

export function validateSavedExport(record) {
  if (!record || typeof record !== 'object') return false;
  if (!record.id || typeof record.id !== 'string') return false;
  if (!record.name || typeof record.name !== 'string') return false;
  if (!['pdf', 'jpg', 'png', 'canva'].includes(record.format)) return false;
  if (!EXPORT_VISIBILITIES.includes(record.visibility)) return false;
  if (!record.project || typeof record.project !== 'object') return false;
  if (!Array.isArray(record.project.weeks)) return false;
  if (typeof record.createdAt !== 'number') return false;
  return true;
}

/**
 * Split a stored project snapshot (buildProjectFileData shape: flat
 * { module, sections, subjects, sessionTypes, weeks, settings,
 * verifications, theme }) back into { schedule, theme } for the editor.
 * Returns null when the snapshot is not a usable timetable.
 */
export function reconstructSchedule(project) {
  if (!project || typeof project !== 'object') return null;
  if (!Array.isArray(project.weeks) || !project.module) return null;
  const { theme, ...rest } = project;
  const schedule = {
    module: rest.module || {},
    sections: Array.isArray(rest.sections) ? rest.sections : [],
    subjects: Array.isArray(rest.subjects) ? rest.subjects : [],
    sessionTypes: Array.isArray(rest.sessionTypes) ? rest.sessionTypes : [],
    weeks: rest.weeks,
    settings: rest.settings || {},
    verifications: rest.verifications || {}
  };
  return { schedule, theme: theme || null };
}

export function formatSavedExportDate(ts) {
  try {
    const d = new Date(ts);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch (e) {
    return '';
  }
}

export function sharedProjectTooLarge(project) {
  try {
    return JSON.stringify(project).length > MAX_SHARED_PROJECT_BYTES;
  } catch (e) {
    return true;
  }
}

// ---------------------------------------------------------------------------
// IndexedDB wrapper (raw IndexedDB, promise-wrapped, no dependency).
// Every function accepts an optional `idbFactory` (defaults to the global
// indexedDB) so node tests can inject an in-memory fake.
// ---------------------------------------------------------------------------

function getIndexedDb(idbFactory) {
  const factory = idbFactory || (typeof indexedDB !== 'undefined' ? indexedDB : null);
  if (!factory) throw new Error('IndexedDB is not available in this browser');
  return factory;
}

function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB request failed'));
  });
}

export function openExportsDb(idbFactory) {
  const factory = getIndexedDb(idbFactory);
  return new Promise((resolve, reject) => {
    const request = factory.open(SAVED_EXPORTS_DB_NAME, SAVED_EXPORTS_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SAVED_EXPORTS_STORE)) {
        const store = db.createObjectStore(SAVED_EXPORTS_STORE, { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Failed to open saved-exports database'));
  });
}

function withStore(db, mode, fn) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SAVED_EXPORTS_STORE, mode);
    const store = tx.objectStore(SAVED_EXPORTS_STORE);
    let result;
    try {
      result = fn(store);
    } catch (e) {
      reject(e);
      return;
    }
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

export async function saveSavedExport(record, idbFactory) {
  if (!validateSavedExport(record)) throw new Error('Invalid saved-export record');
  const db = await openExportsDb(idbFactory);
  try {
    await withStore(db, 'readwrite', (store) => requestToPromise(store.put(record)));
  } finally {
    try { db.close(); } catch (e) {}
  }
  return record;
}

export async function listSavedExports(idbFactory) {
  const db = await openExportsDb(idbFactory);
  try {
    const all = await withStore(db, 'readonly', (store) => requestToPromise(store.getAll()));
    return (Array.isArray(all) ? all : [])
      .filter(validateSavedExport)
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  } finally {
    try { db.close(); } catch (e) {}
  }
}

export async function getSavedExport(id, idbFactory) {
  const db = await openExportsDb(idbFactory);
  try {
    const record = await withStore(db, 'readonly', (store) => requestToPromise(store.get(id)));
    return record && validateSavedExport(record) ? record : null;
  } finally {
    try { db.close(); } catch (e) {}
  }
}

export async function deleteSavedExport(id, idbFactory) {
  const db = await openExportsDb(idbFactory);
  try {
    await withStore(db, 'readwrite', (store) => requestToPromise(store.delete(id)));
  } finally {
    try { db.close(); } catch (e) {}
  }
}
