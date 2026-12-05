const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { paneHelpers } = require('./page-source');
const core = fs.readFileSync(path.resolve(__dirname, '../src/web/app/core.js'), 'utf8');
const sheets = fs.readFileSync(path.resolve(__dirname, '../src/web/app/sheets.js'), 'utf8');
const beside = fs.readFileSync(path.resolve(__dirname, '../src/web/app/beside.js'), 'utf8');
const paneGone = beside.slice(beside.indexOf('function paneGone('), beside.indexOf('function paneClose('));

test('note deletion preserves failures and never redirects another open note', async () => {
  for (const mode of ['success', 'error', 'navigate']) {
    let destroyed = 0, went = 0, failed = 0;
    const session = { note: { id: 'note' }, doc: { destroy() { destroyed++; } } };
    const context = { state: { session, main: session }, app: {}, marginPage: null, closeSheet() {}, enc: encodeURIComponent, loadSideFolders() {}, toast() {}, restore() {}, fail: () => failed++, go: () => went++ };
    context.api = async () => {
      if (mode === 'error') throw Error('offline');
      if (mode === 'navigate') context.state.main = context.state.session = { note: { id: 'other' } };
    };
    vm.createContext(context);
    vm.runInContext(paneHelpers(), context);
    vm.runInContext(sheets.slice(sheets.indexOf('let trashing = null;'), sheets.indexOf('async function restore(')) + paneGone, context);
    await context.trashNote({ id: 'note' }).catch(context.fail);
    assert.equal(went, mode === 'success' ? 1 : 0);
    assert.equal(destroyed, mode === 'success' ? 1 : 0);
    assert.equal(failed, mode === 'error' ? 1 : 0);
    if (mode === 'error') assert.equal(context.state.session, session);
    if (mode === 'navigate') assert.equal(context.state.session.note.id, 'other');
  }
});

function twoPanes(extra = {}) {
  const log = { went: [], closed: 0, destroyed: 0, ready: [] };
  const main = { note: { id: 'main', directory: 'Other' }, doc: { destroy() { log.destroyed++; } } };
  const side = { el: {}, s: { note: { id: 'side', directory: 'Course/Week' }, doc: {} }, margin: {} };
  const context = { state: { view: 'note', dir: 'Other', session: side.s, main }, app: {}, marginPage: null, seq: 1, enc: encodeURIComponent, noteHash: (id) => `#/n/${id}`, loadSideFolders() {}, toast() {}, restore() {}, refocusExplorer() {}, sideFocus() {}, undoTrashMove() {}, folderLabel: (dir) => dir, parentOf: (dir) => dir.split('/').slice(0, -1).join('/'), side: { target: null, root: '' }, api: async () => ({}), ready: async (s) => { log.ready.push(s.note.id); }, go: (hash) => log.went.push(hash), besideClose: () => { log.closed++; side.s = null; }, fail: (e) => { throw e; }, ...extra };
  vm.createContext(context);
  vm.runInContext(paneHelpers(), context);
  vm.runInContext('panes', context).push(side);
  context.besidePane = side;
  vm.runInContext(sheets.slice(sheets.indexOf('async function trashFolder('), sheets.indexOf('async function saveFolder(')) + sheets.slice(sheets.indexOf('let trashing = null;'), sheets.indexOf('async function restore(')) + paneGone, context);
  return { context, log, main, side };
}

test('trashing the second pane note closes only that pane, without a flush or a page change', async () => {
  const { context, log, main } = twoPanes();
  await context.trashNote({ id: 'side' });
  assert.equal(log.closed, 1);
  assert.deepEqual(log.went, []);
  assert.equal(log.destroyed, 0);
  assert.equal(context.state.main, main);
});

test('trashing the first pane note while split brings the second note into the first pane', async () => {
  const { context, log } = twoPanes();
  await context.trashNote({ id: 'main' });
  assert.equal(log.closed, 0);
  assert.equal(log.destroyed, 1);
  assert.deepEqual(log.went, ['#/n/side']);
});

