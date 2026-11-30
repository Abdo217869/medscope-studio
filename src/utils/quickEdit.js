/**
 * Floating quick-edit logic (pure functions, no UI).
 *
 * A quick edit is a `{ kind, ...ids }` target plus a new text value. The
 * appliers below mutate a deep-cloned schedule/theme and return it, so the
 * App can feed the result straight into the SAME update path the Edit menu
 * (SessionEditor / ThemePanel) uses: `setSchedule(next)` for schedule data
 * and `handleThemeChange(next)` for theme data. Persistence (localStorage +
 * active project save) happens in App's existing effects, exactly as if the
 * change had been made from Edit — no second save path exists.
 *
 * Target kinds (all carry `weekN` when they belong to a week):
 *  - session-subject  { sessionIndex }            session.subject
 *  - session-type     { sessionIndex }            session.type + session.number
 *                                                   (or the type's label)
 *  - session-topic    { sessionIndex, topicIndex } session.topics[i]
 *  - session-place    { sessionIndices[] }        place of every session in
 *                                                   a place group
 *  - session-time     { sessionIndex }            session.start / session.end
 *  - session-leave-note { sessionIndex }          session.note (leave day)
 *  - day-date         { date }                    date of a whole day
 *  - week-number      { }                         week.n ("Week 1")
 *  - module-title     { }                         schedule.module.title
 *  - module-term      { }                         schedule.module.term
 *  - section-label    { sectionId }               section.label
 * Theme kinds (applied with applyQuickEditToTheme):
 *  - footer-left / footer-right  contentFormats.templates.footerLeft/Right
 *  - off-text                    contentFormats.specialTexts.off
 */

