import { useState, useEffect, useRef } from 'preact/hooks';
import { generateQrDataUrl } from '../utils/qrUtils';
import { buildWeekSchedule } from '../utils/dataUtils';
import { ensureFontsLoaded } from '../utils/fontLoader.js';
import { QuickEditable } from './QuickEdit';
import {
  mergeThemeWithDefaults,
  resolvePlaceholders,
  buildTextShadow,
  formatTimeWithFormat,
  formatDateWithFormat,
  formatSessionTypeLabel,
  registerCustomFont
} from '../utils/themeUtils';

/**
 * SessionTitle Component:
 * - Allows title (session type > subject) to wrap to two lines, centered, no ellipsis
 * - Uses the same font (Fredoka 600) and same inherited font size
 * - If it still does not fit on 2 lines or horizontally, shrinks font in small steps down to 70%
 */
function SessionTitle({
  prefixGlyph,
  prefixColor,
  typeLabel,
  separatorGlyph,
  separatorColor,
  subject,
  subjectColor,
  ts,
  quickEdit,
  typeTarget,
  subjectTarget,
  onQuickEdit
}) {
  const containerRef = useRef(null);
  const baseSize = ts.sessionType?.size || 39;
  const [scale, setScale] = useState(() => {
    // Initial estimate based on character length to minimize reflow
    const totalChars = (prefixGlyph?.length || 1) + (typeLabel?.length || 6) + (separatorGlyph?.length || 1) + (subject?.length || 0) + 4;
    if (totalChars > 75) return 0.70;
    if (totalChars > 68) return 0.75;
    if (totalChars > 62) return 0.80;
    if (totalChars > 56) return 0.85;
    if (totalChars > 50) return 0.90;
    if (totalChars > 45) return 0.95;
    return 1.0;
  });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    // Small steps down to 70%: 1.0, 0.95, 0.90, 0.85, 0.80, 0.75, 0.70
    const steps = [1.0, 0.95, 0.90, 0.85, 0.80, 0.75, 0.70];

    for (const step of steps) {
      const candidateSize = Math.round(baseSize * step);
      el.style.fontSize = `${candidateSize}px`;

      // Allow wrap to 2 lines without clipping:
      const maxTwoLineHeight = Math.ceil(candidateSize * 1.15 * 2.35);
      const renderedHeight = el.getBoundingClientRect().height || el.scrollHeight;
      const isOverflowingHeight = renderedHeight > maxTwoLineHeight;
      const isOverflowingWidth = el.scrollWidth > el.clientWidth + 2;

      if (!isOverflowingHeight && !isOverflowingWidth) {
        setScale(step);
        return;
      }
    }

    setScale(0.70);
    el.style.fontSize = `${Math.round(baseSize * 0.70)}px`;
  }, [prefixGlyph, typeLabel, separatorGlyph, subject, baseSize]);

  const activeFontSize = Math.round(baseSize * scale);
  const fontFamily = ts.sessionType?.fontFamily || 'Fredoka';
  const fontWeight = ts.sessionType?.weight || 600;

  return (
    <div
      ref={containerRef}
      data-role="sessionTitle"
      className="text-center w-full max-w-full"
      style={{
        fontFamily,
        fontSize: `${activeFontSize}px`,
        fontWeight,
        lineHeight: 1.15,
        textAlign: 'center',
        wordBreak: 'break-word',
        overflowWrap: 'break-word',
        whiteSpace: 'normal',
        overflow: 'visible'
      }}
    >
      <span
        style={{
          color: prefixColor,
          marginRight: '6px',
          textShadow: buildTextShadow(ts.dayText?.shadow)
        }}
      >
        {prefixGlyph}
      </span>
      <QuickEditable
        enabled={quickEdit}
        value={typeLabel}
        dataRole="sessionType"
        ariaLabel="Edit session type and number, for example Tut.1"
        onCommit={(v) => onQuickEdit && typeTarget && onQuickEdit(typeTarget, v)}
        style={{
          fontFamily,
          fontSize: 'inherit',
          fontWeight,
          color: ts.sessionType?.color || '#e0c274',
          textDecoration: ts.sessionType?.underline !== false ? 'underline' : 'none',
          textDecorationColor: ts.sessionType?.color || '#e0c274',
          textShadow: buildTextShadow(ts.sessionType?.shadow)
        }}
      />
      <span
        style={{
          color: separatorColor,
          margin: '0 6px'
        }}
      >
        {separatorGlyph}
      </span>
      <QuickEditable
        enabled={quickEdit}
        value={subject}
        dataRole="sessionSubject"
        ariaLabel="Edit subject"
        onCommit={(v) => onQuickEdit && subjectTarget && onQuickEdit(subjectTarget, v)}
        style={{
          fontFamily: ts.sessionSubject?.fontFamily || fontFamily,
          fontSize: 'inherit',
          fontWeight: ts.sessionSubject?.weight || fontWeight,
          color: subjectColor,
          textShadow: buildTextShadow(ts.sessionSubject?.shadow)
        }}
      />
    </div>
  );
}

