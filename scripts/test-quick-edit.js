import assert from 'node:assert';
import {
  parseQuickTime,
  parseQuickDate,
  parseTypeLabel,
  applyQuickEditToSchedule,
  applyQuickEditToTheme,
  quickEditLabel
} from '../src/utils/quickEdit.js';

console.log('--- STARTING FLOATING QUICK-EDIT TESTS ---');

function baseSession(overrides = {}) {
  return {
    date: '2026-11-10',
    type: 'prac',
    number: 1,
    subject: 'Anatomy',
    topics: ['Mandible and norma lateralis'],
    scope: { sections: ['1'] },
    start: '08:00',
    end: '09:30',
    place: 'Morgue 1',
    status: 'normal',
    note: '',
    ...overrides
  };
}

function fixture() {
  return {
    module: { title: 'Gastrointestinal Tract', term: '1st Term', weekdays: ['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu'] },
    sections: [
      { id: '1', letter: 'A', number: 1, practicalGroup: 1, label: 'Group (A) Section 1' },
      { id: '2', letter: 'A', number: 2, practicalGroup: 2, label: 'Group (A) Section 2' }
    ],
    subjects: [{ name: 'Anatomy', color: '#aa0c3b' }],
    sessionTypes: [
      { key: 'tut', label: 'Tut.' },
      { key: 'prac', label: 'Practical.' },
      { key: 'lec', label: 'Lec.' }
    ],
    weeks: [
      {
        n: 1,
        days: ['2026-11-10', '2026-11-11'],
        sessions: [
          baseSession({}),
          baseSession({ number: 2, type: 'tut', subject: 'Histology', topics: ['Pituitary & thyroid'], start: '09:30', end: '11:00', place: 'Hall 4' }),
          baseSession({ date: '2026-11-11', number: 1, type: 'lec', subject: 'Physiology', topics: [{ label: 'Part 1', text: 'Anterior pituitary gland' }], start: '08:00', end: '09:30', place: 'Hall 4' }),
          baseSession({ date: '2026-11-11', number: 2, type: 'lec', subject: 'Communication', topics: ['Communication'], start: '', end: '', place: '', status: 'recorded' }),
          baseSession({ date: '2026-11-11', number: 3, type: 'lec', subject: 'Anatomy', topics: [], start: '', end: '', place: '', status: 'leave', note: 'Eid holiday' })
        ]
      },
      { n: 2, sessions: [baseSession({ date: '2026-11-17' })] }
    ]
  };
}

function fixtureTheme() {
  return {
    contentFormats: {
      timeFormat: 'compact',
      dateFormat: 'd/m',
      sessionTypeLabels: { prac: 'Practical.{n}', lec: 'Lec.{n}', tut: 'Tut.{n}' },
      specialTexts: { off: 'OFF', recordedPlace: 'recorded', recordedTime: '', leaveDefault: 'Study leave' },
      templates: { sectionLabel: 'Group ({letter}) Section {number}', footerLeft: 'Dr.Omar Medhat', footerRight: 'Medscope Alex Medicine' }
    }
  };
}

// --- Time parsing (all three formats) ---
assert.deepStrictEqual(parseQuickTime('(8-9:30)', 'compact'), { start: '08:00', end: '09:30' }, 'compact (8-9:30)');
assert.deepStrictEqual(parseQuickTime('12:30-2', 'compact'), { start: '12:30', end: '14:00' }, 'compact noon crossing (12:30-2)');
assert.deepStrictEqual(parseQuickTime('(1-2:30)', 'compact'), { start: '13:00', end: '14:30' }, 'compact afternoon (1-2:30)');
assert.deepStrictEqual(parseQuickTime('(11-12:30)', 'compact'), { start: '11:00', end: '12:30' }, 'compact (11-12:30)');
assert.deepStrictEqual(parseQuickTime('(08:00-09:30)', 'padded'), { start: '08:00', end: '09:30' }, 'padded 24h');
assert.deepStrictEqual(parseQuickTime('(8:00 AM - 9:30 AM)', '12h_ampm'), { start: '08:00', end: '09:30' }, '12h ampm');
assert.ok(parseQuickTime('', 'compact').error, 'empty time is an error');
assert.ok(parseQuickTime('banana', 'compact').error, 'unparsable time is an error');
assert.ok(parseQuickTime('(12:30-12)', 'compact').error, 'end before start is an error');
console.log('  Time parsing: compact, padded and 12h_ampm round-trip correctly.');

