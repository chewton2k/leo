const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const S = require('../src/web/schedule.js');
const read = (file) => fs.readFileSync(path.join(__dirname, '../src/web', file), 'utf8').replace(/\r\n/g, '\n');
const slice = (text, from, to) => {
  const start = text.indexOf(from);
  const end = text.indexOf(to, start);
  assert.ok(start >= 0 && end > start, `${from} … ${to}`);
  return text.slice(start, end);
};
const tick = () => new Promise((done) => setImmediate(done));
const later = () => {
  let settle;
  const promise = new Promise((resolve, reject) => { settle = { resolve, reject }; });
  return { promise, ...settle };
};

function timers() {
  const waiting = new Map();
  let next = 0;
  return {
    setTimeout: (run) => { waiting.set(++next, run); return next; },
    clearTimeout: (id) => waiting.delete(id),
    fire: () => { const runs = [...waiting.values()]; waiting.clear(); runs.forEach((run) => run()); },
  };
}

function element() {
  const listeners = {};
  return {
    listeners, value: '', innerHTML: '', disabled: false, dataset: {}, rows: [],
    addEventListener: (type, run) => { listeners[type] = run; },
    focus() {}, setSelectionRange() {},
    querySelectorAll() { return this.rows; },
  };
}

test('Add to a note cannot add to the old note once Change is pressed', async () => {
  const parts = Object.fromEntries(['#add-target', '#add-where', '#add-go', '#add-change', '#add-search'].map((id) => [id, element()]));
  const asked = [];
  const clock = timers();
  const context = {
    ...clock, window: {}, Date, Math, enc: encodeURIComponent, esc: String, ICON: {}, md: { render: String }, segmented: () => '', sheetButtons: () => '',
    cleanTitle: String, folderLabel: String, paneWith: () => null, closeSheet() {}, toast() {}, Locked: class extends Error {},
    state: { view: 'note', session: { note: { id: 'old', title: 'Old note' }, title: { textContent: 'Old note' }, doc: { caretLine: () => 1 } } },
    sheet: () => ({}), $: (sel) => parts[sel],
    api: async (url) => {
      asked.push(url);
      return url.startsWith('/api/search') ? [{ id: 'new', title: 'New note' }] : { version: 'v' };
    },
  };
  vm.createContext(context);
  vm.runInContext(slice(read('app/passages.js'), 'function requestId(', '\n  drawTarget();\n') + '\n  drawTarget();\n  drawWhere();\n}\nglobalThis.addSheet = addSheet;', context);
  context.addSheet({ text: 'passage' });
  const go = parts['#add-go'];
  assert.equal(go.disabled, false, 'the open note is a chosen destination');
  parts['#add-change'].listeners.click();
  assert.equal(go.disabled, true);
  await go.listeners.click();
  assert.deepEqual(asked, []);

  const row = element();
  row.dataset.i = '0';
  parts['#add-target'].rows = [row];
  parts['#add-search'].value = 'new';
  parts['#add-search'].listeners.input();
  clock.fire();
  await tick();
  assert.equal(go.disabled, true, 'results alone choose nothing');
  row.listeners.click();
  assert.equal(go.disabled, false);
  await go.listeners.click();
  assert.deepEqual(asked.slice(1), ['/api/notes/new', '/api/notes/new/insert']);
});