test('trashing a folder closes the pane whose note is inside it, judged by that note and not the first pane', async () => {
  const { context, log, main } = twoPanes();
  await context.trashFolder('Course');
  assert.deepEqual(log.ready, ['side']);
  assert.equal(log.closed, 1);
  assert.deepEqual(log.went, []);
  assert.equal(context.state.main, main);
  const both = twoPanes();
  both.context.state.dir = 'Course';
  await both.context.trashFolder('Course');
  assert.deepEqual(both.log.ready, ['main', 'side']);
  assert.equal(both.log.closed, 1);
  assert.deepEqual(both.log.went, ['#/']);
});

const motionSource = fs.readFileSync(path.resolve(__dirname, '../src/web/app/motion.js'), 'utf8');
function motion(extra = {}) {
  const context = { overlapOut() {}, unfold() {}, fold() {}, slideHeight() {}, cascade() {}, pulse() {}, rubber() {}, iconSwap() {}, stillMotion: () => false, EASE_OUT: 'ease-out', EASE_MOVE: 'ease-in-out', EASE_EXIT: 'ease-in', MOTION_MS: 180, OPEN_MS: 200, DRAWER_MS: 240, EXIT_SHARE: .8, document: { addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], documentElement: { classList: { add() {}, remove() {} } } }, window: { scrollTo() {} }, innerHeight: 800, innerWidth: 1200, performance: { now: () => 0 }, Date, ...extra };
  vm.createContext(context);
  vm.runInContext(`${motionSource}\nglobalThis.api = { leoMotion: window.leoMotion, flipOffset, flipMoves, flipSkip, flipList, transitionSkip, swap, settleNow, settleLater, settleOffset, pillGlide, drawn, handoff, liftedRect, lift, FLIP_TRAVEL, FLIP_ROWS, SETTLE_MS };`, context);
  return context.api;
}

test('list moves are capped at 40 px, skipped when nothing moved and never invented for new rows', () => {
  const m = motion();
  assert.deepEqual({ ...m.flipOffset({ left: 0, top: 300 }, { left: 0, top: 100 }) }, { dx: 0, dy: 40 });
  assert.deepEqual({ ...m.flipOffset({ left: 0, top: 100 }, { left: 90, top: 130 }) }, { dx: -40, dy: -30 });
  assert.equal(m.flipOffset({ left: 5, top: 5 }, { left: 5.4, top: 5.4 }), null);
  const before = new Map([['a', { left: 0, top: 0 }], ['b', { left: 0, top: 50 }]]);
  const after = new Map([['a', { left: 0, top: 0 }], ['b', { left: 0, top: 20 }], ['new', { left: 0, top: 90 }]]);
  assert.deepEqual([...m.flipMoves(before, after).map((x) => x.key)], ['b']);
});

test('list moves skip reduced motion, unchanged lists, single rows and big lists', () => {
  const m = motion();
  assert.equal(m.flipSkip({ reduced: false, count: 10 }), false);
  assert.equal(m.flipSkip({ reduced: true, count: 10 }), true);
  assert.equal(m.flipSkip({ reduced: false, count: 10, changed: false }), true);
  assert.equal(m.flipSkip({ reduced: false, count: 1 }), true);
  assert.equal(m.flipSkip({ reduced: false, count: m.FLIP_ROWS }), false);
  assert.equal(m.flipSkip({ reduced: false, count: m.FLIP_ROWS + 1 }), true);
});

test('a big or still list changes at once and reads no layout', () => {
  for (const [count, reduced] of [[201, false], [10, true]]) {
    let reads = 0, changes = 0;
    const els = Array.from({ length: count }, (_, i) => ({ dataset: { id: String(i) }, getBoundingClientRect: () => { reads++; return { left: 0, top: i }; }, animate() { throw Error('no motion'); } }));
    const m = motion({ stillMotion: () => reduced });
    assert.equal(m.flipList({ querySelectorAll: () => els }, '.x', (el) => el.dataset.id, () => ++changes), 1);
    assert.equal(reads, 0);
  }
});

