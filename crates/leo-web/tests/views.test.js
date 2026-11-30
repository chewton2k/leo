const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const S = require('../src/web/schedule.js');

const read = (name) => fs.readFileSync(path.join(__dirname, '../src/web', name), 'utf8').replace(/\r\n/g, '\n');
const between = (text, from, to) => {
  const start = text.indexOf(from);
  const end = text.indexOf(to, start);
  assert.ok(start >= 0 && end > start, `${from} … ${to}`);
  return text.slice(start, end);
};

const now = new Date(2026, 10, 18, 12);
const tasks = {
  late: { title: 'Pay rent', kind: 'other', date: '2026-11-02', note: null },
  mon: { title: 'Lab report', kind: 'deadline', date: '2026-11-16', note: { title: 'Biology' } },
  today: { title: 'Call Maya', kind: 'meeting', date: '2026-11-18', note: null },
  loose: { title: 'Draft essay outline', kind: 'assignment', date: null, note: { title: 'History' } },
};
const names = (filter) => Object.entries(tasks).filter(([, t]) => S.taskMatches(t, filter, now)).map(([id]) => id);

test('an empty task filter shows every task', () => {
  assert.deepEqual(names({}), ['late', 'mon', 'today', 'loose']);
  assert.deepEqual(names({ words: '  ', from: '', kind: '', time: '' }), ['late', 'mon', 'today', 'loose']);
});

test('each task field narrows on its own', () => {
  assert.deepEqual(names({ words: 'MAYA' }), ['today']);
  assert.deepEqual(names({ from: 'notes' }), ['mon', 'loose']);
  assert.deepEqual(names({ from: 'own' }), ['late', 'today']);
  assert.deepEqual(names({ kind: 'meeting' }), ['today']);
  assert.deepEqual(names({ time: 'earlier' }), ['late', 'mon']);
  assert.deepEqual(names({ time: 'none' }), ['loose']);
});

test('task fields combine and unknown source or time values are ignored', () => {
  assert.deepEqual(names({ from: 'notes', time: 'earlier' }), ['mon']);
  assert.deepEqual(names({ words: 'e', from: 'own', kind: 'other' }), ['late']);
  assert.deepEqual(names({ from: 'elsewhere', time: 'someday' }), ['late', 'mon', 'today', 'loose']);
});

function calendarPart() {
  const text = read('app/calendar.js');
  const context = vm.createContext({});
  vm.runInContext(`const KIND_ORDER = ['assignment', 'exam', 'meeting', 'follow-up', 'deadline', 'other'];\n${between(text, 'const CAL_FROM', 'const calViews')}\n${between(text, 'function calFilterOf(', 'cal.filter =')}\nglobalThis.of = calFilterOf;`, context);
  return context.of;
}

test('a stored task view naming a kind, source or time that is gone becomes Any', () => {
  const of = calendarPart();
  assert.deepEqual({ ...of({ words: 'x', from: 'notes', kind: 'exam', time: 'earlier' }) }, { words: 'x', from: 'notes', kind: 'exam', time: 'earlier' });
  assert.deepEqual({ ...of({ words: 4, from: 'x', kind: 'retired', time: 'y' }) }, { words: '4', from: '', kind: '', time: '' });
  assert.deepEqual({ ...of(null) }, { words: '', from: '', kind: '', time: '' });
});

function boardsPart() {
  const context = vm.createContext({});
  vm.runInContext(`${between(read('app/boards.js'), 'const KANBAN_FILTER_PRIORITIES', 'const kanbanCardsIn')}\nglobalThis.of = kanbanFilterOf; globalThis.match = kanbanMatches;`, context);
  return context;
}

const columns = [{ id: 'a', name: 'To do' }, { id: 'b', name: 'Done' }];
const cards = [
  { id: 1, column: 'a', title: 'Write essay', subheading: 'History due', description: 'Outline FIRST', priority: 'high' },
  { id: 2, column: 'a', title: 'Read chapter', subheading: '', description: '', priority: '' },
  { id: 3, column: 'b', title: 'Email tutor', subheading: '', description: '', priority: 'low' },
];

test('an empty card filter shows every card', () => {
  const { match, of } = boardsPart();
  const blank = { ...of(null, columns) };
  assert.deepEqual(blank, { words: '', priority: '', column: '' });
  assert.equal(cards.filter((c) => match(c, blank, columns)).length, 3);
});

test('each card field narrows on its own, words reading title, subheading and description', () => {
  const { match } = boardsPart();
  const ids = (f) => cards.filter((c) => match(c, { words: '', priority: '', column: '', ...f }, columns)).map((c) => c.id);
  assert.deepEqual(ids({ words: 'ESSAY' }), [1]);
  assert.deepEqual(ids({ words: 'history' }), [1]);
  assert.deepEqual(ids({ words: 'outline first' }), [1]);
  assert.deepEqual(ids({ priority: 'none' }), [2]);
  assert.deepEqual(ids({ priority: 'low' }), [3]);
  assert.deepEqual(ids({ column: 'a' }), [1, 2]);
  assert.deepEqual(ids({ priority: 'high', column: 'b' }), []);
});

test('a stored card view naming a column or priority that is gone becomes Any', () => {
  const { match, of } = boardsPart();
  const filter = { ...of({ words: 'w', priority: 'urgent', column: 'gone' }, columns) };
  assert.deepEqual(filter, { words: 'w', priority: '', column: '' });
  assert.equal(match(cards[2], { words: '', priority: '', column: 'gone' }, columns), true);
});

test('saved views keep at most twenty, ignore damaged storage and name the current one', () => {
  const kept = new Map();
  const context = vm.createContext({ localStorage: { getItem: (k) => (kept.has(k) ? kept.get(k) : null), setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) } });
  vm.runInContext(`${between(read('app/popup-menu.js'), 'const VIEWS_MOST', 'function viewsControls(')}\nglobalThis.store = viewsStore;`, context);
  const store = context.store('b1');
  assert.equal(store.all().length, 0);
  kept.set('leo-views-b1', '{oops');
  assert.equal(store.all().length, 0);
  store.save(Array.from({ length: 25 }, (_, i) => ({ name: `v${i}`, words: '' })));
  assert.equal(store.all().length, 20);
  store.pick('v3');
  assert.equal(store.current().name, 'v3');
  store.pick('v24');
  assert.equal(store.current(), null);
  store.pick('');
  assert.equal(kept.has('leo-view-b1'), false);
  kept.set('leo-views-b1', JSON.stringify([null, { name: 3 }, { name: '' }, { name: 'ok' }]));
  assert.deepEqual([...store.all().map((v) => v.name)], ['ok']);
});
