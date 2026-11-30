// Boards (routes/boards.rs): Jira-style task boards. Cards have no dates, so they are
// kept apart from calendar tasks. A board has columns (To do, In progress, Done…) that
// people rename, add, delete and drag into order; cards are dragged between columns,
// and onto another board's tab to move them there.
const KANBAN_KEY = 'leo-board';
const BOARD_KINDS = ['add_card', 'update_card', 'move_card', 'delete_card', 'restore_card', 'add_board', 'change_board', 'delete_board', 'restore_board', 'undelete_board', 'undo_board_change'];
const KANBAN_MOST_COLUMNS = 12;
const KANBAN_HOLD_MS = 300;
const KANBAN_EDGE = 56;
const KANBAN_OTHERS = '.kanban-card:not(.kanban-placeholder)';
const KANBAN_SAVE_MS = 600;
const KANBAN_RETRY_MS = 3000;
const KANBAN_PRIORITIES = [['', 'None'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High']];
const KANBAN_ICON = {
  pencil: svg('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>'),
  priority: svg('<path d="M4 18.5L7 5.5"/><path d="M10.5 18.5l3-13"/><path d="M17 18.5l3-13"/>'),
};
const KANBAN_TONES = [
  [/\b(done|complete|completed|finished|shipped|closed)\b/i, 'done'],
  [/\b(in progress|doing|working|review|reviewing|testing|started)\b/i, 'doing'],
  [/\b(blocked|stuck|waiting|on hold)\b/i, 'blocked'],
  [/\b(to do|todo|tasks?|backlog|ideas?|next|planned|new)\b/i, 'todo'],
];
const KANBAN_NEAR = ['todo hue0', 'done hue1', 'blocked hue2', 'hue1 hue3'];
const kanban = { boards: [], board: null, cards: [], loaded: false, drag: null, suppressClick: false, redrawing: false, panel: null, drawnHtml: null, filter: { words: '', priority: '', column: '' } };

const kanbanClash = (a, b) => a === b || KANBAN_NEAR.includes(`${a} ${b}`) || KANBAN_NEAR.includes(`${b} ${a}`);

// A column's colour follows what its name means, so To do, In progress and Done read at a
// glance; any other column, or one that would look like its neighbour, takes a hue by its
// place on the board, so sections can always be told apart.
function kanbanTone(column) {
  const columns = kanban.board.columns;
  const meant = (c) => c && KANBAN_TONES.find(([test]) => test.test(c.name))?.[1];
  let tone = '';
  for (const [at, c] of columns.entries()) {
    const left = tone;
    const right = meant(columns[at + 1]);
    const named = meant(c);
    tone = named && !kanbanClash(named, left) ? named : [0, 1, 2, 3].map((i) => `hue${(at + i) % 4}`).find((hue) => !kanbanClash(hue, left) && !kanbanClash(hue, right));
    if (c.id === column.id) break;
  }
  return tone;
}

function kanbanRemembered() {
  try { return localStorage.getItem(KANBAN_KEY) || ''; } catch (e) { return ''; }
}

function kanbanRemember(id) {
  try { localStorage.setItem(KANBAN_KEY, id); } catch (e) {}
}

async function showBoards(arg) {
  const mine = ++seq;
  state = { view: 'boards', dir: '' };
  chrome();
  document.title = 'Boards · leo';
  swap('boards', () => { if (!kanban.loaded || !app.querySelector('.kanban-page')) app.innerHTML = `<div class="kanban-page">${skeleton(3, 'board')}</div>`; });
  drawTasksWindow();
  const { boards } = await api('/api/boards');
  if (mine !== seq) return;
  kanban.boards = boards || [];
  kanban.loaded = true;
  if (!kanban.boards.length) {
    kanban.board = null;
    kanban.cards = [];
    drawKanban();
    return;
  }
  const wanted = arg || kanbanRemembered();
  const id = kanban.boards.some((b) => b.id === wanted) ? wanted : kanban.boards[0].id;
  if (arg && arg !== id) history.replaceState(history.state, '', `#/boards/${enc(id)}`);
  const data = await api(`/api/boards/${enc(id)}`);
  if (mine !== seq) return;
  kanbanRemember(id);
  document.title = `${data.board.name} · leo`;
  const opening = kanban.board?.id !== id || !app.querySelector('.kanban-cols');
  if (opening) overlapOut(app.querySelector('.kanban-cols'));
  kanban.board = data.board;
  kanban.cards = data.cards || [];
  if (opening) kanban.filter = kanbanFilterOf(kanbanViews().current(), data.board.columns);
  drawKanban();
  if (opening) {
    cascade(app.querySelector('.kanban-cols'), 'settling');
    cascade(app.querySelector('.kanban-tabs'), 'tab-wipe');
    for (const list of app.querySelectorAll('.kanban-cards')) cascade(list);
  }
}

let kanbanWrites = 0;

function kanbanWrite(path, options) {
  kanbanWrites++;
  return api(path, options);
}

// Fetch the open board again after a change, so ranks renumbered by leo are known here.
// A write that starts while it is in flight makes the answer old, so it is dropped.
async function kanbanRefresh() {
  const board = kanban.board;
  if (!board || state.view !== 'boards') return;
  const mine = seq;
  const writes = kanbanWrites;
  const data = await api(`/api/boards/${enc(board.id)}`);
  if (mine !== seq || kanban.board?.id !== board.id || kanban.drag || kanbanWrites !== writes) return;
  kanban.board = data.board;
  kanban.cards = data.cards || [];
  if (app.querySelector('.kanban-board') && kanban.drawnHtml !== null && kanbanBoardHtml() === kanban.drawnHtml) return;
  drawKanban();
}

const KANBAN_FILTER_PRIORITIES = [['', 'Any priority'], ['high', 'High priority'], ['medium', 'Medium priority'], ['low', 'Low priority'], ['none', 'No priority']];
const kanbanViews = () => viewsStore(kanban.board.id);

function kanbanFilterOf(view, columns) {
  const priority = String(view?.priority ?? '');
  const column = String(view?.column ?? '');
  return { words: String(view?.words ?? ''), priority: KANBAN_FILTER_PRIORITIES.some(([id]) => id === priority) ? priority : '', column: columns.some((c) => c.id === column) ? column : '' };
}

function kanbanMatches(card, filter, columns) {
  const words = filter.words.trim().toLowerCase();
  if (words && ![card.title, card.subheading, card.description].some((text) => String(text || '').toLowerCase().includes(words))) return false;
  if (filter.priority && (card.priority || 'none') !== filter.priority) return false;
  return !filter.column || !columns.some((c) => c.id === filter.column) || card.column === filter.column;
}

const kanbanCardsIn = (column) => kanban.cards.filter((c) => c.column === column && kanbanMatches(c, kanban.filter, kanban.board.columns));
const kanbanCard = (id) => kanban.cards.find((c) => c.id === id);
const kanbanColumn = (id) => kanban.board?.columns.find((c) => c.id === id);

// A sheet holds the card it opened; the board may have been fetched again since.
function kanbanUpdate(card, saved) {
  Object.assign(card, saved);
  const live = kanbanCard(card.id);
  if (live && live !== card) Object.assign(live, saved);
  kanbanRedrawCard(card);
}

function kanbanPriority(priority) {
  if (!priority) return '';
  const label = KANBAN_PRIORITIES.find(([id]) => id === priority)?.[1] || priority;
  const strokes = { low: 1, medium: 2, high: 3 }[priority] || 0;
  const width = 6 + strokes * 4;
  return `<span class="kanban-priority ${esc(priority)}" title="${esc(label)} priority"><svg width="${width}" height="14" viewBox="0 0 ${width} 14" aria-hidden="true">${KANBAN_STROKES.slice(0, strokes).join('')}</svg><span class="kanban-priority-word">${esc(label)} priority</span></span>`;
}

function kanbanCardHtml(card) {
  const preview = card.description ? `<div class="kanban-has-text">${esc(card.description.slice(0, 240))}</div>` : '';
  const open = kanban.panel?.id === card.id;
  return `<article class="kanban-card${open ? ' open' : ''}" tabindex="0" data-card="${esc(card.id)}" data-action="kanban-open-card" aria-roledescription="card" aria-label="${esc(card.title)}"${open ? ' aria-current="true"' : ''}>${kanbanPriority(card.priority)}<div class="kanban-card-title">${esc(card.title)}</div>${card.subheading ? `<div class="kanban-card-sub">${esc(card.subheading)}</div>` : ''}${preview}</article>`;
}

function kanbanColumnHtml(column) {
  const cards = kanbanCardsIn(column.id);
  return `<section class="kanban-col" data-col="${esc(column.id)}" data-tone="${kanbanTone(column)}" aria-label="${esc(column.name)}">
    <header class="kanban-col-head" title="Drag to move this column">
      <input class="kanban-col-name" data-kanban-name="${esc(column.id)}" value="${esc(column.name)}" size="${column.name.length + 1}" aria-label="Column name" spellcheck="false" autocomplete="off">
      <span class="badge kanban-count" data-count-col="${esc(column.id)}">${cards.length}</span>
      <button class="icon-btn kanban-col-more" data-action="kanban-column-menu" data-col="${esc(column.id)}" aria-haspopup="menu" aria-expanded="false" aria-label="Options for ${esc(column.name)}" title="Column options">${ICON.more}</button>
    </header>
    <div class="kanban-cards" data-col="${esc(column.id)}">${cards.map(kanbanCardHtml).join('')}</div>
    <button class="kanban-add-card" data-action="kanban-add-card" data-col="${esc(column.id)}">${ICON.plus}<span>Add card</span></button>
  </section>`;
}

function kanbanTabsHtml() {
  const here = kanban.board;
  return kanban.boards.map((b) => {
    const on = b.id === here.id;
    if (on) return `<div class="kanban-tab on" data-kanban-drop="${esc(b.id)}" aria-current="page"><input class="kanban-title" data-kanban-name="board" value="${esc(here.name)}" size="${here.name.length + 1}" aria-label="Board name" spellcheck="false" autocomplete="off"></div>`;
    return `<a class="kanban-tab" href="#/boards/${enc(b.id)}" data-kanban-drop="${esc(b.id)}"><span class="kanban-tab-name">${esc(b.name)}</span></a>`;
  }).join('');
}

function kanbanHeadHtml() {
  return `<header class="kanban-head">
    <nav class="kanban-tabs" aria-label="Boards">${kanbanTabsHtml()}</nav>
    <label class="select-control kanban-more" hidden><select id="kanban-switch" aria-label="More boards"></select>${ICON.chevron}</label>
    <button class="icon-btn kanban-tab-new" data-action="kanban-new-board" aria-label="New board" title="New board">${ICON.plus}</button>
    ${kanban.board.columns.length < KANBAN_MOST_COLUMNS ? `<button class="btn plain sm kanban-add-col" data-action="kanban-add-column" title="Add column">${ICON.plus}<span>Add column</span></button>` : ''}
    <button class="icon-btn" data-action="kanban-board-menu" aria-haspopup="menu" aria-expanded="false" aria-label="Board options" title="Board options">${ICON.more}</button>
  </header>`;
}

function kanbanFade(el) {
  el.classList.toggle('kanban-fade-left', el.scrollLeft > 1);
  el.classList.toggle('kanban-fade-right', el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
}

function kanbanFit() {
  const row = app.querySelector('.kanban-cols');
  const nav = app.querySelector('.kanban-tabs');
  const more = app.querySelector('.kanban-more');
  const on = nav?.querySelector('.on');
  if (!row || !more || !on) return;
  const tabs = [...nav.children];
  for (const tab of tabs) tab.classList.remove('kanban-over');
  more.hidden = false;
  nav.scrollLeft = 0;
  more.hidden = nav.scrollWidth <= nav.clientWidth + more.offsetWidth + 6;
  if (!more.hidden) {
    let room = nav.clientWidth - on.offsetWidth;
    const over = tabs.filter((tab) => {
      if (tab === on) return false;
      room -= tab.offsetWidth + 4;
      return room < 0;
    });
    for (const tab of over) tab.classList.add('kanban-over');
    const select = more.querySelector('select');
    select.innerHTML = `<option value="" selected disabled hidden>${over.length} more</option>${over.map((tab) => {
      const id = tab.dataset.kanbanDrop;
      return `<option value="${esc(id)}">${esc(kanban.boards.find((b) => b.id === id).name)}</option>`;
    }).join('')}`;
    select.value = '';
  }
  kanbanFade(nav);
  kanbanFade(row);
  for (const list of row.querySelectorAll('.kanban-cards')) list.parentElement.classList.toggle('kanban-full', list.scrollHeight > list.clientHeight);
}

const kanbanSized = typeof ResizeObserver === 'function' ? new ResizeObserver(() => kanbanFit()) : null;

document.addEventListener('scroll', (e) => {
  if (e.target.matches?.('.kanban-cols, .kanban-tabs')) kanbanFade(e.target);
}, true);

const kanbanFilterFields = () => [['priority', 'Priority', KANBAN_FILTER_PRIORITIES], ['column', 'Column', [['', 'Any column'], ...kanban.board.columns.map((c) => [c.id, c.name])]]];

function kanbanFilterHtml() {
  return `<div class="kanban-filter" role="group" aria-label="Filter cards">${viewsControls('kanban-filter', kanban.filter, 'cards', kanbanFilterFields())}${viewsChip(kanbanViews().current()?.name || '', 'kanban-views')}</div>`;
}

function kanbanFiltered() {
  kanban.drawnHtml = null;
  for (const el of app.querySelectorAll('[data-kanban-filter]')) el.value = kanban.filter[el.dataset.kanbanFilter];
  for (const list of app.querySelectorAll('.kanban-cards')) list.innerHTML = kanbanCardsIn(list.dataset.col).map(kanbanCardHtml).join('');
  kanbanCounts();
  viewsChipSync(app.querySelector('.kanban-filter .views-chip'), kanbanViews().current()?.name || '');
  kanbanFit();
}

function kanbanFilterSet(el) {
  const field = el.dataset?.kanbanFilter;
  if (!field || state.view !== 'boards' || kanban.filter[field] === el.value) return;
  kanban.filter[field] = el.value;
  kanbanViews().pick('');
  kanbanFiltered();
}

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.isComposing || e.target.dataset?.kanbanFilter !== 'words' || !kanban.board) return;
  viewsUnderstand(e.target, 'cards', kanbanFilterFields(), (filter) => {
    if (!kanban.board) return;
    kanban.filter = filter;
    kanbanViews().pick('');
    kanbanFiltered();
  }, () => `${seq}:${kanban.board?.id}`);
});

