/**
 * textReview.js — "Anti-Ahmed Hussein OCD" text-quality review.
 *
 * Pure module (no DOM, no browser APIs) so it can be unit-tested with plain
 * node. It only SUGGESTS fixes; it never changes anything by itself.
 *
 * Rules (and only these rules — no spelling dictionary, no flagging medical
 * terms or names just because they look unusual):
 *  - case: first letter small, ALL-CAPS lines, inconsistent subject/place/
 *    topic casing across pages
 *  - spacing: double spaces, spaces before/after punctuation, leading or
 *    trailing spaces, trailing dot/comma at the end of a topic
 *  - consistency: same place/subject/topic written in different ways,
 *    mixed Arabic and English digits, time written in different styles
 *  - leftovers: trailing counters in subjects ("Anatomy 1"), a bracketed
 *    "(Discipline)"-style prefix still inside a topic, empty topic lines,
 *    text that looks cut off at the end, "undefined" / "null"
 *  - length: a title or topic long enough to be shrunk or wrapped on the page
 *
 * A suggestion looks like:
 * {
 *   id,            // stable signature, also used for "Ignore"
 *   rule,          // e.g. 'case-first-letter'
 *   field,         // 'subject' | 'place' | 'topic' | 'time' | 'title'
 *   label,         // plain-language message
 *   current,       // current text
 *   suggested,     // suggested text, or null when there is no automatic fix
 *   safe,          // true only for spacing fixes and first-letter case fixes
 *   fix,           // null | { week, sessionIndex, field, topicIndex?, value }
 *                   // (value === null on a topic means "remove that line")
 *   location: { week, sectionId, sessionIndex, field, topicIndex? }
 * }
 *
 * "Safe" fixes are exactly the spacing rules plus first-letter case, so
 * "Apply all safe fixes" never renames a subject, merges a spelling variant,
 * or drops text.
 */
import { isSessionForSection } from './dataUtils.js';

/** Short forms that are legitimately written in ALL CAPS. */
export const KNOWN_SHORT_FORMS = new Set([
  'GIT', 'MSK', 'MCQ', 'MCQS', 'OSCE', 'ECG', 'EEG', 'EMG', 'CNS', 'PNS',
  'DNA', 'RNA', 'IV', 'IM', 'ENT', 'ICU', 'ER', 'CPR', 'MRI', 'CT', 'CBC',
  'ABG', 'CSF', 'PCR', 'HIV', 'AIDS', 'USA', 'UK', 'X-RAY', 'BP', 'HR', 'RR',
  'LMP', 'ECG', 'BLS', 'ACLS', 'PALS', 'OT', 'PT'
]);

const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const ARABIC_TO_ASCII = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9' };

/** Topic longer than this is flagged as "may be shrunk or wrapped". */
export const LONG_TOPIC_CHARS = 100;
/** Module title longer than this is flagged the same way. */
export const LONG_TITLE_CHARS = 60;

function capitalizeFirstLetter(str) {
  const idx = [...str].findIndex(ch => /[A-Za-z]/.test(ch));
  if (idx === -1) return str;
  return str.slice(0, idx) + str[idx].toUpperCase() + str.slice(idx + 1);
}

function titleCase(str) {
  return str
    .split(/\s+/)
    .map(word => {
      if (!word) return '';
      const upper = word.toUpperCase();
      if (KNOWN_SHORT_FORMS.has(upper)) return upper;
      const cleaned = word.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '');
      if (!cleaned) return word;
      return word.replace(cleaned, cleaned.charAt(0).toUpperCase() + cleaned.slice(1).toLowerCase());
    })
    .join(' ');
}

function isAllCaps(str) {
  const letters = str.replace(/[^A-Za-z]/g, '');
  return letters.length >= 4 && letters === letters.toUpperCase();
}

function normalizeKey(str) {
  return String(str || '').toLowerCase().replace(/[^a-z0-9\u0600-\u06FF]/g, '');
}