const MONTH_NAMES_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function isValidDay(year, month, day) {
  if (month < 1 || month > 12 || day < 1) return false;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day <= daysInMonth;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

/**
 * Parse a time range the user typed on the page back into 24h "HH:MM".
 * Understands all three timeFormats the app can render:
 *  - compact: "(8-9:30)", "(12:30-2)" — 12h, parens optional
 *  - padded: "(08:00-09:30)" — 24h
 *  - 12h_ampm: "(8:00 AM - 9:30 AM)"
 * Compact 12h parts are ambiguous, so the start is read as a morning hour
 * (7-11) or an afternoon hour (1-6 -> +12, 12 -> noon), and the end is the
 * smallest 12h candidate strictly after the start (so "12:30-2" is
 * 12:30-14:00 and "1-2:30" is 13:00-14:30).
 */
export function parseQuickTime(text, timeFormat = 'compact') {
  if (typeof text !== 'string') return { error: 'Time should look like (8-9:30).' };
  const clean = text.trim().replace(/^\(|\)$/g, '').trim();
  if (!clean) return { error: 'Time cannot be empty.' };

  const as24String = (h, m) => `${pad2(h)}:${pad2(Number(m) || 0)}`;

  if (timeFormat === 'padded') {
    const m = clean.match(/^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/);
    if (!m) return { error: 'Time should look like (08:00-09:30).' };
    const [, sh, sm, eh, em] = m;
    const sH = Number(sh);
    const eH = Number(eh);
    if (sH > 23 || eH > 23 || Number(sm) > 59 || Number(em) > 59) {
      return { error: 'Hours must be 0-23 and minutes 0-59.' };
    }
    const start = as24String(sH, sm);
    const end = as24String(eH, em);
    if (end <= start) return { error: 'End time must be after start time.' };
    return { start, end };
  }

  if (timeFormat === '12h_ampm') {
    const m = clean.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)\s*-\s*(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
    if (!m) return { error: 'Time should look like (8:00 AM - 9:30 AM).' };
    const [, sh, sm, sa, eh, em, ea] = m;
    const conv = (h, ampm) => {
      let hh = Number(h) % 12;
      if (ampm.toUpperCase() === 'PM') hh += 12;
      return hh;
    };
    if (Number(sh) < 1 || Number(sh) > 12 || Number(eh) < 1 || Number(eh) > 12 || Number(sm) > 59 || Number(em) > 59) {
      return { error: 'Hours must be 1-12 and minutes 0-59.' };
    }
    const start = as24String(conv(sh, sa), sm);
    const end = as24String(conv(eh, ea), em);
    if (end <= start) return { error: 'End time must be after start time.' };
    return { start, end };
  }

  // compact
  const m = clean.match(/^(\d{1,2}(?::\d{2})?)\s*-\s*(\d{1,2}(?::\d{2})?)$/);
  if (!m) return { error: 'Time should look like (8-9:30).' };
  const part = (p) => {
    const [h, min] = p.split(':');
    return { h12: Number(h), m: min || '00' };
  };
  const s = part(m[1]);
  const e = part(m[2]);
  if (s.h12 < 1 || s.h12 > 12 || e.h12 < 1 || e.h12 > 12 || Number(s.m) > 59 || Number(e.m) > 59) {
    return { error: 'Hours must be 1-12 and minutes 0-59.' };
  }
  const startH = s.h12 === 12 ? 12 : s.h12 >= 7 ? s.h12 : s.h12 + 12;
  const start = as24String(startH, s.m);
  const startMinutes = startH * 60 + Number(s.m);
  const candidates = [];
  if (e.h12 === 12) {
    candidates.push({ h: 12, m: e.m });
  } else {
    candidates.push({ h: e.h12, m: e.m });
    candidates.push({ h: e.h12 + 12, m: e.m });
  }
  const after = candidates
    .map((c) => ({ ...c, total: c.h * 60 + Number(c.m) }))
    .filter((c) => c.total > startMinutes)
    .sort((a, b) => a.total - b.total);
  if (after.length === 0) return { error: 'End time must be after start time.' };
  const end = as24String(after[0].h, after[0].m);
  return { start, end };
}

/**
 * Parse a date the user typed ("12/9", "12/09", "12 Sep") back into
 * "YYYY-MM-DD", keeping the year of the day being edited.
 */
export function parseQuickDate(text, year) {
  if (typeof text !== 'string') return { error: 'Date should look like 12/9.' };
  const clean = text.trim();
  if (!clean) return { error: 'Date cannot be empty.' };
  let day;
  let month;
  const slash = clean.match(/^(\d{1,2})\/(\d{1,2})$/);
  const named = clean.match(/^(\d{1,2})\s+([A-Za-z]{3,9})$/);
  if (slash) {
    day = Number(slash[1]);
    month = Number(slash[2]);
  } else if (named) {
    day = Number(named[1]);
    const idx = MONTH_NAMES_SHORT.findIndex((n) => n.toLowerCase() === named[2].slice(0, 3).toLowerCase());
    if (idx === -1) return { error: 'Date should look like 12/9.' };
    month = idx + 1;
  } else {
    return { error: 'Date should look like 12/9.' };
  }
  const y = Number(year) || new Date().getFullYear();
  if (!isValidDay(y, month, day)) return { error: `${day}/${month} is not a real date.` };
  return { date: `${y}-${pad2(month)}-${pad2(day)}` };
}

/**
 * Parse a rendered type label ("Tut.1", "Practical.2") back into its parts.
 * Returns { label, number } where label is the label stem without its
 * trailing number (e.g. "Tut."), or { error } when nothing parses.
 */
export function parseTypeLabel(text) {
  if (typeof text !== 'string') return { error: 'Type should look like Tut.1.' };
  const clean = text.trim();
  if (!clean) return { error: 'Type cannot be empty.' };
  const m = clean.match(/^(.*?)(\d+)$/);
  if (!m) return { label: clean, number: null };
  return { label: m[1].trim(), number: Number(m[2]) };
}

function labelStem(label) {
  return String(label || '').trim().replace(/\.$/, '').toLowerCase();
}

function findWeek(schedule, weekN) {
  return (schedule?.weeks || []).find((w) => w.n === weekN) || null;
}

function findSession(week, sessionIndex) {
  if (!week || !Array.isArray(week.sessions)) return null;
  if (sessionIndex === undefined || sessionIndex === null) return null;
  return week.sessions[sessionIndex] || null;
}

/**
 * Apply one quick edit to a schedule. Returns { schedule: next } or
 * { error }. Never mutates the input. `theme` is only needed for the
 * session-type label lookup (theme sessionTypeLabels take precedence over
 * the schedule's sessionTypes array); pass null when unknown.
 */
export function applyQuickEditToSchedule(schedule, theme, target, value) {
  if (!target || typeof target.kind !== 'string') return { error: 'Nothing to edit.' };
  if (typeof value !== 'string' || value.trim() === '') return { error: 'Text cannot be empty.' };
  const next = clone(schedule || {});
  const trimmed = value.trim();

  const week = target.weekN !== undefined ? findWeek(next, target.weekN) : null;

  switch (target.kind) {
    case 'module-title': {
      next.module = { ...(next.module || {}), title: trimmed };
      return { schedule: next };
    }
    case 'module-term': {
      next.module = { ...(next.module || {}), term: trimmed };
      return { schedule: next };
    }
    case 'section-label': {
      const section = (next.sections || []).find((s) => s.id === target.sectionId);
      if (!section) return { error: 'Section not found — the page may have changed.' };
      section.label = trimmed;
      return { schedule: next };
    }
    case 'week-number': {
      const m = trimmed.match(/^week\s*(\d+)$/i);
      if (!m) return { error: 'Week should look like Week 1.' };
      const n = Number(m[1]);
      if ((next.weeks || []).some((w) => w.n === n && w !== week)) {
        return { error: `Week ${n} already exists.` };
      }
      if (!week) return { error: 'Week not found — the page may have changed.' };
      week.n = n;
      return { schedule: next };
    }
    case 'session-subject': {
      const session = findSession(week, target.sessionIndex);
      if (!session) return { error: 'Session not found — the page may have changed.' };
      session.subject = trimmed;
      return { schedule: next };
    }
    case 'session-topic': {
      const session = findSession(week, target.sessionIndex);
      if (!session || !Array.isArray(session.topics)) {
        return { error: 'Topic not found — the page may have changed.' };
      }
      if (target.topicIndex >= session.topics.length) {
        return { error: 'Topic not found — the page may have changed.' };
      }
      const item = session.topics[target.topicIndex];
      if (typeof item === 'object' && item !== null) {
        const colon = trimmed.indexOf(': ');
        if (colon > 0) {
          item.label = trimmed.slice(0, colon);
          item.text = trimmed.slice(colon + 2);
        } else {
          item.text = trimmed;
        }
      } else {
        session.topics[target.topicIndex] = trimmed;
      }
      return { schedule: next };
    }
    case 'session-place': {
      const indices = Array.isArray(target.sessionIndices) ? target.sessionIndices : [];
      if (indices.length === 0) return { error: 'Session not found — the page may have changed.' };
      let changed = 0;
      indices.forEach((idx) => {
        const session = findSession(week, idx);
        if (session) {
          session.place = trimmed;
          changed += 1;
        }
      });
      if (changed === 0) return { error: 'Session not found — the page may have changed.' };
      return { schedule: next };
    }
    case 'session-time': {
      const session = findSession(week, target.sessionIndex);
      if (!session) return { error: 'Session not found — the page may have changed.' };
      const timeFormat = theme?.contentFormats?.timeFormat || 'compact';
      const parsed = parseQuickTime(trimmed, timeFormat);
      if (parsed.error) return { error: parsed.error };
      session.start = parsed.start;
      session.end = parsed.end;
      return { schedule: next };
    }
    case 'session-leave-note': {
      const session = findSession(week, target.sessionIndex);
      if (!session) return { error: 'Session not found — the page may have changed.' };
      session.note = trimmed;
      return { schedule: next };
    }
    case 'day-date': {
      if (!week) return { error: 'Week not found — the page may have changed.' };
      const oldDate = typeof target.date === 'string' ? target.date.trim() : '';
      if (!oldDate) return { error: 'This day has no date to change.' };
      const year = oldDate.split('-')[0];
      const parsed = parseQuickDate(trimmed, year);
      if (parsed.error) return { error: parsed.error };
      const newDate = parsed.date;
      if (newDate === oldDate) return { schedule: next };
      // The date belongs to the whole calendar day: move every session in
      // this week that sits on it (all sections), plus the week's day list.
      (next.weeks || []).forEach((w) => {
        if (w.n !== target.weekN) return;
        (w.sessions || []).forEach((s) => {
          if (typeof s.date === 'string' && s.date.trim() === oldDate) s.date = newDate;
        });
        if (Array.isArray(w.days)) {
          w.days = w.days.map((d) => (typeof d === 'string' && d.trim() === oldDate ? newDate : d));
        }
      });
      return { schedule: next };
    }
    case 'session-type': {
      const session = findSession(week, target.sessionIndex);
      if (!session) return { error: 'Session not found — the page may have changed.' };
      const parsed = parseTypeLabel(trimmed);
      if (parsed.error) return { error: parsed.error };
      const customLabels = theme?.contentFormats?.sessionTypeLabels || {};
      const fallbackTypes = next.sessionTypes || [];
      // 1. Typed label matches another type -> switch type (+ number).
      const matchKey = (stem) => {
        const fromTheme = Object.keys(customLabels).find((k) => {
          const stemOf = String(customLabels[k] || '').replace(/\{n\}/gi, '').trim();
          return labelStem(stemOf) === stem;
        });
        if (fromTheme) return fromTheme;
        const fromList = fallbackTypes.find((t) => labelStem(t.label) === stem);
        return fromList ? fromList.key : null;
      };
      const result = { schedule: next, theme: null };
      if (parsed.number !== null && parsed.number !== undefined) {
        session.number = parsed.number;
      }
      if (parsed.label) {
        const stem = labelStem(parsed.label);
        const key = matchKey(stem);
        if (key && key !== session.type) {
          session.type = key;
        } else if (!key) {
          // 2. Brand-new label -> rename this type's label everywhere it is
          // defined (theme template wins at render time, sessionTypes is
          // the fallback), keeping the "{n}" placeholder in the template.
          const newLabel = parsed.label.endsWith('.') ? parsed.label : `${parsed.label}.`;
          const themeNext = clone(theme || {});
          themeNext.contentFormats = { ...(themeNext.contentFormats || {}) };
          themeNext.contentFormats.sessionTypeLabels = {
            ...(themeNext.contentFormats.sessionTypeLabels || {}),
            [session.type]: `${newLabel}{n}`
          };
          result.theme = themeNext;
          const entry = fallbackTypes.find((t) => t.key === session.type);
          if (entry) entry.label = newLabel;
        }
      }
      return result;
    }
    default:
      return { error: 'This text cannot be edited here.' };
  }
}

/**
 * Apply one quick edit to a theme. Returns { theme: next } or { error }.
 * Uses the exact same paths ThemePanel writes
 * (contentFormats.templates.footerLeft/Right, contentFormats.specialTexts.off).
 */
export function applyQuickEditToTheme(theme, target, value) {
  if (!target || typeof target.kind !== 'string') return { error: 'Nothing to edit.' };
  if (typeof value !== 'string' || value.trim() === '') return { error: 'Text cannot be empty.' };
  const trimmed = value.trim();
  const next = clone(theme || {});
  next.contentFormats = { ...(next.contentFormats || {}) };
  next.contentFormats.templates = { ...(next.contentFormats.templates || {}) };
  next.contentFormats.specialTexts = { ...(next.contentFormats.specialTexts || {}) };

  switch (target.kind) {
    case 'footer-left':
      next.contentFormats.templates.footerLeft = trimmed;
      return { theme: next };
    case 'footer-right':
      next.contentFormats.templates.footerRight = trimmed;
      return { theme: next };
    case 'off-text':
      next.contentFormats.specialTexts.off = trimmed;
      return { theme: next };
    default:
      return { error: 'This text cannot be edited here.' };
  }
}

/** Human label for a target kind, for the "Saved" toast. */
export function quickEditLabel(target) {
  switch (target?.kind) {
    case 'session-subject': return 'Subject';
    case 'session-type': return 'Session type';
    case 'session-topic': return 'Topic';
    case 'session-place': return 'Place';
    case 'session-time': return 'Time';
    case 'session-leave-note': return 'Leave note';
    case 'day-date': return 'Date';
    case 'week-number': return 'Week number';
    case 'module-title': return 'Module title';
    case 'module-term': return 'Term';
    case 'section-label': return 'Section label';
    case 'footer-left':
    case 'footer-right': return 'Footer';
    case 'off-text': return 'OFF text';
    default: return 'Text';
  }
}
