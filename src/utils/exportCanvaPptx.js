import PptxGenJS from 'pptxgenjs';
import { buildWeekSchedule } from './dataUtils.js';
import { generateQrDataUrl } from './qrUtils.js';
import {
  mergeThemeWithDefaults,
  resolvePlaceholders,
  formatTimeWithFormat,
  formatDateWithFormat,
  formatSessionTypeLabel
} from './themeUtils.js';

const PX_TO_IN = 1 / 96;
const PX_TO_PT = 0.75;

function pxToIn(px) {
  return (px || 0) * PX_TO_IN;
}

function pxToPt(px) {
  return Math.round((px || 12) * PX_TO_PT * 10) / 10;
}

// 1pt = 1/72 inch (grid-line thickness unit).
const PT_TO_IN = 1 / 72;

/**
 * CANVA_FONT_MAP — fonts written into the PPTX for Canva import.
 *
 * The PPTX stores font names only; pptxgenjs cannot embed font files, so
 * Canva renders each name with a font from its own library and substitutes
 * anything it does not carry. Verification status:
 *  - Fredoka, Lilita One, Poppins: kept as-is (in Canva font lists).
 *  - Grand Hotel: VERIFIED 2026-11-30 — the user's own Canva design
 *    "Copy of EGU section Template" (DAHU6ZmsMsk) embeds GrandHotel-Regular
 *    in its PDF export, so Canva really carries it. The old Great Vibes
 *    mapping was an unverified guess and is removed; only the user's
 *    Canva upload test can still prove the import renders it.
 *  - Arimo: only in older Canva font lists, absent from the 2025 list —
 *    NOT verified, so it maps to Open Sans, the closest standard sans
 *    confirmed in Canva's 2025 list (alternate: Roboto). The design itself
 *    does not use Arimo (its body font is Fredoka One, its page number is
 *    CanvaSans); Arimo is used here only for the page number.
 * Every fontFace in this file goes through canvaFont(), so if the Canva
 * test still shows a substitution, the fix is a one-line change here.
 */
export const CANVA_FONT_MAP = {
  'Fredoka': 'Fredoka',
  'Lilita One': 'Lilita One',
  'Poppins': 'Poppins',
  'Grand Hotel': 'Grand Hotel',
  'Arimo': 'Open Sans'
};

export function canvaFont(name) {
  return CANVA_FONT_MAP[name] || name;
}

/**
 * Draw a grid "line" as a thin filled rectangle instead of a
 * ShapeType.line shape. Canva's PPTX importer mishandles zero-height /
 * zero-width line shapes (it renders them rotated or diagonal, which is
 * why the v1 grid looked crooked), but a filled rectangle has a real area
 * and cannot rotate. The rectangle is centred on the line position, so the
 * geometry is identical to the old line. All coordinates are in inches.
 */
function addHLineRect(slide, pptx, x, y, w, color, transparency, widthPt) {
  const h = Math.max(widthPt * PT_TO_IN, 0.01);
  slide.addShape(pptx.ShapeType.rect, {
    x, y: y - h / 2, w, h,
    fill: { color, transparency: transparency ?? 0 },
    line: { type: 'none' }
  });
}

function addVLineRect(slide, pptx, x, y, h, color, transparency, widthPt) {
  const w = Math.max(widthPt * PT_TO_IN, 0.01);
  slide.addShape(pptx.ShapeType.rect, {
    x: x - w / 2, y, w, h,
    fill: { color, transparency: transparency ?? 0 },
    line: { type: 'none' }
  });
}

/**
 * Parse CSS color (#hex, #rgb, rgb(), rgba()) into pptxgenjs { color: 'RRGGBB', transparency: 0..100 }
 */
export function parseCssColor(colorStr, fallback = '000000') {
  if (!colorStr || typeof colorStr !== 'string') {
    return { color: fallback, transparency: 0 };
  }
  const s = colorStr.trim();

  if (s.startsWith('#')) {
    let hex = s.slice(1);
    if (hex.length === 3) {
      hex = hex.split('').map(c => c + c).join('');
    }
    if (hex.length >= 6) {
      return { color: hex.slice(0, 6).toUpperCase(), transparency: 0 };
    }
  }

  const rgbaMatch = s.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)/i);
  if (rgbaMatch) {
    const r = Math.min(255, Math.max(0, parseInt(rgbaMatch[1], 10)));
    const g = Math.min(255, Math.max(0, parseInt(rgbaMatch[2], 10)));
    const b = Math.min(255, Math.max(0, parseInt(rgbaMatch[3], 10)));
    const a = rgbaMatch[4] !== undefined ? parseFloat(rgbaMatch[4]) : 1;
    const hex = [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase();
    const transparency = Math.round(Math.min(1, Math.max(0, 1 - a)) * 100);
    return { color: hex, transparency };
  }

  return { color: fallback, transparency: 0 };
}

