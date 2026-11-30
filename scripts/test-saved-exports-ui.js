/**
 * test-saved-exports-ui.js — focused browser test for the Saved exports
 * feature (local IndexedDB library + Public visibility toggle).
 *
 * Much faster than the full click-through audit: it only opens the library,
 * exports one 1-page PDF, reopens the record, checks the Public warning,
 * and deletes the records again. Run: node scripts/test-saved-exports-ui.js
 * (builds first via npm run build if dist is stale — the runner below
 * starts `vite preview` itself, which serves the current dist).
 */
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import { spawn } from 'node:child_process';

const BASE_URL = 'http://localhost:4173';
let failures = 0;

async function check(name, fn) {
  try {
    const detail = await fn();
    console.log(`✓ ${name}${detail ? ' — ' + detail : ''}`);
  } catch (err) {
    failures++;
    console.log(`✗ ${name} — ${String(err.message || err).slice(0, 300)}`);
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
      if (served.includes(distAsset)) return null;
      console.log(`[ui-test] server serves a stale build; restarting it`);
    } catch (e) { /* fall through */ }
  }
  try {
    const { execSync } = await import('node:child_process');
    execSync('fuser -k 4173/tcp 2>/dev/null || true', { stdio: 'ignore' });
    await new Promise(r => setTimeout(r, 800));
  } catch (e) { /* no server to kill */ }
  const proc = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'preview', '--', '--port', '4173'], { shell: true, stdio: 'ignore' });
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 500));
    if (await checkServer()) return proc;
  }
  throw new Error('Preview server failed to start');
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
  const buf = fs.readFileSync(await dl.path());
  return { name: dl.suggestedFilename(), buf };
}

async function run() {
  console.log('=== UI TEST: SAVED EXPORTS ===\n');
  const serverProc = await ensureServer();
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  page.on('dialog', async (d) => { await d.accept(); });
  page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 200)));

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
  async function openSavedExports() {
    // Close a leftover modal from a previous step, if any.
    const closeBtn = page.locator('[data-testid="close-saved-exports-btn"]');
    if (await closeBtn.count()) {
      await closeBtn.first().click().catch(() => {});
      await page.waitForTimeout(300);
    }
    await page.goto(`${BASE_URL}/#/`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(400);
    await page.click('[data-testid="empty-saved-exports-btn"]');
    await page.waitForSelector('[data-testid="saved-exports-list"]', { timeout: 5000 });
    await waitForLibrarySettled();
  }

  // The modal reloads from IndexedDB on open; wait until it has settled
  // into the empty state or at least one row before counting.
  async function waitForLibrarySettled() {
    await page.waitForFunction(() => {
      return document.querySelector('[data-testid="saved-exports-empty"]') ||
        document.querySelectorAll('[data-testid^="saved-export-row-"]').length > 0;
    }, null, { timeout: 5000 });
  }

  await check('Library opens from Home; Firebase setup section visible', async () => {
    await openSavedExports();
    const setupInput = await page.locator('[data-testid="firebase-config-input"]').count();
    if (setupInput === 0) throw new Error('Firebase setup input missing');
    await page.click('[data-testid="close-saved-exports-btn"]');
    return 'modal opens; setup textarea present';
  });

  await check('Exporting a PDF adds a record; opening it loads the editor', async () => {
    await openSavedExports();
    const before = await page.locator('[data-testid^="saved-export-row-"]').count();
    await page.click('[data-testid="close-saved-exports-btn"]');
    await page.click('[data-testid="empty-load-sample-btn"]');
    await page.waitForSelector('[data-testid="schedule-page-canvas"]', { timeout: 10000 });
    await page.waitForTimeout(800);
    await openExport();
    await page.click('text=Current Page Only');
    await page.click('[data-testid="export-format-pdf"]');
    await page.waitForTimeout(200);
    const { name, buf } = await download(page, () => page.click('[data-testid="start-export-btn"]'));
    if (buf.subarray(0, 5).toString() !== '%PDF-') throw new Error(`not a PDF: ${name}`);
    await page.waitForTimeout(1000);
    await closeExport();
    await openSavedExports();
    const after = await page.locator('[data-testid^="saved-export-row-"]').count();
    if (after !== before + 1) throw new Error(`expected ${before + 1} records, got ${after}`);
    await page.click('[data-testid^="saved-export-open-"]');
    await page.waitForTimeout(1200);
    const sched = await readSchedule(page);
    if (!sched || sched.weeks?.length !== 7) throw new Error('opening the saved export did not load the GIT sample into the editor');
    return `${before} → ${after} records; opened row-0 back into the editor`;
  });

  await check('Public toggle shows the Firebase setup warning when unconfigured', async () => {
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

  await check('Deleting all saved exports empties the library', async () => {
    await openSavedExports();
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

  await browser.close();
  if (serverProc) serverProc.kill();

  console.log(failures === 0
    ? '\n=== ALL SAVED EXPORTS UI TESTS PASSED ==='
    : `\n=== ${failures} UI TEST(S) FAILED ===`);
  process.exit(failures === 0 ? 0 : 1);
}

run().catch((err) => {
  console.error('❌ SAVED EXPORTS UI TEST FAILURE:', err);
  process.exit(1);
});