test('a moved row animates from where it was, and a stable one does not', () => {
  const tops = new Map([['a', 0], ['b', 40]]);
  const played = [];
  const els = ['a', 'b'].map((id) => ({ dataset: { id }, getBoundingClientRect: () => ({ left: 0, top: tops.get(id) }), animate: (frames, options) => played.push({ id, frames, options }) }));
  const m = motion();
  m.flipList({ querySelectorAll: () => els }, '.x', (el) => el.dataset.id, () => tops.set('b', 90));
  assert.equal(played.length, 1);
  assert.equal(played[0].id, 'b');
  assert.equal(played[0].frames[0].transform, 'translate(0px, -40px)');
  assert.equal(played[0].options.duration, 150);
});

test('a page change animates only when motion is allowed, no sheet is open and the page differs', () => {
  const m = motion();
  const base = { reduced: false, sheet: false, same: false, first: false };
  assert.equal(m.transitionSkip(base), '');
  assert.equal(m.transitionSkip({ ...base, reduced: true }), 'reduced');
  assert.equal(m.transitionSkip({ ...base, sheet: true }), 'sheet');
  assert.equal(m.transitionSkip({ ...base, same: true }), 'same');
  assert.equal(m.transitionSkip({ ...base, first: true }), 'first');
});

test('a page change never starts a view transition, which would put the root element under every click, and draws at once', () => {
  let started = 0, draws = 0;
  const document = { addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], documentElement: { classList: { add() {}, remove() {} } }, startViewTransition: () => { started++; } };
  const m = motion({ document });
  assert.equal(m.swap('f:a', () => draws++), false);
  assert.equal(draws, 1);
  assert.equal(m.swap('f:b', () => draws++), true);
  assert.equal(draws, 2);
  assert.equal(m.swap('f:b', () => draws++), false);
  assert.equal(started, 0);
});

test('a drop settles the element wherever the redraw puts it, with the time already spent, and stops after 180 ms', () => {
  let now = 1000;
  const played = [];
  const element = (dataset = {}) => ({ dataset, getBoundingClientRect: () => ({ left: 100, top: 100 }), animate: (frames, options) => { const run = { frames, options, currentTime: 0 }; played.push(run); return run; } });
  const m = motion({ performance: { now: () => now } });
  let found = element();
  m.settleLater('kanban-card', 'c1', { left: 120, top: 90 });
  m.settleNow('kanban-card', () => found);
  assert.equal(played.length, 1);
  assert.equal(played[0].frames[0].transform, 'translate(20px, -10px) scale(1.02)');
  now = 1060;
  found = element();
  m.settleNow('kanban-card', () => found);
  assert.equal(played.length, 2);
  assert.equal(played[1].currentTime, 60);
  m.settleNow('kanban-card', () => found);
  assert.equal(played.length, 2);
  m.settleNow('kanban-col', () => found);
  assert.equal(played.length, 2);
  now = 1000 + m.SETTLE_MS;
  found = element();
  m.settleNow('kanban-card', () => found);
  assert.equal(played.length, 2);
});

test('the selection pill does not glide without a previous place, under Reduced Motion or when it did not move', () => {
  const pill = (rect) => ({ getBoundingClientRect: () => rect, animate: () => 'ran' });
  const to = { left: 10, top: 100, width: 200, height: 30 };
  assert.equal(motion().pillGlide(null, pill(to)), null);
  assert.equal(motion({ stillMotion: () => true }).pillGlide({ left: 10, top: 40, width: 200, height: 30 }, pill(to)), null);
  assert.equal(motion().pillGlide({ ...to }, pill(to)), null);
  assert.equal(motion().pillGlide({ left: 10, top: 40, width: 200, height: 30 }, pill(to)), 'ran');
});