function kanbanViewsMenu(owner) {
  if (!kanban.board) return;
  viewsMenu(owner, kanbanViews(), {
    label: 'Views',
    all: 'All cards',
    on: Object.values(kanban.filter).some(Boolean),
    take: () => ({ ...kanban.filter }),
    apply: (view) => { kanban.filter = kanbanFilterOf(view, kanban.board.columns); kanbanFiltered(); },
    done: kanbanFiltered,
  });
}

function kanbanBoardHtml() {
  const board = kanban.board;
  return `<div class="kanban-page">${kanbanHeadHtml()}${kanbanFilterHtml()}<div class="kanban-cols" data-board="${esc(board.id)}">${board.columns.map(kanbanColumnHtml).join('')}</div></div>`;
}

function drawKanban() {
  if (state.view !== 'boards') return;
  const board = kanban.board;
  if (!board) {
    kanbanClosePanel(false);
    kanban.drawnHtml = null;
    app.innerHTML = `<div class="kanban-page kanban-none">${empty(DRAWN.board, 'No boards yet', 'Columns like To do, In progress and Done. Drag a card along as the work moves.')}<button class="btn primary" data-action="kanban-new-board">${ICON.plus}<span>New board</span></button></div>`;
    return;
  }
  const row = app.querySelector('.kanban-cols');
  const scrolled = row?.dataset.board === board.id ? row.scrollLeft : 0;
  const lists = new Map([...app.querySelectorAll('.kanban-cards')].map((list) => [list.dataset.col, list.scrollTop]));
  const active = app.contains(document.activeElement) ? document.activeElement : null;
  const focus = active?.dataset.card ? `[data-card="${CSS.escape(active.dataset.card)}"]` : active?.dataset.kanbanName ? `[data-kanban-name="${CSS.escape(active.dataset.kanbanName)}"]` : active?.dataset.kanbanFilter === 'words' ? '[data-kanban-filter="words"]' : null;
  // A redraw keeps what is being typed: a board or column name, and an open Add card box.
  const typing = active?.dataset.kanbanName || active?.dataset.kanbanFilter === 'words' ? { value: active.value, start: active.selectionStart, end: active.selectionEnd } : null;
  const composers = [...app.querySelectorAll('.kanban-composer')].map((form) => {
    const text = form.querySelector('textarea');
    return { column: form.dataset.composer, text: text.value, start: text.selectionStart, end: text.selectionEnd, focus: text === active, priority: form.querySelector('.segment.on').dataset.priority };
  });
  let host = app.querySelector('.kanban-board');
  if (!host) {
    app.innerHTML = '<div class="kanban-layout"><div class="kanban-board"></div><aside class="kanban-panel" id="kanban-panel" aria-label="Card details" hidden></aside></div>';
    host = app.querySelector('.kanban-board');
    kanbanSized?.disconnect();
    kanbanSized?.observe(host);
    kanban.panel?.end();
    kanban.panel = null;
    document.body.classList.remove('kanban-panel-on');
  }
  kanban.redrawing = true;
  try {
    host.innerHTML = kanban.drawnHtml = kanbanBoardHtml();
  } finally {
    kanban.redrawing = false;
  }
  kanbanRebind();
  const next = app.querySelector('.kanban-cols');
  if (next) next.scrollLeft = scrolled;
  for (const list of app.querySelectorAll('.kanban-cards')) list.scrollTop = lists.get(list.dataset.col) || 0;
  if (kanban.panel && !kanbanCard(kanban.panel.id)) kanbanClosePanel(false);
  else if (kanban.panel) kanbanPanelStatus();
  for (const open of composers) {
    if (board.columns.some((c) => c.id === open.column)) kanbanComposer(open.column, open);
  }
  settleNow('kanban-card', (id) => app.querySelector(`.kanban-card[data-card="${CSS.escape(id)}"]`));
  settleNow('kanban-col', (id) => app.querySelector(`.kanban-col[data-col="${CSS.escape(id)}"]`));
  inkSettle(kanbanInked);
  const again = focus && app.querySelector(focus);
  if (again) {
    if (typing) {
      again.value = typing.value;
      if (typing.start !== null) again.setSelectionRange(typing.start, typing.end);
    }
    again.focus({ preventScroll: true });
  }
  kanbanFit();
}