/**
 * Default browser asset loader: converts relative URL or data URL to base64 data URI for pptxgenjs.
 */
async function defaultBrowserAssetLoader(url) {
  if (!url) return null;
  if (url.startsWith('data:')) return url;
  try {
    const resp = await fetch(url);
    if (!resp.ok) return null;
    const blob = await resp.blob();
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  } catch (err) {
    console.warn('Failed to load asset for PPTX:', url, err);
    return null;
  }
}

/**
 * Estimate SessionTitle scale factor identically to SchedulePage.jsx
 */
function estimateTitleScale(prefixGlyph, typeLabel, separatorGlyph, subject) {
  const totalChars =
    (prefixGlyph?.length || 1) +
    (typeLabel?.length || 6) +
    (separatorGlyph?.length || 1) +
    (subject?.length || 0) +
    4;
  if (totalChars > 75) return 0.70;
  if (totalChars > 68) return 0.75;
  if (totalChars > 62) return 0.80;
  if (totalChars > 56) return 0.85;
  if (totalChars > 50) return 0.90;
  if (totalChars > 45) return 0.95;
  return 1.0;
}

/**
 * Build a Canva-editable PPTX presentation for a single page (section + week).
 * Returns a PptxGenJS instance.
 */
export async function buildCanvaPptx({
  moduleInfo,
  section,
  week,
  theme,
  subjects = [],
  sessionTypes = [],
  pageNumber = 1,
  showOffDays = true,
  assetLoader = defaultBrowserAssetLoader
}) {
  const t = mergeThemeWithDefaults(theme);
  const geo = t.geometry;
  const hl = t.headerLayout;
  const ts = t.textStyles;
  const cf = t.contentFormats;

  const canvasW = geo.canvasWidth || 1414;
  const canvasH = geo.canvasHeight || 2000;

  const pptx = new PptxGenJS();
  pptx.defineLayout({
    name: 'MEDSCOPE_PAGE',
    width: pxToIn(canvasW),
    height: pxToIn(canvasH)
  });
  pptx.layout = 'MEDSCOPE_PAGE';
  pptx.title = `${moduleInfo?.title || 'Timetable'} - Section ${section?.id || '1'} - Week ${week?.n || 1}`;
  pptx.author = 'Medscope Timetable Studio';

  const slide = pptx.addSlide();

  // ---------------------------------------------------------------------------
  // 1. BACKGROUND LAYERS
  // ---------------------------------------------------------------------------
  const bgColor = parseCssColor(t.background?.color || '#091228', '091228');
  slide.background = { color: bgColor.color };

  if (t.background?.type === 'image' && t.background?.image) {
    const bgData = await assetLoader(t.background.image);
    if (bgData) {
      slide.addImage({
        data: bgData,
        x: 0,
        y: 0,
        w: pxToIn(canvasW),
        h: pxToIn(canvasH)
      });
    }
  }

  if (t.background?.darkenOverlay > 0) {
    slide.addShape(pptx.ShapeType.rect, {
      x: 0,
      y: 0,
      w: pxToIn(canvasW),
      h: pxToIn(canvasH),
      fill: {
        color: '000000',
        transparency: Math.round((1 - t.background.darkenOverlay) * 100)
      },
      line: { type: 'none' }
    });
  }

  // ---------------------------------------------------------------------------
  // 2. HEADER DECORATIVE ART & TEXT BOXES
  // ---------------------------------------------------------------------------
  const placeholderContext = {
    module: moduleInfo?.title || t.moduleTitle || 'Foundation',
    term: moduleInfo?.term || t.termText || '1st Term',
    week: String(week?.n || 1),
    letter: section?.letter || 'A',
    number: String(section?.number || 1)
  };

  const sectionLabelText = section?.label || resolvePlaceholders(
    cf?.templates?.sectionLabel || 'Group ({letter}) Section {number}',
    placeholderContext
  );
  const footerLeftText = resolvePlaceholders(
    cf?.templates?.footerLeft || t.footerLeft || 'Dr.Omar Medhat',
    placeholderContext
  );
  const footerRightText = resolvePlaceholders(
    cf?.templates?.footerRight || t.footerRight || 'Medscope Alex Medicine',
    placeholderContext
  );

  // Week Label
  if (hl.weekLabel?.visible !== false) {
    const box = hl.weekLabel || { x: 13, y: 2, width: 320, height: 128 };
    const st = ts.weekLabel || {};
    const c = parseCssColor(st.color || '#e0c274', 'E0C274');
    slide.addText(`Week ${week?.n || 1}`, {
      x: pxToIn(box.x ?? 13),
      y: pxToIn(box.y ?? 2),
      w: pxToIn(box.width ?? 320),
      h: pxToIn(box.height ?? 128),
      fontFace: canvaFont(st.fontFamily || 'Grand Hotel'),
      fontSize: pxToPt(st.size || 107),
      bold: (st.weight || 400) >= 600,
      underline: st.underline ? { style: 'sng' } : undefined,
      color: c.color,
      transparency: c.transparency,
      align: 'left',
      valign: 'middle',
      margin: 0
    });
  }

  // Term Label
  if (hl.termLabel?.visible !== false) {
    const box = hl.termLabel || { x: 25, y: 110, width: 250, height: 46 };
    const st = ts.termLabel || {};
    const c = parseCssColor(st.color || '#ffffff', 'FFFFFF');
    slide.addText(moduleInfo?.term || t.termText || '1st Term', {
      x: pxToIn(box.x ?? 25),
      y: pxToIn(box.y ?? 110),
      w: pxToIn(box.width ?? 250),
      h: pxToIn(box.height ?? 46),
      fontFace: canvaFont(st.fontFamily || 'Poppins'),
      fontSize: pxToPt(st.size || 39),
      bold: (st.weight || 700) >= 600,
      underline: st.underline ? { style: 'sng' } : undefined,
      color: c.color,
      transparency: c.transparency,
      align: 'left',
      valign: 'middle',
      margin: 0
    });
  }

  // Module Title
  if (hl.moduleTitle?.visible !== false) {
    const box = hl.moduleTitle || { x: 342, y: 15, width: 730, height: 133 };
    const st = ts.moduleTitle || {};
    const baseModuleSize = st.size || 111;
    const moduleTitleText = moduleInfo?.title || t.moduleTitle || 'Foundation';
    const moduleTitleFontSize = moduleTitleText.length > 20
      ? Math.min(baseModuleSize, 56)
      : moduleTitleText.length > 14
      ? Math.min(baseModuleSize, 72)
      : moduleTitleText.length > 10
      ? Math.min(baseModuleSize, 88)
      : baseModuleSize;
    const c = parseCssColor(st.color || '#041f4b', '041F4B');

    slide.addText(moduleTitleText, {
      x: pxToIn(box.x ?? 342),
      y: pxToIn(box.y ?? 15),
      w: pxToIn(box.width ?? 730),
      h: pxToIn(box.height ?? 133),
      fontFace: canvaFont(st.fontFamily || 'Poppins'),
      fontSize: pxToPt(moduleTitleFontSize),
      bold: (st.weight || 800) >= 600,
      underline: st.underline ? { style: 'sng' } : undefined,
      color: c.color,
      transparency: c.transparency,
      align: 'center',
      valign: 'middle',
      margin: 0
    });
  }

  // Section Label
  if (hl.sectionLabel?.visible !== false) {
    const box = hl.sectionLabel || { x: 342, y: 137, width: 730, height: 94 };
    const st = ts.sectionLabel || {};
    const c = parseCssColor(st.color || '#e0c274', 'E0C274');
    slide.addText(sectionLabelText, {
      x: pxToIn(box.x ?? 342),
      y: pxToIn(box.y ?? 137),
      w: pxToIn(box.width ?? 730),
      h: pxToIn(box.height ?? 94),
      fontFace: canvaFont(st.fontFamily || 'Grand Hotel'),
      fontSize: pxToPt(st.size || 79),
      bold: (st.weight || 400) >= 600,
      underline: st.underline ? { style: 'sng' } : undefined,
      color: c.color,
      transparency: c.transparency,
      align: 'center',
      valign: 'middle',
      margin: 0
    });
  }

  // QR Code (picture layer on white rounded box)
  if (hl.qrCode?.visible !== false) {
    const box = hl.qrCode || { x: 1048, y: 17, width: 140, height: 140 };
    const qx = box.x ?? 1048;
    const qy = box.y ?? 17;
    const qw = box.width ?? 140;
    const qh = box.height ?? 140;

    // QR Code: sharp white square, like the Canva original (no rounding)
    slide.addShape(pptx.ShapeType.rect, {
      x: pxToIn(qx),
      y: pxToIn(qy),
      w: pxToIn(qw),
      h: pxToIn(qh),
      fill: { color: 'FFFFFF' },
      line: { type: 'none' }
    });

    let qrUrlOrData = t.assets?.qrImage || './assets/qr.png';
    if ((t.assets?.qrType ?? t.qrType ?? 'image') === 'url' && (t.assets?.qrUrl ?? t.qrUrl)) {
      qrUrlOrData = await generateQrDataUrl(t.assets?.qrUrl ?? t.qrUrl, { width: 140 });
    }
    const qrData = await assetLoader(qrUrlOrData);
    if (qrData) {
      slide.addImage({
        data: qrData,
        x: pxToIn(qx + 6),
        y: pxToIn(qy + 6),
        w: pxToIn(qw - 12),
        h: pxToIn(qh - 12)
      });
    }
  }

  // Brand Logo (picture layer)
  if (hl.logo?.visible !== false) {
    const box = hl.logo || { x: 1181, y: 0, width: 233, height: 197 };
    const logoData = await assetLoader(t.assets?.logoImage || './assets/logo.png');
    if (logoData) {
      slide.addImage({
        data: logoData,
        x: pxToIn(box.x ?? 1181),
        y: pxToIn(box.y ?? 0),
        w: pxToIn(box.width ?? 233),
        h: pxToIn(box.height ?? 197),
        sizing: {
          type: 'contain',
          w: pxToIn(box.width ?? 233),
          h: pxToIn(box.height ?? 197)
        }
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 3. MAIN TABLE
  // ---------------------------------------------------------------------------
  const tableX = geo.tableX ?? 50;
  const tableY = geo.tableY ?? 238;
  const tableW = geo.tableWidth ?? 1309;
  const tableH = geo.tableHeight ?? 1690;
  const headerH = geo.headerRowHeight ?? 90;
  const borderW = geo.tableBorderWidth ?? 4;
  // Outer frame is light in Canva; internal dividers are navy.
  const borderCol = parseCssColor(geo.tableBorderColor || '#e8ecf1', 'E8ECF1');
  const dividerCol = parseCssColor(geo.tableDividerColor || geo.tableBorderColor || '#041f4b', '041F4B');
  const innerW = geo.tableInnerDividerWidth ?? 2;
  const innerCol = parseCssColor(geo.tableInnerDividerColor || 'rgba(255, 255, 255, 0.6)', 'FFFFFF');

  const wDay = geo.columnWidths?.day ?? 202;
  const wTopic = geo.columnWidths?.topic ?? 630;
  const wPlace = geo.columnWidths?.place ?? 246;
  const wTime = geo.columnWidths?.time ?? 231;

  const xDay = tableX;
  const xTopic = xDay + wDay;
  const xPlace = xTopic + wTopic;
  const xTime = xPlace + wPlace;

  // Header Row Background
  const headerBg = parseCssColor(t.fills?.tableHeaderBg || '#e0c274', 'E0C274');
  slide.addShape(pptx.ShapeType.rect, {
    x: pxToIn(tableX),
    y: pxToIn(tableY),
    w: pxToIn(tableW),
    h: pxToIn(headerH),
    fill: { color: headerBg.color, transparency: headerBg.transparency },
    line: { type: 'none' }
  });

  // Header Labels
  const headerCols = [
    { label: 'Day', x: xDay, w: wDay },
    { label: 'Topic', x: xTopic, w: wTopic },
    { label: 'Place', x: xPlace, w: wPlace },
    { label: 'Time', x: xTime, w: wTime }
  ];
  const hlStyle = ts.headerLabels || {};
  const hlColor = parseCssColor(hlStyle.color || '#041f4b', '041F4B');

  headerCols.forEach((col) => {
    slide.addText(col.label, {
      x: pxToIn(col.x),
      y: pxToIn(tableY),
      w: pxToIn(col.w),
      h: pxToIn(headerH),
      fontFace: canvaFont(hlStyle.fontFamily || 'Lilita One'),
      fontSize: pxToPt(hlStyle.size || 66),
      bold: (hlStyle.weight || 400) >= 600,
      underline: hlStyle.underline ? { style: 'sng' } : undefined,
      color: hlColor.color,
      transparency: hlColor.transparency,
      align: 'center',
      valign: 'middle',
      margin: 0
    });
  });

  // Subject color helper (matching SchedulePage.jsx)
  const subjectColorMap = {
    biochemistry: '#c1ff72',
    histology: '#ffc5e1',
    physiology: '#9cffe4',
    anatomy: '#aa0c3b',
    communication: '#e0c274',
    radiology: '#86df74'
  };
  subjects.forEach(s => {
    if (s && s.name) {
      subjectColorMap[s.name.trim().toLowerCase()] = s.color;
    }
  });
  const getSubjectColor = (subjectName) => {
    if (!subjectName) return '#d9d9d9';
    const foundColor = subjectColorMap[subjectName.trim().toLowerCase()];
    if (!foundColor) return '#d9d9d9';
    const lower = foundColor.trim().toLowerCase();
    if (lower === '#ffffff' || lower === '#fff' || lower === 'white' || lower.startsWith('rgb(255,255,255)') || lower.startsWith('rgb(255, 255, 255)')) {
      return '#d9d9d9';
    }
    return foundColor;
  };

  const customTypeLabels = cf?.sessionTypeLabels || {};
  const getTypeLabel = (typeKey, number) => formatSessionTypeLabel(typeKey, number, customTypeLabels, sessionTypes);

  // Compute day rows & weights
  const dayRows = buildWeekSchedule(moduleInfo, section, week, { showOffDays });
  const offWeight = geo.rowWeightRules?.offWeight || 1.25;
  const minSessionWeight = geo.rowWeightRules?.minSessionWeight || 1.25;
  const manualOverrides = geo.manualRowHeightOverrides || {};

  const weightedDayRows = dayRows.map((row) => {
    let weight = row.isOff ? offWeight : Math.max(minSessionWeight, row.sessions.length);
    if (manualOverrides[row.weekdayShort] !== undefined) {
      weight = parseFloat(manualOverrides[row.weekdayShort]) || weight;
    } else if (manualOverrides[row.dateStr] !== undefined) {
      weight = parseFloat(manualOverrides[row.dateStr]) || weight;
    }
    return { ...row, computedWeight: weight };
  });

  const totalWeight = weightedDayRows.reduce((sum, r) => sum + r.computedWeight, 0) || 1;
  const tableBodyHeight = tableH - headerH;
  const dayCellBg = parseCssColor(t.fills?.dayCellBg || '#acb6c3', 'ACB6C3');
  const contentCellBg = parseCssColor(t.fills?.contentCellBg || 'rgba(154, 172, 196, 0.83)', '9AACC4');

  // Table body panel: Canva fills the Topic/Place/Time body area with a
  // white silk texture at 53% opacity over the starry background. Draw it
  // once behind the rows; the per-row flat content rects are then skipped
  // so the texture shows through (flat fill is the fallback if the image
  // cannot be loaded).
  let panelImageData = null;
  const panelImage = t.fills?.contentCellBgImage || '';
  const panelOpacity = t.fills?.contentCellBgImageOpacity ?? 0.53;
  if (panelImage) {
    panelImageData = await assetLoader(panelImage);
  }
  if (panelImageData) {
    slide.addImage({
      data: panelImageData,
      x: pxToIn(xTopic),
      y: pxToIn(tableY + headerH),
      w: pxToIn(wTopic + wPlace + wTime),
      h: pxToIn(tableBodyHeight),
      transparency: Math.round((1 - panelOpacity) * 100)
    });
  }

  let currentY = tableY + headerH;
  const rowRects = [];

  weightedDayRows.forEach((row, dayIdx) => {
    const isLastDay = dayIdx === weightedDayRows.length - 1;
    const rawH = Math.round((row.computedWeight / totalWeight) * tableBodyHeight);
    const dayHeight = isLastDay ? Math.max(10, tableY + tableH - currentY) : rawH;
    const rowY = currentY;
    currentY += dayHeight;

    rowRects.push({ y: rowY, h: dayHeight, isLeave: !!row.isLeave, isLastDay });

    // Cell Backgrounds (day column is solid; content columns show the
    // silk panel image when loaded, else the flat fill)
    slide.addShape(pptx.ShapeType.rect, {
      x: pxToIn(xDay),
      y: pxToIn(rowY),
      w: pxToIn(wDay),
      h: pxToIn(dayHeight),
      fill: { color: dayCellBg.color, transparency: dayCellBg.transparency },
      line: { type: 'none' }
    });

    if (!panelImageData) {
      slide.addShape(pptx.ShapeType.rect, {
        x: pxToIn(xTopic),
        y: pxToIn(rowY),
        w: pxToIn(wTopic + wPlace + wTime),
        h: pxToIn(dayHeight),
        fill: { color: contentCellBg.color, transparency: contentCellBg.transparency },
        line: { type: 'none' }
      });
    }

    // Column 1: Day Name + Date
    const dayNameDisplay = cf.dayNameFormat === 'short' ? row.weekdayShort : row.weekdayFull;
    const dateDisplay = formatDateWithFormat(row.date || row.dateStr, cf.dateFormat);
    const baseDaySize = ts.dayText?.size || 40;
    const dayFontSize = dayNameDisplay.length > 7 ? Math.min(baseDaySize, 35) : baseDaySize;
    const dateFontSize = ts.dayDate?.size || Math.round(dayFontSize * 0.72);
    const dayTextCol = parseCssColor(ts.dayText?.color || '#041f4b', '041F4B');
    const dayDateCol = parseCssColor(ts.dayDate?.color || ts.dayText?.color || '#041f4b', '041F4B');

    const dayRuns = [
      {
        text: dayNameDisplay,
        options: {
          fontFace: canvaFont(ts.dayText?.fontFamily || 'Lilita One'),
          fontSize: pxToPt(dayFontSize),
          bold: (ts.dayText?.weight || 400) >= 600,
          underline: ts.dayText?.underline ? { style: 'sng' } : undefined,
          color: dayTextCol.color,
          breakLine: !!(ts.dayDate?.visible !== false && dateDisplay)
        }
      }
    ];
    if (ts.dayDate?.visible !== false && dateDisplay) {
      dayRuns.push({
        text: dateDisplay,
        options: {
          fontFace: canvaFont(ts.dayDate?.fontFamily || ts.dayText?.fontFamily || 'Lilita One'),
          fontSize: pxToPt(dateFontSize),
          bold: (ts.dayDate?.weight || 400) >= 600,
          underline: ts.dayDate?.underline ? { style: 'sng' } : undefined,
          color: dayDateCol.color
        }
      });
    }

    slide.addText(dayRuns, {
      x: pxToIn(xDay + 8),
      y: pxToIn(rowY + 4),
      w: pxToIn(wDay - 16),
      h: pxToIn(dayHeight - 8),
      align: 'center',
      valign: 'middle',
      margin: 0
    });

    // Case A: Leave Day
    if (row.isLeave) {
      const leaveSt = ts.leaveText || {};
      const leaveCol = parseCssColor(leaveSt.color || '#90f0e0', '90F0E0');
      slide.addText(row.leaveNote || cf.specialTexts?.leaveDefault || 'Study leave', {
        x: pxToIn(xTopic + 12),
        y: pxToIn(rowY + 4),
        w: pxToIn(wTopic + wPlace - 24),
        h: pxToIn(dayHeight - 8),
        fontFace: canvaFont(leaveSt.fontFamily || 'Lilita One'),
        fontSize: pxToPt(leaveSt.size || 54),
        bold: (leaveSt.weight || 400) >= 600,
        underline: leaveSt.underline ? { style: 'sng' } : undefined,
        color: leaveCol.color,
        align: 'center',
        valign: 'middle',
        margin: 0
      });
    } else if (row.isOff) {
      // Case B: OFF Day
      const offSt = ts.offText || {};
      const offCol = parseCssColor(offSt.color || '#041f4b', '041F4B');
      slide.addText(cf.specialTexts?.off || 'OFF', {
        x: pxToIn(xTopic + 12),
        y: pxToIn(rowY + 4),
        w: pxToIn(wTopic - 24),
        h: pxToIn(dayHeight - 8),
        fontFace: canvaFont(offSt.fontFamily || 'Fredoka'),
        fontSize: pxToPt(offSt.size || 50),
        bold: (offSt.weight || 400) >= 600,
        underline: offSt.underline ? { style: 'sng' } : undefined,
        color: offCol.color,
        align: 'center',
        valign: 'middle',
        margin: 0
      });
    } else {
      // Case C: Normal Sessions
      const nSess = Math.max(1, row.sessions.length);
      const slotH = dayHeight / nSess;

      row.sessions.forEach((session, sIdx) => {
        const slotY = rowY + sIdx * slotH;

        // Inner horizontal divider for Topic & Time (thin filled rect, not a
        // zero-height line shape — Canva's importer rotates those)
        if (sIdx > 0) {
          addHLineRect(slide, pptx, pxToIn(xTopic), pxToIn(slotY), pxToIn(wTopic), innerCol.color, innerCol.transparency, pxToPt(innerW));
          addHLineRect(slide, pptx, pxToIn(xTime), pxToIn(slotY), pxToIn(wTime), innerCol.color, innerCol.transparency, pxToPt(innerW));
        }

        // Topic Cell: Title line + Topics.
        // Recorded sessions (e.g. Communication) appear in Canva as a bare
        // subject word — no "= Type >" prefix — at place-text size.
        const isRecordedSession = session.status === 'recorded';
        const prefixGlyph = cf.titleGlyphs?.prefix || '=';
        const prefixCol = parseCssColor(cf.titleGlyphs?.prefixColor || ts.dayText?.color || '#041f4b', '041F4B');
        const separatorGlyph = cf.titleGlyphs?.separator || '>';
        const separatorCol = parseCssColor(cf.titleGlyphs?.separatorColor || '#000000', '000000');
        const typeLabel = getTypeLabel(session.type, session.number);
        const typeCol = parseCssColor(ts.sessionType?.color || '#e0c274', 'E0C274');
        const subjCol = parseCssColor(getSubjectColor(session.subject), 'D9D9D9');

        const baseTitleSize = ts.sessionType?.size || 39;
        const titleScale = isRecordedSession ? 1 : estimateTitleScale(prefixGlyph, typeLabel, separatorGlyph, session.subject);
        const activeTitlePt = isRecordedSession
          ? pxToPt(ts.placeText?.size || 50)
          : pxToPt(Math.round(baseTitleSize * titleScale));
        const titleFont = canvaFont(ts.sessionType?.fontFamily || 'Fredoka');
        const titleBold = (ts.sessionType?.weight || 600) >= 600;
        const subjFont = canvaFont(ts.sessionSubject?.fontFamily || titleFont);
        const subjBold = (ts.sessionSubject?.weight || ts.sessionType?.weight || 600) >= 600;

        const hasTopics = Array.isArray(session.topics) && session.topics.length > 0;
        const sessionRuns = isRecordedSession
          ? [
            {
              text: session.subject || '',
              options: {
                fontFace: subjFont,
                fontSize: activeTitlePt,
                bold: subjBold,
                color: subjCol.color,
                breakLine: hasTopics
              }
            }
          ]
          : [
            {
              text: `${prefixGlyph} `,
              options: {
                fontFace: titleFont,
                fontSize: activeTitlePt,
                bold: titleBold,
                color: prefixCol.color
              }
            },
            {
              text: typeLabel,
              options: {
                fontFace: titleFont,
                fontSize: activeTitlePt,
                bold: titleBold,
                color: typeCol.color,
                underline: ts.sessionType?.underline !== false ? { style: 'sng', color: typeCol.color } : undefined
              }
            },
            {
              text: ` ${separatorGlyph} `,
              options: {
                fontFace: titleFont,
                fontSize: activeTitlePt,
                bold: titleBold,
                color: separatorCol.color
              }
            },
            {
              text: session.subject || '',
              options: {
                fontFace: subjFont,
                fontSize: activeTitlePt,
                bold: subjBold,
                color: subjCol.color,
                breakLine: hasTopics
              }
            }
          ];

        if (hasTopics) {
          const topicColor = parseCssColor(ts.topicLine?.color || '#041f4b', '041F4B');
          const topicFont = canvaFont(ts.topicLine?.fontFamily || 'Fredoka');
          const topicBold = (ts.topicLine?.weight || 600) >= 600;
          const topicUnderlined = ts.topicLine?.underline !== false;
          const baseTopicSize = ts.topicLine?.size || 28;

          session.topics.forEach((tItem, tIdx) => {
            const text = typeof tItem === 'object' && tItem !== null
              ? `${tItem.label ? tItem.label + ': ' : ''}${tItem.text}`
              : String(tItem || '');
            // A recorded session whose topic just repeats its subject
            // shows no topic line in Canva.
            if (isRecordedSession && String(text).trim().toLowerCase() === String(session.subject || '').trim().toLowerCase()) {
              return;
            }
            const topicFontSize = text.length > 55
              ? Math.min(baseTopicSize, 23)
              : text.length > 35
              ? Math.min(baseTopicSize, 25)
              : baseTopicSize;

            sessionRuns.push({
              text: `(${text})`,
              options: {
                fontFace: topicFont,
                fontSize: pxToPt(topicFontSize),
                bold: topicBold,
                color: topicColor.color,
                underline: topicUnderlined ? { style: 'sng', color: topicColor.color } : undefined,
                breakLine: tIdx < session.topics.length - 1
              }
            });
          });
        }

        slide.addText(sessionRuns, {
          x: pxToIn(xTopic + 10),
          y: pxToIn(slotY + 2),
          w: pxToIn(wTopic - 20),
          h: pxToIn(slotH - 4),
          align: 'center',
          valign: 'middle',
          margin: 0
        });

        // Time Cell (Canva leaves it empty for recorded sessions)
        const isRecorded = session.status === 'recorded';
        const timeDisplay = isRecorded
          ? (cf.specialTexts?.recordedTime ?? '')
          : formatTimeWithFormat(session.start, session.end, cf.timeFormat);
        const timeCol = parseCssColor(ts.timeText?.color || '#041f4b', '041F4B');

        slide.addText(timeDisplay, {
          x: pxToIn(xTime + 8),
          y: pxToIn(slotY + 2),
          w: pxToIn(wTime - 16),
          h: pxToIn(slotH - 4),
          fontFace: canvaFont(ts.timeText?.fontFamily || 'Fredoka'),
          fontSize: pxToPt(ts.timeText?.size || 44),
          bold: (ts.timeText?.weight || 600) >= 600,
          underline: ts.timeText?.underline ? { style: 'sng' } : undefined,
          color: timeCol.color,
          align: 'center',
          valign: 'middle',
          margin: 0
        });
      });

      // Place Cell (grouped spans)
      let placeY = rowY;
      (row.placeGroups || []).forEach((group, pIdx) => {
        const groupH = (group.span / nSess) * dayHeight;
        if (pIdx > 0) {
          addHLineRect(slide, pptx, pxToIn(xPlace), pxToIn(placeY), pxToIn(wPlace), innerCol.color, innerCol.transparency, pxToPt(innerW));
        }

        const isRecordedGroup = group.status === 'recorded'
          || group.place === (cf.specialTexts?.recordedPlace || 'recorded')
          || (typeof group.place === 'string' && group.place.toLowerCase() === 'recorded');
        const activeStyle = (isRecordedGroup ? ts.recordedText : ts.placeText) || {};
        const placeCol = parseCssColor(activeStyle.color || '#041f4b', '041F4B');
        const placeDisplay = isRecordedGroup
          ? (cf.specialTexts?.recordedPlace ?? 'recorded')
          : group.place;

        slide.addText(placeDisplay || '', {
          x: pxToIn(xPlace + 8),
          y: pxToIn(placeY + 2),
          w: pxToIn(wPlace - 16),
          h: pxToIn(groupH - 4),
          fontFace: canvaFont(activeStyle.fontFamily || 'Fredoka'),
          fontSize: pxToPt(activeStyle.size || 50),
          bold: (activeStyle.weight || 600) >= 600,
          underline: activeStyle.underline ? { style: 'sng' } : undefined,
          color: placeCol.color,
          align: 'center',
          valign: 'middle',
          margin: 0
        });

        placeY += groupH;
      });
    }

    // Bottom-right page number in last day row. Canva uses its neutral
    // sans (CanvaSans) at ~34px, black — Arimo maps to Open Sans here.
    if (isLastDay && t.footer?.showPageNumber !== false) {
      slide.addText(String(pageNumber), {
        x: pxToIn(xTime),
        y: pxToIn(rowY + dayHeight - 40),
        w: pxToIn(wTime - 12),
        h: pxToIn(32),
        fontFace: canvaFont('Arimo'),
        fontSize: pxToPt(34),
        color: '000000',
        align: 'right',
        valign: 'bottom',
        margin: 0
      });
    }
  });

  // ---------------------------------------------------------------------------
  // 4. TABLE GRID BORDERS (VECTOR LINES & OUTER FRAME)
  // ---------------------------------------------------------------------------
  const borderPt = pxToPt(borderW);

  // Horizontal line below header (internal divider: navy)
  addHLineRect(slide, pptx, pxToIn(tableX), pxToIn(tableY + headerH), pxToIn(tableW), dividerCol.color, dividerCol.transparency, borderPt);

  // Horizontal lines between day rows (internal dividers: navy)
  rowRects.forEach((r) => {
    if (!r.isLastDay) {
      addHLineRect(slide, pptx, pxToIn(tableX), pxToIn(r.y + r.h), pxToIn(tableW), dividerCol.color, dividerCol.transparency, borderPt);
    }
  });

  // Vertical column dividers (header + each row, skipping Topic|Place divider on Leave rows)
  // Always draw Day|Topic and Place|Time for full table height
  [xTopic, xTime].forEach((colX) => {
    addVLineRect(slide, pptx, pxToIn(colX), pxToIn(tableY), pxToIn(tableH), dividerCol.color, dividerCol.transparency, borderPt);
  });

  // Topic|Place divider in header
  addVLineRect(slide, pptx, pxToIn(xPlace), pxToIn(tableY), pxToIn(headerH), dividerCol.color, dividerCol.transparency, borderPt);
  // Topic|Place divider in each non-leave row
  rowRects.forEach((r) => {
    if (!r.isLeave) {
      addVLineRect(slide, pptx, pxToIn(xPlace), pxToIn(r.y), pxToIn(r.h), dividerCol.color, dividerCol.transparency, borderPt);
    }
  });

  // Outer table border frame: 4 thin filled rectangles (same edges, same
  // width) instead of one bordered rect, so no edge can rotate or drop out
  // in Canva's PPTX importer.
  addHLineRect(slide, pptx, pxToIn(tableX), pxToIn(tableY), pxToIn(tableW), borderCol.color, borderCol.transparency, borderPt);
  addHLineRect(slide, pptx, pxToIn(tableX), pxToIn(tableY + tableH), pxToIn(tableW), borderCol.color, borderCol.transparency, borderPt);
  addVLineRect(slide, pptx, pxToIn(tableX), pxToIn(tableY), pxToIn(tableH), borderCol.color, borderCol.transparency, borderPt);
  addVLineRect(slide, pptx, pxToIn(tableX + tableW), pxToIn(tableY), pxToIn(tableH), borderCol.color, borderCol.transparency, borderPt);

  // ---------------------------------------------------------------------------
  // 5. FOOTER SECTION
  // ---------------------------------------------------------------------------
  const footerSt = ts.footerText || {};
  const footerCol = parseCssColor(footerSt.color || '#ffffff', 'FFFFFF');
  const footerFont = canvaFont(footerSt.fontFamily || 'Grand Hotel');
  const footerPt = pxToPt(footerSt.size || 47);
  const footerBold = (footerSt.weight || 400) >= 600;

  slide.addText(footerLeftText, {
    x: pxToIn(50),
    y: pxToIn(1946),
    w: pxToIn(650),
    h: pxToIn(42),
    fontFace: footerFont,
    fontSize: footerPt,
    bold: footerBold,
    underline: footerSt.underline ? { style: 'sng' } : undefined,
    color: footerCol.color,
    align: 'left',
    valign: 'middle',
    margin: 0
  });

  slide.addText(footerRightText, {
    x: pxToIn(1414 - 46 - 650),
    y: pxToIn(1946),
    w: pxToIn(650),
    h: pxToIn(42),
    fontFace: footerFont,
    fontSize: footerPt,
    bold: footerBold,
    underline: footerSt.underline ? { style: 'sng' } : undefined,
    color: footerCol.color,
    align: 'right',
    valign: 'middle',
    margin: 0
  });

  return pptx;
}

/**
 * Generate and download Canva-editable PPTX in browser.
 */
export async function exportCanvaPptx(params, filename) {
  const pptx = await buildCanvaPptx(params);
  await pptx.writeFile({ fileName: filename });
}