function normalizePlaceKey(str) {
  return String(str || '').toLowerCase().replace(/\s+/g, '');
}

function normalizeTopicKey(str) {
  return String(str || '').toLowerCase().replace(/[^a-z0-9\u0600-\u06FF]+/g, ' ').trim();
}

function mostFrequent(values) {
  const counts = new Map();
  const firstSeen = new Map();
  values.forEach((v, i) => {
    counts.set(v, (counts.get(v) || 0) + 1);
    if (!firstSeen.has(v)) firstSeen.set(v, i);
  });
  let best = null;
  let bestCount = -1;
  let bestSeen = Infinity;
  counts.forEach((count, v) => {
    if (count > bestCount || (count === bestCount && firstSeen.get(v) < bestSeen)) {
      best = v;
      bestCount = count;
      bestSeen = firstSeen.get(v);
    }
  });
  return best;
}

function convertArabicDigits(str) {
  return String(str).replace(/[٠-٩]/g, d => ARABIC_TO_ASCII[d] || d);
}

function timeStyle(value) {
  if (!value || typeof value !== 'string') return 'other';
  const v = value.trim();
  if (/^\d{2}:\d{2}$/.test(v)) return 'padded';
  if (/^\d{1}:\d{2}$/.test(v)) return 'unpadded';
  if (/^\d{1,2}:\d{2}:\d{2}$/.test(v)) return 'seconds';
  if (/[AP]\.?M\.?/i.test(v)) return 'ampm';
  return 'other';
}

function toCanonicalTime(value) {
  if (!value || typeof value !== 'string') return null;
  const v = value.trim();
  let m = v.match(/^(\d{1,2}):(\d{2})$/);
  if (m) {
    const h = parseInt(m[1], 10);
    const min = parseInt(m[2], 10);
    if (h <= 23 && min <= 59) return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
    return null;
  }
  m = v.match(/^(\d{1,2}):(\d{2}):(\d{2})$/);
  if (m) {
    const h = parseInt(m[1], 10);
    const min = parseInt(m[2], 10);
    if (h <= 23 && min <= 59) return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
    return null;
  }
  m = v.match(/^(\d{1,2}):(\d{2})\s*([AP])\.?M\.?$/i);
  if (m) {
    let h = parseInt(m[1], 10);
    const min = parseInt(m[2], 10);
    if (h < 1 || h > 12 || min > 59) return null;
    if (m[3].toUpperCase() === 'P' && h !== 12) h += 12;
    if (m[3].toUpperCase() === 'A' && h === 12) h = 0;
    return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
  }
  return null;
}

function fieldLabel(field) {
  return field === 'subject' ? 'Subject' : field === 'place' ? 'Place' : field === 'topic' ? 'Topic' : field === 'time' ? 'Time' : 'Title';
}

function makeSuggestion({ rule, field, label, current, suggested, safe, fix, location }) {
  const topicPart = location.topicIndex !== undefined && location.topicIndex !== null ? `_t${location.topicIndex}` : '';
  const id = `${rule}|w${location.week ?? '?'}|s${location.sessionIndex ?? '?'}|${field}${topicPart}|${current}`;
  return { id, rule, field, label, current, suggested, safe, fix, location };
}

/**
 * Pages (week + section) covered by an export scope.
 * scope: 'current' | 'section_all_weeks' | 'week_all_sections' | 'all'
 */
export function getReviewPages(schedule, scope, selectedSection, selectedWeek) {
  const weeks = schedule?.weeks || [];
  const sections = schedule?.sections || [];
  if (scope === 'section_all_weeks') {
    return weeks.map(w => ({ week: w.n, sectionId: selectedSection?.id }));
  }
  if (scope === 'week_all_sections') {
    return sections.map(s => ({ week: selectedWeek?.n, sectionId: s.id }));
  }
  if (scope === 'all') {
    const pages = [];
    sections.forEach(s => weeks.forEach(w => pages.push({ week: w.n, sectionId: s.id })));
    return pages;
  }
  return [{ week: selectedWeek?.n, sectionId: selectedSection?.id }];
}