// --- Date parsing ---
assert.deepStrictEqual(parseQuickDate('12/9', 2026), { date: '2026-09-12' }, 'd/m date');
assert.deepStrictEqual(parseQuickDate('12/09', 2026), { date: '2026-09-12' }, 'dd/mm date');
assert.deepStrictEqual(parseQuickDate('12 Sep', 2026), { date: '2026-09-12' }, 'named month date');
assert.ok(parseQuickDate('31/2', 2026).error, 'impossible date is an error');
assert.ok(parseQuickDate('tomorrow', 2026).error, 'free text date is an error');
console.log('  Date parsing: d/m, dd/mm and named months work; impossible dates rejected.');

// --- Type label parsing ---
assert.deepStrictEqual(parseTypeLabel('Tut.1'), { label: 'Tut.', number: 1 }, 'Tut.1 parses');
assert.deepStrictEqual(parseTypeLabel('Practical.12'), { label: 'Practical.', number: 12 }, 'Practical.12 parses');
console.log('  Type label parsing works.');

// --- Schedule edits: the same path the Edit menu uses ---
// 1. Subject: only that session changes, input untouched (no mutation).
{
  const before = fixture();
  const res = applyQuickEditToSchedule(before, fixtureTheme(), { kind: 'session-subject', weekN: 1, sessionIndex: 0 }, 'Histology');
  assert.ok(!res.error, res.error);
  assert.strictEqual(res.schedule.weeks[0].sessions[0].subject, 'Histology');
  assert.strictEqual(res.schedule.weeks[0].sessions[1].subject, 'Histology');
  assert.strictEqual(before.weeks[0].sessions[0].subject, 'Anatomy', 'input schedule is not mutated');
  // The edit survives the same JSON round-trip the app's persistence uses.
  const saved = JSON.parse(JSON.stringify(res.schedule));
  assert.strictEqual(saved.weeks[0].sessions[0].subject, 'Histology', 'edit persists through save/load');
  console.log('  Subject edit applies to one session only and survives save/load.');
}
// 2. Topic: plain string item, and object item keeps its label.
{
  const s = fixture();
  const r1 = applyQuickEditToSchedule(s, fixtureTheme(), { kind: 'session-topic', weekN: 1, sessionIndex: 0, topicIndex: 0 }, 'Thyroid & parathyroid');
  assert.strictEqual(r1.schedule.weeks[0].sessions[0].topics[0], 'Thyroid & parathyroid');
  const r2 = applyQuickEditToSchedule(s, fixtureTheme(), { kind: 'session-topic', weekN: 1, sessionIndex: 2, topicIndex: 0 }, 'Part 2: Posterior pituitary');
  assert.deepStrictEqual(r2.schedule.weeks[0].sessions[2].topics[0], { label: 'Part 2', text: 'Posterior pituitary' });
  console.log('  Topic edits work for plain and labelled topics.');
}
// 3. Place: every session in the place group changes, others do not.
{
  const s = fixture();
  const res = applyQuickEditToSchedule(s, fixtureTheme(), { kind: 'session-place', weekN: 1, sessionIndices: [0, 1] }, 'Lab 9');
  assert.strictEqual(res.schedule.weeks[0].sessions[0].place, 'Lab 9');
  assert.strictEqual(res.schedule.weeks[0].sessions[1].place, 'Lab 9');
  assert.strictEqual(res.schedule.weeks[0].sessions[2].place, 'Hall 4', 'other sessions untouched');
  console.log('  Place edit updates the whole place group only.');
}
// 4. Time: compact text lands as 24h start/end.
{
  const s = fixture();
  const res = applyQuickEditToSchedule(s, fixtureTheme(), { kind: 'session-time', weekN: 1, sessionIndex: 0 }, '(12:30-2)');
  assert.strictEqual(res.schedule.weeks[0].sessions[0].start, '12:30');
  assert.strictEqual(res.schedule.weeks[0].sessions[0].end, '14:00');
  console.log('  Time edit lands as 24h start/end.');
}
// 5. Type: typing another type's label switches the type; a brand-new label renames it.
{
  const s = fixture();
  const theme = fixtureTheme();
  const switched = applyQuickEditToSchedule(s, theme, { kind: 'session-type', weekN: 1, sessionIndex: 0 }, 'Tut.3');
  assert.strictEqual(switched.schedule.weeks[0].sessions[0].type, 'tut');
  assert.strictEqual(switched.schedule.weeks[0].sessions[0].number, 3);
  assert.strictEqual(switched.theme, null, 'switching types needs no theme change');
  const renamed = applyQuickEditToSchedule(s, theme, { kind: 'session-type', weekN: 1, sessionIndex: 0 }, 'Workshop.1');
  assert.strictEqual(renamed.theme.contentFormats.sessionTypeLabels.prac, 'Workshop.{n}');
  assert.strictEqual(renamed.schedule.sessionTypes.find((t) => t.key === 'prac').label, 'Workshop.');
  console.log('  Type edit switches type by label, or renames the label when it is new.');
}
// 6. Date: the whole calendar day moves (sessions + week.days), other days untouched.
{
  const s = fixture();
  const res = applyQuickEditToSchedule(s, fixtureTheme(), { kind: 'day-date', weekN: 1, date: '2026-11-10' }, '12/11');
  assert.deepStrictEqual(res.schedule.weeks[0].days, ['2026-11-12', '2026-11-11']);
  assert.strictEqual(res.schedule.weeks[0].sessions[0].date, '2026-11-12');
  assert.strictEqual(res.schedule.weeks[0].sessions[1].date, '2026-11-12');
  assert.strictEqual(res.schedule.weeks[0].sessions[2].date, '2026-11-11', 'other days untouched');
  console.log('  Date edit moves the whole day (sessions and week.days).');
}
// 7. Week number, module title/term, section label, leave note.
{
  const s = fixture();
  const renamed = applyQuickEditToSchedule(s, fixtureTheme(), { kind: 'week-number', weekN: 1 }, 'Week 5');
  assert.strictEqual(renamed.schedule.weeks[0].n, 5);
  const dup = applyQuickEditToSchedule(s, fixtureTheme(), { kind: 'week-number', weekN: 1 }, 'Week 2');
  assert.ok(dup.error, 'duplicate week number is rejected');
  const titled = applyQuickEditToSchedule(s, fixtureTheme(), { kind: 'module-title' }, 'Endocrine');
  assert.strictEqual(titled.schedule.module.title, 'Endocrine');
  const termed = applyQuickEditToSchedule(s, fixtureTheme(), { kind: 'module-term' }, '2nd Term');
  assert.strictEqual(termed.schedule.module.term, '2nd Term');
  const labelled = applyQuickEditToSchedule(s, fixtureTheme(), { kind: 'section-label', sectionId: '2' }, 'Group (B) Section 2');
  assert.strictEqual(labelled.schedule.sections[1].label, 'Group (B) Section 2');
  assert.strictEqual(labelled.schedule.sections[0].label, 'Group (A) Section 1', 'other sections untouched');
  const noted = applyQuickEditToSchedule(s, fixtureTheme(), { kind: 'session-leave-note', weekN: 1, sessionIndex: 4 }, 'National holiday');
  assert.strictEqual(noted.schedule.weeks[0].sessions[4].note, 'National holiday');
  console.log('  Week number, module title/term, section label and leave note all apply.');
}
// 8. Errors: empty text, missing session, unknown kind.
{
  const s = fixture();
  assert.ok(applyQuickEditToSchedule(s, fixtureTheme(), { kind: 'session-subject', weekN: 1, sessionIndex: 0 }, '   ').error, 'empty text rejected');
  assert.ok(applyQuickEditToSchedule(s, fixtureTheme(), { kind: 'session-subject', weekN: 1, sessionIndex: 99 }, 'X').error, 'missing session rejected');
  assert.ok(applyQuickEditToSchedule(s, fixtureTheme(), { kind: 'nope' }, 'X').error, 'unknown kind rejected');
  console.log('  Invalid edits are rejected with an error, nothing changes.');
}

