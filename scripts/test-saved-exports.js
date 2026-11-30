import assert from 'node:assert';
import {
  describeScope,
  buildSavedExportRecord,
  validateSavedExport,
  reconstructSchedule,
  formatSavedExportDate,
  sharedProjectTooLarge,
  saveSavedExport,
  listSavedExports,
  getSavedExport,
  deleteSavedExport
} from '../src/utils/savedExports.js';
import {
  parseFirebaseConfig,
  jsonToFirestoreValue,
  firestoreValueToJson,
  buildShareUrl,
  parseSharedHash,
  getAnonymousIdToken,
  createSharedExport,
  getSharedExport,
  updateSharedExport
} from '../src/utils/firebaseShare.js';

// ---------------------------------------------------------------------------
// Minimal in-memory IndexedDB fake (just enough for the savedExports wrapper)
// ---------------------------------------------------------------------------

class FakeRequest {
  constructor() {
    this.onsuccess = null;
    this.onerror = null;
    this.onupgradeneeded = null;
    this.result = undefined;
    this.error = null;
  }
  _succeed(result) {
    this.result = result;
    queueMicrotask(() => { if (this.onsuccess) this.onsuccess({ target: this }); });
  }
  _fail(err) {
    this.error = err;
    queueMicrotask(() => { if (this.onerror) this.onerror({ target: this }); });
  }
}

