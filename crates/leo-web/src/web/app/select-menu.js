const SELECT_MENU_SCOPE = '.select-control > select';
const SELECT_MENU_FIND_FROM = 8;
let selectMenuIds = 0, selectMenuRefocus = null;

function selectMenuKeyOf(select) {
  return [...select.attributes].filter((a) => !['data-menu', 'tabindex', 'aria-hidden'].includes(a.name)).map((a) => `${a.name}=${a.value}`).join('|');
}

function selectMenuName(select) {
  if (select.getAttribute('aria-label')) return select.getAttribute('aria-label');
  const row = select.closest('.set-row, label');
  return row?.querySelector('.set-label')?.textContent.trim() || '';
}

function selectMenuLabel(select) {
  return select.selectedOptions[0]?.textContent || '';
}

function syncSelectMenu(select) {
  const text = select.parentElement?.querySelector(':scope > .select-menu-button .select-menu-text');
  if (text) text.textContent = selectMenuLabel(select);
}

function enhanceSelect(select) {
  if (select.dataset.menu) return;
  select.dataset.menu = String(++selectMenuIds);
  const box = select.parentElement;
  const id = `select-menu-${select.dataset.menu}`;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'select-menu-button';
  button.setAttribute('aria-haspopup', 'listbox');
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-controls', id);
  const name = selectMenuName(select);
  if (name) button.setAttribute('aria-label', name);
  button.innerHTML = `<span class="select-menu-text"></span>${ICON.chevron}`;
  const list = document.createElement('div');
  list.className = 'select-menu';
  list.id = id;
  list.setAttribute('role', 'listbox');
  if (name) list.setAttribute('aria-label', name);
  list.hidden = true;
  box.classList.add('has-menu');
  select.tabIndex = -1;
  select.setAttribute('aria-hidden', 'true');
  box.append(button, list);
  const own = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
  Object.defineProperty(select, 'value', {
    configurable: true,
    get() { return own.get.call(this); },
    set(next) { own.set.call(this, next); syncSelectMenu(this); },
  });
  syncSelectMenu(select);
  const lost = !document.activeElement || document.activeElement === document.body;
  if (selectMenuRefocus && selectMenuRefocus.until > Date.now() && selectMenuRefocus.key === selectMenuKeyOf(select) && lost) {
    selectMenuRefocus = null;
    button.focus({ preventScroll: true });
  }
}

function enhanceSelects(root = document.body) {
  if (matchMedia('(forced-colors: active)').matches) return;
  for (const select of root.querySelectorAll(SELECT_MENU_SCOPE)) if (!select.closest('.scrim-gone')) enhanceSelect(select);
}

function keepSelectMenu(box, next) {
  if (!box.matches('.select-control.has-menu')) return;
  const select = box.querySelector(':scope > select'), desired = next.querySelector(':scope > select');
  const button = box.querySelector(':scope > .select-menu-button'), list = box.querySelector(':scope > .select-menu');
  if (!select || !desired || !button || !list || refreshKey(select) !== refreshKey(desired)) return;
  next.classList.add('has-menu');
  for (const name of ['data-menu', 'tabindex', 'aria-hidden']) desired.setAttribute(name, select.getAttribute(name));
  const keptButton = button.cloneNode(true), keptList = list.cloneNode(true);
  keptButton.querySelector('.select-menu-text').textContent = selectMenuLabel(desired);
  next.append(keptButton, keptList);
}

function selectMenuOptions(list) {
  return [...list.querySelectorAll('.select-menu-option:not([aria-disabled="true"], [hidden])')];
}

function openSelectMenu(button) {
  const box = button.parentElement, select = box.querySelector(':scope > select'), list = box.querySelector(':scope > .select-menu');
  if (!select || !list || select.disabled) return;
  closeSelectMenus(list);
  const rows = [...select.options].map((option, index) => {
    const on = option.selected;
    return `<div class="select-menu-option${on ? ' on' : ''}" role="option" id="${list.id}-${index}" data-index="${index}" aria-selected="${on}"${option.disabled ? ' aria-disabled="true"' : ''}><span>${esc(option.textContent)}</span>${on ? ICON.check : ''}</div>`;
  }).join('');
  const find = select.options.length > SELECT_MENU_FIND_FROM;
  button.setAttribute('aria-controls', find ? `${list.id}-rows` : list.id);
  if (find) {
    list.removeAttribute('role');
    list.innerHTML = `<input class="select-menu-find" role="combobox" aria-autocomplete="list" aria-expanded="true" aria-controls="${list.id}-rows" aria-label="Filter" placeholder="Filter" autocomplete="off" spellcheck="false"><div class="select-menu-rows" id="${list.id}-rows" role="listbox" aria-label="${esc(list.getAttribute('aria-label') || '')}">${rows}</div><p class="select-menu-none" hidden>Nothing matches</p>`;
  } else {
    list.setAttribute('role', 'listbox');
    list.innerHTML = rows;
  }
  const bounds = button.closest('.sheet')?.getBoundingClientRect() || { top: 0, bottom: innerHeight };
  const room = bounds.bottom - button.getBoundingClientRect().bottom;
  list.classList.toggle('up', room < Math.min(280, list.scrollHeight + 16) && button.getBoundingClientRect().top - bounds.top > room);
  button.setAttribute('aria-expanded', 'true');
  unfold(list, button);
  cascade(list);
  list.tabIndex = -1;
  (list.querySelector('.select-menu-find') || list).focus({ preventScroll: true });
  activateSelectOption(list, list.querySelector('.select-menu-option.on') || selectMenuOptions(list)[0]);
}

function closeSelectMenus(except) {
  for (const list of document.querySelectorAll('.select-menu:not([hidden])')) {
    if (list === except) continue;
    list.parentElement.querySelector(':scope > .select-menu-button')?.setAttribute('aria-expanded', 'false');
    fold(list);
  }
}