const kanbanInked = (id) => app.querySelectorAll(`.kanban-card[data-card="${CSS.escape(id)}"]`);

function kanbanCounts() {
  for (const el of app.querySelectorAll('[data-count-col]')) el.textContent = String(kanbanCardsIn(el.dataset.countCol).length);
}

function kanbanRedrawCard(card) {
  const el = app.querySelector(`.kanban-card[data-card="${CSS.escape(card.id)}"]`);
  if (!el) return;
  const focused = document.activeElement === el;
  kanban.drawnHtml = null;
  el.outerHTML = kanbanCardHtml(card);
  if (focused) app.querySelector(`.kanban-card[data-card="${CSS.escape(card.id)}"]`)?.focus({ preventScroll: true });
  kanbanRebind();
}

function kanbanRebind() {
  const d = kanban.drag;
  if (!d || d.item.isConnected) return;
  const again = app.querySelector(d.kind === 'card' ? `.kanban-card[data-card="${CSS.escape(d.id)}"]` : `.kanban-col[data-col="${CSS.escape(d.id)}"]`);
  if (!again) return kanbanCancel();
  d.item = again;
  if (d.live && !d.from.parent.isConnected) d.from = { parent: again.parentElement, next: again.nextElementSibling };
  if (d.live) again.classList.add('kanban-placeholder');
}

function kanbanSyncTab() {
  const tab = kanban.boards.find((b) => b.id === kanban.board?.id);
  if (tab) { tab.name = kanban.board.name; tab.columns = kanban.board.columns; tab.cards = kanban.cards.length; }
  const nav = app.querySelector('.kanban-tabs');
  if (nav && !nav.contains(document.activeElement)) {
    kanban.drawnHtml = null;
    nav.innerHTML = kanbanTabsHtml();
    kanbanFit();
  }
}

async function kanbanNewBoard() {
  const box = sheet(`<div class="kanban-start">
    <h3>New board</h3>
    <label class="field">${ICON.board}<input id="kanban-board-name" placeholder="Name, e.g. Coursework" aria-label="Board name" autocomplete="off" aria-describedby="kanban-start-help"></label>
    <div class="kanban-start-preview" aria-label="Starting columns">
      ${[['todo', 'To do'], ['doing', 'In progress'], ['done', 'Done']].map(([tone, name]) => `<div class="kanban-start-column" data-tone="${tone}"><span><i class="kanban-dot"></i>${name}</span><div class="kanban-start-card" aria-hidden="true"><i></i><i></i></div></div>`).join('')}
    </div>
    <p class="kanban-start-help" id="kanban-start-help">Your starting columns. Rename, add or reorder them any time.</p>
    ${sheetButtons(['Create board', 'id="kanban-board-make"'])}
  </div>`);
  const name = $('#kanban-board-name', box);
  const make = $('#kanban-board-make', box);
  let attempt = null;
  const save = async () => {
    if (make.disabled) return;
    make.disabled = true;
    try {
      const wanted = name.value.trim();
      if (!attempt || attempt.name !== wanted) attempt = { name: wanted, request: requestId() };
      const board = await kanbanWrite('/api/boards', { method: 'POST', body: { name: wanted, request: attempt.request } });
      closeSheet();
      kanbanRemember(board.id);
      go(`#/boards/${enc(board.id)}`);
    } catch (e) {
      make.disabled = false;
      if (e instanceof Locked) throw e;
      toast(e.message, { bad: true });
    }
  };
  make.addEventListener('click', () => save().catch(fail));
  name.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); save().catch(fail); }
  });
  name.focus();
}

async function kanbanSaveBoard(change) {
  const board = kanban.board;
  const saved = await kanbanWrite(`/api/boards/${enc(board.id)}`, { method: 'PATCH', body: change });
  if (kanban.board?.id !== saved.id) return saved;
  kanban.board = saved;
  kanbanSyncTab();
  return saved;
}

async function kanbanRename(input) {
  const key = input.dataset.kanbanName;
  const board = kanban.board;
  if (!board) return;
  const text = input.value.replace(/\s+/g, ' ').trim();
  const column = key === 'board' ? null : kanbanColumn(key);
  const was = column ? column.name : board.name;
  if (!text || text === was) { input.value = was; return; }
  try {
    if (column) {
      await kanbanSaveBoard({ columns: board.columns.map((c) => ({ id: c.id, name: c.id === key ? text : c.name })) });
      input.closest('.kanban-col')?.setAttribute('aria-label', text);
      for (const box of app.querySelectorAll('.kanban-col')) box.dataset.tone = kanbanTone(kanbanColumn(box.dataset.col));
      kanbanPanelStatus();
    } else {
      const saved = await kanbanSaveBoard({ name: text });
      document.title = `${saved.name} · leo`;
    }
  } catch (e) {
    input.value = was;
    if (e instanceof Locked) throw e;
    toast(e.message, { bad: true });
  }
}

document.addEventListener('input', (e) => {
  if (e.target.matches?.('.kanban-title, .kanban-col-name')) e.target.size = e.target.value.length + 1;
  kanbanFilterSet(e.target);
});

document.addEventListener('change', (e) => {
  kanbanFilterSet(e.target);
  if (e.target.id === 'kanban-switch' && e.target.value) go(`#/boards/${enc(e.target.value)}`);
  const input = e.target.closest?.('[data-kanban-name]');
  // A redraw removing a field being typed in fires its change first; the typing lives on
  // in the new field, so that change saves nothing.
  if (input && !kanban.redrawing && state.view === 'boards') kanbanRename(input).catch(fail);
});

async function kanbanAddColumn() {
  const board = kanban.board;
  if (!board || board.columns.length >= KANBAN_MOST_COLUMNS) return;
  const before = new Set(board.columns.map((c) => c.id));
  await kanbanSaveBoard({ columns: [...board.columns, { name: 'New column' }] });
  drawKanban();
  const made = kanban.board.columns.find((c) => !before.has(c.id));
  const input = made && app.querySelector(`[data-kanban-name="${CSS.escape(made.id)}"]`);
  if (input) {
    input.closest('.kanban-col').scrollIntoView({ block: 'nearest', inline: 'nearest' });
    input.focus();
    input.select();
  }
}

// True when the columns were saved; a failure is shown and the board redrawn as it was.
async function kanbanSaveColumns(columns, moveTo = null) {
  try {
    await kanbanSaveBoard({ columns: columns.map((c) => ({ id: c.id, name: c.name })), ...(moveTo ? { move_to: moveTo } : {}) });
  } catch (e) {
    if (e instanceof Locked) throw e;
    toast(e.message, { bad: true });
    drawKanban();
    return false;
  }
  await kanbanRefresh();
  return true;
}

function kanbanEditName(selector) {
  const input = app.querySelector(selector);
  input?.focus();
  input?.select();
}

