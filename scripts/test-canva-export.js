import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import JSZip from 'jszip';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
// playwright-core: prefer the repo's own devDependency; fall back to the
// author's Windows install path; if neither exists, the browser E2E part is
// skipped (the PPTX generation + XML self-check still run, and the skip is
// printed loudly — never silently reported as passed).
let chromium = null;
try {
  ({ chromium } = require('playwright-core'));
} catch (e) {
  try {
    ({ chromium } = require('D:/Medscope Site/node_modules/playwright-core'));
  } catch (e2) {
    chromium = null;
  }
}

import { buildCanvaPptx } from '../src/utils/exportCanvaPptx.js';
import { buildFilename } from '../src/utils/exportPdf.js';
import { DEFAULT_THEME } from '../src/constants.js';

const BASE_URL = 'http://localhost:4173';
const CANVA_TEST_DIR = path.resolve('reference/canva-test');

async function nodeAssetLoader(url) {
  if (!url) return null;
  if (url.startsWith('data:')) return url;
  const rel = url.replace(/^\.\//, '');
  const fullPath = path.resolve('public', rel);
  if (!fs.existsSync(fullPath)) {
    console.warn('Asset not found:', fullPath);
    return null;
  }
  const ext = path.extname(fullPath).slice(1).toLowerCase() || 'png';
  const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : `image/${ext}`;
  const b64 = fs.readFileSync(fullPath).toString('base64');
  return `data:${mime};base64,${b64}`;
}

function checkServerRunning() {
  return new Promise((resolve) => {
    const req = http.get(BASE_URL, () => resolve(true));
    req.on('error', () => resolve(false));
    req.setTimeout(1000, () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function ensurePreviewServer() {
  if (await checkServerRunning()) return null;
  const proc = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'preview', '--', '--port', '4173'], {
    shell: true,
    stdio: 'ignore'
  });
  for (let i = 0; i < 30; i++) {
    await new Promise(r => setTimeout(r, 500));
    if (await checkServerRunning()) return proc;
  }
  throw new Error('Preview server failed to start');
}

async function run() {
  console.log('=== TEST SUITE: CANVA EDITABLE PPTX PROTOTYPE ===\n');

  // 1. Load GIT sample & generate reference/canva-test/ sample for Section 1 Week 1
  const gitSchedule = JSON.parse(fs.readFileSync('src/samples/GIT_all_sections.json', 'utf8'));
  const sec1 = gitSchedule.sections.find(s => String(s.id) === '1');
  const week1 = gitSchedule.weeks.find(w => w.n === 1);
  assert.ok(sec1 && week1, 'GIT Section 1 and Week 1 must exist');

  if (!fs.existsSync(CANVA_TEST_DIR)) {
    fs.mkdirSync(CANVA_TEST_DIR, { recursive: true });
  }

  const ctx = {
    module: gitSchedule.module.title,
    term: gitSchedule.module.term,
    group: sec1.letter || 'A',
    section: sec1.id,
    week: String(week1.n)
  };
  const baseFilename = buildFilename('{module}_Group_{group}_Section_{section}_Week_{week}', ctx, 'pptx');
  const canvaFilename = baseFilename.replace(/\.pptx$/i, '_CANVA-v2.pptx');
  const outPath = path.join(CANVA_TEST_DIR, canvaFilename);

  const pptx = await buildCanvaPptx({
    moduleInfo: gitSchedule.module,
    section: sec1,
    week: week1,
    theme: DEFAULT_THEME,
    subjects: gitSchedule.subjects,
    sessionTypes: gitSchedule.sessionTypes,
    pageNumber: 1,
    showOffDays: true,
    assetLoader: nodeAssetLoader
  });

  const pptxBuffer = await pptx.write({ outputType: 'nodebuffer' });
  fs.writeFileSync(outPath, pptxBuffer);
  console.log(`✓ Generated sample PPTX: ${outPath} (${(pptxBuffer.length / 1024).toFixed(1)} KB)`);

  // 2. Self-check PPTX internals by unzipping and inspecting XML & media
  const zip = await JSZip.loadAsync(pptxBuffer);
  const presXml = await zip.file('ppt/presentation.xml').async('string');
  const slideXml = await zip.file('ppt/slides/slide1.xml').async('string');
  const mediaFiles = Object.keys(zip.files).filter(k => k.startsWith('ppt/media/'));

  // Slide ratio check (1414/96 * 914400 = 13468350, 2000/96 * 914400 = 19050000)
  assert.ok(presXml.includes('cx="13468350"') && presXml.includes('cy="19050000"'), 'Slide dimensions must match 1414x2000 ratio');

  // Font check: every fontFace goes through CANVA_FONT_MAP, so the slide XML
  // must contain the MAPPED names — and must NOT contain the unmapped ones.
  // Grand Hotel is verified: the Canva original itself embeds
  // GrandHotel-Regular in its PDF export (design DAHU6ZmsMsk).
  for (const fontName of ['Fredoka', 'Lilita One', 'Poppins', 'Open Sans', 'Grand Hotel']) {
    assert.ok(slideXml.includes(fontName), `Font "${fontName}" must be present in slide1.xml`);
  }
  for (const oldName of ['Arimo', 'Great Vibes']) {
    assert.ok(!slideXml.includes(oldName), `Unmapped font "${oldName}" must NOT appear in slide1.xml`);
  }

  // Grid check: no zero-size line shapes may remain. Every grid line, divider
  // and frame edge must be a thin filled rectangle, so Canva's PPTX importer
  // cannot rotate it. Connectors (<p:cxnSp>) and zero extents are both banned.
  // (The slide's root <p:grpSpPr> group transform always has a 0x0 extent by
  // spec, so it is excluded from the check.)
  assert.ok(!slideXml.includes('<p:cxnSp'), 'No connector/line shapes (p:cxnSp) may remain in the slide');
  const slideXmlShapes = slideXml.replace(/<p:grpSpPr>[\s\S]*?<\/p:grpSpPr>/, '');
  const extMatches = [...slideXmlShapes.matchAll(/<a:ext[^>]*\/>/g)];
  const zeroExtents = extMatches.filter(m => /cx="0"/.test(m[0]) || /cy="0"/.test(m[0]));
  assert.strictEqual(zeroExtents.length, 0, `No zero-width/zero-height shape extents may remain, found: ${JSON.stringify(zeroExtents.map(m => m[0]))}`);

  // Underline check
  assert.ok(slideXml.includes('u="sng"'), 'Single underline (u="sng") must be present on session type / topic lines');

  // Media layers check (bg, qr, logo, table silk panel)
  assert.ok(mediaFiles.length >= 4, `Expected >= 4 embedded media files (bg, qr, logo, panel), got ${mediaFiles.length}`);

  // Real editable text check
  assert.ok(slideXml.includes('Gastrointestinal Tract'), 'Module title must be editable text');
  assert.ok(slideXml.includes('Week 1'), 'Week label must be editable text');
  assert.ok(slideXml.includes('Group (A) Section 1'), 'Section label must be editable text');
  console.log(`✓ Self-check passed: 1414x2000 ratio, 5 fonts, underlines, ${mediaFiles.length} picture layers, editable text nodes`);

  // 3. E2E Browser test in ExportModal (skipped when no browser is available)
  if (!chromium) {
    console.log('⚠ SKIPPED browser E2E: playwright-core is not available in this environment — PPTX generation + XML self-check above still ran.');
  } else {
    const serverProc = await ensurePreviewServer();
    const browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    const page = await context.newPage();

    try {
      await page.goto(`${BASE_URL}/#/app`, { waitUntil: 'networkidle' });
      await page.waitForSelector('[data-testid="schedule-page-canvas"]');

      await page.click('[data-testid="export-options-btn"]');
      await page.waitForSelector('[data-testid="export-format-canva"]');
      await page.click('[data-testid="export-format-canva"]');
      await page.waitForSelector('[data-testid="canva-experimental-note"]');

      const noteText = await page.textContent('[data-testid="canva-experimental-note"]');
      assert.ok(noteText.includes('Experimental. Upload to Canva > Create a design > Import file. Small differences from the preview are possible.'));

      const dlPromise = page.waitForEvent('download', { timeout: 15000 });
      await page.click('[data-testid="start-export-btn"]');
      const dl = await dlPromise;
      const dlName = dl.suggestedFilename();
      assert.ok(dlName.endsWith('_CANVA.pptx'), `Expected _CANVA.pptx download, got ${dlName}`);

      const dlBuf = fs.readFileSync(await dl.path());
      assert.strictEqual(dlBuf[0], 0x50); // 'P'
      assert.strictEqual(dlBuf[1], 0x4b); // 'K'
      console.log(`✓ Browser UI downloaded valid PPTX: ${dlName}`);
    } finally {
      await browser.close();
      if (serverProc) serverProc.kill();
    }

  }

  console.log('\n=== ALL CANVA PROTOTYPE TESTS PASSED ===');
}

run().catch((err) => {
  console.error('❌ CANVA TEST FAILURE:', err);
  process.exit(1);
});
