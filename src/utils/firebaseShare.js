/**
 * firebaseShare.js — Public sharing via Firebase Firestore (Spark free tier,
 * anonymous auth), using plain fetch against the Firebase REST APIs.
 *
 * No Firebase SDK dependency: the app is a static site, and the REST calls
 * below (Identity Toolkit for anonymous sign-in + Firestore documents) cover
 * everything public sharing needs. Every function that touches the network
 * takes an injectable `fetchFn` so node tests can drive it with a mock.
 *
 * Config resolution order:
 *   1. localStorage `medscope_firebase_config` (pasted in the Saved exports
 *      settings — works on this device only, good for trying it out).
 *   2. Bundled `src/config/firebase.js` (imported with import.meta.glob so
 *      the build still succeeds when the file does not exist). This is the
 *      one that makes public links work for OTHER people too — add the file
 *      from `firebase.example.js` and redeploy. See docs/firebase-sharing-setup.md.
 *
 * The Firebase web apiKey is not a secret (it only identifies the project);
 * the data is protected by Firestore security rules, not by the key.
 */

export const FIRESTORE_COLLECTION = 'sharedExports';
export const FIREBASE_CONFIG_KEY = 'medscope_firebase_config';
export const FIREBASE_SETUP_DOC = 'docs/firebase-sharing-setup.md';

export function parseFirebaseConfig(input) {
  if (!input) return null;
  let obj = input;
  if (typeof input === 'string') {
    try {
      obj = JSON.parse(input);
    } catch (e) {
      return null;
    }
  }
  if (!obj || typeof obj !== 'object') return null;
  const apiKey = typeof obj.apiKey === 'string' ? obj.apiKey.trim() : '';
  const projectId = typeof obj.projectId === 'string' ? obj.projectId.trim() : '';
  if (!apiKey || !projectId) return null;
  return { apiKey, projectId };
}

export function saveFirebaseConfigLocal(config) {
  const parsed = parseFirebaseConfig(config);
  if (!parsed) throw new Error('Invalid Firebase config — need apiKey and projectId');
  try {
    localStorage.setItem(FIREBASE_CONFIG_KEY, JSON.stringify(parsed));
  } catch (e) {
    throw new Error('Could not save Firebase config in this browser');
  }
  return parsed;
}

export function clearFirebaseConfigLocal() {
  try {
    localStorage.removeItem(FIREBASE_CONFIG_KEY);
  } catch (e) {}
}

export function loadFirebaseConfigLocal() {
  try {
    return parseFirebaseConfig(localStorage.getItem(FIREBASE_CONFIG_KEY));
  } catch (e) {
    return null;
  }
}

// Bundled config (src/config/firebase.js). The glob is evaluated lazily
// inside loadBundledFirebaseConfig so the module stays importable in plain
// node (tests): import.meta.glob is Vite-only — in node the call throws and
// is caught below. In Vite the call is transformed at build time and returns
// {} when the file does not exist yet, so the build stays green.
export async function loadBundledFirebaseConfig() {
  try {
    const modules = import.meta.glob('../config/firebase.js');
    const loader = modules['../config/firebase.js'];
    if (!loader) return null;
    const mod = await loader();
    return parseFirebaseConfig(mod.default || mod.FIREBASE_CONFIG || mod);
  } catch (e) {
    return null;
  }
}

export async function loadFirebaseConfig() {
  return loadFirebaseConfigLocal() || (await loadBundledFirebaseConfig());
}

export function isFirebaseConfigured(config) {
  return !!parseFirebaseConfig(config);
}

// ---------------------------------------------------------------------------
// Firestore value conversion (plain JSON <-> Firestore REST value format).
// integerValue must be a string in the REST API.
// ---------------------------------------------------------------------------

export function jsonToFirestoreValue(value) {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') {
    if (Number.isInteger(value)) return { integerValue: String(value) };
    return { doubleValue: value };
  }
  if (typeof value === 'string') return { stringValue: value };
  if (Array.isArray(value)) {
    if (value.length === 0) return { arrayValue: {} };
    return { arrayValue: { values: value.map(jsonToFirestoreValue) } };
  }
  if (typeof value === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(value)) {
      fields[k] = jsonToFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(value) };
}

export function firestoreValueToJson(value) {
  if (!value || typeof value !== 'object') return value;
  if ('nullValue' in value) return null;
  if ('booleanValue' in value) return value.booleanValue;
  if ('integerValue' in value) return parseInt(value.integerValue, 10);
  if ('doubleValue' in value) return value.doubleValue;
  if ('stringValue' in value) return value.stringValue;
  if ('timestampValue' in value) return value.timestampValue;
  if ('arrayValue' in value) {
    const values = value.arrayValue.values || [];
    return values.map(firestoreValueToJson);
  }
  if ('mapValue' in value) {
    const out = {};
    for (const [k, v] of Object.entries(value.mapValue.fields || {})) {
      out[k] = firestoreValueToJson(v);
    }
    return out;
  }
  return value;
}