function kanbanColumnMenu(owner) {
  const id = owner.dataset.col;
  const board = kanban.board;
  const column = kanbanColumn(id);
  if (!column) return;
  const at = board.columns.indexOf(column);
  const count = kanban.cards.filter((c) => c.column === id).length;
  const others = board.columns.filter((c) => c.id !== id);
  const shift = (by) => {
    const columns = [...kanban.board.columns];
    const from = columns.findIndex((c) => c.id === id);
    if (!columns[from] || !columns[from + by]) return;
    [columns[from], columns[from + by]] = [columns[from + by], columns[from]];
    return kanbanSaveColumns(columns);
  };
  const remove = async (target = null) => {
    const saved = await kanbanSaveColumns(kanban.board.columns.filter((c) => c.id !== id), target);
    if (saved) toast(count ? `Deleted “${column.name}” and moved its cards to “${kanbanColumn(target)?.name || 'another column'}”` : `Deleted “${column.name}”`);
  };
  popupMenu(owner, {
    label: `Options for ${column.name}`,
    rows: [
      { text: 'Rename', icon: KANBAN_ICON.pencil, run: () => kanbanEditName(`[data-kanban-name="${CSS.escape(id)}"]`) },
      { text: 'Move left', icon: ICON.back, off: at === 0, run: () => shift(-1) },
      { text: 'Move right', icon: ICON.chevron, off: at === board.columns.length - 1, run: () => shift(1) },
      { line: true },
      {
        text: 'Delete column',
        icon: ICON.trash,
        danger: true,
        off: !others.length,
        run: remove,
        next: count ? [{ note: `Move ${count === 1 ? 'its card' : `its ${count} cards`} to` }, ...others.map((c) => ({ text: c.name, run: () => remove(c.id) }))] : null,
      },
    ],
  });
}

function kanbanBoardMenu(owner) {
  const board = kanban.board;
  if (!board) return;
  const count = kanban.cards.length;
  popupMenu(owner, {
    label: 'Board options',
    rows: [
      { text: 'Rename board', icon: KANBAN_ICON.pencil, run: () => kanbanEditName('[data-kanban-name="board"]') },
      { text: 'Add column', icon: ICON.plus, off: board.columns.length >= KANBAN_MOST_COLUMNS, run: kanbanAddColumn },
      { line: true },
      {
        text: 'Delete board',
        icon: ICON.trash,
        danger: true,
        next: [{ text: count ? `Delete the board and its ${count === 1 ? 'card' : `${count} cards`}` : 'Delete the board', icon: ICON.trash, danger: true, run: () => kanbanDeleteBoard(board) }],
      },
    ],
  });
}

async function kanbanDeleteBoard(board) {
  await kanbanWrite(`/api/boards/${enc(board.id)}`, { method: 'DELETE' });
  toast(`Deleted “${board.name}”`, {
    action: 'Undo',
    run: () => kanbanWrite(`/api/boards/${enc(board.id)}/undelete`, { method: 'POST' }).then((back) => go(`#/boards/${enc(back.board.id)}`)).catch(fail),
  });
  const left = kanban.boards.filter((b) => b.id !== board.id);
  go(left.length ? `#/boards/${enc(left[0].id)}` : '#/boards', { replace: true });
}

function kanbanPriorityPick(chip) {
  const box = chip.closest('.segmented');
  for (const c of box.querySelectorAll('[data-priority]')) {
    c.classList.toggle('on', c === chip);
    c.setAttribute('aria-pressed', String(c === chip));
  }
  syncSegmented(box);
}

function kanbanComposer(columnId, { text: typed = '', start = null, end = null, focus = true, priority: chosen = '' } = {}) {
  const column = app.querySelector(`.kanban-col[data-col="${CSS.escape(columnId)}"]`);
  const button = column?.querySelector('.kanban-add-card');
  if (!button || !kanban.board) return;
  // Queued cards go to the board they were typed on, even if another is open by then.
  const boardId = kanban.board.id;
  const form = document.createElement('div');
  form.className = 'kanban-composer';
  form.dataset.composer = columnId;
  form.innerHTML = `<div class="kanban-composer-box"><textarea class="set-input" rows="2" placeholder="What needs doing?" aria-label="New card title"></textarea>${segmented({ label: 'Priority', action: 'kanban-priority', key: 'priority', current: chosen, choices: KANBAN_PRIORITIES })}</div><div class="kanban-composer-row"><button type="button" class="btn sm primary" data-kanban="add">Add card</button><button type="button" class="btn sm plain" data-kanban="cancel">Cancel</button></div>`;
  button.replaceWith(form);
  const text = form.querySelector('textarea');
  // Cards save one after another, so typing the next one while the last saves loses nothing.
  let queue = Promise.resolve();
  let waiting = 0;
  const close = () => {
    if (!form.isConnected) return;
    form.replaceWith(button);
    button.focus({ preventScroll: true });
  };
  let attempt = null;
  const post = async (title, priority) => {
    if (!attempt || attempt.title !== title || attempt.priority !== priority) attempt = { title, priority, request: requestId() };
    try {
      const card = await kanbanWrite(`/api/boards/${enc(boardId)}/cards`, { method: 'POST', body: { title, column: columnId, priority, request: attempt.request } });
      attempt = null;
      const tab = kanban.boards.find((b) => b.id === boardId);
      if (kanban.board?.id !== boardId) { if (tab) tab.cards = (tab.cards || 0) + 1; return; }
      if (kanbanCard(card.id)) return;
      kanban.cards.push(card);
      // Look the list up now: a redraw since the card was typed replaces it.
      const list = app.querySelector(`.kanban-cards[data-col="${CSS.escape(columnId)}"]`);
      if (kanbanMatches(card, kanban.filter, kanban.board.columns)) list?.insertAdjacentHTML('beforeend', kanbanCardHtml(card));
      if (list) list.scrollTop = list.scrollHeight;
      inkLand(card.id);
      inkSettle(kanbanInked);
      kanbanCounts();
      kanbanFit();
    } catch (e) {
      if (e instanceof Locked) throw e;
      const open = app.querySelector(`.kanban-composer[data-composer="${CSS.escape(columnId)}"] textarea`);
      if (kanban.board?.id === boardId && open && !open.value.trim()) {
        open.value = title;
        kanbanPriorityPick(open.parentElement.querySelector(`[data-priority="${priority}"]`));
      }
      toast(e.message, { bad: true });
    }
  };
  const add = () => {
    const title = text.value.replace(/\s+/g, ' ').trim();
    if (!title) { text.focus(); return Promise.resolve(); }
    const priority = form.querySelector('.segment.on').dataset.priority;
    text.value = '';
    kanbanPriorityPick(form.querySelector('[data-priority=""]'));
    text.focus();
    waiting++;
    queue = queue.then(() => post(title, priority)).finally(() => { waiting--; });
    return queue;
  };
  form.addEventListener('mousedown', (e) => {
    if (e.target !== text) e.preventDefault();
  });
  form.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-priority]');
    if (chip) kanbanPriorityPick(chip);
    const what = e.target.closest('[data-kanban]')?.dataset.kanban;
    if (what === 'add') add().catch(fail);
    else if (what === 'cancel') close();
  });
  form.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
  });
  text.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); add().catch(fail); }
  });
  form.addEventListener('focusout', (e) => {
    if (!form.contains(e.relatedTarget) && !text.value.trim() && !waiting) setTimeout(() => { if (form.isConnected && !form.contains(document.activeElement)) close(); }, 0);
  });
  text.value = typed;
  if (focus) {
    text.focus();
    if (start !== null) text.setSelectionRange(start, end);
  }
}

function kanbanStatusOptions(card) {
  return kanban.board.columns.map((c) => `<option value="${esc(c.id)}"${c.id === card.column ? ' selected' : ''}>${esc(c.name)}</option>`).join('');
}

// Keep the open card's Status in step with moves made on the board itself.
function kanbanPanelStatus() {
  const open = kanban.panel;
  const card = open && kanbanCard(open.id);
  const box = $('#kanban-panel');
  const status = box && $('#kanban-card-column', box);
  if (!card || !status) return;
  if (document.activeElement !== status) {
    status.innerHTML = kanbanStatusOptions(card);
    status.value = card.column;
  }
  const column = kanbanColumn(card.column);
  box.dataset.tone = column ? kanbanTone(column) : '';
}

async function kanbanSettlePanel() {
  try {
    return !kanban.panel || await kanban.panel.settle();
  } catch (e) {
    fail(e);
    return false;
  }
}

async function kanbanLeavePanel(refocus = true) {
  const open = kanban.panel;
  if (!await kanbanSettlePanel()) return false;
  if (kanban.panel === open) kanbanClosePanel(refocus);
  return true;
}