function closeSelectMenu(list, refocus) {
  const button = list.parentElement.querySelector(':scope > .select-menu-button');
  button?.setAttribute('aria-expanded', 'false');
  fold(list);
  if (refocus) button?.focus({ preventScroll: true });
}

function activateSelectOption(list, option) {
  for (const other of list.querySelectorAll('.select-menu-option.active')) other.classList.remove('active');
  const owner = list.querySelector('.select-menu-find') || list;
  if (!option) { owner.removeAttribute('aria-activedescendant'); return; }
  option.classList.add('active');
  owner.setAttribute('aria-activedescendant', option.id);
  option.scrollIntoView({ block: 'nearest' });
}

function pickSelectOption(list, option) {
  const select = list.parentElement.querySelector(':scope > select');
  if (!select || !option || option.getAttribute('aria-disabled') === 'true') return;
  const index = Number(option.dataset.index);
  closeSelectMenu(list, true);
  if (select.selectedIndex === index) return;
  select.selectedIndex = index;
  syncSelectMenu(select);
  selectMenuRefocus = { key: selectMenuKeyOf(select), until: Date.now() + 2000 };
  select.dispatchEvent(new Event('input', { bubbles: true }));
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

let listTyped = '', listTypedAt = 0;
function listKeyTarget(items, current, e, label = (el) => el.textContent) {
  if (!items.length) return null;
  const at = items.indexOf(current);
  const clamp = (i) => items[Math.max(0, Math.min(items.length - 1, i))];
  if (e.key === 'ArrowDown') return at < 0 ? items[0] : clamp(at + 1);
  if (e.key === 'ArrowUp') return at < 0 ? items[0] : clamp(at - 1);
  if (e.key === 'Home') return items[0];
  if (e.key === 'End') return items[items.length - 1];
  if (e.key.length !== 1 || e.key === ' ' || e.metaKey || e.ctrlKey || e.altKey) return null;
  listTyped = (Date.now() - listTypedAt < 700 ? listTyped : '') + e.key.toLowerCase();
  listTypedAt = Date.now();
  const repeat = listTyped.split('').every((c) => c === listTyped[0]);
  const needle = repeat ? listTyped[0] : listTyped;
  const start = repeat ? at + 1 : Math.max(at, 0);
  for (let i = 0; i < items.length; i++) {
    const item = items[(start + i) % items.length];
    if (label(item).trim().toLowerCase().startsWith(needle)) return item;
  }
  return null;
}
function selectMenuKey(list, e) {
  const typing = e.target.matches?.('.select-menu-find');
  if (typing && e.isComposing) return;
  const options = selectMenuOptions(list);
  const current = options[options.indexOf(list.querySelector('.select-menu-option.active'))];
  if (e.key === 'Enter' || (e.key === ' ' && !typing)) { e.preventDefault(); pickSelectOption(list, typing ? current || options[0] : current); return; }
  const to = typing && !e.key.startsWith('Arrow') ? null : listKeyTarget(options, current, e);
  if (to) { e.preventDefault(); activateSelectOption(list, to); return; }
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSelectMenu(list, true); }
  else if (e.key === 'Tab') closeSelectMenu(list, false);
}

document.addEventListener('click', (e) => {
  const button = e.target.closest?.('.select-menu-button');
  if (button) {
    const list = button.parentElement.querySelector(':scope > .select-menu');
    if (button.getAttribute('aria-expanded') === 'true') closeSelectMenu(list, true); else openSelectMenu(button);
    return;
  }
  const option = e.target.closest?.('.select-menu-option');
  if (option) { pickSelectOption(option.closest('.select-menu'), option); return; }
  if (e.target.closest?.('.select-menu-find')) return;
  closeSelectMenus();
});
document.addEventListener('mousedown', (e) => {
  if (e.target.closest?.('.select-menu-button, .select-menu') && !e.target.closest('.select-menu-find')) e.preventDefault();
});
document.addEventListener('input', (e) => {
  const field = e.target.closest?.('.select-menu-find');
  if (!field) return;
  const list = field.closest('.select-menu'), wanted = field.value.trim().toLowerCase();
  for (const option of list.querySelectorAll('.select-menu-option')) option.hidden = !option.textContent.toLowerCase().includes(wanted);
  list.querySelector('.select-menu-none').hidden = !!list.querySelector('.select-menu-option:not([hidden])');
  activateSelectOption(list, (!wanted && list.querySelector('.select-menu-option.on')) || selectMenuOptions(list)[0]);
});
document.addEventListener('mousemove', (e) => {
  const option = e.target.closest?.('.select-menu-option');
  if (option && !option.classList.contains('active')) activateSelectOption(option.closest('.select-menu'), option);
});
document.addEventListener('keydown', (e) => {
  const button = e.target.closest?.('.select-menu-button');
  if (button && ['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); e.stopPropagation(); openSelectMenu(button); return; }
  const list = e.target.closest?.('.select-menu');
  if (list) selectMenuKey(list, e);
}, true);
document.addEventListener('focusout', (e) => {
  const list = e.target.closest?.('.select-menu');
  if (list && !list.parentElement.contains(e.relatedTarget)) closeSelectMenu(list, false);
});
document.addEventListener('change', (e) => {
  if (e.target.dataset?.menu) syncSelectMenu(e.target);
});
new MutationObserver((records) => {
  const selectable = (n) => n.nodeType === 1 && (n.matches('select, .set-row') || n.querySelector('select, .set-row'));
  if (records.some((r) => [...r.addedNodes].some(selectable))) enhanceSelects();
}).observe(document.body, { childList: true, subtree: true });
