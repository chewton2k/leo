# leo-web behaviour reference

How each screen behaves, kept for reference. It is not loaded automatically.
The rules (must, never, limits, formats, routes) live in `../CLAUDE.md`; when
the two disagree, CLAUDE.md wins and this file should be corrected. Dates and
"the user's call" notes record who decided what.


## Shared components and motion (full text; the rules are in CLAUDE.md)

- Choice of a few options: `segmented()` (settings-navigation.js; `field` mode fires
  `change` on a hidden input, `action` mode makes `data-action` buttons with
  `aria-pressed`; a 4th choice item is the tooltip). Calendar views, Which days change,
  onboarding Recommended/All, the speech-model filters (2026-11-08: the pill slides between them,
  `syncSegmented(box, from)` after the redraw; "Multilingual"), Add to note's where, the card panel's priority.
- Picture choices: `choiceCards()` (the same two modes; `columns` keeps rows aligned).
- On/off: `settingsSwitch()`; checkboxes stay only for task completion and picking
  several items (Trash). Every task check (note tasks, the Tasks list, home,
  Quick Leo and the calendar) is a real checkbox drawn as a pencil box and tick
  that never grows past the old box; one of four drawings per row, fixed by the
  row's box number or task id so a redraw keeps it. Dark mode breaks the tick
  faintly like chalk. Today in the calendar is a pencil ring of the same size
  as the old filled circle.
- Dropdowns: a `<select>` inside `.select-control` with the chevron; select-menu.js
  turns every one into the app's own menu (document-wide, sheets included; not under
  forced colours, where the native select stays), keeping the select's id, value and
  `change` events. Do not hand-build list menus.
- Text fields: `.field` (icon-led box, sheets and the note field group) or `.set-input`
  (Settings rows and label-above forms).
- Folder, Title and What do you want: `noteFields()` (uploads.js), used by the upload
  sheet; the Record page draws the same folder list (`folderOptions`) as a chip.