function kanbanClosePanel(refocus = true) {
  const open = kanban.panel;
  if (!open) return;
  open.end();
  kanban.panel = null;
  const box = $('#kanban-panel');
  panelLeave(box, () => {
    if (kanban.panel) return;
    if (box) { box.hidden = true; box.innerHTML = ''; }
    document.body.classList.remove('kanban-panel-on');
  });
  const el = app.querySelector(`.kanban-card[data-card="${CSS.escape(open.id)}"]`);
  if (el) {
    el.classList.remove('open');
    el.removeAttribute('aria-current');
    if (refocus) el.focus({ preventScroll: true });
  }
}

const kanbanFaceIsWhole = (card) => !card.description_more;

async function kanbanLoadWhole(card, alive) {
  const whole = await api(`/api/cards/${enc(card.id)}`);
  if (!alive()) return false;
  card.description = whole.description || '';
  card.description_more = false;
  return true;
}

function mentionEvent(e) {
  const day = e.all_day ? e.date : S.dayKey(new Date(e.start));
  const when = `${S.fromKey(day).toLocaleDateString(calLocale(), { weekday: 'short', month: 'short', day: 'numeric' })}${e.all_day ? '' : `, ${new Date(e.start).toLocaleTimeString(calLocale(), { hour: 'numeric', minute: '2-digit' })}`}`;
  const label = `${e.title.replace(/\s+/g, ' ').trim()} · ${when}`.replace(/[\]\\]/g, '\\$&');
  const id = enc(e.id).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return { event: true, title: e.title, when, text: `[${label}](#/calendar?day=${day}&event=${id})` };
}

function kanbanMention(host, events = false) {
  let area = null, rows = [], at = 0, from = 0, ask = 0, timer = 0, near = null;
  const menu = leoDoc.caretMenu({ id: 'kanban-mention', label: events ? 'Link an event or note' : 'Link a note', pick: (i) => pick(i) });
  const current = () => area?.isConnected ? window.leoChat.mentionAt(area.value, area.selectionStart) : null;
  const close = () => {
    clearTimeout(timer);
    ask++;
    near = null;
    menu.close();
  };
  const row = (n, i) => `<button type="button" tabindex="-1" role="option" id="kanban-mention-${i}" data-row="${i}">${n.event ? ICON.calendar : ICON.note}<span class="grow">${esc(n.title)}</span>${n.event ? `<span class="when">${esc(n.when)}</span>` : ''}</button>`;
  const draw = () => menu.show(area, from, rows.length ? rows.map(row).join('') : popupRow({ note: 'Nothing matches' }), at);
  const nearby = () => near ||= (() => {
    const today = S.fromKey(S.dayKey(new Date()));
    return api(`/api/schedule?from=${enc(S.addDays(today, -7).toISOString())}&to=${enc(S.addDays(today, 8).toISOString())}&limit=0`).then((d) => d.events || []).catch(() => []);
  })();
  const eventRows = async (query) => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const now = Date.now();
    return (await nearby()).filter((e) => e.title && words.every((w) => e.title.toLowerCase().includes(w)))
      .sort((a, b) => Math.abs(new Date(a.start) - now) - Math.abs(new Date(b.start) - now)).slice(0, 5).map(mentionEvent);
  };
  const find = (query) => {
    clearTimeout(timer);
    const mine = ++ask;
    timer = setTimeout(async () => {
      let found = [];
      try { found = await api(query ? `/api/search?q=${enc(query)}&brief=true&limit=8` : '/api/notes?limit=8&rows=true'); } catch (e) { found = []; }
      const dated = events ? await eventRows(query) : [];
      if (mine !== ask) return;
      rows = [...dated, ...found.filter((n) => n.title && !/[[\]|#]/.test(n.title))];
      at = 0;
      draw();
    }, 120);
  };
  const pick = (i) => {
    const m = current();
    const note = rows[i];
    close();
    if (!m || !note) return;
    area.setRangeText(note.event ? note.text : `[[${note.title}]]`, m.start, area.selectionStart, 'end');
    area.dispatchEvent(new Event('input', { bubbles: true }));
  };
  host.addEventListener('input', (e) => {
    if (!e.isTrusted || e.isComposing || !e.target.matches('textarea')) return;
    area = e.target;
    const m = current();
    if (m) { from = m.start; find(m.query); } else close();
  });
  host.addEventListener('keydown', (e) => {
    const nav = ['ArrowDown', 'ArrowUp', 'Enter', 'Tab'].includes(e.key);
    if (!menu.area || e.target !== area || e.isComposing || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey || (e.key !== 'Escape' && !nav)) return;
    if (e.key === 'Escape') close();
    else if (!rows.length) return close();
    else if (e.key === 'Enter' || e.key === 'Tab') pick(at);
    else { at = (at + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length; menu.move(at); }
    e.preventDefault();
    e.stopPropagation();
  }, true);
  host.addEventListener('focusout', close);
  return close;
}

// A card opens beside the board, like a note: edits save as you type and the board stays
// in view, so the next card is one click away.
async function kanbanCardPanel(id) {
  while (kanban.panel) {
    if (kanban.panel.id === id) { $('#kanban-card-title')?.focus(); return; }
    if (!await kanbanLeavePanel(false)) return;
  }
  const box = $('#kanban-panel');
  const card = kanbanCard(id);
  const board = kanban.board;
  if (!card || !board || !box?.isConnected) return;
  const others = kanban.boards.filter((b) => b.id !== board.id);
  const column = kanbanColumn(card.column);
  box.dataset.tone = column ? kanbanTone(column) : '';
  box.innerHTML = `<div class="kanban-sheet">
    <div class="kanban-panel-bar"><span class="kanban-panel-where"><span class="kanban-dot" aria-hidden="true"></span><span>${esc(board.name)}</span></span><span class="hint grow" id="kanban-card-saved" role="status"></span><button type="button" class="icon-btn danger" data-kanban="delete" aria-label="Delete card" title="Delete card">${ICON.trash}</button><button type="button" class="icon-btn" data-kanban="close" aria-label="Close" title="Close (Esc)">${ICON.close}</button></div>
    <textarea class="kanban-sheet-title" id="kanban-card-title" rows="1" aria-label="Card title" spellcheck="true">${esc(card.title)}</textarea>
    <input class="kanban-sheet-sub" id="kanban-card-sub" placeholder="Add a subheading" aria-label="Subheading" autocomplete="off" value="${esc(card.subheading || '')}">
    <div class="kanban-props">
      <div class="set-row"><span class="set-label">Status</span><label class="select-control kanban-status"><span class="kanban-dot" aria-hidden="true"></span><select id="kanban-card-column" aria-label="Status">${kanbanStatusOptions(card)}</select>${ICON.chevron}</label></div>
      <div class="set-row kanban-priorities"><span class="set-label">Priority</span>${segmented({ label: 'Priority', action: 'kanban-priority', key: 'priority', current: card.priority || '', choices: KANBAN_PRIORITIES })}</div>
      ${others.length ? `<div class="set-row"><span class="set-label">Board</span><label class="select-control"><select id="kanban-card-board" aria-label="Board"><option value="${esc(board.id)}" selected>${esc(board.name)}</option>${others.map((b) => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('')}</select>${ICON.chevron}</label></div>` : ''}
    </div>
    <div class="prose doc kanban-description" id="kanban-card-description" role="group" aria-label="Description"></div>
    <p class="kanban-limit" id="kanban-card-problem" role="alert" hidden></p><button type="button" class="btn plain sm" id="kanban-card-discard" hidden>Discard these changes</button>
  </div>`;
  panelStay(box);
  const fresh = box.hidden;
  box.hidden = false;
  document.body.classList.add('kanban-panel-on');
  if (fresh) panelArrive(box);
  for (const el of app.querySelectorAll('.kanban-card.open')) { el.classList.remove('open'); el.removeAttribute('aria-current'); }
  const el = app.querySelector(`.kanban-card[data-card="${CSS.escape(id)}"]`);
  if (el) { el.classList.add('open'); el.setAttribute('aria-current', 'true'); }
  const title = $('#kanban-card-title', box);
  const sub = $('#kanban-card-sub', box);
  const description = $('#kanban-card-description', box);
  const closeMention = kanbanMention(description);
  const status = $('#kanban-card-column', box);
  const saved = $('#kanban-card-saved', box);
  const problem = $('#kanban-card-problem', box);
  const tell = (text) => { problem.textContent = text; problem.hidden = !text; };
  const discard = $('#kanban-card-discard', box);
  const fit = (area) => { area.style.height = 'auto'; area.style.height = `${area.scrollHeight}px`; };
  fit(title);
  const fields = { title, subheading: sub };
  const timers = {};
  const queue = (name) => {
    if (saved.isConnected) saved.textContent = '';
    clearTimeout(timers[name]);
    timers[name] = setTimeout(() => save(name).catch(fail), KANBAN_SAVE_MS);
  };
  let doc = null;
  let closed = false;
  const showDescription = () => { doc = leoDoc.mount(description, { source: card.description || '', placeholder: 'Add details, steps or links…', onChange: () => queue('description') }); };
  const valueOf = (name) => name === 'description' ? (doc ? doc.source().trim() : (card.description || '')) : fields[name].value.replace(/\s+/g, ' ').trim();
  const dirty = () => names.some((name) => valueOf(name) !== (card[name] || '') && (name !== 'title' || valueOf(name)));
  const running = {};
  const retrying = {};
  const save = (name) => {
    clearTimeout(timers[name]);
    timers[name] = 0;
    return (running[name] = (running[name] || Promise.resolve()).catch(() => {}).then(() => write(name)));
  };
  const write = async (name) => {
    const value = valueOf(name);
    if (value === (card[name] || '')) { retrying[name] = false; return true; }
    if (name === 'title' && !value) { title.value = card.title; fit(title); return true; }
    try {
      const done = await kanbanWrite(`/api/cards/${enc(card.id)}`, { method: 'PATCH', body: { [name]: value } });
      kanbanUpdate(card, done);
      retrying[name] = false;
      if (saved.isConnected) saved.textContent = 'Saved';
      if (problem.isConnected) {
        tell('');
        discard.hidden = true;
      }
      return true;
    } catch (e) {
      if (e instanceof Locked) throw e;
      if (e instanceof Offline || e.status >= 500) {
        if (saved.isConnected) saved.textContent = 'Not saved, will retry';
        if (!retrying[name]) toast(e.message, { bad: true });
        retrying[name] = true;
        timers[name] = setTimeout(() => save(name).catch(fail), KANBAN_RETRY_MS);
        return false;
      }
      toast(e.message, { bad: true });
      if (problem.isConnected) {
        tell(e.message);
        discard.hidden = false;
      }
      return false;
    }
  };
  const names = [...Object.keys(fields), 'description'];
  const flush = () => Promise.all(names.map(save));
  const settle = async () => {
    doc?.stop();
    const done = await flush();
    return done.every(Boolean) && !names.some((name) => timers[name]);
  };
  const end = () => {
    closed = true;
    closeMention();
    doc?.stop();
    for (const name of names) if (timers[name]) save(name).catch(fail);
    doc?.destroy();
  };
  kanban.panel = { id, end, settle, flush, dirty };
  discard.addEventListener('click', () => {
    doc?.stop();
    clearTimeout(timers.description);
    timers.description = 0;
    kanbanClosePanel();
  });
  for (const [name, field] of Object.entries(fields)) {
    field.addEventListener('input', () => {
      if (field === title) fit(field);
      queue(name);
    });
    field.addEventListener('blur', () => { if (timers[name]) save(name).catch(fail); });
  }
  description.addEventListener('focusout', () => { if (timers.description) save('description').catch(fail); });
  title.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); sub.focus(); }
  });
  sub.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); doc?.editStart(); }
  });
  box.onkeydown = (e) => {
    if (e.key !== 'Escape' || e.isComposing || e.target.closest('.line-edit')) return;
    e.preventDefault();
    e.stopPropagation();
    kanbanLeavePanel();
  };
  status.addEventListener('change', () => {
    const column = kanbanColumn(status.value);
    if (column) box.dataset.tone = kanbanTone(column);
    kanbanMove(card, { column: status.value }).catch(fail);
  });
  let priorityLatest = 0;
  let prioritySaved = card.priority || '';
  $('.kanban-priorities', box).addEventListener('click', async (e) => {
    const chip = e.target.closest('[data-priority]');
    if (!chip || chip.classList.contains('on')) return;
    const mine = ++priorityLatest;
    kanbanPriorityPick(chip);
    try {
      const done = await kanbanWrite(`/api/cards/${enc(card.id)}`, { method: 'PATCH', body: { priority: chip.dataset.priority } });
      prioritySaved = done.priority || '';
      kanbanUpdate(card, done);
    } catch (err) {
      const saved = $(`.kanban-priorities [data-priority="${CSS.escape(prioritySaved)}"]`, box);
      if (mine === priorityLatest && saved) kanbanPriorityPick(saved);
      if (err instanceof Locked) throw err;
      toast(err.message, { bad: true });
    }
  });
  $('#kanban-card-board', box)?.addEventListener('change', async (e) => {
    if (await kanbanLeavePanel(false)) return kanbanMoveToBoard(card, e.target.value).catch(fail);
    e.target.value = board.id;
    syncSelectMenu(e.target);
  });
  box.querySelector('[data-kanban="delete"]').addEventListener('click', () => {
    kanbanClosePanel(false);
    kanbanDeleteCard(card).catch(fail);
  });
  box.querySelector('[data-kanban="close"]').addEventListener('click', () => kanbanLeavePanel());
  title.focus();
  title.setSelectionRange(title.value.length, title.value.length);
  if (kanbanFaceIsWhole(card)) return showDescription();
  description.innerHTML = skeleton(3, 'board');
  try {
    if (await kanbanLoadWhole(card, () => !closed)) showDescription();
  } catch (e) {
    if (closed) return;
    description.innerHTML = '';
    tell('This card’s description could not be loaded, so it is not shown and cannot be changed here. Close the card and open it again.');
    throw e;
  }
}

