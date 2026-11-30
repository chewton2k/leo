let popup = null;
let armed = null;

function closePopup(focus = true) {
  if (!popup) return;
  const { box, owner, marked } = popup;
  popup = null;
  box.inert = true;
  box.setAttribute('aria-hidden', 'true');
  box.className = 'popup-menu-gone';
  fold(box, () => box.remove());
  if (marked) owner.hasAttribute('aria-haspopup') ? owner.setAttribute('aria-expanded', 'false') : owner.removeAttribute('aria-expanded');
  if (focus && owner.isConnected) owner.focus({ preventScroll: true });
}

function popupRow(row, index) {
  if (row.line) return '<hr>';
  if (row.note) return `<p>${esc(row.note)}</p>`;
  const action = row.action ? ` data-action="${row.action}"${row.dir === undefined ? '' : ` data-dir="${esc(row.dir)}"`}` : '';
  const radio = row.checked === undefined ? 'role="menuitem"' : `role="${row.toggle ? 'menuitemcheckbox' : 'menuitemradio'}" aria-checked="${row.checked}"`;
  return `<button type="button" ${radio} data-row="${index}"${action}${row.danger ? ' class="danger"' : ''}${row.off ? ' disabled' : ''}>${row.icon || ''}<span class="grow">${esc(row.text)}</span>${row.after || (row.checked ? ICON.check : '')}</button>`;
}

function popupMenu(owner, { label, rows, point = null, find = '', page = null, more = false, loaded = 0 }) {
  const again = !point && popup && !popup.point && popup.owner === owner && popup.label === label;
  closePopup(again);
  if (again) return;
  const box = document.createElement('div');
  box.className = 'popup-menu';
  box.setAttribute('role', 'menu');
  box.setAttribute('aria-label', label);
  box.innerHTML = `${find ? `<input placeholder="${esc(find)}" aria-label="${esc(find)}" autocomplete="off" spellcheck="false">` : ''}<div class="popup-rows"></div>`;
  const input = box.querySelector('input');
  const list = box.querySelector('.popup-rows');
  document.body.appendChild(box);
  let shown = rows, ask = 0, at = loaded, waiting = false, timer = 0;
  const draw = (items, tail = false) => {
    shown = tail ? [...items, { text: 'Show more', more: true }] : items;
    list.innerHTML = shown.map(popupRow).join('');
  };
  const answer = (reply) => {
    at = reply.loaded;
    draw(reply.rows.length ? reply.rows : [{ note: 'Nothing matches' }], reply.more);
    place();
  };
  const fetch = async (query, offset, mine) => {
    const reply = await page(query, offset);
    if (mine === ask) answer(reply);
  };
  const place = () => {
    const bounds = owner.getBoundingClientRect();
    box.style.left = `${Math.max(8, Math.min(point?.x ?? bounds.left, innerWidth - box.offsetWidth - 8))}px`;
    box.style.top = `${Math.max(8, Math.min(point?.y ?? bounds.bottom + 4, innerHeight - box.offsetHeight - 8))}px`;
  };
  const first = () => (input || list.querySelector('button:not(:disabled)'))?.focus();
  const marked = owner.hasAttribute('aria-haspopup') || owner.matches('button:not([aria-expanded])');
  if (marked) owner.setAttribute('aria-expanded', 'true');
  draw(rows, more);
  place();
  popup = { box, owner, point, label, marked };
  unfold(box, point || owner);
  first();
  input?.addEventListener('input', () => {
    if (page) {
      clearTimeout(timer);
      const mine = ++ask;
      const query = input.value.trim();
      waiting = !!query;
      if (!query) { at = loaded; draw(rows, more); place(); return; }
      timer = setTimeout(() => fetch(query, 0, mine).then(() => { if (mine === ask) waiting = false; }, (e) => { if (mine === ask) waiting = false; fail(e); }), 160);
      return;
    }
    const wanted = input.value.trim().toLowerCase();
    const found = rows.filter((row) => row.text.toLowerCase().includes(wanted));
    draw(found.length ? found : [{ note: 'Nothing matches' }]);
  });
  box.addEventListener('click', (e) => {
    const button = e.target.closest('[data-row]');
    if (!button || button.disabled) return;
    const row = shown[button.dataset.row];
    if (row.more) {
      const mine = ++ask, query = input?.value.trim() || '', index = Number(button.dataset.row);
      fetch(query, at, mine).then(() => list.querySelectorAll('button')[index]?.focus(), fail);
      return;
    }
    if (row.next) { draw(row.next); place(); first(); return; }
    closePopup();
    if (row.run) Promise.resolve().then(row.run).catch(fail);
  });
  box.addEventListener('mousedown', (e) => { if (e.target !== input) e.preventDefault(); });
  box.addEventListener('contextmenu', (e) => e.preventDefault());
  box.addEventListener('keydown', (e) => {
    const buttons = [...list.querySelectorAll('button:not(:disabled)')];
    const stops = input ? [input, ...buttons] : buttons;
    const at = stops.indexOf(document.activeElement);
    const typing = e.target === input;
    let next;
    if (e.key === 'Enter' && typing && !e.isComposing) { e.preventDefault(); if (!waiting) buttons[0]?.click(); return; }
    if (e.key === 'ArrowDown') next = (at + 1) % stops.length;
    else if (e.key === 'ArrowUp') next = (at + stops.length - 1) % stops.length;
    else if (e.key === 'Home' && !typing) next = 0;
    else if (e.key === 'End' && !typing) next = stops.length - 1;
    else if (e.key === 'Escape' || e.key === 'Tab') { closePopup(); e.preventDefault(); e.stopPropagation(); return; }
    if (next !== undefined) { e.preventDefault(); stops[next]?.focus(); }
  });
}

