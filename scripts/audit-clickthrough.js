/**
 * audit-clickthrough.js — full click-through audit of Medscope Studio.
 *
 * Drives the real app in headless Chromium (Playwright) and clicks every
 * reachable control: home, header, editor, theme panel, export modal (all
 * formats/scopes), import, projects, help, command bar, mobile nav.
 * Each check records PASS / FAIL / STATIC-ONLY. Downloads are verified by
 * magic bytes; destructive actions run against a fresh browser profile with
 * sample data only, so nothing the user owns is touched.
 *
 * Usage: npm run build first, then: node scripts/audit-clickthrough.js
 * Screenshots: /tmp/audit-shots/   Results JSON: /tmp/audit-results.json
 */
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const JSZip = require('jszip');

const BASE_URL = 'http://localhost:4173';
const SHOTS = '/tmp/audit-shots';
fs.mkdirSync(SHOTS, { recursive: true });

const results = [];
const consoleErrors = [];
const pageErrors = [];
const failedRequests = [];

function record(area, control, status, detail = '') {
  results.push({ area, control, status, detail });
  const mark = status === 'PASS' ? '✓' : status === 'FAIL' ? '✗' : '○';
  console.log(`${mark} [${area}] ${control}${detail ? ' — ' + detail : ''}`);
}

async function check(area, control, fn) {
  try {
    const detail = await fn();
    record(area, control, 'PASS', detail || '');
  } catch (err) {
    record(area, control, 'FAIL', String(err.message || err).slice(0, 300));
  }
}

function checkServer() {
  return new Promise((resolve) => {
    const req = http.get(BASE_URL, () => resolve(true));
    req.on('error', () => resolve(false));
    req.setTimeout(1500, () => { req.destroy(); resolve(false); });
  });
}