test('a settling object takes a slight curve and ends exactly in place', () => {
  const played = [];
  const el = { dataset: {}, getBoundingClientRect: () => ({ left: 100, top: 100 }), animate: (frames) => { played.push(frames); return {}; } };
  const m = motion({ performance: { now: () => 0 } });
  m.settleLater('x', 'a', { left: 200, top: 200 });
  m.settleNow('x', () => el);
  const middle = played[0][Math.floor(played[0].length / 2)].transform.match(/translate\(([-\d.]+)px, ([-\d.]+)px\)/).slice(1).map(Number);
  assert.notEqual(middle[0], middle[1]);
  assert.equal(played[0].at(-1).transform, 'none');
});

test('a tilted card settles back to flat, and only a drop that was tilted rotates', () => {
  const played = [];
  const el = () => ({ dataset: {}, getBoundingClientRect: () => ({ left: 100, top: 100 }), animate: (frames) => { played.push(frames); return {}; } });
  const m = motion({ performance: { now: () => 0 } });
  m.settleLater('kanban-card', 'a', { left: 120, top: 90, tilt: 1.5 });
  m.settleNow('kanban-card', el);
  assert.equal(played[0][0].transform, 'translate(20px, -10px) scale(1.02) rotate(1.5deg)');
  assert.match(played[0].at(-2).transform, /rotate\(0\.\d+deg\)$/);
  assert.equal(played[0].at(-1).transform, 'none');
  m.settleLater('cal', 'b', { left: 120, top: 90, tilt: 0 });
  m.settleNow('cal', el);
  assert.ok(played[1].every((frame) => !frame.transform.includes('rotate')));
});