function quickLeo(api) {
  const clock = timers();
  const input = { value: '', focus() {}, setAttribute() {}, removeAttribute() {} };
  const results = { innerHTML: '' };
  const sent = [];
  const went = [];
  const context = {
    ...clock, S, api, sent, went, enc: encodeURIComponent, esc: String, state: { view: 'workspace' }, ICON: {}, calLocale: () => 'en-US', shortcutText: String, shortcutKeys: String,
    chat: { button: () => '', askNew: (text) => sent.push(text) }, closeSheet() {}, toast() {}, drawQuickDue() {}, rel: String,
    noteHash: (id) => `#/n/${id}`, folderHash: String, go: (hash) => went.push(hash), flipList: (box, sel, key, change) => change(),
  };
  vm.createContext(context);
  const sheets = read('app/sheets.js');
  vm.runInContext(`const QUICK_PLACES = []; const QUICK_FLIP_MS = 0;
    ${slice(sheets, 'const QUICK_DOES', 'const inQuick')}
    const inQuick = (sel) => ({ '#quick-input': input, '#quick-results': results })[sel] || null;
    ${slice(sheets, 'async function quickSearch(', 'const QUICK_DUE_ROWS')}
    ${slice(sheets, 'async function quickGo(', '\nfunction menu(')}
    globalThis.quick = quick; globalThis.quickGo = quickGo;`, Object.assign(context, { input, results }));
  return { context, clock, input, results, sent, went, kinds: () => Array.from(context.quick.rows, (row) => row.kind) };
}

test('Enter after a failed Quick Leo lookup offers a retry and never asks Felix by itself', async () => {
  let works = false;
  const h = quickLeo(async (url) => {
    if (!works) throw new Error('down');
    return url.startsWith('/api/search') ? [{ id: 'n1', title: 'Binary heaps' }] : [];
  });
  h.input.value = 'binary heaps';
  await h.context.quickGo(0);
  assert.deepEqual(h.sent, []);
  assert.deepEqual(h.kinds().slice(0, 2), ['retry', 'ask']);
  assert.match(h.results.innerHTML, /Try again/);
  await h.context.quickGo(0);
  assert.deepEqual(h.sent, [], 'a second Enter only looks again');
  works = true;
  await h.context.quickGo(0);
  assert.deepEqual([h.sent, h.went], [[], []], 'the retry shows what it found and opens nothing');
  assert.equal(h.kinds()[0], 'open');
  await h.context.quickGo(0);
  assert.deepEqual([h.sent, h.went], [[], ['#/n/n1']]);
});

test('Enter after a longer Quick Leo lookup fails does not open what the shorter one found', async () => {
  let works = true;
  const h = quickLeo(async (url) => {
    if (!works) throw new Error('down');
    return url.startsWith('/api/search') ? [{ id: 'old', title: 'Binary' }] : [];
  });
  h.input.value = 'binary';
  await h.context.quickGo(0);
  h.went.length = 0;
  works = false;
  h.input.value = 'binary heaps';
  await h.context.quickGo(0);
  assert.deepEqual(h.went, []);
  assert.equal(h.kinds()[0], 'retry');
});

test('Enter after a Quick Leo lookup that never answers waits for a choice, and Ask Felix can be chosen', async () => {
  const h = quickLeo(() => new Promise(() => {}));
  h.input.value = 'binary heaps';
  const entered = h.context.quickGo(0);
  h.clock.fire();
  await entered;
  assert.deepEqual(h.sent, []);
  assert.equal(h.kinds()[1], 'ask');
  await h.context.quickGo(1, true);
  assert.deepEqual(h.sent, ['binary heaps']);
});

test('typing on while Enter waits for the lookup sends nothing half typed', async () => {
  const h = quickLeo(() => new Promise(() => {}));
  h.input.value = 'binary';
  const entered = h.context.quickGo(0);
  h.input.value = 'binary heaps and';
  h.clock.fire();
  await entered;
  assert.deepEqual(h.sent, []);
});

test('a lookup that works still lets Enter ask Felix, and a failed one does not hold up a task', async () => {
  const fine = quickLeo(async () => []);
  fine.input.value = 'binary heaps';
  await fine.context.quickGo(0);
  assert.deepEqual(fine.sent, ['binary heaps']);
  const posted = [];
  const failed = quickLeo(async (url) => {
    if (url !== '/api/tasks') throw new Error('down');
    posted.push(url);
    return { title: 'email Bob' };
  });
  Object.assign(failed.context, { requestId: () => 'r1', loadTasksWindow: async () => {} });
  failed.input.value = 'remind me to email Bob';
  await failed.context.quickGo(0);
  assert.deepEqual(posted, ['/api/tasks']);
});

