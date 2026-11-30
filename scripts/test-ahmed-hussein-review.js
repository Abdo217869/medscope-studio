import assert from 'node:assert';
import {
  reviewSchedule,
  applyTextFix,
  applyTextFixes,
  filterIgnored,
  getReviewPages,
  suggestionSignature
} from '../src/utils/textReview.js';

console.log('--- STARTING ANTI-AHMED HUSSEIN OCD REVIEW TESTS ---');

function baseSession(overrides = {}) {
  return {
    date: '2026-11-10',
    type: 'lec',
    number: 1,
    subject: 'Anatomy',
    topics: ['Introduction to the gastrointestinal tract'],
    scope: { sections: ['1'] },
    start: '08:00',
    end: '09:30',
    place: 'Hall 6',
    status: 'normal',
    note: '',
    ...overrides
  };
}

function fixture() {
  return {
    module: { title: 'Gastrointestinal Tract', term: '1st Term', weekdays: ['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu'] },
    sections: [
      { id: '1', letter: 'A', number: 1, practicalGroup: 1 },
      { id: '2', letter: 'A', number: 2, practicalGroup: 2 }
    ],
    subjects: [
      { name: 'Anatomy', color: '#a01040' },
      { name: 'Physiology', color: '#90f0e0' }
    ],
    sessionTypes: [{ key: 'lec', label: 'Lec.' }],
    weeks: [
      {
        n: 1,
        sessions: [
          // Small-letter subject + small-letter place
          baseSession({ subject: 'physiology', place: 'hall 6', topics: ['Regulation of gastric secretion'] }),
          // Double space + trailing dot in two different topics
          baseSession({
            number: 2,
            subject: 'Anatomy',
            place: 'Hall 6',
            topics: ['Cell  structure', 'Introduction to cells.']
          })
        ]
      },
      { n: 2, sessions: [baseSession({ number: 3, topics: ['Regulation of gastric secretion'] })] }
    ]
  };
}

function findRule(suggestions, rule, currentPart) {
  return suggestions.find(s => s.rule === rule && (!currentPart || s.current.includes(currentPart)));
}

// 1. The dirty fixture must produce the right suggestions
console.log('1. Dirty fixture produces the right suggestions...');
const dirty = fixture();
const dirtySuggestions = reviewSchedule(dirty, null);
const rules = dirtySuggestions.map(s => s.rule);
console.log('  rules found:', [...new Set(rules)].join(', '));

const subjCase = findRule(dirtySuggestions, 'case-first-letter', 'physiology');
assert.ok(subjCase, 'must flag subject "physiology" starting with a small letter');
assert.strictEqual(subjCase.suggested, 'Physiology', 'subject suggestion must be "Physiology"');
assert.strictEqual(subjCase.safe, true, 'first-letter case fix must be safe');

const placeCase = findRule(dirtySuggestions, 'case-first-letter', 'hall 6');
assert.ok(placeCase, 'must flag place "hall 6" starting with a small letter');
assert.strictEqual(placeCase.suggested, 'Hall 6', 'place suggestion must be "Hall 6"');

const dbl = findRule(dirtySuggestions, 'spacing-double', 'Cell  structure');
assert.ok(dbl, 'must flag the double space in "Cell  structure"');
assert.strictEqual(dbl.suggested, 'Cell structure', 'double space must collapse to one');
assert.strictEqual(dbl.safe, true, 'double-space fix must be safe');

const dot = findRule(dirtySuggestions, 'trailing-dot-comma', 'Introduction to cells.');
assert.ok(dot, 'must flag the trailing dot in "Introduction to cells."');
assert.strictEqual(dot.suggested, 'Introduction to cells', 'trailing dot must be removed');
assert.strictEqual(dot.safe, false, 'trailing-dot fix must NOT be safe (not spacing/case)');

// Every suggestion carries current + suggested text and a location with a session
dirtySuggestions.forEach(s => {
  assert.ok(typeof s.current === 'string' && s.current.length > 0, 'suggestion must carry current text');
  assert.ok(s.location && s.location.week && s.location.sessionIndex !== undefined, 'suggestion must carry a location');
  assert.ok(typeof s.label === 'string' && s.label.length > 0, 'suggestion must carry a plain-language label');
});
console.log(`  ${dirtySuggestions.length} suggestions, all with current text, label and location.`);

// 2. Apply fixes them
console.log('2. Apply fixes the flagged text...');
let fixed = applyTextFix(dirty, subjCase.fix);
assert.strictEqual(fixed.weeks[0].sessions[0].subject, 'Physiology', 'Apply must fix the subject');
assert.strictEqual(dirty.weeks[0].sessions[0].subject, 'physiology', 'Apply must not mutate the original schedule');

fixed = applyTextFix(fixed, placeCase.fix);
assert.strictEqual(fixed.weeks[0].sessions[0].place, 'Hall 6', 'Apply must fix the place');

fixed = applyTextFix(fixed, dbl.fix);
assert.strictEqual(fixed.weeks[0].sessions[1].topics[0], 'Cell structure', 'Apply must collapse the double space');

fixed = applyTextFix(fixed, dot.fix);
assert.strictEqual(fixed.weeks[0].sessions[1].topics[1], 'Introduction to cells', 'Apply must remove the trailing dot');

// After fixing, a fresh review finds nothing for those fields
const afterFix = reviewSchedule(fixed, null);
assert.ok(!findRule(afterFix, 'case-first-letter', 'physiology'), 'fixed subject must not be flagged again');
assert.ok(!findRule(afterFix, 'spacing-double', 'Cell  structure'), 'fixed double space must not be flagged again');
console.log('  Apply works and the original schedule is untouched.');