// The card just before this one in its column, or null at the top.
function kanbanAbove(card) {
  const list = kanban.cards.filter((c) => c.column === card.column);
  const at = list.findIndex((c) => c.id === card.id);
  return at > 0 ? list[at - 1].id : null;
}

function kanbanPlace(card, column, after) {
  const live = kanbanCard(card.id) || card;
  const rest = kanban.cards.filter((c) => c.id !== card.id);
  const inColumn = rest.filter((c) => c.column === column);
  let at = rest.length;
  if (after === null && inColumn.length) at = rest.indexOf(inColumn[0]);
  else if (after) {
    const above = rest.findIndex((c) => c.id === after);
    if (above >= 0) at = above + 1;
  } else if (inColumn.length) at = rest.indexOf(inColumn.at(-1)) + 1;
  card.column = column;
  live.column = column;
  rest.splice(at, 0, live);
  kanban.cards = rest;
}

const kanbanMoves = new Map();
let kanbanSettling = 0;

async function kanbanMove(card, to, back = null) {
  const drawn = Boolean(back);
  const mine = (kanbanMoves.get(card.id) || 0) + 1;
  kanbanMoves.set(card.id, mine);
  kanbanSettling++;
  const latest = () => kanbanMoves.get(card.id) === mine;
  back = back || { column: card.column, after: kanbanAbove(card) };
  if (!drawn) {
    kanbanPlace(card, to.column || card.column, to.after);
    drawKanban();
  }
  try {
    const saved = await kanbanWrite(`/api/cards/${enc(card.id)}/move`, { method: 'POST', body: to });
    if (latest()) Object.assign(card, saved);
  } catch (e) {
    if (latest()) {
      kanbanPlace(card, back.column, back.after);
      drawKanban();
    }
    if (e instanceof Locked) {
      kanbanSettling--;
      throw e;
    }
    toast(e.message, { bad: true });
  }
  if (--kanbanSettling) return;
  kanbanMoves.clear();
  await kanbanRefresh();
}

async function kanbanMoveToBoard(card, boardId) {
  const target = kanban.boards.find((b) => b.id === boardId);
  if (!target || boardId === card.board) return;
  const back = { board: card.board, column: card.column, after: kanbanAbove(card) };
  try {
    const saved = await kanbanWrite(`/api/cards/${enc(card.id)}/move`, { method: 'POST', body: { board: boardId } });
    kanban.cards = kanban.cards.filter((c) => c.id !== card.id);
    target.cards = (target.cards || 0) + 1;
    toast(`Moved “${card.title}” to ${target.name}`, {
      action: 'Undo',
      run: () => kanbanWrite(`/api/cards/${enc(saved.id)}/move`, { method: 'POST', body: back }).then(() => {
        target.cards = Math.max(0, (target.cards || 1) - 1);
        return kanbanRefresh();
      }).catch(fail),
    });
  } catch (e) {
    if (e instanceof Locked) throw e;
    toast(e.message, { bad: true });
  }
  await kanbanRefresh();
  kanbanSyncTab();
}