class FakeStore {
  constructor() {
    this.map = new Map();
  }
  createIndex() {}
  put(value) {
    const req = new FakeRequest();
    try {
      this.map.set(value.id, JSON.parse(JSON.stringify(value)));
      req._succeed(value.id);
    } catch (e) { req._fail(e); }
    return req;
  }
  get(id) {
    const req = new FakeRequest();
    const v = this.map.get(id);
    req._succeed(v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
    return req;
  }
  getAll() {
    const req = new FakeRequest();
    req._succeed([...this.map.values()].map(v => JSON.parse(JSON.stringify(v))));
    return req;
  }
  delete(id) {
    const req = new FakeRequest();
    this.map.delete(id);
    req._succeed(undefined);
    return req;
  }
}

class FakeTx {
  constructor(store) {
    this._store = store;
    this.oncomplete = null;
    this.onerror = null;
    this.onabort = null;
    this.error = null;
  }
  objectStore() { return this._store; }
}

class FakeDb {
  constructor() {
    this.stores = new Map();
    this.objectStoreNames = { contains: (name) => this.stores.has(name) };
  }
  createObjectStore(name) {
    const store = new FakeStore();
    this.stores.set(name, store);
    return store;
  }
  transaction(name) {
    const tx = new FakeTx(this.stores.get(name));
    queueMicrotask(() => { if (tx.oncomplete) tx.oncomplete(); });
    return tx;
  }
  close() {}
}

const fakeIndexedDB = {
  _db: null,
  open() {
    const req = new FakeRequest();
    // One database across opens, like real IndexedDB.
    if (!this._db) this._db = new FakeDb();
    const db = this._db;
    queueMicrotask(() => {
      req.result = db;
      if (req.onupgradeneeded) req.onupgradeneeded({ target: req });
      if (req.onsuccess) req.onsuccess({ target: req });
    });
    return req;
  }
};

// ---------------------------------------------------------------------------
// Mock fetch for Firebase REST
// ---------------------------------------------------------------------------

function jsonResponse(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

function mockFetchFactory(handler) {
  const calls = [];
  const fetchFn = async (url, options) => {
    calls.push({ url, options });
    return handler(url, options);
  };
  return { fetchFn, calls };
}

const sampleProject = {
  module: { title: 'Gastrointestinal Tract', term: '1st Term' },
  sections: [{ id: '1', letter: 'A' }],
  subjects: [{ name: 'Anatomy', color: '#a01040' }],
  sessionTypes: [],
  weeks: [{ n: 1, sessions: [{ type: 'lecture', subject: 'Anatomy', topics: ['Liver'], time: '8-9', place: 'Hall 6' }] }],
  settings: { showOffDays: true },
  verifications: {},
  theme: { moduleTitle: 'Gastrointestinal Tract' }
};

async function run() {
  console.log('=== TEST SUITE: SAVED EXPORTS (LOCAL + PUBLIC SHARE) ===\n');

  // 1. describeScope
  assert.strictEqual(describeScope('current', { id: '1' }, { n: 2 }), 'Section 1 • Week 2');
  assert.strictEqual(describeScope('section_all_weeks', { id: '1' }, { n: 2 }), 'Section 1 • All weeks');
  assert.strictEqual(describeScope('week_all_sections', { id: '1' }, { n: 2 }), 'Week 2 • All sections');
  assert.ok(describeScope('all', { id: '1' }, { n: 2 }, { weeks: [{}, {}], sections: [{}, {}, {}] }).startsWith('Complete module'));
  console.log('✓ describeScope labels for all four scopes');

  // 2. buildSavedExportRecord + validateSavedExport
  const record = buildSavedExportRecord({
    name: 'GIT_Group_A_Section_1_Week_1.pdf',
    format: 'pdf',
    scopeLabel: 'Section 1 • Week 1',
    pageCount: 1,
    project: sampleProject,
    projectFilename: 'GIT_Group_A_Section_1_Week_1_EDIT-FILE.json',
    visibility: 'local'
  });
  assert.ok(record.id);
  assert.strictEqual(record.format, 'pdf');
  assert.strictEqual(record.visibility, 'local');
  assert.strictEqual(record.sharedId, null);
  assert.strictEqual(typeof record.createdAt, 'number');
  assert.ok(record.projectSize > 0);
  assert.ok(validateSavedExport(record));
  assert.strictEqual(validateSavedExport({ ...record, format: 'docx' }), false);
  assert.strictEqual(validateSavedExport({ ...record, visibility: 'everyone' }), false);
  assert.strictEqual(validateSavedExport({ ...record, project: { weeks: 'no' } }), false);
  assert.throws(() => buildSavedExportRecord({ name: 'x', format: 'pdf', project: {} }), /project snapshot/);
  assert.throws(() => buildSavedExportRecord({ name: 'x', format: 'pdf', project: sampleProject, visibility: 'all' }), /visibility/);
  console.log('✓ buildSavedExportRecord validates format, visibility and project snapshot');

  // 3. reconstructSchedule round-trip
  const reconstructed = reconstructSchedule(sampleProject);
  assert.ok(reconstructed);
  assert.strictEqual(reconstructed.schedule.module.title, 'Gastrointestinal Tract');
  assert.strictEqual(reconstructed.schedule.weeks[0].sessions[0].place, 'Hall 6');
  assert.strictEqual(reconstructed.theme.moduleTitle, 'Gastrointestinal Tract');
  assert.strictEqual(reconstructSchedule(null), null);
  assert.strictEqual(reconstructSchedule({ weeks: [] }), null);
  assert.strictEqual(reconstructSchedule({ module: {}, weeks: 'x' }), null);
  console.log('✓ reconstructSchedule round-trips the project snapshot (and rejects bad input)');

  // 4. formatSavedExportDate + size guard
  assert.ok(formatSavedExportDate(Date.now()).length > 0);
  assert.strictEqual(formatSavedExportDate('garbage'), '');
  assert.strictEqual(sharedProjectTooLarge(sampleProject), false);
  assert.strictEqual(sharedProjectTooLarge({ weeks: [], pad: 'x'.repeat(1000000) }), true);
  console.log('✓ date formatting and the ~900 KB public-share size guard');

  // 5. IndexedDB wrapper through the in-memory fake
  const saved = await saveSavedExport(record, fakeIndexedDB);
  assert.strictEqual(saved.id, record.id);
  const listed = await listSavedExports(fakeIndexedDB);
  assert.strictEqual(listed.length, 1);
  assert.strictEqual(listed[0].name, record.name);
  const fetched = await getSavedExport(record.id, fakeIndexedDB);
  assert.strictEqual(fetched.project.weeks[0].sessions[0].topics[0], 'Liver');
  // A second, newer record sorts first.
  const record2 = buildSavedExportRecord({
    name: 'GIT_All_Sections_All_Weeks.zip',
    format: 'jpg',
    scopeLabel: 'Complete module',
    pageCount: 84,
    project: sampleProject,
    visibility: 'public'
  });
  record2.createdAt += 1000;
  await saveSavedExport(record2, fakeIndexedDB);
  const listed2 = await listSavedExports(fakeIndexedDB);
  assert.strictEqual(listed2.length, 2);
  assert.strictEqual(listed2[0].id, record2.id, 'newest first');
  await deleteSavedExport(record.id, fakeIndexedDB);
  assert.strictEqual((await listSavedExports(fakeIndexedDB)).length, 1);
  assert.strictEqual(await getSavedExport(record.id, fakeIndexedDB), null);
  await deleteSavedExport(record2.id, fakeIndexedDB);
  assert.strictEqual((await listSavedExports(fakeIndexedDB)).length, 0);
  await assert.rejects(saveSavedExport({ id: 'bad' }, fakeIndexedDB), /Invalid saved-export/);
  console.log('✓ IndexedDB wrapper: save / list (newest first) / get / delete via the fake');

  // 6. Firebase config parsing
  assert.deepStrictEqual(parseFirebaseConfig({ apiKey: 'k', projectId: 'p' }), { apiKey: 'k', projectId: 'p' });
  assert.deepStrictEqual(parseFirebaseConfig('{"apiKey":"k","projectId":"p"}'), { apiKey: 'k', projectId: 'p' });
  assert.strictEqual(parseFirebaseConfig({ apiKey: 'k' }), null);
  assert.strictEqual(parseFirebaseConfig('not json'), null);
  assert.strictEqual(parseFirebaseConfig(null), null);
  console.log('✓ parseFirebaseConfig accepts object/JSON, rejects incomplete input');

  // 7. Firestore value conversion round-trip (incl. Arabic + floats + empty)
  const tricky = {
    title: 'Gastrointestinal Tract — الكبد',
    count: 42,
    ratio: 1.5,
    flag: true,
    missing: null,
    tags: ['a', 'b'],
    emptyList: [],
    emptyObj: {},
    nested: { weeks: [{ n: 1, sessions: [] }], num: 0 }
  };
  const converted = jsonToFirestoreValue(tricky);
  assert.strictEqual(converted.mapValue.fields.count.integerValue, '42', 'integers are strings in REST');
  assert.strictEqual(converted.mapValue.fields.ratio.doubleValue, 1.5);
  assert.deepStrictEqual(firestoreValueToJson(converted), tricky);
  console.log('✓ Firestore value conversion round-trips (unicode, ints, floats, null, empty)');

  // 8. Share links
  assert.strictEqual(buildShareUrl('abc123'), '#/shared/abc123');
  assert.strictEqual(parseSharedHash('#/shared/abc123'), 'abc123');
  assert.strictEqual(parseSharedHash('#/app'), null);
  assert.strictEqual(parseSharedHash('#/shared/'), null);
  assert.strictEqual(parseSharedHash(''), null);
  console.log('✓ share link build/parse');

  // 9. Firebase REST with mocked fetch
  const config = { apiKey: 'test-key', projectId: 'test-project' };
  const { fetchFn, calls } = mockFetchFactory((url, options) => {
    if (url.includes('accounts:signUp')) return jsonResponse({ idToken: 'tok-1', localId: 'u1' });
    if (url.includes('/documents/sharedExports') && options?.method === 'POST') {
      return jsonResponse({ name: 'projects/test-project/databases/(default)/documents/sharedExports/abc123' });
    }
    if (url.includes('/documents/sharedExports/abc123') && options?.method === 'GET') {
      return jsonResponse({
        fields: {
          name: { stringValue: 'GIT_Week_1.pdf' },
          format: { stringValue: 'pdf' },
          scope: { stringValue: 'Section 1 • Week 1' },
          project: jsonToFirestoreValue(sampleProject),
          createdAt: { stringValue: '2026-11-30T00:00:00.000Z' },
          updatedAt: { stringValue: '2026-11-30T00:00:00.000Z' }
        }
      });
    }
    if (url.includes('/documents/sharedExports/abc123') && options?.method === 'PATCH') {
      return jsonResponse({ fields: {} });
    }
    return jsonResponse({ error: { message: 'Not Found' } }, 404);
  });

  const token = await getAnonymousIdToken(fetchFn, config);
  assert.strictEqual(token.idToken, 'tok-1');
  assert.ok(calls[0].url.includes('key=test-key'), 'API key goes in the query string');

  const created = await createSharedExport(fetchFn, config, record, 'tok-1');
  assert.strictEqual(created.id, 'abc123');
  const createCall = calls.find(c => c.options?.method === 'POST' && c.url.includes('sharedExports'));
  const createBody = JSON.parse(createCall.options.body);
  assert.strictEqual(createBody.fields.name.stringValue, record.name);
  assert.strictEqual(createBody.fields.project.mapValue.fields.module.mapValue.fields.title.stringValue, 'Gastrointestinal Tract');
  assert.strictEqual(createCall.options.headers.Authorization, 'Bearer tok-1');

  const fetchedDoc = await getSharedExport(fetchFn, config, 'abc123');
  assert.strictEqual(fetchedDoc.name, 'GIT_Week_1.pdf');
  assert.strictEqual(fetchedDoc.project.weeks[0].sessions[0].place, 'Hall 6');

  const missing = await getSharedExport(fetchFn, { ...config }, 'nope');
  assert.strictEqual(missing, null, '404 on a missing document returns null');

  await updateSharedExport(fetchFn, config, 'abc123', sampleProject, 'tok-1');
  const patchCall = calls.find(c => c.options?.method === 'PATCH');
  assert.ok(patchCall.url.includes('updateMask.fieldPaths=project'), 'PATCH only touches project + updatedAt');
  assert.ok(patchCall.url.includes('updateMask.fieldPaths=updatedAt'));
  console.log('✓ Firebase REST: anonymous sign-in, create, get (incl. 404 → null), patch with update mask');

  await assert.rejects(createSharedExport(fetchFn, null, record), /not configured/);
  console.log('✓ unconfigured Firebase fails loudly instead of silently');

  console.log('\n=== ALL SAVED EXPORTS TESTS PASSED ===');
}

run().catch((err) => {
  console.error('❌ SAVED EXPORTS TEST FAILURE:', err);
  process.exit(1);
});