export function SchedulePage({
  moduleInfo,
  section,
  week,
  theme,
  subjects = [],
  sessionTypes = [],
  pageRef,
  pageNumber = 1,
  showOffDays = true,
  // Floating quick-edit mode: when true, every data-backed text on the page
  // becomes clickable inline-editable. Edits commit through onQuickEdit,
  // which App routes into the same setSchedule / handleThemeChange path the
  // Edit menu uses. Offscreen/print instances leave these unset.
  quickEdit = false,
  onQuickEdit = null
}) {
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [overflowCount, setOverflowCount] = useState(0);
  const internalPageRef = useRef(null);

  const handleRef = (node) => {
    internalPageRef.current = node;
    if (typeof pageRef === 'function') {
      pageRef(node);
    } else if (pageRef) {
      pageRef.current = node;
    }
  };

  // Detect text overflow on render
  useEffect(() => {
    const el = internalPageRef.current;
    if (!el) return;
    const timer = setTimeout(() => {
      let count = 0;
      const textNodes = el.querySelectorAll('div, span, h1');
      textNodes.forEach(node => {
        if (node.children.length === 0 && node.textContent?.trim()) {
          if (node.scrollWidth > node.clientWidth + 4 && node.clientWidth > 0 && node.clientHeight > 0) {
            count++;
          }
        }
      });
      setOverflowCount(count);
    }, 150);
    return () => clearTimeout(timer);
  }, [moduleInfo, section, week, theme]);

  // Always work with normalized themeVersion structure
  const t = mergeThemeWithDefaults(theme);

  // Ensure self-hosted Canva design fonts are loaded
  useEffect(() => {
    ensureFontsLoaded();
  }, []);

  // Register any custom font files
  useEffect(() => {
    if (Array.isArray(t.assets?.customFonts)) {
      t.assets.customFonts.forEach(font => {
        if (font.name && font.dataUrl) {
          registerCustomFont(font.name, font.dataUrl);
        }
      });
    }
  }, [t.assets?.customFonts]);

  // Handle QR code generation
  useEffect(() => {
    const showQr = t.assets?.showQr ?? t.showQr ?? true;
    const qrType = t.assets?.qrType ?? t.qrType ?? 'image';
    const qrUrl = t.assets?.qrUrl ?? t.qrUrl;
    const qrImage = t.assets?.qrImage ?? t.qrImage ?? './assets/qr.png';

    if (showQr && qrType === 'url' && qrUrl) {
      generateQrDataUrl(qrUrl, { width: 140 }).then(url => {
        setQrDataUrl(url);
      });
    } else if (qrType === 'image' && qrImage) {
      setQrDataUrl(qrImage);
    } else {
      setQrDataUrl('');
    }
  }, [t.assets?.showQr, t.assets?.qrType, t.assets?.qrUrl, t.assets?.qrImage]);

  // Process schedule rows for this section and week
  const dayRows = buildWeekSchedule(moduleInfo, section, week, { showOffDays });

  // Quick-edit commit helper: one target descriptor per editable text.
  const commitEdit = (target) => (newValue) => {
    if (typeof onQuickEdit === 'function') onQuickEdit(target, newValue);
  };
  // Index of a session inside week.sessions (rows hold the same object
  // references, so indexOf identifies the session to update).
  const sessionIndexOf = (session) => (Array.isArray(week?.sessions) ? week.sessions.indexOf(session) : -1);

  // Subject color mapping — exact colours from the Canva original
  // (design DAHU6ZmsMsk, pages 1 and 3 PDF exports)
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
    const clean = subjectName.trim().toLowerCase();
    const foundColor = subjectColorMap[clean];
    if (!foundColor) return '#d9d9d9';
    const lower = foundColor.trim().toLowerCase();
    if (lower === '#ffffff' || lower === '#fff' || lower === 'white' || lower.startsWith('rgb(255,255,255)') || lower.startsWith('rgb(255, 255, 255)')) {
      return '#d9d9d9';
    }
    return foundColor;
  };

  // Session type mapping
  const customTypeLabels = t.contentFormats?.sessionTypeLabels || {};
  const getTypeLabel = (typeKey, number) => {
    return formatSessionTypeLabel(typeKey, number, customTypeLabels, sessionTypes);
  };

  // Placeholder context
  const placeholderContext = {
    module: moduleInfo?.title || t.moduleTitle || 'Foundation',
    term: moduleInfo?.term || t.termText || '1st Term',
    week: String(week?.n || 1),
    letter: section?.letter || 'A',
    number: String(section?.number || 1)
  };

  // Resolved dynamic texts
  const sectionLabelText = section?.label || resolvePlaceholders(
    t.contentFormats?.templates?.sectionLabel || 'Group ({letter}) Section {number}',
    placeholderContext
  );
  const footerLeftText = resolvePlaceholders(
    t.contentFormats?.templates?.footerLeft || t.footerLeft || 'Dr.Omar Medhat',
    placeholderContext
  );
  const footerRightText = resolvePlaceholders(
    t.contentFormats?.templates?.footerRight || t.footerRight || 'Medscope Alex Medicine',
    placeholderContext
  );

  // Geometry calculations
  const geo = t.geometry;
  const offWeight = geo.rowWeightRules?.offWeight || 1.25;
  const minSessionWeight = geo.rowWeightRules?.minSessionWeight || 1.25;
  const manualOverrides = geo.manualRowHeightOverrides || {};

  // Compute weights per day (respecting rules and manual overrides)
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
  const tableBodyHeight = geo.tableHeight - geo.headerRowHeight;

  // Header Layout shortcuts
  const hl = t.headerLayout;
  const ts = t.textStyles;
  const cf = t.contentFormats;

  // Internal grid dividers are navy in the Canva original; the outer table
  // frame is light. Older saved themes have no divider colour, so fall back
  // to the border colour.
  const dividerColor = geo.tableDividerColor || geo.tableBorderColor;
  // Table body panel: the Canva original fills the Topic/Place/Time body
  // area with a white silk texture at 53% opacity over the starry
  // background. When the panel image is set, content cells go transparent
  // and the panel shows through; otherwise the flat fill is used.
  const panelImage = t.fills?.contentCellBgImage || '';
  const panelOpacity = t.fills?.contentCellBgImageOpacity ?? 0.53;
  const contentBg = panelImage ? 'transparent' : t.fills.contentCellBg;

  return (
    <div
      ref={handleRef}
      data-testid="schedule-page-canvas"
      className={`schedule-page relative select-none${quickEdit ? ' quick-edit-on' : ''}`}
      style={{
        width: `${geo.canvasWidth}px`,
        height: `${geo.canvasHeight}px`,
        minWidth: `${geo.canvasWidth}px`,
        maxWidth: `${geo.canvasWidth}px`,
        minHeight: `${geo.canvasHeight}px`,
        maxHeight: `${geo.canvasHeight}px`,
        boxSizing: 'border-box',
        position: 'relative',
        overflow: 'hidden',
        backgroundColor: t.background.color || '#091228'
      }}
    >
      {/* Visible warning badge when text could not fit */}
      {overflowCount > 0 && (
        <div
          data-no-print
          data-testid="overflow-warning-badge"
          className="absolute top-3 left-1/2 -translate-x-1/2 bg-amber-500 text-slate-950 font-black text-xs px-3.5 py-1.5 rounded-full shadow-2xl border-2 border-amber-300 flex items-center gap-1.5 z-50 animate-bounce pointer-events-auto cursor-help"
          title={`${overflowCount} text element(s) exceed cell bounds`}
        >
          <span>⚠️</span>
          <span>Text Fit Warning ({overflowCount} cell{overflowCount > 1 ? 's' : ''} clipped)</span>
        </div>
      )}
      {/* BACKGROUND IMAGE & ATMOSPHERE */}
      {t.background.type === 'image' && t.background.image && (
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            backgroundImage: `url(${t.background.image})`,
            backgroundSize: t.background.fitMode || '100% 100%',
            backgroundPosition: t.background.position || 'center',
            backgroundRepeat: 'no-repeat',
            filter: `brightness(${t.background.brightness !== undefined ? t.background.brightness : 1.0})`
          }}
        />
      )}

      {/* DARKEN OVERLAY */}
      {t.background.darkenOverlay > 0 && (
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            backgroundColor: `rgba(0, 0, 0, ${t.background.darkenOverlay})`
          }}
        />
      )}

      {/* ============================================================== */}
      {/* 1. HEADER SECTION (Configurable x, y, w, h, visibility)       */}
      {/* ============================================================== */}

      {/* TOP LEFT: Week Label */}
      {hl.weekLabel?.visible !== false && (
        <div
          className="absolute flex items-center justify-start"
          style={{
            left: `${hl.weekLabel?.x ?? 13}px`,
            top: `${hl.weekLabel?.y ?? 2}px`,
            width: `${hl.weekLabel?.width ?? 320}px`,
            height: `${hl.weekLabel?.height ?? 128}px`
          }}
        >
          <QuickEditable
            enabled={quickEdit}
            value={`Week ${week?.n || 1}`}
            dataRole="weekLabel"
            ariaLabel="Edit week number, for example Week 1"
            onCommit={commitEdit({ kind: 'week-number', weekN: week?.n })}
            style={{
              fontFamily: ts.weekLabel?.fontFamily || 'Grand Hotel',
              fontSize: `${ts.weekLabel?.size || 107}px`,
              fontWeight: ts.weekLabel?.weight || 400,
              lineHeight: 1,
              color: ts.weekLabel?.color || '#e0c274',
              textShadow: buildTextShadow(ts.weekLabel?.shadow),
              textDecoration: ts.weekLabel?.underline ? 'underline' : 'none',
              letterSpacing: ts.weekLabel?.letterSpacing || '0px'
            }}
          />
        </div>
      )}

      {/* TOP LEFT: Term Label */}
      {hl.termLabel?.visible !== false && (
        <div
          className="absolute flex items-center justify-start"
          style={{
            left: `${hl.termLabel?.x ?? 25}px`,
            top: `${hl.termLabel?.y ?? 110}px`,
            width: `${hl.termLabel?.width ?? 250}px`,
            height: `${hl.termLabel?.height ?? 46}px`
          }}
        >
          <QuickEditable
            enabled={quickEdit}
            value={moduleInfo?.term || t.termText || '1st Term'}
            dataRole="termLabel"
            ariaLabel="Edit term"
            onCommit={commitEdit({ kind: 'module-term' })}
            style={{
              fontFamily: ts.termLabel?.fontFamily || 'Poppins',
              fontSize: `${ts.termLabel?.size || 39}px`,
              fontWeight: ts.termLabel?.weight || 700,
              lineHeight: 1.1,
              color: ts.termLabel?.color || '#ffffff',
              textShadow: buildTextShadow(ts.termLabel?.shadow),
              textDecoration: ts.termLabel?.underline ? 'underline' : 'none',
              letterSpacing: ts.termLabel?.letterSpacing || '0px'
            }}
          />
        </div>
      )}

      {/* TOP CENTER: Module Title */}
      {hl.moduleTitle?.visible !== false && (() => {
        const baseModuleSize = ts.moduleTitle?.size || 111;
        const moduleTitleText = moduleInfo?.title || t.moduleTitle || 'Foundation';
        const moduleTitleFontSize = moduleTitleText.length > 20
          ? Math.min(baseModuleSize, 56)
          : moduleTitleText.length > 14
          ? Math.min(baseModuleSize, 72)
          : moduleTitleText.length > 10
          ? Math.min(baseModuleSize, 88)
          : baseModuleSize;

        return (
          <div
            className="absolute flex items-center justify-center text-center"
            style={{
              left: `${hl.moduleTitle?.x ?? 342}px`,
              top: `${hl.moduleTitle?.y ?? 15}px`,
              width: `${hl.moduleTitle?.width ?? 730}px`,
              height: `${hl.moduleTitle?.height ?? 133}px`
            }}
          >
            <QuickEditable
              enabled={quickEdit}
              value={moduleTitleText}
              dataRole="moduleTitle"
              ariaLabel="Edit module title"
              onCommit={commitEdit({ kind: 'module-title' })}
              style={{
                fontFamily: ts.moduleTitle?.fontFamily || 'Poppins',
                fontSize: `${moduleTitleFontSize}px`,
                fontWeight: ts.moduleTitle?.weight || 800,
                lineHeight: 1,
                color: ts.moduleTitle?.color || '#041f4b',
                textShadow: buildTextShadow(ts.moduleTitle?.shadow),
                letterSpacing: ts.moduleTitle?.letterSpacing || '0.01em',
                textDecoration: ts.moduleTitle?.underline ? 'underline' : 'none',
                maxWidth: '100%',
                whiteSpace: 'nowrap'
              }}
            />
          </div>
        );
      })()}

      {/* TOP CENTER: Section Label */}
      {hl.sectionLabel?.visible !== false && (
        <div
          className="absolute flex items-center justify-center text-center"
          style={{
            left: `${hl.sectionLabel?.x ?? 342}px`,
            top: `${hl.sectionLabel?.y ?? 137}px`,
            width: `${hl.sectionLabel?.width ?? 730}px`,
            height: `${hl.sectionLabel?.height ?? 94}px`
          }}
        >
          <QuickEditable
            enabled={quickEdit}
            value={sectionLabelText}
            dataRole="sectionLabel"
            testId="header-section-label"
            ariaLabel="Edit section label"
            onCommit={commitEdit({ kind: 'section-label', sectionId: section?.id })}
            style={{
              fontFamily: ts.sectionLabel?.fontFamily || 'Grand Hotel',
              fontSize: `${ts.sectionLabel?.size || 79}px`,
              fontWeight: ts.sectionLabel?.weight || 400,
              lineHeight: 1,
              color: ts.sectionLabel?.color || '#e0c274',
              textShadow: buildTextShadow(ts.sectionLabel?.shadow),
              textDecoration: ts.sectionLabel?.underline ? 'underline' : 'none',
              letterSpacing: ts.sectionLabel?.letterSpacing || '0px',
              maxWidth: '100%',
              whiteSpace: 'nowrap'
            }}
          />
        </div>
      )}

      {/* TOP RIGHT: QR Code — sharp white square, like the Canva original */}
      {hl.qrCode?.visible !== false && (
        <div
          className="absolute bg-white p-1.5 flex items-center justify-center overflow-hidden"
          style={{
            left: `${hl.qrCode?.x ?? 1048}px`,
            top: `${hl.qrCode?.y ?? 17}px`,
            width: `${hl.qrCode?.width ?? 140}px`,
            height: `${hl.qrCode?.height ?? 140}px`
          }}
        >
          <img
            src={qrDataUrl || t.assets?.qrImage || './assets/qr.png'}
            alt="QR Code"
            className="w-full h-full object-contain"
          />
        </div>
      )}

      {/* TOP RIGHT: Brand Logo */}
      {hl.logo?.visible !== false && (
        <div
          className="absolute flex items-center justify-center"
          style={{
            left: `${hl.logo?.x ?? 1181}px`,
            top: `${hl.logo?.y ?? 0}px`,
            width: `${hl.logo?.width ?? 233}px`,
            height: `${hl.logo?.height ?? 197}px`
          }}
        >
          <img
            src={t.assets?.logoImage || './assets/logo.png'}
            alt="Medscope Logo"
            className="max-w-full max-h-full object-contain"
          />
        </div>
      )}

      {/* ============================================================== */}
      {/* 2. MAIN TABLE                                                  */}
      {/* ============================================================== */}
      <div
        className="absolute flex flex-col"
        style={{
          left: `${geo.tableX}px`,
          top: `${geo.tableY}px`,
          width: `${geo.tableWidth}px`,
          height: `${geo.tableHeight}px`,
          border: `${geo.tableBorderWidth}px solid ${geo.tableBorderColor}`,
          borderRadius: `${geo.tableBorderRadius}px`,
          overflow: 'hidden',
          boxSizing: 'border-box'
        }}
      >
        {/* SILK PANEL behind the table body (Topic/Place/Time columns) */}
        {panelImage && (
          <div
            className="absolute pointer-events-none"
            style={{
              left: `${geo.columnWidths.day}px`,
              top: `${geo.headerRowHeight}px`,
              right: '0',
              bottom: '0',
              backgroundImage: `url(${panelImage})`,
              backgroundSize: '100% 100%',
              backgroundPosition: 'center',
              backgroundRepeat: 'no-repeat',
              opacity: panelOpacity,
              zIndex: 0
            }}
          />
        )}
        {/* TABLE HEADER ROW */}
        <div
          style={{
            height: `${geo.headerRowHeight}px`,
            minHeight: `${geo.headerRowHeight}px`,
            maxHeight: `${geo.headerRowHeight}px`,
            display: 'grid',
            gridTemplateColumns: `${geo.columnWidths.day}px ${geo.columnWidths.topic}px ${geo.columnWidths.place}px ${geo.columnWidths.time}px`,
            background: t.fills.tableHeaderBg,
            borderBottom: `${geo.tableBorderWidth}px solid ${dividerColor}`,
            boxSizing: 'border-box',
            position: 'relative',
            zIndex: 1
          }}
        >
          {['Day', 'Topic', 'Place', 'Time'].map((headerLabel, idx) => (
            <div
              key={headerLabel}
              data-role="headerLabel"
              className="flex items-center justify-center px-3"
              style={{
                fontFamily: ts.headerLabels?.fontFamily || 'Lilita One',
                fontSize: `${ts.headerLabels?.size || 66}px`,
                fontWeight: ts.headerLabels?.weight || 400,
                lineHeight: 1,
                color: ts.headerLabels?.color || '#041f4b',
                textShadow: buildTextShadow(ts.headerLabels?.shadow),
                textDecoration: ts.headerLabels?.underline ? 'underline' : 'none',
                letterSpacing: ts.headerLabels?.letterSpacing || '0px',
                borderRight: idx < 3 ? `${geo.tableBorderWidth}px solid ${dividerColor}` : 'none'
              }}
            >
              {headerLabel}
            </div>
          ))}
        </div>

        {/* TABLE BODY ROWS */}
        <div
          className="flex-1 flex flex-col min-h-0"
          style={{ height: `${tableBodyHeight}px`, position: 'relative', zIndex: 1 }}
        >
          {weightedDayRows.map((row, dayIdx) => {
            const isLastDay = dayIdx === weightedDayRows.length - 1;
            const dayHeight = Math.round((row.computedWeight / totalWeight) * tableBodyHeight);

            // Format day and date strings according to contentFormats
            const dayNameDisplay = cf.dayNameFormat === 'short' ? row.weekdayShort : row.weekdayFull;
            const dateDisplay = formatDateWithFormat(row.date || row.dateStr, cf.dateFormat);

            // Dynamic font sizing for Day column with >= 12px padding
            const baseDaySize = ts.dayText?.size || 40;
            const dayFontSize = dayNameDisplay.length > 7 ? Math.min(baseDaySize, 35) : baseDaySize;
            const dateFontSize = ts.dayDate?.size || Math.round(dayFontSize * 0.72);

            return (
              <div
                key={row.date || row.weekdayShort || dayIdx}
                style={{
                  height: `${dayHeight}px`,
                  minHeight: `${dayHeight}px`,
                  maxHeight: `${dayHeight}px`,
                  display: 'grid',
                  gridTemplateColumns: `${geo.columnWidths.day}px ${geo.columnWidths.topic}px ${geo.columnWidths.place}px ${geo.columnWidths.time}px`,
                  borderBottom: isLastDay ? 'none' : `${geo.tableBorderWidth}px solid ${dividerColor}`,
                  boxSizing: 'border-box'
                }}
              >
                {/* COLUMN 1: Day Cell (with >= 12px padding and shrink-to-fit) */}
                <div
                  className="flex flex-col items-center justify-center text-center px-3"
                  style={{
                    background: t.fills.dayCellBg,
                    borderRight: `${geo.tableBorderWidth}px solid ${dividerColor}`,
                    boxSizing: 'border-box',
                    overflow: 'hidden'
                  }}
                >
                  <span
                    data-role="dayText"
                    data-testid="day-name-text"
                    style={{
                      fontFamily: ts.dayText?.fontFamily || 'Lilita One',
                      fontSize: `${dayFontSize}px`,
                      fontWeight: ts.dayText?.weight || 400,
                      lineHeight: 1.1,
                      color: ts.dayText?.color || '#041f4b',
                      textShadow: buildTextShadow(ts.dayText?.shadow),
                      textDecoration: ts.dayText?.underline ? 'underline' : 'none',
                      letterSpacing: ts.dayText?.letterSpacing || '0px',
                      maxWidth: '100%',
                      whiteSpace: 'nowrap'
                    }}
                  >
                    {dayNameDisplay}
                  </span>
                  {ts.dayDate?.visible !== false && dateDisplay && (
                    <QuickEditable
                      enabled={quickEdit}
                      value={dateDisplay}
                      dataRole="dayDate"
                      testId="day-date-text"
                      ariaLabel="Edit date, for example 12/9"
                      onCommit={commitEdit({ kind: 'day-date', weekN: week?.n, date: row.date })}
                      style={{
                        fontFamily: ts.dayDate?.fontFamily || ts.dayText?.fontFamily || 'Lilita One',
                        fontSize: `${dateFontSize}px`,
                        fontWeight: ts.dayDate?.weight || 400,
                        lineHeight: 1.1,
                        color: ts.dayDate?.color || ts.dayText?.color || '#041f4b',
                        textShadow: buildTextShadow(ts.dayDate?.shadow !== undefined ? ts.dayDate?.shadow : ts.dayText?.shadow),
                        textDecoration: ts.dayDate?.underline ? 'underline' : 'none',
                        letterSpacing: ts.dayDate?.letterSpacing || '0px',
                        marginTop: '4px',
                        maxWidth: '100%',
                        whiteSpace: 'nowrap'
                      }}
                    />
                  )}
                </div>

                {/* ========================================================== */}
                {/* CASE A: LEAVE DAY (Spans Topic and Place)                  */}
                {/* ========================================================== */}
                {row.isLeave ? (
                  <>
                    <div
                      className="flex items-center justify-center text-center px-4"
                      style={{
                        gridColumn: 'span 2',
                        background: contentBg,
                        borderRight: `${geo.tableBorderWidth}px solid ${dividerColor}`,
                        boxSizing: 'border-box'
                      }}
                    >
                      <QuickEditable
                        enabled={quickEdit}
                        value={row.leaveNote || cf.specialTexts?.leaveDefault || 'Study leave'}
                        dataRole="leaveText"
                        ariaLabel="Edit leave note"
                        onCommit={commitEdit({
                          kind: 'session-leave-note',
                          weekN: week?.n,
                          sessionIndex: sessionIndexOf(row.sessions.find((s) => s.status === 'leave'))
                        })}
                        style={{
                          fontFamily: ts.leaveText?.fontFamily || 'Lilita One',
                          fontSize: `${ts.leaveText?.size || 54}px`,
                          fontWeight: ts.leaveText?.weight || 400,
                          lineHeight: 1.2,
                          color: ts.leaveText?.color || '#90f0e0',
                          textShadow: buildTextShadow(ts.leaveText?.shadow),
                          textDecoration: ts.leaveText?.underline ? 'underline' : 'none',
                          letterSpacing: ts.leaveText?.letterSpacing || '0px'
                        }}
                      />
                    </div>

                    <div
                      style={{
                        background: contentBg,
                        boxSizing: 'border-box'
                      }}
                    />
                  </>
                ) : row.isOff ? (
                  /* ======================================================== */
                  /* CASE B: OFF DAY                                          */
                  /* ======================================================== */
                  <>
                    <div
                      className="flex items-center justify-center text-center px-4"
                      style={{
                        background: contentBg,
                        borderRight: `${geo.tableBorderWidth}px solid ${dividerColor}`,
                        boxSizing: 'border-box'
                      }}
                    >
                      <QuickEditable
                        enabled={quickEdit}
                        value={cf.specialTexts?.off || 'OFF'}
                        dataRole="offText"
                        ariaLabel="Edit OFF text"
                        onCommit={commitEdit({ kind: 'off-text' })}
                        style={{
                          fontFamily: ts.offText?.fontFamily || 'Fredoka',
                          fontSize: `${ts.offText?.size || 50}px`,
                          fontWeight: ts.offText?.weight || 400,
                          lineHeight: 1,
                          letterSpacing: ts.offText?.letterSpacing || '0.04em',
                          color: ts.offText?.color || '#041f4b',
                          textShadow: buildTextShadow(ts.offText?.shadow),
                          textDecoration: ts.offText?.underline ? 'underline' : 'none'
                        }}
                      />
                    </div>

                    <div
                      style={{
                        background: contentBg,
                        borderRight: `${geo.tableBorderWidth}px solid ${dividerColor}`,
                        boxSizing: 'border-box'
                      }}
                    />

                    <div
                      style={{
                        background: contentBg,
                        boxSizing: 'border-box'
                      }}
                    />
                  </>
                ) : (
                  /* ======================================================== */
                  /* CASE C: NORMAL SESSIONS                                  */
                  /* ======================================================== */
                  <>
                    {/* COLUMN 2: Topic Cell */}
                    <div
                      className="flex flex-col"
                      style={{
                        background: contentBg,
                        borderRight: `${geo.tableBorderWidth}px solid ${dividerColor}`,
                        boxSizing: 'border-box'
                      }}
                    >
                      {row.sessions.map((session, sIdx) => {
                        const isSubDivider = sIdx > 0;
                        const subjectColor = getSubjectColor(session.subject);
                        const typeLabel = getTypeLabel(session.type, session.number);
                        // Recorded sessions (e.g. Communication) appear in the
                        // Canva original as a bare subject word — no "= Type >"
                        // prefix — at place-text size, with no topic line when
                        // the topic just repeats the subject.
                        const isRecordedSession = session.status === 'recorded';

                        const prefixGlyph = cf.titleGlyphs?.prefix || '=';
                        const prefixColor = cf.titleGlyphs?.prefixColor || ts.dayText?.color || '#041f4b';
                        const separatorGlyph = cf.titleGlyphs?.separator || '>';
                        const separatorColor = cf.titleGlyphs?.separatorColor || '#000000';

                        return (
                          <div
                            key={sIdx}
                            className="flex-1 flex flex-col items-center justify-center text-center px-3 py-1"
                            style={{
                              borderTop: isSubDivider ? `${geo.tableInnerDividerWidth}px solid ${geo.tableInnerDividerColor}` : 'none',
                              boxSizing: 'border-box',
                              overflow: 'hidden'
                            }}
                          >
                            {/* Line 1: = <Type> > <Subject> (Wraps up to 2 lines, centered, shrinks to fit down to 70%) */}
                            {isRecordedSession ? (
                              <QuickEditable
                                enabled={quickEdit}
                                value={session.subject}
                                dataRole="sessionSubject"
                                ariaLabel="Edit subject"
                                onCommit={commitEdit({
                                  kind: 'session-subject',
                                  weekN: week?.n,
                                  sessionIndex: sessionIndexOf(session)
                                })}
                                className="text-center w-full max-w-full"
                                style={{
                                  fontFamily: ts.sessionSubject?.fontFamily || 'Fredoka',
                                  fontSize: `${ts.placeText?.size || 50}px`,
                                  fontWeight: ts.sessionSubject?.weight || 600,
                                  lineHeight: 1.15,
                                  color: subjectColor,
                                  textShadow: buildTextShadow(ts.sessionSubject?.shadow),
                                  textAlign: 'center',
                                  wordBreak: 'break-word',
                                  overflowWrap: 'break-word',
                                  whiteSpace: 'normal',
                                  overflow: 'visible'
                                }}
                              />
                            ) : (
                              <SessionTitle
                                prefixGlyph={prefixGlyph}
                                prefixColor={prefixColor}
                                typeLabel={typeLabel}
                                separatorGlyph={separatorGlyph}
                                separatorColor={separatorColor}
                                subject={session.subject}
                                subjectColor={subjectColor}
                                ts={ts}
                                quickEdit={quickEdit}
                                typeTarget={{ kind: 'session-type', weekN: week?.n, sessionIndex: sessionIndexOf(session) }}
                                subjectTarget={{ kind: 'session-subject', weekN: week?.n, sessionIndex: sessionIndexOf(session) }}
                                onQuickEdit={onQuickEdit}
                              />
                            )}

                            {/* Line 2+: (Topics in parentheses, underlined, centered) */}
                            {Array.isArray(session.topics) && session.topics.length > 0 && (
                              <div className="flex flex-col items-center justify-center mt-0.5 max-w-full">
                                {session.topics.map((tItem, tIdx) => {
                                  const text = typeof tItem === 'object' && tItem !== null
                                    ? `${tItem.label ? tItem.label + ': ' : ''}${tItem.text}`
                                    : tItem;
                                  // A recorded session whose topic just repeats
                                  // its subject shows no topic line in Canva.
                                  if (isRecordedSession && String(text).trim().toLowerCase() === String(session.subject || '').trim().toLowerCase()) {
                                    return null;
                                  }
                                  const baseTopicSize = ts.topicLine?.size || 28;
                                  const topicFontSize = text.length > 55 ? Math.min(baseTopicSize, 23) : text.length > 35 ? Math.min(baseTopicSize, 25) : baseTopicSize;

                                  return (
                                    <QuickEditable
                                      key={tIdx}
                                      enabled={quickEdit}
                                      value={text}
                                      prefix="("
                                      suffix=")"
                                      dataRole="topicLine"
                                      ariaLabel="Edit topic"
                                      onCommit={commitEdit({
                                        kind: 'session-topic',
                                        weekN: week?.n,
                                        sessionIndex: sessionIndexOf(session),
                                        topicIndex: tIdx
                                      })}
                                      style={{
                                        fontFamily: ts.topicLine?.fontFamily || 'Fredoka',
                                        fontSize: `${topicFontSize}px`,
                                        fontWeight: ts.topicLine?.weight || 600,
                                        lineHeight: 1.15,
                                        color: ts.topicLine?.color || '#041f4b',
                                        textDecoration: ts.topicLine?.underline !== false ? 'underline' : 'none',
                                        textDecorationColor: ts.topicLine?.color || '#041f4b',
                                        textShadow: buildTextShadow(ts.topicLine?.shadow),
                                        letterSpacing: ts.topicLine?.letterSpacing || '0px',
                                        maxWidth: '100%',
                                        whiteSpace: 'normal',
                                        wordBreak: 'break-word',
                                        overflowWrap: 'break-word',
                                        textAlign: 'center'
                                      }}
                                    />
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* COLUMN 3: Place Cell */}
                    <div
                      className="flex flex-col text-center"
                      style={{
                        background: contentBg,
                        borderRight: `${geo.tableBorderWidth}px solid ${dividerColor}`,
                        boxSizing: 'border-box'
                      }}
                    >
                      {row.placeGroups.map((group, pIdx) => {
                        const isSubDivider = pIdx > 0;
                        const isRecordedGroup = group.status === 'recorded'
                          || group.place === (cf.specialTexts?.recordedPlace || 'recorded')
                          || (typeof group.place === 'string' && group.place.toLowerCase() === 'recorded');
                        const activeStyle = isRecordedGroup ? ts.recordedText : ts.placeText;
                        const placeDisplay = isRecordedGroup
                          ? (cf.specialTexts?.recordedPlace ?? 'recorded')
                          : group.place;
                        // The place text is data-backed except for recorded
                        // groups, whose "recorded" is derived from the
                        // session status. A leave group shows the leave
                        // session's note, so editing it edits the note.
                        const placeTarget = isRecordedGroup
                          ? null
                          : group.status === 'leave'
                          ? {
                              kind: 'session-leave-note',
                              weekN: week?.n,
                              sessionIndex: sessionIndexOf(group.sessions[0])
                            }
                          : {
                              kind: 'session-place',
                              weekN: week?.n,
                              sessionIndices: group.sessions.map((s) => sessionIndexOf(s))
                            };
                        const placeStyle = {
                          flex: group.span,
                          borderTop: isSubDivider ? `${geo.tableInnerDividerWidth}px solid ${geo.tableInnerDividerColor}` : 'none',
                          fontFamily: activeStyle?.fontFamily || 'Fredoka',
                          fontSize: `${activeStyle?.size || 50}px`,
                          fontWeight: activeStyle?.weight || 600,
                          lineHeight: 1.15,
                          color: activeStyle?.color || '#041f4b',
                          textShadow: buildTextShadow(activeStyle?.shadow),
                          textDecoration: activeStyle?.underline ? 'underline' : 'none',
                          letterSpacing: activeStyle?.letterSpacing || '0px',
                          boxSizing: 'border-box',
                          overflow: 'hidden',
                          whiteSpace: 'nowrap'
                        };

                        if (!placeTarget) {
                          return (
                            <div
                              key={pIdx}
                              data-role="placeText"
                              className="flex items-center justify-center px-3"
                              style={placeStyle}
                            >
                              {placeDisplay}
                            </div>
                          );
                        }

                        return (
                          <QuickEditable
                            key={pIdx}
                            enabled={quickEdit}
                            value={placeDisplay}
                            dataRole="placeText"
                            ariaLabel={group.status === 'leave' ? 'Edit leave note' : 'Edit place'}
                            onCommit={commitEdit(placeTarget)}
                            className="flex items-center justify-center px-3"
                            style={placeStyle}
                          />
                        );
                      })}
                    </div>

                    {/* COLUMN 4: Time Cell */}
                    <div
                      className="flex flex-col text-center relative"
                      style={{
                        background: contentBg,
                        boxSizing: 'border-box'
                      }}
                    >
                      {row.sessions.map((session, sIdx) => {
                        const isSubDivider = sIdx > 0;
                        const isRecorded = session.status === 'recorded';
                        // Canva leaves the Time cell empty for recorded sessions.
                        const timeDisplay = isRecorded
                          ? (cf.specialTexts?.recordedTime ?? '')
                          : formatTimeWithFormat(session.start, session.end, cf.timeFormat);
                        const timeStyle = {
                          borderTop: isSubDivider ? `${geo.tableInnerDividerWidth}px solid ${geo.tableInnerDividerColor}` : 'none',
                          fontFamily: ts.timeText?.fontFamily || 'Fredoka',
                          fontSize: `${ts.timeText?.size || 44}px`,
                          fontWeight: ts.timeText?.weight || 600,
                          lineHeight: 1.15,
                          color: ts.timeText?.color || '#041f4b',
                          textShadow: buildTextShadow(ts.timeText?.shadow),
                          textDecoration: ts.timeText?.underline ? 'underline' : 'none',
                          letterSpacing: ts.timeText?.letterSpacing || '0px',
                          boxSizing: 'border-box',
                          overflow: 'hidden',
                          whiteSpace: 'nowrap'
                        };

                        // A recorded session's empty time is derived from its
                        // status, so it is not editable.
                        if (isRecorded) {
                          return (
                            <div
                              key={sIdx}
                              data-role="timeText"
                              className="flex-1 flex items-center justify-center px-3"
                              style={timeStyle}
                            >
                              {timeDisplay}
                            </div>
                          );
                        }

                        return (
                          <QuickEditable
                            key={sIdx}
                            enabled={quickEdit}
                            value={timeDisplay}
                            dataRole="timeText"
                            ariaLabel="Edit time, for example (8-9:30)"
                            onCommit={commitEdit({
                              kind: 'session-time',
                              weekN: week?.n,
                              sessionIndex: sessionIndexOf(session)
                            })}
                            className="flex-1 flex items-center justify-center px-3"
                            style={timeStyle}
                          />
                        );
                      })}

                      {/* Bottom-right page number in the last row.
                          Canva uses its neutral sans (CanvaSans) at ~34px,
                          black — Arimo is the closest bundled sans. */}
                      {isLastDay && t.footer?.showPageNumber !== false && (
                        <div
                          className="absolute pointer-events-none select-none"
                          style={{
                            bottom: '8px',
                            right: '12px',
                            fontFamily: 'Arimo',
                            fontSize: '34px',
                            color: '#000000'
                          }}
                        >
                          {pageNumber}
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* ============================================================== */}
      {/* 3. FOOTER SECTION                                              */}
      {/* ============================================================== */}
      <footer
        className="absolute flex items-center justify-between"
        style={{
          left: '50px',
          right: '46px',
          top: '1946px',
          height: '42px',
          boxSizing: 'border-box'
        }}
      >
        <QuickEditable
          enabled={quickEdit}
          value={footerLeftText}
          dataRole="footerText"
          ariaLabel="Edit footer left text"
          onCommit={commitEdit({ kind: 'footer-left' })}
          style={{
            fontFamily: ts.footerText?.fontFamily || 'Grand Hotel',
            fontSize: `${ts.footerText?.size || 47}px`,
            fontWeight: ts.footerText?.weight || 400,
            lineHeight: 1,
            color: ts.footerText?.color || '#ffffff',
            textShadow: buildTextShadow(ts.footerText?.shadow),
            textDecoration: ts.footerText?.underline ? 'underline' : 'none',
            letterSpacing: ts.footerText?.letterSpacing || '0px'
          }}
        />

        <QuickEditable
          enabled={quickEdit}
          value={footerRightText}
          dataRole="footerText"
          ariaLabel="Edit footer right text"
          onCommit={commitEdit({ kind: 'footer-right' })}
          style={{
            fontFamily: ts.footerText?.fontFamily || 'Grand Hotel',
            fontSize: `${ts.footerText?.size || 47}px`,
            fontWeight: ts.footerText?.weight || 400,
            lineHeight: 1,
            color: ts.footerText?.color || '#ffffff',
            textShadow: buildTextShadow(ts.footerText?.shadow),
            textDecoration: ts.footerText?.underline ? 'underline' : 'none',
            letterSpacing: ts.footerText?.letterSpacing || '0px'
          }}
        />
      </footer>
    </div>
  );
}
