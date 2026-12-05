(function (root) {
  'use strict';

  const md = root.leoMarkdown;
  const ed = root.leoEditing;

  function caretBox(area, at, to = at + 1) {
    const style = getComputedStyle(area);
    const mirror = document.createElement('div');
    for (const p of ['boxSizing', 'width', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'lineHeight', 'textTransform', 'wordSpacing', 'tabSize', 'textIndent']) mirror.style[p] = style[p];
    Object.assign(mirror.style, { position: 'absolute', visibility: 'hidden', whiteSpace: 'pre-wrap', overflowWrap: 'break-word', top: '0', left: '-9999px' });
    mirror.textContent = area.value.slice(0, at);
    const mark = document.createElement('span');
    mark.textContent = area.value.slice(at, to) || '.';
    mirror.append(mark, area.value.slice(to));
    document.body.appendChild(mirror);
    const box = area.getBoundingClientRect();
    const frame = mirror.getBoundingClientRect();
    const spot = mark.getBoundingClientRect();
    const dx = box.left - frame.left - area.scrollLeft;
    const dy = box.top - frame.top - area.scrollTop;
    const rects = [];
    for (const { left, right, top, bottom } of mark.getClientRects()) {
      const line = rects.at(-1);
      if (line && top + dy < line.bottom) line.right = Math.max(line.right, right + dx);
      else if (right > left) rects.push({ left: left + dx, right: right + dx, top: top + dy, bottom: bottom + dy });
    }
    mirror.remove();
    return { x: spot.left + dx, y: spot.bottom + dy, rects };
  }

  function caretMenu({ id, label, pick }) {
    const menu = { area: null, box: null, at: 0 };
    const place = () => {
      const { area, box, at } = menu;
      const spot = caretBox(area, at);
      const high = parseFloat(getComputedStyle(area).lineHeight) || 24;
      box.style.left = `${Math.max(8, Math.min(spot.x - 12, root.innerWidth - box.offsetWidth - 8))}px`;
      box.style.top = `${spot.y + 6 + box.offsetHeight > root.innerHeight - 8 ? Math.max(8, spot.y - high - box.offsetHeight - 6) : spot.y + 6}px`;
      return spot;
    };
    menu.move = (i) => {
      menu.active = i;
      const row = menu.box.querySelector(`#${id}-${i}`);
      for (const other of menu.box.querySelectorAll('[data-row]')) other.setAttribute('aria-selected', String(other === row));
      if (row) menu.area.setAttribute('aria-activedescendant', row.id);
      else menu.area.removeAttribute('aria-activedescendant');
      row?.scrollIntoView({ block: 'nearest' });
    };
    menu.show = (area, at, html, active = 0) => {
      if (menu.area !== area) {
        menu.close();
        const box = document.createElement('div');
        box.className = 'popup-menu slash-menu';
        box.id = `${id}-menu`;
        box.setAttribute('role', 'listbox');
        box.setAttribute('aria-label', label);
        box.addEventListener('mousedown', (e) => e.preventDefault());
        box.addEventListener('click', (e) => {
          const row = e.target.closest('[data-row]');
          if (row) pick(Number(row.dataset.row));
        });
        document.body.appendChild(box);
        Object.assign(menu, { area, box });
        area.setAttribute('aria-controls', box.id);
        addEventListener('scroll', place, true);
      }
      menu.at = at;
      menu.box.innerHTML = html;
      const spot = place();
      menu.move(active);
      if (!menu.box.dataset.shown) {
        menu.box.dataset.shown = '1';
        root.leoMotion?.unfold(menu.box, spot);
      }
    };
    menu.close = () => {
      const { area, box } = menu;
      if (!area) return;
      menu.area = null;
      removeEventListener('scroll', place, true);
      area.removeAttribute('aria-activedescendant');
      area.removeAttribute('aria-controls');
      for (const named of [box, ...box.querySelectorAll('[id]')]) named.removeAttribute('id');
      box.className = 'popup-menu-gone slash-menu';
      box.setAttribute('aria-hidden', 'true');
      box.inert = true;
      if (root.leoMotion) root.leoMotion.fold(box, () => box.remove());
      else box.remove();
    };
    return menu;
  }

  function mount(container, { source, onChange, placeholder, dir = '', onPictures = null, onSelection = null, outline = null, noteTools = false, menu = null, foldKey = '', pictureText = null, active = () => true, scroller = root }) {
    let lines = String(source || '').replace(/\r\n?/g, '\n').split('\n');
    let blocks = [];
    let rendered = [];
    let editing = null;
    let boxMemo = null;
    const scrolled = () => (scroller === root ? root.scrollY : scroller.scrollTop);

    const MOST_UNDO = 200;
    const TYPING_PAUSE = 1000;
    const TYPING_GROUP = 4000;
    const past = [];
    const future = [];
    let wholeText = lines.join('\n');
    let wholeSince = [];
    let typingGroup = null;
    let typing = { in: null, last: 0, since: 0 };
    let docVersion = 0;
    let joined = wholeText;
    let joinedAt = 0;

    function joinedText() {
      if (joinedAt !== docVersion) {
        joined = lines.join('\n');
        joinedAt = docVersion;
      }
      return joined;
    }

    function spanOf(start, before, after) {
      const most = Math.min(before.length, after.length);
      let from = 0;
      while (from < most && before[from] === after[from]) from++;
      let tail = 0;
      while (tail < most - from && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
      if (from === before.length && from === after.length) return null;
      return { start: start + from, removed: before.slice(from, before.length - tail), inserted: after.slice(from, after.length - tail) };
    }

    function spliced(pieces, { start, removed, inserted }) {
      const end = start + removed.length;
      const out = [];
      let at = 0;
      let placed = false;
      for (const piece of pieces) {
        const from = at;
        at += piece.length;
        if (at <= start || from >= end) {
          if (from >= end && !placed) { out.push(inserted); placed = true; }
          out.push(piece);
          continue;
        }
        if (from < start) out.push(piece.slice(0, start - from));
        if (!placed) { out.push(inserted); placed = true; }
        if (at > end) out.push(piece.slice(end - from));
      }
      if (!placed) out.push(inserted);
      return out;
    }

    const applyAll = () => wholeSince.reduce(spliced, [wholeText]).join('');

    function remember(span) {
      if (!span) return;
      past.push(span);
      if (past.length > MOST_UNDO) past.shift();
      wholeSince.push(span);
      if (wholeSince.length > MOST_UNDO) {
        wholeText = applyAll();
        wholeSince = [];
      }
    }

    function closeGroup() {
      if (!typingGroup) return;
      remember(spanOf(typingGroup.offset, typingGroup.before.join('\n'), typingGroup.after.join('\n')));
      typingGroup = null;
    }

    function widen(at, removed, added) {
      const g = typingGroup;
      const lo = Math.min(g.at, at);
      const hi = Math.max(g.at + g.after.length, at + removed.length);
      const before = (k) => (k < at ? lines[k] : k < at + removed.length ? removed[k - at] : lines[k - removed.length + added.length]);
      const above = [];
      for (let k = lo; k < g.at; k++) above.push(before(k));
      const below = [];
      for (let k = g.at + g.after.length; k < hi; k++) below.push(before(k));
      g.before = above.concat(g.before, below);
      if (lo < g.at) g.offset = lineStart(lo);
      g.at = lo;
      g.after = lines.slice(lo, hi - removed.length + added.length);
    }

    function typed({ at, removed, added }) {
      let delta = 0;
      for (const line of removed) delta -= line.length + 1;
      for (const line of added) delta += line.length + 1;
      let same = removed.length === added.length;
      for (let k = 0; same && k < added.length; k++) same = removed[k] === added[k];
      if (same) return;
      const now = Date.now();
      const keystroke = Math.abs(delta) <= 1;
      future.length = 0;
      if (typingGroup && keystroke && editing && typing.in === editing.area && now - typing.last < TYPING_PAUSE && now - typing.since < TYPING_GROUP) {
        typing.last = now;
        widen(at, removed, added);
        return;
      }
      closeGroup();
      typing = { in: keystroke && editing ? editing.area : null, last: now, since: now };
      typingGroup = { at, before: removed.slice(), after: added.slice(), offset: lineStart(at) };
    }

    function rebuilt() {
      closeGroup();
      const before = applyAll();
      const next = lines.join('\n');
      wholeText = next;
      wholeSince = [];
      joined = next;
      joinedAt = docVersion;
      typing = { in: null, last: 0, since: 0 };
      const span = spanOf(0, before, next);
      if (!span) return;
      future.length = 0;
      past.push(span);
      if (past.length > MOST_UNDO) past.shift();
    }

    function changed(edit) {
      docVersion++;
      startsFrom(edit ? edit.at : 0);
      if (edit) typed(edit);
      else rebuilt();
      container.classList.toggle('doc-empty', !lines.some((line) => line.trim()));
      onChange(joinedText);
      outlineLater();
    }

    function restore(text, from, to) {
      stop();
      typingGroup = null;
      typing = { in: null, last: 0, since: 0 };
      lines = text.split('\n');
      wholeText = text;
      wholeSince = [];
      docVersion++;
      joined = text;
      joinedAt = docVersion;
      onChange(joinedText);
      outlineLater();
      draw();
      if (lineOf(from) !== lineOf(to)) selectSpan(from, to);
      else editSpan(from, to);
    }

    function undo() {
      if (!past.length && !typingGroup) return false;
      if (editing) stop();
      closeGroup();
      if (!past.length) return false;
      const span = past.pop();
      const now = joinedText();
      future.push(span);
      restore(now.slice(0, span.start) + span.removed + now.slice(span.start + span.inserted.length), span.start, span.start + span.removed.length);
      return true;
    }

    function redo() {
      if (!future.length) return false;
      if (editing) stop();
      const span = future.pop();
      const now = joinedText();
      past.push(span);
      restore(now.slice(0, span.start) + span.inserted + now.slice(span.start + span.removed.length), span.start, span.start + span.inserted.length);
      return true;
    }

    function historyKey(e) {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return false;
      const key = e.key.toLowerCase();
      if (key === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return true;
      }
      if (key === 'y' && e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        redo();
        return true;
      }
      return false;
    }

    function listStarts(levels) {
      const firsts = [];
      return levels.map((level, i) => {
        if (level < 0) {
          firsts.length = 0;
          return undefined;
        }
        firsts.length = level + 1;
        const found = lines[i].match(/^\s*(\d+)[.)]/);
        if (!found) {
          firsts[level] = null;
          return undefined;
        }
        if (firsts[level] == null) firsts[level] = Number(found[1]);
        return firsts[level];
      });
    }

    function renderBlock(block, boxes, levels, starts) {
      const text = lines.slice(block.start, block.end).join('\n');
      if (!text.trim()) {
        const lone = lines.length === 1;
        return lone ? `<p class="placeholder">${md.escape(placeholder || 'Write, or paste anything')}</p>` : '<p class="blank">&#8203;</p>';
      }
      return md.render(text.replace(/^\s+/, ''), {
        boxOffset: boxes,
        dir,
        depth: block.kind === 'line' ? Math.max(levels[block.start], 0) + 1 : 1,
        after: block.kind === 'line' && levels[block.start - 1] >= 0,
        first: block.kind === 'line' ? starts[block.start] : undefined,
        noteTools,
      });
    }

    function draw() {
      blocks = ed.splitBlocks(lines);
      const levels = ed.listLevels(lines);
      const starts = listStarts(levels);
      let boxes = 0;
      const tail = container.querySelector('.doc-tail');
      rendered = blocks.map((block, i) => {
        const text = lines.slice(block.start, block.end).join('\n');
        const level = block.kind === 'line' ? levels[block.start] : 0;
        const before = boxes;
        for (let at = block.start; at < block.end && at < lines.length; at++) if (ed.isBox(lines[at])) boxes++;
        const key = JSON.stringify([block.kind, text, before, level]);
        const old = rendered[i];
        if (old && old.key === key && old.el.isConnected && !old.el.classList.contains('editing')) {
          old.el.dataset.start = String(block.start);
          return old;
        }
        const el = document.createElement('div');
        el.className = `blk blk-${block.kind}`;
        el.dataset.start = String(block.start);
        el.dataset.i = String(i);
        if (level > 0) el.style.marginLeft = `${level * 1.5}em`;
        const html = renderBlock(block, before, levels, starts);
        el.innerHTML = html;
        if (html.includes('note-img')) {
          wrapBesidePictures(el);
          if (pictureText) readPictures(el);
        }
        if (old && old.el.parentNode === container) old.el.replaceWith(el);
        else container.insertBefore(el, tail);
        return { key, el };
      });
      for (const el of container.querySelectorAll('.blk')) {
        if (Number(el.dataset.i) >= blocks.length) el.remove();
      }
      container.classList.toggle('doc-empty', !lines.join('').trim());
      if (!tail) {
        const end = document.createElement('div');
        end.className = 'doc-tail';
        end.dataset.tail = '1';
        container.appendChild(end);
      }
      outlineScroll();
      applyFolds();
    }

    let outlineTimer = 0;
    let outlineFrame = 0;
    let outlineKey = '';
    let outlineWide = null;
    let outlineRows = [];
    const outlineFolded = new Set();
    const outlineChevron = outline && outline.querySelector('summary > svg') ? outline.querySelector('summary > svg').outerHTML : '';
    const outlineNav = outline && outline.querySelector('nav');
    const outlineDetails = outline && outline.querySelector('details');
    const outlineTicks = outlineNav ? document.createElement('button') : null;
    const outlinePreview = outlineNav ? document.createElement('div') : null;
    const outlineUpArrow = outlineNav ? document.createElement('button') : null;
    const outlineDownArrow = outlineNav ? document.createElement('button') : null;
    let outlineStart = 0;
    let outlineAt = -1;
    const outlinePlaced = { top: null, center: null };
    let outlineButton = null;
    let outlineTick = null;
    let outlineFollowed = null;
    let outlineLanding = null;
    let outlineIndex = null;
    let outlineMotion = null;
    let outlineClosing = false;
    let outlinePointerType = '';
    let outlinePreviewMotion = null;
    let outlinePreviewClosing = false;
    if (outlineTicks) {
      outlineTicks.className = 'outline-ticks';
      outlineTicks.type = 'button';
      outlineTicks.setAttribute('aria-label', 'Jump to heading: Headings');
      outlineTicks.setAttribute('aria-describedby', 'outline-preview');
      outlinePreview.id = 'outline-preview';
      outlinePreview.className = 'outline-preview';
      outlinePreview.setAttribute('role', 'tooltip');
      outlinePreview.hidden = true;
      for (const [arrow, label, path] of [[outlineUpArrow, 'Earlier headings', 'M2.2 8.1 Q5.4 4.6 8.1 2.3 Q10.9 4.9 13.8 7.7'], [outlineDownArrow, 'Later headings', 'M2.1 2.2 Q5.3 5.6 8 7.8 Q10.8 5.2 13.9 2.4']]) {
        arrow.type = 'button';
        arrow.className = 'outline-page';
        arrow.hidden = true;
        arrow.setAttribute('aria-label', label);
        arrow.title = label;
        arrow.innerHTML = `<svg viewBox="0 0 16 10" width="16" height="10" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
      }
      outline.append(outlineUpArrow, outlineTicks, outlineDownArrow, outlinePreview);
    }
    const OUTLINE_PAUSE = 300;
    const OUTLINE_PAGE = 24;
    const OUTLINE_LANDING_MS = 1500;
    const outlineShows = (index) => index >= outlineStart && index < outlineStart + OUTLINE_PAGE;
    const OUTLINE_WIDE = 900;
    const MOST_PREVIEW_LINES = 24;
    const MOST_PREVIEW_CHARS = 800;
    const OUTLINE_MOTION_MS = 240;
    const OUTLINE_EXIT_MS = OUTLINE_MOTION_MS * .8;
    const outlineEase = () => getComputedStyle(document.documentElement).getPropertyValue('--ease-arrive').trim() || 'ease-out';

    function closeOutline() {
      outlineMotion?.cancel();
      outlineMotion = null;
      outlineClosing = false;
      outlineDetails.open = false;
    }

    function toggleOutline(e) {
      if (!e.target.closest('summary')) return false;
      e.preventDefault();
      outlinePeek(null);
      if (!e.detail || outlinePointerType !== 'mouse' || !outlineDetails.open || outlineClosing) moveOutline(!outlineDetails.open || outlineClosing);
      return true;
    }

    function moveOutline(open) {
      const from = outlineMotion ? { clipPath: getComputedStyle(outlineNav).clipPath, transform: getComputedStyle(outlineNav).transform } : null;
      outlineMotion?.cancel();
      outlineMotion = null;
      outlineClosing = !open;
      const still = root.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      if (still || typeof outlineNav.animate !== 'function') {
        outlineDetails.open = open;
        outlineClosing = false;
        return true;
      }
      const closed = { clipPath: 'inset(0 0 100% 0)', transform: 'scale(.95)' };
      const shown = { clipPath: 'inset(0 0 0 0)', transform: 'none' };
      outlineDetails.open = true;
      const run = outlineNav.animate([from || (open ? closed : shown), open ? shown : closed], { duration: open ? OUTLINE_MOTION_MS : OUTLINE_EXIT_MS, easing: outlineEase() });
      outlineMotion = run;
      run.onfinish = () => {
        if (outlineMotion !== run) return;
        outlineDetails.open = open;
        outlineClosing = false;
        outlineMotion = null;
      };
    }

    function outlineShowPreview(open) {
      if (!open && outlinePreview.hidden || open && !outlinePreview.hidden && !outlinePreviewClosing) return;
      const from = outlinePreviewMotion ? { opacity: getComputedStyle(outlinePreview).opacity, transform: getComputedStyle(outlinePreview).transform } : null;
      outlinePreviewMotion?.cancel();
      outlinePreviewMotion = null;
      outlinePreviewClosing = !open;
      if (root.matchMedia?.('(prefers-reduced-motion: reduce)').matches || typeof outlinePreview.animate !== 'function') {
        outlinePreview.hidden = !open;
        outlinePreviewClosing = false;
        return;
      }
      const closed = { opacity: 0, transform: 'translateX(-6px) scale(.95)' };
      const shown = { opacity: 1, transform: 'none' };
      outlinePreview.hidden = false;
      const run = outlinePreview.animate([from || (open ? closed : shown), open ? shown : closed], { duration: open ? OUTLINE_MOTION_MS : OUTLINE_EXIT_MS, easing: outlineEase(), fill: 'both' });
      outlinePreviewMotion = run;
      run.onfinish = () => {
        if (outlinePreviewMotion !== run) return;
        outlinePreview.hidden = !open;
        outlinePreviewClosing = false;
        outlinePreviewMotion = null;
        run.cancel();
      };
    }

    function outlineDown(e) {
      outlinePointerType = e.pointerType;
    }

    function outlineEnter(e) {
      if (e.pointerType !== 'mouse' || e.buttons) return;
      outlinePeek(null);
      if (!outlineDetails.open || outlineClosing) moveOutline(true);
    }

    function outlineExit(e) {
      if (e.pointerType !== 'mouse' || outlineDetails.contains(e.relatedTarget)) return;
      if (outlineDetails.open && !outlineClosing) moveOutline(false);
    }

    function outlineOutside(e) {
      if (outline.contains(e.target)) return;
      if (outlineDetails.open && !outlineClosing) moveOutline(false);
      outlinePeek(null);
    }

    function outlinePeek(index) {
      outlineIndex = index;
      for (const [i, tick] of Array.from(outlineTicks.children).entries()) {
        if (index === null) tick.removeAttribute('data-distance');
        else tick.dataset.distance = String(Math.min(3, Math.abs(outlineStart + i - index)));
      }
      const row = index === null ? null : outlineRows[index];
      const room = row ? outlineRoom() : null;
      outlineShowPreview(Boolean(room));
      if (!row) return;
      if (outlineWide) closeOutline();
      const title = md.plain(row.text);
      const end = Math.min(outlineRows[index + 1]?.line ?? lines.length, row.line + 1 + MOST_PREVIEW_LINES);
      let excerpt = '';
      for (let line = row.line + 1; line < end && excerpt.length < MOST_PREVIEW_CHARS; line++) {
        for (const char of lines[line] + '\n') {
          if (excerpt.length + char.length > MOST_PREVIEW_CHARS) break;
          excerpt += char;
        }
      }
      const text = md.plain(excerpt);
      outlinePreview.innerHTML = `<strong>${md.escape(title)}</strong>${text ? `<span>${md.escape(text)}</span>` : ''}`;
      outlineTicks.setAttribute('aria-label', `Jump to heading: ${title}`);
      if (!room) return;
      outlinePreview.style.left = `${room.left}px`;
      outlinePreview.style.width = `${room.width}px`;
      outlinePreview.style.top = '0px';
      const tick = outlineTicks.children[index - outlineStart].getBoundingClientRect();
      const rect = outline.getBoundingClientRect();
      const height = outlinePreview.getBoundingClientRect().height;
      const top = Math.max(0, Math.min(tick.top + tick.height / 2 - rect.top - height / 2, root.innerHeight - rect.top - height - 12));
      outlinePreview.style.top = `${top}px`;
    }

    function outlineRoom() {
      const rail = outline.getBoundingClientRect();
      const end = Math.min(root.innerWidth, outline.parentElement.getBoundingClientRect().right) - 12;
      return { left: rail.width + 12, width: Math.min(280, end - rail.right - 12) };
    }

    function outlinePointer(y) {
      const rect = outlineTicks.getBoundingClientRect();
      const shown = Math.min(OUTLINE_PAGE, outlineRows.length - outlineStart);
      const slots = Math.min(OUTLINE_PAGE, outlineRows.length);
      return Math.max(outlineStart, Math.min(outlineStart + shown - 1, outlineStart + Math.floor((y - rect.top) / rect.height * slots)));
    }

    function outlinePage(start) {
      outlineStart = Math.max(0, Math.min(Math.floor(start / OUTLINE_PAGE) * OUTLINE_PAGE, Math.floor(Math.max(0, outlineRows.length - 1) / OUTLINE_PAGE) * OUTLINE_PAGE));
      outlineTicks.innerHTML = outlineRows.slice(outlineStart, outlineStart + OUTLINE_PAGE).map((row) => `<span aria-hidden="true" data-tick="${row.line}" data-level="${Math.min(row.level, 3)}"></span>`).join('');
      outlineMark();
      outlineTicks.style.setProperty('--outline-count', Math.min(OUTLINE_PAGE, outlineRows.length));
      outlineUpArrow.hidden = outlineDownArrow.hidden = outlineRows.length <= OUTLINE_PAGE;
      outlineUpArrow.disabled = outlineStart === 0;
      outlineDownArrow.disabled = outlineStart + OUTLINE_PAGE >= outlineRows.length;
      for (const [arrow, other] of [[outlineUpArrow, outlineDownArrow], [outlineDownArrow, outlineUpArrow]]) if (arrow.disabled && document.activeElement === arrow) other.focus({ preventScroll: true });
      if (outlineIndex !== null) outlinePeek(outlineShows(outlineIndex) ? outlineIndex : null);
    }

    function outlineMark() {
      outlineTick = outlineShows(outlineAt) ? outlineTicks.children[outlineAt - outlineStart] || null : null;
      if (outlineTick) outlineTick.classList.add('on');
    }

    function outlineBlock(row) {
      const el = rendered[row.block]?.el;
      return el && el.isConnected && el.dataset.start === String(row.line) ? el : container.querySelector(`.blk[data-start="${row.line}"]`);
    }

    function outlineEscape(e) {
      if (e.key !== 'Escape' || outlineIndex === null) return;
      e.preventDefault();
      e.stopPropagation();
      outlinePeek(null);
    }

    function outlineHover(e) {
      if (e.pointerType === 'touch' || e.buttons) return;
      const index = outlinePointer(e.clientY);
      if (index !== outlineIndex) outlinePeek(index);
    }

    function outlineLeave() {
      if (document.activeElement !== outlineTicks) outlinePeek(null);
    }

    function outlineFocus() {
      if (outlineIndex !== null) return;
      const current = Math.max(0, outlineAt);
      outlinePeek(outlineShows(current) ? current : outlineStart);
    }

    function outlineBlur() {
      outlinePeek(null);
    }

    function outlineKeydown(e) {
      const index = outlineIndex ?? 0;
      const next = { ArrowDown: Math.min(outlineRows.length - 1, index + 1), ArrowUp: Math.max(0, index - 1), Home: 0, End: outlineRows.length - 1 }[e.key];
      if (next !== undefined) {
        e.preventDefault();
        if (!outlineShows(next)) outlinePage(next);
        outlinePeek(next);
      }
    }

    function outlineTop() {
      const bar = document.getElementById('bar');
      return (bar ? bar.getBoundingClientRect().bottom : 0) + 12;
    }

    function outlineActive() {
      outlineFrame = 0;
      if (!outline || !outline.isConnected || outline.hidden) return;
      const top = outlineTop();
      if (top !== outlinePlaced.top) {
        outlinePlaced.top = top;
        outline.style.setProperty('--outline-top', `${top}px`);
      }
      const center = Math.max(top, (root.innerHeight - outline.offsetHeight) / 2);
      if (center !== outlinePlaced.center) {
        outlinePlaced.center = center;
        outline.style.setProperty('--outline-center', `${center}px`);
      }
      const bottom = scrolled() > 0 && scrolled() + root.innerHeight >= (scroller === root ? document.documentElement : scroller).scrollHeight - 2;
      const limit = bottom ? root.innerHeight : top + 24;
      let low = 0;
      let high = outlineRows.length - 1;
      let at = 0;
      while (low <= high) {
        const middle = Math.floor((low + high) / 2);
        const block = outlineBlock(outlineRows[middle]);
        if (block && block.getBoundingClientRect().top <= limit) {
          at = middle;
          low = middle + 1;
        } else high = middle - 1;
      }
      const current = outlineRows[at];
      if (at !== outlineAt) {
        let selected = current && outlineNav.querySelector(`button[data-line="${current.line}"]`);
        let hidden = selected && selected.closest('ul[hidden]');
        while (hidden) {
          selected = outlineNav.querySelector(`button[data-line="${hidden.dataset.parent}"]`);
          hidden = selected && selected.closest('ul[hidden]');
        }
        if (selected !== outlineButton) {
          if (outlineButton) outlineButton.removeAttribute('aria-current');
          if (selected) selected.setAttribute('aria-current', 'location');
          outlineButton = selected;
        }
        if (outlineTick) outlineTick.classList.remove('on');
        outlineAt = at;
        outlineMark();
      }
      if (outlineLanding && (current?.line === outlineLanding.line || bottom || performance.now() > outlineLanding.until)) outlineLanding = null;
      if (!outlineLanding && current?.key !== outlineFollowed) {
        outlineFollowed = current?.key;
        if (!outlineShows(at)) outlinePage(at);
      }
      if (outlineIndex !== null) outlinePeek(outlineIndex);
    }

    function outlineScroll() {
      if (outline && !outlineFrame) outlineFrame = requestAnimationFrame(outlineActive);
    }

    function outlineList(rows, parent = null) {
      const folded = parent && outlineFolded.has(parent.key);
      const group = parent ? ` id="outline-group-${parent.line}" data-parent="${parent.line}"${folded ? ' hidden' : ''}` : '';
      return `<ul${group}>${rows.map((row) => {
        const text = md.escape(md.plain(row.text));
        const children = row.children.length > 0;
        const toggle = children ? `<button type="button" class="outline-toggle" data-fold="${row.line}" aria-label="Subheadings of ${text}" aria-expanded="${!outlineFolded.has(row.key)}" aria-controls="outline-group-${row.line}">${outlineChevron}</button>` : '<span class="outline-spacer" aria-hidden="true"></span>';
        return `<li><div class="outline-row">${toggle}<button type="button" data-line="${row.line}" title="${text}">${text}</button></div>${children ? outlineList(row.children, row) : ''}</li>`;
      }).join('')}</ul>`;
    }

    function outlineDraw(force = false) {
      if (!outlineNav || !container.isConnected) return;
      outlineRows = ed.headings(lines);
      const repeats = new Map();
      for (const row of outlineRows) {
        const label = JSON.stringify([row.level, row.text]);
        const occurrence = repeats.get(label) || 0;
        repeats.set(label, occurrence + 1);
        row.key = JSON.stringify([label, occurrence]);
      }
      const keys = new Set(outlineRows.map((row) => row.key));
      for (const key of outlineFolded) if (!keys.has(key)) outlineFolded.delete(key);
      outline.hidden = !outlineRows.length;
      const key = JSON.stringify(outlineRows);
      if (force || key !== outlineKey) {
        const active = outlineNav.contains(document.activeElement) ? document.activeElement : null;
        const focused = active ? { type: active.hasAttribute('data-fold') ? 'fold' : 'line', line: active.dataset.fold || active.dataset.line } : null;
        outlineKey = key;
        outlineNav.innerHTML = outlineList(ed.headingTree(outlineRows));
        outlinePeek(null);
        outlineAt = -1;
        outlineButton = null;
        outlineTick = null;
        outlinePage(outlineStart);
        if (focused) {
          const button = outlineNav.querySelector(`[data-${focused.type}="${focused.line}"]`) || outlineNav.querySelector('button[data-line]');
          if (button) button.focus({ preventScroll: true });
        }
      }
      outlineScroll();
    }

    function outlineLater() {
      if (!outline) return;
      clearTimeout(outlineTimer);
      outlineTimer = setTimeout(() => outlineDraw(), OUTLINE_PAUSE);
    }

    function outlineGo(e) {
      if (toggleOutline(e)) return;
      const toggle = e.target.closest('button[data-fold]');
      if (toggle && outlineNav.contains(toggle)) {
        toggle.focus({ preventScroll: true });
        const row = outlineRows.find((row) => row.line === Number(toggle.dataset.fold));
        if (row) {
          if (outlineFolded.has(row.key)) outlineFolded.delete(row.key);
          else outlineFolded.add(row.key);
          outlineDraw(true);
        }
        return;
      }
      const arrow = e.target.closest('.outline-page');
      if (arrow) {
        outlinePage(outlineStart + (arrow === outlineUpArrow ? -OUTLINE_PAGE : OUTLINE_PAGE));
        return;
      }
      const button = e.target.closest('button[data-line], .outline-ticks');
      if (!button || !outline.contains(button)) return;
      const index = e.detail ? outlinePointer(e.clientY) : outlineIndex ?? 0;
      const line = button === outlineTicks ? outlineRows[index]?.line : Number(button.dataset.line);
      outlinePeek(null);
      stop();
      const block = container.querySelector(`.blk[data-start="${line}"]`);
      if (!block) return;
      block.tabIndex = -1;
      block.focus({ preventScroll: true });
      if (!outlineWide) outlineDetails.open = false;
      const inset = outlineWide ? 0 : outlineDetails.querySelector('summary').getBoundingClientRect().height + 8;
      outlineLanding = { line, until: performance.now() + OUTLINE_LANDING_MS };
      setTimeout(outlineScroll, OUTLINE_LANDING_MS + 50);
      scroller.scrollTo({ top: Math.max(0, scrolled() + block.getBoundingClientRect().top - outlineTop() - inset), behavior: root.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
      outlineScroll();
    }

    const outlineResize = outline && root.ResizeObserver ? new ResizeObserver((entries) => {
      const wide = entries[0].contentRect.width >= OUTLINE_WIDE;
      if (wide !== outlineWide) {
        outlineWide = wide;
        closeOutline();
        outlinePeek(null);
      }
      outlineScroll();
    }) : null;
    if (outlineNav) {
      outline.addEventListener('click', outlineGo);
      outlineDetails.addEventListener('pointerdown', outlineDown);
      outlineDetails.addEventListener('pointerenter', outlineEnter);
      outlineDetails.addEventListener('pointerleave', outlineExit);
      outlineTicks.addEventListener('pointermove', outlineHover);
      outlineTicks.addEventListener('pointerleave', outlineLeave);
      outlineTicks.addEventListener('focus', outlineFocus);
      outlineTicks.addEventListener('blur', outlineBlur);
      outlineTicks.addEventListener('keydown', outlineKeydown);
      document.addEventListener('keydown', outlineEscape, true);
      document.addEventListener('pointerdown', outlineOutside, true);
      scroller.addEventListener('scroll', outlineScroll, { passive: true });
      root.addEventListener('resize', outlineScroll);
      if (outlineResize) outlineResize.observe(outline.closest('.note-layout'));
      outlineDraw();
    }

    const noteLayout = container.closest('.note-layout');
    const layoutWide = () => noteLayout && noteLayout.toggleAttribute('data-wide', noteLayout.getBoundingClientRect().width >= OUTLINE_WIDE);
    const layoutWatch = noteLayout && root.ResizeObserver ? new ResizeObserver(() => requestAnimationFrame(layoutWide)) : null;
    if (noteLayout) {
      layoutWide();
      root.addEventListener('resize', layoutWide);
      layoutWatch?.observe(noteLayout);
    }

    function blockAtLine(line) {
      return blocks.findIndex((b) => line >= b.start && line < b.end);
    }

    function fit(area) {
      if (editing && editing.initialHeight !== null) {
        area.style.height = `${editing.initialHeight}px`;
        area.style.overflowY = 'auto';
        return;
      }
      area.style.overflowY = 'hidden';
      area.style.height = 'auto';
      const lineHeight = parseFloat(getComputedStyle(area).lineHeight);
      const height = editing && editing.kind === 'line' ? Math.round(area.scrollHeight / lineHeight) * lineHeight : area.scrollHeight;
      area.style.height = `${height}px`;
      area.scrollTop = 0;
    }

    let editWidth = null;
    const editResize = root.ResizeObserver ? new ResizeObserver((entries) => {
      const width = entries[0].contentRect.width;
      if (width === editWidth) return;
      editWidth = width;
      if (editing) fit(editing.selectionText || editing.area);
    }) : null;
    if (editResize) editResize.observe(container);

    let kept = { caret: null, picked: null, text: null };
    let told = false;

    function liveSelection() {
      if (!editing || editing.selectionText) return null;
      const { area } = editing;
      if (area.selectionStart === area.selectionEnd) return null;
      const base = lineStart(editing.start) + editing.prefix.length;
      return ed.snapshotOf(lines, base + area.selectionStart, base + area.selectionEnd);
    }

    function keep() {
      if (!editing) return;
      const base = lineStart(editing.start) + editing.prefix.length;
      const span = editing.selectionText && selectedSpan();
      kept = { caret: lineOf(span ? span[1] : base + editing.area.selectionEnd), picked: span ? ed.snapshotOf(lines, span[0], span[1]) : liveSelection(), text: lines.join('\n') };
    }

    function tell() {
      slashSeen();
      if (!onSelection) return;
      requestAnimationFrame(() => {
        const has = Boolean(container.isConnected && ((editing && document.activeElement === editing.area && liveSelection()) || selectedSpan()));
        if (has || told) onSelection(has);
        told = has;
      });
    }

    function onSelectionChange() {
      if (!container.isConnected) return;
      if (editing && editing.selectionText && !pressed) settle();
      tell();
    }

    document.addEventListener('selectionchange', onSelectionChange);

    function stop() {
      if (!editing) return;
      keep();
      dragOut = null;
      dragStart = null;
      dragAnchor = null;
      sourcePress = null;
      const { area } = editing;
      area.removeEventListener('input', onInput);
      area.removeEventListener('compositionend', onInput);
      area.removeEventListener('beforeinput', onBeforeInput);
      area.removeEventListener('keydown', onKey);
      area.removeEventListener('blur', onBlur);
      area.removeEventListener('pointerdown', onAreaPress);
      for (const kind of ['select', 'keyup', 'mouseup']) area.removeEventListener(kind, tell);
      editing = null;
      draw();
      tell();
    }

    function edit(index, caret, reveal = true, markup = false) {
      const block = blocks[index];
      if (!block) return;
      const length = lines.slice(block.start, block.end).join('\n').length;
      const at = caret === 'start' ? 0 : caret === 'end' || caret == null ? length : Math.max(0, Math.min(caret, length));
      open(index, index, at, at, reveal, markup);
    }

    function editCell(index, row, col, at = 'end') {
      const block = blocks[index];
      const text = block && block.kind === 'table' ? lines.slice(block.start, block.end).join('\n') : '';
      const span = ed.tableCells(text).find((c) => c.line === (row ? row + 1 : 0) && c.col === col);
      if (!span) return false;
      const caret = at === 'start' || at === 'all' ? span.from : at === 'end' ? span.to : span.from + ed.rawOffset(text.slice(span.from, span.to), at.shown, false);
      open(index, index, caret, at === 'all' ? span.to : caret, true, false, { row, col, from: span.from, to: span.to });
      return editing?.kind === 'cell';
    }

    function stepCell(row, col, key) {
      const { start, end, area } = editing;
      const text = lines.slice(start, end).join('\n');
      const columns = ed.tableCells(text).filter((c) => c.line === 0).length;
      const rows = end - start - 1;
      if (key === 'Tab' && col >= columns) [row, col] = [row + 1, 0];
      if (key === 'Tab' && col < 0) [row, col] = [row - 1, columns - 1];
      if (row < 0) {
        if (key !== 'ArrowUp' || !start) return;
        stop();
        return editLine(start - 1, 'end');
      }
      if (row >= rows) {
        if (key === 'Tab') {
          lines.splice(start, end - start, ...ed.addRow(text).text.split('\n'));
          changed();
        } else if (key === 'ArrowDown' && end < lines.length) {
          stop();
          return editLine(end, 'start');
        } else {
          if (key === 'Enter') area.blur();
          return;
        }
      }
      stop();
      if (!editCell(blockAtLine(start), row, col, key === 'Tab' ? 'all' : 'start')) editLine(start + (row ? row + 1 : 0), 'end');
    }

    const drawn = (img) => img.naturalWidth || !img.complete;

    function wrapBesidePictures(el) {
      const hosts = new Set([...el.querySelectorAll('img.note-img')].map((img) => (img.closest('.note-fig') || img).parentNode));
      for (const host of hosts) {
        let run = null;
        for (const node of [...host.childNodes]) {
          if (node.nodeType === 1 && node.matches('img.note-img, .note-fig')) run = null;
          else (run ||= node.parentNode.insertBefore(document.createElement('span'), node)).append(node);
        }
      }
    }

    const COPY_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5"/></svg>';

    function readPictures(el) {
      for (const img of el.querySelectorAll('img.note-img:not(.drawing-img)')) {
        pictureText(img.getAttribute('src')).then((text) => {
          const node = img.closest('.note-fig') || img;
          if (!text || !img.isConnected || node.nextElementSibling?.classList.contains('pic-text')) return;
          const said = md.escape(text);
          node.insertAdjacentHTML('afterend', `<span class="pic-text" contenteditable="false"><span class="pic-text-row"><button type="button" class="pic-text-open" aria-expanded="false" aria-label="Text found"></button><button type="button" class="pic-text-copy" aria-label="Copy text" title="Copy text">${COPY_ICON}</button></span><span class="pic-text-said" role="note" aria-label="${said}" data-text="${said}" hidden></span></span>`);
        }, () => {});
      }
    }

    function keptPictures(el, raw) {
      const host = el.querySelector('.task > span') || el.querySelector('li, p');
      const shown = [...el.querySelectorAll('img.note-img')];
      const spans = ed.pictureSpans(raw);
      if (!host || shown.length !== spans.length) return [];
      return shown.map((img, i) => ({ img, node: img.closest('.note-fig') || img, at: spans[i].at, end: spans[i].at + spans[i].length })).filter(({ img, node }) => node.parentNode === host && drawn(img));
    }

    function open(first, last, from, to, reveal = true, markup = false, cell = null) {
      if (editing) stop();
      unfoldAt(first);
      const block = blocks[first];
      const end = blocks[last];
      if (!block || !end) return;
      const el = container.querySelector(`.blk[data-i="${first}"]`);
      if (!el) return;
      for (let i = first + 1; i <= last; i++) {
        const covered = container.querySelector(`.blk[data-i="${i}"]`);
        if (covered) covered.remove();
      }
      const raw = lines.slice(block.start, end.end).join('\n');
      const single = first === last && block.kind === 'line';
      const host = cell && el.querySelectorAll('tr')[cell.row]?.children[cell.col];
      if (cell && !host) return;
      const margin = !single && !cell && el.firstElementChild ? getComputedStyle(el.firstElementChild).margin : null;
      const head = single && el.querySelector('li') ? ed.listPrefix(raw) : '';
      const kept = single && !markup ? keptPictures(el, raw) : [];
      const before = kept.filter((pic) => pic.end <= to);
      const left = before.at(-1);
      const right = kept[before.length];
      const begin = left ? left.end : head.length;
      const finish = right ? right.at : raw.length;
      if (kept.length) {
        to = Math.min(Math.max(to, begin), finish);
        if (from < begin) from = to;
        if (!raw.slice(begin, finish).trim()) return frameDrawn((!left ? right : !right ? left : to > begin ? right : left).img, reveal);
      }
      const run = kept.length ? document.createRange() : null;
      if (run) {
        if (left) run.setStartAfter(left.node);
        else run.setStart(right.node.parentNode, 0);
        if (right) run.setEndBefore(right.node);
        else run.setEnd(left.node.parentNode, left.node.parentNode.childNodes.length);
      }
      const prefix = cell ? raw.slice(0, cell.from) : run ? raw.slice(0, begin) : head;
      const suffix = cell ? raw.slice(cell.to) : run ? raw.slice(finish) : '';
      const shown = single && !prefix && !run ? textLeft(el) : null;
      const height = el.getBoundingClientRect().height;
      const content = single ? el.querySelector('.task > span') || el.querySelector('li, h2, h3, h4, h5, h6, p') : null;
      const initialHeight = run || cell ? null : content ? content.getBoundingClientRect().height || height : height;
      const area = document.createElement('textarea');
      area.className = 'line-edit';
      if (margin !== null) area.style.margin = margin;
      area.value = raw.slice(prefix.length, raw.length - suffix.length);
      area.rows = 1;
      area.setAttribute('autocapitalize', 'sentences');
      if (cell) {
        host.style.width = getComputedStyle(host).width;
        host.replaceChildren(area);
      } else if (run) {
        run.deleteContents();
        run.insertNode(area);
      } else if (prefix && el.querySelector('li')) {
        const text = el.querySelector('.task > span') || el.querySelector('li');
        text.replaceChildren(area);
      } else {
        el.removeAttribute('style');
        el.replaceChildren(area);
      }
      el.style.minHeight = `${height}px`;
      el.classList.add('editing');
      editing = { index: first, last, start: block.start, end: end.end, originalEnd: end.end, kind: cell ? 'cell' : first === last ? block.kind : 'span', cell, prefix, suffix, run: run && { left: left?.img, right: right?.img }, initialHeight, area };
      look(area);
      if (shown !== null && raw.trim()) {
        const from = caretBox(area, ed.rawOffset(raw, '', false)).x;
        if (Math.abs(shown - from) > 0.5) el.style.marginLeft = `${shown - from}px`;
      }
      fit(area);
      area.addEventListener('input', onInput);
      area.addEventListener('compositionend', onInput);
      area.addEventListener('beforeinput', onBeforeInput);
      area.addEventListener('keydown', onKey);
      area.addEventListener('blur', onBlur);
      area.addEventListener('pointerdown', onAreaPress);
      for (const kind of ['select', 'keyup', 'mouseup']) area.addEventListener(kind, tell);
      area.focus({ preventScroll: true });
      area.setSelectionRange(Math.max(0, Math.min(from - prefix.length, area.value.length)), Math.max(0, Math.min(to - prefix.length, area.value.length)));
      if (reveal && from === to) area.scrollIntoView({ block: 'nearest' });
    }

    function textLeft(el) {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const at = node.data.search(/[^\s\u200b]/);
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + 1);
        const box = range.getClientRects()[0];
        if (box) return box.left;
      }
      return null;
    }

    function look(area) {
      area.spellcheck = !(editing && ['table', 'code', 'math'].includes(editing.kind)) && !/^\s*[-|:]/.test(area.value);
      const head = editing && editing.kind === 'line' && !editing.prefix && area.value.match(/^\s{0,3}(#{1,6})\s/);
      if (head) area.dataset.head = String(Math.min(head[1].length + 1, 6));
      else delete area.dataset.head;
    }

    function pointFor(at, before = false) {
      if (editing && editing.selectionText) {
        const base = lineStart(editing.start) + editing.prefix.length;
        if (at >= base && at <= base + editing.area.value.length) return { node: editing.selectionText.firstChild, offset: at - base };
      }
      if (at <= 0) return { node: container, offset: 0 };
      if (at >= docLength()) return { node: container, offset: blocks.length };
      const index = blockAtLine(lineOf(at));
      const block = blocks[index];
      const blk = block && container.querySelector(`.blk[data-i="${index}"]`);
      if (!blk) return { node: container, offset: at > 0 ? container.childNodes.length : 0 };
      const raw = lines.slice(block.start, block.end).join('\n');
      const inside = at - lineStart(block.start);
      const texts = [];
      const walker = document.createTreeWalker(blk, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
      let node;
      while ((node = walker.nextNode())) if (node.nodeType === 3 ? !node.parentElement.closest('.math') : node.matches('img.note-img, .math')) texts.push(node);
      const whole = { node: blk, offset: inside > 0 ? blk.childNodes.length : 0 };
      if (block.kind !== 'line' || !raw.trim() || !texts.length || (editing?.run && blk.classList.contains('editing'))) return whole;
      const total = texts.reduce((n, text) => n + (text.nodeType === 1 ? 1 : text.data.replace(/\u200b/g, '').length), 0);
      const isItem = ed.listed(lines, block.start);
      let low = 0;
      let high = total;
      while (low < high) {
        const mid = (low + high) >> 1;
        if (ed.rawOffset(raw, 'x'.repeat(mid), isItem) >= inside) high = mid;
        else low = mid + 1;
      }
      let seen = 0;
      for (const text of texts) {
        if (text.nodeType === 1) {
          if (seen >= low || (before && seen + 1 === low && text.matches('.math') && ed.rawOffset(raw, 'x'.repeat(low), isItem) > inside)) return beside(text, 0);
          seen++;
          continue;
        }
        let offset = 0;
        for (const ch of text.data) {
          if (ch !== '\u200b') {
            if (seen >= low) return { node: text, offset };
            seen += ch.length;
          }
          offset += ch.length;
        }
      }
      const last = texts[texts.length - 1];
      return last.nodeType === 1 ? beside(last, 1) : { node: last, offset: last.data.length };
    }

    function beside(img, after) {
      return { node: img.parentNode, offset: [...img.parentNode.childNodes].indexOf(img) + after };
    }

    function shownBefore(blk, range, start = false) {
      let pictures = 0;
      for (const img of blk.querySelectorAll('img.note-img')) if (range.intersectsNode(img)) pictures++;
      const part = range.cloneContents();
      const formulas = [...part.querySelectorAll('.math')];
      const end = range.endContainer;
      if (start && (end.nodeType === 1 ? end : end.parentElement).closest('.math')) formulas.pop()?.remove();
      for (const formula of formulas) formula.replaceWith('\ufffc');
      return part.textContent.replace(/\u200b/g, '') + '\ufffc'.repeat(pictures);
    }

    function selectSpan(from, to) {
      const selection = root.getSelection ? root.getSelection() : null;
      if (!selection) return;
      const a = pointFor(from, true);
      const b = pointFor(to);
      selection.setBaseAndExtent(a.node, a.offset, b.node, b.offset);
    }

    let lineStarts = [0];
    let startsOf = lines;
    let startsCount = lines.length;

    function startsUpTo(line) {
      if (startsOf !== lines || startsCount !== lines.length) startsFrom(0, true);
      while (lineStarts.length <= line) {
        const k = lineStarts.length - 1;
        lineStarts.push(lineStarts[k] + lines[k].length + 1);
      }
    }

    function startsFrom(line, always = false) {
      if (!always && startsOf !== lines) return;
      startsOf = lines;
      startsCount = lines.length;
      lineStarts.length = Math.max(1, Math.min(lineStarts.length, line + 1));
    }

    function lineStart(line) {
      const upTo = Math.max(0, Math.min(line, lines.length));
      startsUpTo(upTo);
      return lineStarts[upTo];
    }

    function hitsOf(from, to) {
      return [...container.querySelectorAll('.blk')].filter((el) => {
        const block = blocks[Number(el.dataset.i)];
        return block && block.start < to && block.end >= from;
      });
    }

    function lineOf(at) {
      if (!lines.length) return -1;
      startsUpTo(0);
      while (lineStarts.length <= lines.length && lineStarts[lineStarts.length - 1] <= at) startsUpTo(lineStarts.length);
      const top = lineStarts.length - 1;
      if (lineStarts[top] <= at) return lines.length - 1;
      let lo = 1;
      let hi = top;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (lineStarts[mid] > at) hi = mid;
        else lo = mid + 1;
      }
      return lo - 1;
    }

    const docLength = () => lines.join('\n').length;

    function editSpan(from, to, markup = false) {
      if (from > to) [from, to] = [to, from];
      const first = blockAtLine(lineOf(from));
      const last = blockAtLine(lineOf(to));
      if (first < 0 || last < 0) return;
      const base = lineStart(blocks[first].start);
      open(first, last, from - base, to - base, true, markup);
    }

    function pointAt(node, offset, side) {
      if (node === container) {
        if (offset >= blocks.length) return docLength();
        if (side === 'start') return lineStart(shifted(blocks[offset].start));
        return offset > 0 ? lineStart(shifted(blocks[offset - 1].start) + blocks[offset - 1].end - blocks[offset - 1].start) - 1 : 0;
      }
      const el = node.nodeType === 1 ? node : node.parentElement;
      const blk = el && el.closest('.blk');
      if (!blk || !container.contains(blk)) return side === 'start' ? 0 : docLength();
      if (editing && editing.selectionText && editing.selectionText.contains(node)) {
        const range = document.createRange();
        range.setStart(editing.selectionText, 0);
        range.setEnd(node, offset);
        return lineStart(editing.start) + editing.prefix.length + Math.min(range.toString().length, editing.area.value.length);
      }
      if (editing && blk.classList.contains('editing')) {
        let where = 0;
        if (editing.run) {
          const around = document.createRange();
          around.selectNode(editing.area);
          where = around.comparePoint(node, offset);
        }
        if (!where) return lineStart(editing.start) + editing.prefix.length + (side === 'start' ? 0 : editing.area.value.length);
        const range = document.createRange();
        if (where < 0) range.setStart(blk, 0);
        else range.setStartAfter(editing.area);
        range.setEnd(node, offset);
        const shown = shownBefore(blk, range, side === 'start');
        return lineStart(editing.start) + (where < 0 ? ed.rawOffset(editing.prefix, shown, ed.listed(lines, editing.start)) : lineValue().length - editing.suffix.length + ed.rawOffset(editing.suffix, shown, false));
      }
      const block = blocks[Number(blk.dataset.i)];
      const start = shifted(block.start);
      const raw = lines.slice(start, start + block.end - block.start).join('\n');
      let inside = side === 'start' ? 0 : raw.length;
      if (block.kind === 'line' && raw.trim()) {
        const range = document.createRange();
        range.setStart(blk, 0);
        try {
          range.setEnd(node, offset);
          inside = ed.rawOffset(raw, shownBefore(blk, range, side === 'start'), ed.listed(lines, start));
        } catch (e) {
          inside = side === 'start' ? 0 : raw.length;
        }
      }
      return lineStart(start) + inside;
    }

    function selectedSpan() {
      if (editing && document.activeElement === editing.area) return null;
      const selection = root.getSelection ? root.getSelection() : null;
      if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
      const range = selection.getRangeAt(0);
      if (!container.contains(range.startContainer) && !container.contains(range.endContainer)) return null;
      const from = container.contains(range.startContainer) ? pointAt(range.startContainer, range.startOffset, 'start') : 0;
      const to = container.contains(range.endContainer) ? pointAt(range.endContainer, range.endOffset, 'end') : docLength();
      return from === to ? null : [from, to];
    }

    function onDocumentKey(e) {
      if (!container.isConnected || e.isComposing || e.defaultPrevented) return;
      if (e.target.closest?.('.code-copy, .code-lang, .pic-text')) return;
      if (editing && document.activeElement === editing.area) return;
      const focus = document.activeElement;
      const mine = ((!focus || focus === document.body) && active()) || container.contains(focus);
      if (mine && (historyKey(e) || styleKey(e))) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a' && mine) {
        e.preventDefault();
        stop();
        selectSpan(0, docLength());
        return;
      }
      const typing = e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey;
      const enter = e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.altKey;
      if (e.key !== 'Backspace' && e.key !== 'Delete' && !typing && !enter) return;
      if (!replaceSelection(typing ? e.key : enter ? '\n' : '')) return;
      e.preventDefault();
    }

    function styleKey(e) {
      const style = (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && { b: 'bold', i: 'italic', u: 'underline' }[e.key.toLowerCase()];
      if (!style) return false;
      if (editing && document.activeElement === editing.area) {
        e.preventDefault();
        const { area } = editing;
        if (area.selectionStart === area.selectionEnd) {
          if (['code', 'math'].includes(editing.kind)) return true;
          const pair = ed.stylePair(area.value, area.selectionStart, style);
          area.value = pair.text;
          area.setSelectionRange(pair.at, pair.at);
          onInput();
          return true;
        }
        const next = ed.restyle(area.value, area.selectionStart, area.selectionEnd, style);
        area.value = next.text;
        area.setSelectionRange(next.from, next.to);
        onInput();
        return true;
      }
      const span = selectedSpan();
      if (!span) return false;
      e.preventDefault();
      stop();
      const next = ed.restyle(lines.join('\n'), span[0], span[1], style);
      lines = next.text.split('\n');
      changed();
      draw();
      selectSpan(next.from, next.to);
      return true;
    }

    function replaceSelection(text) {
      const span = selectedSpan();
      if (!span) return false;
      stop();
      const before = lines.join('\n');
      lines = (before.slice(0, span[0]) + text + before.slice(span[1])).split('\n');
      const at = span[0] + text.length;
      ed.renumber(lines, lineOf(at));
      changed();
      draw();
      editSpan(at, at);
      return true;
    }

    function noteFocused() {
      const focus = document.activeElement;
      return ((!focus || focus === document.body) && active()) || (container.contains(focus) && !(editing && focus === editing.area));
    }

    const MOST_COPIED = 60000000;
    const MOST_INLINE = 15000000;

    function onCopy(e) {
      if (!container.isConnected || !noteFocused() || !e.clipboardData) return;
      const selection = root.getSelection();
      const span = selectedSpan();
      const picked = !span && !editing && e.type === 'copy' && framed && framed.img.isConnected && selection.isCollapsed ? framed.img : null;
      if (!span && !picked) return;
      e.preventDefault();
      const range = span ? selection.getRangeAt(0) : document.createRange();
      if (picked) range.selectNode(picked);
      const source = span ? lines.join('\n').slice(span[0], span[1]) : pictureMarkdown(picked);
      const shown = [...container.querySelectorAll('img')].filter((img) => range.intersectsNode(img));
      const able = e.type === 'copy' && root.ClipboardItem && root.navigator.clipboard?.write;
      if (able && shown.length === 1 && ed.onlyPictures(source) && drawn(shown[0])) {
        const made = pictureDrawn(shown[0], source);
        putCopy({ 'image/png': made.then(({ png }) => png), 'text/html': made.then(({ html }) => html) }, shown[0]);
        return;
      }
      const html = md.selectionCopy && md.selectionCopy(range);
      const said = html ? ed.withoutPictures(source) : source;
      const own = html && ed.ownCopy(source, said);
      const text = own ? said : source;
      const rich = (body) => (own ? leoCopy(source, body) : body);
      const late = able && html ? shown.filter((img) => !img.complete) : [];
      const one = able && own && shown.length === 1 && drawn(shown[0]) ? shown[0] : null;
      if (late.length || one) {
        const kept = range.cloneRange();
        const loaded = late.length ? Promise.allSettled(late.map(loadPicture)).then(() => textBlob(rich(md.selectionCopy(kept) || html), 'text/html')) : textBlob(rich(html), 'text/html');
        putCopy({ 'text/plain': textBlob(text, 'text/plain'), 'text/html': loaded, ...(one && { 'image/png': pictureDrawn(one, source).then(({ png }) => png) }) });
        return;
      }
      e.clipboardData.setData('text/plain', text);
      if (html) e.clipboardData.setData('text/html', rich(html));
      if (e.type === 'cut') replaceSelection('');
    }

    const textBlob = (text, type) => new Blob([text], { type });

    function leoCopy(source, html) {
      return html.replace('<div', () => `<div data-leo="${md.escape(source)}" data-leo-from="${md.escape(dir)}"`);
    }

    function loadPicture(img) {
      img.loading = 'eager';
      return img.decode();
    }

    async function pictureDrawn(img, source) {
      await loadPicture(img);
      const canvas = document.createElement('canvas');
      const paint = canvas.getContext('2d');
      const drawn = (type) => new Promise((done, failed) => canvas.toBlob((blob) => (blob ? done(blob) : failed(new Error('No picture'))), type, 0.92));
      let png = null;
      for (let scale = 1; !png || png.size > MOST_COPIED; scale /= 2) {
        canvas.width = Math.ceil(img.naturalWidth * scale);
        canvas.height = Math.ceil(img.naturalHeight * scale);
        paint.drawImage(img, 0, 0, canvas.width, canvas.height);
        png = await drawn('image/png');
      }
      let inline = png;
      if (png.size > MOST_INLINE) {
        paint.globalCompositeOperation = 'destination-over';
        paint.fillStyle = '#fff';
        paint.fillRect(0, 0, canvas.width, canvas.height);
        inline = await drawn('image/jpeg');
      }
      const url = await new Promise((done, failed) => {
        const reader = new FileReader();
        reader.onload = () => done(reader.result);
        reader.onerror = failed;
        reader.readAsDataURL(inline);
      });
      const html = leoCopy(source, `<div style="color:inherit"><img src="${url}" alt="${md.escape(img.alt)}"></div>`);
      return { png, html: textBlob(html, 'text/html') };
    }

    function putCopy(parts, img) {
      const write = (kept) => root.navigator.clipboard.write([new root.ClipboardItem(kept)]);
      const { 'image/png': png, ...text } = parts;
      write(parts).catch((error) => (png && text['text/plain'] ? write(text) : Promise.reject(error))).catch(() => {
        copySaid(document).textContent = 'Could not copy';
        if (!img || !img.isConnected) return;
        frame(img);
        framed.frame.querySelector('.pic-size').textContent = 'Could not copy';
      });
    }

    function onLeoPaste(e) {
      const area = editing && document.activeElement === editing.area ? editing.area : null;
      if (!container.isConnected || !e.clipboardData || !(area || noteFocused())) return;
      const copied = ed.leoCopied(e.clipboardData.getData('text/html'), e.clipboardData.getData('text/plain'));
      if (!copied) return;
      const { source, from, alone } = copied;
      if (alone ? from !== dir && !ed.stored(source) : !area && !framed && !selectedSpan()) return;
      if (!area && (e.target.closest?.('#chat') || [...document.querySelectorAll('.scrim')].some((scrim) => !scrim.contains(container)))) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (area) return typeIn(source);
      if (replaceSelection(source)) return;
      const at = framed && pictureAt(framed.img);
      if (!at) return insert(source);
      pasteUnder(at, source);
    }

    function pasteUnder(at, text) {
      unframe();
      const line = at.start + at.length + 1;
      lines.splice(line - 1, 0, '', ...text.split('\n'));
      changed();
      draw();
      const pics = container.querySelectorAll(`.blk[data-start="${line}"] img.note-img`);
      if (pics.length) frame(pics[pics.length - 1]);
    }

    function onTextPaste(e) {
      if (!container.isConnected || e.defaultPrevented || !noteFocused()) return;
      const text = e.clipboardData && e.clipboardData.getData('text/plain');
      if (!text || pictures(e.clipboardData.files).length || !selectedSpan()) return;
      e.preventDefault();
      replaceSelection(text.replace(/\r\n?/g, '\n'));
    }

    document.addEventListener('copy', onCopy);
    document.addEventListener('cut', onCopy);
    document.addEventListener('paste', onLeoPaste, true);
    document.addEventListener('paste', onTextPaste);

    document.addEventListener('keydown', onDocumentKey);

    function editLine(line, caret, reveal = true, markup = false) {
      const index = blockAtLine(line);
      if (index >= 0) edit(index, caret, reveal, markup);
    }

    const lineValue = () => editing.prefix + editing.area.value + editing.suffix;

    function runHolds() {
      const { prefix, suffix } = editing;
      const line = lineValue();
      const spans = ed.pictureSpans(line);
      const math = md.mathSpans(line);
      const kept = [...ed.pictureSpans(prefix), ...ed.pictureSpans(suffix).map(({ at, length }) => ({ at: at + line.length - suffix.length, length }))];
      return kept.every(({ at, length }) => spans.some((s) => s.at === at && s.length === length) && !math.some(([a, b]) => at < b && at + length > a));
    }

    function typeIn(text) {
      const { area } = editing;
      area.setRangeText(text, area.selectionStart, area.selectionEnd, 'end');
      onInput();
      if (!editing || editing.kind !== 'line') return;
      const caret = lineStart(editing.start) + editing.prefix.length + editing.area.selectionStart;
      stop();
      editSpan(caret, caret);
    }

    const lineIcon = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
    const SLASH_ICON = {
      Heading: lineIcon('<path d="M5 5v14M13 5v14M5 12h8M17 11l2-1.5V19"/>'),
      Subheading: lineIcon('<path d="M4 5v14M12 5v14M4 12h8M15.5 11a2 2 0 1 1 3.5 1.4L15.5 19H20"/>'),
      'Small heading': lineIcon('<path d="M4 5v14M12 5v14M4 12h8M15.5 10.5h4l-2.5 3a2.3 2.3 0 1 1-1.8 3.8"/>'),
      Bullet: lineIcon('<circle cx="5.5" cy="7" r="1"/><circle cx="5.5" cy="17" r="1"/><path d="M10 7h10M10 17h10"/>'),
      'Numbered list': lineIcon('<path d="M10 7h10M10 17h10M4.5 5.5l1.5-1v5M4.5 15.2a1.4 1.4 0 1 1 2.2 1.4L4.5 19.5h3"/>'),
      Checkbox: lineIcon('<rect x="4.5" y="4.5" width="15" height="15" rx="3"/><path d="M8.5 12.3l2.4 2.4 4.6-5"/>'),
      Quote: lineIcon('<path d="M6 5v14M10 8h9M10 12h9M10 16h6"/>'),
      'Warning box': md.noteIcon('warning', true),
      'Note box': md.noteIcon('info', true),
      'Tip box': md.noteIcon('idea', true),
      'Code block': lineIcon('<path d="M8.5 7.5L4 12l4.5 4.5M15.5 7.5L20 12l-4.5 4.5"/>'),
      Divider: lineIcon('<path d="M3.5 12h17M8 7h8M8 17h8"/>'),
      Table: lineIcon('<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M4 10h16M10 10v9"/>'),
    };
    const SLASH_ROWS = [...ed.SLASH.map((row) => ({ ...row, icon: SLASH_ICON[row.text] })), ...Object.entries(md.NOTE_ICONS).map(([name, [text]]) => ({ text: `${text} icon`, mark: `:${name}:`, icon: md.noteIcon(name, true), name }))];
    const slash = caretMenu({ id: 'slash', label: 'Insert', pick: (i) => slashPick(i) });
    let slashGone = null;

    function slashSeen() {
      const area = editing && editing.kind === 'line' && document.activeElement === editing.area ? editing.area : null;
      const typed = area && area.selectionStart === area.selectionEnd && area.value.slice(0, area.selectionStart).match(/(?:^|\s)\/([a-z]*)(\s?\d+\s*[x×]\s*\d+)?$/i);
      const word = typed ? typed[1].toLowerCase() : '';
      const flat = typed && !editing.prefix && !/^\s*>/.test(area.value);
      const size = typed && typed[2] ? typed[2].match(/\d+/g) : null;
      const rows = size ? (word === 'table' && flat ? [{ text: `Table, ${size[0]} column${size[0] === '1' ? '' : 's'} × ${size[1]} row${size[1] === '1' ? '' : 's'}`, mark: `table:${size[0]}x${size[1]}`, icon: SLASH_ICON.Table }] : []) : typed ? SLASH_ROWS.filter((row) => (flat || row.mark !== 'table') && (!word || row.name?.startsWith(word) || row.text.toLowerCase().split(' ').some((part) => part.startsWith(word)))) : [];
      const at = typed ? area.selectionStart - word.length - (typed[2] || '').length - 1 : -1;
      if (slashGone && (slashGone.area !== area || slashGone.at !== at)) slashGone = null;
      if (!rows.length || slashGone) return slash.close();
      if (slash.area === area && slash.at === at && slash.word === word + (typed[2] || '')) return;
      Object.assign(slash, { word: word + (typed[2] || ''), rows });
      slash.show(area, at, rows.map((row, i) => `${i && row.name && !rows[i - 1].name ? '<hr aria-hidden="true">' : ''}<button type="button" tabindex="-1" role="option" id="slash-${i}" data-row="${i}">${row.icon}<span class="grow">${md.escape(row.text)}</span>${row.name ? `<kbd>${row.mark}</kbd>` : ''}</button>`).join(''));
    }

    function slashPick(i) {
      const row = slash.area && slash.rows[i];
      if (!row || !editing) return;
      const { area, start, prefix } = editing;
      const value = prefix + area.value;
      const caret = prefix.length + area.selectionStart;
      const from = value.lastIndexOf('\n', caret - 1) + 1;
      const line = start + value.slice(0, from).split('\n').length - 1;
      if (row.mark === 'table') {
        const spot = caretBox(area, slash.at);
        slash.close();
        stop();
        return tableSize(line, prefix.length + slash.at - from, caret - from, spot);
      }
      slash.close();
      slashInsert(line, prefix.length + slash.at - from, caret - from, row.mark);
    }

    function slashInsert(line, from, to, mark) {
      const done = ed.slash(lines[line], lines.slice(0, line), from, to, mark);
      lines.splice(line, 1, ...done.lines);
      if (mark.startsWith('table') && lines[line + done.lines.length]?.trim()) lines.splice(line + done.lines.length, 0, '');
      ed.renumber(lines, line + done.line, line + done.line);
      changed();
      if (editing) stop();
      else draw();
      const target = line + done.line;
      const index = blockAtLine(target);
      if (index < 0) return;
      if (mark.startsWith('table') && editCell(index, 0, 0, 'start')) return;
      edit(index, lineStart(target) - lineStart(blocks[index].start) + done.caret);
      if (!editing) return;
      editing.initialHeight = null;
      editing.area.closest('.blk').style.minHeight = '';
      fit(editing.area);
    }

    let sizing = null;

    function tableSize(line, from, to, spot) {
      const box = document.createElement('form');
      box.className = 'popup-menu table-size';
      box.setAttribute('aria-label', 'Table size');
      box.innerHTML = '<label>Columns <input type="number" name="cols" min="1" max="64" value="3" required></label><label>Rows <input type="number" name="rows" min="1" max="64" value="2" required></label><button type="submit" class="btn primary sm">Insert</button>';
      document.body.appendChild(box);
      box.style.left = `${Math.max(8, Math.min(spot.x - 12, root.innerWidth - box.offsetWidth - 8))}px`;
      box.style.top = `${Math.min(spot.y + 6, root.innerHeight - box.offsetHeight - 8)}px`;
      const close = (insert, back) => {
        if (sizing !== close) return;
        sizing = null;
        box.remove();
        if (insert && (lines[line] || '').slice(from, to).startsWith('/table')) slashInsert(line, from, to, `table:${box.elements.cols.value}x${box.elements.rows.value}`);
        else if (back) editLine(line, to);
      };
      sizing = close;
      box.addEventListener('submit', (e) => {
        e.preventDefault();
        close(true);
      });
      box.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        close(false, true);
      });
      box.addEventListener('mousedown', (e) => {
        if (!e.target.matches('input')) e.preventDefault();
      });
      box.addEventListener('focusout', (e) => {
        if (!box.contains(e.relatedTarget)) close();
      });
      box.elements.cols.select();
    }

    function onInput(e) {
      if (told) tell();
      const { area, start } = editing;
      if (editing.kind === 'cell' && !e?.isComposing) {
        if (/\n|(?<!\\)\|/.test(area.value)) {
          const flat = (s) => s.replace(/\r?\n/g, ' ').replace(/(?<!\\)\|/g, '\\|');
          const before = flat(area.value.slice(0, area.selectionStart));
          area.value = before + flat(area.value.slice(area.selectionStart));
          area.setSelectionRange(before.length, before.length);
        }
        if (/(?<!\\)(\\\\)*\\$/.test(area.value) && editing.suffix.startsWith('|')) editing.suffix = ` ${editing.suffix}`;
      }
      editing.initialHeight = null;
      area.closest('.blk').style.minHeight = '';
      const next = lineValue().split('\n');
      const removed = lines.splice(start, editing.end - start, ...next);
      editing.end = start + next.length;
      look(area);
      fit(area);
      changed({ at: start, removed, added: next });
      if (!e?.isComposing) slashSeen();
      if (editing.run && !e?.isComposing && !runHolds()) {
        const caret = lineStart(start) + editing.prefix.length + area.selectionStart;
        stop();
        editSpan(caret, caret, true);
        return;
      }
      const marker = ed.listPrefixAt(lineValue(), lines, start);
      if (editing.kind === 'line' && !e?.isComposing && marker.length > editing.prefix.length && /[^\S\n]$/.test(marker)) {
        const caret = lineStart(start) + editing.prefix.length + area.selectionStart;
        const line = lineOf(caret);
        const inside = caret - lineStart(line);
        stop();
        editLine(line, inside);
      }
    }

    function singleRow(area) {
      const style = getComputedStyle(area);
      const lineHeight = parseFloat(style.lineHeight) || 24;
      return area.scrollHeight <= lineHeight * 1.6;
    }

    function enterLine() {
      const { area, start, prefix } = editing;
      const value = lineValue();
      const before = value.slice(0, prefix.length + area.selectionStart).split('\n');
      const after = value.slice(prefix.length + area.selectionEnd);
      const above = lines.slice(0, start).concat(before.slice(0, -1));
      const next = ed.continueLine(before[before.length - 1], above);
      const span = editing.end - start;
      if (next.exit && !after.trim()) {
        before[before.length - 1] = next.back;
        lines.splice(start, span, ...before);
        ed.closeList(lines, start + before.length - 1);
        changed();
        stop();
        editLine(start + before.length - 1, 'end');
        return;
      }
      lines.splice(start, span, ...before, ...(next.prefix + after).split('\n'));
      ed.renumber(lines, start + before.length);
      changed();
      stop();
      editLine(start + before.length, ed.itemHead(lines[start + before.length], lines.slice(0, start + before.length)).length);
    }

    function onBeforeInput(e) {
      if (!editing) return;
      const soft = editing.softBreak;
      editing.softBreak = false;
      if (!e.cancelable || e.isComposing || soft || editing.kind !== 'line' || !(['insertLineBreak', 'insertParagraph'].includes(e.inputType) || e.inputType === 'insertText' && e.data === '\n')) return;
      e.preventDefault();
      enterLine();
    }

    function onKey(e) {
      if (e.isComposing || e.keyCode === 229) return;
      if (slash.area && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.shiftKey) {
          e.preventDefault();
          slash.move((slash.active + (e.key === 'ArrowDown' ? 1 : slash.rows.length - 1)) % slash.rows.length);
          return;
        }
        if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey) {
          e.preventDefault();
          slashPick(slash.active);
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          slashGone = { area: slash.area, at: slash.at };
          slash.close();
          return;
        }
      }
      editing.softBreak = e.key === 'Enter' && e.shiftKey;
      if (historyKey(e) || styleKey(e)) return;
      const { area, start, kind } = editing;
      const prefix = editing.prefix;
      const pos = prefix.length + area.selectionStart;
      const collapsed = area.selectionStart === area.selectionEnd;
      const value = lineValue();

      if (e.key === 'Escape') {
        e.preventDefault();
        area.blur();
        return;
      }

      if (kind === 'line' && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        return;
      }

      if (kind === 'line' && e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        enterLine();
        return;
      }

      if (kind === 'line' && e.key === 'Backspace' && collapsed && pos && pos === ed.itemHead(value, lines.slice(0, start)).length) {
        e.preventDefault();
        lines.splice(start, editing.end - start, ...ed.stepBack(value, lines.slice(0, start)).split('\n'));
        ed.closeList(lines, start);
        changed();
        stop();
        editLine(start, ed.itemHead(lines[start], lines.slice(0, start)).length);
        return;
      }

      if (kind === 'line' && e.key === 'Backspace' && collapsed && pos === 0 && start > 0) {
        const previous = blocks[blockAtLine(start - 1)];
        if (previous && previous.kind === 'table') {
          e.preventDefault();
          stop();
          selectSpan(lineStart(previous.start), lineStart(previous.end) - 1);
          return;
        }
        if (previous && previous.kind === 'line') {
          e.preventDefault();
          const above = lines[start - 1];
          lines.splice(start - 1, 1 + editing.end - start, ...(above + value).split('\n'));
          ed.renumber(lines, start - 1);
          changed();
          stop();
          editLine(start - 1, above.length);
        }
        return;
      }

      const rtl = editing.run && getComputedStyle(area).direction === 'rtl';
      const pic = editing.run && collapsed && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && ([rtl ? 'ArrowRight' : 'ArrowLeft', 'Backspace'].includes(e.key) && area.selectionStart === 0 ? editing.run.left : [rtl ? 'ArrowLeft' : 'ArrowRight', 'Delete'].includes(e.key) && area.selectionStart === area.value.length ? editing.run.right : null);
      if (pic) {
        e.preventDefault();
        const at = pictureAt(pic);
        if (e.key.startsWith('Arrow')) framePicture(pic);
        else dropPicture(at.start, at.length, at.index);
        return;
      }

      if (kind === 'cell' && tableTools && (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) {
        e.preventDefault();
        const { row, col } = editing.cell;
        stop();
        const owner = tableTools.point(start, row, col);
        if (owner) tableMenu(owner, { start, row, col }, 'both', () => editCell(blockAtLine(start), row, col));
        return;
      }

      if (kind === 'cell' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const { row, col } = editing.cell;
        const edge = collapsed && singleRow(area);
        const to = e.key === 'Tab' ? [row, col + (e.shiftKey ? -1 : 1)] : e.key === 'Enter' ? [row + 1, col] : e.shiftKey ? null : e.key === 'ArrowUp' && (edge || !area.selectionStart) ? [row - 1, col] : e.key === 'ArrowDown' && (edge || area.selectionStart === area.value.length) ? [row + 1, col] : null;
        if (to) {
          e.preventDefault();
          stepCell(to[0], to[1], e.key);
          return;
        }
      }

      if (kind === 'table' && e.key === 'Tab') {
        e.preventDefault();
        const cell = ed.nextCell(area.value, area.selectionEnd, e.shiftKey);
        if (cell) {
          area.setSelectionRange(cell.from, cell.to);
          return;
        }
        const row = ed.addRow(area.value);
        area.value = row.text;
        area.setSelectionRange(row.at, row.at);
        onInput();
        return;
      }

      if (kind === 'line' && e.key === 'Tab') {
        e.preventDefault();
        const above = lines.slice(0, start);
        const next = e.shiftKey ? ed.outdent(value, above) : ed.indent(value, above);
        if (next === value) return;
        lines.splice(start, editing.end - start, ...next.split('\n'));
        ed.renumber(lines, start, start);
        const shift = lines[start].length - value.split('\n')[0].length;
        changed();
        stop();
        editLine(start, Math.max(0, pos + shift));
        return;
      }

      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        stop();
        selectSpan(0, docLength());
        return;
      }

      if (MAC && kind === 'line' && (e.key === 'End' || e.key === 'Home') && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        const to = e.key === 'End' ? area.value.length : 0;
        area.setSelectionRange(e.shiftKey ? Math.min(to, area.selectionStart) : to, e.shiftKey ? Math.max(to, area.selectionEnd) : to);
        return;
      }

      if (e.key === 'ArrowUp' && collapsed && (pos === prefix.length || (kind === 'line' && singleRow(area))) && (editing.run?.left || start > 0)) {
        e.preventDefault();
        if (editing.run?.left) return framePicture(editing.run.left);
        stop();
        editLine(start - 1, 'end');
        return;
      }

      if (e.key === 'ArrowDown' && collapsed && (area.selectionStart === area.value.length || (kind === 'line' && singleRow(area))) && (editing.run?.right || editing.end < lines.length)) {
        e.preventDefault();
        if (editing.run?.right) return framePicture(editing.run.right);
        const below = editing.end;
        stop();
        editLine(below, 'start');
      }
    }

    function settle() {
      if (editing && document.activeElement !== editing.area && !(editing.selectionText && selectedSpan())) stop();
    }

    function onBlur() {
      setTimeout(() => {
        if (!pressed) settle();
      }, 0);
    }

    function caretIn(el, x, y) {
      let node = null;
      let offset = 0;
      if (document.caretPositionFromPoint) {
        const pos = document.caretPositionFromPoint(x, y);
        if (pos) {
          node = pos.offsetNode;
          offset = pos.offset;
        }
      } else if (document.caretRangeFromPoint) {
        const range = document.caretRangeFromPoint(x, y);
        if (range) {
          node = range.startContainer;
          offset = range.startOffset;
        }
      }
      if (!(node && node.nodeType === 3 && el.contains(node))) {
        let near = null;
        let gap = Infinity;
        for (const pic of el.querySelectorAll('img.note-img')) {
          const box = pic.getBoundingClientRect();
          if (y < box.top || y > box.bottom) continue;
          const away = x < box.left ? box.left - x : Math.max(0, x - box.right);
          if (away < gap) {
            gap = away;
            near = pic;
          }
        }
        if (near) {
          const box = near.getBoundingClientRect();
          ({ node, offset } = beside(near, x > box.left + box.width / 2 ? 1 : 0));
        }
      }
      if (!node || !el.contains(node)) return null;
      const range = document.createRange();
      range.setStart(el, 0);
      try {
        range.setEnd(node, offset);
      } catch (e) {
        return null;
      }
      return shownBefore(el, range);
    }

    let pressed = false;
    let release;

    let extended = false;

    let dragOut = null;
    let dragStart = null;
    let dragAnchor = null;
    let sourcePress = null;
    let downAt = null;
    const DRAG_CLICK_DISTANCE = 4;

    function onAreaPress(e) {
      dragOut = e.button === 0 && !e.shiftKey && e.pointerType === 'mouse' ? e.currentTarget : null;
      dragStart = null;
    }

    function caretAt(x, y) {
      if (document.caretPositionFromPoint) {
        const pos = document.caretPositionFromPoint(x, y);
        if (pos && container.contains(pos.offsetNode)) return { node: pos.offsetNode, offset: pos.offset };
      } else if (document.caretRangeFromPoint) {
        const range = document.caretRangeFromPoint(x, y);
        if (range && container.contains(range.startContainer)) return { node: range.startContainer, offset: range.startOffset };
      }
      const box = container.getBoundingClientRect();
      if (y < box.top) return { node: container, offset: 0 };
      if (y > box.bottom) return { node: container, offset: container.childNodes.length };
      return null;
    }

    function onDragMove(e) {
      if (dragAnchor) {
        if (!(e.buttons & 1)) {
          dragAnchor = null;
          return;
        }
        e.preventDefault();
        const to = caretAt(e.clientX, e.clientY);
        const selection = root.getSelection();
        if (to && selection) selection.setBaseAndExtent(dragAnchor.node, dragAnchor.offset, to.node, to.offset);
        return;
      }
      if (!dragOut) return;
      if (!(e.buttons & 1) || !editing || editing.area !== dragOut) {
        dragOut = null;
        return;
      }
      const area = dragOut;
      if (dragStart === null) dragStart = area.selectionStart;
      const box = area.getBoundingClientRect();
      if (e.clientY >= box.top && e.clientY <= box.bottom) return;
      dragOut = null;
      const anchor = lineStart(editing.start) + editing.prefix.length + dragStart;
      const text = document.createElement('div');
      text.className = area.className;
      text.style.cssText = area.style.cssText;
      text.style.whiteSpace = 'pre-wrap';
      text.style.overflowWrap = 'break-word';
      if (area.dataset.head) text.dataset.head = area.dataset.head;
      text.textContent = area.value || '\u200b';
      const top = area.scrollTop, left = area.scrollLeft;
      editing.selectionText = text;
      area.replaceWith(text);
      text.scrollTop = top;
      text.scrollLeft = left;
      dragAnchor = pointFor(anchor);
      extended = true;
      onDragMove(e);
    }

    function onDragEnd() {
      dragOut = null;
      dragStart = null;
      dragAnchor = null;
    }

    document.addEventListener('pointermove', onDragMove);
    document.addEventListener('pointerup', onDragEnd);
    document.addEventListener('pointercancel', onDragEnd);

    container.addEventListener('pointerdown', (e) => {
      downAt = { x: e.clientX, y: e.clientY };
      pressed = true;
      extended = false;
      clearTimeout(release);
      sourcePress = e.button === 0 && !e.shiftKey && editing && editing.selectionText && editing.selectionText.contains(e.target) ? { x: e.clientX, y: e.clientY } : null;
      if (!e.shiftKey || !editing || e.target.closest('.editing')) return;
      const blk = e.target.closest('.blk');
      if (!blk) return;
      const block = blocks[Number(blk.dataset.i)];
      const start = shifted(block.start);
      const raw = lines.slice(start, start + block.end - block.start).join('\n');
      const prefix = block.kind === 'line' ? caretIn(blk, e.clientX, e.clientY) : null;
      const anchor = lineStart(editing.start) + editing.prefix.length + editing.area.selectionStart;
      const below = start >= editing.end;
      const inside = prefix !== null && raw.trim() ? ed.rawOffset(raw, prefix, ed.listed(lines, start)) : below ? raw.length : 0;
      e.preventDefault();
      extended = true;
      const target = lineStart(start) + inside;
      stop();
      selectSpan(anchor, target);
    });

    container.addEventListener('pointercancel', () => {
      pressed = false;
      settle();
    });

    function onPointerUp() {
      if (!pressed) return;
      clearTimeout(release);
      release = setTimeout(() => {
        pressed = false;
        settle();
      }, 400);
    }

    document.addEventListener('pointerup', onPointerUp);

    function shifted(line) {
      if (editing && line >= editing.originalEnd) return line + editing.end - editing.originalEnd;
      return line;
    }

    function boxFor(e) {
      const direct = e.target.closest('input[data-box]');
      if (direct) return direct;
      if (!downAt || Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) >= DRAG_CLICK_DISTANCE) return null;
      const item = e.target.closest('.task-item');
      const input = item && item.querySelector('input[data-box]');
      const text = item && item.querySelector('label.task > span');
      if (!input || !text) return null;
      return e.clientX < text.getBoundingClientRect().left ? input : null;
    }

    function copySaid(doc) {
      const said = doc.getElementById('code-said') || doc.body.appendChild(Object.assign(doc.createElement('span'), { id: 'code-said', className: 'code-said' }));
      said.setAttribute('role', 'status');
      return said;
    }

    function copyCode(button, text = button.parentNode.querySelector('pre code')?.textContent || '', idle = 'Copy code') {
      const said = copySaid(button.ownerDocument);
      const shown = (label) => {
        button.setAttribute('aria-label', label);
        button.title = label;
        said.textContent = label === idle ? '' : label;
      };
      Promise.resolve().then(() => root.navigator.clipboard.writeText(text)).then(() => {
        button.classList.add('copied');
        button.querySelector('.pencil-tick') || button.insertAdjacentHTML('beforeend', '<span class="pencil-tick writing" aria-hidden="true"></span>');
        shown('Copied');
      }, () => shown('Could not copy')).finally(() => {
        clearTimeout(button.copyTimer);
        button.copyTimer = setTimeout(() => {
          button.classList.remove('copied');
          button.querySelector('.pencil-tick')?.remove();
          shown(idle);
        }, 1200);
      });
    }

    let framed = null;

    function unframe() {
      if (!framed) return;
      framed.frame.remove();
      framed.img.classList.remove('picked');
      framed = null;
    }

    function innerWidth(img) {
      return img.getBoundingClientRect().width;
    }

    function placeFrame() {
      if (!framed) return;
      const box = container.getBoundingClientRect();
      const r = framed.img.getBoundingClientRect();
      Object.assign(framed.frame.style, { left: `${r.left - box.left}px`, top: `${r.top - box.top}px`, width: `${r.width}px`, height: `${r.height}px` });
      framed.frame.querySelector('.pic-size').textContent = `${Math.round(innerWidth(framed.img))} px`;
    }

    function pictureAt(img) {
      const blk = img.closest('.blk');
      if (!blk) return null;
      const block = blocks[Number(blk.dataset.i)];
      if (!block) return null;
      const shown = [...blk.querySelectorAll('img.note-img')];
      if (!(editing?.run && blk.classList.contains('editing'))) return { start: shifted(block.start), length: block.end - block.start, index: shown.indexOf(img) };
      const after = shown.filter((pic) => (editing.selectionText || editing.area).compareDocumentPosition(pic) & Node.DOCUMENT_POSITION_FOLLOWING);
      return { start: editing.start, length: editing.end - editing.start, index: after.includes(img) ? ed.pictureSpans(editing.prefix + editing.area.value).length + after.indexOf(img) : shown.indexOf(img) };
    }

    function pictureAgain(start, index) {
      const blk = container.querySelector(`.blk[data-start="${start}"]`);
      return blk && blk.querySelectorAll('img.note-img')[index];
    }

    function frameDrawn(img, reveal = true) {
      if (!noteFocused()) document.activeElement.blur();
      frame(img);
      if (!img.complete) img.addEventListener('load', placeFrame, { once: true });
      if (reveal) img.scrollIntoView({ block: 'nearest' });
    }

    function framePicture(img) {
      const at = pictureAt(img);
      if (editing) stop();
      const again = at && pictureAgain(at.start, at.index);
      if (again) frameDrawn(again);
    }

    function stepPast(img, forward, lineWise) {
      const at = pictureAt(img);
      const blk = img.closest('.blk');
      if (!at || !blk) return;
      const raw = lines[at.start];
      const kept = keptPictures(blk, raw);
      const k = kept.findIndex((pic) => pic.img === img);
      const next = k < 0 ? null : kept[k + (forward ? 1 : -1)];
      if (k >= 0) {
        const from = forward ? kept[k].end : next ? next.end : blk.querySelector('li') ? ed.listPrefix(raw).length : 0;
        const to = forward ? (next ? next.at : raw.length) : kept[k].at;
        const caret = lineStart(at.start) + (forward ? from : to);
        if (raw.slice(from, to).trim()) {
          unframe();
          return editSpan(caret, caret);
        }
        if (next) return frameDrawn(next.img);
      }
      const line = forward ? at.start + at.length : at.start - 1;
      if (!lineWise || line < 0 || line >= lines.length) return;
      unframe();
      editLine(line, forward ? 'start' : 'end');
    }

    function enterAfter(img, key) {
      const at = pictureAt(img);
      const spans = at && blocks[blockAtLine(at.start)]?.kind === 'line' ? ed.pictureSpans(lines[at.start]) : [];
      const span = spans[at?.index];
      if (!span) return;
      unframe();
      const end = span.at + span.length;
      const next = spans[at.index + 1]?.at ?? lines[at.start].length;
      const caret = lineStart(at.start) + (lines[at.start].slice(end, next).trim() ? end : next);
      editSpan(caret, caret, true);
      if (editing && key !== '') key ? typeIn(key) : enterLine();
    }

    function pictureMarkdown(img) {
      const at = pictureAt(img);
      return at ? ed.pictureSource(lines.slice(at.start, at.start + at.length).join('\n'), at.index) : '';
    }

    function frame(img) {
      unframe();
      const frameEl = document.createElement('div');
      frameEl.className = 'pic-frame';
      frameEl.innerHTML = '<span class="pic-size"></span><button type="button" class="pic-handle" aria-label="Resize picture: drag, or use the arrow keys" title="Drag to resize · double-click to reset"></button>';
      container.appendChild(frameEl);
      img.classList.add('picked');
      framed = { img, frame: frameEl };
      placeFrame();
      const handle = frameEl.querySelector('.pic-handle');
      handle.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        handle.setPointerCapture(e.pointerId);
        const startX = e.clientX;
        const startWidth = innerWidth(img);
        const most = Math.max(48, (img.closest('.blk') || container).clientWidth);
        let width = startWidth;
        const move = (m) => {
          if (!(m.buttons & 1)) return up();
          width = Math.round(Math.min(most, Math.max(48, startWidth + m.clientX - startX)));
          img.style.width = `${width}px`;
          placeFrame();
        };
        let done = false;
        const up = () => {
          if (done) return;
          done = true;
          handle.removeEventListener('pointermove', move);
          handle.removeEventListener('pointerup', up);
          handle.removeEventListener('pointercancel', up);
          handle.removeEventListener('lostpointercapture', up);
          if (handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId);
          if (Math.abs(width - startWidth) >= 2) resizePicture(img, width);
        };
        handle.addEventListener('pointermove', move);
        handle.addEventListener('pointerup', up);
        handle.addEventListener('pointercancel', up);
        handle.addEventListener('lostpointercapture', up);
      });
      handle.addEventListener('dblclick', (e) => {
        e.preventDefault();
        e.stopPropagation();
        resizePicture(img, 0);
      });
      handle.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        const now = innerWidth(img);
        resizePicture(img, Math.max(48, Math.round(now + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 100 : 20))));
      });
    }

    function resizePicture(img, width) {
      const at = pictureAt(img);
      if (!at || at.index < 0) return;
      if (editing) stop();
      const before = lines.slice(at.start, at.start + at.length).join('\n');
      const after = ed.setPictureWidth(before, at.index, width);
      if (after === before) return;
      lines.splice(at.start, at.length, ...after.split('\n'));
      changed();
      draw();
      const again = pictureAgain(at.start, at.index);
      if (!again) return;
      const show = () => {
        frame(again);
        framed.frame.querySelector('.pic-handle').focus({ preventScroll: true });
      };
      if (again.complete) show();
      else again.addEventListener('load', show, { once: true });
    }

    function deletePicture(img) {
      const at = pictureAt(img);
      unframe();
      if (at && at.index >= 0) dropPicture(at.start, at.length, at.index);
    }

    function dropPicture(start, length, index) {
      if (editing) stop();
      const before = lines.slice(start, start + length).join('\n');
      const gone = ed.removePicture(before, index);
      if (gone.at < 0) return;
      lines.splice(start, length, ...gone.text.split('\n'));
      changed();
      draw();
      const caret = lineStart(start) + gone.at;
      editSpan(caret, caret);
    }

    function lonePicture(el) {
      const blk = el.closest('.blk');
      const pictures = blk && !blk.textContent.trim() ? blk.querySelectorAll('img.note-img') : [];
      return pictures.length === 1 && drawn(pictures[0]) ? pictures[0] : null;
    }

    container.addEventListener('mousedown', (e) => {
      if (e.detail > 1 && e.target.closest('img.note-img')) e.preventDefault();
    });

    container.addEventListener('dblclick', (e) => {
      const img = !e.target.closest('img.note-img') && lonePicture(e.target);
      if (!img || img.closest('.editing')) return;
      const blk = img.closest('.blk');
      unframe();
      if (blk) editLine(shifted(Number(blk.dataset.start)), 'end', false, true);
    });

    function onFrameKey(e) {
      if (!framed) return;
      if (!framed.img.isConnected || !framed.frame.isConnected) return unframe();
      const remove = (e.key === 'Backspace' || e.key === 'Delete') && noteFocused() && !selectedSpan();
      const focus = document.activeElement;
      const here = (((!focus || focus === document.body) && active()) || focus === container || Boolean(focus.closest?.('.pic-handle'))) && !selectedSpan();
      const sideways = e.key === 'ArrowLeft' || e.key === 'ArrowRight';
      const move = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter'].includes(e.key) && !e.isComposing && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && here && !(sideways && e.target.closest?.('.pic-handle'));
      const typed = [...e.key].length === 1 && !e.isComposing && !e.metaKey && !e.ctrlKey && !e.altKey && here;
      if (here && !e.metaKey && !e.ctrlKey && !e.altKey && (e.keyCode === 229 || e.key === 'Process')) return enterAfter(framed.img, '');
      if (typed) {
        e.preventDefault();
        e.stopPropagation();
        enterAfter(framed.img, e.key);
        return;
      }
      if (move) {
        e.preventDefault();
        e.stopPropagation();
        if (e.key === 'Enter') enterAfter(framed.img);
        else stepPast(framed.img, e.key === 'ArrowDown' || e.key === (getComputedStyle(container).direction === 'rtl' ? 'ArrowLeft' : 'ArrowRight'), !sideways);
        return;
      }
      if (e.key !== 'Escape' && !remove) return;
      e.preventDefault();
      e.stopPropagation();
      if (remove) deletePicture(framed.img);
      else unframe();
    }
    document.addEventListener('keydown', onFrameKey, true);
    root.addEventListener('resize', placeFrame);

    container.addEventListener('click', (e) => {
      pressed = false;
      clearTimeout(release);
      if (extended) {
        extended = false;
        return;
      }
      if (e.target.closest('.pic-frame')) return;
      const found = e.target.closest('.pic-text');
      if (found) {
        const said = found.querySelector('.pic-text-said');
        const open = found.querySelector('.pic-text-open');
        if (e.target.closest('.pic-text-copy')) copyCode(e.target.closest('.pic-text-copy'), said.dataset.text, 'Copy text');
        else if (e.target.closest('.pic-text-open')) {
          said.hidden = !said.hidden;
          open.setAttribute('aria-expanded', String(!said.hidden));
        }
        return;
      }
      const copy = e.target.closest('.code-copy');
      if (copy) {
        copyCode(copy);
        return;
      }
      const language = menu && e.target.closest('.code-lang');
      if (language) {
        codeLanguage(language);
        return;
      }
      const pic = e.target.closest('img.note-img');
      if (pic && !e.shiftKey) {
        e.preventDefault();
        if (pic.closest('.editing')) framePicture(pic);
        else frame(pic);
        return;
      }
      unframe();
      const resume = sourcePress && Math.hypot(e.clientX - sourcePress.x, e.clientY - sourcePress.y) < DRAG_CLICK_DISTANCE;
      sourcePress = null;
      if (resume && editing && editing.selectionText && editing.selectionText.contains(e.target)) {
        e.preventDefault();
        const { area, selectionText } = editing;
        const prefix = caretIn(selectionText, e.clientX, e.clientY);
        const top = selectionText.scrollTop, left = selectionText.scrollLeft;
        area.style.cssText = selectionText.style.cssText;
        selectionText.replaceWith(area);
        delete editing.selectionText;
        area.focus({ preventScroll: true });
        const caret = prefix === null ? area.value.length : prefix.length;
        area.setSelectionRange(caret, caret);
        area.scrollTop = top;
        area.scrollLeft = left;
        return;
      }
      const span = !e.target.closest('input[data-box], a') && selectedSpan();
      if (span) {
        e.preventDefault();
        if (editing && !editing.selectionText) {
          stop();
          selectSpan(span[0], span[1]);
        }
        return;
      }
      const box = boxFor(e);
      if (box) {
        if (e.target !== box) e.preventDefault();
        const line = shifted(Number(box.closest('.blk').dataset.start));
        const top = box.getBoundingClientRect().top;
        const wasEditing = Boolean(editing);
        stop();
        if (Number.isInteger(line) && line >= 0 && line < lines.length && ed.isBox(lines[line])) {
          lines[line] = ed.toggleBox(lines[line]);
          changed();
          const input = wasEditing ? container.querySelector(`.blk[data-start="${line}"] input[data-box]`) : box;
          if (input) {
            const checked = ed.itemHead(lines[line]).includes('[x]');
            input.checked = checked;
            input.defaultChecked = checked;
            input.closest('label.task').classList.toggle('done', checked);
            input.focus({ preventScroll: true });
            scroller.scrollBy(0, input.getBoundingClientRect().top - top);
          }
        }
        return;
      }
      if (e.target.closest('summary')) return;
      if (e.target.closest('label.task') && !e.target.closest('textarea')) e.preventDefault();
      let blk = e.target.closest('.blk');
      if (blk && blk.classList.contains('editing') && editing?.run && !e.target.closest('.line-edit, a')) {
        const line = editing.start;
        stop();
        blk = container.querySelector(`.blk[data-start="${line}"]`);
      }
      const tail = !blk && e.target.closest('.doc-tail');
      if (e.target.closest('a') || (!blk && !tail) || (blk && blk.classList.contains('editing'))) {
        settle();
        return;
      }
      if (tail) {
        stop();
        if (lines[lines.length - 1].trim()) {
          lines.push('');
          changed();
          draw();
        }
        editLine(lines.length - 1, 'end', false);
        return;
      }
      const lone = !e.shiftKey && !blk.querySelector('li') && lonePicture(blk);
      if (lone) {
        frame(lone);
        return;
      }
      const block = blocks[Number(blk.dataset.i)];
      const prefix = block && block.kind === 'line' ? caretIn(blk, e.clientX, e.clientY) : null;
      const line = shifted(Number(blk.dataset.start));
      const cell = block && block.kind === 'table' ? e.target.closest('td, th') : null;
      const inCell = cell && !e.shiftKey ? caretIn(cell, e.clientX, e.clientY) : null;
      stop();
      if (cell && !e.shiftKey && editCell(blockAtLine(line), cell.parentNode.rowIndex, cell.cellIndex, inCell === null ? 'end' : { shown: inCell })) return;
      const raw = lines[line] || '';
      const caret = cell ? ed.cellEnd(lines.slice(line, line + block.end - block.start).join('\n'), cell.parentNode.rowIndex, cell.cellIndex) : prefix !== null && raw.trim() ? ed.rawOffset(raw, prefix, ed.listed(lines, line)) : 'end';
      editLine(line, caret, false, e.shiftKey);
    });

    const FOLDS_KEPT = 40;
    const FOLD_MS = 160;
    const foldChevron = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';
    const keptFolds = foldKey ? readFolds()[foldKey] : null;
    const folded = new Set(Array.isArray(keptFolds) ? keptFolds : []);
    let foldNotes = new Map();
    let foldShown = [];

    function readFolds() {
      try {
        const all = JSON.parse(localStorage.getItem('leo-folds') || '{}');
        return all && typeof all === 'object' && !Array.isArray(all) ? all : {};
      } catch (e) {
        return {};
      }
    }

    function saveFolds() {
      if (!foldKey) return;
      const all = readFolds();
      delete all[foldKey];
      if (folded.size) all[foldKey] = [...folded];
      const keys = Object.keys(all);
      for (const old of keys.slice(0, Math.max(0, keys.length - FOLDS_KEPT))) delete all[old];
      try { localStorage.setItem('leo-folds', JSON.stringify(all)); } catch (e) {}
    }

    function headings() {
      const seen = new Map();
      return blocks.map((block) => {
        const found = block.kind === 'line' && lines[block.start].match(/^\s*(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/);
        if (!found) return null;
        const base = `${found[1].length}:${found[2]}`;
        const n = seen.get(base) || 0;
        seen.set(base, n + 1);
        return { level: found[1].length, key: n ? `${base}:${n}` : base, text: found[2] };
      });
    }

    function foldRanges(heads) {
      const ranges = [];
      let open = null;
      blocks.forEach((block, i) => {
        const head = heads[i];
        if (head && open && head.level <= open.level) open = null;
        if (open) open.to = block.end;
        if (head && !open && folded.has(head.key)) {
          open = { owner: i, level: head.level, from: block.end, to: block.end };
          ranges.push(open);
        }
      });
      return ranges;
    }

    function applyFolds(moving = null) {
      const heads = headings();
      const ranges = foldRanges(heads);
      const hidden = new Map();
      for (const range of ranges) {
        for (let i = range.owner + 1; i < blocks.length && blocks[i].start < range.to; i++) hidden.set(i, range.owner);
      }
      foldShown = ranges;
      const moves = [];
      rendered.forEach((r, i) => {
        const { el } = r;
        const hide = hidden.has(i);
        if (el.classList.contains('blk-folded') !== hide) moves.push({ el, hide, move: moving !== null && (hidden.get(i) === moving || (!hide && i > moving)) });
        const head = heads[i];
        const editingNow = el.classList.contains('editing');
        if (!head || editingNow) {
          if (r.fold) {
            el.querySelector('.fold-btn')?.remove();
            el.classList.remove('blk-fold', 'blk-closed');
            r.fold = '';
          }
          return;
        }
        const closed = folded.has(head.key);
        const range = closed ? ranges.find((x) => x.owner === i) : null;
        const inside = range ? lines.slice(range.from, range.to).filter((line) => line.trim()) : [];
        let fenced = false;
        const tasks = inside.filter((line) => {
          if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
          else if (!fenced) return ed.isBox(line);
          return false;
        });
        const done = tasks.filter((line) => /^\S+ {1,4}\[[xX]\]/.test(line.trimStart())).length;
        const lineCount = inside.length - tasks.length;
        const notes = range ? foldNotes.get(blocks[i].start) || 0 : 0;
        const said = range ? [lineCount ? `${lineCount} ${lineCount === 1 ? 'line' : 'lines'}` : '', tasks.length ? `${done} of ${tasks.length} ${tasks.length === 1 ? 'task' : 'tasks'} done` : '', notes ? `${notes} margin ${notes === 1 ? 'note' : 'notes'}` : ''].filter(Boolean).join(' · ') : '';
        const sign = `${closed}|${said}|${head.text}`;
        if (r.fold === sign) return;
        const h = el.querySelector('h1, h2, h3, h4, h5, h6');
        if (!h) return;
        r.fold = sign;
        let button = el.querySelector('.fold-btn');
        if (button && button.parentElement !== h) {
          button.remove();
          button = null;
        }
        if (!button) {
          button = document.createElement('button');
          button.type = 'button';
          button.className = 'fold-btn';
          button.innerHTML = foldChevron;
          h.prepend(button);
        }
        el.classList.add('blk-fold');
        button.setAttribute('aria-expanded', String(!closed));
        button.setAttribute('aria-label', `${closed ? 'Unfold' : 'Fold'} ${head.text}`);
        el.classList.toggle('blk-closed', closed);
        if (said) h.dataset.foldSaid = said;
        else delete h.dataset.foldSaid;
      });
      foldMoves(moves);
    }

    function foldMoves(moves) {
      const moved = moves.filter((m) => m.move && m.el.animate);
      const still = !moved.length || (window.leoMotion && window.leoMotion.stillMotion && window.leoMotion.stillMotion());
      const ease = still ? '' : getComputedStyle(document.documentElement).getPropertyValue('--ease-move').trim() || 'ease';
      const leaving = still ? [] : moved.filter((m) => m.hide).map(({ el }) => {
        const height = el.getBoundingClientRect().height;
        const clone = el.cloneNode(true);
        clone.classList.remove('blk-folded', 'margin-room');
        clone.classList.add('blk-leaving');
        clone.removeAttribute('data-start');
        clone.removeAttribute('data-i');
        clone.setAttribute('aria-hidden', 'true');
        return { el: clone, height, at: el };
      });
      for (const { el, at } of leaving) at.before(el);
      for (const { el, hide } of moves) el.classList.toggle('blk-folded', hide);
      curtain(leaving, ease, true);
      const arriving = still ? [] : moved.filter((m) => !m.hide).map(({ el }) => el);
      if (!arriving.length) return;
      requestAnimationFrame(() => curtain(arriving.map((el) => ({ el, height: el.getBoundingClientRect().height })), ease, false));
    }

    function curtain(parts, ease, closing) {
      const total = parts.reduce((sum, { height }) => sum + height, 0) || 1;
      let above = 0;
      for (const { el, height } of parts) {
        const from = above / total;
        const to = (above + height) / total;
        above += height;
        const open = { height: `${height}px`, minHeight: '0px', opacity: 1, overflow: 'visible' };
        const shut = { height: '0px', minHeight: '0px', opacity: 0, overflow: 'hidden' };
        const held = { ...open, overflow: 'hidden' };
        const frames = closing ? [{ ...open, offset: 0 }, { ...held, offset: 1 - to }, { ...shut, offset: 1 - from }, { ...shut, offset: 1 }] : [{ ...shut, offset: 0 }, { ...shut, offset: from }, { ...held, offset: to }, { ...open, offset: 1 }];
        const run = el.animate(frames, { duration: FOLD_MS, easing: ease });
        if (closing) run.finished.finally(() => el.remove());
      }
    }

    function unfoldAt(i) {
      let range;
      let opened = false;
      while ((range = foldShown.find((r) => i > r.owner && blocks[i] && blocks[i].start < r.to))) {
        folded.delete(headings()[range.owner].key);
        applyFolds();
        opened = true;
      }
      if (!opened) return;
      saveFolds();
      container.dispatchEvent(new CustomEvent('leo-folds'));
    }

    function toggleFold(button) {
      const blk = button.closest('.blk');
      let i = rendered.findIndex((r) => r.el === blk);
      if (i < 0) return;
      if (editing) {
        const line = blocks[i].start + (i > editing.last ? editing.end - editing.originalEnd : 0);
        stop();
        i = blocks.findIndex((block) => block.start === line);
      }
      const head = i >= 0 && headings()[i];
      if (!head) return;
      if (folded.has(head.key)) folded.delete(head.key);
      else folded.add(head.key);
      saveFolds();
      applyFolds(i);
      container.dispatchEvent(new CustomEvent('leo-folds'));
    }

    const stopFoldPress = (e) => {
      const button = e.target.closest && e.target.closest('.fold-btn');
      if (!button || !container.contains(button)) return;
      e.stopPropagation();
      if (e.type !== 'click') e.preventDefault();
      else toggleFold(button);
    };
    for (const type of ['pointerdown', 'mousedown', 'click', 'dblclick']) container.addEventListener(type, stopFoldPress, true);

    draw();

    function insert(text) {
      if (editing && editing.selectionText) stop();
      const at = !editing && framed && framed.img.isConnected ? pictureAt(framed.img) : null;
      if (at && noteFocused()) enterAfter(framed.img, '');
      if (editing) {
        const { area } = editing;
        const before = lineValue().slice(0, editing.prefix.length + area.selectionStart);
        const inline = editing.kind === 'line' && ed.listed(lines, editing.start);
        const lead = !inline && before && !before.endsWith('\n') ? '\n' : '';
        typeIn(`${lead}${text}${inline ? '' : '\n'}`);
        return;
      }
      if (at) return pasteUnder(at, text);
      const last = lines[lines.length - 1];
      if (last.trim()) lines.push('');
      if (lines.length === 1 && !lines[0].trim()) lines = text.split('\n');
      else lines.push(...text.split('\n'));
      changed();
      draw();
    }

    function codeLanguage(button) {
      const blk = button.closest('.blk');
      const start = blk && shifted(Number(blk.dataset.start));
      const fence = /^(\s*(?:`{3,}|~{3,})[^\S\n]*)([\w+#.-]*)/;
      if (!blk || !fence.test(lines[start] || '')) return;
      const now = lines[start].match(fence)[2];
      menu(button, { label: 'Language', find: 'Find a language', rows: md.CODE_LANGUAGES.map(([lang, text]) => ({ text, checked: lang === now, run: () => {
        if (!fence.test(lines[start] || '')) return;
        stop();
        lines[start] = lines[start].replace(fence, (_, head) => head + lang);
        changed();
        draw();
      } })) });
    }

    function tableAct(start, ops) {
      const block = blocks[blockAtLine(start)];
      if (!block || block.kind !== 'table' || block.start !== start) return;
      stop();
      const text = lines.slice(start, block.end).join('\n');
      const next = [].concat(ops).reduce((t, op) => t && ed.tableEdit(t, op), text);
      if (!next || next === text) return;
      lines.splice(start, block.end - start, ...next.split('\n'));
      changed();
      draw();
      if (tableTools) tableTools.hide();
    }

    function dropTable(start) {
      const block = blocks[blockAtLine(start)];
      if (!block || block.kind !== 'table' || block.start !== start) return;
      stop();
      const blank = !(lines[block.end] ?? 'x').trim() && (!start || !lines[start - 1].trim());
      lines.splice(start, block.end - start + (blank && block.end < lines.length ? 1 : 0));
      if (!lines.length) lines.push('');
      changed();
      draw();
      if (tableTools) tableTools.hide();
    }

    function tableMenu(owner, here, which, after = null, point = null) {
      const { start, row, col } = here;
      const body = row - 1;
      const rule = (lines[start + 1] || '').replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|');
      const columns = rule.length;
      const mark = (rule[col] || '').trim();
      const align = mark.startsWith(':') ? (mark.endsWith(':') ? 'center' : 'left') : mark.endsWith(':') ? 'right' : '';
      const act = (op) => () => {
        tableAct(start, op);
        if (after) after();
      };
      const markdown = { text: 'Edit as Markdown', icon: TABLE_ICON.code, run: () => { stop(); editLine(start + (row ? row + 1 : 0), 'end', true, true); } };
      const rows = which !== 'col' ? [
        { text: 'Insert row above', icon: TABLE_ICON.up, off: !row, run: act({ type: 'insertRow', index: body }) },
        { text: 'Insert row below', icon: TABLE_ICON.down, run: act({ type: 'insertRow', index: body + 1 }) },
      ] : [];
      const cols = which !== 'row' ? [
        { text: 'Insert column left', icon: TABLE_ICON.left, run: act({ type: 'insertCol', index: col }) },
        { text: 'Insert column right', icon: TABLE_ICON.right, run: act({ type: 'insertCol', index: col + 1 }) },
        { text: 'Align', icon: TABLE_ICON.align, next: [['Left', 'left'], ['Center', 'center'], ['Right', 'right'], ['Automatic', '']].map(([text, value]) => ({ text, checked: align === value, run: act({ type: 'align', index: col, value }) })) },
      ] : [];
      const gone = [
        ...(which !== 'col' ? [{ text: 'Delete row', icon: TABLE_ICON.trash, danger: true, off: !row, run: act({ type: 'deleteRow', index: body }) }] : []),
        ...(which !== 'row' ? [{ text: 'Delete column', icon: TABLE_ICON.trash, danger: true, off: columns < 2, run: act({ type: 'deleteCol', index: col }) }] : []),
        { text: 'Delete table', icon: TABLE_ICON.trash, danger: true, run: () => dropTable(start) },
      ];
      menu(owner, { label: which === 'row' ? 'Row' : which === 'col' ? 'Column' : 'Table', point, rows: [...rows, ...cols, { line: true }, markdown, { line: true }, ...gone] });
    }

    const tableIcon = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
    const TABLE_ICON = {
      up: tableIcon('<rect x="4" y="13" width="16" height="7" rx="1.5"/><path d="M12 3.5v6M9 6.5h6"/>'),
      down: tableIcon('<rect x="4" y="4" width="16" height="7" rx="1.5"/><path d="M12 14.5v6M9 17.5h6"/>'),
      left: tableIcon('<rect x="13" y="4" width="7" height="16" rx="1.5"/><path d="M3.5 12h6M6.5 9v6"/>'),
      right: tableIcon('<rect x="4" y="4" width="7" height="16" rx="1.5"/><path d="M14.5 12h6M17.5 9v6"/>'),
      align: tableIcon('<path d="M5 7h14M5 12h9M5 17h12"/>'),
      code: tableIcon('<path d="M8.5 7.5L4 12l4.5 4.5M15.5 7.5L20 12l-4.5 4.5"/>'),
      trash: tableIcon('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>'),
      plus: tableIcon('<path d="M12 6v12M6 12h12"/>'),
      dots: '<svg viewBox="0 0 12 12" aria-hidden="true"><circle cx="4" cy="2.5" r="1.1"/><circle cx="8" cy="2.5" r="1.1"/><circle cx="4" cy="6" r="1.1"/><circle cx="8" cy="6" r="1.1"/><circle cx="4" cy="9.5" r="1.1"/><circle cx="8" cy="9.5" r="1.1"/></svg>',
    };

    const tableTools = noteTools && menu ? (() => {
      const box = document.createElement('div');
      box.className = 'table-tools';
      box.innerHTML = `<button type="button" class="table-grip" data-grip="row" aria-label="Row" aria-haspopup="menu" hidden>${TABLE_ICON.dots}</button><button type="button" class="table-grip" data-grip="col" aria-label="Column" aria-haspopup="menu" hidden>${TABLE_ICON.dots}</button><div class="table-edge" hidden></div><button type="button" class="table-add" data-add="row" aria-label="Add row" hidden>${TABLE_ICON.plus}</button><button type="button" class="table-add" data-add="col" aria-label="Add column" hidden>${TABLE_ICON.plus}</button>`;
      container.appendChild(box);
      const [rowGrip, colGrip, edge, addRow, addCol] = box.children;
      let at = null;
      let drag = null;
      let moved = false;
      const place = (el, left, top, width, height) => Object.assign(el.style, { left: `${left}px`, top: `${top}px`, width: width == null ? '' : `${width}px`, height: height == null ? '' : `${height}px` });
      const hide = () => {
        at?.table.classList.remove('table-near');
        at = null;
        for (const el of box.children) el.hidden = true;
      };
      const placeAt = (table, start, row, col, line) => {
        if (at && at.table === table && at.row === row.rowIndex && at.col === col && at.line === line) return;
        const base = container.getBoundingClientRect();
        const rect = table.getBoundingClientRect();
        const r = row.getBoundingClientRect();
        const h = table.rows[0].cells[col].getBoundingClientRect();
        const last = table.rows[0].cells.length - 1;
        if (at?.table !== table) at?.table.classList.remove('table-near');
        table.classList.add('table-near');
        at = { table, start, row: row.rowIndex, col, line };
        rowGrip.hidden = false;
        place(rowGrip, rect.left - base.left - 16, r.top - base.top + r.height / 2 - 11);
        colGrip.hidden = false;
        place(colGrip, h.left - base.left + h.width / 2 - 11, rect.top - base.top - 16);
        edge.hidden = line < 0;
        if (line >= 0) place(edge, table.rows[0].cells[line].getBoundingClientRect().right - base.left - 4, rect.top - base.top, 9, rect.height);
        addRow.hidden = row.rowIndex !== table.rows.length - 1;
        place(addRow, rect.left - base.left, rect.bottom - base.top, rect.width, 16);
        addCol.hidden = col !== last;
        place(addCol, rect.right - base.left, rect.top - base.top, 16, rect.height);
      };
      const show = (e) => {
        const blk = e.target.closest?.('.blk-table');
        const cell = blk && e.target.closest('td, th');
        if (!cell) {
          const near = at && at.table.isConnected && at.table.getBoundingClientRect();
          if (!blk && (!near || e.clientX < near.left - 32 || e.clientX > near.right + 32 || e.clientY < near.top - 32 || e.clientY > near.bottom + 32)) hide();
          return;
        }
        const table = cell.closest('table');
        const box = cell.getBoundingClientRect();
        const last = table.rows[0].cells.length - 1;
        const col = Math.min(cell.cellIndex, last);
        const line = Math.abs(e.clientX - box.right) <= 6 && col < last ? col : Math.abs(e.clientX - box.left) <= 6 && col > 0 ? col - 1 : -1;
        placeAt(table, shifted(Number(blk.dataset.start)), cell.parentNode, col, line);
      };
      const point = (start, row, col) => {
        const table = container.querySelector(`.blk[data-i="${blockAtLine(start)}"] table`);
        const tr = table && table.rows[row];
        if (!tr) return null;
        at = null;
        placeAt(table, start, tr, Math.min(col, table.rows[0].cells.length - 1), -1);
        return rowGrip;
      };
      const parts = (d) => (d.kind === 'row' ? [...d.table.rows].slice(1).map((r) => [r]) : [...d.table.rows[0].cells].map((_, j) => [...d.table.rows].map((r) => r.cells[j]).filter(Boolean)));
      const offset = (d, to) => {
        const own = d.boxes[d.index], there = d.boxes[to], row = d.kind === 'row';
        if (to === d.index) return 0;
        return to > d.index ? (row ? there.bottom - own.bottom : there.right - own.right) : row ? there.top - own.top : there.left - own.left;
      };
      const end = (keep) => {
        if (!drag) return;
        const d = drag;
        drag = null;
        removeEventListener('keydown', escape, true);
        edge.classList.remove('on');
        if (d.kind === 'edge' && d.cols) {
          d.cols.remove();
          if (d.old) d.table.prepend(d.old);
        }
        moved = d.moved;
        if (d.kind === 'edge') {
          if (keep && d.moved) {
            const least = Math.min(...d.widths);
            tableAct(d.start, d.widths.map((w, index) => ({ type: 'width', index, value: Math.max(3, Math.round((3 * w) / least)) })));
          }
          return;
        }
        if (!d.moved) return;
        const to = keep ? d.to : d.index;
        const axis = d.kind === 'row' ? 'Y' : 'X';
        for (const el of d.parts[d.index]) {
          el.classList.add('table-settle');
          el.style.transform = `translate${axis}(${offset(d, to)}px)`;
        }
        if (!keep) for (const [i, part] of d.parts.entries()) if (i !== d.index) for (const el of part) el.style.transform = '';
        d.lift.classList.add('gone');
        const still = root.leoMotion?.stillMotion?.();
        setTimeout(() => {
          d.lift.remove();
          d.table.classList.remove('table-dragging');
          for (const part of d.parts) for (const el of part) el.classList.remove('table-lifted', 'table-settle'), el.style.transform = '';
          if (to !== d.index) tableAct(d.start, { type: d.kind === 'row' ? 'moveRow' : 'moveCol', index: d.index, to });
        }, still ? 0 : 200);
      };
      const escape = (e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        end(false);
      };
      container.addEventListener('pointermove', (e) => {
        if (!drag && e.pointerType !== 'touch' && !box.contains(e.target)) show(e);
      });
      for (const el of [container, box]) el.addEventListener('pointerleave', (e) => {
        if (!drag && !box.contains(e.relatedTarget) && !container.contains(e.relatedTarget)) show(e);
      });
      box.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        const grip = e.target.closest('.table-grip, .table-edge');
        if (!grip || !at || e.button !== 0) return;
        const kind = grip === edge ? 'edge' : grip.dataset.grip;
        if (kind === 'row' && !at.row) return;
        if (editing) stop();
        const table = container.querySelector(`.blk[data-i="${blockAtLine(at.start)}"] table`);
        if (!table) return;
        drag = { kind, start: at.start, table, index: kind === 'row' ? at.row - 1 : kind === 'col' ? at.col : at.line, x: e.clientX, y: e.clientY, moved: false };
        grip.setPointerCapture(e.pointerId);
        addEventListener('keydown', escape, true);
      });
      box.addEventListener('pointermove', (e) => {
        const d = drag;
        if (!d) return;
        if (!d.moved) {
          if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return;
          d.moved = true;
          if (d.kind === 'edge') {
            d.widths = [...d.table.rows[0].cells].map((c) => c.getBoundingClientRect().width);
            d.first = d.widths.slice();
            d.cols = document.createElement('colgroup');
            d.cols.innerHTML = d.widths.map(() => '<col>').join('');
            d.old = d.table.querySelector('colgroup');
            d.old?.remove();
            d.table.prepend(d.cols);
            edge.classList.add('on');
          } else {
            d.parts = parts(d);
            d.boxes = d.parts.map((p) => (d.kind === 'row' ? p[0].getBoundingClientRect() : p.reduce((b, c) => { const r = c.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width, top: Math.min(b.top, r.top), bottom: Math.max(b.bottom, r.bottom) }; }, { top: Infinity, bottom: -Infinity })));
            const own = d.boxes[d.index];
            d.size = d.kind === 'row' ? own.height : own.width;
            d.lift = document.createElement('div');
            d.lift.className = 'table-lift';
            box.append(d.lift);
            d.table.classList.add('table-dragging');
            for (const el of d.parts[d.index]) el.classList.add('table-lifted');
            d.to = d.index;
          }
        }
        const base = container.getBoundingClientRect();
        if (d.kind === 'edge') {
          const rect = d.table.getBoundingClientRect();
          const pair = d.first[d.index] + d.first[d.index + 1];
          d.widths[d.index] = Math.min(pair - 32, Math.max(32, d.first[d.index] + e.clientX - d.x));
          d.widths[d.index + 1] = pair - d.widths[d.index];
          const total = d.widths.reduce((a, b) => a + b);
          [...d.cols.children].forEach((c, i) => { c.style.width = `${(100 * d.widths[i]) / total}%`; });
          place(edge, d.table.rows[0].cells[d.index].getBoundingClientRect().right - base.left - 4, rect.top - base.top, 9, rect.height);
          return;
        }
        const row = d.kind === 'row';
        const own = d.boxes[d.index];
        const first = d.boxes[0], last = d.boxes[d.boxes.length - 1];
        const shift = row ? Math.min(last.bottom - own.bottom, Math.max(first.top - own.top, e.clientY - d.y)) : Math.min(last.right - own.right, Math.max(first.left - own.left, e.clientX - d.x));
        const mid = (b) => (row ? b.top + b.height / 2 : b.left + b.width / 2);
        const here = mid(own) + shift;
        d.to = d.boxes.filter((b, i) => (i < d.index ? mid(b) < here : i > d.index && mid(b) <= here)).length;
        for (const el of d.parts[d.index]) el.style.transform = `translate${row ? 'Y' : 'X'}(${shift}px)`;
        place(d.lift, own.left - base.left + (row ? 0 : shift), own.top - base.top + (row ? shift : 0), own.right - own.left, own.bottom - own.top);
        for (const [i, part] of d.parts.entries()) {
          if (i === d.index) continue;
          const by = i > d.index && i <= d.to ? -d.size : i < d.index && i >= d.to ? d.size : 0;
          for (const el of part) el.style.transform = by ? `translate${row ? 'Y' : 'X'}(${by}px)` : '';
        }
      });
      box.addEventListener('pointerup', () => end(true));
      box.addEventListener('pointercancel', () => end(false));
      box.addEventListener('click', (e) => {
        e.stopPropagation();
        const button = e.target.closest('button');
        if (!button || !at) return;
        if (button.dataset.add) {
          const rows = at.table.rows.length - 1;
          const cols = at.table.rows[0].cells.length;
          return tableAct(at.start, button.dataset.add === 'row' ? { type: 'insertRow', index: rows } : { type: 'insertCol', index: cols });
        }
        if (moved) {
          moved = false;
          return;
        }
        if (button.dataset.grip) tableMenu(button, { ...at }, button.dataset.grip);
      });
      box.addEventListener('pointerdown', () => { moved = false; }, true);
      container.addEventListener('contextmenu', (e) => {
        const cell = !e.target.closest('textarea') && e.target.closest('.blk-table td, .blk-table th');
        if (!cell) return;
        e.preventDefault();
        const start = shifted(Number(cell.closest('.blk').dataset.start));
        const here = { start, row: cell.parentNode.rowIndex, col: Math.min(cell.cellIndex, cell.closest('table').rows[0].cells.length - 1) };
        stop();
        tableMenu(container.querySelector(`.blk[data-i="${blockAtLine(start)}"]`) || container, here, 'both', null, { x: e.clientX, y: e.clientY });
      });
      return { hide, point };
    })() : null;

    const pictures = (list) => [...(list || [])].filter((f) => /^image\//.test(f.type));
    function onPaste(e) {
      const found = pictures(e.clipboardData && e.clipboardData.files);
      if (!onPictures || !found.length || ed.ownTextCopy(e.clipboardData)) return;
      e.preventDefault();
      onPictures(found);
    }
    function onDrop(e) {
      const dropped = [...((e.dataTransfer && e.dataTransfer.files) || [])];
      const found = pictures(dropped);
      // Only pictures go straight into the note; a drop with any other file
      // goes on to the page, which offers to add all of them to this note.
      if (!onPictures || !found.length || found.length !== dropped.length) return;
      e.preventDefault();
      e.stopPropagation();
      onPictures(found);
    }
    container.addEventListener('paste', onPaste);
    container.addEventListener('drop', onDrop);

    return {
      foldedHeading(offset) {
        if (!foldShown.length) return null;
        let line = lineOf(offset);
        if (editing && line >= editing.start && line < editing.end) return null;
        if (editing && line >= editing.end) line -= editing.end - editing.originalEnd;
        const range = foldShown.find((r) => line >= r.from && line < r.to);
        return range ? blocks[range.owner].start : null;
      },
      foldNotes(counts) {
        const next = counts instanceof Map ? counts : new Map();
        if (next.size === foldNotes.size && [...next].every(([k, v]) => foldNotes.get(k) === v)) return;
        foldNotes = next;
        if (!editing) applyFolds();
      },
      destroy: () => {
        if (sizing) sizing();
        for (const type of ['pointerdown', 'mousedown', 'click', 'dblclick']) container.removeEventListener(type, stopFoldPress, true);
        stop();
        clearTimeout(outlineTimer);
        outlineMotion?.cancel();
        outlinePreviewMotion?.cancel();
        cancelAnimationFrame(outlineFrame);
        if (outlineResize) outlineResize.disconnect();
        if (editResize) editResize.disconnect();
        if (outlineNav) {
          outline.removeEventListener('click', outlineGo);
          outlineDetails.removeEventListener('pointerdown', outlineDown);
          outlineDetails.removeEventListener('pointerenter', outlineEnter);
          outlineDetails.removeEventListener('pointerleave', outlineExit);
          outlineTicks.removeEventListener('pointermove', outlineHover);
          outlineTicks.removeEventListener('pointerleave', outlineLeave);
          outlineTicks.removeEventListener('focus', outlineFocus);
          outlineTicks.removeEventListener('blur', outlineBlur);
          outlineTicks.removeEventListener('keydown', outlineKeydown);
          document.removeEventListener('keydown', outlineEscape, true);
          document.removeEventListener('pointerdown', outlineOutside, true);
          outlineTicks.remove();
          outlinePreview.remove();
          outlineUpArrow.remove();
          outlineDownArrow.remove();
        }
        scroller.removeEventListener('scroll', outlineScroll);
        root.removeEventListener('resize', outlineScroll);
        root.removeEventListener('resize', layoutWide);
        layoutWatch?.disconnect();
        document.removeEventListener('selectionchange', onSelectionChange);
        clearTimeout(release);
        document.removeEventListener('pointerup', onPointerUp);
        document.removeEventListener('keydown', onDocumentKey);
        document.removeEventListener('copy', onCopy);
        document.removeEventListener('cut', onCopy);
        document.removeEventListener('paste', onLeoPaste, true);
        document.removeEventListener('paste', onTextPaste);
        document.removeEventListener('pointermove', onDragMove);
        document.removeEventListener('pointerup', onDragEnd);
        document.removeEventListener('pointercancel', onDragEnd);
        document.removeEventListener('keydown', onFrameKey, true);
        root.removeEventListener('resize', placeFrame);
        unframe();
        container.removeEventListener('paste', onPaste);
        container.removeEventListener('drop', onDrop);
      },
      insert,
      source: joinedText,
      stop,
      isEditing: () => editing !== null,
      selection() {
        const live = editing && liveSelection();
        if (live) return live;
        const span = selectedSpan();
        if (span) return ed.snapshotOf(lines, span[0], span[1]);
        return kept.picked && kept.text === lines.join('\n') ? kept.picked : null;
      },
      selectionBox() {
        if (editing && document.activeElement === editing.area && editing.area.selectionStart !== editing.area.selectionEnd) {
          const { area } = editing;
          const tall = parseFloat(getComputedStyle(area).lineHeight) || 24;
          return { ...caretBox(area, area.selectionEnd), top: caretBox(area, area.selectionStart).y - tall };
        }
        const picked = root.getSelection ? root.getSelection() : null;
        const span = picked && !picked.isCollapsed && picked.rangeCount ? selectedSpan() : null;
        if (!span) return null;
        const [from, to] = span;
        const key = `${from}:${to}:${scrolled()}:${window.innerWidth}:${container.offsetHeight}`;
        if (boxMemo?.key === key) return boxMemo.box;
        const first = this.spanRects(from, Math.min(to, from + 120))[0];
        const last = this.spanRects(Math.max(from, to - 120), to).at(-1);
        const range = picked.getRangeAt(0).getBoundingClientRect();
        const box = { x: last ? last.right : range.right, y: last ? last.bottom : range.bottom, top: first ? first.top : range.top };
        boxMemo = { key, box };
        return box;
      },
      caretLine() {
        if (editing) return lineOf(lineStart(editing.start) + editing.prefix.length + editing.area.selectionEnd);
        return kept.text === lines.join('\n') ? kept.caret : null;
      },
      glow(from, to) {
        for (const el of container.querySelectorAll('.blk-glow')) el.classList.remove('blk-glow');
        if (!from) return;
        for (const el of hitsOf(from, to)) el.classList.add('blk-glow');
      },
      highlight(from, to) {
        const hits = hitsOf(from, to);
        if (!hits.length) return false;
        for (const el of container.querySelectorAll('.blk-cited')) el.classList.remove('blk-cited');
        for (const el of hits) el.classList.add('blk-cited');
        hits[0].scrollIntoView({ block: 'center', behavior: 'smooth' });
        setTimeout(() => hits.forEach((el) => el.classList.remove('blk-cited')), CITED_FOR);
        return true;
      },
      spanRects(from, to) {
        if (editing && !editing.selectionText) {
          const base = lineStart(editing.start) + editing.prefix.length;
          const { area } = editing;
          if (from >= base && from <= base + area.value.length) return caretBox(area, from - base, Math.min(to - base, area.value.length)).rects;
        }
        const a = pointFor(from, true);
        const b = pointFor(to);
        const range = document.createRange();
        try {
          range.setStart(a.node, a.offset);
          range.setEnd(b.node, b.offset);
        } catch (e) {
          return [];
        }
        const boxes = () => {
          const root = range.commonAncestorContainer;
          const walker = document.createTreeWalker(root.nodeType === Node.TEXT_NODE ? root.parentNode : root, NodeFilter.SHOW_TEXT);
          const piece = document.createRange();
          const found = [];
          const hidden = new Set();
          const begin = range.startContainer;
          const measure = (node) => {
            const formula = node.parentElement.closest('.katex-display');
            for (const { left, right, top, bottom } of piece.getClientRects()) if (right > left) found.push({ left, right, top, bottom, formula });
          };
          walker.currentNode = begin;
          for (let node = begin.nodeType === Node.TEXT_NODE ? begin : walker.nextNode(); node; node = walker.nextNode()) {
            if (range.comparePoint(node, 0) > 0) break;
            if (!range.intersectsNode(node)) continue;
            if (node.parentElement.closest('.katex-mathml')) {
              hidden.add(node.parentElement.closest('.katex'));
              continue;
            }
            piece.selectNodeContents(node);
            if (node === range.startContainer) piece.setStart(node, range.startOffset);
            if (node === range.endContainer) piece.setEnd(node, range.endOffset);
            measure(node);
            if (node === range.endContainer) break;
          }
          for (const formula of hidden) {
            const html = formula.querySelector('.katex-html');
            if (range.intersectsNode(html)) continue;
            const drawn = document.createTreeWalker(html, NodeFilter.SHOW_TEXT);
            for (let node = drawn.nextNode(); node; node = drawn.nextNode()) {
              piece.selectNodeContents(node);
              measure(node);
            }
          }
          const lines = [];
          const joins = (l, { top, bottom, formula }) => (formula ? l.formula === formula && (!formula.querySelector('.mtable') || Math.min(bottom, l.bottom) - Math.max(top, l.top) > 2) : (top + bottom) / 2 > l.top && (top + bottom) / 2 < l.bottom);
          for (const box of found.sort((a, b) => a.top - b.top)) {
            const { left, right, top, bottom } = box;
            const line = lines.find((l) => joins(l, box));
            if (line) Object.assign(line, { left: Math.min(line.left, left), right: Math.max(line.right, right), top: Math.min(line.top, top), bottom: Math.max(line.bottom, bottom) });
            else lines.push({ ...box });
          }
          return lines.slice(0, 24).map(({ formula, ...line }, i) => {
            if (!formula) return line;
            const frame = formula.getBoundingClientRect();
            return { left: Math.max(line.left, frame.left), right: Math.min(line.right, frame.right), top: lines[i - 1]?.formula === formula ? Math.max(line.top, lines[i - 1].bottom) : line.top, bottom: line.bottom, formula: true };
          });
        };
        const found = boxes();
        if (found.length) return found;
        const index = blockAtLine(lineOf(from));
        const blk = index < 0 ? null : container.querySelector(`.blk[data-i="${index}"]`);
        if (!blk) return [];
        const source = lines.join('\n');
        const wanted = source.slice(from, to).trim();
        const texts = [];
        const walker = document.createTreeWalker(blk, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) texts.push(node);
        const shown = texts.map((node) => node.data).join('');
        let earlier = 0;
        for (let seen = wanted ? source.indexOf(wanted, lineStart(blocks[index].start)) : -1; seen >= 0 && seen < from; seen = source.indexOf(wanted, seen + 1)) earlier++;
        let at = -1;
        for (let i = 0; wanted && i <= earlier; i++) {
          const next = shown.indexOf(wanted, at + 1);
          if (next < 0) break;
          at = next;
        }
        const spot = (n) => {
          for (const node of texts) {
            if (n <= node.data.length) return [node, n];
            n -= node.data.length;
          }
          return null;
        };
        const start = at >= 0 && spot(at);
        const end = at >= 0 && spot(at + wanted.length);
        if (start && end) {
          range.setStart(...start);
          range.setEnd(...end);
          const inside = boxes();
          if (inside.length) return inside;
        }
        const tex = wanted.replace(/^\$+|\$+$/g, '').trim();
        const formula = tex && (wanted.includes('$') || blocks[index].kind === 'math') && [...blk.querySelectorAll('.math')].find((el) => (el.dataset.tex || '').includes(tex))?.querySelector('.katex-html');
        if (formula) {
          range.selectNodeContents(formula);
          const drawn = boxes();
          if (drawn.length) return drawn;
        }
        const { left, right, top, bottom } = blk.getBoundingClientRect();
        return right > left ? [{ left, right, top, bottom }] : [];
      },
      domPoint: (at) => pointFor(at),
      blockAt(at) {
        const index = blockAtLine(lineOf(at));
        return index < 0 ? null : container.querySelector(`.blk[data-i="${index}"]`);
      },
      editStart: () => editLine(0, 'start'),
      editAt: (line) => editLine(line, 'end'),
    };
  }

  const CITED_FOR = 4000;
  const MAC = /Mac/.test(root.navigator?.platform || '');

  function paintPick() {
    const picked = root.document.getSelection();
    const range = picked && picked.rangeCount && !picked.isCollapsed ? picked.getRangeAt(0) : null;
    const typing = /^(TEXTAREA|INPUT)$/.test(root.document.activeElement?.tagName || '');
    const docOf = (node) => (node.nodeType === 1 ? node : node.parentElement)?.closest('.doc');
    const home = range && !typing ? docOf(range.startContainer) || docOf(range.endContainer) : null;
    if (!home) return root.CSS.highlights.delete('leo-pick');
    const span = range.cloneRange();
    if (!home.contains(span.startContainer)) span.setStart(home, 0);
    if (!home.contains(span.endContainer)) span.setEnd(home, home.childNodes.length);
    const paint = new root.Highlight(span);
    paint.priority = -1;
    root.CSS.highlights.set('leo-pick', paint);
    home.classList.add('pick-paint');
  }

  if (root.CSS?.highlights && typeof root.Highlight === 'function') root.document.addEventListener('selectionchange', paintPick);

  function insertAt({ node, offset }, el) {
    if (offset === 0) node.before(el);
    else if (offset >= node.data.length) node.after(el);
    else node.splitText(offset).before(el);
  }

  root.leoDoc = { mount, insertAt, caretMenu };
})(window);