document.addEventListener('pointerdown', (event) => {
  armed = null;
  if (!popup || popup.box.contains(event.target)) return;
  if (event.button === 0 && !popup.point && popup.owner.contains(event.target)) armed = popup;
  else closePopup(false);
});
document.addEventListener('click', (event) => {
  const kept = armed;
  armed = null;
  if (popup?.point && popup.owner.contains(event.target)) {
    event.preventDefault();
    event.stopImmediatePropagation();
    return;
  }
  if (kept && kept.owner.contains(event.target)) setTimeout(() => popup === kept && closePopup(false));
}, true);
addEventListener('hashchange', () => closePopup(false));

function closeOnOutsidePress(inside, leave) {
  const keep = `${inside}, .scrim, .popup-menu, .select-menu, .toast`;
  let armed = false;
  document.addEventListener('pointerdown', (e) => {
    armed = e.button === 0 && e.isPrimary && !e.target.closest?.(keep);
  });
  document.addEventListener('click', (e) => {
    const pressed = armed && e.detail > 0 && !e.target.closest?.(keep);
    armed = false;
    if (!pressed) return;
    Promise.resolve(leave()).then((opener) => {
      if (opener && (!document.activeElement || document.activeElement === document.body)) opener.focus({ preventScroll: true });
    }, fail);
  });
}

const VIEWS_MOST = 20;
const VIEWS_NAME_MAX = 40;

function viewsStore(scope) {
  const lists = `leo-views-${scope}`;
  const now = `leo-view-${scope}`;
  const get = (key) => { try { return localStorage.getItem(key); } catch (e) { return null; } };
  const put = (key, value) => { try { value ? localStorage.setItem(key, value) : localStorage.removeItem(key); } catch (e) {} };
  const all = () => {
    try {
      const rows = JSON.parse(get(lists));
      return Array.isArray(rows) ? rows.filter((v) => v && typeof v.name === 'string' && v.name).slice(0, VIEWS_MOST) : [];
    } catch (e) {
      return [];
    }
  };
  return { all, save: (rows) => put(lists, JSON.stringify(rows)), pick: (name) => put(now, name), current: () => all().find((v) => v.name === get(now)) || null };
}

function viewsControls(attr, filter, noun, selects) {
  const option = (field) => ([value, text]) => `<option value="${esc(value)}"${value === filter[field] ? ' selected' : ''}>${esc(text)}</option>`;
  const box = ([field, name, options]) => `<label class="select-control"><select data-${attr}="${field}" aria-label="${esc(name)}">${options.map(option(field)).join('')}</select>${ICON.chevron}</label>`;
  return `<label class="field">${ICON.search}<input type="text" data-${attr}="words" value="${esc(filter.words)}" placeholder="Filter ${noun}" aria-label="Filter ${noun} by words" title="Press Enter to describe a filter in a sentence. Only your sentence and filter names go to the quick model, which may be cloud, never your ${noun}." autocomplete="off" spellcheck="false"></label>${selects.map(box).join('')}`;
}

let viewsThinking = false;