export function firestoreFieldsToJson(fields) {
  const out = {};
  for (const [k, v] of Object.entries(fields || {})) {
    out[k] = firestoreValueToJson(v);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Share links: app URL + #/shared/<id>
// ---------------------------------------------------------------------------

export function buildShareUrl(sharedId) {
  if (typeof window === 'undefined' || !window.location) return `#/shared/${sharedId}`;
  return `${window.location.origin}${window.location.pathname}#/shared/${sharedId}`;
}

export function parseSharedHash(hash) {
  if (typeof hash !== 'string') return null;
  const m = hash.match(/^#\/shared\/([A-Za-z0-9_-]+)$/);
  return m ? m[1] : null;
}

// ---------------------------------------------------------------------------
// Firestore REST calls. `fetchFn` defaults to the global fetch.
// ---------------------------------------------------------------------------

const FIRESTORE_BASE = 'https://firestore.googleapis.com/v1';
const IDENTITY_BASE = 'https://identitytoolkit.googleapis.com/v1';

async function restJson(fetchFn, url, options) {
  const res = await fetchFn(url, options);
  let body = null;
  try {
    body = await res.json();
  } catch (e) { /* non-JSON error body */ }
  if (!res.ok) {
    const msg = body?.error?.message || `Request failed (${res.status})`;
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  return body;
}

/** Anonymous sign-in (Identity Toolkit). Returns { idToken, localId }. */
export async function getAnonymousIdToken(fetchFn, config) {
  const cfg = parseFirebaseConfig(config);
  if (!cfg) throw new Error('Firebase is not configured');
  const body = await restJson(
    fetchFn,
    `${IDENTITY_BASE}/accounts:signUp?key=${encodeURIComponent(cfg.apiKey)}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ returnSecureToken: true }) }
  );
  if (!body.idToken) throw new Error('Anonymous sign-in failed');
  return { idToken: body.idToken, localId: body.localId || null };
}

function sharedDocFields(record) {
  return {
    name: { stringValue: record.name },
    format: { stringValue: record.format },
    scope: { stringValue: record.scope || '' },
    project: jsonToFirestoreValue(record.project),
    createdAt: { stringValue: new Date(record.createdAt || Date.now()).toISOString() },
    updatedAt: { stringValue: new Date(record.updatedAt || Date.now()).toISOString() }
  };
}

function docNameToId(name) {
  if (!name) return null;
  const parts = String(name).split('/');
  return parts[parts.length - 1] || null;
}

/** Create a public document for a saved export. Returns { id }. */
export async function createSharedExport(fetchFn, config, record, idToken) {
  const cfg = parseFirebaseConfig(config);
  if (!cfg) throw new Error('Firebase is not configured');
  const token = idToken || (await getAnonymousIdToken(fetchFn, cfg)).idToken;
  const body = await restJson(
    fetchFn,
    `${FIRESTORE_BASE}/projects/${encodeURIComponent(cfg.projectId)}/databases/(default)/documents/${FIRESTORE_COLLECTION}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ fields: sharedDocFields(record) })
    }
  );
  const id = docNameToId(body.name);
  if (!id) throw new Error('Could not create shared export');
  return { id };
}

/** Fetch a public document by id. Returns null when it does not exist. */
export async function getSharedExport(fetchFn, config, id) {
  const cfg = parseFirebaseConfig(config);
  if (!cfg) throw new Error('Firebase is not configured');
  let body;
  try {
    body = await restJson(
      fetchFn,
      `${FIRESTORE_BASE}/projects/${encodeURIComponent(cfg.projectId)}/databases/(default)/documents/${FIRESTORE_COLLECTION}/${encodeURIComponent(id)}`,
      { method: 'GET' }
    );
  } catch (err) {
    if (err.status === 404) return null;
    throw err;
  }
  const data = firestoreFieldsToJson(body.fields);
  if (!data.project) return null;
  return {
    id,
    name: data.name || 'Shared timetable',
    format: data.format || 'pdf',
    scope: data.scope || '',
    project: data.project,
    createdAt: data.createdAt || null,
    updatedAt: data.updatedAt || null
  };
}

/** Update the project + updatedAt of a public document (shared editing). */
export async function updateSharedExport(fetchFn, config, id, project, idToken) {
  const cfg = parseFirebaseConfig(config);
  if (!cfg) throw new Error('Firebase is not configured');
  const token = idToken || (await getAnonymousIdToken(fetchFn, cfg)).idToken;
  const fields = {
    project: jsonToFirestoreValue(project),
    updatedAt: { stringValue: new Date().toISOString() }
  };
  await restJson(
    fetchFn,
    `${FIRESTORE_BASE}/projects/${encodeURIComponent(cfg.projectId)}/databases/(default)/documents/${FIRESTORE_COLLECTION}/${encodeURIComponent(id)}?updateMask.fieldPaths=project&updateMask.fieldPaths=updatedAt`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ fields })
    }
  );
  return true;
}