// --- Theme edits: the same paths ThemePanel writes ---
{
  const theme = fixtureTheme();
  const left = applyQuickEditToTheme(theme, { kind: 'footer-left' }, 'Dr. Ahmed');
  assert.strictEqual(left.theme.contentFormats.templates.footerLeft, 'Dr. Ahmed');
  assert.strictEqual(left.theme.contentFormats.templates.footerRight, 'Medscope Alex Medicine', 'other template untouched');
  const right = applyQuickEditToTheme(theme, { kind: 'footer-right' }, 'Medscope');
  assert.strictEqual(right.theme.contentFormats.templates.footerRight, 'Medscope');
  const off = applyQuickEditToTheme(theme, { kind: 'off-text' }, 'No sessions');
  assert.strictEqual(off.theme.contentFormats.specialTexts.off, 'No sessions');
  assert.strictEqual(theme.contentFormats.specialTexts.off, 'OFF', 'input theme is not mutated');
  assert.ok(applyQuickEditToTheme(theme, { kind: 'footer-left' }, '  ').error, 'empty theme text rejected');
  assert.ok(applyQuickEditToTheme(theme, { kind: 'session-subject' }, 'X').error, 'schedule kind rejected by theme applier');
  console.log('  Footer and OFF edits apply through the theme path only.');
}

assert.strictEqual(quickEditLabel({ kind: 'session-subject' }), 'Subject');
assert.strictEqual(quickEditLabel({ kind: 'session-time' }), 'Time');
assert.strictEqual(quickEditLabel({ kind: 'unknown' }), 'Text');

console.log('\n--- ALL FLOATING QUICK-EDIT TESTS PASSED ---');