async function viewsUnderstand(input, kind, selects, apply, here) {
  const sentence = input.value.trim();
  const field = input.closest('.field');
  if (!field || viewsThinking || sentence.split(/\s+/).length < 3) return;
  if (sentence.length > 300) return toast('Describe the filter in up to 300 characters.', { bad: true });
  const choices = {};
  const ids = {};
  for (const [name, , options] of selects) {
    const rows = options.filter(([id]) => id);
    choices[name] = rows.map(([, text]) => text);
    ids[name] = new Map(rows.map(([id, text]) => [text, id]));
  }
  const where = here();
  const idle = field.firstElementChild.outerHTML;
  field.firstElementChild.outerHTML = '<svg class="margin-drop" aria-hidden="true"><use href="#leo-mark"/></svg>';
  viewsThinking = true;
  input.readOnly = true;
  try {
    const { filter } = await api('/api/filters/understand', { method: 'POST', body: { sentence, kind, choices } });
    if (here() !== where) return;
    apply({ words: filter.words || '', ...Object.fromEntries(selects.map(([name]) => [name, ids[name].get(filter[name]) || ''])) });
  } catch (e) {
    fail(e);
  } finally {
    field.firstElementChild.outerHTML = idle;
    viewsThinking = false;
    input.readOnly = false;
  }
}

const viewsTitle = (name) => (name ? `Views, ${name}` : 'Views');

function viewsChip(name, action) {
  return `<button type="button" class="chip pick-chip views-chip${name ? ' on' : ''}" data-action="${action}" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(viewsTitle(name))}">${ICON.list}<span>${esc(name || 'Views')}</span></button>`;
}

function viewsChipSync(chip, name) {
  if (!chip) return;
  chip.classList.toggle('on', Boolean(name));
  chip.setAttribute('aria-label', viewsTitle(name));
  chip.lastElementChild.textContent = name || 'Views';
}

function viewsAsk({ title, value = '', yes, take }) {
  const box = sheet(`<h3>${esc(title)}</h3><label class="field">${ICON.pen}<input id="views-name" value="${esc(value)}" maxlength="${VIEWS_NAME_MAX}" placeholder="Name, e.g. This week" aria-label="View name" autocomplete="off"></label>${sheetButtons([yes, 'id="views-yes"'])}`);
  const input = $('#views-name', box);
  const send = () => {
    const wrong = take(input.value.replace(/\s+/g, ' ').trim());
    if (!wrong) return closeSheet();
    toast(wrong, { bad: true });
    input.focus();
  };
  $('#views-yes', box).addEventListener('click', send);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); send(); }
  });
  input.select();
}

function viewsMenu(owner, store, { label, all, on, take, apply, done }) {
  const list = store.all();
  const current = store.current()?.name || '';
  const taken = (name) => list.find((v) => v.name.toLowerCase() === name.toLowerCase());
  const save = (name) => {
    if (!name) return 'Give the view a name.';
    const same = taken(name);
    if (same && same.name !== current) return 'Another view already has that name.';
    if (!same && list.length >= VIEWS_MOST) return `You can keep up to ${VIEWS_MOST} views. Delete one to save another.`;
    const view = { name, ...take() };
    store.save(same ? list.map((v) => (v === same ? view : v)) : [...list, view]);
    store.pick(name);
    done();
  };
  const rename = (name) => {
    if (!name) return 'Give the view a name.';
    const same = taken(name);
    if (same && same.name !== current) return 'Another view already has that name.';
    store.save(list.map((v) => (v.name === current ? { ...v, name } : v)));
    store.pick(name);
    done();
  };
  const remove = () => {
    store.save(list.filter((v) => v.name !== current));
    store.pick('');
    done();
  };
  popupMenu(owner, {
    label,
    rows: [
      ...list.map((v) => ({ text: v.name, checked: v.name === current, run: () => { store.pick(v.name); apply(v); } })),
      { text: all, checked: !current && !on, run: () => { store.pick(''); apply(null); } },
      { line: true },
      { text: 'Save view…', icon: ICON.plus, run: () => viewsAsk({ title: 'Save view', yes: 'Save', take: save }) },
      { text: 'Rename view…', icon: ICON.pen, off: !current, run: () => viewsAsk({ title: 'Rename view', value: current, yes: 'Rename', take: rename }) },
      { text: 'Delete view', icon: ICON.trash, danger: true, off: !current, run: remove },
    ],
  });
}