async function kanbanDeleteCard(card) {
  const back = { column: card.column, after: kanbanAbove(card) };
  kanbanMoves.set(card.id, (kanbanMoves.get(card.id) || 0) + 1);
  kanban.cards = kanban.cards.filter((c) => c.id !== card.id);
  drawKanban();
  try {
    await kanbanWrite(`/api/cards/${enc(card.id)}`, { method: 'DELETE' });
  } catch (e) {
    if (!kanbanCard(card.id)) kanbanPlace(card, back.column, back.after);
    drawKanban();
    await kanbanRefresh().catch(() => {});
    throw e;
  }
  if (kanbanCard(card.id)) {
    kanban.cards = kanban.cards.filter((c) => c.id !== card.id);
    drawKanban();
  }
  toast(`Deleted “${card.title}”`, {
    action: 'Undo',
    run: () => kanbanWrite(`/api/cards/${enc(card.id)}/undelete`, { method: 'POST' }).then(kanbanRefresh).catch(fail),
  });
}

async function kanbanSetPriority(card, priority) {
  const back = card.priority || '';
  if (priority === back) return;
  const chip = kanban.panel?.id === card.id && $(`#kanban-panel [data-priority="${priority}"]`);
  if (chip) return chip.click();
  const newest = () => kanbanCard(card.id)?.priority === priority;
  kanbanUpdate(card, { priority });
  try {
    const saved = await kanbanWrite(`/api/cards/${enc(card.id)}`, { method: 'PATCH', body: { priority } });
    if (newest()) kanbanUpdate(card, saved);
  } catch (e) {
    if (newest()) {
      kanbanUpdate(card, { priority: back });
      await kanbanRefresh().catch(() => {});
    }
    throw e;
  }
}

function kanbanCardMenu(el, point = null) {
  const card = kanbanCard(el.dataset.card);
  if (!card) return;
  const open = () => kanban.panel?.id === card.id;
  const now = (act) => () => {
    const live = kanbanCard(card.id);
    if (live) return act(live);
  };
  const boards = kanban.boards.filter((b) => b.id !== card.board);
  popupMenu(el, {
    label: 'Card options',
    point,
    rows: [
      { text: 'Open', icon: ICON.note, run: () => kanbanCardPanel(card.id) },
      { text: 'Move to…', icon: ICON.move, off: kanban.board.columns.length < 2, next: kanban.board.columns.map((c) => ({ text: c.name, checked: c.id === card.column, run: now((live) => c.id !== live.column && kanbanMove(live, { column: c.id })) })) },
      { text: 'Priority…', icon: KANBAN_ICON.priority, next: KANBAN_PRIORITIES.map(([id, text]) => ({ text, checked: id === (card.priority || ''), run: now((live) => kanbanSetPriority(live, id)) })) },
      ...(boards.length ? [{ text: 'Move to board…', icon: ICON.board, next: boards.map((b) => ({ text: b.name, run: now(async (live) => (!open() || await kanbanLeavePanel(false)) && kanbanMoveToBoard(live, b.id)) })) }] : []),
      { line: true },
      {
        text: 'Delete card',
        icon: ICON.trash,
        danger: true,
        run: now((live) => {
          if (open()) kanbanClosePanel(false);
          return kanbanDeleteCard(live);
        }),
      },
    ],
  });
}

// Dragging. Mouse and pen lift past a few pixels; touch lifts after a short hold, so a
// swipe still scrolls the board. The real card (or column) moves through the page as
// the placeholder while a copy follows the pointer.
function kanbanLift() {
  const d = kanban.drag;
  if (!d || d.live || !d.item.isConnected) return;
  d.live = true;
  clearTimeout(d.timer);
  if (d.item.contains(document.activeElement) && document.activeElement.matches('input')) document.activeElement.blur();
  getSelection()?.removeAllRanges();
  document.addEventListener('touchmove', kanbanHoldStill, { passive: false });
  const rect = d.item.getBoundingClientRect();
  d.dx = d.startX - rect.left;
  d.dy = d.startY - rect.top;
  const ghost = d.item.cloneNode(true);
  for (const el of [ghost, ...ghost.querySelectorAll('*')]) {
    for (const { name } of [...el.attributes]) if (name === 'id' || name.startsWith('data-') || name === 'tabindex') el.removeAttribute(name);
  }
  ghost.classList.remove('kanban-placeholder');
  ghost.classList.add('kanban-ghost');
  ghost.dataset.tone = d.item.dataset.tone || '';
  ghost.setAttribute('aria-hidden', 'true');
  ghost.inert = true;
  ghost.style.width = `${rect.width}px`;
  if (d.kind === 'col') ghost.style.height = `${Math.min(rect.height, innerHeight * 0.7)}px`;
  document.body.appendChild(ghost);
  d.ghost = ghost;
  lift(ghost);
  d.from = { parent: d.item.parentElement, next: d.item.nextElementSibling };
  d.item.classList.add('kanban-placeholder');
  document.body.classList.add('kanban-dragging');
  kanbanFade(app.querySelector('.kanban-tabs'));
  try { app.setPointerCapture(d.pointer); } catch (e) {}
  kanbanFollow();
  d.frame = requestAnimationFrame(kanbanEdges);
}

function kanbanFollow() {
  const d = kanban.drag;
  if (!d || !d.live) return;
  const page = app.getBoundingClientRect();
  d.ghost.style.transform = `translate(${pastEdge(d.x, page.left, page.right) - d.dx}px, ${pastEdge(d.y, page.top, page.bottom) - d.dy}px) rotate(var(--tilt, 0deg))`;
  const under = document.elementFromPoint(d.x, d.y);
  for (const tab of document.querySelectorAll('.kanban-tab.drop-on')) tab.classList.remove('drop-on');
  d.tab = null;
  if (d.kind === 'card') {
    const tab = under?.closest('[data-kanban-drop]');
    if (tab && tab.dataset.kanbanDrop !== kanban.board?.id) {
      tab.classList.add('drop-on');
      d.tab = tab.dataset.kanbanDrop;
      return;
    }
    const list = under?.closest('.kanban-col')?.querySelector('.kanban-cards');
    if (!list) return;
    const before = [...list.querySelectorAll(KANBAN_OTHERS)].find((c) => {
      const r = c.getBoundingClientRect();
      return d.y < r.top - new DOMMatrix(getComputedStyle(c).transform).m42 + r.height / 2;
    }) || null;
    if (d.item.parentElement !== list || d.item.nextElementSibling !== before) flipList(app.querySelector('.kanban-cols'), KANBAN_OTHERS, (c) => c.dataset.card, () => list.insertBefore(d.item, before));
  } else {
    const row = app.querySelector('.kanban-cols');
    if (!row) return;
    const before = [...row.querySelectorAll('.kanban-col:not(.kanban-placeholder)')].find((c) => {
      const r = c.getBoundingClientRect();
      return d.x < r.left + r.width / 2;
    }) || null;
    if (d.item.nextElementSibling !== before) row.insertBefore(d.item, before);
  }
}

// Near an edge the row under the pointer, lanes or tabs, scrolls sideways and a lane up or
// down, so far columns and other boards' tabs are reachable.
function kanbanEdges() {
  const d = kanban.drag;
  if (!d || !d.live) return;
  let moved = false;
  for (const row of app.querySelectorAll('.kanban-cols, .kanban-tabs')) {
    const r = row.getBoundingClientRect();
    if (d.y < r.top || d.y > r.bottom) continue;
    const step = d.x < r.left + KANBAN_EDGE ? -14 : d.x > r.right - KANBAN_EDGE ? 14 : 0;
    const before = row.scrollLeft;
    if (step) row.scrollLeft += step;
    moved = moved || row.scrollLeft !== before;
  }
  const list = document.elementFromPoint(d.x, d.y)?.closest('.kanban-col')?.querySelector('.kanban-cards');
  if (list && d.kind === 'card') {
    const r = list.getBoundingClientRect();
    const step = d.y < r.top + 32 ? -10 : d.y > r.bottom - 32 ? 10 : 0;
    const before = list.scrollTop;
    if (step) list.scrollTop += step;
    moved = moved || list.scrollTop !== before;
  }
  if (moved) kanbanFollow();
  d.frame = requestAnimationFrame(kanbanEdges);
}

function kanbanEnd(keepGhost = false) {
  const d = kanban.drag;
  if (!d) return null;
  kanban.drag = null;
  clearTimeout(d.timer);
  cancelAnimationFrame(d.frame);
  document.removeEventListener('touchmove', kanbanHoldStill);
  if (!d.live) return null;
  d.settled = liftedRect(d.ghost);
  if (!keepGhost) d.ghost?.remove();
  d.item.classList.remove('kanban-placeholder');
  document.body.classList.remove('kanban-dragging');
  kanbanFit();
  for (const tab of document.querySelectorAll('.kanban-tab.drop-on')) tab.classList.remove('drop-on');
  try { if (app.hasPointerCapture(d.pointer)) app.releasePointerCapture(d.pointer); } catch (e) {}
  kanban.suppressClick = true;
  setTimeout(() => { kanban.suppressClick = false; }, 0);
  return d;
}