/**
 * Run the text review on a schedule.
 * @param {Object} schedule
 * @param {Array<{week:number, sectionId:string}>|null} pages — pages in scope;
 *   null means the whole project. Consistency checks always look at the whole
 *   project but only report suggestions that land on an in-scope page.
 * @returns {Array} suggestions, in page order, grouped by page by the caller.
 */
export function reviewSchedule(schedule, pages) {
  const suggestions = [];
  if (!schedule || typeof schedule !== 'object') return suggestions;

  const weeks = Array.isArray(schedule.weeks) ? schedule.weeks : [];
  const sections = Array.isArray(schedule.sections) ? schedule.sections : [];
  const sectionById = new Map(sections.map(s => [String(s.id), s]));
  const knownSubjects = (schedule.subjects || []).map(s => String(s.name || '').trim().toLowerCase()).filter(Boolean);

  // In-scope (week, sessionIndex) pairs, plus the section each session was found on.
  const inScope = new Set();
  const sessionSection = new Map(); // `${week}|${sessionIndex}` -> sectionId
  const pageList = pages || null;

  const isInScope = (weekNum, sessionIndex) => {
    if (!pageList) return true;
    return inScope.has(`${weekNum}|${sessionIndex}`);
  };

  // Collect in-scope sessions (per-field checks run on these only).
  const scopedSessions = []; // { week, sessionIndex, session, sectionId }
  weeks.forEach(week => {
    (week.sessions || []).forEach((session, sessionIndex) => {
      if (session?.status === 'leave') return;
      if (!pageList) {
        const sectionId = session.scope?.sections?.[0] || sections[0]?.id;
        scopedSessions.push({ week: week.n, sessionIndex, session, sectionId });
        inScope.add(`${week.n}|${sessionIndex}`);
        sessionSection.set(`${week.n}|${sessionIndex}`, sectionId);
        return;
      }
      for (const page of pageList) {
        if (page.week !== week.n) continue;
        const section = sectionById.get(String(page.sectionId));
        if (!section) continue;
        if (isSessionForSection(session, section)) {
          const key = `${week.n}|${sessionIndex}`;
          if (!inScope.has(key)) {
            inScope.add(key);
            sessionSection.set(key, page.sectionId);
            scopedSessions.push({ week: week.n, sessionIndex, session, sectionId: page.sectionId });
          }
          break;
        }
      }
    });
  });

  const locFor = (week, sessionIndex, field, topicIndex) => ({
    week,
    sectionId: sessionSection.get(`${week}|${sessionIndex}`),
    sessionIndex,
    field,
    ...(topicIndex !== undefined && topicIndex !== null ? { topicIndex } : {})
  });

  const push = (s) => {
    if (s) suggestions.push(s);
  };

  // ------------------------------------------------------------------
  // Per-field checks (in-scope sessions only)
  // ------------------------------------------------------------------
  const checkTextValue = (value, field, week, sessionIndex, topicIndex) => {
    if (value === undefined || value === null) return;
    const str = String(value);
    const location = locFor(week, sessionIndex, field, topicIndex);
    const label = fieldLabel(field);

    // Empty topic line
    if (field === 'topic' && str.trim() === '') {
      push(makeSuggestion({
        rule: 'empty-topic', field, label: 'Empty topic line',
        current: str, suggested: '(remove this line)', safe: false,
        fix: { week, sessionIndex, field, topicIndex, value: null }, location
      }));
      return;
    }
    if (str.trim() === '') return;

    const trimmed = str.trim();

    // "undefined" / "null" leftovers
    if (/^(undefined|null)$/i.test(trimmed)) {
      if (field === 'topic') {
        push(makeSuggestion({
          rule: 'undefined-null', field, label: `${label} is literally "${trimmed}"`,
          current: str, suggested: '(remove this line)', safe: false,
          fix: { week, sessionIndex, field, topicIndex, value: null }, location
        }));
      } else {
        push(makeSuggestion({
          rule: 'undefined-null', field, label: `${label} is literally "${trimmed}"`,
          current: str, suggested: '', safe: false,
          fix: { week, sessionIndex, field, value: '' }, location
        }));
      }
      return;
    }
    if (/\b(undefined|null)\b/i.test(str)) {
      const cleaned = str.replace(/\b(undefined|null)\b/gi, '').replace(/\s{2,}/g, ' ').trim();
      push(makeSuggestion({
        rule: 'undefined-null', field, label: `${label} contains "undefined" or "null"`,
        current: str, suggested: cleaned, safe: false,
        fix: { week, sessionIndex, field, ...(topicIndex !== undefined && topicIndex !== null ? { topicIndex } : {}), value: cleaned }, location
      }));
      return;
    }

    // Leading / trailing spaces
    if (str !== trimmed) {
      push(makeSuggestion({
        rule: 'spacing-trim', field, label: `${label} has a leading or trailing space`,
        current: str, suggested: trimmed, safe: true,
        fix: { week, sessionIndex, field, ...(topicIndex !== undefined && topicIndex !== null ? { topicIndex } : {}), value: trimmed }, location
      }));
    }

    // Double spaces
    if (/ {2,}/.test(str)) {
      const fixed = str.replace(/ {2,}/g, ' ');
      push(makeSuggestion({
        rule: 'spacing-double', field, label: `${label} has a double space`,
        current: str, suggested: fixed, safe: true,
        fix: { week, sessionIndex, field, ...(topicIndex !== undefined && topicIndex !== null ? { topicIndex } : {}), value: fixed }, location
      }));
    }

    // Space before punctuation
    if (/\s+[,.;:!?)\]]/.test(str)) {
      const fixed = str.replace(/\s+([,.;:!?)\]])/g, '$1');
      push(makeSuggestion({
        rule: 'spacing-before-punct', field, label: `${label} has a space before punctuation`,
        current: str, suggested: fixed, safe: true,
        fix: { week, sessionIndex, field, ...(topicIndex !== undefined && topicIndex !== null ? { topicIndex } : {}), value: fixed }, location
      }));
    }

    // Missing space after punctuation (letter on both sides, e.g. "Anatomy,Physiology")
    if (/[A-Za-z][,;:!?][A-Za-z]/.test(str)) {
      const fixed = str.replace(/([A-Za-z])([,;:!?])([A-Za-z])/g, '$1$2 $3');
      push(makeSuggestion({
        rule: 'spacing-after-punct', field, label: `${label} is missing a space after punctuation`,
        current: str, suggested: fixed, safe: true,
        fix: { week, sessionIndex, field, ...(topicIndex !== undefined && topicIndex !== null ? { topicIndex } : {}), value: fixed }, location
      }));
    }

    // First letter small
    const firstLetter = [...str].find(ch => /[A-Za-z]/.test(ch));
    if (firstLetter && firstLetter === firstLetter.toLowerCase()) {
      const fixed = capitalizeFirstLetter(str);
      push(makeSuggestion({
        rule: 'case-first-letter', field, label: `${label} starts with a small letter`,
        current: str, suggested: fixed, safe: true,
        fix: { week, sessionIndex, field, ...(topicIndex !== undefined && topicIndex !== null ? { topicIndex } : {}), value: fixed }, location
      }));
    }

    // ALL CAPS (but not a known short form)
    if (isAllCaps(str) && !KNOWN_SHORT_FORMS.has(str.trim().toUpperCase())) {
      const fixed = titleCase(str);
      push(makeSuggestion({
        rule: 'case-all-caps', field, label: `${label} is written in ALL CAPS`,
        current: str, suggested: fixed, safe: false,
        fix: { week, sessionIndex, field, ...(topicIndex !== undefined && topicIndex !== null ? { topicIndex } : {}), value: fixed }, location
      }));
    }

    // Trailing dot or comma at the end of a topic
    if (field === 'topic' && /[.,]\s*$/.test(trimmed)) {
      const fixed = trimmed.replace(/[.,]+$/, '');
      push(makeSuggestion({
        rule: 'trailing-dot-comma', field, label: 'Topic ends with a dot or comma',
        current: str, suggested: fixed, safe: false,
        fix: { week, sessionIndex, field, topicIndex, value: fixed }, location
      }));
    }

    // Bracketed "(Discipline)"-style prefix still inside a topic
    if (field === 'topic') {
      const leadingBracket = str.match(/^\s*[\(\[][^\)\]\(\[]+[\)\]]\s*/);
      if (leadingBracket) {
        const fixed = str.slice(leadingBracket[0].length);
        push(makeSuggestion({
          rule: 'discipline-leftover', field, label: 'Topic still starts with a bracketed label',
          current: str, suggested: fixed, safe: false,
          fix: { week, sessionIndex, field, topicIndex, value: fixed }, location
        }));
      } else if (/\(discipline\)/i.test(str)) {
        const fixed = str.replace(/\(discipline\)/gi, '').replace(/\s{2,}/g, ' ').trim();
        push(makeSuggestion({
          rule: 'discipline-leftover', field, label: 'Topic still contains "(Discipline)"',
          current: str, suggested: fixed, safe: false,
          fix: { week, sessionIndex, field, topicIndex, value: fixed }, location
        }));
      }
    }

    // Trailing counter in a subject ("Anatomy 1")
    if (field === 'subject') {
      const m = trimmed.match(/^(.*?)\s+\d+$/);
      if (m && knownSubjects.includes(m[1].trim().toLowerCase())) {
        push(makeSuggestion({
          rule: 'subject-trailing-counter', field, label: `Subject has a trailing counter ("${trimmed}")`,
          current: str, suggested: m[1].trim(), safe: false,
          fix: { week, sessionIndex, field, value: m[1].trim() }, location
        }));
      }
    }

    // Mixed Arabic and English digits
    if (/[0-9]/.test(str) && /[٠-٩]/.test(str)) {
      const fixed = convertArabicDigits(str);
      push(makeSuggestion({
        rule: 'mixed-digits', field, label: `${label} mixes Arabic and English digits`,
        current: str, suggested: fixed, safe: false,
        fix: { week, sessionIndex, field, ...(topicIndex !== undefined && topicIndex !== null ? { topicIndex } : {}), value: fixed }, location
      }));
    }

    // Text that looks cut off at the end
    if (/(-|…|\.\.\.)\s*$/.test(trimmed)) {
      push(makeSuggestion({
        rule: 'cut-off-text', field, label: `${label} looks cut off at the end`,
        current: str, suggested: null, safe: false, fix: null, location
      }));
    }

    // Length: topic long enough to be shrunk or wrapped on the page
    if (field === 'topic' && trimmed.length > LONG_TOPIC_CHARS) {
      push(makeSuggestion({
        rule: 'length-topic', field, label: `Topic is very long (${trimmed.length} characters) — it may be shrunk or wrapped on the page`,
        current: str, suggested: null, safe: false, fix: null, location
      }));
    }
  };

  scopedSessions.forEach(({ week, sessionIndex, session }) => {
    checkTextValue(session.subject, 'subject', week, sessionIndex);
    checkTextValue(session.place, 'place', week, sessionIndex);
    (session.topics || []).forEach((topic, tIdx) => {
      checkTextValue(topic, 'topic', week, sessionIndex, tIdx);
    });
  });

  // Module title length (attached to the first in-scope page, if any)
  const title = schedule.module?.title;
  if (typeof title === 'string' && title.trim().length > LONG_TITLE_CHARS) {
    const firstPage = pageList?.[0];
    const week = firstPage?.week ?? weeks[0]?.n ?? 1;
    const sectionId = firstPage?.sectionId ?? sections[0]?.id;
    push(makeSuggestion({
      rule: 'length-title', field: 'title',
      label: `Module title is very long (${title.trim().length} characters) — it may be shrunk or wrapped on the page`,
      current: title, suggested: null, safe: false, fix: null,
      location: { week, sectionId, sessionIndex: undefined, field: 'title' }
    }));
  }

  // ------------------------------------------------------------------
  // Consistency checks (whole project, reported only on in-scope pages)
  // ------------------------------------------------------------------
  const allSessions = [];
  weeks.forEach(week => {
    (week.sessions || []).forEach((session, sessionIndex) => {
      if (session?.status === 'leave') return;
      allSessions.push({ week: week.n, sessionIndex, session });
    });
  });

  // Same subject written in different ways (incl. inconsistent case)
  const subjectGroups = new Map();
  allSessions.forEach(({ session }) => {
    const raw = String(session.subject || '').trim();
    if (!raw) return;
    const key = normalizeKey(raw);
    if (!subjectGroups.has(key)) subjectGroups.set(key, []);
    subjectGroups.get(key).push(raw);
  });
  subjectGroups.forEach(raws => {
    if (new Set(raws).size < 2) return;
    const canonical = mostFrequent(raws);
    allSessions.forEach(({ week, sessionIndex, session }) => {
      const raw = String(session.subject || '').trim();
      if (!raw || normalizeKey(raw) !== normalizeKey(canonical)) return;
      if (raw === canonical) return;
      if (!isInScope(week, sessionIndex)) return;
      push(makeSuggestion({
        rule: 'subject-inconsistent', field: 'subject',
        label: `Subject is written more than one way ("${raw}" vs "${canonical}")`,
        current: raw, suggested: canonical, safe: false,
        fix: { week, sessionIndex, field: 'subject', value: canonical },
        location: locFor(week, sessionIndex, 'subject')
      }));
    });
  });

  // Same place written in different ways (Hall 6 / Hall6 / hall 6)
  const placeGroups = new Map();
  allSessions.forEach(({ session }) => {
    const raw = String(session.place || '').trim();
    if (!raw) return;
    const key = normalizePlaceKey(raw);
    if (!placeGroups.has(key)) placeGroups.set(key, []);
    placeGroups.get(key).push(raw);
  });
  placeGroups.forEach(raws => {
    if (new Set(raws).size < 2) return;
    // Most frequent spelling wins; it is what the team already writes most.
    const canonical = mostFrequent(raws);
    allSessions.forEach(({ week, sessionIndex, session }) => {
      const raw = String(session.place || '').trim();
      if (!raw || normalizePlaceKey(raw) !== normalizePlaceKey(canonical)) return;
      if (raw === canonical) return;
      if (!isInScope(week, sessionIndex)) return;
      push(makeSuggestion({
        rule: 'place-inconsistent', field: 'place',
        label: `Place is written more than one way ("${raw}" vs "${canonical}")`,
        current: raw, suggested: canonical, safe: false,
        fix: { week, sessionIndex, field: 'place', value: canonical },
        location: locFor(week, sessionIndex, 'place')
      }));
    });
  });

  // Same topic in different spellings across weeks
  const topicGroups = new Map();
  allSessions.forEach(({ session }) => {
    (session.topics || []).forEach(topic => {
      const raw = String(topic || '').trim();
      if (!raw) return;
      const key = normalizeTopicKey(raw);
      if (!topicGroups.has(key)) topicGroups.set(key, []);
      topicGroups.get(key).push(raw);
    });
  });
  topicGroups.forEach(raws => {
    if (new Set(raws).size < 2) return;
    const canonical = mostFrequent(raws);
    allSessions.forEach(({ week, sessionIndex, session }) => {
      (session.topics || []).forEach((topic, tIdx) => {
        const raw = String(topic || '').trim();
        if (!raw || normalizeTopicKey(raw) !== normalizeTopicKey(canonical)) return;
        if (raw === canonical) return;
        if (!isInScope(week, sessionIndex)) return;
        push(makeSuggestion({
          rule: 'topic-inconsistent', field: 'topic',
          label: `Topic is spelled more than one way across weeks ("${raw}" vs "${canonical}")`,
          current: raw, suggested: canonical, safe: false,
          fix: { week, sessionIndex, field: 'topic', topicIndex: tIdx, value: canonical },
          location: locFor(week, sessionIndex, 'topic', tIdx)
        }));
      });
    });
  });

  // Time written in different styles
  const timeStyles = new Set();
  allSessions.forEach(({ session }) => {
    ['start', 'end'].forEach(f => {
      const style = timeStyle(session[f]);
      if (style !== 'other') timeStyles.add(style);
    });
  });
  if (timeStyles.size > 1) {
    allSessions.forEach(({ week, sessionIndex, session }) => {
      ['start', 'end'].forEach(f => {
        const raw = session[f];
        const style = timeStyle(raw);
        if (style === 'other' || style === 'padded') return;
        const canonical = toCanonicalTime(raw);
        if (!canonical || canonical === raw) return;
        if (!isInScope(week, sessionIndex)) return;
        push(makeSuggestion({
          rule: 'time-inconsistent', field: 'time',
          label: `Time is written in a different style ("${raw}" — most times use HH:MM)`,
          current: raw, suggested: canonical, safe: false,
          fix: { week, sessionIndex, field: f, value: canonical },
          location: locFor(week, sessionIndex, 'time')
        }));
      });
    });
  }

  // Sort: by page (week, then section), then session, then field, then rule.
  const pageOrder = new Map();
  (pageList || []).forEach((p, i) => pageOrder.set(`${p.week}|${p.sectionId}`, i));
  suggestions.sort((a, b) => {
    const pa = pageOrder.get(`${a.location.week}|${a.location.sectionId}`) ?? 999;
    const pb = pageOrder.get(`${b.location.week}|${b.location.sectionId}`) ?? 999;
    if (pa !== pb) return pa - pb;
    if ((a.location.week ?? 0) !== (b.location.week ?? 0)) return (a.location.week ?? 0) - (b.location.week ?? 0);
    if ((a.location.sessionIndex ?? 0) !== (b.location.sessionIndex ?? 0)) return (a.location.sessionIndex ?? 0) - (b.location.sessionIndex ?? 0);
    return a.rule.localeCompare(b.rule);
  });

  return suggestions;
}