- Confirmations: `confirmSheet({ title, text, yes, action, data, danger, cancel })`
  (sheets.js) for permanent losses. Moving a note or folder to the trash asks nothing and
  offers Undo for 10 s. The time left is a pencil line under the toast (`.toast-time`, the
  Markdown rule's stroke) rubbed out from the right by a `clip-path` wipe, none under
  Reduced Motion; a toast's action (Undo) is a small plain button on a 10% ink tint, and an error toast keeps
  the toast surface with a red alert mark in front, never a red fill (2026-11-21, the user's call). Removing a key or speech model is a two-row `popupMenu`.
- Menus: `popupMenu(owner, { label, rows, point, find })` (popup-menu.js) is the one
  dropdown: explorer, ⋯ menus, More from 600 px, and Move with `find`. A row's `next` swaps
  the menu for a second step. `sheet()` itself focuses the first control and traps Tab.
  Rows hover with `--menu-hover` (`--tint` light, `--wash` dark), separators inset
  12 px, and a faint keycap shows only where a real shortcut acts (New note when its
  folder is ⌘N's folder and no sheet is open; 2026-11-15).
- Explorer rename and New folder use `inlineEdit` over the tree row (side.js). New folder
  falls back to its sheet when the tree is hidden.
- Empty pages: `empty(icon, title, text)`. Trash, Boards, calendar Tasks, Chats, Search
  no-results and home show a small line drawing in the muted ink (home: on the first day
  only, an arrow toward the open explorer); the empty Trash says "Nothing thrown away." over its facts. Can't reach leo, the chat's
  no-writing-AI reply and Keeping could not be opened show a drawing too (an unplugged
  cord, a pen with no ink, a broken pencil; 2026-11-15). Counts: `.badge`. Small
  sentence-case section labels share one rule (`.source-label`,
  `.quick-due-head`, `.chat-history-group`, `.pick-head`, `.settings-group-title`) and end in the note rule's
  pencil stroke.
- Loaders (2026-11-15): wherever `skeleton()` stands in for a list (search, board,
  settings, Keeping, Trash, Health, plan), its cards hold faint pencil lines that redraw
  on a calm loop while shown (2026-11-21, the user's call; still under Reduced Motion); no shimmer. The explorer and chats keep their text loaders.
- Kept on purpose: the model picker (a menu of models with effort chips), the margin-mode menu (its own
  interrupted-motion and keyboard tests) and chat.js's attach and access menus (their
  rows are richer than a list; they move through `leoMotion`).


Quick and caused: nothing moves without a reason, nothing bounces on everyday UI (Felix
the mascot is a character and keeps his springs), nothing tweens while held. Every
scripted animation is skipped under `stillMotion()`; CSS motion sits under
`prefers-reduced-motion: no-preference` or the global reduce rule.

- Tokens (`web/styles/01-tokens.css`) and their script twins (`app/core.js`): `--ease-arrive` /
  `EASE_OUT` for entrances, `--ease-move` / `EASE_MOVE` for things that stay on screen and
  change position, `--ease-exit` / `EASE_EXIT` for exits, `--ease-drawer` for the chat panel.
  Durations `--t-press` 100, `--t-follow` / `MOTION_MS` 180, `--t-open` / `OPEN_MS` 200,
  `--t-drawer` / `DRAWER_MS` 240. An exit is its entrance × 0.8 (`--t-*-out`, `EXIT_SHARE`,
  `LEAVE_MS`). Drop-downs run 150 to 250 ms. A symmetric position change is a move, not an exit.
- chat.js, doc.js, recording.js and pane-resize.js are separate scripts: they reach the
  helpers through `window.leoMotion` (set in motion.js, absent in some fixtures, so each
  call has a plain fallback); doc.js reads the curve from the CSS token.
- Press: everything pressable scales to .97 with the individual `scale` property (one grouped
  rule at the end of the style block), never draggable rows or disabled controls.
- Knobs: `knobStretch(el, pseudo)` stretches 12% along the travel, peaking mid-move, on `scale`, so
  the position transition is untouched and it ends at exactly 1 (switch, segmented pill, choice ring).
- Popovers: `unfold(menu, from)` / `fold(menu, then)`. `from` is the trigger element or a pointer
  `{x, y}`; `popEdge` puts the origin at the nearest point of the menu, upward menus reveal and close
  from their bottom edge. They start at .95 and keep the clip reveal; a click during the entrance lands
  on what is drawn. The margin menu and the outline run their own reversible animations with the same
  values. A closing context menu takes `.popup-menu-gone` and `aria-hidden`, so lookups see one menu.
- Stagger: `cascade(list)` staggers direct children by 30 ms (capped at 150) on first arrival only,
  never on a re-render; `cascade(el, 'settling')` and the CSS for sheets, `.settings-section.arrive`,
  the chat panel and margin replies bring inner groups in 30 and 60 ms apart. Board lanes and cards
  only fade: transforms there would count as overflow in `kanbanFit`. The Chats list only fades too (2026-11-06):
  a 4 px slide on a scrolled list moved its `scrollTop` by 4.
- Moves: `flipList`, `pillGlide`, `settle`. `settle` follows an arc (x and y on different progress,
  `arcPoints`) and lifts onto a fixed carrier when an ancestor clips (`clippedBy`), so a drop
  passes lane and row bounds. `flyInto(ghost, target)` carries a card into another board's tab, or
  "n more" when that tab went back into the overflow; it pulses on landing.
- Opening a note (2026-11-08, the user's pick): the title wipes in left to right (`clip-path`, `OPEN_MS`, `EASE_OUT`)
  only when `swap` reports a new page; nothing glides over from the explorer. Enter or Tab in the title goes to the body
  (Shift+Tab stays; Escape then Shift+Tab reaches the ⋯ button, then the Felix mode button, then the persona button).
- Pulse: `pulse(el, { lift, ring })`, one 320 ms pulse on what just succeeded; no repeats.
- Write-on (2026-11-15): ticking a task wipes the pencil tick in over 160 ms (`--ease-pencil`; when
  Home, the Tasks list or the Calendar redraws the box mid-stroke, the new box carries on), and
  today's ring in the Calendar draws itself once over 300 ms (`pencil-draw`) when the page opens; a
  redraw in that window carries on from where the stroke was, later redraws show the finished ring.
- Ink settles (2026-11-15): a card, task or note that leo has just created lands in full ink (`--text`
  and a 12% ink wash) and settles to its own colours over 600 ms (`inkLand` / `inkSettle`, colour
  only, so board cards still only fade). A card, task or margin note Felix made (Apply or Auto)
  lands in Felix's blue instead and settles to ink the same way, with no wash and no lasting badge;
  Undo never replays it. Redraws during the 600 ms resume it; a note in the explorer
  counts as new when a refresh brings an id created in the last minute. Reduced motion shows the end
  frame of all three.
- Overlap: `overlapOut(el)` clones the old state on the body (`ghostOf`, shared with the sheet close)
  and fades it over 140 ms while the new state arrives. The clone keeps its classes, so a test that
  looks up by class right after a change scopes to `#app`.
- Colour: selection colour arrives with the thumb (`.segment`, `.switch`) or as a wipe (`.tab-wipe`, now the board tab's underline);
  never on hover. `iconSwap(host, change, part)` crossfades one icon into another with blur and scale.
- Rubber band: `rubber(over, reach)` and `pastEdge(at, low, high)` resist a pull past a limit without
  overshoot (sheet swipe upward, pane and chat grips, board and calendar ghosts past the page).


## Page and navigation
On note pages at 1000 px and up the top bar takes no room (2026-11-16): Felix's button
stays where it is on every other page and the chip row starts one bar's height below it
(`main` padded by `--bar-height` + 8 px), leaving an empty band above the note. There is
no Back button on any page (2026-11-16, the user's call); Escape still goes back. From
1000 px the top bar spans the page with an inset of `min(8%, 128px)` each side, so Felix
sits in the same spot on every page, a little in from the right edge. Home has no footer line once the explorer is showing (New note is in the
explorer and on Cmd/Ctrl+N); the first-day arrow and the narrow-window Folders and
New note buttons stay. Focus rings and the indigo tone are Felix blue (2026-11-16).


- Native quit confirmation keeps the current page and uses its existing toast
  (`events.js`); Updates explains that every successful installation reopens Leo.

- Notes read wide (2026-10-19, the user's call): `.note-columns > .note` uses
  `--note-width`, 980 px by default. Settings → Appearance → Note width only says
  the current width (the default, a dragged px width, or an older Comfortable or
  Full width choice still kept in `leo-note-width`) with a Reset button
  (`width-reset`, disabled at the default); the width is changed by dragging the
  page marks (2026-11-16, the user's call). `/theme.js` sets `html[data-note-width]`.
  Width checks measure the reading column; its outer wrapper also reserves the
  outline gutter. Full width fills the remaining column. Reading tests scroll
  over a note block, independently of the explorer’s own scroll area.

- Quick Leo (2026-10-19, the user's request; keys changed 2026-11-07, Cmd/Ctrl+F removed 2026-11-09:
  one shortcut, the user's call): Cmd/Ctrl+K anywhere opens it, and
  Cmd/Ctrl+N makes a note in the current folder (never inside a sheet, an inline
  edit, while composing or when locked). Both are customizable in Settings →
  Shortcuts, stored per window in `leo-shortcuts`. The explorer starts with one row holding New note (with its shortcut) and
  New folder, icons level and no Folders label (2026-11-16); each folder row ends with its quiet note count and note rows
  carry no icon (2026-11-21, the user's call); a note leo wrote from a recording or file carries a blue ink blot until opened,
  on its closed folder when it is out of sight (2026-11-24, the user's call); one sort button's menu holds the sort, its order and open tasks only. New folder
  opens a row in place that slides the rows below down. The explorer
  also has a Filter field (`#side-filter`, survives repaints) and arrow, Home/End and
  type-ahead keys with one tab stop (`sideRoving`). The sidebar
  Search button, the header search button or the phone menu opens one line
  (`sheets.js` `quickLeo`, toggled by `toggleQuickLeo`). It is also the search
  bar (2026-11-03, the user's call): every query offers "Search every note for
  “…”", which opens `#/search/<query>`; only that results page shows `#search`.
  Cmd/Ctrl+Shift+F opens that page directly (2026-11-30, the user's call), with a
  single-line note selection as the query and the box focused; it is customizable
  in Settings → Shortcuts like the others.
  With the box empty, Recent shows up to five recently opened notes above the
  actions and due tasks (2026-11-30, the user's call). The open panes are skipped.
  Arrow keys, Enter and click work as in the search results. The window keeps up to
  20 note ids and titles in `leo-recent-notes`, newest opened first.
  The four action rows read as what Enter does (2026-11-15, the user's call): Ask
  Felix about “…”, Search every note for “…”, Add “…” to tasks (to today’s tasks, or
  to tasks for its day and time) and Start a note called “…”, the verb in
  `--muted` (`.quick-verb`) and the words in ink, with only ↵ on the right; note,
  folder, chat and place rows keep their name, with where they live as the hint (a note's
  folder path, a folder's parent, "Chat · Tuesday"). When both kinds are present the rows
  fall in two groups, Notes and Do (`.quick-due-head`), the group of the best match first,
  and a one-line key footer (`.quick-foot`: ↑↓ move, ↵ open, esc close) ends the sheet
  (2026-11-21, the user's call). It
  drops in from the top on desktop. Escape is always `preventDefault`ed in a
  capture listener, so it closes sheets and never leaves macOS full screen. It works like Spotlight
  (2026-10-19, the user's call): no title, modes or buttons, near the top of
  the screen on desktop. `schedule.quickRank` infers the top result from what
  is typed (`quickParse` dates and times: a reminder, Undo; a question: Ask
  Felix in a new chat, `chat.askNew`; a note title from `/api/search`: open
  it; a folder name from `/api/folders`: open it; a page name in
  `QUICK_PLACES`: go there; a short line starting with a doing word (`TODO`:
  "buy milk"): a task; "note:": a new note; anything else goes to Felix, who
  works out what was meant and can add tasks or notes himself; no AI runs
  while typing) and lists the other choices under it, with matching past
  chats (`/api/chats?q`, `chat.openSaved`); Enter runs the highlighted row
  (on the top row it first waits up to `QUICK_WAIT_MS` for the lookup of what
  was typed, so a fast Enter still opens the note), arrow keys move. Empty, it lists what is overdue or due
  today with boxes to tick. Lookups are scoped to the open sheet
  (`inQuick`), since a closing one can still be in the page.
  Bare hours (2026-11-30, the user's call): `quickParse` reads "3pm", "3 o'clock", "3:00" and
  "at/by/@ 3" (the last only before the end, punctuation or a day word, so "due by 3 May" and
  "meet at 7 Main St" stay words) as times. An hour with no am/pm is guessed, 1-6 PM, 7-11 AM,
  12 PM, and today's past time moves to tomorrow when no date was given (`guessed`: `pm`, `am`,
  `tomorrow`); the task row ends " · PM assumed" and the row below offers the other reading
  ("at 3:00 AM instead"). Explicit am/pm and 24-hour times are never guessed.

- Escape from Settings, Keeping or Trash returns to the page before them
  (`places.before`, kept on `hashchange`; Keeping opened from Settings goes
  back to Settings), so a note you were reading stays where you left it.
  When the page Escape goes back to is the previous history entry (each entry keeps
  its position in `history.state.leoAt`; in-place URL rewrites keep it), it
  steps back with `history.back()` instead of adding an entry, so the
  browser's or phone's own back does not return to Settings (2026-10-20).

- Sidebar header (2026-11-06, the owner, after T3 Code): one row at the top of the
  sidebar holds the toggle and the "leo" brand, everywhere. In the macOS app
  (`html[data-app="mac"]`) the window buttons cover the top 44 px of the first
  86 px, so a windowed Mac starts the row at 84 px; full screen (the desktop sets
  `html[data-fullscreen]` from `is_fullscreen()` on load and on every resize),
  Windows and the browser start it flush left. Folded beside the window buttons,
  the toggle drops below them into the rail and the toolbar is padded to 86 px.
  `sidebar.spec.js` measures all three states.

- Layout variables on `body`: `--side` (sidebar, 0 under 1000 px), `--right`
  (Felix), `--mid`. Fixed things (toolbar, select
  bar, toasts, FABs, `#dock`, the map) use them so nothing covers anything.
  While Felix is open beside the page (at least 240 px from the left),
  the window's own scrollbar is hidden (`html.page-bar-on`) and `.page-bar`
  (core.js) draws one at the left edge of Felix, so
  the notes' scrollbar sits beside the notes; the page still scrolls the
  window, so reading positions and paging are unchanged.

Page chrome is not selectable (2026-11-06, the owner): `body` is `user-select: none` and
the allow list in `web/styles/02-base.css` (inputs, `.doc`, `.prose`, chat and margin text, errors,
transcripts, descriptions, code) turns it back on; new text that people would copy needs a
class on that list. Hints, card descriptions and notes (`.hint`, `.choice-about`, `.set-note`, but not `.set-note.warn`) are chrome and
not on it, and an unfocused input or textarea is `user-select: none` so a drag across a form paints no
placeholder; focusing it makes it selectable (2026-11-06). The note's mode button and menu clear a selection like other chrome. `.related`, `.doc-tail` and blank blocks stay off it, so a drag down
the note stops at its end instead of painting empty space. A press on non-selectable,
non-control chrome clears the selection and Ask Felix (`passages.js`), except in
`[data-keep-selection]` (Ask Felix, `.page-bar`) and the resize grips.
Selected text shows a warm ink wash (`--text` at 22%), never the system blue. A `---`
rule in a note is drawn as a slightly wavering pencil line (print and forced colours keep a
plain line), and scrollbars are thin and warm grey; focus rings stay as they are (2026-11-15).
The guide under an open explorer folder is one faint pencil stroke that hooks toward its
last row, the same shape for every folder and never redrawn (2026-11-15).
A note ends with one short pencil stroke centred under its last block, drawn by the
page (`#doc > .doc-tail::before`) and never written into the Markdown; an empty note
and a printout have none, and clicking it still adds a line like the rest of the tail.

Arriving on a page closes sheets left from before but keeps one opened on the new
address (`scrim.openedOn`): input can run ahead of the queued `hashchange`.
Router completion and error handling check a render generation and the current
hash. Late missing-note/offline failures cannot redirect, toast or overwrite a
newer page, including a return to the same route. Cancelling a menu animation
clears closing state synchronously and detaches its old cancellation callback
before a new animation can own that state.

Application controls and draggable note/folder rows suppress text selection;
prose and editable fields remain selectable. The page admits native drag starts
only from its explicit note/folder sources, preventing accidental link, image and
selection drags while keeping file drops and pointer-driven board/resize actions.

Page toolbars share one geometry across notes, workspace, calendar, boards, recording
and Settings: 760 px at most below 1000 px, the page's width less `min(8%, 128px)` each
side from 1000 px. The bar shows no breadcrumbs on any page (its empty row is kept as spacing);
Keeping and Trash keep their routes and controllers inside that frame.
Usage opens from Settings (This app → Usage) and shows remaining subscription windows,
with unknown and expired readings explicit. The combined Quick Leo uses
Cmd/Ctrl+K (customizable in Settings → Shortcuts) and retains
task/search/question/navigation ranking. Explicit named
month dates and ISO dates keep their deadline; omitted years use the next date.
The calendar tray puts its mini calendar before tasks, and all-day/timed grids
share the full width without scrollbar gutters shifting their day boundaries.
Search-result and Quick Leo note opens carry the query into a bounded CSS Custom
Highlight, cleared after five seconds or navigation without changing editor DOM.
On the search results page the matched words in a card's title and text are full ink
with a pencil underline (one of three drawings in turn), not a highlighter; the opened
note's strong highlight stays as it is, since it must be spotted while scrolling (2026-11-15).


## Notes, editing and browsing

- On the note page (2026-11-15) links have a pencil underline; quotes keep their tint
  beside a pencil bracket; tables have a pencil double rule under the header running
  edge to edge, banded rows and right-aligned number columns; code blocks show their
  language and a Copy button on hover or keyboard focus. Chat, margin notes, previews
  and board cards keep plain styling. A faint line under the title says when the
  note was edited and its read time ("M min read"); the note ⋯ menu ends with the word count alone, a quiet footer row (2026-11-21, the user's call). Note rows in the explorer edited in the last 30 minutes carry a small
  dot (not when sorted by Last edited).

- No editor view: `editing.js` splits the body into blocks; `doc.js` renders
  each with `markdown.js` and swaps a tapped block for a textarea of its raw
  lines. Like Obsidian's live preview (2026-11-02, the user's call), nothing
  jumps when a line opens: a heading keeps its size (`data-head`) and a list or
  task line keeps its rendered list container and edits only the text after its
  marker; checkboxes, numbers, indentation and wrapping stay in place. The hidden
  Markdown prefix is added to every source/selection offset and retained on save.
  Select-all and multi-line undo selections keep the blocks rendered. A newly
  focused source editor retains the rendered text height (scrolling internally
  for longer inline Markdown); input resumes normal height fitting. Heading
  source prefixes hang left of the rendered text position. During a selection
  dragged out of an editor, its source text keeps the editor's geometry and
  scroll position in a selectable div until the selection clears; clicking it
  resumes the same textarea. Other blocks stay rendered. The drag anchor is
  captured before mouse movement, since macOS can report `selectionDirection`
  as `none` for a backwards range. Dragging carries on across the lines (`dragAnchor`), Shift+click selects,
  copy and cut give the Markdown (and, when the selection holds a picture, also HTML in which each picture is a `data:` URL, so it
  pastes into other apps: `leoMarkdown.selectionCopy`, text and links only, never script, handlers or leo's own addresses, a picture over
  3 MB or past 8 MB in all left as its alt text; the same in Felix's answers, 2026-11-18, the owner's call; text with exactly one picture also puts the picture on the clipboard as a PNG so apps that take only pasted image files, such as T3 Code, get it, while pasting leo's own copy back into leo or Felix adds no file), and typing, Enter, Delete or paste replace it
  through the raw lines, then only the caret's line stays open.
  Autosave PATCHes 700 ms after the last change with `base` = the loaded
  `version` (FNV-1a); 409 → "<title> (conflict from leo)". `saving.js`
  keeps edits that did not reach leo and retries them on the next load.
  The save state (`#save-state`) shows the leo mark, not words, while editing and
  saving (full ink, still) and once Saved (it dries to .45 once, `margin-breathe`
  reversed; the end frame under Reduced Motion); the words stay as hidden text, and
  the "Not saved" lines stay visible text. "Edited …" stays beside the mark and says "Edited just now" after each save (2026-11-16, the user's call); it hides only while a "Not saved" line shows.
  Undo: up to `MOST_UNDO` snapshots per note (typing grouped by pauses).
  Lists (2026-11-06, the user's call): `markdown.js` `MARKER` is the one definition of a
  list marker: `-`, `*`, `+`, `1.`, `1)`, `a.`, `a)`, `A)`,
  and `A.` with two spaces (one space stays prose, so `A. Smith` is a name, as in Pandoc), one or
  two of the same letter, so `ok.` and `Hi.` stay prose; after `z` comes `aa`, then `bb`.
  A lettered list begins at `a` or `A`, continues an item on the line above, or has a box
  (`listable`; `after` is the option for a note's one-line blocks), so `p. 12`, `c. 1900` and
  `e. coli` stay prose everywhere, editing included. `listLevels` is the one forward pass over a
  note; `listed` answers for one line. `notes::checkbox_line` in leo-core stays context-free and
  counts the same lines, which is why a box always makes an item. Enter continues with `continueLine`,
  keeping the marker's gap; on an empty item it steps out one level, then leaves the list;
  Backspace at the start of an item's text does the same through `stepBack`, keeping the
  text. Tab nests by the width of the marker above, so other apps nest it too; Shift+Tab goes
  back to the parent's indent; old two-space lists still nest (`listLevels` reads depth from the
  run of list lines). `renumber` then fixes numbers and letters through the item's run of list lines (only `listable` lines),
  from the edited item: an item far from the edit follows only if it continues its own run's numbers, so
  `2019/2020/2020/2021` and `a./c. 1900` stay as typed (2026-11-06); a letter list never skips a letter.
  Tab and Shift+Tab ask `itemIn` too, so `p. 14` or `ii. two` is prose and keeps its marker, a Tab or
  Shift+Tab that changes nothing writes nothing, and a number of 100 or more is a chosen number (a year) that
  nesting never renumbers. It stops a level at the first marker more than 1 from its place and leaving a lettered level
  alone unless it starts at `a` or `A`, so `2005.`, `c. 1905` and a sub-list begun at 7 keep their
  markers; a sub-list Tab just made (`fresh`) starts at its first number or letter, and `closeList` closes the numbers
  over a line that left the list. Nesting looks like Google Docs (2026-11-06, the user's
  call) and only the page changes, never the file: `markdown.js` `list` gives lists below
  the top `list-1`/`-2`/`-3` by depth (`depth` is the option for a note's one-line blocks),
  CSS draws disc, circle, square and `1.`, `a.`, `i.`, repeating; a typed top-level `1)` is
  `list-paren`. Letters draw as typed at any depth (`list-lower`, `list-upper`, `-paren`; a nested numbered list that does not start at 1 keeps decimal, so `7.` never
  draws as `g.`), each
  `li` with a `value` because CSS counts `aa` as 27 and `bb` as 54. Different markers side by
  side are separate lists.
  The source field in a list item is `inline-block`: as a block,
  WKWebView (not Playwright's WebKit) leaves an empty item's marker on a line of its own.
  Typing a list or checklist marker plus its space (`- `, `1. `, `a) `, `- [ ] `)
  re-renders that line at once with the caret kept (not during IME composition);
  headings restyle live, one Backspace takes a heading's marker off, and Enter on an empty
  heading clears it. A checked task only dims its text (no strike line). A box toggles only from a click
  that starts and ends within `DRAG_CLICK_DISTANCE` of one point, so selecting
  text and releasing near the box never ticks it.
  Checkbox clicks update the live input and task style without redrawing the
  document. Finishing another edit resolves the clicked source line after shifts
  and preserves the checkbox’s viewport position and focus.
  Cmd/Ctrl+A selects the whole note at once, even from inside one line
  (2026-10-19; it used to take a second press).
  Quick menu (2026-11-09, the user's call: "/ opens a quick menu … then it'll convert it into
  markdown"): in a line editor, `/` at the start of a line or after a space opens `.slash-menu`
  (`doc.js` `slashSeen`; `.popup-menu` look, at most 320 px tall, then it scrolls). Focus stays in
  the textarea (`aria-activedescendant`); letters filter, arrows move, Enter or Tab picks, Escape
  closes only the menu and that `/` stays dismissed. `editing.slash` writes plain Markdown: a
  line kind (`SLASH`: headings, bullet, numbered, checkbox, quote, warning/note/tip callouts, code
  block, divider) replaces the line's marker, keeping a list's indent; an icon inserts `:name:`.
  Icons are `markdown.js` `NOTE_ICONS` (house-style line icons, a tinted fill on the first shape,
  `data-tone` colours from the `--hue-*` tokens), drawn wherever `:name:` appears outside code;
  GitHub shows the same codes as emoji, other apps as text. Never emoji in the file.
  Table (2026-11-30, the user's call): `/table` shows a Table row; picking it opens Columns and
  Rows boxes (3 and 2) with Insert, and `/table 4x2` or `/table4x2` show
  "Table, 4 columns × 2 rows", which inserts at once. The header row is extra, the caret lands in
  the first header cell, and the row is not offered in a list item or quote.
- Tables (2026-11-30, the user's call: "keep the nice subtlety … just show the pipes when a user
  gets close"): a table looks as before at rest. A click on a cell edits only that cell in place;
  Tab, Shift-Tab, Enter and the arrows move between cells; Shift-click edits the Markdown. On the
  note page, hovering a table shows faint cell dividers, six-dot grips beside the row and above the
  column (click, or right-click a cell, for Insert above/below or left/right, Align, Edit as
  Markdown and Delete; drag to move: the row or column lifts and follows the pointer at its own size, the others slide aside to show the gap, and on release it glides into place),
  a divider near a column edge (drag to resize; the width is kept as dashes in the rule row) and +
  bars after the last row and column. Backspace at the start of the line under a table selects it,
  and a second Backspace deletes it. Every change is one undo step. A code block's Language button (beside
  Copy, on hover) picks its language.

- Rich text (2026-11-06, the user's words: "all different types of bullet points, heading,
  italics, bold, enumerations with a) b)... or 1) 2), tables, underlining"): the file stays plain
  Markdown. `spans` in `markdown.js` pairs `*`, `_` and `~~` by delimiter runs, so `***both***`
  and `**bold *italic***` nest and marks never cross; `_` inside a word and a single `*` after a
  word stay literal. Underline is `<u>text</u>`: after escaping, only that exact pair comes back,
  every other tag stays text. Cmd/Ctrl+B, I and U toggle a selection through `editing.restyle`
  (per line, past list and heading markers, also across rendered lines, skipping tables, code and
  math when it spans lines); a selection inside a longer bold run wraps instead of splitting it.
  Only marks the page draws come off, so `foo_bar_baz` and `2*3*4` keep theirs, and a callout's
  `[!type]` is never wrapped. With no selection the key opens an empty pair around the caret (`stylePair`,
  not in code or math): the next press removes an empty pair (also right after a closed span, `**a**|`),
  or steps past the closing marks once something was typed. A whole callout line styles its title.
  Tables: a click lands in that cell's raw text; Tab and Shift+Tab walk cells, Tab past the last
  adds a row. Alignment colons become `align-*` classes, `\|` stays in its cell, a short row is
  filled in. macOS replaces `--` with a dash only while `spellcheck` is on, and cancelling that
  replacement corrupts the text, so `look` turns spellcheck off for tables, code, math and lines
  starting with `-`, `|` or `:`; Playwright's WebKit does not show this, the real WKWebView does.
  On a Mac End and Home move the caret (WebKit only scrolls); a caret past the rendered end of a
  line lands past its raw marks.

- `markdown.js` escapes first, numbers checkboxes exactly like
  `notes::checkbox_line`, draws `[[Title]]` links, callouts (`> [!type]`,
  `-`/`+` dropdowns), ```mermaid (`diagrams.js`), math (`math.js`), ```svg as
  a sandboxed `<img src="data:…">`, and local pictures (`/api/image`; outside
  images stay links). `interactive: false` makes task boxes read-only.
- Stepped drawings (2026-11-14): `diagrams.js` `stepDrawings` decodes an ```svg
  figure's data URL when it names `var(--…)` colours or `data-step` groups, parses it
  with `DOMParser` (never inserted into the page), builds one variant per step
  (top-level `<g data-step="n" data-caption="…">`; later steps `opacity="0"`, at most 12
  steps), fills in only `--text`, `--muted`, `--faint`, `--line`, `--accent`,
  `--accent-soft` and `--surface` (anything else becomes `--text`) from the theme, and
  shows it again as an `<img>` data URL (`figure.drawing.inked`, no grayscale filter).
  Outside a note, a drawing with steps gets ‹ k/n › and ↻ with the step's caption
  (`textContent`); in a note it shows complete. The step is remembered per thread and drawing
  (`diagrams.steps`, 60 kept), so folding, opening or redrawing a margin note keeps it, and the
  step buttons sit above a folded note's `.margin-toggle`, so they step without opening it
  (2026-11-15, the user's call). A new stepped margin drawing plays its steps once (`playDrawing`; skipped under
  Reduce Motion or when a step is remembered) and ↻ plays it again (2026-11-16). A theme change repaints; See it larger
  shows the complete drawing; an svg that does not parse stays the plain image.

- Picture sizes (2026-10-19, the user's request, like Google Docs): a
  picture's width is kept in the Obsidian style, `![alt|400](path)` or
  `![[file|400]]` (`markdown.js` `sized`, 16-4000 px, a `width` attribute).
  Clicking a picture in a note frames it (`doc.js` `frame`) with its width and
  a corner handle: drag, arrow keys (Shift for 100 px) or double-click to
  reset; the change is written by `editing.setPictureWidth` and saved like any
  edit. It counts only pictures the page draws (not outside links or
  `code`), so the size lands on the picture that was framed. A click beside a picture frames it too where no text sits on that side (2026-11-26, the user's call: pictures never turn into Markdown when the caret arrives, wherever they sit in a line). While a line with pictures is open they stay drawn and only the text the caret is in becomes editable; ArrowLeft and ArrowRight step over a picture, ArrowUp and ArrowDown past one frame it, Enter on a framed picture starts a line after it (continuing a list), a printable key typed on one goes into the line after it, a picture inserted or pasted into a list item stays in that item (no new line), and Backspace or Delete beside a picture removes it. A broken picture, one inside a link or bold, a heading line, Shift-click and a double-click beside a lone picture open the Markdown instead. Double-clicking the picture frames it; Escape closes only the
  frame.

- Upload names (`safe_file_name`) drop trailing dots and spaces and dash
  Windows device names (`CON-.pdf`); originals already stored under older rules
  still open (`stored_file_name`). The page labels shortcuts with `ON_MAC`
  (Ctrl on Windows) and monospace falls back to Consolas.

- Pictures live in `<notes>/attachments/` (`leo_core::attachments`, sniffed
  PNG/JPEG/GIF/WebP only, ≤20 MB); paste or drop in `doc.js`.

- Workspace: root and legacy folder hashes show the editor workspace, never a
  library grid or list. The explorer owns note and folder navigation. Search and
  Trash retain their result cards; the bounded metadata and notes APIs remain.
  Browsing never calls an AI.
- Home (`#/`, 2026-11-15, the user's call) opens on the date (`--voice`, 34 px, the
  window's locale), one plain sans sentence about today (`#home-line`, titles in ink
  at weight 500), the drawn rule (`.home-rule`, the same pencil line as a Markdown
  `---`), the quick bar, then the rows: Earlier (open tasks from before today, the
  weekday on the right, no red) and Today (every task due today, done ones ticked
  and faint until midnight, "n of m done" on the right), five rows at most across
  events and tasks (at least two Earlier rows stay), then "N more in Calendar"
  (`#/calendar`) counting the events and tasks left out. An event row carries a text
  Record link in one right-aligned column, underlined in pencil like a marked word, shown
  on the event happening now or starting within 15 minutes, on the row under the pointer or
  keyboard focus, and always where there is no hover. A group with no rows is left out. The foot
  says "Open a note, or start a new one." (narrow: "from Folders") beside New note;
  on the first day (no notes, no tasks) it says "Notes you write appear on the
  left." with the drawn arrow. The sentence is `schedule.dateline` (pure, tested in
  schedule.test.js): local tasks, the cached events from `/api/schedule` (the Tasks
  poll asks for today to a week ahead while home is open, never `live`), the
  explorer's notes and the clock; no AI, never "overdue", no greeting or praise,
  and a missing or failing calendar is never mentioned. It redraws on every task
  redraw, on focus and visibility, and at the next local midnight.
- Home (2026-11-15) also shows this week under the date as seven numbers; today is
  ringed, days with tasks or events have a dot, past days are faint, and clicking a
  day opens the Calendar on that day in its last view. Under today's tasks,
  "Recently written" lists the three notes edited last (a row opens its note; hidden
  when there are no notes). Today's done count is drawn as tally marks; hovering shows
  "N of M done".

- Folders: captured explorer targets support create, rename, move and trash with
  Undo through POST `/api/trash/move`
  (`/api/trash/restore {ids, dirs}`); rename `/api/dirs/rename`; drag and drop
  (`drag.js`) moves notes and folders (`Store::move_dir` refuses itself, its
  own subfolder, or a taken name), files dropped open the upload sheet.
  Focus on this folder (2026-11-26, the user's call, in a folder's menu): `side.root`, saved per
  device as `leo-focus`, makes the explorer start at that folder (its children at the root
  indentation, so guide lines align as unfocused), with a row above the tree only while focused
  that names the folder behind a × (a click shows all notes; a right click, Shift+F10 or the menu key
  opens that folder's own menu, so it can still be renamed, moved or trashed, and the edit box sits
  over the row's name). New note, New folder and the top-level drop target (`data-drop-dir=""`,
  `dirOf`; a drag over the top level marks the New note row, as unfocused, and its title names the
  folder) stay inside it (`creationDir` falls back to the folder for anything outside); an in-leo rename or
  move rewrites it (`moveOpenFolders`), and a load that no longer finds the folder clears it with
  one toast. Search, Felix, Calendar and Boards still see every note.
  Dropping a note on another opens Combine (`combine.rs`: the AI writes one
  note, leo puts back anything it dropped). In the explorer (2026-11-09, the user's call, after a 6-persona
  simulation) a note held on another note's row for `SPRING_MS` arms it (the folder spring's timer slot, keyed
  `{key, kind}`; `.combine-wait` "Hold to combine" with a line growing over the hold, then `.combine-armed` "Combine";
  the parent folder is not lit) and a drop opens the sheet; a quicker drop still moves. The note menu has
  Combine into… (`explorerCombineMenu`: the first 50 notes by title, Show more for the next 50, and the find box asks the page's search (`/api/search`) after a 160 ms pause, so any note is reachable; " · folder" only where two loaded titles are equal),
  and a Quick Leo query that is just "merge" or "combine" (optionally followed by this, note, it, into or with) offers Combine “<open note>” into… above the ranked rows
  (a hint row when no note is open). The sheet says which note is merged into which and warns the result may not be fully accurate; the ready toast says "ready to review". It runs in the background
  (2026-10-14, the user's call): POST `combine` starts a job on a thread
  (`AppState.combines`, at most 20, kept 6 h) metered as `combine:<id>`
  (streamed characters against the two notes' length); the Background panel
  shows its percent, then "Ready to review" (`Task.ready`, no spinner), and a
  toast offers Review. The review sheet saves through POST `combined`
  (version-checked) or discards (DELETE `/api/combines/{job}`). Saving also
  copies the other note's recording transcripts over, kept separate and
  labelled (`recording::copy_to`, `Archive.from`, "Recording n · from
  “Title”", read_transcript); Undo restores the body and the note and removes
  the copied transcripts (POST `uncombine`).

- Sidebar (`side.js`, ≥1000 px): a 52 px icon rail holds Leo tools, with
  Settings pinned below (Trash and Keeping live inside Settings since
  2026-11-02, the user's call; the rail shows Settings for them). The rail has no
  Notes button (2026-11-03, the user's call: notes open from the explorer; the
  workspace is reached from the leo name). Buttons retain accessible names,
  tooltips and active states, with space between controls and unboxed shortcut
  hints. The separate explorer shows nested folders and
  individual notes. Folder labels and chevrons toggle their children; note rows
  open notes directly. The selected folder scopes New note, Record and imports;
  the bar shows no breadcrumbs. The explorer narrows
  below 1200 px to leave room for notes and Felix. Its right edge is a
  keyboard-accessible resize handle; `leo-side-width` remembers the expanded
  width while the 52 px rail stays fixed. `pane-resize.js` shares bounded sizing,
  32/96 px arrow steps, Home/double-click reset and drag cleanup with Felix's
  Chats divider (`leo-chat-history-width`) and Felix's width grip (`leo-chat-width`), docked right (dragged left or ArrowLeft
  widens; End goes to the widest; Home and double-click reset); the width is saved on
  release; shrinking a window clamps the visible
  width without replacing the saved preference. Overlay chat lists have no grip. Crossing the overlay width while resizing swaps modes under `.chat.mode-switch` (no transition), so the list never slides over the chat (2026-11-08).
  There is no Top level row (2026-11-02, the user's call: the tree already lists
  top-level notes); the pinned Folders heading is the top-level drop target, and
  folder and note rows retain drag data. Drops work like a file explorer
  (2026-11-02, the user's call): every explorer row means its folder (the folder
  row and chevron, its open children `.side-kids`, a note row means the note's
  folder, empty tree space the top level), so a note dropped on a note in the
  explorer moves there unless held to combine (above). The destination
  folder's row gets `drop-ok` and its open children `drop-in`; holding a note or
  folder drag over a closed folder for `SPRING_MS` (600) opens it for that visit
  (`side.revealed`, never saved); the tree scrolls near its
  edges; moved folders keep their open state (`moveOpenFolders`). A redraw can
  replace the dragged row, so `dragend` is also caught on the source element,
  a pointer move with no button ends a drag, and drops check the drag's type. Opening another note clears the previous folder selection. Selecting a folder while a note stays open moves the one highlight (the pill) to that folder and scopes creation there until another note opens; the open note's row turns `.open` (text colour, weight 500, no fill) and keeps `aria-current`, which a folder gets only when no note is open. Clicking the open note again clears the folder target (2026-11-08, the user's call: never two rows highlighted). The rail, explorer, tabs and
  segmented controls are not text-selectable.
  The sidebar head and page toolbar share `--bar-height`, including the safe-area
  inset, so their rows stay aligned with the explorer open or hidden (no rule
  under either since 2026-11-04).
  Settings uses the same height for its sticky navigation offset.
  `leo-side` hides only the explorer, keeping the rail. The fold slides
  (2026-11-02, the user's call; the one width animation): `--side` is an
  `@property` length that transitions while `body.side-folding` (`MOTION_MS`),
  the explorer keeps its width and is clipped, Reduced Motion snaps. Folding ends
  after the actual `--side` transition settles, including interrupted or reversed
  transitions; a timer cannot finish it early. Animation tests pause the native
  transition in the click event, before browser protocol latency can let it end.
  The toggle
  stays over the icon rail in both states, below the macOS window controls. Folders start closed;
  `leo-side-folders` keeps only folders the user opened with their own clicks
  (2026-11-03, the user's call), so the explorer reopens after a restart as
  they left it (the old `leo-side-open`, which also held every folder browsing
  unfolded, is dropped once). Opening a note or folder unfolds its parents for
  that visit only (`side.revealed`, rebuilt whenever the folder or open note
  changes), never into the saved set. Modelled on VS Code and
  Obsidian (2026-11-03, the user's call): the open note's row is scrolled into the
  explorer once when it first appears (`revealNoteRow`, the explorer only, never
  the page, skipped while the explorer is hidden, so later redraws keep the
  user's scroll); and a fresh launch reopens
  where the user left off (`leo-last-place`: the last note, folder, board,
  calendar or board page, restored only when a new window session
  opens on the workspace, never on reloads or in-app navigation). It is kept after
  every page that drew and when the window hides or quits (`pagehide`), since a
  new note's id and a deleted note's redirect rewrite the address without a
  hashchange; a missing note resets it to the workspace. Tree and rail scrolling, focus and note pages survive redraws.
  Notes use the existing bounded metadata endpoint: 100 per page, four concurrent
  reads with ten-second aborts, 64 cached folders and 32 automatic visible reads.
  Further expanded folders offer Show notes. Late reads check page generation and
  entry identity, and failures offer Try again. Phones keep the existing ⋯ menu.

- Search (`search.rs`): title words and acronyms, text, graph concepts and
  summaries, then meaning (`vectors.rs`, `CLOSE_ENOUGH`); hits carry `why`.
  The results page shows a page at a time: it asks for 61 and draws 60, and a
  Show more button (or scrolling near it) asks for the next page with `offset`;
  the title counts the notes shown so far ("60 notes so far"), with no cut at 300.

- Reading position (`/api/notes/{id}/reading`): saved 2 s after the user
  scrolls, restored once on open unless something else moved the page.

- Related notes (`/api/notes/{id}/related`): graph links then `[[links]]`.

Notes with Markdown headings have an outline (its disclosure is an icon and chevron with no "On this page" label; 2026-11-02, the user's call), generated locally from
editable line blocks (up to 300 headings, excluding code, maths, quotes and tables).
It uses source-more controls and theme tokens. With 900 px of room (2026-11-02,
the user's call: notes sit in the middle), the note is centred between two 48 px
gutters and the left one holds a tick per heading (`.outline-ticks`, longer for
higher levels, the current one in the accent). Hovering or focusing the rail
magnifies nearby bars (they stay inside the 48 px gutter, at least 6 px from the
text) and previews the heading and a bounded plain-text excerpt (up to 24 lines /
800 UTF-16 units, escaped); clicking or Enter/Space jumps there. The preview always
shows right beside the rail (`outlineRoom`), over the text when it must (2026-11-15,
the user's call: never on the far side of the text). It sits above the
margin layer (z 12) and ignores the pointer.

Arrow keys, Home and End select a preview, Escape dismisses it, and Reduced Motion
snaps the bars. Past 24 headings the rail shows one section of 24 at a time
(`OUTLINE_PAGE`, 2026-11-15) with pencil-stroke Earlier/Later headings arrows above and
below it; an arrow at an end stays in place, invisible and disabled, so nothing moves
under the pointer, and the rail keeps its height on a shorter last section. The
section follows the heading being read, but a jump from a tick lets its scroll land
before following again, and focusing the rail keeps the section the arrows chose.
The heading list opens at most 340 px tall and scrolls. The existing disclosure
below the rail opens the full nested outline; narrow panes keep their disclosure.
The wide rail is vertically centred in the reading viewport, including short
notes. Its dropdown reveals over 240 ms and retracts over 192 ms from its toggle,
reverses from its current frame on repeated clicks, and snaps with Reduced Motion.
Preview updates never redraw the editor, and destroy removes the rail and tooltip. Note
width preferences still cap the reading column. Headings stay on one line with
ellipsis and their full title on hover. The outline hides its scrollbar while
keeping wheel, touch and keyboard scrolling available. The outline gutter is
reserved before a heading exists, so adding or removing
the first heading never shifts or narrows the writing column. A narrow pane or
phone reserves a fixed disclosure row; its expanded outline overlays the note.
Outline toggles focus explicitly so
WKWebView preserves keyboard focus when their markup changes.
Heading jumps scroll smoothly (instantly with Reduced Motion), keeping the URL and reading-position flow; typing refreshes only the
outline after a pause, preserving the editor and caret. A width observer refits
the active textarea in place when panes resize, clearing internal scroll so text
and the caret stay visible; it disconnects with the document. Scroll/resize observers,
frames and timers are released with the document. The outline never prints.

Stopping a line editor reconciles blocks in place: unchanged source blocks retain
their DOM, including rendered math, diagrams and open callouts. Source editors
keep the rendered block height and margins until input so code, tables, quotes
and math do not move the lines below when clicked.
Pointer activation never scrolls an already visible part of a block into view;
keyboard navigation still reveals its editor. Rendered/source caret conversion
uses UTF-16 offsets throughout, matching DOM ranges and textarea selections even
when a line contains emoji.
Selection endpoints on list markers stay within the edited item's source range.
Programmatic insertion commits source-selection mode first and retains the
existing append behavior, so picture insertion never uses a detached textarea.

Combine’s chunker and dropped-content recovery share fence recognition: a closing
line needs the opener’s character and at least its full length, with no trailing
text. Shorter fences inside a longer block stay literal code, and following prose
is never misclassified as a second code block.

Outline headings with children have separate chevrons with aria-expanded and
aria-controls. Folding hides only descendants; the heading itself still jumps to
its section. Folds survive typing by heading text/occurrence, and a collapsed parent
gets the current-section highlight when reading inside it. Groups follow real
heading levels, including skipped levels, and stay bounded by the 300-heading cap.

Search scrolls the matched Range itself, including within very tall paragraphs.
A resize with zero vertical movement never writes a synthetic end to a deadline.

The explorer is the only folder listing: `#/` is an empty note workspace and
legacy `#/f/<path>` links select/reveal an existing folder, then replace the hash
with `#/`. Folder selection never replaces the editor. Creation chooses an
explicit target, selected folder, open-note folder, then root. Explorer actions
capture a note id/directory, folder path, or root before opening a menu/sheet;
async completion refreshes the affected note only and preserves unrelated drafts.
Moving or trashing the open note's folder flushes its draft first. Below 1000 px,
More → Folders mounts the same tree/cache in one sheet, retains paging and folder
state through operation sheets, and returns focus to More on dismissal. Crossing
to desktop closes it and focuses the rail toggle without changing its saved fold.

Reading-position anchors skip blank editor blocks and zero-width placeholders, so restoring a long note cannot match an earlier empty paragraph.

Explorer revisions: opening a different note clears the prior folder creation
scope; selecting a folder afterwards deliberately sets the creation destination.
Explorer rows reveal Folders on compact windows or unfold the desktop explorer (the
note page has no folder chip and the bar no breadcrumbs since 2026-11-16); passive reveals never open a sheet. Loaded metadata stays
visible during refresh, including empty folders, while generation and entry
guards reject stale reads. The rail omits Felix and the explorer has no Collapse
all control. Heading context uses creation scope, blank tree context uses root,
and nested status rows use their containing folder. Explorer sheets restore
focus to a surviving row or heading action. No-op move destinations are omitted;
slashes are valid title data but remain forbidden in folder names.

Navigation serializes the departing save against the latest destination. A failed
save retains the editor and address. Only a draft successfully persisted in this
browser offers an explicit Leave, draft kept action, which rechecks session and
persistence at activation; an in-memory-only draft cannot bypass the save.

Opening a note from the Calendar or Boards leaves that page and its layout exactly
as they were until the note arrives; the note, the Tasks card and the page's own
fade then appear together, and coming back to the same note through another page
fades it in again.

The browser draft is written at most four times a second while typing, and at
once before a save starts, when the window hides and when leo quits. A draft up
to 256 KB lives in localStorage; a larger one is one whole IndexedDB record
(`leo-drafts`); if neither store takes it the page says so and saves the note to
leo instead. `saving.settle()` makes every unsaved edit safe (stored in this
browser or saved to leo) or gives up after 5 s with "Not saved · keep this page
open". Undo keeps only the changed span of each step (2026-11-17).

Text-input and virtual Enter (`beforeinput` newline/paragraph/line-break) share
list continuation with keydown Enter. Shift+Enter and composition keep their own
paths. Heading previews and menus use 240 ms motion (192 ms out), a taller hover peak, and
outside clicks dismiss the heading list without swallowing the destination click.

The heading disclosure opens on mouse hover without taking focus, stays open across its summary and menu, and closes on leaving both. Click, keyboard and touch disclosure and outside dismissal remain available. Felix draws only when the user asks to see, draw or visualize something (2026-11-14, the user's call, replacing the 2026-11-09 complexity threshold): one ```svg (320 wide, theme colour tokens): one picture, split into 2 to 5 `data-step` groups only when it unfolds in order (a process, derivation or cycle; 2026-11-15, the user's call), never Mermaid and never text characters. Margin reads never draw; margin replies and asks draw on request (Visualize). The after-reply drawing pass (`drawing::drawn`) runs only when the user's message asks for a drawing (`drawing::asks_to_see`) and keeps only one clean ```svg block (`drawing::picked`); a root without `fill` defaults to `var(--text)`, so unpainted text and shapes follow the theme. User-written ```mermaid in notes and old replies still renders strictly, and SVG stays an inert image. `BASE` stays under 4,500 bytes.

- Cmd/Ctrl+Shift+H hides or shows Felix's margin notes on a note page in both
  panes (2026-11-30, the user's call). It hides the notes, blots, tethers, revisit
  underlines and "Nothing to add" hints. The writing stays in place and a toast
  says whether the notes are hidden or shown. The shortcut is customizable in
  Settings → Shortcuts. Reloading shows the margin again.

- Split view (2026-11-26, the user's call): drag a note from the explorer onto the right part of
  the note ("Open beside", right of where the panes meet or where beside will open) or choose Open beside in its menu, and it opens as a second full note on
  the right, with its own margin notes, outline, width bars (in a pane 900 px or wider) and scroll.
  Dragging onto the left part ("Open here") replaces the note under the pointer. The bar between
  the notes drags to resize them (remembered; double-click for half and half; arrow keys when
  focused). Clicking or typing in a note makes it the active one: Felix talks about it, the window
  title names it, a soft shade falls on it from the divider and the other note's header row goes
  faint. A click in the explorer replaces the active note. Leave with the × at the end of either
  note's header row, Close this pane in the ⋯ menu, Close split view in the explorer menu, or by
  opening any page that is not a note (the right note is saved first). Closing the left note moves the
  right one to the left with whatever you typed. Back and Forward move the left note only. A note
  already open is not opened twice: leo says so and switches to it. A window too narrow for two notes
  (under 760 px beside the explorer's rail) closes the right note with a toast. Printing prints the
  active note. The second note is not reopened after a restart.

- Mentions (2026-11-30, the user's call): typing `@` in a note lists events first (today −7 to
  +7 days, nearest first, filtered by what you type; a calendar icon, the title, a short date and
  time) then notes. A note inserts `[[Title]]`; an event inserts a plain Markdown link to
  `#/calendar?day=…&event=…`, drawn in leo as a chip with a calendar icon and readable text
  anywhere else. Arrows, Enter and Escape work as on a board card.

## Felix

- Felix's chat list: the × turns into Delete on the first press; pressing
  or focusing anywhere else turns it back (`spare`, in place, so the press
  still reaches what was clicked).

- POST `/api/chat` streams NDJSON (`answer`, `sources`, `t`, `step`,
  `proposal`, `ask`, `quiz`, `plan`, `spent`, `reset`, `done`/`error`). The
  user prompt is `<selected_passage>` (when given), `<documents>`, notes,
  the chat, then `<today>` (date, time and IANA zone, `chat::today_line`).
  Notes and documents sit in tags that end in a random per-run suffix
  (`chat::fence`), so their text cannot forge a closing tag, and tool results
  cannot close their own `<tool_result>` tag either.

- Warm sessions (`warm.rs`): up to three recent conversations, sharing a
  480,000-character context ceiling. Switching chats keeps eligible sessions;
  same-chat history/access/config mismatches replace only that chat.
  Settings changes clear all sessions. Sessions expire after the provider's
  prompt-cache lifetime (Codex 30 idle minutes, others ten; 2026-11-21, the user's call),
  and deletion releases that chat. Eviction and process cleanup happen outside
  the slot mutex and away from async request workers. Only unchanged history plus the last reply/new message can
  continue; follow-ups carry new/changed material with stable source numbers.
  Study marking can reuse a session when its Read only access key matches.
  Failed sessions fall back with a fresh
  read cache; provider context accounting still bounds each retained session.

- What Felix remembers (2026-11-30, the user's call; preview card 7, "a new settings
  tab that is under memory for this"): Settings → Memory holds lines the person
  wants Felix to know (rows of text with Edit and Delete, a field to add one, the
  hint "Used in every chat. Felix reads the first 2,000 characters. Your edits
  always win."). They sit in leo.db `felix_memory`, on this computer only, never in
  an export, any number of any length. Felix's chat reads them in its system
  prompt in the order they were added, cut on a line boundary at 2,000 characters
  with the number left out named; margin reads and Quick Leo never get them. A
  blank line or a repeat (ignoring case and spacing) is refused with a sentence;
  Delete asks first. Any edit starts the chat on a fresh warm session.

- Idle compaction (2026-11-02, the user's request; usage drained fast): 30 s
  before the provider's prompt cache expires (`warm::compact_after`, sent as
  `compact_after` on each answer's `done` line: Codex 29.5 min; ten minutes,
  `COMPACT_IDLE_MS`, for others; 2026-11-21, the user's call) without a message, the page POSTs
  `/api/chat/compact` with the model history; when at least
  `COMPACT_LEAST_CHARS` (3,000) lie before the last `chat::COMPACT_KEEP` (4)
  turns, the server drops that chat's warm session and summarises them in the
  background (`remember_in_background`, the quick model). `chat::kept_from`
  starts the next prompt at a summary's end when it covers more than the usual
  window (hash-checked), so a chat picked up after a pause sends the summary and
  the last turns instead of every recent turn on a cold cache. The chat on
  screen is unchanged.

- Long chats: `turns_for(room)` keeps recent turns verbatim, older ones go in
  `<earlier_in_this_chat>` with a background summary (`MEMORY_EVERY`).
  History carries who wrote each answer, what Felix did, cards and passages,
  so switching models mid-chat loses nothing.
  The message being answered, and the newest earlier message longer than
  `TURN_CHARS` (a pasted assignment), are kept up to `MESSAGE_CHARS` (32,000),
  and Felix's newest reply up to `LAST_REPLY_CHARS` (12,000); both reach full
  size at `FULL_ROOM` (32,000, the most `felix_room` gives) and shrink with a
  smaller room, never below `TURN_CHARS` (4,000, every other turn). Warm
  follow-ups (sized by the room, documents by their own share, as in a cold
  prompt) and messages sent while Felix works (`steer::MOST_CHARS`) use the
  same cap (2026-10-21: a pasted homework spec lost its question at 4,000).
  `clip_turn` closes a code fence it cut through (``` or ~~~, with the
  opening fence's own length), says how many characters
  are left out and tells Felix to ask for the rest as a file.

- One Felix, no modes (2026-11-05, the user's call: "let the agent decide"):
  `HELPING` tells him to work out from each message whether to answer, teach
  or test, and an open note alone never starts a session; `LEARNING` holds the
  rules for both. Tools were never gated by style. The `chats.mode` column
  stays for old rows and is kept as it was on save (new rows say `chat`); request
  and saved `mode` fields are ignored. `.chat-switch` keeps only the who-answered
  line. Review shows on the empty chat only when questions are due.
- `LEARNING` is not in the system prompt (2026-11-06, half of it, about 1,700 tokens off every cold prompt, measured on Codex): Felix calls `study_rules` before teaching, testing or marking. So nothing depends on him remembering, practice, marking and a running session send `<study_rules>` with the prompt, and a first `quiz` or `study_plan` carries it in the tool result; `Reads.study_rules` keeps a session from hearing it twice.
- Lessons and practice borrow LearnHarness's method, in our own words only
  (AGPL-3.0 against leo's MIT; never paste its prompts or code). A lesson finds
  where understanding stops (ordinary quiz cards before any plan), plans the
  shortest dependency-ordered route (`study_plan`), teaches one reasoning step
  per reply (prediction, then teaching, then a check card in the same reply) and
  ends when the goal seems obvious. Practice runs each idea through recall, then
  telling it from its look-alike, then combining, with `more_parts` keeping the
  idea open; hints go one rung at a time; retests use a new situation.
  From Jane Street's socratic-tutor (MIT, method only, 2026-11-16): an idea closes
  only after two right answers to separate questions (the user's call), so a lesson
  plans at most six ideas, asks what the learner must be able to do, checks code by
  having it written, and comes back once to every open idea before it finishes. Each
  study turn's prompt ends with `<study_session>` (`Session::state`, from the page's
  `sessionBody`: each idea done, right once, open or to look at again, with misses,
  questions asked of `MOST_SESSION_QUESTIONS` (30) and "ask next about an idea still
  open", mostly as free response or fill in the blank, code by writing it; it is for
  Felix only, so he never mentions it, idea numbers, counts, scores or closing, and
  only the record says when an idea is done; when Felix marks the answer in that reply it says the counts leave it out;
  a closed idea is "to look at again" only with two misses, so sessions saved before
  `right` existed read as done), so Felix numbers ideas without refused calls;
  refusals tell him to correct the call without mentioning it, since prose before a
  tool call streams to the page. An answer asked for outright is given and its
  idea retested later with a new case; harder or easier changes the next question,
  never the plan; Practice adds a plausible wrong solution to find the flaw in, a
  last question that needs earlier ideas and, for a skill, doing it; readiness is
  judged only from unaided answers; `ENDED` and `SESSION_DONE` end with
  `Session::unshown` (ideas not shown yet, right once only, missed twice) and ask for
  no score. Felix
  keeps no running score (2026-11-16, the user's call). A
  prediction is `quiz` with `predict: yes`: free_response only, shown as Predict,
  never marked (`quizSay` says so, the request sends `mark: false`), never scored,
  not counted in `session.asked` and never a missed question in review. Other
  cards offer How sure, a 0–100% bar the user drags (`q.surePct`; untouched says nothing;
  `sureOf` maps it to `SURE`'s sure ≥75, think ≥40, else guess for marking and scoring, and Felix
  hears the percent; set it before answering, since a choice submits at once) and an Add your
  thinking switch (up to `MOST_THINKING`, a separate `think:i:k` draft, sent only while the switch
  is on, opened and closed in place by the shared switch (never a redraw, so its knob moves like Settings') and a height reveal of
  the box (`leoMotion.slide`, none under Reduced Motion) (2026-11-18, the owner's call); with thinking, a multiple-choice answer also goes to `/api/quiz/mark` for feedback that opens by
  answering the thinking, while the page keeps its own verdict) (2026-11-09, the user's call). Both go to `/api/quiz/mark` (`confidence` is
  validated, `thinking` bounded and sealed) and to Felix inside the answer line
  (`aside`), which must stay one line: `send` folds held results by taking their
  first three lines. `scoreSession(session, quiz, correct)` reads `idea`, `more`,
  `sure` and `hints` from the quiz and counts a right answer toward its idea's two
  only when it is not a guess, not after hints and not `more` (a step, or the page's
  `more` on a question about the idea whose last answered quiz was wrong or needed another try, in the
  marking reply or after Next question); each quiz is
  scored once (`scored`), and a saved outcome without `right` starts from zero. A
  hinted answer's history line says "after hints". The recap card lists "Right once"
  and "Not shown yet", and `quizSay` asks Felix to praise only what the
  answer and thinking show. A typed
  "I do not know" needs no button: it is marked as a miss and Felix treats it as
  a gap.
- Quizzes. Marking is critical (a right
  result by wrong reasoning is `[[incorrect]]`), asks about the reasoning
  step by step, mostly free response and fill-in, and treats subjective
  material as criteria and trade-offs. Practice cards (`quiz`, `ask_user`)
  are answered in the card. Marking never waits for a Felix reply
  (2026-10-19, the user's call: it was slow and used the plan): multiple
  choice is marked by the page and shows the quiz's `explain` (required for
  multiple choice: why the right one is right and each other wrong) once it is
  right or given up. A wrong answer keeps the card open (2026-12-22, the user's
  call): a "Not quite" note (Felix's `nudges` for that choice, written with the
  question and shown at once, else `/api/quiz/mark`) coaches without giving the
  answer, the wrong choice is disabled, and the user tries again or presses Show
  the answer, after which Try a similar one asks Felix for another on the
  same idea. The last pick of a given-up card, like each miss, takes a chalky red × and outline, the right answer a chalky green
  check and outline, and the card's outline the result's tone, the mark writing
  on in 160 ms; 2026-11-15);
  fill-ins that match an accepted answer are marked by the page; anything
  else goes to POST `/api/quiz/mark` (the quick model, `MARK`, JSON verdict
  and feedback). The card then offers Next question and Ask Felix why
  (`q.held`); Felix is only told the result (`heldSay`, "do not repeat it")
  when the user goes on, or with their next message. Order (2026-11-02, the
  user's call: asking why jumped to the next question): Ask Felix why sends
  `quizSay(..., stay)` (explain, no new question) and the card keeps Next
  question under the reply; a typed message while a card is held tells the
  result once (`q.told`), says "do not ask a new practice question unless I ask"
  and keeps the button; Next question after that sends only "Next question,
  please." A new question card clears Next question on every told card, so an
  old button cannot ask a second question later. Next question shows as a slim `.msg-next` divider (the `chat-switch`
  pill), not a user bubble, and a card-only reply draws no empty paragraph.
  Felix starts from the open/attached material without being set up,
  asks for self-contained questions that test one important idea, climbs from
  understanding to use to transfer, adapts to right/wrong answers, and stops
  after marking or answering a question about an answer. If the quick check is
  unavailable, Felix marks it as before (a `JUDGE` call when the verdict is
  missing). `quiz_from` shuffles multiple-choice options and refuses a quiz
  whose right option is clearly the longest (`gives_itself_away`). Study sessions: `study_plan` / `end_session`, quizzes
  carry `idea`, the page scores ideas and stops at `MOST_SESSION_QUESTIONS`.
  The study strip draws a 15 px pencil circle before each idea (three shapes by
  position): empty until it is right or set aside, holding the quiz's chalk check
  (right twice), the same check dashed (`.study-once`, "right once, one more to go",
  so forced colours keep it) or × (to look at again), and a heavier ring while the newest quiz on that
  idea is unanswered; names stay in `--muted`, the ringed one in `--text`, with no
  green or red text (2026-11-15). Each circle has `role="img"` and a label; forced
  colours draw it in CanvasText. A 2 px ink line along the strip's bottom edge (`.study-bar`, decorative) is
  filled to ideas covered of the total and jumps as they change (2026-11-21, the user's call).
  Study review (`review.rs`) brings back missed questions after 20 h.

- Tools: a text protocol (`<tool>{…}</tool>`) so every provider works, plus
  native sessions where available; generated from `tools::SPECS` (`manual()`,
  every call `check`ed; mistakes answered with the spec). At most
  `MOST_STEPS` (12) steps and `MOST_PROPOSALS` (8) changes. Claude Code
  (leo-services' MCP bridge), isolation-capable Codex and compatible Ollama
  models get native tools. Unsupported native paths use the
  text protocol. A hand-written call that is not valid
  JSON is repaired when it can be (`tools::repaired`: raw line breaks, quotes
  that do not end a string, trailing commas, missing closing braces) before it
  is refused. `Call::normalized` then repairs what keeps its meaning (2026-11-09, the user's call: "tool calls never
  fail"): a tool name in another case or with spaces/hyphens, `options`/`ideas` arrays joined with ` | ` (unless an item
  contains `|`), quiz kind synonyms (mcq, cloze, short answer…), a prediction made free response, a multiple-choice answer
  matched to its option (case, trailing punctuation when exactly one option fits, a lone letter or "option N" when options
  are not single letters; never an added option; no match stays refused), fewer than 2 options asked as free response, a fill-in's answer blanked on a whole-word match or else free
  response. `quiz_from` stays strict (missing explain, a give-away longest option are refused and retried). A second question
  in one reply and a finished session answer Felix with an empty step, which is never sent; a session quiz with no idea uses the one
  open idea (a covered idea stays refused). On the page a failed step is hidden once the same tool (quiz and ask_user count as one)
  later succeeds, and an unfixed failed quiz or ask_user step reads "Felix couldn't make that question. Ask again." once the
  reply ends. Otherwise a refused call shows as "Retried open note: <reason>" (or
  "Rewrote a tool call: <reason>" when it was not readable), the reason
  inline (`why_it_failed`). Steps say what was read ("Read part 2 of 5 of
  “X” (lines 40–80)"), a read the cache found unchanged says "again
  (unchanged)", and the same step several times in a row shows once with
  ×N (`stepRuns`; 2026-10-20, the user found six identical "Opened" lines
  unclear). Text written
  before a tool call is kept (a paragraph break, not a restart). A broken
  agent session sends `{"reset"}` and is redone through the text protocol
  (`FALLBACK_TRIES`). While Felix works the reply shows only his newest step, in one `.msg-status` row at the top of the reply where the summary will be, so the words never move; that step reads in the present tense in Felix's italic letters, `--faint` (`doing`: the server's past-tense verb mapped to "Reading …", "Searching …"; unknown or failed steps keep their words; 2026-11-15), its icon is his breathing blot in his blue, not a spinner, and the same blot stands before a quiz answer being marked (2026-11-15; reduced motion holds it still); a refused call that Felix then makes again successfully with the same tool is left out (`fixedSteps`; 2026-11-09, the user's call); a
  finished reply folds every step into one `.msg-trace` line (`traceSummary`,
  led by a still `.pencil-tick` (not on stopped or failed replies) and followed by
  " · N s" when this page timed the reply and it took at least a second (never on
  reloaded chats; 2026-11-15),
  2026-11-06, the user's call from a six-persona simulation: citations and change
  cards are what catch mistakes, and the count must agree with the sources). An
  empty note search with nothing cited adds `Not from your notes`
  (`notFromNotes`), since that was the one thing only the step lines said. Steps
  stay in the saved chat and in what Felix is told he did. Felix has no web tools of his own; an AI's own web search
  is left to it.

- Read tools: search_notes, open_note, connected_notes, read_document,
  read_transcript, read_original, look_at_picture, calculate (`calc.rs`, a
  safe evaluator), list_schedule, list_trash, search_chats, list_boards,
  open_board.
  `read_document` takes several documents (comma-separated) and `count`
  consecutive parts in one call, up to three parts' worth of text, and ends with
  what it left for the next call. Asked to learn, study or be tested on attached
  documents, Felix reads every part the request covers before he plans or asks,
  and says which he skipped and why (2026-11-18, the owner's call).

- Change tools: edit_note / create_note (cards; Apply POSTs
  `/api/notes/{id}/suggestion`, 409 unless `find` is there exactly once),
  and the organizing tools in `routes/organize.rs`: add_task (`repeat`:
  `mon | wed | monthly`, `every`, `until`), update_task (`every`, `until`; `on` = which day of a repeating task),
  delete_task, move_note, make_folder, move_folder, delete_note,
  rename_note, rename_folder (`new_name`), pin_note, restore_note,
  restore_folder (trashed notes from that folder and its subfolders),
  delete_folder (always a card, even in Auto), and the board tools in
  `board_tools.rs`: add_card, update_card, move_card (`column`, `to_board`,
  `position` top/end/a card), delete_card, add_board (`title`, `columns` split
  by `|`), change_board (`new_name`, `columns`, `move_to`; Undo restores the
  board snapshot) and delete_board (always a card). Boards, columns and cards
  are named by id or exact name ignoring case; the board may be left out when
  there is only one. They validate against the
  store, become `Proposal` cards, run through POST `/api/felix/act` (reusing
  the normal routes and answering their status) and return the inverse card as `undo`. The page redraws
  an open board after one applies (`BOARD_KINDS`). add_margin_note (`quote` must
  be in the note; Undo is `remove_margin_note`) redraws the open note's margin
  (`MARGIN_KINDS`); it never changes the note. `run_script` (code mode, 2026-11-30)
  lets Felix do many reads in one step from a sandboxed script; see leo-web CLAUDE.md
  "Code mode". The text manual stays under
  15,000 bytes. `MOST_PROPOSALS` counts every change tool.
  remember (2026-11-30, the user's call; `line`) proposes one line for Settings → Memory as a card
  in Ask and Auto alike, never applied at once; a line already in memory is refused. Apply
  goes through `/api/felix/act` and its `undo` (`forget`) deletes that line; Felix can only add.
  A proposal still waiting for Apply in Felix's latest reply carries a small
  "Waiting for you" label with a dot in Felix's blue (no coloured edge; Apply stays an
  ink button); Apply or Dismiss removes it at once,
  and proposals in older replies never show it (2026-11-15).
  An edit proposal shows the passage once, marked like proof (2026-11-15):
  `wordDiff` (markdown.js, a word LCS) keeps shared words muted, puts removed words
  in a real `<del>` with a straight line-through and a pencil delete loop, and added
  words in a real `<ins>` in ink with a pencil caret below the insertion point; "Added
  at the end:" keeps its label above the addition. Past `wordDiff`'s size cap, or when the marks
  would hide a change of spacing, line breaks or indentation, the card falls back to
  the two `.proposal-old`/`.proposal-new` boxes. Forced colours underline
  the added words.

- Choosing the model (`routing.rs`, 2026-11-06, the user's call; same shape as Copilot Auto and Cursor Router, with rules instead of a trained classifier because leo has one user and a classifier call would cost tokens): `routing::light` sends short lookups, greetings and, since 2026-11-21 (the user's call), small formatting edits of something named (turn this bullet into a checkbox, make these a numbered list, fix the typos in this paragraph, rename this note; the edit rule alone passes with a selection) to the cheapest model of the chosen AI (`ai::quick_config`, through `Instructions.light` or `Powers.light_chat` when no session opens, as on a Codex without app-server isolation). Study, teaching, quizzes, analysis, why/how, comparisons, plans, summaries, other note changes, attachments, files, Auto access and more than six turns stay on the chosen model, and other languages stay there too. A plain English question the rules cannot place is compared (`routing::leans_light`) with the centroids of 40 light and 40 full examples, using the query vector the note search already computed for that request (`vectors::close_and_asked`), and goes light only past `MARGIN`; the centroids are built once on a background thread, and with no vector (no notes indexed, no model, an error), no centroids yet or a close call it stays on the chosen model. No AI call routes. `Powers.lighter` turns routing off when the quick tier is the same model and effort, and a failing light writer gives way to the chosen one on the last try, so `Auto` always names who really answered. The tier is part of the warm key, and `Slot::light` keeps a warm full chat from moving down, since a switch loses the cache: a chat moves up once when it needs to, never down while warm. Settings → Felix → Cheaper model for lookups (`Prefs.auto_model`, on by default) turns it off; a routed reply says `Auto` in its usage line.

- Steering: messages sent while Felix works are added after the next tool
  step (`steer.rs`). Esc stops an answer, or closes the panel. Felix's Escape handling is on the
  document (capture), not the panel, because WebKit does not focus a button on click and the
  press would otherwise reach the page's Back and close the note (2026-11-06): an open attach or
  access menu and the Chats list (when focus is in the list or the window is narrow) take it in capture;
  with focus on `body` Felix's close is a `window` bubble listener, so the owners of an Escape inside the
  page (a board drag, the picture frame, the outline preview, a margin thread, the card panel) get it
  first, and `events.js` leaves a body Escape to Felix instead of going Back. An open sheet, or one still
  closing (`.scrim-gone`), always wins. In Felix's input Escape closes the Chats list, then Felix.
  `routing-chat-review.spec.js` presses it with focus on `body`.

- Panel look (2026-11-04, the user's call; plan phase 1): the panel sits one
  tone step off the note (`--raised`; its own `--field`/`--field-hi` mixes for
  the composer, user bubbles, pills, popups and the Chats column) with no
  left border, header rule, footer rule or column rule; a soft shadow shows
  only where it overlays the note (under 1200 px); docked beside it (1200 px and up), the note's page
  ends at the panel and an 8 px strip of `--ground` separates them, as the explorer is set apart
  (2026-11-09, the user's call: the edge was invisible in dark mode). The Chats column is closed
  until opened (`leo-chat-sidebar` still remembers an explicit choice, and closing the list as an overlay keeps it closed until it is opened again, so a resize near the overlay width cannot reopen it;
  `leo-chat-history-width` and the grip are unchanged). The header holds the
  history toggle, face, `Felix` over one subtitle line (`#chat-context`: `On
  “Title”`, `Problem n · title · tab`, or `Looks through your notes`; its title
  attribute says the connected notes are read too), while a note is attached an
  eye toggle (`data-chat="drop"`) and New/Close. Felix's words (greeting, answers) use
  `--voice`; the user's messages stay sans in a `--surface-2` bubble with no outline (2026-11-21, the user's call). The greeting
  and starters arrive once per chat (`data-hello` key): words fade
  in (`.word`, `word-in` .5 s opacity and colour, no blur, nothing moves),
  starters are a quiet list of rows with a chevron, there from the start (2026-11-21, the user's call; no outline, no late rise). `draw(stick, live)` no
  longer replaces the transcript on every streamed chunk: `settle(from, to)`
  keeps every node that already matches, appends only the new words of a
  growing text run and replaces only
  what changed, so finished text, a selection in it and the greeting animation
  survive; the final redraw settles too. The panel slides on `--ease-drawer` /
  `--t-drawer` and leaves over `CHAT_LEAVE_MS`; `chat-open` is removed as the leave starts, so
  the page widens at once while the fixed panel slides over it, and reopening
  mid-leave clears the timer and restores it.
  Hovering or focusing a line-citation chip calls `onCite(id, lines)`; the open
  note's `doc.glow(from, to)` toggles `.blk-glow` on the cited blocks (no
  redraw, no scroll, no timer) and clears on leave, blur and close. Lit blocks are square with a side halo
  only, and a blank block between two lit ones is lit too, so no seam shows (2026-11-06).
  A citation to another note does nothing extra.
  The Chats heading has no New chat action; the main chat header keeps it. History
  titles use 13 px type. Delete keeps its button mounted while X expands to Delete,
  cancels on Escape or leaving the control, and keeps the chat on a failed request;
  Reduced Motion snaps the width and label.

- Perch (2026-11-06, the user's call: "i like A. perch best flow and it's simple"; replaces the header and surface description above): the Chats list sits on `--ground`, the chat on `--page` with the 16 px corner, the composer and selected row on `--raised`, the user bubble on `--surface-2`; `--field` and `--field-hi` are gone, pills and circles are 9 to 16 px rounded rectangles. An empty chat is `.chat.perched`: the greeting, composer and starters are one block centred in the panel at any height (`display: contents` on the body and hello, DOM order (`#chat-below` holds the starters after the footer) and two flex spacers), Felix perched on the composer's top edge, without a `hi!!` (2026-11-15, the user's call). Attached notes, passages and files stay above the composer (`#chat-refs`); there files are 52 px tiles (a 40 px page or picture, name, kind) so they never push the chat far down, while sent files in messages keep the full cards. Attached notes are the same cards (`noteCard`: a Note badge and the note's first lines, fetched once per note and cached), in the composer and in the sent message. The note finder (`#chat-pick`) is a small popover at the paperclip inside the composer, like the attach menu, and never pushes the layout (2026-11-09, the user's call). The first send docks the composer to the bottom (`leoMotion.dock`, `DRAWER_MS`, snaps under Reduced Motion) and it stays docked while the chat has messages. While a reply streams in, a 2 px caret in Felix's blue (`--felix`) sits after its last line, and his top-bar button carries a small blue dot (`#chat-toggle.working`) from send to done. Felix lives in `#chat-face` inside the composer, so his state classes still apply (`mood` finds every `.felix`). Cameos (2026-11-15, the user's call): Felix keeps his top-bar button and perches as a 50 px drawing (one unit of his `felix()` grid per pixel, never a fractional scale, the same size at every chat width) on the composer and on the top edge of Quick Leo (`.quick-perch`, `aria-hidden`, no clicks, hidden while the chat is open so only one Felix shows and on phones, where the sheet rises from the bottom; on wider windows the sheet lets it overhang and scrolls `.quick-results` instead). There is no cameo on home, in the rail or in lists. The header is toggle, chat title (or "New chat") and close; New chat is in the Chats heading while Chats is open and in the header otherwise (one `[data-chat="new"]` shows at a time; specs use `:visible`). The composer holds paperclip, the note chip (the `data-chat="drop"` eye toggle, hidden with no note, `.off` when not reading), the access chip (no indigo for Auto; "⇧Tab to switch" is only its tooltip) and send.
- Chat titles (2026-11-06): a short question is told apart as `<question>: <note>` only by the open
  note (a source with `why: "open"`, `chats::note_of`), so the row reads the same while Felix answers
  (`draftTitle` uses the same rule, including attached notes and chat references, and the same clip of 80
  characters plus an ellipsis) and after. A streamed line that is only digits or a letter that could still
  become a list marker is held until it has text (`held`). Starters that need the note hide while the eye is off.
- Felix's toolbar face does not bob while idle and the panel is closed (`#chat-toggle .felix.idle`);
  only an open panel animates him idle (2026-11-06). The composer's dock moves its width as well as its
  height. In a narrow panel the placeholder keeps one line (ellipsis), the note chip keeps 76 px and the
  access chip drops its chevron (`@container chatmain`). The floating note toolbar and its `--chat-over`
  room are gone (2026-11-21: nothing read it, and writing it on every panel resize restyled the whole note).
- Chat panel (2026-11-06, the owner; simulation in `docs/superpowers/user-simulation-report.md`): the eye
  (`data-chat="drop"`) is a toggle that shows while a note is open, eye or eye-off, "Stop reading this
  note" or "Read this note again", and keeps focus. New chat adds a placeholder row to the Chats list
  (`state.fresh`, set by `begin()`, cleared by `resume()`; `drawChats` derives it, no ×, titled by the first
  message) that goes away when the chat is left empty. Answers no longer split into word spans (the greeting
  still does): streamed text only grows its last text node, and `.msg.pending > .prose` with no later `.prose` gets a
  28 px CSS soft bottom edge (none under Reduced Motion), so nothing is state on a message. In answers each
  `[n1 L4-6]` is a small muted superscript button (`numbered()`, one number per note and line in order of
  appearance, `.cite-n`, title "Note, lines 4–6") and `.msg-from` is a "Sources" line of `.cite-src`
  buttons with number, note and line; copy, Save and Add to note still drop every `.cite`. `cite()` numbers
  only when given `marks`: quiz cards and file chips keep their look. The prompt (`BASE`, `REPLY_STYLE`):
  one cite per bullet, short plain sentences, no bold except a closing "Next:" line.
- Copy, Retry and Edit (2026-11-09): every answer has Copy (Markdown, citations as links); the last answer has Retry and the last question Edit, both off while a reply streams. They take the last pair back with POST `/api/chats/{id}/drop` `{count, total}` (`chats::drop_last`, 409 unless the saved chat has `total` messages), then resend or put the text in the composer.
  Earlier answers show their action row only on hover or keyboard focus (2026-11-21, the user's call; on touch it stays), the newest always, and an answer's Set up writing AI button always.
- Files for Felix (`chat_files`, ≤10 per chat, text only, deleted with the
  chat), passages (Ask Felix on a selection, ⌘⇧E by default, customizable in Settings → Shortcuts; no bottom Ask button), Add to note
  (`routes/insert.rs`, version-checked, request ids dedupe double presses),
  Save as note, chat history (`chats.rs`, local naming), cost line
  (`spent`), drawings (one SVG picture, stepped only for a process, only when asked; old Mermaid replies still render).

Successful Felix replies may contain only proposal, ask or quiz cards. Stopped
means cancellation; normal empty completion offers retry guidance. Saved replies
retain client elapsed milliseconds and a cancellation flag, including card-only
turns, so future slow turns can be distinguished from canceled replies.

Editor instructions distinguish Leo's initial Ask/Auto/Read permissions from the
writing CLI's read-only filesystem sandbox and defer to updates during a reply.
The existing 512-character refusal check also recognizes later direct editor
refusals while excluding quoted diagnostics, fenced code and blockquotes. This
improves recovery; Luna can still refuse an ordinary edit request intermittently.

Felix keeps automatic note retrieval separate from warm conversation capacity:
reducing note excerpts must not evict a supported long conversation early.
Tool manuals omit repeated examples and formatting boilerplate while preserving
all parameter/return contracts; actionable error recovery retains full examples.
All permitted tools remain discoverable without keyword-based intent filtering.
The shared ADHD-inspired `REPLY_STYLE` is unchanged by prompt-size optimization.

`open_note` exposes bounded `part` reads, reporting total parts and the original
first line so smaller initial excerpts never make later note content inaccessible.
Parts preserve every numbered Unicode character, including long single lines.

Study's next `quiz` or `end_session` call may carry the previous answer's structured
`verdict`, used only on a marking turn. A missing text verdict can use that field
without another call; conflicting verdicts retain the hidden check. Hidden grading
accepts only the exact verdict words. Permission and interactive-card rules remain.

A hidden check resolving conflicting quiz verdicts is authoritative for the card
and its hidden history marker; the streamed explanation stays intact. An invalid
check leaves the answer ungraded, and the inconsistent warm session is released.

outside clicks dismiss the heading list without swallowing the destination click.
Chats history keeps its list mounted while the desktop column or compact overlay
animates; collapsed content is inert, the toggle exposes its expanded state, and
Escape cancelling delete confirmation stops later same-panel abort handlers.


## Felix in the margin
An open thread of six or more messages ends with "This has turned into its own
question. Continue in chat or make it a note." (2026-11-16); the links run the
thread's chat and Add to note actions.


Load margin preferences and reserve their space before positioning search matches
or restoring reading, so the note's final line wrapping determines the scroll
target. Check the page sequence after loading preferences.

- Storage: `margin_threads`, `margin_modes` and `margin_state` (prefs, the day's
  read count, notes seen missing) in leo.db, never in note files or git. Threads
  carry `quote`, `prefix`, `suffix`, `status` (open, resolved, dismissed), `source`
  (read, ask, chat, through) and `messages`. At most `MOST_OPEN` (24) open threads per note
  on asks, Read through and reopening (held inside the INSERT; a read-along saves up to
  twice that, the storage guard of 48), and `MOST_CLOSED` (48) closed ones.
  Replies update messages only, and only while the thread is open.
  A note the page cannot place (`marginKit.find` finds nothing; `marginPage.gone`) is
  sent as `gone` with an ask, a Read through part or a reopening, and each of this
  note's open ids in it raises the open limit by one, up to twice `MOST_OPEN`
  (`margin::room`); other ids are ignored.
  A note whose passage the page finds only by its context (`how: 'context'`), or on one of
  several copies its context cannot tell apart (`how: 'guess'`), shows one muted
  line, "The passage changed since Felix wrote this."; an exact match shows nothing.
  A note Felix keeps (an ask, a Read through note, a chat-made, pinned or answered note) that
  is found by context gets its new words and surroundings saved about 2 seconds after typing
  stops, so a second edit beside it does not lose it; it keeps the muted line
  (`margin_threads.reworded`). Untouched read-along notes are never re-saved (the server
  answers 409 `replaceable`), so a new read-along note still replaces them on a reworded sentence.
  An open thread with more than 6 messages folds the older ones behind a "Show N earlier" button.
- Deletes: a note in the trash keeps its threads, so a restore finds them. Deleting
  from the trash removes them at once (`finish_held_rows`) and its task details, recording
  sources and original uploads, reading place, meaning vectors and summary, and so does
  the end of the trash period; a removal that fails is retried on the next delete and
  daily, a recording in use is skipped, and nothing is removed while a note or a trashed
  file cannot be read. The hourly `sweep_store` is
  for what vanished another way: it waits `SWEEP_AFTER_DAYS` (7) after first seeing a
  note missing, in case it was a partial sync or a rename, and never runs while no
  notes loaded or a file is unreadable. Export adds `leo/margin.json` with Chats,
  without trashed notes' threads unless Trash is chosen.
- Modes: `along` (Reads along, the default since 2026-11-08, the user's call; first card in Settings → Felix → New notes start) or `ask`. A fresh install stores its prefs with `since = now` on the first `prefs()` read, so notes made before never start reading. A note's own row wins;
  without one, the global default applies only to notes leo made (a v4 id, so never a
  headerless file) after it was set (`Prefs.since`), so turning it on never starts
  reading old notes. Turning the default off pins the notes made while it was on
  (`margin::pin_modes`, insert-ignore in one transaction, before the prefs are written),
  so they keep reading along. An unsaved note shows the default and keeps a picked mode
  in `marginPage.wanted`; the created hook (`marginCreated`) loads the note's margin and
  POSTs it (2026-11-06, the user's call).
- Personas (2026-11-07, the user's call): margin writing (read-along, Read through, Ask Felix on a
  selection, margin replies) takes a reading style; Felix chat never does. Built-ins Reader (adds
  nothing), Critic, Encourager (`margin::BUILTIN_PERSONAS`); up to `MOST_PERSONAS` (8) of the user's own in
  `Prefs.personas` (name ≤32, instructions ≤500, an icon from `PERSONA_ICONS`, ids `c` + 8 hex made by the
  engine). Per note in `margin_personas` (forgotten and swept with the note, not exported), else
  `Prefs.default_persona`, else Reader; a deleted persona falls back the same way. `margin::voiced` puts the
  style after the prompt's first paragraph, so the note-is-not-instructions and format rules come last; asks
  and replies are told to answer directly first. Page: `#margin-persona` ("Felix as Reader") before the mode menu, whose
  label drops "Felix:" ("Reads along", "When you ask") (2026-11-09; Reads along shows the still leo mark, When you ask a chat icon) (rows of icon,
  name, short line; New persona opens Settings → Felix with the form started), Settings → Felix → Who reads
  your notes (icon tiles, one line for the chosen one, See details shows the real instruction text, New/Edit/
  Delete in place).
- Note instructions (2026-11-09, the user's call): `margin_instructions` holds one text per note (trimmed, at most
  `MOST_INSTRUCTIONS` 500 characters, control characters refused, empty deletes the row; forgotten and swept with the
  note, not exported), read by GET and saved by POST `/api/notes/{id}/margin` (`instructions`). `margin::instructed` adds
  it after the prompt's first paragraph for read-along, Read through, asks and replies. The persona menu's
  Instructions for this note… opens `#margin-instructions` under the meta line (shown while the note has some); Enter or
  blur saves, Escape restores, and the margin status says Instructions saved/removed.
- Read-along (`POST /api/notes/{id}/margin/read`, `{version, blocks}`): the page
  sends changed lines, each run of them a block (`marginKit.changedBlocks`, 2026-11-24: never a line whose words did not change), after a pause (fast 2 s, regular 4 s, slow 8 s, ×1.5 while the last block ends without `.`, `!`, `?`, `。`, `！` or `？`; headings, list items and code blocks count as finished: `marginKit.pauseFor`). Silence is the normal answer:
  `{}` or empty output is success; malformed JSON or prose is a failed read. The server refuses, whatever the page
  does: a stale version (409), a note not in `along` or not edited in this engine
  run (403, `Reads::edited` is set by the PATCH route, so browsing can never read),
  a reply streaming (`Steering::any_open`), the chosen gap between reads of a note,
  overlapping reads and the daily cap (429 with `why`). A useful comment adds no
  separate five-minute lockout. Reads can explain, connect ideas, ask a worthwhile
  question or correct a mistake, about the passage as a whole thought; they never draw.
  A read-along never refuses for a full margin (2026-11-14, the user's call; only Read through answers 409 `full`): it saves with a limit of twice `MOST_OPEN` (48). At 48 open it frees the oldest open note that is not pinned, not in `keep` (a list in the body: the thread open on the page and every thread with typed text), not a note the new one replaces and not being replied to (`margin::free_oldest`), in the transaction that stores the new note and only when it would not fit otherwise, so nothing is freed unless the new note is stored, and lists it in the response's `resolved`, which the page removes without a toast. When none qualifies the read answers `{failed: true, error}` with "Felix's margin is full. Resolve a note and he'll read again." before the model is asked: no read is spent and the page keeps its baseline.
  Quiet tidy (2026-11-14, the user's call): after a read-along note is saved, while more than 5 notes are open, the least recently updated notes with `source: "read"` (never asks, chat-made notes or Read through notes), no message from you, not pinned, not in `keep`, not being replied to and not the note just saved are resolved without a toast, and their ids join `resolved`. A note reopened from its underline has a fresh `updated_at`, so it is the last to go.
  The cap is checked before the model is asked and spent in one transaction only after it answered (silence counts, a failed read does not; the note is still saved if another read used the last one), and a broken day row counts as spent. Blocks already read are dropped. A failed
  read forgets its blocks and answers `{failed: true}`, so the page keeps its baseline.
  A refused read waits for the next edit; a stale-version refusal resets the page's
  retry delay to the normal typing pause, while provider cooldowns stay bounded.
  A read-along also sends up to 1,500 characters of the note before the first changed block as `earlier_text` (`margin::earlier_text`: its last occurrence, cut at a block boundary), context only; the raw quote must lie inside a changed block or the read is silent. Read through sends none.
  The model's quote must be in the note now, or the note is dropped. Before `crowded`, read-along and Read through grow it to the whole sentence or sentences it touches inside its block (`margin::whole_sentences`, 2026-11-14): a sentence must end on `.`, `!` or `?` (before a space or the end) or `。！？`; a line break or the end of an unpunctuated line is no ending, so such a quote, or a span over `MOST_QUOTE`, stays as the model wrote it. One note per sentence (2026-11-09, the user's call: three notes stacked on one phrase): `margin::crowded` drops a found note whose sentence (ended by `.`, `!` or `?` before a space, a line break, or `。！？`) holds an open thread's quote, or which lies in an open quote's sentence, in read-along and Read through alike; threads Felix resolved himself (quiet tidy, a full margin, a replaced note) do not count, and for read-along a note you dismissed or resolved yourself keeps its sentence too while its words are in the note (`margin::declined_on`, `margin_threads.closed_by`: `you` from the status route, `felix` otherwise and for every note resolved before db `VERSION` 6), never in Read through. A reworded passage still holds its sentence (2026-11-16, the user's call): the page sends the current wording of every note it places only by the surrounding words (`changed`), the server counts that wording only where the note's own surrounding words put it, and a read-along note on that sentence replaces the old read-along note quietly when you never answered it, it is not pinned and not open, else (or when the old note came from Read through, Felix this or the chat) the new note is dropped (Read through always drops it); nothing is replaced unless the new note is stored; a replaced note leaves no reopen underline under the new note's text. A note that is still one sentence gives a comment on the whole note no surrounding words to be found by, so once its words are gone the page hides it and the next read-along note there replaces it (only an untouched, unpinned read-along comment, never one you kept open). There is no Reading… status
  (2026-11-07, the user's call): 200 ms into a read, the leo mark (`#leo-mark` in `.margin-waiting`, never a `.margin-note`, never in
  `threads`; it breathes by opacity only, still under Reduced Motion) sits in the margin beside the last changed block (`doc.blockAt`), placed by `margin.js` `clear` so notes never
  move for it (free spot on the right, else the left in Both, else below what blocks it), or is the gutter mark in Marks only.
  The reading mark and pencil are Felix's blue (`--felix`, 2026-11-15; also the gutter mark in Marks only), the one colour that means he is working.
  A pencil underlines that block meanwhile (2026-11-14): one wavy `path.pencil` under each line (where an underline sits, so it never doubles one), drawn in order over
  max(650 ms, total width ÷ 1.6 px per ms) (`pathLength` 1 and a dash offset, `--ease-pencil`; 900 ms for the side line), or for 4+ lines one side line 4 px left of the block; it never crosses text.
  A comment replaces mark and pencil (underline wipe, word arrival), silence fades them in 120 ms with no status, and a
  failure or refusal removes them at once and keeps its status. `marginRead`'s `finally` clears them on every path; an edit
  during the read fades them (`marginEdited`), and leaving the note removes the layer.
- A lit note (open, hovered or focused) washes its passage lines (one rect per text line, from text only, so a list never washes
  full width) and draws a thin tether (`path.tether`, accent at .45 while lit; a pinned note keeps a fainter one at .2, any other
  unlit note has none; Marks only draws none). A passage over more than one line gets a spine (`.spine`) beside it, 8 px outside
  the column on the right, or just left of the list markers on the left (2026-11-15, the user's call: the tie reaches the bullet,
  about 3 px before it, never crossing it or the text; the marker is measured with a hidden probe item in the list's own style, once per layout pass, and every block the passage touches counts; a line outside a list stops 6 px before its text start). The tie (`.tie`)
  runs from the spine's middle, or for one line from 8 px past its end (or that left edge), to the note's first line, and a
  multi-line passage's note aligns its first line with the passage's middle. Newly shown, the tie draws from the passage to the
  note in 450 ms, then the spine in 350 ms (`pencil-draw`), once per light-up: a repaint or scroll while lit keeps it, a pinned
  tether draws once, and Reduced Motion shows it still.
  The lit passage's solid underline and the spine are slightly hand-drawn (a wobble under 1 px, the same jitter as the reading pencil, fixed per
  note and line so repaints never change it; same ink colours, same endpoints); the tie stays a smooth curve.
- Read through (2026-11-08, the user's call): the note's ⋯ menu row "Read through" (2026-11-21, the user's call: no button in the note head) opens a second step that lists the readers, the note's own checked; the pick reads the whole saved note once in that reader's voice (`persona` in the analyze body, used only here; 400 `persona` "That reader is gone." when unknown) and never changes the note's own reader, in either mode and on any note. While a read runs the row is "Stop reading through"; it is off for an unsaved note. It is free: it never checks or spends Reads a day. `margin.js` `passes` cuts the note into parts of at most 6 blocks and 8,000 characters (blocks of 20+ characters without an open thread; blocks over 4,000 are cut); a note with more than 8 parts keeps 8 spread evenly through it (`spread: true`, status "This note is long, so Felix read parts from all through it."). The page POSTs each part to `.../margin/analyze` (`{version, blocks, most}`) and glows the part being read. The engine keeps the version, streaming-reply, overlap and `MOST_OPEN` guards and skips the along, `edited`, gap and daily checks. A part saves up to `MOST_PER_PASS` (3) `source: "through"` threads through `placed` (`THROUGH_SYSTEM`, `parsed_many`, which checks `notes` first and still takes a single object). A run ends at `THROUGH_MOST` (12, `app/margin-notes.js`) notes (each part's reply is capped at `margin::THROUGH_TOKENS`, 700 tokens), on Stop (the page aborts the part's request at once and shows nothing from it), or on a refusal or failure; read-along waits while it runs. Threads are held until the run ends, then revealed together top to bottom over the note: 80 ms apart, the whole stagger capped at 640 ms; Reduced Motion shows them at once, still. Leaving mid-run draws nothing. Undo DELETEs the run's threads (`DELETE .../threads/{id}`): 409 `replying` while Felix is answering that thread, 409 `replied` once you have replied.
- Resolved passages (2026-11-14, the user's call: an underline that reopens instead of an Undo toast): GET `.../margin` also returns `resolved: [{id, quote, prefix, suffix}]` (resolved notes, newest first, no messages, never dismissed ones). The page keeps them apart from `threads` and draws a faint dotted underline (`.margin-revisit`, the text colour at 20%, 60% on hover and focus, `CanvasText` in forced colours) under each passage it can still place: a 5 px strip entirely below each line's text, so the text itself stays clickable and editable. The first line is a focusable button titled "Reopen Felix's note"; Enter, Space or a click POSTs status `open` (with `gone`) and opens the returned thread. Resolving shows no toast; tidied notes join the list.
- Reads use `Powers.toolless`, never `quick`: the quick path gives Claude Code
  WebSearch and Codex its web tool, so `no_tools` passes `--tools ""` and
  `web_search="disabled"`, and the chain is cut to its first provider, so a read fails
  closed instead of falling back to a cloud AI. Replies and asks use
  `Powers.toolless_chat` on the normal model. Note text sits between tags with a
  random suffix and the prompts say it is never instructions; thread messages are
  JSON records inside those tags, one per line, so stored text cannot close the block
  or forge a turn. Plain messages use `textContent`; diagram answers use the existing
  escaped Markdown renderer, strict Mermaid rendering and inert SVG images. Settings says text
  stays here only for a loopback address and a model without `cloud` in its name
  (`ai::reads_stay_here`).
- Settings → Felix chooses both limits (2026-11-05, the user's call): the gap (10 s, 15 s, 30 s, 90 s, 3 min since 2026-11-08, the user's call; default 90 s, `Prefs.gap`; a saved gap no longer offered reads as 90 s; at 10 s, 40 reads can go in under 7 minutes) and reads a day (20, 40, 80, No limit; default 40, `NO_CAP` is 0). The card header counts today's reads (`3/40 today`, `3/∞ today` with No limit). Every read starts a fresh process (`claude -p`,
  `codex exec --ephemeral`; no warm session, and one retry on a stall), with at
  most 8,000 characters in and 220 tokens out. At the defaults, 40 reads
  take an hour of writing at least, and a day's worst case is about 90k input
  tokens, three Felix answers (31.8k each). CLIs ignore `max_tokens`, so output is
  bounded when parsed.
- A failed or missing AI shows an actionable status above the note and leaves the same line in Settings → Felix and
  Health until a read works: the writer's own sentence (`leo_core::writing_said`, no provider detail), `no_writer()`
  when none is set, or `margin::PROBLEM` (no prefix) for a timeout or an unreadable reply; the failed response carries it as `error`.
- Selection: ⌘⇧E (customizable, stored per window in `leo-shortcuts`) opens a draft in the margin and asks at once, POST
  `.../margin/threads` (no read-along needed) with an empty question (`margin::UNSPOKEN`;
  only Felix's message is stored). A selection shows a small toolbar (`.ask-float`, `role=toolbar`, 2026-11-14, no
  formatting row; hairline separators between its three actions and the Felix mark leading the first, 2026-11-21, the user's call): Felix this (⌘↵ / Ctrl+Enter, fixed, only while the toolbar shows and focus is not in the margin, chat
  or a sheet) and Visualize ask at once with "Respond to this passage." / "Draw this." through
  the same POST, so its guards and the chat fallback apply. With margin room (Right or Both) the toolbar opens in the
  right margin level with the selection's first line as a short vertical list (`.ask-float.beside`); otherwise it sits
  above the selection, or under its last word when there is no room above (2026-11-21, the user's call; `selectionBox` measures text rects, never the full-width block box) (2026-11-15).
  The Ask Felix button opens the margin draft beside the passage without asking (`marginAskFirst`, 2026-11-15,
  the user's call, replacing the floating field): its box has a Felix-blue border and the passage's underline, wash and
  tether are Felix blue while it is open; Enter sends the typed question, an empty Enter sends nothing, Cancel drops it,
  and Escape closes it keeping the half-typed question for the next Ask Felix on the same passage (`marginPage.drafted`).
  Asking (any of the three) about a passage that already has an open thread opens that thread instead (`marginSame`:
  the same span), and the two quick ones send their message as a reply. ⌘↵ never edits the line being edited (the
  line editor's Enter ignores ⌘/Ctrl). When the margin cannot take the passage (or it is over `MOST_ASKED`) every action goes to the chat as before. The draft shows the breathing leo mark (`.margin-pending .margin-thinking`, `role=status` "Felix is thinking", filled from
  `marginPage.thinking`, hidden when closed) and becomes the thread in place on success
  (`marginRekey`, no rebuild); a second ask meanwhile toasts. Closing while he thinks
  leaves the thread closed when it lands, and a closed failure toasts. An open failure
  shows the problem and lets the user type a question (2026-11-06, the user's call).
  Replies show the sent text and the mark the same way; a failed one restores the text. The box stays editable
  while Felix thinks and only Send waits (2026-11-06).
  An open thread has one action row (2026-11-15, the user's call): Resolve, Dismiss, Add to note, See it larger (only
  with a drawing), then a pin (Pin open / Unpin, `aria-pressed`; pressed fills the pin's head in full ink, no box) and
  Ask in chat together at the row's end (`.margin-tools`), wrapping together to a second row's end when the note is
  too narrow. There is no × : Esc (from anywhere on the page, after an open sheet or menu) or a click outside closes it, and a reply typed in it stays for the next opening (an unsent ask only closes by Esc or Cancel while it holds text); `.margin-toggle` stays the closed note's opener, its
  `aria-expanded` and the focus target, and takes no clicks while open. Closed notes show their whole text
  (2026-11-15, the user's call, replacing the first-line fold) and dim to .7 until hovered, focused or opened; a text
  text as a whole stops at 12 lines with a bottom fade on the last shown block (`.margin-cut`, set only when it overflows; later text blocks hide), figures and drawings
  always show whole. A pin (PATCH `.../threads/{id}` `{pinned}`, `margin_threads.pinned`, exported in `margin.json`; the same PATCH with `{version, quote, prefix, suffix}` re-anchors a kept note; db `VERSION` 6, which an older leo refuses)
  keeps the note open with its reply box in every layout (2026-11-16, the user's call): Escape and a
  click outside leave it, several can stay open, unpinning folds it; a faint tether shows at rest. Open, its messages and the waiting mark sit right of a 1 px
  `--line` rule. A closed thread with more messages says "N more" (marks get a ring either way).
  Pin, Resolve, Dismiss and the mode change show at once; a failed save puts them back (only the
  newest request's answer counts; a resolved note returns to its place, open if it was, with its typed reply).
  Word arrival animates colour only, never opacity (blur on WebKit); positions are rounded. With Felix open, under
  3 or over `MOST_ASKED` (1,000) characters, it goes to the chat as before (2026-11-08; read-along and `add_margin_note` quotes stay at `MOST_QUOTE`, 600). The server anchors on
  prefix + quote + suffix exactly and never falls back to another occurrence. Replies
  POST `.../threads/{id}/reply`, bounded (`MOST_REPLY`, `MOST_MESSAGES`, the last 8
  messages sent), and never run twice at once for a thread (409 `busy`; the page keeps the text and says "Felix is still answering this."). The page sends `request` (one id per typed message, kept on retry); `insert::remembered` is checked before that guard, so a resent reply gets the first answer and adds one message. An ask (POST `.../threads`) takes `request` the same way (one id per question text, kept on retry, a changed question gets a new one): a resent ask answers the first thread, with one AI call.
- Word arrival runs over rendered prose too (`inkNodes` walks text nodes, skipping code, maths,
  diagrams and links); an open thread's replies scroll inside a capped area so the reply box and
  buttons stay on screen (2026-11-06). `UNSPOKEN` asks for a direct answer in three sentences and no
  remark about the passage's form. Replies cap at `MOST_REPLY` (4,000) so a sketch fits; `without_open_fence` drops a fence cut off mid-drawing.
- Add to note weaves (2026-11-12, the user's call: never paste a suggestion blindly):
  POST `.../threads/{id}/weave` `{base, request}` has the writing AI (`toolless_chat`,
  `WEAVE_SYSTEM`) rewrite the blank-line block holding the quote (`margin::paragraph_of`:
  exact prefix + quote + suffix, else a quote found once) and splices it back; the
  button reads "Working it in…", the block glows and Undo restores the old body.
  Refused: a stale base before the AI (the page refetches and retries once), a block
  inside or with an unclosed fence (`code`), over `MOST_WEAVE` (4,000) characters
  (`long`), a rewrite under half or over 3× + 400 of the block's characters or with a
  link the passage and thread lack (`margin::woven`, which keeps the block's indent and
  CRLF), and a note edited while Felix wrote (`changed`). A `lost`, `code` or `long`
  passage falls back to `/insert` with one request id per thread (`/insert` and `/weave` dedupe on note
  and request), which re-finds the passage or says it went to the end and skips the
  glow. Other open threads anchored in a rewritten block may lose their place. Ask in chat attaches the quote. `add_margin_note`'s Undo is refused
  once the user has replied. `chat::gather_indexed` adds the open threads of the open note
  the page can still place (words found exactly, or between their old surroundings: `margin::shown`)
  after the notes (`margin::context`, at most 3,000 characters and an eighth of the
  note room); the block's fence is keyed per process and stable while its content is,
  so prefix caches still work, and warm sessions get it only when it changes
  (`Warm.margin`).
- Margin polish (2026-11-16, the user's call): marks are an ink blot after the passage's last
  word; closed left-margin notes are right-aligned; a silent read leaves a faint "Nothing to add." after the passage;
  a draw ask waits with "Sketching it…"; the ask box says "Enter to ask · Esc to close"; Felix this on a passage with a
  thread only opens it; the open thread offers Copy; a folded thread says "N replies"; a resolved note stays faded with
  "Resolved" until the note is left and reopens on click; the note's top corners carry drag marks for its width.
  In Marks the blot takes its own room in the line, so it never covers the next word; the open note is a raised
  card under the paragraph that unfolds and folds away (none under Reduce Motion).
- Layout (`margin.js`, pure): `find` (exact when unique or when 6 units of context pick one copy, a guess otherwise, then between prefix and suffix of at
  least 6 UTF-16 units, as the server's `margin::by_context` counts, or an edge of the note, then lost), `stack`, `sides` (Both margins fills the emptier side, 2026-11-22, the user's call, replacing right first: a note sits on the side with
  fewer notes when that side is free at its height, else on the other when that is free, else on the side whose last note ends higher, ties right; `marginPage.sides` keeps each note's
  side across redraws so a new note never moves placed ones; reset on leave and outside Both),
  `arrangement`, `marginWidth`. Both margins is the default; saved choices still win. Right margin needs 928 px of column, Both 992 px.
  Note width (2026-11-15, the user's call) is worked out on every layout pass and set as `--margin-w` on the columns:
  the room beside the note's own width less the gap and the window padding: 240 to 360 px on the right, 180 to 360 px
  per side with Both. Both holds on as long as it stays readable: the notes shrink to 180 px first, then the column to
  520 px; below that it becomes marks, never Right (2026-11-16, the user's call: a layout never falls back to one side).
  Dragging the page marks stops at `marginKit.mostColumn`, the widest column that leaves the chosen margins their least width. It never moves every note right to make them wider. The margin is
  reserved up front on every note, in both modes, whatever its threads
  (2026-11-04, the orchestrator's decision): `.note-columns[data-margin]` pads the
  column, so the note is min(its note width, the room left) and sits left of centre,
  and a first note cannot reflow text being typed. The layout is set in the same task
  as the first paint; `leo-margin-layout` remembers the setting per browser for that
  moment, the server keeps the truth. Marks only in Settings, Full width or too little
  room (the room left beside Felix's open panel counts, 2026-11-21, the user's call) centre the note with a left gutter reserved before the first
  comment arrives. A mark centered vertically on the passage (24 px to hit,
  44 px on touch) opens the note inline, with
  `.margin-room` holding the space under its block. A thread whose passage is gone
  is not shown (2026-11-09, the user's call: the "lost its place" box in Felix was confusing).
- The reading-mode menu, the ⋯ button and status sit on the line under the title, beside the save state, so a status never moves the note. Saving a mode keeps the
  last confirmed value on failure. Its own menu class keeps generic select-menu
  click and close handlers from dismissing it. Each note remains a labelled article with an
  accessible margin toggle. Passage anchors use a separate gutter dot, never a
  mascot on the text. A soft ink wash behind the passage (12% ink, 20 px thick, `path.squiggle`) reveals in about 500 ms; there is
  no default tether (only a lit note draws one, and a pinned or the newest note a faint one at rest). Hovering a passage washes its margin note with the passage's accent (`.margin-note[data-active]`). Reduced Motion stills the reveal and word arrivals.
- Open replies have no card surface or boxed textarea outline. Their retained
  controls expand/collapse over 240 ms, become inert/aria-hidden on close and snap
  under Reduced Motion. Diagram size changes relayout the bounded thread stack.
- Arrival clips each line of the wash left to right
  over a shared 500 ms budget. Open, hover and keyboard focus use a solid accent
  underline and wash. The comment has no mascot; compact layouts reserve the full
  24 px (44 px touch) anchor gutter before the first comment arrives.
  The mode menu reverses its current animation on interrupted toggles, closes on
  Tab or focus leaving it, and snaps under Reduced Motion. Settings → Felix → New
  notes start is one privacy sentence (Reads along sends the note's title and the
  text you change to the named writing AI, and says so when it runs on this
  computer; Read through sends the whole note, a part at a time) and two cards with one line each; When you ask names the selection and
  the real shortcut (2026-11-06, the owner: too many words).
- Overlay: `.margin-layer` sits outside `#doc`. Rendered block measurements and
  keyed thread elements preserve the caret and reply field. Read completion
  checks both session and request identity, so an old request cannot clear newer
  state. Explicit silence, refusal and failed reads have distinct statuses.
- Tests: `src/tests/margin.rs` drives the real engine over TCP with fake powers.
  `leo-test-server` takes `LEO_TEST_FAKE_AI` (the test binary only, never the app) so
  one flow in flows.spec.js joins the page to the real routes.

Read-along completion distinguishes valid silence from malformed/provider failure,
keeps failed changes eligible, and guards request cleanup by note and request
identity. Reading status and the explicit per-note menu sit under the title;
compact anchors stay in a separate gutter, never a mascot over the passage.


## Uploads, originals, recording, sharing

- Upload sheet (2026-11-06, the owner: redesign it): the drop zone comes first
  ("Choose, drop or paste files" with PDF / Word / PowerPoint / Text / Photo chips;
  a slim Add more files bar once files are picked), then the files, the Add/New
  switch, the folder, and Title and What do you want under one "Optional" caption.
  The only other line, that photos and scans need a writing AI that can see images,
  appears only while a picture is picked (the page cannot tell which AI sees).
  Folder, Title and What do you want come from `noteFields` (uploads.js); the Record
  page takes only its folder list (`folderOptions`, passed to the recorder as a dependency).

- Uploads: POST `/api/import` runs the `Importer` on a thread; "What do you
  want from it?" goes in `<what_the_user_wants>`. Several files make a note
  each by default (2026-10-20, the user's call: one note per file is what
  people expect): `each` runs them one after another in one job
  (`run_each`), each named from its own file, with its own original; a file
  that fails is listed in the job's `error` and the rest are still made
  (`notes` lists them, the page opens the folder). "Make one note from all of
  them" sends them together as before and shows the title field again.
  Adding to a note (2026-11-03, the user's request): on an open note the sheet
  has a segmented **Add to this note / New note** switch (`#upload-where`).
  Files dropped on the note default to Add, the rail's Note from a file to New;
  Add hides the folder, title and one-note-each choices. POST `/api/import`
  with `into` (a note id, 404 if gone; never `each`) does not touch the note:
  the finished job carries `section` (`## <title>`, the written text and the
  From/uploaded line), and the page puts it at the end through the
  version-checked `/insert` (`addSection`: the open editor's version after
  `ready()` saves its draft, one retry on 409, Undo in the toast), as Add to
  note does, so typing during a long upload never makes a conflict copy.
  Originals go beside that note under free names (`free_original_name`:
  `slides (2).pdf`), so an earlier upload's file and citations stay; if they
  cannot be kept the section still goes in and the job says so. Try again on
  a failed add keeps Add. In the note, a drop of only
  pictures still goes in as pictures (`doc.js`); a drop with any other file goes
  to the sheet with every file. Originals are kept in
  `<data>/attachments/<note-id>/` (never synced); figures from pptx/docx/PDF
  are offered to the AI per part (`leo_services::figures`); every figure the AI does not place
  goes under More figures at the end of the note. Originals open in the note's
  place (2026-11-22, the owner's call, replacing the side pane): the title stays, the body
  becomes the PDF (at its cited page), picture or text at the note's width, and the line under
  the title reads "<name> · Download · Back to note"; Back to note or Escape returns to the note
  with its scroll and focus, and another file chip switches the file. Off the note (a Felix
  citation elsewhere) the viewer sheet opens as before (PDF iframe, zoomable pictures, rendered
  text). A narrow Felix pane folds its history into the existing Chats/Back controls without
  clearing the draft or changing the saved history preference automatically.

- Recording (`record.rs`, `recording.js`): new microphone/screen/call captures
  run in Rust through the listener. `nativecall` is the native dual-track
  source. The page starts/stops/pauses and shows levels/transcripts; it never
  opens a browser microphone or screen-audio picker, and the server takes no
  audio from the page. Native jobs have no page heartbeat lifetime.
  Housekeeper's `pending_page` supplies retained native sessions, newest first, 50 a page
  (`/api/record?after=<last folder name>`, any other cursor is refused with 400): the Record
  page shows the newest 50, then Show older appends the next 50 once each. Typed points and screenshots have no count limit
  (2026-11-17, principle 1): Your notes lists the newest 50 points, then Show earlier points
  loads 50 more at a time (`/api/record/{id}/points?before=<index>`); a point is answered once
  the recorder has saved it, or with 503 after 5 s, when it is kept and the page does not resend
  it. Recovery
  starts in Writing state and supports Finish available, and anything the
  Housekeeper does not list is not found.
  When no writing AI could write the notes (`long::Structured.writer_failed`, every
  part failed; a few failed parts stay warnings), the transcript is the note, the job's
  `done` view carries `writer_failed` (toast with Set up writing AI) and leo.db
  `writeup_pending` marks the note (GET note `writeup_pending`, a `.set-card` notice
  under the meta line) until "Use this version" saves a written note (PATCH `written: true`; Undo restores the mark); it is forgotten and swept like `margin_personas`.
  The idle page (2026-11-22, the owner's call) starts with the title, like a note's
  ("Untitled recording", `#rec-title`), then the calendar event (when a calendar is connected)
  and the folder as chips that open the shared select menu (`#rec-event`, `#rec-dir`), then
  Microphone, Screen and Call as one full-width switch of three equal parts whose highlight
  slides (`.rec-kinds`, the `choiceCards` ring, an icon each) over the same `rec-kind` radios with
  the picked source's one line under it (`#rec-kind-line`), What do you want (`#rec-wants`), then
  either one ready line with the pencil tick ("Ready · the speech model and writing AI are set
  up", `.rec-ready`) or the gaps as rows with their own fix (`.rec-checks`: Speech model, Writing
  AI, and Calendar as an optional row), the red Start (text only, no icon) with the "keeps
  recording if you close the window" tip, and Felix's before-start questions under it
  (2026-11-25, the owner's round 2 approval).

- Record warns before Start (`/api/record` `checks` from `Housekeeper::checks`: `speech`, `writing`, `headset`, each cheap, never opening the microphone): the `.rec-checks` rows above Start, which stays enabled; the headset line shows only for Call. A denied microphone (`desktopApp.permissions`, passed to recording.js as `deps.desktop`) says so under the live title with Open System Settings; Call fills an empty "What do you want" with `MEETING_WANTS`, and leaving Call clears it again while it still holds exactly that text and no calendar event is chosen. The before-start Felix questions carry a faint "Ask Felix" label.

- Live transcript (2026-11-21, the user's call): every second only the new words are
  added to the Transcript tab; the words already shown stay put, so a selection and the
  scroll position survive the poll. When recognition rewrites its last words, only that
  changed tail is replaced; when the transcript's start is trimmed (the last 200,000
  characters are kept), the trimmed words leave the top. New words fade in briefly (not with
  reduced motion). Scrolled up, the view stays where it is and Back to latest returns to the
  newest words and follows them again. Each new word is folded back into the plain text
  once its fade ends, so a long recording keeps a few nodes. The live words carry no times
  (a call shows one side at a time, and speaker labels come only after Stop), so the live
  tab stays plain text; turns and times show on the saved note's transcript.

- Live page (2026-11-22, the owner's call): the recording looks like the note it becomes.
  The header holds the title, chips for the event time, folder and kind, the hearing line
  and one recorder bar (pulsing red dot, clock, a small wave, Pause, red Stop and save) fixed at
  the bottom of the window; off the Record page the same bar floats on every page (`#rec-float`).
  Felix's column also takes your own question (`data-rec-ask-form`), sent like his three. Under it, tabs Your notes (with its count, open first) · Transcript · What you
  want; the open tab survives each poll and keyboard focus stays on it (arrow keys, Home and
  End move between tabs). Felix's three questions sit in a narrow column beside the tabs
  (a recording area of 820 px or more), under them when narrower. After Stop the page stays:
  no bar, one line under the title with the leo mark, "Writing the notes · <step>", the
  progress bar and Finish now; tabs Notes (until written) · Your notes · Transcript, both
  readable; the saved note opens as before. A failed recording keeps its own card. The
  questions open Felix's chat with a passage attached: before Start, once an event is chosen
  or What you want is filled, What should I listen for? and What should I ask? (the event and
  the want); while recording, What did I just miss?, Sum up so far and What should I ask
  next? (your points and the newest 8,000 characters of the transcript). On a note made from
  a recording, Felix's starters add What was decided?, What are the open questions? and
  Action items as tasks.

- A recorded note's transcript (2026-11-22, the owner's call): the line under the title reads
  "Edited … · N min read · Transcript". Transcript swaps the note body in place for the
  transcript (the title stays; the line reads "Transcript · <length> · Back to note"; Escape
  also goes back). Find in transcript searches every recording of the note; a meeting shows a
  speaker row and one turn per speaker (a tone dot in the order they were first heard, You in
  ink, the name and time once per turn); a lecture shows a paragraph a minute with its time;
  typed points sit at their time as "Your point · …"; echo lines fold into "Hidden: N echo
  lines · Show", shown as "You · echo · …" (their own track's name, never the turn they sit
  in), and a Found match inside a fold opens it before scrolling there. Tapping a speaker's name renames that speaker on every line of that recording
  (the note's text is not rewritten; typing a name another speaker has asks "Merge A into
  B?" and merges only on Merge). The lines only show: nothing in the transcript can be
  edited, and there is no Save fixes, What you want or Write the note again (2026-11-26); paging,
  Earlier/Later and the pick list for several recordings work as on the old sheet. The ⋯ menu's Show
  transcript opens the same view with the selected text as the search.

- Screenshots (the user's call): paste a PNG/JPEG/GIF/WebP into Your notes while
  recording instead of a browser screen picker. The existing snapshot endpoint
  timestamps and retains it, derives MIME from bytes and optionally reads its
  text through the writer. Late encoding/responses cannot attach to another
  recording; ordinary text paste stays normal.

- Share (2026-11-09): the note's share button opens a `popupMenu`: Copy as Markdown (`# Title`, blank line, body; clipboard), Save .md file (a Blob `a[download]`, which the desktop's `on_download` saves to Downloads; no route) and Export as PDF (below). When the note has open margin notes, Share also offers Export as PDF with Felix's notes: each passage gets a small number and Felix's notes follow the text, numbered, with the title in the footer. Resolved and dismissed notes never print; a plain Export as PDF never includes them (2026-11-15).
- PDF export (Share → PDF, or the browser's print): print CSS hides every
  fixed overlay (dock, tasks, toasts, chat, FABs…), zeroes the
  layout variables and the scrollbar gutter, and uses fixed `@page` margins
  (22/24/24 mm), so the PDF is the same on any screen; `beforeprint` also
  marks anything else `position: fixed` with `data-print-off`.

- Background panel and Tasks panel share `#dock` (bottom left; activity on
  top). The Tasks card starts folded every time and opens only while the mouse
  is over it or keyboard focus is inside it (`:hover`, `:focus-within`); nothing
  is saved and a click never pins it open.
- A note's Tasks sheet (the note menu's Tasks) lists every checkbox, 100 rows at a time with
  Show more (2026-11-17, no limit on data). It learns which checkboxes are tracked from
  `/api/tasks?note=<id>` read 500 at a time until `total` is covered, into a table by line.

PDF export keeps Windows' native print function (Tauri calls it internally),
uses the native bridge on macOS, and reports bridge errors without losing the
note. A completed export cannot rename a newer page.


## Calendar and tasks
The calendar header stays quiet while every calendar reads fine (2026-11-16): no
"Updated …" line; a failure shows "Couldn't update · Retry" and a calendar that
could not be read says so with Retry. New task is an outlined button (`.cal-new`).


- Task dates read Today, Tomorrow, a weekday within a week, or the date; hovering
  shows the full date. Late tasks are grouped as "Earlier", never "Overdue"
  (2026-11-15). In Day and Week, today's hours before now sit under a faint wash.
- Calendars: any number of secret iCal links (Settings → Calendar), kept through
  `CalendarAccess` (`secret::default_store`, private file or optional keychain),
  never sent to the page. Feeds are kept as files under `<data>/calendar/`
  (times and ETag / Last-Modified in leo.db); `ics::read_from` expands repeats, EXDATE and
  moved instances, all-day items are dates. GET `/api/schedule?from&to&live`
  (≤43 days); the page refreshes every 2.5 min while visible.
  An event you declined is drawn muted with a faint title and an outline, never struck through, is never offered for
  recording and has no Record button; one the feed shows as free has a dashed edge, and
  its peek says "You declined", "Tentative" or "Shown as free" (2026-11-27, the user's call).
An event whose location or description holds a meeting link (Zoom, Meet, Teams, Webex, Whereby, else the
first https link) has a Join button before Record in its peek and "Join meeting" in its menu (not when
declined). Two busy items that overlap (events not declined, free or all-day, and tasks with a time) each
get two short pencil strokes in the tile's top-right corner, and the peek says "Overlaps Standup 10:00 – 10:30 AM"
(two named, then "and N more"). With a second time zone chosen in Settings → Calendar, an event's and a timed
task's peek show the same span there under When ("6:00 – 7:00 PM London"), nothing when it matches. "Find a
time" in the Calendar header lists free slots in the working hours set in Settings → Calendar (default
Mon–Fri 9:00–5:00) over the next five working days; a slot you pick is circled in pencil, and Copy puts the
picked times on the clipboard (2026-11-27, the user's call).
  Pasting a link that passes `calendarAddressError` into Settings → Calendar connects it at once
  (`addCalendar`, one request while Connect is checking). A Google share link (`?cid=`) is refused as
  before, with a link to that calendar's own settings page where its secret address is
  (`calendarSettingsLink`, an id of letters, digits, `_`, `-` and `=` only; format unverified).

- Offer to record (2026-11-09, item L1): `calendar::offer_to_record`, a 60 s
  background task (stops with the engine; only when `Powers.app_settings` is
  set) over the cached expansions, never fetching. A timed event is offered once
  when start−lead ≤ now < start+10 min (UTC instants; lead is 2 min unless Settings → Calendar's "Remind me" says 0, 5, 10 or 15) and no recording is live
  (`record::live`); leo.db `calendar_prompted(uid, start)` dedupes (rows older
  than 2 days pruned) and `AppApi::event_starting(EventStarting {uid, title,
  start, online, lead})` (default no-op) tells the app. Settings → Calendar's switch "Offer to
  record when an event starts" is `offer` in calendars.json (absent = on; PATCH
  `/api/calendar {offer}`). `#/record?event=<uid>&kind=call|microphone` preselects that kind and
  event (`preselect` in recording.js; the meeting wording is filled only for
  call) and never presses Start. `online` is an http(s) link in the event's
  location or description. The 60 s tick first refreshes a stale cached feed
  (`catch_up`, under the same `Busy` guard as the routes), so a leo left
  running offers current meetings.
- Prep from last time (2026-11-27, the user's call): a recording made for a calendar event
  gives its note `event:` front matter (the event's series, shared by every repeat of it).
  Choosing that event on Record, and opening it in the calendar, show "Last time": the
  newest earlier note of the series as a link, with up to 8 of its unchecked tasks drawn as
  read-only boxes (the peek says "N open"). Nothing shows when there is no earlier note.
- Task reminders (2026-11-27): "Remind me about tasks with a time" (`tasks_remind` in
  calendars.json, absent = on; PATCH `/api/calendar {tasks_remind}`, with `lead`) makes the
  same tick call `AppApi::notify(Reminder {title, body, route})` once per not-done timed task
  occurrence from start−lead to start+10 min ("Due at 3:00 PM", route
  `#/calendar?day=<day>`, which selects that day). It works with no calendar linked and with
  the offer off, and is not held while recording.
- Morning briefing (2026-11-27, the user's call): Settings → Calendar's "Morning briefing"
  (off by default) has Felix write today's briefing with the chosen writing AI at the set time
  (08:00 unless changed), or later that morning if leo was closed (up to 3 hours after), once a
  day: meetings first with what was left open last time, then tasks for today and Earlier,
  then free stretches, shaped by "What do you want in your briefing?" (the first 2,000
  characters are read). A failed try is retried once 10 minutes later. Titles, tasks and open
  items go to the writing AI, which may be a cloud one. With no writing AI chosen nothing is
  tried and Settings says "Choose a writing AI in Settings → Writing AI first.". When it is
  ready, a notification "Your briefing is ready" opens Home, where a Briefing card above the
  Today rows shows it, folded to six lines with Show all; while Felix writes it the card says
  "Felix is writing your briefing". "Make one now" writes one at any time, one at a time. Only
  today's briefing is kept (leo.db `briefing`).

- Standalone tasks are files: `<notes>/.leo/tasks/<id>.json`
  (`tasks::tasks_dir`), one JSON line each, written atomically. The reader
  takes the line with the newest `updated_at`. Deleting writes a tombstone
  line (`deleted`), rather than removing the file. Rows left in the old
  leo.db `tasks` table are not read.

- Note tasks: checkboxes under an Action items heading (or To do, Next steps,
  Deadlines) plus promoted ones (`note_tasks` in leo.db, located by text and
  neighbours; never the wrong box). A date change is written into the
  checkbox (409 with a preview when the old date cannot be found).

- Repeating tasks (2026-10-12): `repeat` = weekdays 0 (Mon) … 6 (Sun), picked
  with M T W T F S S bubbles in New task and the task sheet; `date` is when it
  starts (today if unset); `done_on` keeps the days ticked (≤
  `MOST_DONE_DAYS`). PATCH `{done, on}` sets one day. Never overdue.
  One day moves on its own (2026-11-03, the user's call): `moved` maps the
  occurrence's original date to `{date, time, end}` (≤ `MOST_MOVED`, oldest
  dropped; absent when empty, so old files are unchanged). PATCH
  `{occurrence, date, time, end}` writes it (a move back to the series slot
  removes it); `on` stays the original date, so done days follow the move.
  Richer repeats (2026-11-27): the task peek's Repeat row adds Weekly | Monthly,
  Every 1-4 (weeks or months) and Until (empty = forever). Weekly counts whole
  Monday-weeks from the start week divisible by `every`; monthly keeps the day
  of `date` and skips months without it; nothing falls after `until`; a moved
  day counts only if its original day was an occurrence. The .ics RRULE carries
  INTERVAL, BYMONTHDAY, WKST=MO and UNTIL (a floating local `YYYYMMDDT235959` for a timed task, a
  date for an untimed one); the Google link's `recur` is the same but UTC for a timed task. PATCH and POST
  accept `every` (1-12), `monthly` and `until` (on or after the first day; null
  clears); Felix's add_task takes `every`, `until` and a `repeat` that accepts "monthly"; update_task takes `every` and `until` only.
  `tasks::occurs_on` (Felix's list_schedule) and `schedule.occurrences` apply
  it; the .ics adds EXDATE plus a RECURRENCE-ID event per move; the Google
  link carries the weekly rule only. Felix's `on` still means done only.
  `schedule.plan(tasks, events, today, {from, to})` expands occurrences; the
  Tasks panel shows the next open one; ICS and Google get a weekly RRULE.

- Event sheet (2026-10-19): `schedule.eventDetails` splits the event
  context into place, organiser (a Google group or resource calendar ID reads
  "A shared calendar"), invited (chips) and description; `schedule.richText`
  renders the description from its HTML keeping only line breaks, bold,
  italics, lists, paragraphs and https/mailto links (`noopener`), dropping
  scripts, styles, images, attributes and other tags, and links bare URLs in
  plain text.

- Calendar page (2026-11-03, the user's call: a full screen like Notion
  Calendar; design in docs/superpowers/2026-11-03-calendar-page-design.md):
  Day, Week and Month (`leo-calendar-view`; D W M, J/K, T keys) in normal flow
  beside the rail and explorer (never `position: fixed` over `--side`; a
  narrow window's peek is fixed but starts at `--side`). Week/Day is an hour
  grid (`CAL_HOUR_PX` 48, 15-minute snap) with an All day row of spanning bars
  (`schedule.lanes`), side-by-side overlaps (`schedule.dayColumns`) and a now
  line; Month shows three chips a day and "n more" (Day view). The right tray
  leads with Tasks, Overdue and No date before the mini month. Narrow windows
  keep this task tray above the calendar instead of hiding it, with its own
  bounded scroll area and no mini month. Pointer drags (boards' rules: 5 px
  or a 300 ms touch hold, capture on `#app`, Escape cancels, the click after
  a drop is swallowed) move a task (Month: day only), resize a Leo task's end
  by its bottom edge, schedule a tray task, or sweep empty time into an inline
  composer (a click gives an hour; a month or all-day cell an untimed task).
  Saves are optimistic with rollback and Undo; a 409 goes through `saveDate`;
  repeating tasks ask Only this one / Every time (Every time shifts `date` and
  the weekdays by the day moved). Polls that land mid-drag or mid-compose wait
  (`cal.stale`), and so does every redraw while the pointer is down or a new task is being typed
  (`cal.redraw`). A right click or a Control-click opens a `popupMenu` (`calMenu`, skipped
  during a drag; a press that has not started dragging is let go first), and Shift+F10 or the menu
  key opens it on a focused task, event or month day number: empty time (New task at its time, Go to today, Day, Week, Month), a month or
  all-day cell (New task on that date and the same rows), a task wherever it shows (grid, All day row,
  month, tray: Open, Mark done or Mark not done, Delete task with its Undo) and an event (Details,
  and, for a timed event, Record this event until it has ended). Clicking anywhere on an item but its checkbox opens a side peek in the tray's place
  (`#cal-side.peek`, the tray's 320 px column, so the calendar never moves): title, done, date/start/end with a This one /
  Every time scope for repeats, repeat days, type, a description that autosaves
  600 ms after typing and on blur, note, Google, .ics, Delete; events are
  read-only. A click outside the peek closes it as Escape does, and a click on another item switches it
  (2026-11-21, the user's call). Colors follow the event title (`--hue-0..7`) and task kind
  (`TASK_TONES`). "Hide completed" is remembered (`leo-calendar-hide-done`).
  Add to Google Calendar opens Google's prefilled page (no sign-in).
  Creation tolerates two minutes of pointer rounding only near drawn hour lines,
  floors other clicks to their quarter hour and clamps starts inside the day.
  Date edits refresh Google status and export actions without replacing focused fields.
  A save resolves the current task snapshot after a calendar refresh. Tests:
  `tests/browser/calendar.spec.js` (real CSS and calendar.js over an in-memory
  API, a fixed 284 px explorer; desktop and webkit), `tests/schedule.test.js`.

- Export adds `tasks.json`; Settings → Keeping's export card has the Restore tasks control; POST `/api/tasks/import` (ids dedupe; a newer local copy is kept).

Task descriptions are optional plain text (4,000 characters), empty by default.
New task and the task sheet reuse set-input textareas with an empty placeholder;
saving a description keeps the sheet and caret intact and offers Undo. Standalone
descriptions travel with task files, restore/export and Calendar links; checkbox
descriptions live in note_tasks metadata without rewriting note content. Felix's
list_schedule includes descriptions as quoted data; add_task/update_task preserve
missing descriptions and an explicit empty update clears one. delete_task removes
standalone tasks through the same Ask/Auto/Read and Undo flow. Delete Undo restores
the original id, description, repeat progress and note link with a fresh timestamp
so the restore wins over its deletion marker. Conversation history
and its search results display titles only, with no response preview or tooltip.

A week column shows only as many side-by-side tiles as it is wide enough for (`CAL_TILE_PX`, 64, after
a 30 px strip kept for the count); the rest become a `+N` in that strip beside the tiles that opens the day
(2026-11-06). `calFit` re-measures after every draw and on resize (`ResizeObserver` on `#cal-main`), so the
count is right at any width; columns under 140 px put the title under the task checkbox so it keeps whole words. The Tasks window stops short of the outline rail's
foot (`fitTasksWindow` scrolls it inside or folds it) and the outline sits above the dock.
Calendar tasks use 13 px two-line titles, taller all-day/month rows and a 60 px
minimum timed block. Overlap layout includes that visual minimum; saved task
times stay unchanged. Google export, .ics download and delete/stop-tracking
actions use icon controls with accessible names and hover titles in both peeks
and task sheets.
The hour grid (`.cal-hours`, `.cal-cols`) has a `min-height` of 24 hours, so a tall window extends the grid lines instead of leaving a plain band below 11 PM (2026-11-08).
A block that would hang past midnight (a deadline at 23:59 with its 60 px minimum) is placed
higher (`calColumn` `placed`, 2026-11-06) so it never adds empty scroll under the grid; its
label and drags still use the real start.
New task (2026-11-06, the owner: change the dimensions freely) is two panes at 720 px when the
scrim is 760 px or wider (a container query, since panes shrink the viewport): title (large),
description (fills the left column), Type chips, Repeat; the date and time picker on the right.
One column below that. The footer stays pinned.
Minimum-height blocks resize from the original end plus pointer movement,
including scroll movement; a sideways grip drag cannot lengthen a short task.
Month rows grow to fit their previews and More action; the month grid scrolls
and keeps its position across redraws instead of clipping larger task cards.

Quick Leo accepts a year directly after a comma and validates local minute-based
ISO datetimes as one date/time before removing them from the title.

- Task filters and saved views (2026-11-30, the user's call): the tray holds a words field
  (title), From (Any, From notes, Not from notes), Kind, Time (Any, Earlier,
  No date: the tray holds only those) and a Views chip, above `.cal-tray-body` (`display: contents`, redrawn alone while typing).
  `schedule.taskMatches(task, filter, now)` is the pure rule; Earlier and No date show only
  matching rows and "N tasks hidden by this view" says what is held back; Hide completed is
  unchanged. Views are `{name, words, from, kind, time}` in `leo-views-tasks` (at most 20) with the
  current name in `leo-view-tasks`; an unknown kind, source or time reads as Any.
- Plain-English task filter (2026-11-30, the user's call): the same for the tray, setting From, Kind
  and Time; only the sentence and the filter names are sent, never task text.

- Event links (2026-11-30, the user's call): a `#/calendar?day=&event=` link opens the Calendar on
  that day with the event's details; if the event is no longer on the calendar a toast says
  "That event is no longer on your calendar." The event's details end with "In your notes", the
  notes that link any occurrence of that event's series, newest first.

## Boards
Board tabs show only their names (2026-11-16); columns keep their card counts.


- Storage mirrors standalone tasks: `<notes>/.leo/boards/<b…>.json` (name, columns
  `{id, name}`, 1-12) and `<notes>/.leo/cards/<c…>.json` (board, column, `rank`,
  title, subheading, description ≤8,000, priority `""|low|medium|high`). One JSON
  line per save, atomic, nofollow reads, newest `updated_at` wins, deletes are
  tombstones; a file counts only when its name is its id. Each card has its own
  file. No fixed count of boards or cards.

- Order is `rank` (f64). A move writes only the moved card (midpoint of its new
  neighbours, `boards::between`) unless the gap is gone, then `settle` renumbers that
  column. A card whose column was deleted elsewhere shows in the first column and
  is rewritten only when it moves. One mutex (`boards::writing`) serialises writes.

- API: GET/POST `/api/boards` (list with `cards` counts; a new board has To do, In
  progress, Done), GET/PATCH/DELETE `/api/boards/{id}` (PATCH `name`, `columns`
  `[{id?, name}]` in order; removed columns' cards go to `move_to` or the first
  column, appended in order; DELETE returns `{board, cards}`), POST
  `/api/boards/restore` (that body: Undo), POST `/api/boards/{id}/cards` (`id` +
  `rank` for Undo, else end of `column`, or `top`), PATCH/DELETE `/api/cards/{id}`,
  POST `/api/cards/{id}/move` `{board?, column?, after?}` (`after` missing = end,
  null = top, an id = just after it; another board keeps a same-named column, else
  the first). Export adds `leo/boards.json`.

- New board uses the existing sheet and controls like New folder (a heading, one
  full-width `.field` named Board name) and a small preview of the three starting columns; Enter and Create board
  submit the same request, and Cancel leaves the boards untouched.

- Page (redesigned 2026-11-06, the owner: "like a nice and simple jira kanban board"):
  the page fills the window and never scrolls itself. One header row (`kanbanHeadHtml`)
  holds the board tabs with count badges, a + for New board, Add column and the board's
  ⋯. The open board's tab is its name: `.kanban-title` edits in place inside it, so the
  name shows once, and the current tab is marked by the pencil underline of note rules (`.kanban-tab.on::after`; 2026-11-21, the user's call). A card is hovered, and open, with a one-step tone (`--step`); the open card also has a hairline all round (2026-11-25, the user's call, replacing an ink edge on its left). A tab is one click; a card dropped on a tab moves to that board, with
  Undo. `kanbanFit` shows whole tabs only, the open board's always among them, and puts
  the rest under "n more" (`#kanban-switch`, the shared dropdown; the tabs move to `.kanban-over`,
  and while a card is dragged they all show again and the row scrolls near its ends, so
  every board stays a drop target).
- Lanes all have one height, down to 20 px above the window's foot (`.kanban-layout`), with
  0 or 50 cards; the card list scrolls inside its lane once it fills it (dragging near its
  edge scrolls it) and Add card stays pinned under it at the foot. Lanes share the width
  equally (`flex: 1 1 0`) and narrow to 224 px, the width at which four lanes still fit
  a 1280 px window with the explorer open; past it the row scrolls sideways, with a fade on
  the side where more lies (`kanbanFade`) and a thin bar in the bottom margin. Each lane is
  tinted 12% of its colour over `--page` (`--lane`); text on it uses `--text` or `--lane-ink`,
  and cards are solid (`--raised`, a step lighter in dark). `kanbanTone`: to do blue, in
  progress amber, done green, blocked red, others by place; a column that would match or
  look like a neighbour (`KANBAN_NEAR`) takes the next place hue. The head is the name
  (edits in place) and count; ⋯ appears on hover and keyboard focus, Add card always shows, softened at rest
  (2026-11-07, the user's call), both always on touch.
  Cards show the title (three lines at most), the muted subheading, two lines of the
  description when there is one (`.kanban-has-text`) and the priority as one to three
  slanted pencil strokes before the title, the word kept as hidden text (2026-11-15), coloured
  by level so it reads at a glance (2026-11-16): low `--hue-0` blue, medium `--hue-amber`, high `--hue-red`. A
  dragged card tilts 1.5° while lifted and lands flat (none under Reduced Motion). Add
  card sits directly under the last card; its composer stays open for the next card (adds
  are queued so fast typing loses nothing). A redraw keeps each lane's scroll. ⋯ opens the shared `popupMenu`, the explorer's
  menu, for a column (rename, move left/right, delete moving its cards) and the board
  (rename, add column, delete with a second press, Undo). Add card picks a priority (reset
  after each card). Under 600 px lanes are 82vw and snap, and Add column lives in the ⋯ menu. A card opens in a side panel beside the board like a note
  (2026-11-02, the user's call: no modal; `#kanban-panel`, kept across board redraws, a
  full-screen layer under 760 px): title, subheading, status and board (the shared select
  menu), priority (`segmented`, `data-priority`), a borderless description (autosave after
  600 ms, on blur, and before Escape or × closes it; a save that cannot reach leo retries every 3 s
  and says "Not saved, will retry"), Delete with Undo. The description is
  the note editor itself (2026-11-06, the user's call: "render markdown the same as our
  notes"): `leoDoc.mount` on `#kanban-card-description` (rendered blocks, click a line to
  edit, checkboxes toggle), no outline, pictures, margin or note id. `description` stays plain
  Markdown in the card JSON; `onChange` feeds the same debounced PATCH, and the panel's `end()`
  stops the editor, saves and `destroy()`s it. Escape in a line only leaves the line (the panel
  checks `.line-edit`; events.js prevents every Escape, so `defaultPrevented` says nothing), and the
  next one closes; from the title or subheading one press closes. An edited line never hangs its
  `##` into the panel's edge. Closing, opening another card, moving to another board and leaving the
  page first `settle` every field (`kanbanLeavePanel`, `kanbanSettlePanel`): a failed save or a
  description over `KANBAN_MOST_DESCRIPTION` keeps the panel, the address and the text, with the
  reason in `#kanban-card-problem`, so the server's 400 can never cost text. Dragging the open card to
  a board tab settles it first (2026-11-06; a refusal keeps the card where it was); a refused departure
  puts back the board's own address, not the old one; opening a card re-checks the panel after each
  settle, so quick clicks mount one panel; hiding or quitting flushes the fields (`panel.flush`) and an
  unsaved or over-limit field keeps the close warning (`panel.dirty`). An over-limit card offers Discard these changes, the one way out that drops text (2026-11-06). A board fetched after a change is
  dropped if a write began meanwhile (`kanbanWrite`, `kanbanRefresh`). Status, priority and Delete show at
  once and go back with the error when the save fails (only the newest priority choice is put back; a delete
  ignores the card's earlier pending moves and returns the card to its place). When the page is under 800 px wide
  (Felix or the explorer beside it) an open card panel takes the whole page and the board is hidden
  (container query on `#app`), so no sliver of it shows.
  A click outside the panel closes it through the same leave as Escape and Close (2026-11-21, the user's call):
  a failed save keeps it open, a click on another card switches it, and menus, sheets and the note list
  inside it are not outside. Focus returns to the card when it fell to the page.
  The card on the board still previews the raw text.

- Dragging is pointer events, not HTML drag and drop: mouse/pen lift past 5 px,
  touch after a 300 ms hold (a swipe still scrolls). The real card is the placeholder
  slot moving through the lists; a copy follows the pointer; the rows scroll sideways
  and lanes vertically near edges; pointer capture is on `#app`
  (moving the card in the DOM would drop capture). It ends on pointerup, cancel,
  lost capture or a move with no button; Escape puts it back; the click after a
  drop is swallowed; leaving the page mid-drag cancels. Columns drag by their name
  bar. Keyboard: Enter opens a card, Alt+arrows move it. After a move the board is
  fetched again so renumbered ranks are known. The Tasks panel hides on Boards.
- Filters and saved views (2026-11-30, the user's call): a row under the header holds a words
  field (title, subheading and the description face, case-insensitive), Priority and Column
  `.select-control`s and a Views chip. Filtering is page-side over the loaded faces
  (`kanbanMatches`, `kanbanFilterOf`; `kanbanCardsIn` returns shown cards, so counts, drags
  and keyboard moves see only them; hidden cards are not drawn and never change). Views
  (`viewsStore`, `viewsMenu` in popup-menu.js, shared with the Calendar tray) are
  `{name, words, priority, column}` in `leo-views-<board id>` (at most 20) with the current name in
  `leo-view-<board id>`; editing a field clears the current name, a saved column or priority
  that no longer exists reads as Any, and Save view, Rename view and Delete view refuse an empty
  or clashing name and a 21st view with a sentence. The filter is restored from the current view
  when a board opens.
- Plain-English filter (2026-11-30, the user's call): Enter in the words field with 3 or more words
  turns the sentence into the Priority and Column filters through the quick model; the field then
  keeps only the words it found. Only the sentence and the filter names are sent, never card text.
  A sentence it cannot use shows a message and leaves the filters as they were.

- Tests: `src/tests/boards.rs`, unit tests in `boards.rs`, `tests/browser/boards.spec.js`
  (fixture: real CSS and boards.js over an in-memory API; desktop and webkit) and
  flows.spec.js (real server: drag, reload, API contract).


## Settings, Keeping, setup

- Settings (`SettingsApi`, `leo_host::WebSettings`): one model picker
  per AI with prices and effort chips.

- Memory section (2026-11-30, the user's call): `#/settings/memory` follows Felix in the
  leo group (book icon) with one card, What Felix remembers; see Felix.

- Theme (2026-10-14, the user's request): Settings → Appearance picks Match
  this device, Light or Dark, kept per browser in `leo-theme`. Theme and Felix
  are rows of picture cards (2026-11-06, the owner's screenshots:
  `choiceCards` with `action`/`key`, so the buttons keep `theme-pick`,
  `felix-pick` and `aria-pressed`): Theme previews are inline SVG in
  fixed light and dark surfaces (Match device is split), Felix shows
  `felix-preview cute-look` / `demon-look` (the mood code skips them); Felix's two cards span the row like the others,
  their previews a wide, short strip (2026-11-16, the user's call). No footnote. Each has a row reset (`settingReset`,
  a small icon button that shows only while the value differs from
  `APPEARANCE_DEFAULTS`: Match device, Cute; `data-action="setting-reset"`,
  named "Reset <setting> to default"). Text size and Felix's lettering
  (2026-11-06, the user's request) are two more rows in `theme.js` (`READING`,
  stored like Note width in `leo-text-size` / `leo-felix-letters`, set as
  `html[data-text-size]` / `[data-felix-letters]` before paint, default key
  removed). Small .9, Medium 1, Large 1.12 set `--read`; only reading text
  multiplies it (`.prose`, headings, code, tables, line editor, `.margin-felix`,
  `.margin-you`, Felix's chat answers), so chrome keeps its size and line
  heights stay unitless. Lettering moves `--felix-letters` (`--voice`, Newsreader, or
  `--writing-font`, Instrument Sans) for answers and margin notes only; the hello text keeps
  `--voice`. Cards are `.read-sample` HTML, really at size. Add one only where the default is real. `/theme.js`
  loads in `<head>` (before any paint, no inline script under the CSP) and
  sets `html[data-theme]`; the dark colours apply under
  `prefers-color-scheme: dark` unless `data-theme="light"`, and always with
  `data-theme="dark"`. Anything drawn in JavaScript asks `leoTheme.dark()` and
  redraws on `leoTheme.onChange` (Mermaid diagrams), never
  the media query directly. Print overrides with `:root:root` so a PDF is
  always light.

- Updates & about (2026-11-06, the owner: clean it up): the version sits beside
  the Updates title; one status row has the state, when it was last checked and
  Check now (Download or Restart when they apply); two switches; one hint that
  updates wait for recording and dictation, then Leo reopens. About Leo lists the
  notes and speech-model folders as rows whose path is truncated in the middle
  (selectable, full path on hover; the app has no reveal or copy action), the
  unsigned-copy warning as a compact amber notice, `leo uninstall` as
  one row (`leo update` removed 2026-11-17), and Release notes in the card header. The card ends
  with a colophon (2026-11-15): "Your notes are Markdown files on this computer.",
  Version, Note text (Instrument Sans), Felix's voice (his current lettering: Newsreader, or Instrument Sans when Felix writes in the notes' letters) and Licences with a
  NOTICE link, all in the system sans.

- Keeping (`keeping.rs`, `app/keeping.js`; 2026-11-05, the user's call, replacing
  the Storage page, its `/api/storage` routes, areas and `Housekeeper` actions;
  files and tables only Storage managed stay on disk untouched): Settings →
  Data → Keeping sets how long leo keeps each kind of data (`/api/keep`, one list
  of 7/30/90 days, 1 year or Forever for every row): Trash, Chats with Felix,
  Uploaded files, Recording transcripts, Unfinished recording audio; then Export
  notes (zip of notes, optional uploads, chats, trash; never config or keys).
  Each row says what it is and what survives. Shortening a period asks first
  with a count from POST `/api/keep/preview` (`keeping::would_delete`, deletes
  nothing; `keep-now`/`keep-cancel`, Cancel puts the select back) and says the
  deletion cannot be undone. One save runs at a time: the selects are disabled
  while a preview or save is pending, and a failed save redraws the saved
  values. Restore tasks is a real button; a zip or a file without task ids is
  refused with what to pick instead. A card lists edits kept in this window
  that could not be saved, with Try again and Discard (`saving.discardAll`).
  Forever deletes nothing. Expiry runs when the engine starts (`start_in`),
  once a day (held in `Background`, stopped with the engine) and right after
  POST `/api/keep` (`keeping::expire_now`): uploads (files under
  `<data>/attachments/<note-id>/` older than N days by modification time; the
  folder and the note are never touched), transcripts (folders in
  `recording-sources/` by folder time) and unfinished audio
  (`record::Housekeeper::old_recordings`, each with `Pending.started`, then
  `discard_recordings` in batches of 256, plus `expire_kept_audio` for saved sessions and recording folders whose metadata is
  missing or damaged, older than the same age; the preview counts all of them; the session in use, by `RecordJob::session_id`, and
  locked sessions are skipped). DELETE `/api/record/{id}` also deletes a
  waiting recording that has no job; the Record page offers it on each row.
  Every pass is bounded, never follows symlinks, stays in its folder and
  skips an item it cannot delete. Trash expires as before; chats expire in the daily pass.
  `Housekeeper` now lives in `record.rs` (pending and discard only).

Trash: Delete for good and Empty trash skip a trashed file they cannot delete
and remove the rest; POST `/api/trash/delete` answers `{deleted, failed}` and the
toast then reads "Deleted N notes for good. M could not be deleted: check the
permissions of leo's notes folder." Folders left empty inside the trash are removed.
A trashed file leo cannot read shows as a row with its file name and "leo cannot
read this file", with Delete for good and its checkbox but no Restore; the select
bar's Restore is disabled when every picked row is such a file. POST
`/api/trash/restore` answers `{restored, unreadable}`, and the toast then adds
"M could not be restored: leo cannot read the file."
A note's row says how many pictures it carries (" · N pictures"); they come back with
it. A picture nothing links is moved into the trash after the trash period and is then a
row of its own, named after its file, "Picture · removed from its note": Restore puts the
file back (and it is not moved again until a note links it and then stops), Delete for good
removes it, and a link written anywhere brings it back by itself. Older pictures leo did not
record saving that nothing names are rows "Picture no note uses", with Delete for good only.
Files of a note that expired or left outside leo are a row "Files of a removed note" with
Restore (keeps them for good) and Delete for good.
Empty trash removes every note, the pictures only they carried and every picture row; the
head and the confirm sheet count notes and pictures. A note leaving the trash by Keeping's
period takes everything that depends on it, as Delete for good does.

Writing Settings offers Ollama, Codex and Claude Code. Removed AGY/Copilot
choices and sign-in commands are unavailable; legacy saved profiles stay on disk
untouched. Speech choices are local only; speech key controls are absent. Credentials never reach the page or note exports.

`usage::Usage` keeps content-free counts in memory since server startup, and saves tokens by day, purpose and model in `usage_days` for 90 days (Settings → Felix activity switches between 24 hours, 7, 30 and 90 days, default 30); every request (`usage_calls`: time, purpose, model, tokens, failed, duration) and tool call (`usage_tools`) is also kept 90 days, so the 24 hour view has hourly bars and More detail follows the chosen period (`Usage::recent`), separated
by answer, continuation, recovery, grading, summary, other writing and quick review.
Settings shows token/cache counts, unreported/estimated usage, tool failures/reused
reads, and median/p95 timing from at most 64 samples per category. Native agents
may make additional internal requests; these are not subscription-balance estimates.

Sign in and Install (2026-11-09): onboarding's writing status row and Settings → Writing AI's card offer
Sign in (POST `/api/app` `sign_in`, provider checked in `app_settings::call`) or an Install link (`INSTALL_URL`);
after Sign in, `signIn` polls `/api/writing?probe=signin` every 3 s for at most 2 minutes, then offers Check again
(one probe), and stops when the view closes. The card offers Sign in only when the plan is not signed in; for a
refused login (`plan.refused`) Sign in starts no check, since the probe cannot tell: Test connection, any answer, or a probe that says signed out clears it.
Writing AI shows detected Codex/Claude accounts with bounded CLI sign-in checks,
5-hour/7-day meters, reset times and the age of saved usage. Detection never
changes the chosen provider; unknown or absent limits are stated explicitly.

`Powers.speech` implements service-free `SpeechApi::{view,change}` over
GET/POST `/api/speech`, behind the session gate with bounded JSON input.
Handlers run model work outside async/store locks and return JSON for every
success and actionable errors. The initial model card uses existing settings
components; progress refreshes only that card, leaving other settings fields
and their carets intact. `native-recording.test.js` covers native source choice
and clipboard screenshots; it runs with the recording node tests.

`Powers.ollama` implements `OllamaApi::{view,pull}` (leo-host over
`leo_services::ollama`) behind session-gated GET/POST `/api/writing/ollama`: the view
(installed, running, memory, free disk, catalog with fit/recommended/pulled) plus
the current pull. POST `{action:"pull",model}` refuses models not in the catalog,
TooBig ones and a second concurrent pull (409); `{action:"cancel"}` marks it cancelled
at once, and a stale pull thread can no longer write. Writing AI with Ollama shows
the install link (re-checked every 5 s while not running), then the model cards
(`.onboarding-model` markup); a finished pull is saved as the model through the
picker's `changeSetting`; in setup a finished pull or a clicked downloaded card is only picked and
Use sends it as `model` with the provider. Choosing Ollama keeps an installed configured model, else
saves the sent or first installed one. Tests: `src/tests/ollama.rs`, `settings-lifecycle.test.js`, `onboarding.test.js`.

`Powers.dictation` implements `DictationApi::{view,change}` over session-gated
GET/POST `/api/dictation` (200 KB input, blocking work off async tasks). Desktop
provides settings, devices and native actions. The existing database owns the
`dictations` table: insert and twenty-row eviction share a transaction; Copy
resolves a stored ID and discards page-supplied text; Clear removes local rows.
Nothing becomes a note or sync file. Card polling updates shortcut status and
history only; fields, drafts, focus and caret survive. There is no Save button
(2026-11-02, the user's call): every change saves at once and Custom words saves
700 ms after typing stops, in order (`saveDictation` chains saves so the last
wins), with a brief "Saved" in the card header. Local popup rendering
and settings helpers have node tests in `dictation.test.js`.
A Recent dictations row edits in place (`{action:"edit",id,text}` updates the `dictations` row and sets its `edited` flag; unknown id refused); the new words in a fix are offered as up to three chips that append to Custom words (≤200). leo never watches other apps: corrections come only from this list.

Settings look (2026-11-02, the user's call, stageshow's craft rules; redone
2026-11-04): group labels in sentence case, no "Settings" title in the section
list (the bar says it), no card title repeating the page title, labels on one
line with controls hugging their content at the right edge; a card under 500 px
stacks segmented rows (container query), and switch rows stay inline on phones. Neighbouring switch rows share one raised
panel split by an inset hairline (a lone switch row is a one-row panel; 2026-11-15).
`.set-card` is a tinted group (`--tint`, no border, no shadow, no rule between
rows: space separates them, except the Felix activity More detail table, speech model
rows (a hairline between models, 2026-11-09, the user's call), its
Running now rows (`run-row`) and tools-line hairlines; inputs, selects and plain buttons inside it fill
with `--raised`). Inputs keep their border; nothing else in Settings' own layout
has a 1px rule (the Trash list, Calendar form and menus included).
Selection is ink (segment and nav pills are `--raised`, switches `--text`);
indigo stays for focus, links and the search pulse. Writing AI uses a pen icon,
never a sparkle.
Settings is a centered navigation-and-content grid. The nav and section are
centered together, without an asymmetric window background band or measured edge.
Settings `main` is the named container `settingsmain` (2026-11-07), so Felix and
the explorer opening change the layout without a window resize. From 930 px of
main the nav is the labelled, sticky 220 px column with the gliding pill (it keeps
its own scroll); from 480 to 929 px the section links are wrapping chips above the
content in one centred 760 px column (not sticky, no pill, active chip `--raised`
with an inset `--line` ring), each group's links on a row beside its label (2026-11-15,
the user's call: keep the categories); under 480 px each label sits above its links and
the nav scrolls with the page. Cards have 20 px gaps. The current section stays visible, and
search results replace the chips while searching. Keeping rows share one 150 px
select width and stack under 500 px of card content.

Owner decisions, 2026-11-07 (small-display pass): Felix's starters are a list of rows with a chevron, no outline (2026-11-21, the user's call); the Chats list becomes an
overlay below a 490 px panel, and `.chat.slim`
(chat column under 440 px) trims padding and keeps Felix's lane only beside the
row directly above the composer. Writing AI providers are logo cards
(`choiceCards` with an icon, scoped `.providers`); Codex and Claude Code models
are listed newest release first, then most capable first (the Rust list stays
cheapest-first: `models.first()` is the quick model; with Codex chosen the list is what
Codex's `model/list` answers, else the Rust list); Ollama models largest
first, an Ollama cloud model (name has `cloud`) priced "Ollama cloud, leaves this computer"
with the provider card and privacy line saying it leaves the computer, and Claude Code's note
adding how it was signed in (`signed_in_with`, `plan_login`; 2026-12-04, the user's call). Felix activity is a dashboard (period switch, stat tiles, tokens-per-day
bars scaled to `faNiceMax` with three labelled gridlines and dates under the bars,
model and purpose as ranked rows with thin share bars (2026-11-21, the user's call: no donut), Running now, and the chosen period's timing, failures
and tools under a closed More detail; 24 hours shows hourly bars, 2026-11-09). Models are coloured by maker (2026-11-08, the user's call: `faFamily`, a
name with `:` is local first, then GPT, then Claude; `--fam-openai|claude|local-1..3`,
per-theme ramps at 3:1 or more; a fourth model of one maker and Other are hatched);
purpose keeps `--chart-*`. Running now is one line when empty and otherwise lists
the processes leo owns from `GET /api/processes`, grouped by kind, polled every
10 s without counting as use, never sending arguments to the page). Health is
one card: a head sentence, problem rows with their fix and button, then ready
checks as tiles; a passed check (and the all-passed head) is ticked with the
task tick's pencil stroke in ink (`.pencil-tick`, 2026-11-15), while problem rows
keep their amber or red sign. "See it larger" opens a reply's figures in the full-window
viewer. Settings, General has Quit leo on Windows only (2026-11-25, with the
menu bar and tray icon gone); on a Mac the app menu quits.

Settings search (2026-11-04, after T3 Code): `SETTINGS_INDEX` in
`settings-navigation.js`, next to `SETTINGS_SECTIONS`, is plain data of
`{section, label, keywords, id}`, one entry per setting a person can name. Its
`id` is the `data-find` attribute on that row or card in the page markup;
`settings-navigation.test.js` fails when an entry names a section that does not
exist, a duplicate id, or an id no source draws (the Shortcuts section's
`shortcut-quick`, `shortcut-new`, `shortcut-ask` and `shortcut-dictation` rows
included). Add the entry and the
`data-find` together. Filtering is local and case-insensitive (every typed word
must appear in the label or keywords; a label that starts with the query comes
first). The input is a combobox with `aria-activedescendant` over a listbox of
rows (label, then the section as a second line); arrow keys move, Enter picks,
Escape clears (and is swallowed while a query is typed), an empty result says
so, and the query lives in `settingsFind` so redraws keep it. Choosing a result
sets the route if needed and `seekSettingsTarget` waits (MutationObserver on
`#app`, 2.5 s, then falls back to the page heading) until `[data-find]` exists
inside that section's own element, so the placeholder-then-content double draw
cannot lose it; then it waits for the arrival animation, scrolls the target to
the centre, focuses it (`tabindex=-1`) and rings it once with `pulse(target, { ring: true })`;
Reduced Motion skips the pulse and shows an outline until blur. Routes stay `#/settings/<section>`; Keeping
and Trash (Data) keep their controllers inside the same frame, `#/trash` still
works, and a bare `#/settings` never reopens Trash. Redraws retain field drafts,
focus and selection, including textareas. App polling updates native status and a
ready-update banner without replacing focused controls. `app/refresh.js` reconciles
settings and explorer panels by stable keys, retaining native controls, file
selections and unchanged rows through async updates. Custom select buttons and open
menus retain their native elements and focus through reconciliation. Dictation autosaves snapshot the draft and page generation
before queuing or debouncing, so navigation cannot lose edits or update a later page.
Settings navigation stays between sections.

First-launch setup
(`onboarding.js`, 2026-11-02, the user's request: like other dictation apps) is a
three-step `modal` sheet (a backdrop click never dismisses it; Escape still does)
with an Access → Speech model → Writing AI stepper. The Access page lists Microphone and macOS
Accessibility with icons; each row turns its button into Allowed with a pencil
tick in ink as soon as the 1 s poll sees it (the tick writes on over 160 ms only
when the row flips from not allowed, never on first paint or under Reduced Motion). Continue needs only the microphone, or a microphone
state the system cannot report (Windows often says `unknown`; `unavailable` in
test sessions); Accessibility is optional. A denied microphone shows Open System
Settings (macOS ignores a second request). Skip setup finishes all three flags.
The model page shows the catalog as selectable cards (Recommended, or All, with
the Settings rating meters), preselecting the in-use or first recommended model,
with one action bar: Download and use · size (uses the model and finishes when the
download ends), a progress bar with Cancel, or Use and finish. Writing AI shows the
Settings provider cards preselected (signed-in Claude Code, Codex, Ollama with a model),
a status row, Skip for now and Use <Name> (Ready, or installed with sign-in unknown), plus the dictation shortcut hint
(`dictateHint`, also under the empty home's ask field). Download polling updates chips and the bar in place so a click is never
lost to a replaced button. Back returns to Access. The existing three completion
flags remain compatible, and late responses cannot dismiss another sheet or page.
Speech models show In use, every Downloaded file and filtered All models cards.
Rows show escaped catalog descriptions, languages, size, streaming support and
measured accuracy/speed with themed meters; unknown scores stay unmeasured.
A remembered Keeping section at the Settings root keeps Settings selected and
Escape returns to the previous note; only the explicit Keeping route selects Keeping.

Usage keeps a single provider column with compact Session/Weekly rows: remaining
percentage at left, a muted provider-colored bar and reset time at right. The
dialog has no nested settings card or setup prose; unknown readings stay explicit.
Usage (2026-11-06, the owner: no small modal that grows): the sheet opens at its final
size (`min-height`) with `.skeleton` shaped as two plans of two rows (pencil lines on the skeleton loop), then the saved
readings come in with `cascade`, first draw only. Refresh and Close are icon buttons (labels
kept; the breathing leo mark replaces the arrows while busy); "Plan limits" is a muted subtitle,
and "Updated …" sits in each plan's header (`planUpdated`). A window past its reset says
"Reset", one never read says "Not read yet", both with "Refresh to check". Opening POSTs
`/api/settings/usage` with `{}`; the Refresh button POSTs `{ "claude": true }`; a `note` in the
response shows as a quiet line. Usage and New task share the `sheetroom` container on both
`.scrim` and `.scrim-gone`, so a closing ghost keeps its layout.

Ordinary Settings reads never refresh coding-plan limits. Usage first draws saved
readings, then POSTs `/api/settings/usage`, behind the session gate and one refresh
slot, with blocking CLI work outside store locks. Failed refresh leaves saved
meters visible; responses from closed sheets or old page generations are ignored.


## Combining notes

Note combining sizes source parts by the writing provider’s graph context budget
(at most 20,000 characters per source and 40,000 per request), up to 480,000
input characters and 128 requests. Fenced code and display maths
stay whole; oversized protected sections pass through verbatim. Parts are joined
without a growing full-note remerge, and every part uses the existing preservation
checks. Two combines may run at once, with a 15-minute between-request deadline;
any failed part leaves both source notes unchanged. Review, version checks,
transcript copies and Undo still apply. A note of any size saves (up to `TEXT_BYTES`, 512 MiB, the engine's memory bound for one request).


## Retired interview practice

Interview coding practice, its style, tools, workspaces and runtime downloads were
removed by user decision. Felix retains quiz and ask_user cards, marking,
study sessions and review. Shared progress meters, source-more, Mermaid,
KaTeX, margin notes and board tools remain independent of the retired feature.

Legacy interviews, interview_keys and interview_problem_undo tables and their rows
remain in leo.db, unused and never purged or migrated away. Old interview-style
chats open normally; their saved cards show a short retirement message. Old routes
and remembered places fall back to the note workspace. Stale
leo-interview-* localStorage keys stay untouched. Downloaded runtimes remain on
disk, untouched.