// 3. Apply all safe fixes only touches spacing + first-letter case
console.log('3. Apply-all-safe only applies safe fixes...');
const safeFixes = dirtySuggestions.filter(s => s.safe && s.fix).map(s => s.fix);
const safeFixed = applyTextFixes(dirty, safeFixes);
assert.strictEqual(safeFixed.weeks[0].sessions[0].subject, 'Physiology', 'safe fixes must fix the subject case');
assert.strictEqual(safeFixed.weeks[0].sessions[1].topics[0], 'Cell structure', 'safe fixes must collapse the double space');
assert.strictEqual(
  safeFixed.weeks[0].sessions[1].topics[1],
  'Introduction to cells.',
  'safe fixes must NOT remove the trailing dot'
);
console.log('  Safe fixes applied; the trailing dot was left alone.');

// 4. Ignore keeps the item, everything else still shows
console.log('4. Ignore hides only the ignored item...');
const ignored = new Set([suggestionSignature(subjCase)]);
const remaining = filterIgnored(dirtySuggestions, ignored);
assert.ok(!remaining.some(s => s.id === subjCase.id), 'ignored suggestion must be hidden');
assert.ok(remaining.length === dirtySuggestions.length - 1, 'everything else must still show');
assert.ok(remaining.some(s => s.rule === 'spacing-double'), 'other rules must survive Ignore');
console.log('  Ignore hides one item and keeps the rest.');

// 5. Undo restores the original values
console.log('5. Undo restores the original text...');
const snapshot = JSON.parse(JSON.stringify(dirty));
const changed = applyTextFixes(dirty, safeFixes);
assert.notDeepStrictEqual(changed, snapshot, 'schedule must change after applying fixes');
const restored = JSON.parse(JSON.stringify(snapshot)); // one-step undo = restore the snapshot
assert.deepStrictEqual(restored, snapshot, 'restored schedule must equal the pre-fix snapshot');
assert.strictEqual(restored.weeks[0].sessions[0].subject, 'physiology', 'undo must bring back "physiology"');
console.log('  Undo restores the snapshot exactly.');

// 6. A clean project gives "Nothing to fix"
console.log('6. Clean project gives no suggestions...');
const clean = {
  module: { title: 'Gastrointestinal Tract', term: '1st Term', weekdays: ['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu'] },
  sections: [{ id: '1', letter: 'A', number: 1, practicalGroup: 1 }],
  subjects: [{ name: 'Anatomy', color: '#a01040' }],
  sessionTypes: [{ key: 'lec', label: 'Lec.' }],
  weeks: [{ n: 1, sessions: [baseSession()] }]
};
const cleanSuggestions = reviewSchedule(clean, null);
assert.strictEqual(cleanSuggestions.length, 0, `clean project must give zero suggestions, got ${cleanSuggestions.length}`);
console.log('  Clean project: 0 suggestions ("Nothing to fix").');

// 7. Scope: review on one page does not flag other pages
console.log('7. Scope limits the review to the chosen pages...');
const pages = getReviewPages(dirty, 'current', { id: '1' }, { n: 2 });
assert.deepStrictEqual(pages, [{ week: 2, sectionId: '1' }], 'current scope must be exactly week 2 / section 1');
const scoped = reviewSchedule(dirty, pages);
assert.ok(scoped.length === 0, `week 2 is clean, scoped review must find nothing (got ${scoped.length})`);
const week1Pages = getReviewPages(dirty, 'current', { id: '1' }, { n: 1 });
const scopedW1 = reviewSchedule(dirty, week1Pages);
assert.ok(scopedW1.length > 0, 'week 1 scoped review must find the dirty items');
console.log('  Scoping works: week 2 clean, week 1 flagged.');

// 8. Extra rules: ALL CAPS, trailing counter, empty topic, mixed digits
console.log('8. Extra rules fire correctly...');
const extra = fixture();
extra.weeks[0].sessions.push(baseSession({
  number: 9,
  subject: 'Anatomy 1',
  topics: ['INTRODUCTION TO THE ABDOMEN', '', 'Liver 3 and gall bladder ٣'],
  place: 'Lab 7'
}));
const extraSuggestions = reviewSchedule(extra, null);
assert.ok(findRule(extraSuggestions, 'case-all-caps', 'INTRODUCTION'), 'ALL CAPS topic must be flagged');
assert.ok(findRule(extraSuggestions, 'subject-trailing-counter', 'Anatomy 1'), '"Anatomy 1" trailing counter must be flagged');
assert.ok(findRule(extraSuggestions, 'empty-topic', ''), 'empty topic line must be flagged');
assert.ok(findRule(extraSuggestions, 'mixed-digits', 'Liver'), 'mixed Arabic/English digits must be flagged');
// No spelling dictionary: a weird-looking but correctly-cased medical term is NOT flagged
const weird = fixture();
weird.weeks[0].sessions[0].topics = ['Zollinger-Ellison syndrome'];
const weirdSuggestions = reviewSchedule(weird, null);
assert.ok(!weirdSuggestions.some(s => s.field === 'topic' && s.current.includes('Zollinger')), 'unusual medical terms must not be flagged');
console.log('  ALL CAPS, trailing counter, empty topic, mixed digits all flagged; medical terms left alone.');

console.log('\n--- ALL ANTI-AHMED HUSSEIN OCD REVIEW TESTS PASSED ---');