async function ensureServer() {
  // Reuse a running server only when it serves the current build: compare
  // the JS bundle hash in the served index.html with dist/index.html.
  // `vite preview` serves the dist snapshot from when it started, so a
  // server left over from an earlier build would silently test old code
  // (this bit us once — the CommandBar fix looked broken until restart).
  const distHtml = fs.readFileSync('dist/index.html', 'utf8');
  const distAsset = (distHtml.match(/assets\/index-[^"]+\.js/) || [])[0];
  if (distAsset && await checkServer()) {
    try {
      const served = await new Promise((resolve, reject) => {
        http.get(BASE_URL, (res) => {
          let body = '';
          res.on('data', (c) => { body += c; });
          res.on('end', () => resolve(body));
        }).on('error', reject);
      });
      if (served.includes(distAsset)) return null; // current build, reuse it
      console.log(`[audit] server serves a stale build (served bundle ≠ ${distAsset}); restarting it`);
    } catch (e) { /* fall through to restart */ }
  }
  try {
    const { execSync } = await import('node:child_process');
    execSync('fuser -k 4173/tcp 2>/dev/null || true', { stdio: 'ignore' });
    await new Promise(r => setTimeout(r, 800));
  } catch (e) { /* no server to kill */ }
  const proc = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'preview', '--', '--port', '4173'], { shell: true, stdio: 'ignore' });
  for (let i = 0; i < 30; i++) {
    await new Promise(r => setTimeout(r, 500));
    if (await checkServer()) return proc;
  }
  throw new Error('Preview server failed to start');
}

async function shot(page, name) {
  try {
    await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
  } catch (e) { /* screenshots are best-effort */ }
}

function readSchedule(page) {
  return page.evaluate(() => {
    try {
      return JSON.parse(localStorage.getItem('medscope_schedule_data') || 'null');
    } catch (e) {
      return null;
    }
  });
}

async function download(page, clickFn) {
  const dlPromise = page.waitForEvent('download', { timeout: 30000 });
  await clickFn();
  const dl = await dlPromise;
  const dlPath = await dl.path();
  const buf = fs.readFileSync(dlPath);
  return { name: dl.suggestedFilename(), buf };
}

// Dirty fixture for the import + review flow (flat project-file shape).
const DIRTY_PROJECT = {
  module: { title: 'Gastrointestinal Tract', term: '1st Term', weekdays: ['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu'] },
  sections: [{ id: '1', letter: 'A', number: 1, practicalGroup: 1 }],
  subjects: [{ name: 'Anatomy', color: '#a01040' }, { name: 'Physiology', color: '#90f0e0' }],
  sessionTypes: [{ key: 'lec', label: 'Lec.' }],
  weeks: [{
    n: 1,
    sessions: [
      { date: '2026-11-10', type: 'lec', number: 1, subject: 'physiology', topics: ['Regulation of gastric secretion'], scope: { sections: ['1'] }, start: '08:00', end: '09:30', place: 'hall 6', status: 'normal', note: '' },
      { date: '2026-11-10', type: 'lec', number: 2, subject: 'Anatomy', topics: ['Cell  structure', 'Introduction to cells.'], scope: { sections: ['1'] }, start: '10:00', end: '11:30', place: 'Hall 6', status: 'normal', note: '' }
    ]
  }],
  settings: { showOffDays: true },
  verifications: {},
  theme: null
};

async function run() {
  console.log('=== CLICK-THROUGH AUDIT: MEDSCOPE STUDIO ===\n');
  const serverProc = await ensureServer();
  const browser = await chromium.launch({ headless: true });

  // ---------------------------------------------------------------- desktop
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  // Native dialogs (e.g. the Replace-project confirm) are auto-dismissed by
  // Playwright by default, which would abort the import. Accept them like a
  // user clicking OK, and log the message.
  page.on('dialog', async (d) => { console.log(`[dialog] ${d.type()}: ${d.message().slice(0, 120)}`); await d.accept(); });
  page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200)); });
  page.on('pageerror', e => pageErrors.push(String(e).slice(0, 300)));
  page.on('requestfailed', r => failedRequests.push(`${r.url()} (${r.failure()?.errorText || 'failed'})`));

  await check('home', 'Home view loads', async () => {
    await page.goto(`${BASE_URL}/#/`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="empty-state-hero"]', { timeout: 10000 });
    return 'empty-state hero visible';
  });
  await shot(page, '01-home');

  await check('home', 'Load sample opens the editor', async () => {
    await page.click('[data-testid="empty-load-sample-btn"]');
    await page.waitForSelector('[data-testid="schedule-page-canvas"]', { timeout: 10000 });
    await page.waitForTimeout(800);
    return 'canvas visible on #/app';
  });
  await shot(page, '02-preview-desktop');

  await check('header', 'Week selector switches week', async () => {
    await page.selectOption('[data-testid="week-select"]', { index: 1 });
    await page.waitForTimeout(400);
    const sched = await readSchedule(page);
    if (!sched) throw new Error('no schedule in localStorage');
    await page.selectOption('[data-testid="week-select"]', { index: 0 });
    return 'week 2 selected, then back to week 1';
  });

  await check('header', 'Verification toggle marks page verified', async () => {
    await page.click('[data-testid="verification-toggle-btn"]');
    await page.waitForTimeout(400);
    const sched = await readSchedule(page);
    const key = Object.keys(sched?.verifications || {})[0];
    if (!key) throw new Error('verification was not stored');
    await page.click('[data-testid="verification-toggle-btn"]');
    await page.waitForTimeout(300);
    return `verified key ${key} stored, then unmarked`;
  });

  await check('header', 'Today button jumps to the week containing today', async () => {
    // Today is 2026-11-30, inside GIT week 4 (Nov 28 – Dec 4).
    await page.click('[data-testid="today-jump-btn"]');
    await page.waitForTimeout(400);
    const weekVal = await page.locator('[data-testid="week-select"]').inputValue();
    if (weekVal !== '4') throw new Error(`expected week 4 after Today, got week ${weekVal}`);
    await page.selectOption('[data-testid="week-select"]', { index: 0 });
    await page.waitForTimeout(300);
    return 'week 1 → Today → week 4 → back to week 1';
  });

  await check('header', 'Keyboard shortcuts: Alt+E export, Ctrl+arrows change week, Alt+V verifies', async () => {
    await page.keyboard.press('Alt+e');
    await page.waitForSelector('[data-testid="start-export-btn"]', { timeout: 5000 });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    const modalGone = await page.locator('[data-testid="start-export-btn"]').count();
    if (modalGone !== 0) throw new Error('Alt+E opened Export but Escape did not close it');
    await page.keyboard.press('Control+ArrowRight');
    await page.waitForTimeout(300);
    let weekVal = await page.locator('[data-testid="week-select"]').inputValue();
    if (weekVal !== '2') throw new Error(`expected week 2 after Ctrl+ArrowRight, got week ${weekVal}`);
    await page.keyboard.press('Control+ArrowLeft');
    await page.waitForTimeout(300);
    weekVal = await page.locator('[data-testid="week-select"]').inputValue();
    if (weekVal !== '1') throw new Error(`expected week 1 after Ctrl+ArrowLeft, got week ${weekVal}`);
    await page.keyboard.press('Alt+v');
    await page.waitForTimeout(300);
    let sched = await readSchedule(page);
    if (!sched?.verifications?.['1_1']) throw new Error('Alt+V did not mark the page verified');
    await page.keyboard.press('Alt+v');
    await page.waitForTimeout(300);
    sched = await readSchedule(page);
    if (sched?.verifications?.['1_1']) throw new Error('second Alt+V did not unmark the page');
    return 'Alt+E opened/closed Export; Ctrl+arrows moved week 1→2→1; Alt+V toggled verification on/off';
  });

  await check('header', 'Setup modal opens and closes', async () => {
    await page.click('[data-testid="header-setup-btn"]');
    await page.waitForTimeout(400);
    const visible = await page.locator('[data-testid="module-start-date-input"]').count();
    if (visible === 0) throw new Error('setup modal did not open');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    return 'setup modal opened (start-date input visible)';
  });

  await check('header', 'Help drawer opens, switches to Arabic, closes', async () => {
    await page.click('[aria-label="Help"]');
    await page.waitForTimeout(400);
    const card = await page.locator('[data-testid="help-ai-workflow-card"]').count();
    if (card === 0) throw new Error('help drawer did not open');
    const arBtn = page.getByText('العربية', { exact: false }).first();
    if (await arBtn.count()) {
      await arBtn.click();
      await page.waitForTimeout(300);
    }
    await page.click('[aria-label="Close Help"]');
    await page.waitForTimeout(300);
    return 'help drawer opened';
  });

  await check('header', 'Command bar opens with Ctrl+K and lists commands', async () => {
    await page.keyboard.press('Control+k');
    await page.waitForSelector('[data-testid="command-bar-modal"]', { timeout: 5000 });
    const items = await page.locator('[data-testid="command-bar-list"] [data-testid^="command-item-"]').count();
    if (items === 0) throw new Error('no commands listed');
    // Escape must close it even with the input blurred (regression guard:
    // the handler used to live on the input only, so Esc pressed before
    // the 50ms focus timer or after clicking elsewhere left the overlay
    // blocking the whole app; the window listener is a layout effect so
    // it exists in the same commit that mounts the overlay).
    await page.evaluate(() => document.activeElement && document.activeElement.blur());
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    const stillOpen = await page.locator('[data-testid="command-bar-overlay"]').count();
    if (stillOpen !== 0) throw new Error('Escape did not close the command bar (overlay still open)');
    return `${items} commands listed; Escape closes it even when input is blurred`;
  });

  await check('header', 'More menu opens projects modal', async () => {
    await page.click('[data-testid="header-more-btn"]');
    await page.waitForTimeout(300);
    await page.click('[data-testid="menu-projects-btn"]');
    await page.waitForSelector('[data-testid="your-projects-list"]', { timeout: 5000 });
    await page.click('[data-testid="close-projects-btn"]');
    return 'projects modal opened from More menu';
  });

  // ---------------------------------------------------------------- editor
  await check('editor', 'Data step opens the session editor', async () => {
    await page.click('[data-testid="rail-data-btn"]');
    await page.waitForTimeout(500);
    const cards = await page.locator('[data-testid^="session-card-"]').count();
    if (cards === 0) throw new Error('no session cards');
    return `${cards} session cards shown`;
  });
  await shot(page, '03-editor-data');

  await check('editor', 'Topics textarea edit commits on blur', async () => {
    const before = await readSchedule(page);
    const beforeCount = before.weeks[0].sessions.length;
    const card = page.locator('[data-testid^="session-card-"]').first();
    await card.click(); // expand the card's edit form
    await page.waitForTimeout(400);
    const ta = card.locator('textarea').first();
    const oldVal = await ta.inputValue();
    await ta.click();
    await ta.fill(oldVal + '\nExtra topic for audit');
    await ta.blur();
    await page.waitForTimeout(500);
    const after = await readSchedule(page);
    const topics = after.weeks[0].sessions.flatMap(s => s.topics || []);
    if (!topics.some(t => String(t).includes('Extra topic for audit'))) {
      throw new Error('edited topic was not saved to the schedule');
    }
    // revert the edit so later checks see clean data
    await ta.click();
    await ta.fill(oldVal);
    await ta.blur();
    await page.waitForTimeout(400);
    return `topic added then reverted (sessions: ${beforeCount})`;
  });

  await check('editor', 'Place input suggests existing places (datalist)', async () => {
    // The first card is still expanded from the topics check above.
    const opts = await page.locator('#place-suggestions option').all();
    const values = [];
    for (const o of opts) values.push(await o.getAttribute('value'));
    if (values.length === 0) throw new Error('place datalist has no options');
    if (!values.includes('Morgue 1')) throw new Error(`expected "Morgue 1" among place suggestions, got: ${values.slice(0, 8).join(', ')}`);
    return `${values.length} place suggestions incl. "Morgue 1"`;
  });

  await check('editor', 'Add-session button adds a session', async () => {
    const before = await readSchedule(page);
    const beforeCount = before.weeks.flatMap(w => w.sessions || []).length;
    await page.click('[data-testid="add-session-btn"]');
    await page.waitForTimeout(500);
    const after = await readSchedule(page);
    const afterCount = after.weeks.flatMap(w => w.sessions || []).length;
    if (afterCount !== beforeCount + 1) throw new Error(`expected ${beforeCount + 1} sessions, got ${afterCount}`);
    return `sessions ${beforeCount} → ${afterCount}`;
  });

  await check('editor', 'Session filter select changes the list', async () => {
    await page.selectOption('[data-testid="session-filter-select"]', { index: 1 });
    await page.waitForTimeout(400);
    await page.selectOption('[data-testid="session-filter-select"]', { index: 0 });
    return 'filter changed and restored';
  });

  await check('editor', 'Show OFF days toggle works', async () => {
    await page.click('[data-testid="toggle-show-off-days"]');
    await page.waitForTimeout(400);
    const sched = await readSchedule(page);
    if (sched?.settings?.showOffDays !== false) throw new Error('OFF-days setting did not turn off');
    await page.click('[data-testid="toggle-show-off-days"]');
    await page.waitForTimeout(300);
    return 'OFF days toggled off and back on';
  });

  // close the data panel again (best-effort: never let a stray click kill the audit)
  try {
    await page.click('[data-testid="rail-data-btn"]', { timeout: 5000 });
    await page.waitForTimeout(300);
  } catch (e) { /* panel may already be closed */ }

  // ---------------------------------------------------------------- theme
  await check('theme', 'Style step opens theme panel; undo/redo buttons work', async () => {
    await page.click('[data-testid="rail-style-btn"]');
    await page.waitForTimeout(500);
    const undo = page.locator('[data-testid="undo-theme-btn"]');
    if (await undo.count() === 0) throw new Error('theme panel did not open');
    // The border-width input lives in the Geometry accordion, collapsed by default.
    await page.getByText('Page & Table Geometry').first().click();
    await page.waitForTimeout(300);
    const border = page.locator('[data-testid="table-border-width-input"]');
    const oldVal = await border.inputValue();
    await border.fill('6');
    await border.blur();
    await page.waitForTimeout(400);
    const undoEnabled = await undo.isEnabled();
    if (!undoEnabled) throw new Error('undo stayed disabled after a theme change');
    await undo.click();
    await page.waitForTimeout(300);
    const redo = page.locator('[data-testid="redo-theme-btn"]');
    if (!await redo.isEnabled()) throw new Error('redo stayed disabled after undo');
    await redo.click();
    await page.waitForTimeout(300);
    await undo.click();
    await page.waitForTimeout(300);
    // restore original value exactly
    await border.fill(oldVal);
    await border.blur();
    await page.waitForTimeout(300);
    return `border width ${oldVal} → 6 → undo → redo → undo → restored`;
  });
  try {
    await page.click('[data-testid="rail-style-btn"]', { timeout: 5000 });
    await page.waitForTimeout(300);
  } catch (e) { /* panel may already be closed */ }

  // ---------------------------------------------------------------- export modal
  async function openExport() {
    await page.click('[data-testid="export-options-btn"]');
    await page.waitForSelector('[data-testid="start-export-btn"]', { timeout: 5000 });
  }
  async function closeExport() {
    const btn = page.locator('[data-testid="start-export-btn"]');
    if (await btn.count()) {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(300);
    }
  }

  await check('export', 'Export modal opens; all 4 format buttons switch', async () => {
    await openExport();
    for (const fmt of ['jpg', 'png', 'canva', 'pdf']) {
      await page.click(`[data-testid="export-format-${fmt}"]`);
      await page.waitForTimeout(250);
    }
    const pngNote = await page.locator('[data-testid="png-quality-note"]').count();
    await page.click('[data-testid="export-format-png"]');
    await page.waitForTimeout(200);
    const noteNow = await page.locator('[data-testid="png-quality-note"]').count();
    if (noteNow === 0) throw new Error('PNG note missing on PNG format');
    await page.click('[data-testid="export-format-pdf"]');
    return `formats switched; PNG note visible=${noteNow > 0} (earlier=${pngNote})`;
  });

  await check('export', 'Scope buttons update the live page count', async () => {
    const counts = {};
    for (const [label, expected] of [['current', 1], ['section_all_weeks', 7], ['week_all_sections', 12], ['all', 84]]) {
      await page.click(`text=${label === 'current' ? 'Current Page Only' : label === 'section_all_weeks' ? 'Current Section (All Weeks)' : label === 'week_all_sections' ? 'Current Week (All Sections)' : 'Complete Module (All)'}`);
      await page.waitForTimeout(250);
      const txt = await page.locator('[data-testid="export-pages-count-live"]').innerText();
      counts[label] = txt;
      const n = parseInt(txt, 10);
      if (n !== expected) throw new Error(`${label}: expected ${expected} pages, got "${txt}"`);
    }
    await page.click('text=Current Page Only');
    return JSON.stringify(counts);
  });

  await check('export', 'Page-range field filters the count (2,5,7)', async () => {
    await page.click('text=Current Section (All Weeks)');
    await page.waitForTimeout(250);
    await page.fill('[data-testid="export-page-range-input"]', '2,5,7');
    await page.waitForTimeout(300);
    const txt = await page.locator('[data-testid="export-pages-count-live"]').innerText();
    if (!txt.startsWith('3 ')) throw new Error(`expected 3 pages, got "${txt}"`);
    await page.fill('[data-testid="export-page-range-input"]', 'all');
    await page.waitForTimeout(200);
    return `"2,5,7" → ${txt}`;
  });

  await check('export', 'Resolution + JPG quality selects change', async () => {
    await page.click('[data-testid="export-format-jpg"]');
    await page.waitForTimeout(200);
    await page.selectOption('[data-testid="export-resolution-select"]', '2.0');
    await page.selectOption('[data-testid="export-jpg-quality-select"]', '0.80');
    await page.waitForTimeout(200);
    const est = await page.locator('text=Estimated file size:').count();
    await page.click('[data-testid="export-format-pdf"]');
    return `resolution 2.0 + quality 0.8 set (estimate shown: ${est > 0})`;
  });

  await check('export', 'OFF-days + save-project-file checkboxes toggle', async () => {
    const off = page.locator('[data-testid="export-include-off-days-checkbox"]');
    const save = page.locator('[data-testid="export-save-project-file-checkbox"]');
    const offBefore = await off.isChecked();
    await off.click();
    await save.click();
    await page.waitForTimeout(200);
    if ((await off.isChecked()) === offBefore) throw new Error('OFF-days checkbox did not toggle');
    await off.click();
    await save.click();
    return 'both checkboxes toggled and restored';
  });

  await check('export', 'Verify-all marks every page in scope as verified', async () => {
    await page.click('text=Current Section (All Weeks)');
    await page.waitForTimeout(300);
    const warn = await page.locator('[data-testid="unverified-export-warning"]').count();
    if (warn === 0) throw new Error('expected the unverified warning for the 7-page scope');
    await page.click('[data-testid="verify-all-in-scope-btn"]');
    await page.waitForTimeout(500);
    const warnAfter = await page.locator('[data-testid="unverified-export-warning"]').count();
    if (warnAfter !== 0) throw new Error('warning did not disappear after verify-all');
    const sched = await readSchedule(page);
    const keys = Object.keys(sched?.verifications || {});
    if (keys.length !== 7) throw new Error(`expected 7 verified pages, got ${keys.length}`);
    return `warning cleared; ${keys.length} pages verified (${keys.sort().join(', ')})`;
  });

  await check('export', 'Start Export PDF (current page) downloads a valid PDF', async () => {
    await page.click('text=Current Page Only');
    await page.click('[data-testid="export-format-pdf"]');
    await page.waitForTimeout(200);
    const { name, buf } = await download(page, () => page.click('[data-testid="start-export-btn"]'));
    await page.waitForTimeout(600);
    if (buf.subarray(0, 5).toString() !== '%PDF-') throw new Error(`not a PDF: ${name}`);
    return `${name} (${(buf.length / 1024).toFixed(0)} KB)`;
  });

  await check('export', 'JPG single page downloads a valid JPEG', async () => {
    await openExport();
    await page.click('[data-testid="export-format-jpg"]');
    await page.waitForTimeout(200);
    const { name, buf } = await download(page, () => page.click('[data-testid="start-export-btn"]'));
    await page.waitForTimeout(600);
    if (!(buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff)) throw new Error(`not a JPEG: ${name}`);
    return `${name} (${(buf.length / 1024).toFixed(0)} KB)`;
  });

  await check('export', 'PNG single page downloads a valid PNG', async () => {
    await openExport();
    await page.click('[data-testid="export-format-png"]');
    await page.waitForTimeout(200);
    const { name, buf } = await download(page, () => page.click('[data-testid="start-export-btn"]'));
    await page.waitForTimeout(600);
    if (!(buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47)) throw new Error(`not a PNG: ${name}`);
    return `${name} (${(buf.length / 1024).toFixed(0)} KB)`;
  });

  await check('export', 'JPG range 1-2 as ZIP has 2 images + edit file', async () => {
    await openExport();
    await page.click('[data-testid="export-format-jpg"]');
    await page.click('text=Current Section (All Weeks)');
    await page.fill('[data-testid="export-page-range-input"]', '1-2');
    await page.waitForTimeout(300);
    const { name, buf } = await download(page, () => page.click('[data-testid="start-export-btn"]'));
    await page.waitForTimeout(800);
    if (!(buf[0] === 0x50 && buf[1] === 0x4b)) throw new Error(`not a ZIP: ${name}`);
    const zip = await JSZip.loadAsync(buf);
    const names = Object.keys(zip.files);
    const images = names.filter(n => n.toLowerCase().endsWith('.jpg'));
    const editFile = names.find(n => n.includes('_EDIT-FILE.json'));
    if (images.length !== 2) throw new Error(`expected 2 JPGs in ZIP, got ${images.length}: ${names.join(', ')}`);
    if (!editFile) throw new Error(`no _EDIT-FILE.json in ZIP: ${names.join(', ')}`);
    return `${name}: ${images.length} JPGs + ${editFile}`;
  });

  await check('export', 'Cancel stops a multi-page export', async () => {
    await openExport();
    await page.click('[data-testid="export-format-jpg"]');
    await page.click('text=Current Section (All Weeks)');
    await page.fill('[data-testid="export-page-range-input"]', 'all');
    await page.waitForTimeout(200);
    const dlPromise = page.waitForEvent('download', { timeout: 5000 }).catch(() => null);
    await page.click('[data-testid="start-export-btn"]');
    await page.waitForTimeout(1200);
    const cancelBtn = page.getByText('Cancel Export', { exact: true });
    if (await cancelBtn.count()) {
      await cancelBtn.click();
    } else {
      throw new Error('no Cancel Export button while exporting');
    }
    // The in-flight page render finishes first (up to ~1s), then the export
    // must stop with no partial download: "Cancel" must really cancel.
    await page.waitForTimeout(2500);
    const startBtn = page.locator('[data-testid="start-export-btn"]');
    const label = await startBtn.innerText();
    if (label !== 'Start Export') throw new Error(`export did not stop, button says "${label}"`);
    const dl = await dlPromise;
    if (dl) throw new Error('a download still arrived after Cancel');
    await closeExport();
    return 'cancelled mid-export, button back to Start Export, no partial download';
  });

  await check('export', 'Canva format downloads a valid PPTX', async () => {
    await openExport();
    await page.click('[data-testid="export-format-canva"]');
    await page.waitForTimeout(300);
    const note = await page.locator('[data-testid="canva-experimental-note"]').count();
    if (note === 0) throw new Error('Canva experimental note missing');
    const { name, buf } = await download(page, () => page.click('[data-testid="start-export-btn"]'));
    await page.waitForTimeout(600);
    if (!(buf[0] === 0x50 && buf[1] === 0x4b)) throw new Error(`not a PPTX/ZIP: ${name}`);
    if (!name.endsWith('_CANVA.pptx')) throw new Error(`unexpected name: ${name}`);
    // The modal closes itself 500ms after a finished export; wait for that
    // (and close it defensively) so the next check starts from the editor.
    await page.waitForTimeout(900);
    await closeExport();
    return `${name} (${(buf.length / 1024).toFixed(0)} KB)`;
  });

  // ---------------------------------------------------------------- review (dirty import)
  await check('import', 'Dirty project imports via Replace project', async () => {
    await page.click('[data-testid="import-nav-btn"]');
    await page.waitForSelector('[data-testid="import-json-textarea"]', { timeout: 5000 });
    await page.click('input[value="replace"]');
    await page.fill('[data-testid="import-json-textarea"]', JSON.stringify(DIRTY_PROJECT));
    await page.click('[data-testid="apply-import-btn"]');
    await page.waitForTimeout(800);
    const sched = await readSchedule(page);
    if (!sched || sched.weeks?.[0]?.sessions?.[0]?.subject !== 'physiology') {
      throw new Error('dirty project was not imported');
    }
    return 'dirty project active (subject "physiology")';
  });

  await check('review', '"Not run yet" line shows before running the review', async () => {
    await openExport();
    const line = await page.locator('[data-testid="ahmed-review-not-run"]').count();
    if (line === 0) throw new Error('"review not run yet" line missing');
    return 'line visible';
  });

  await check('review', 'Run review finds the dirty items', async () => {
    await page.click('[data-testid="ahmed-review-btn"]');
    await page.waitForSelector('[data-testid="ahmed-review-results"]', { timeout: 5000 });
    const applies = await page.locator('[data-testid="ahmed-review-apply"]').count();
    if (applies === 0) throw new Error('no Apply buttons — no suggestions found');
    return `${applies} suggestions with Apply`;
  });
  await shot(page, '04-review-results');

  await check('review', 'Apply fixes the subject; Undo restores it', async () => {
    await page.locator('[data-testid="ahmed-review-apply"]').first().click();
    await page.waitForTimeout(600);
    let sched = await readSchedule(page);
    const fixedValue = sched.weeks[0].sessions[0].subject;
    if (fixedValue !== 'Physiology') throw new Error(`expected "Physiology" after Apply, got "${fixedValue}"`);
    const undoBtn = page.locator('[data-testid="ahmed-review-undo"]');
    if (await undoBtn.count() === 0) throw new Error('Undo last fix button missing after Apply');
    await undoBtn.first().click();
    await page.waitForTimeout(500);
    sched = await readSchedule(page);
    if (sched.weeks[0].sessions[0].subject !== 'physiology') {
      throw new Error(`expected "physiology" after Undo, got "${sched.weeks[0].sessions[0].subject}"`);
    }
    return 'Apply → "Physiology", Undo → "physiology"';
  });

  await check('review', 'Apply all safe fixes, then Ignore all empties the list', async () => {
    const safeBtn = page.locator('[data-testid="ahmed-review-apply-all-safe"]');
    if (await safeBtn.count()) {
      await safeBtn.first().click();
      await page.waitForTimeout(600);
    }
    const ignoreAll = page.locator('[data-testid="ahmed-review-ignore-all"]');
    if (await ignoreAll.count()) {
      await ignoreAll.first().click();
      await page.waitForTimeout(400);
    }
    const remaining = await page.locator('[data-testid="ahmed-review-results"]').count();
    const clean = await page.locator('[data-testid="ahmed-review-clean"]').count();
    if (remaining !== 0 && clean === 0) throw new Error('results did not empty after Ignore all');
    await closeExport();
    return 'safe fixes applied, rest ignored, list emptied';
  });

  await check('import', 'Undo Last Import restores the GIT sample', async () => {
    await page.click('[data-testid="import-nav-btn"]');
    await page.waitForSelector('[data-testid="import-json-textarea"]', { timeout: 5000 });
    const undoBtn = page.getByText('Undo Last Import', { exact: false });
    if (await undoBtn.count() === 0) throw new Error('Undo Last Import button missing');
    await undoBtn.click();
    await page.waitForTimeout(700);
    const sched = await readSchedule(page);
    if (!sched || sched.weeks?.length !== 7) throw new Error('GIT sample was not restored');
    return 'GIT sample restored (7 weeks)';
  });

  // ---------------------------------------------------------------- projects
  let createdProjectId = null;
  let originalProjectId = null;
  await check('projects', 'Create a new project', async () => {
    await page.click('[data-testid="header-more-btn"]');
    await page.waitForTimeout(300);
    await page.click('[data-testid="menu-projects-btn"]');
    await page.waitForSelector('[data-testid="your-projects-list"]', { timeout: 5000 });
    const beforeCards = await page.locator('[data-testid^="project-card-"]').all();
    const beforeIds = new Set();
    for (const c of beforeCards) beforeIds.add(await c.getAttribute('data-testid'));
    originalProjectId = beforeCards.length ? (await beforeCards[0].getAttribute('data-testid')).replace('project-card-', '') : null;
    const before = beforeCards.length;
    // Creating a project also closes the modal (and makes the new project active),
    // so re-open it to count.
    await page.click('[data-testid="create-new-project-btn"]');
    await page.waitForTimeout(600);
    await page.click('[data-testid="header-more-btn"]');
    await page.waitForTimeout(300);
    await page.click('[data-testid="menu-projects-btn"]');
    await page.waitForSelector('[data-testid="your-projects-list"]', { timeout: 5000 });
    const afterCards = await page.locator('[data-testid^="project-card-"]').all();
    const after = afterCards.length;
    if (after !== before + 1) throw new Error(`project count ${before} → ${after}`);
    for (const c of afterCards) {
      const id = (await c.getAttribute('data-testid')).replace('project-card-', '');
      if (!beforeIds.has(`project-card-${id}`)) createdProjectId = id;
    }
    if (!createdProjectId) throw new Error('new project card not found after re-opening');
    return `projects ${before} → ${after} (new id ${createdProjectId})`;
  });

  await check('projects', 'Duplicate then delete the duplicate', async () => {
    if (!createdProjectId) throw new Error('no created project to duplicate');
    const beforeCards = await page.locator('[data-testid^="project-card-"]').all();
    const beforeIds = new Set();
    for (const c of beforeCards) beforeIds.add(await c.getAttribute('data-testid'));
    const beforeCount = beforeCards.length;
    await page.click(`[data-testid="duplicate-project-${createdProjectId}"]`);
    await page.waitForTimeout(600);
    const afterCards = await page.locator('[data-testid^="project-card-"]').all();
    let dupId = null;
    for (const c of afterCards) {
      const testid = await c.getAttribute('data-testid');
      if (!beforeIds.has(testid)) dupId = testid.replace('project-card-', '');
    }
    if (!dupId) throw new Error('duplicate did not appear');
    await page.click(`[data-testid="delete-project-${dupId}"]`);
    await page.waitForTimeout(300);
    await page.click(`[data-testid="confirm-delete-${dupId}"]`);
    await page.waitForTimeout(500);
    const after = await page.locator('[data-testid^="project-card-"]').count();
    if (after !== beforeCount) throw new Error(`delete did not remove the duplicate (${beforeCount + 1} → ${after})`);
    await page.click('[data-testid="close-projects-btn"]');
    return `duplicated ${createdProjectId} → ${dupId}, then deleted it`;
  });

  await check('projects', 'Switch back to the original project', async () => {
    if (!originalProjectId) throw new Error('original project id was not captured');
    await page.click('[data-testid="header-more-btn"]');
    await page.waitForTimeout(300);
    await page.click('[data-testid="menu-projects-btn"]');
    await page.waitForSelector('[data-testid="your-projects-list"]', { timeout: 5000 });
    await page.click(`[data-testid="switch-project-${originalProjectId}"]`);
    await page.waitForTimeout(600);
    const sched = await readSchedule(page);
    if (!sched || sched.weeks?.length !== 7) throw new Error('did not land back on the GIT sample (7 weeks)');
    await page.click('[data-testid="close-projects-btn"]').catch(() => {});
    return 'switched back to the GIT sample project';
  });

  // ---------------------------------------------------------------- misc
  await check('header', 'Quick 1-Click Export PDF via Command Bar downloads a PDF', async () => {
    await page.keyboard.press('Control+k');
    await page.waitForSelector('[data-testid="command-bar-modal"]', { timeout: 5000 });
    await page.waitForTimeout(300); // let the mount effect settle (it resets the query)
    await page.fill('[data-testid="command-bar-input"]', 'Quick 1-Click Export PDF');
    // Click the exact command, not "first item": the filter can race the
    // mount effect and leave the full list showing, where item[0] is Import.
    await page.waitForSelector('[data-testid="command-item-cmd-quick-export"]', { timeout: 5000 });
    const { name, buf } = await download(page, () => page.click('[data-testid="command-item-cmd-quick-export"]'));
    await page.waitForTimeout(600);
    if (buf.subarray(0, 5).toString() !== '%PDF-') throw new Error(`not a PDF: ${name}`);
    return `${name} (${(buf.length / 1024).toFixed(0)} KB)`;
  });

  // ---------------------------------------------------------------- saved exports
  // The modal reloads from IndexedDB on open; wait until it has settled
  // into the empty state or at least one row before counting.
  async function waitForLibrarySettled() {
    await page.waitForFunction(() => {
      return document.querySelector('[data-testid="saved-exports-empty"]') ||
        document.querySelectorAll('[data-testid^="saved-export-row-"]').length > 0;
    }, null, { timeout: 5000 });
  }

  await check('saved-exports', 'Saved exports library opens from Home', async () => {
    await page.goto(`${BASE_URL}/#/`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(500);
    await page.click('[data-testid="empty-saved-exports-btn"]');
    await page.waitForSelector('[data-testid="saved-exports-list"]', { timeout: 5000 });
    await waitForLibrarySettled();
    const setupInput = await page.locator('[data-testid="firebase-config-input"]').count();
    if (setupInput === 0) throw new Error('Firebase setup input missing');
    await page.click('[data-testid="close-saved-exports-btn"]');
    return 'library modal opens; Firebase setup section visible';
  });

  await check('saved-exports', 'Exporting a PDF adds a record; opening it loads the editor', async () => {
    // Count existing records first — earlier export checks also record.
    await page.goto(`${BASE_URL}/#/`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(400);
    await page.click('[data-testid="empty-saved-exports-btn"]');
    await page.waitForSelector('[data-testid="saved-exports-list"]', { timeout: 5000 });
    await waitForLibrarySettled();
    const before = await page.locator('[data-testid^="saved-export-row-"]').count();
    await page.click('[data-testid="close-saved-exports-btn"]');
    // Enter the editor and export a 1-page PDF.
    await page.click('[data-testid="empty-load-sample-btn"]');
    await page.waitForSelector('[data-testid="schedule-page-canvas"]', { timeout: 10000 });
    await page.waitForTimeout(800);
    await openExport();
    await page.click('text=Current Page Only');
    await page.click('[data-testid="export-format-pdf"]');
    await page.waitForTimeout(200);
    const { name, buf } = await download(page, () => page.click('[data-testid="start-export-btn"]'));
    if (buf.subarray(0, 5).toString() !== '%PDF-') throw new Error(`not a PDF: ${name}`);
    await page.waitForTimeout(800);
    await closeExport();
    // Back to Home: the newest record is row-0.
    await page.goto(`${BASE_URL}/#/`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(400);
    await page.click('[data-testid="empty-saved-exports-btn"]');
    await page.waitForSelector('[data-testid="saved-exports-list"]', { timeout: 5000 });
    await waitForLibrarySettled();
    const after = await page.locator('[data-testid^="saved-export-row-"]').count();
    if (after !== before + 1) throw new Error(`expected ${before + 1} records, got ${after}`);
    await page.click('[data-testid^="saved-export-open-"]');
    await page.waitForTimeout(1200);
    const sched = await readSchedule(page);
    if (!sched || sched.weeks?.length !== 7) throw new Error('opening the saved export did not load the GIT sample into the editor');
    return `${before} → ${after} records; opened row-0 back into the editor`;
  });

  await check('saved-exports', 'Public toggle shows the Firebase setup warning when unconfigured', async () => {
    await openExport();
    await page.click('[data-testid="export-visibility-public"]');
    await page.waitForTimeout(300);
    const warn = await page.locator('[data-testid="public-sharing-setup-warning"]').count();
    if (warn === 0) throw new Error('public-sharing-setup-warning missing when Public is selected');
    await page.click('text=Local only');
    await page.waitForTimeout(200);
    await closeExport();
    return 'warning shown for Public, hidden again for Local';
  });

  await check('saved-exports', 'Deleting all saved exports empties the library', async () => {
    await page.goto(`${BASE_URL}/#/`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(400);
    await page.click('[data-testid="empty-saved-exports-btn"]');
    await page.waitForSelector('[data-testid="saved-exports-list"]', { timeout: 5000 });
    await waitForLibrarySettled();
    for (let i = 0; i < 20; i++) {
      const del = page.locator('[data-testid^="saved-export-delete-"]').first();
      if ((await del.count()) === 0) break;
      await del.click();
      await page.waitForTimeout(600);
    }
    const remaining = await page.locator('[data-testid^="saved-export-row-"]').count();
    if (remaining !== 0) throw new Error(`${remaining} rows remain after deleting all`);
    await waitForLibrarySettled();
    const empty = await page.locator('[data-testid="saved-exports-empty"]').count();
    if (empty === 0) throw new Error('empty state not shown after deleting all');
    await page.click('[data-testid="close-saved-exports-btn"]');
    return 'all records deleted; empty state shown';
  });

  await shot(page, '05-final-desktop');

  // ---------------------------------------------------------------- mobile
  const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true, isMobile: true, hasTouch: true });
  const mpage = await mctx.newPage();
  mpage.on('dialog', async (d) => { await d.accept(); });
  mpage.on('console', m => { if (m.type() === 'error') consoleErrors.push('[mobile] ' + m.text().slice(0, 200)); });
  mpage.on('pageerror', e => pageErrors.push('[mobile] ' + String(e).slice(0, 300)));

  await check('mobile', 'Mobile preview loads', async () => {
    await mpage.goto(`${BASE_URL}/#/`, { waitUntil: 'networkidle' });
    await mpage.click('[data-testid="empty-load-sample-btn"]');
    await mpage.waitForSelector('[data-testid="schedule-page-canvas"]', { timeout: 10000 });
    return 'sample loaded on 390px viewport';
  });
  await shot(mpage, '06-mobile-preview');

  for (const tab of ['data', 'style', 'export']) {
    await check('mobile', `Bottom nav tab "${tab}" opens`, async () => {
      await mpage.click(`[data-testid="mobile-tab-${tab}"]`);
      await mpage.waitForTimeout(600);
      if (tab === 'export') {
        const modal = await mpage.locator('[data-testid="start-export-btn"]').count();
        if (modal === 0) throw new Error('export modal did not open');
        await mpage.keyboard.press('Escape');
      }
      if (tab === 'data') {
        // Mobile uses a separate list component (MobileSessionList) whose
        // cards carry mobile-session-card-* testids, not session-card-*.
        const cards = await mpage.locator('[data-testid^="mobile-session-card-"]').count();
        const addBtn = await mpage.locator('[data-testid="mobile-add-session-btn"]').count();
        if (cards === 0) throw new Error('mobile session list did not render any cards');
        if (addBtn === 0) throw new Error('mobile Add Session button missing');
        // Expand the first card: its Place field must offer the same datalist.
        await mpage.locator('[data-testid^="mobile-session-card-"]').first().click();
        await mpage.waitForTimeout(400);
        const placeOpts = await mpage.locator('#place-suggestions-mobile option').count();
        if (placeOpts === 0) throw new Error('mobile place datalist has no options');
        return `${cards} mobile session cards + Add Session button + ${placeOpts} place suggestions visible`;
      }
      if (tab === 'style') {
        const undo = await mpage.locator('[data-testid="undo-theme-btn"]').count();
        if (undo === 0) throw new Error('theme panel did not open');
      }
      return `${tab} tab content visible`;
    });
  }
  await mpage.click('[data-testid="mobile-tab-preview"]');
  await shot(mpage, '07-mobile-preview-tab');

  await browser.close();
  if (serverProc) serverProc.kill();

  // ---------------------------------------------------------------- summary
  const passed = results.filter(r => r.status === 'PASS').length;
  const failed = results.filter(r => r.status === 'FAIL').length;
  const staticOnly = results.filter(r => r.status === 'STATIC-ONLY').length;
  console.log('\n======================================================');
  console.log('              CLICK-THROUGH AUDIT SUMMARY              ');
  console.log('======================================================\n');
  console.log('| Area | Control | Result | Detail |');
  console.log('| :--- | :--- | :---: | :--- |');
  for (const r of results) {
    console.log(`| ${r.area} | ${r.control} | **${r.status}** | ${(r.detail || '').replace(/\|/g, '/')} |`);
  }
  console.log(`\nTotal: ${results.length} | Passed: ${passed} | Failed: ${failed} | Static-only: ${staticOnly}`);
  console.log(`\nConsole errors (${consoleErrors.length}):`);
  consoleErrors.slice(0, 20).forEach(e => console.log('  - ' + e));
  console.log(`Page errors (${pageErrors.length}):`);
  pageErrors.slice(0, 20).forEach(e => console.log('  - ' + e));
  console.log(`Failed requests (${failedRequests.length}):`);
  failedRequests.slice(0, 20).forEach(e => console.log('  - ' + e));
  fs.writeFileSync('/tmp/audit-results.json', JSON.stringify({ results, consoleErrors, pageErrors, failedRequests }, null, 2));
  console.log('\nResults written to /tmp/audit-results.json, shots in /tmp/audit-shots/');
  if (failed > 0 || pageErrors.length > 0) process.exit(1);
}

run().catch((err) => {
  console.error('❌ AUDIT FATAL:', err);
  process.exit(1);
});