function kanbanCancel() {
  const d = kanbanEnd();
  if (d && d.from.parent.isConnected) d.from.parent.insertBefore(d.item, d.from.next && d.from.next.parentElement === d.from.parent ? d.from.next : null);
}

async function kanbanDrop() {
  const d = kanbanEnd(true);
  if (!d) return;
  let flying = false;
  try {
    if (d.tab && kanban.panel?.id === d.id && !await kanbanLeavePanel(false)) return;
    const home = d.tab ? app.querySelector(`[data-kanban-drop="${CSS.escape(d.tab)}"]`) : null;
    if (home) {
      flyInto(d.ghost, home.matches('.kanban-over') ? app.querySelector('.kanban-more') : home);
      flying = true;
    }
  } finally {
    if (!flying) d.ghost?.remove();
  }
  if (!kanban.board) return;
  if (!d.tab) {
    settleLater(`kanban-${d.kind}`, d.id, d.settled);
    settleNow(`kanban-${d.kind}`, () => d.item);
  }
  if (d.kind === 'col') {
    const order = [...app.querySelectorAll('.kanban-col')].map((c) => c.dataset.col);
    if (order.join('\n') === kanban.board.columns.map((c) => c.id).join('\n')) return;
    return kanbanSaveColumns(order.map(kanbanColumn).filter(Boolean));
  }
  const card = kanbanCard(d.id);
  if (!card) return;
  if (d.tab) {
    d.item.remove();
    return kanbanMoveToBoard(card, d.tab);
  }
  const column = d.item.parentElement?.dataset.col;
  if (!column) return kanbanRefresh();
  const after = d.item.previousElementSibling?.dataset.card || null;
  const back = { column: card.column, after: kanbanAbove(card) };
  const shown = kanbanCardsIn(card.column);
  const at = shown.findIndex((c) => c.id === card.id);
  if (column === card.column && after === (at > 0 ? shown[at - 1].id : null)) return;
  card.column = column;
  kanbanCounts();
  d.item.focus({ preventScroll: true });
  return kanbanMove(card, { column, after }, back);
}

// Keep the moved card focused after keyboard moves and redraws.
async function kanbanKeyMove(card, key) {
  const columns = kanban.board.columns;
  const list = kanbanCardsIn(card.column);
  const at = list.findIndex((c) => c.id === card.id);
  let to = null;
  if (key === 'ArrowUp' && at > 0) to = { column: card.column, after: at > 1 ? list[at - 2].id : null };
  else if (key === 'ArrowDown' && at < list.length - 1) to = { column: card.column, after: list[at + 1].id };
  else if (key === 'ArrowLeft' || key === 'ArrowRight') {
    const c = columns.findIndex((col) => col.id === card.column) + (key === 'ArrowLeft' ? -1 : 1);
    if (c >= 0 && c < columns.length) to = { column: columns[c].id };
  }
  if (!to) return;
  await kanbanMove(card, to);
  app.querySelector(`.kanban-card[data-card="${CSS.escape(card.id)}"]`)?.focus();
}

document.addEventListener('pointerdown', (e) => {
  if (state.view !== 'boards' || e.button !== 0 || kanban.drag || !e.isPrimary) return;
  const card = e.target.closest('.kanban-card');
  const head = card ? null : e.target.closest('.kanban-col-head');
  if (!card && !head) return;
  // A column also drags by its name, unless that name is being edited; a click still edits it.
  const onName = Boolean(head) && e.target.matches('.kanban-col-name') && document.activeElement !== e.target;
  if (!onName && e.target.closest('input, textarea, select, button, a')) return;
  const item = card || head.closest('.kanban-col');
  const touch = e.pointerType === 'touch';
  kanban.drawnHtml = null;
  kanban.drag = { kind: card ? 'card' : 'col', item, id: card ? card.dataset.card : item.dataset.col, pointer: e.pointerId, startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY, live: false, timer: 0, touch };
  if (touch) kanban.drag.timer = setTimeout(kanbanLift, KANBAN_HOLD_MS);
  else if (!onName) {
    // No text selection while dragging; the card still takes focus.
    e.preventDefault();
    card?.focus({ preventScroll: true });
  }
});

document.addEventListener('pointermove', (e) => {
  const d = kanban.drag;
  if (!d || e.pointerId !== d.pointer) return;
  d.x = e.clientX;
  d.y = e.clientY;
  if (!d.live) {
    const far = Math.hypot(d.x - d.startX, d.y - d.startY);
    if (d.touch) { if (far > 8) kanbanEnd(); return; }
    if (far < 5) return;
    if (!e.buttons) { kanbanEnd(); return; }
    kanbanLift();
    return;
  }
  if (!e.buttons && e.pointerType !== 'touch') { kanbanDrop().catch(fail); return; }
  kanbanFollow();
});

document.addEventListener('pointerup', (e) => {
  const d = kanban.drag;
  if (!d || e.pointerId !== d.pointer) return;
  if (d.live) kanbanDrop().catch(fail);
  else kanbanEnd();
});

document.addEventListener('pointercancel', (e) => {
  const d = kanban.drag;
  if (!d || e.pointerId !== d.pointer) return;
  if (d.live) kanbanCancel();
  else kanbanEnd();
});

app.addEventListener('lostpointercapture', (e) => {
  if (kanban.drag?.live && e.pointerId === kanban.drag.pointer) kanbanDrop().catch(fail);
});

// A held touch is a drag: stop the page from scrolling under it. Added only while a drag
// is live, so scrolling everywhere else stays on the fast path.
function kanbanHoldStill(e) {
  if (kanban.drag?.live && e.cancelable) e.preventDefault();
}

document.addEventListener('contextmenu', (e) => {
  const card = state.view === 'boards' && e.target.closest('.kanban-cards .kanban-card');
  if (kanban.drag || card) e.preventDefault();
  if (!card || kanban.drag?.live || kanban.drag?.touch) return;
  kanbanEnd();
  kanbanCardMenu(card, { x: e.clientX, y: e.clientY });
});

// A drop ends with a click on the card; it must not open it.
document.addEventListener('click', (e) => {
  if (!kanban.suppressClick) return;
  e.preventDefault();
  e.stopImmediatePropagation();
}, true);

closeOnOutsidePress('#kanban-panel, .kanban-card', async () => {
  const open = state.view === 'boards' && kanban.panel;
  return open && await kanbanLeavePanel(false) && app.querySelector(`.kanban-card[data-card="${CSS.escape(open.id)}"]`);
});

document.addEventListener('keydown', (e) => {
  if (state.view !== 'boards') return;
  if (kanban.drag?.live && e.key === 'Escape') {
    e.preventDefault();
    e.stopImmediatePropagation();
    kanbanCancel();
    return;
  }
  if (kanban.panel && e.key === 'Escape' && !e.target.closest?.('input, textarea, select, [contenteditable], .scrim')) {
    e.preventDefault();
    e.stopImmediatePropagation();
    kanbanLeavePanel();
    return;
  }
  const name = e.target.closest?.('[data-kanban-name]');
  if (name) {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); name.blur(); }
    else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      const column = kanbanColumn(name.dataset.kanbanName);
      name.value = column ? column.name : kanban.board?.name || '';
      name.blur();
    }
    return;
  }
  const el = e.target.closest?.('.kanban-card');
  if (!el || e.target !== el) return;
  const card = kanbanCard(el.dataset.card);
  if (!card) return;
  if ((e.key === 'Enter' || e.key === ' ') && !e.altKey && !e.metaKey && !e.ctrlKey) {
    e.preventDefault();
    kanbanCardPanel(card.id).catch(fail);
  } else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
    e.preventDefault();
    kanbanCardMenu(el);
  } else if (e.altKey && !e.metaKey && !e.ctrlKey && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
    e.preventDefault();
    kanbanKeyMove(card, e.key).catch(fail);
  }
});

// Leaving the page mid-drag drops nothing and leaves nothing behind.
function leaveBoards() {
  if (kanban.drag?.live) kanbanCancel();
  else kanbanEnd();
  for (const stray of document.querySelectorAll('body > .kanban-ghost, body > .kanban-card, body > .kanban-col')) stray.remove();
  kanbanClosePanel(false);
}