test('no two parts of the page script declare the same top-level function', () => {
  const parts = [...fs.readFileSync(path.join(__dirname, '../src/routes/assets.rs'), 'utf8').matchAll(/include_str!\("\.\.\/web\/(app\/[^"]+)"\)/g)].map((m) => m[1]);
  assert.ok(parts.length > 10);
  const seen = new Map();
  const repeated = [];
  for (const part of parts) {
    for (const [, name] of fs.readFileSync(path.join(__dirname, '../src/web', part), 'utf8').matchAll(/^(?:async )?function ([\w$]+)/gm)) {
      if (seen.has(name)) repeated.push(`${name}: ${seen.get(name)} and ${part}`);
      seen.set(name, part);
    }
  }
  assert.deepEqual(repeated, []);
});

test('opening a note fades only the note text from .6 over 140 ms, never the title, and not under reduced motion', () => {
  const browse = fs.readFileSync(path.resolve(__dirname, '../src/web/app/browse.js'), 'utf8');
  for (const still of [false, true]) {
    const runs = [];
    const element = { animate: (frames, timing) => { runs.push({ frames, timing }); return {}; } };
    const context = { stillMotion: () => still, EASE_OUT: 'arrive' };
    vm.createContext(context);
    vm.runInContext(`${browse.slice(0, browse.indexOf('\n}\n', browse.indexOf('function arriveOnPage(')) + 3)}; this.arrive = arriveOnPage;`, context);
    context.arrive(element);
    assert.deepEqual(JSON.parse(JSON.stringify(runs)), still ? [] : [{ frames: [{ opacity: .6 }, { opacity: 1 }], timing: { duration: 140, easing: 'arrive' } }]);
  }
  const show = core.slice(core.indexOf('async function showNote('), core.indexOf('function newNote('));
  assert.match(show, /if \(opened\) arriveOnPage\(inPane\('#doc', pane\)\);/);
  assert.doesNotMatch(show, /title\.animate/);
});

test('a loader sketch carries the loop clock, so a skeleton drawn again continues the same phase', () => {
  let now = 1000;
  const context = { performance: { now: () => now }, marginWobble: (x, y, length, down, seed) => `M${x} ${y} h${length} s${seed}` };
  vm.createContext(context);
  vm.runInContext(core.slice(core.indexOf('const SKETCH_LOOP_MS'), core.indexOf('let state = { view: null };')), context);
  const first = context.skeleton(3, 'search');
  assert.equal((first.match(/class="skeleton"/g) || []).length, 3);
  assert.equal((first.match(/<svg /g) || []).length, 9);
  assert.equal((first.match(/style="--sk-at: -1000ms"/g) || []).length, 3);
  assert.match(first, /data-sketch="search"/);
  now += 700;
  assert.match(context.skeleton(2, 'trash'), /--sk-at: -100ms/);
  assert.doesNotMatch(first, /sk-draw/);
});

test('loader sketches redraw on a calm loop, only without reduced motion', () => {
  const css = require('./page-source').pageCss();
  assert.doesNotMatch(css, /shimmer/);
  const base = css.match(/(^|\n)\.skeleton \{[^}]*\}/)[0];
  assert.doesNotMatch(base, /animation/);
  assert.match(css, /@media \(prefers-reduced-motion: no-preference\) \{ \.skeleton > svg \{ animation: sk-draw 1600ms var\(--ease-pencil\) var\(--sk-at, 0ms\) infinite both; \}/);
  assert.match(css, /@keyframes sk-draw \{ from \{ clip-path: inset\(0 100% 0 0\); \} 25% \{ clip-path: inset\(-2px\); \} \}/);
  assert.equal(css.match(/\.skeleton[^{]*\{[^}]*infinite/g).length, 1);
});

test('a lifted ghost is measured from its own size and carries its tilt to the settle', () => {
  const m = motion({ getComputedStyle: () => ({ getPropertyValue: () => '1.5deg' }) });
  const ghost = { getBoundingClientRect: () => ({ left: 98, top: 47, width: 104, height: 56 }), offsetWidth: 100, offsetHeight: 50 };
  assert.deepEqual({ ...m.liftedRect(ghost) }, { left: 100, top: 50, tilt: 1.5 });
  const flat = motion({ getComputedStyle: () => ({ getPropertyValue: () => '' }) });
  assert.equal(flat.liftedRect(ghost).tilt, 0);
  assert.equal(flat.liftedRect(null), null);
});

test('a toast lets a long unbroken title wrap so Undo stays in view', () => {
  const css = require('./page-source').pageCss();
  assert.match(css, /:is\(\.toast, \.toast-gone\) > span \{ min-width: 0; overflow-wrap: anywhere; \}/);
});

test('a lift starts flat and arrives at the lifted look', () => {
  const runs = [];
  const m = motion();
  m.lift({ animate: (frames, timing) => { runs.push({ frames, timing }); return {}; } });
  assert.deepEqual(JSON.parse(JSON.stringify(runs[0].frames)), [{ offset: 0, scale: '1', boxShadow: 'none', '--tilt': '0deg' }]);
});

test('the thinking box opens with the height reveal and the shared switch is not redrawn', () => {
  const m = motion();
  assert.equal(typeof m.leoMotion.slide, 'function');
  const chat = fs.readFileSync(path.resolve(__dirname, '../src/web/chat.js'), 'utf8');
  const toggle = chat.slice(chat.indexOf("} else if (what === 'quiz-think') {"), chat.indexOf("} else if (what === 'quiz-hint') {"));
  assert.match(chat, /class="switch" role="switch" data-chat="quiz-think"/);
  assert.match(chat, /if \(el\.dataset\.chat !== 'quiz-think' && el\.dataset\.chat !== 'access-web'\) e\.preventDefault\(\);/);
  assert.match(toggle, /insertAdjacentHTML/);
  assert.match(toggle, /root\.leoMotion\?\.slide/);
  assert.doesNotMatch(toggle, /thinkingOpen\.(add|delete)\(q\);\s*draw\(/);
});