/** Stable signature of a suggestion (used for "Ignore"). */
export function suggestionSignature(suggestion) {
  return suggestion.id;
}

/** Remove suggestions the user already ignored for this project. */
export function filterIgnored(suggestions, ignoredSet) {
  if (!ignoredSet || ignoredSet.size === 0) return suggestions;
  return suggestions.filter(s => !ignoredSet.has(s.id));
}

/**
 * Apply one fix to a schedule. Pure: returns a new schedule, never mutates.
 * A topic fix with value === null removes that topic line.
 */
export function applyTextFix(schedule, fix) {
  if (!fix || !schedule) return schedule;
  const next = JSON.parse(JSON.stringify(schedule));
  const week = (next.weeks || []).find(w => w.n === fix.week);
  const session = week?.sessions?.[fix.sessionIndex];
  if (!session) return next;
  if (fix.field === 'topic') {
    if (!Array.isArray(session.topics)) return next;
    if (fix.value === null) {
      session.topics.splice(fix.topicIndex, 1);
    } else {
      session.topics[fix.topicIndex] = fix.value;
    }
  } else if (fix.field === 'subject') {
    session.subject = fix.value;
  } else if (fix.field === 'place') {
    session.place = fix.value;
  } else if (fix.field === 'start' || fix.field === 'end') {
    session[fix.field] = fix.value;
  } else if (fix.field === 'title') {
    if (next.module) next.module.title = fix.value;
  }
  return next;
}

/** Apply several fixes in order. Pure. */
export function applyTextFixes(schedule, fixes) {
  if (!Array.isArray(fixes) || fixes.length === 0) return schedule;
  return fixes.reduce((acc, fix) => applyTextFix(acc, fix), schedule);
}