test('the attachment picker takes nothing from the last query while the next one loads', async () => {
  const chat = read('chat.js');
  const clock = timers();
  const asks = [];
  const context = {
    ...clock, MOST_REFS: 8, state: { refs: [], pick: null, asking: null, messages: [{}] }, drawPick() {}, closePick: () => { context.state.pick = null; }, drawRefs() {}, remember() {}, input: { focus() {} },
    findNotes: () => { const ask = later(); asks.push(ask); return ask.promise; }, addRef: (refs, note) => [...refs, note],
  };
  vm.createContext(context);
  vm.runInContext(`let pickTimer = 0; let pickSeq = 0;
    ${slice(chat, '    function openPick(', '    function watchMention(')}
    ${slice(chat, '    function steer(e) {', "    panel.addEventListener('input'")}
    Object.assign(globalThis, { openPick, choose, steer });`, context);
  const enter = () => ({ key: 'Enter', isComposing: false, prevented: false, preventDefault() { this.prevented = true; } });
  context.openPick('button', 'heaps', 0);
  clock.fire();
  asks[0].resolve([{ id: 'heaps' }]);
  await tick();
  context.openPick('button', 'sorting', 0);
  const early = enter();
  assert.equal(context.steer(early), true, 'Enter is kept from sending the message');
  assert.equal(early.prevented, true);
  context.choose(0);
  assert.equal(context.state.refs.length, 0);
  clock.fire();
  asks[1].resolve([{ id: 'sorting' }]);
  await tick();
  context.steer(enter());
  assert.deepEqual(Array.from(context.state.refs, (r) => r.id), ['sorting']);
});

test('leaving before the search debounce ends does not reopen search', () => {
  const clock = timers();
  const input = element();
  const box = { hidden: false };
  const shown = [];
  const context = { ...clock, $: (sel) => (sel === '#search' ? box : input), state: { view: 'search' }, enc: encodeURIComponent, history: { replaceState() {}, pushState() {} }, showSearch: async (q) => { shown.push(q); }, fail() {} };
  vm.createContext(context);
  vm.runInContext(slice(read('app/sheets.js'), 'function closeSearch(', '\nfunction discardRecordingAsk('), context);
  input.listeners.input({ target: { value: 'heaps' } });
  context.closeSearch();
  clock.fire();
  assert.deepEqual(shown, []);
  input.listeners.input({ target: { value: 'sorting' } });
  clock.fire();
  assert.deepEqual(shown, ['sorting']);
});

test('the newest transcript search wins whichever answer lands first', async () => {
  const clock = timers();
  const query = element();
  const found = { innerHTML: '' };
  const asks = {};
  const context = {
    ...clock, seq: 1, box: {}, $: (sel) => (sel === '#source-query' ? query : found), filter() {}, sourceMatches: (page) => page.matches.join(),
    fetchSources: (note, q) => { asks[q] = later(); return asks[q].promise; },
  };
  vm.createContext(context);
  const sources = read('app/sources.js');
  vm.runInContext(`let sourcePage = { note: 'n', page: { head: { id: 'r' }, at: null }, matches: [] };
    ${sources.split('\n').filter((line) => /^let source(?!Page)/.test(line)).join('\n')}
    ${slice(sources, '  const find = () => {', '  box.onclick =')}`, context);
  const type = (q) => { query.value = q; query.listeners.input(); clock.fire(); };
  type('old');
  type('new');
  asks.old.resolve({ matches: ['old'] });
  await tick();
  asks.new.resolve({ matches: ['new'] });
  await tick();
  assert.equal(found.innerHTML, 'new');
  type('older');
  type('newer');
  asks.newer.resolve({ matches: ['newer'] });
  await tick();
  asks.older.resolve({ matches: ['older'] });
  await tick();
  assert.equal(found.innerHTML, 'newer');
});
