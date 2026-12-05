const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { pageCss, paneHelpers } = require('../page-source');

const stamp = (zone, d, h, m = 0) => {
  if (!zone) return new Date(2026, 10, d, h, m).toISOString();
  const guess = Date.UTC(2026, 10, d, h, m);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(guess).map(x => [x.type, Number(x.value)]));
  return new Date(2 * guess - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute)).toISOString();
};

// The Calendar page with its real CSS, icons, sheets, schedule.js and calendar.js over an
// in-memory API that behaves like routes/tasks.rs (occurrence moves included). A fixed
// 284 px explorer sits on the left like the desktop sidebar.
async function calendarFixture(browser, run, { width = 1360, height = 900, view = 'week', zone } = {}) {
  const web = path.resolve(__dirname, '../../src/web');
  const read = name => fs.readFileSync(path.join(web, name), 'utf8');
  const css = pageCss();
  const at = (d, h, m = 0) => stamp(zone, d, h, m);
  const core = read('app/core.js');
  const icons = core.slice(core.indexOf('const svg ='), core.indexOf('const recorder ='));
  const sheets = read('app/sheets.js');
  const sheetParts = sheets.slice(sheets.indexOf('function sheet('), sheets.indexOf('const QUICK_PLACES'));
  const calendar = read('app/calendar.js');
  const page = calendar.slice(0, calendar.indexOf('var tasksWin'));
  const actions = read('app/actions.js');
  const calActions = actions.slice(actions.indexOf("  'cal-pick'"), actions.indexOf("  'task-date'"));
  const db = {
    tasks: [
      { id: 'task-lab', source: 'leo', title: 'Lab report', description: '', kind: 'deadline', done: false, date: '2026-11-05', time: '11:00:00', end: null, note: null, found: true, promoted: false },
      { id: 'task-study', source: 'leo', title: 'Study group', description: '', kind: 'meeting', done: false, date: '2026-11-03', time: '13:00:00', end: '14:00:00', note: null, found: true, promoted: false },
      { id: 'task-gym', source: 'leo', title: 'Gym', description: '', kind: 'other', done: false, date: '2026-11-02', time: '16:00:00', end: '17:00:00', repeat: [0, 2], done_on: [], note: null, found: true, promoted: false },
      { id: 'task-essay', source: 'leo', title: 'Draft essay outline', description: '', kind: 'assignment', done: false, date: null, time: null, end: null, note: null, found: true, promoted: false },
      { id: 'task-rent', source: 'leo', title: 'Pay rent', description: '', kind: 'other', done: false, date: '2026-11-01', time: null, end: null, note: null, found: true, promoted: false },
      { id: 'task-note', source: 'note', title: 'Read chapter 5', description: '', kind: 'other', done: false, date: '2026-11-04', time: '12:00:00', end: null, note: { id: 'n1', title: 'Biology' }, found: true, promoted: false },
    ],
    events: [
      { id: 'e-lecture', title: 'CS 241 lecture', start: at(3, 10), end: at(3, 11, 30), all_day: false, calendar: 'School', context: '', location: 'DC 1351' },
      { id: 'e-week', title: 'Reading week', all_day: true, date: '2026-11-04', end_date: '2026-11-07', start: at(4, 0), end: at(7, 0), calendar: 'School', context: '' },
      { id: 'e-maya', title: '1:1 Maya', start: at(4, 14), end: at(4, 15, 30), all_day: false, calendar: 'Work', context: '' },
      { id: 'e-ta', title: 'TA hours', start: at(4, 14, 30), end: at(4, 16), all_day: false, calendar: 'Work', context: '' },
    ],
  };
  const fixture = `const $=(selector,root=document)=>root.querySelector(selector);
    const esc=text=>String(text).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
    const enc=encodeURIComponent, app=$('#app'), LEAVE_MS=150;
    ${icons}
    class Locked extends Error {}
    let seq=0,state={view:null};
    ${paneHelpers()}
    const chrome=()=>{}, stillMotion=()=>true, rel=()=>'just now', noteHash=id=>'#/n/'+id;
    var tasksWin={revision:0,tasks:null};const TASKS_PAGE=500;
    const drawTasksWindow=()=>{}, loadTasksWindow=async()=>{}, finishTaskInWindow=()=>{};
    window.toasts=[];window.went=[];const go=hash=>window.went.push(hash);
    function toast(message,{action,run,bad}={}){window.toasts.push({message,bad:Boolean(bad)});document.querySelector('.toast')?.remove();const el=document.createElement('div');el.className='toast';el.innerHTML='<span>'+esc(message)+'</span>'+(action?'<button>'+esc(action)+'</button>':'');if(action)el.querySelector('button').onclick=()=>{el.remove();run();};document.body.appendChild(el);}
    const fail=error=>window.errors.push(error.message);
    const appVisible=()=>true;
    ${sheetParts}
    const db=${JSON.stringify(db)};
    const hms=v=>v?String(v).slice(0,5)+':00':null;
    let made=0;
    window.calls=[];window.pending=0;window.failNext=null;window.failSchedule=false;
    async function api(url,options={}){window.pending++;try{return await fakeApi(url,options);}finally{window.pending--;}}
    async function fakeApi(url,{method='GET',body}={}){
      window.calls.push({method,url:url.split('?')[0],body:body?structuredClone(body):null});
      await new Promise(r=>setTimeout(r,5+(window.slow||0)));
      if(window.failNext&&method!=='GET'){const e=new Error(window.failNext);window.failNext=null;throw e;}
      let m;
      if(url.startsWith('/api/schedule')&&window.failSchedule){window.failSchedule=false;throw new Error('offline');}
      if(url.startsWith('/api/schedule'))return {connected:true,calendars:[{id:'c1',name:'School'}],synced:new Date().toISOString(),refreshing:false,events:structuredClone(db.events),tasks:structuredClone(db.tasks),window:[],total:db.tasks.length};
      if(url==='/api/calendar/refresh')return null;
      if(url.startsWith('/api/calendar/last'))return window.lastNote||null;
      if(url==='/api/tasks'&&method==='POST'){const t={id:'task-made'+(++made),source:'leo',title:body.title,description:'',kind:body.kind||'other',done:false,date:body.date||null,time:hms(body.time),end:body.time?hms(body.end):null,note:null,found:true,promoted:false};db.tasks.push(t);return structuredClone(t);}
      if((m=url.match(/^\\/api\\/tasks\\/([^/]+)$/))){
        const t=db.tasks.find(x=>x.id===m[1]);
        if(!t){const e=new Error('That task is not there any more.');e.status=404;throw e;}
        if(method==='DELETE'){db.tasks=db.tasks.filter(x=>x!==t);return structuredClone(t);}
        if(body.occurrence){if(!body.date){const e=new Error('Say which day it moves to.');e.status=400;throw e;}const slot={date:body.date,time:hms(body.time),end:body.time?hms(body.end):null};t.moved={...(t.moved||{})};if(slot.date===body.occurrence&&slot.time===t.time&&slot.end===t.end)delete t.moved[body.occurrence];else t.moved[body.occurrence]=slot;}
        else{
          for(const k of ['title','description','kind','repeat'])if(k in body)t[k]=body[k];
          if('done' in body){if(t.repeat&&t.repeat.length){t.done_on=(t.done_on||[]).filter(d=>d!==body.on);if(body.done)t.done_on.push(body.on);}else t.done=body.done;}
          if('date' in body){t.date=body.date;t.time=body.date?hms(body.time):null;t.end=t.time&&t.source==='leo'?hms(body.end):null;}
        }
        return structuredClone(t);
      }
      throw new Error('No fake for '+method+' '+url);
    }
    ${core.slice(core.indexOf('const MOTION_MS'), core.indexOf('function stillMotion'))}
    ${core.slice(core.indexOf('async function lastTime('), core.indexOf('const asideHash'))}
    ${core.slice(core.indexOf('const moving'), core.indexOf('function rel('))}
    ${read('app/motion.js')}
    ${read('app/popup-menu.js')}
    ${read('app/settings-navigation.js')}
    ${page}
    const actions={${calActions}'segment-pick':el=>pickSegment(el),'task-delete':el=>deleteTask(el.dataset.id),'task-new':el=>newTaskSheet(el.dataset.day||null),close:()=>closeSheet()};
    document.addEventListener('click',e=>{const el=e.target.closest('[data-action]');if(!el||!actions[el.dataset.action])return;e.preventDefault();Promise.resolve(actions[el.dataset.action](el)).catch(fail);});
    document.addEventListener('keydown',e=>{if(e.key==='Escape'&&$('.scrim'))closeSheet();});
    window.errors=[];window.db=db;
    try{localStorage.setItem('leo-calendar-view',${JSON.stringify(view)});}catch(e){}
    showCalendar().catch(fail);`;
  const server = http.createServer((req, res) => {
    if (req.url === '/fixture.js') { res.setHeader('Content-Type', 'text/javascript; charset=utf-8'); return res.end(fixture); }
    if (req.url === '/schedule.js') { res.setHeader('Content-Type', 'text/javascript; charset=utf-8'); return res.end(read('schedule.js')); }
    if (req.url === '/style.css') { res.setHeader('Content-Type', 'text/css; charset=utf-8'); return res.end(css); }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/style.css"><style>body{--side:284px;padding-left:var(--side)}#explorer{position:fixed;left:0;top:0;bottom:0;width:var(--side);background:var(--surface-2)}</style></head><body class="on-calendar"><nav id="explorer">Folders</nav><header class="bar" id="bar"><div class="bar-row"><div class="crumbs" id="crumbs"></div></div></header><main id="app"></main><script src="/schedule.js"></script><script src="/fixture.js"></script></body></html>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const context = await browser.newContext({ viewport: { width, height }, locale: 'en-US', timezoneId: zone });
  try {
    const tab = await context.newPage();
    await tab.clock.install({ time: new Date(at(3, 11, 40)) });
    const errors = [];
    tab.on('pageerror', error => errors.push(error.message));
    await tab.goto('http://127.0.0.1:' + server.address().port + '/');
    await expect(tab.locator('.cal-item').first()).toBeVisible();
    await settled(tab);
    await run(tab);
    expect(errors).toEqual([]);
    expect(await tab.evaluate(() => window.errors)).toEqual([]);
  } finally {
    await context.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}

async function settled(page) {
  await expect.poll(() => page.evaluate(() => window.pending)).toBe(0);
}

const patches = (page, id) => page.evaluate(id => window.calls.filter(c => c.method === 'PATCH' && c.url === '/api/tasks/' + id).map(c => c.body), id);
const task = (page, id) => page.evaluate(id => window.db.tasks.find(t => t.id === id), id);

async function point(page, day, minutes) {
  const box = await page.locator(`.cal-col[data-day="${day}"]`).boundingBox();
  return { x: box.x + box.width / 2, y: box.y + (minutes / 60) * 48 };
}

async function dragTo(page, from, to) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 6, from.y + 6, { steps: 2 });
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.move(to.x, to.y);
  await page.mouse.up();
  await settled(page);
}

test('the calendar fills the room beside the explorer and shows a week of events and tasks', async ({ browser }, testInfo) => {
  await calendarFixture(browser, async page => {
    for (const theme of ['light', 'dark']) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      await page.screenshot({ path: testInfo.outputPath(`calendar-week-${theme}.png`) });
    }
    await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
    const explorer = await page.locator('#explorer').boundingBox();
    const cal = await page.locator('.cal-page').boundingBox();
    expect(cal.x).toBeGreaterThanOrEqual(explorer.x + explorer.width - 1);
    expect(cal.x + cal.width).toBeLessThanOrEqual(1900 + 1);
    await expect(page.locator('.cal-dayhead')).toHaveCount(7);
    expect(await page.locator('.cal-hours').evaluate(el => getComputedStyle(el).backgroundImage)).not.toBe('none');
    const boundaries = await page.evaluate(() => {
      const lefts = selector => [...document.querySelectorAll(selector)].map(el => el.getBoundingClientRect().left);
      return [lefts('.cal-dayhead'), lefts('.cal-allday-cell'), lefts('.cal-col')];
    });
    for (let day = 0; day < 7; day++) {
      expect(Math.abs(boundaries[0][day] - boundaries[2][day])).toBeLessThan(1);
      expect(Math.abs(boundaries[1][day] - boundaries[2][day])).toBeLessThan(1);
    }

    await expect(page.locator('.cal-dayhead.today')).toContainText('3');
    await expect(page.locator('.cal-col[data-day="2026-11-03"] .cal-now')).toHaveCount(1);
    await expect(page.locator('.cal-col[data-day="2026-11-03"] .cal-now svg.cal-now-drop use')).toHaveAttribute('href', '#leo-mark');
    await expect(page.locator('.cal-allday .cal-item', { hasText: 'Reading week' })).toHaveCount(1);
    const maya = await page.locator('.cal-item', { hasText: '1:1 Maya' }).boundingBox();
    const ta = await page.locator('.cal-item', { hasText: 'TA hours' }).boundingBox();
    expect(ta.x).toBeGreaterThan(maya.x + 4);
    await expect(page.locator('.cal-col[data-day="2026-11-02"] .cal-item', { hasText: 'Gym' })).toHaveCount(1);
    await expect(page.locator('.cal-col[data-day="2026-11-04"] .cal-item', { hasText: 'Gym' })).toHaveCount(1);
    await expect(page.locator('.cal-item[data-id="task-note"] .cal-grip')).toHaveCount(0);
    await expect(page.locator('.cal-tray-list h2.late')).toContainText('Earlier');
    await expect(page.locator('.cal-tray-list h2.late')).not.toContainText('Overdue');
    const rent = page.locator('.cal-tray-row', { hasText: 'Pay rent' }).locator('.cal-sub');
    await expect(rent, 'an earlier task within the week says its weekday').toHaveText('Sun');
    await expect(rent).toHaveAttribute('title', 'Sunday, November 1');
    await expect(page.locator('.cal-tray-row', { hasText: 'Draft essay outline' })).toBeVisible();
  }, { width: 1900 });
});

test('today\'s past hours sit under a faint wash that ends at the now-line, beneath the events, in Week and Day', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    const look = () => page.evaluate(() => {
      const col = document.querySelector('.cal-col[data-day="2026-11-03"]');
      const past = col.querySelector(':scope > .cal-past');
      const now = col.querySelector(':scope > .cal-now');
      const item = col.querySelector('.cal-item');
      return {
        washes: document.querySelectorAll('.cal-past').length,
        height: past.getBoundingClientRect().height,
        now: now.getBoundingClientRect().top - col.getBoundingClientRect().top,
        top: past.getBoundingClientRect().top - col.getBoundingClientRect().top,
        below: Number(getComputedStyle(item).zIndex) > 0 && getComputedStyle(past).zIndex === 'auto',
        clicks: getComputedStyle(past).pointerEvents,
        wash: getComputedStyle(past).backgroundColor,
      };
    });
    const week = await look();
    expect(week).toMatchObject({ washes: 1, top: 0, below: true, clicks: 'none' });
    expect(week.height).toBeCloseTo((11 * 60 + 40) / 60 * 48, 0);
    expect(Math.abs(week.height - week.now)).toBeLessThan(1);
    expect(week.wash).not.toBe('rgba(0, 0, 0, 0)');
    await page.locator('.cal-views [data-view="day"]').click();
    await settled(page);
    expect(await look()).toMatchObject({ washes: 1, top: 0, below: true });
  });
});

test('a narrow week column shows one whole tile and a count beside it for overlapping events', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    const col = page.locator('.cal-col[data-day="2026-11-04"]');
    await expect(col.locator('.cal-item', { hasText: '1:1 Maya' })).toHaveCount(1);
    await expect(col.locator('.cal-item', { hasText: 'TA hours' })).toHaveCount(0);
    const more = col.locator('.cal-stack-more');
    await expect(more).toHaveText('+1');
    const maya = await col.locator('.cal-item', { hasText: '1:1 Maya' }).boundingBox();
    expect(maya.x + maya.width).toBeLessThanOrEqual((await more.boundingBox()).x + 0.5);
  });
});

test('tasks follow the mini calendar and stay visible above a narrow calendar', async ({ browser }) => {
  for (const width of [1360, 1000, 674]) {
    await calendarFixture(browser, async page => {
      const side = page.locator('#cal-side');
      await expect(side.getByRole('heading', { name: 'Tasks', exact: true })).toBeVisible();
      const row = side.locator('.cal-tray-row', { hasText: 'Draft essay outline' });
      await expect(row).toBeVisible();
      const tasks = await row.boundingBox();
      const mini = side.locator('.cal-mini');
      if (width === 1360) {
        const month = await mini.boundingBox();
        expect(month.y + month.height).toBeLessThan(tasks.y);
      } else {
        await expect(mini).toBeHidden();
        const main = await page.locator('#cal-main').boundingBox();
        expect(tasks.y + tasks.height).toBeLessThanOrEqual(main.y);
      }
      await row.locator('.cal-check').click();
      await settled(page);
      await expect(side.locator('.cal-tray-row', { hasText: 'Draft essay outline' })).toHaveCount(0);
    }, { width });
  }
});

test('ticking a task leaves the tray at once and returns with the error when the save fails', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    const row = page.locator('#cal-side .cal-tray-row', { hasText: 'Draft essay outline' });
    await expect(row).toBeVisible();
    await page.evaluate(() => { window.slow = 800; window.failNext = 'The disk is full.'; });
    await row.locator('.cal-check').click();
    expect(await page.evaluate(() => window.pending)).toBeGreaterThan(0);
    await expect(row).toHaveCount(0, { timeout: 300 });
    await settled(page);
    await expect(row).toBeVisible();
    await expect(row.locator('.cal-check')).not.toBeChecked();
    expect(await page.evaluate(() => window.toasts.at(-1))).toEqual({ message: 'The disk is full.', bad: true });
    expect(await page.evaluate(() => window.db.tasks.find(t => t.title === 'Draft essay outline').done)).toBe(false);
  }, { width: 1360 });
});

test('the calendar status stays quiet while calendars are fine and offers Retry only after a failure', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    const status = page.locator('.cal-status');
    await expect(page.locator('.cal-grid, .cal-week, .cal-head').first()).toBeVisible();
    await expect(status).toHaveText('');
    await expect(status.getByRole('button', { name: 'Retry' })).toHaveCount(0);
    await page.evaluate(() => { window.failSchedule = true; return loadSchedule(seq); });
    await expect(status).toContainText("Couldn't update");
    await status.getByRole('button', { name: 'Retry' }).click();
    await expect(status).toHaveText('');
    const add = page.locator('.cal-head [data-action="task-new"]');
    await expect(add).not.toHaveClass(/primary/);
    await expect(add).toHaveClass(/cal-new/);
  });
});

test('the task sidebar shows fifty earlier tasks and reveals more a page at a time', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    await page.evaluate(async () => {
      for (let i = 0; i < 120; i++) window.db.tasks.push({ id: 'old-' + i, source: 'leo', title: 'Old task ' + i, description: '', kind: 'other', done: false, date: '2026-10-' + String(1 + (i % 28)).padStart(2, '0'), time: null, end: null, note: null, found: true, promoted: false });
      await loadSchedule();
    });
    const rows = page.locator('.cal-tray-list').first().locator('.cal-tray-row');
    await expect(rows).toHaveCount(50);
    await page.locator('.cal-tray-more').click();
    await expect(rows).toHaveCount(100);
    await page.locator('.cal-tray-more').click();
    await expect(rows).toHaveCount(121);
    await expect(page.locator('.cal-tray-more')).toHaveCount(0);
  });
});

test('the Type row is one markup for the peek, the add sheet and the edit sheet', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    const row = (selector) => page.locator(selector).evaluate((box) => ({
      kinds: box.className,
      buttons: [...box.querySelectorAll('button')].map((b) => [b.type, b.className.replace(' on', ''), b.dataset.kind, b.textContent].join('|')),
      on: [...box.querySelectorAll('button.on')].map((b) => b.getAttribute('aria-pressed')),
      pressed: box.querySelectorAll('[aria-pressed="true"]').length,
    }));
    await page.locator('.cal-item[data-id="task-lab"] .cal-open').click();
    const peek = await row('#cal-peek-kinds');
    await page.locator('.cal-name').click();
    await page.keyboard.press('Escape');
    await page.evaluate(() => newTaskSheet());
    await expect(page.locator('#task-kinds')).toBeVisible();
    const add = await row('#task-kinds');
    await page.evaluate(() => closeSheet());
    await page.evaluate(() => taskSheet('task-lab'));
    await expect(page.locator('#task-kinds')).toBeVisible();
    const edit = await row('#task-kinds');
    for (const found of [peek, add, edit]) {
      expect(found.buttons).toHaveLength(6);
      expect(found.on).toEqual(['true']);
      expect(found.pressed).toBe(1);
    }
    expect(add.buttons).toEqual(peek.buttons);
    expect(edit.buttons).toEqual(peek.buttons);
    expect(add.kinds).toBe(peek.kinds);
    expect(edit.kinds).toBe(peek.kinds);
  });
});

test('the task sidebar creates undated tasks from its empty state', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    await page.evaluate(async () => { window.db.tasks = []; await loadSchedule(); });
    const side = page.locator('#cal-side');
    await expect(side).toContainText('Nothing from earlier. Tasks without a date land here, ready to drag onto the calendar.');
    await expect(side.locator('svg.drawn-tasks')).toBeVisible();
    await side.getByRole('button', { name: 'New task', exact: true }).click();
    await expect(page.locator('#task-title')).toBeFocused();
    await page.locator('#task-title').fill('Read the next chapter');
    await page.locator('#task-add').click();
    await settled(page);
    await expect(side.locator('.cal-tray-row', { hasText: 'Read the next chapter' })).toBeVisible();
    expect(await page.evaluate(() => window.db.tasks[0].date)).toBeNull();
  });
});

test('a task drags to a new time, its bottom edge sets how long it takes, and Undo puts it back', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    const study = page.locator('.cal-item[data-id="task-study"]');
    const box = await study.boundingBox();
    await dragTo(page, { x: box.x + box.width / 2, y: box.y + 10 }, await point(page, '2026-11-05', 15 * 60 + 12.5));
    await expect.poll(() => patches(page, 'task-study')).toEqual([{ date: '2026-11-05', time: '15:00', end: '16:00' }]);
    await expect(page.locator('.cal-col[data-day="2026-11-05"] .cal-item[data-id="task-study"]')).toHaveCount(1);
    await page.locator('.toast button', { hasText: 'Undo' }).click();
    await settled(page);
    expect(await task(page, 'task-study')).toMatchObject({ date: '2026-11-03', time: '13:00:00', end: '14:00:00' });
    await expect(page.locator('.cal-col[data-day="2026-11-03"] .cal-item[data-id="task-study"]')).toHaveCount(1);

    const grip = await page.locator('.cal-item[data-id="task-study"] .cal-grip').boundingBox();
    const from = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
    const delta = (await point(page, '2026-11-03', 15 * 60 + 30)).y - (await point(page, '2026-11-03', 14 * 60)).y;
    await dragTo(page, from, { x: from.x, y: from.y + delta });
    expect(await task(page, 'task-study')).toMatchObject({ date: '2026-11-03', time: '13:00:00', end: '15:30:00' });

    await page.evaluate(() => { window.failNext = 'The disk is full.'; });
    const lab = await page.locator('.cal-item[data-id="task-lab"]').boundingBox();
    await dragTo(page, { x: lab.x + lab.width / 2, y: lab.y + 8 }, await point(page, '2026-11-06', 12 * 60 + 10));
    expect(await task(page, 'task-lab')).toMatchObject({ date: '2026-11-05', time: '11:00:00' });
    await expect(page.locator('.cal-col[data-day="2026-11-05"] .cal-item[data-id="task-lab"]')).toHaveCount(1);
    expect(await page.evaluate(() => window.toasts.at(-1))).toEqual({ message: 'The disk is full.', bad: true });
  });
});

test('clicking or dragging over empty time writes a task in place, and Escape lets it go', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    const at = await point(page, '2026-11-06', 14 * 60 + 5);
    await page.mouse.click(at.x, at.y);
    const input = page.locator('.cal-compose-input');
    await expect(input).toBeFocused();
    await input.fill('Call the bank');
    await input.press('Enter');
    await settled(page);
    expect(await page.evaluate(() => window.calls.filter(c => c.method === 'POST').map(c => c.body))).toEqual([{ title: 'Call the bank', date: '2026-11-06', time: '14:00', end: '15:00', kind: 'other' }]);
    await expect(page.locator('.cal-col[data-day="2026-11-06"] .cal-item', { hasText: 'Call the bank' })).toHaveCount(1);

    await dragTo(page, await point(page, '2026-11-07', 12 * 60), await point(page, '2026-11-07', 13 * 60 + 30));
    await input.fill('Picnic');
    await input.press('Enter');
    await settled(page);
    expect(await page.evaluate(() => window.calls.filter(c => c.method === 'POST').at(-1).body)).toMatchObject({ date: '2026-11-07', time: '12:00', end: '13:30' });

    const quarter = await point(page, '2026-11-05', 14 * 60 + 13.5);
    await page.mouse.click(quarter.x, quarter.y);
    await expect(input).toHaveAttribute('aria-label', 'New task, 2 – 3 PM');
    await input.press('Escape');

    const later = await point(page, '2026-11-02', 18 * 60);
    await page.mouse.click(later.x, later.y);
    await page.locator('.cal-compose-input').press('Escape');
    await expect(page.locator('.cal-compose')).toHaveCount(0);
    expect(await page.evaluate(() => window.calls.filter(c => c.method === 'POST').length)).toBe(2);
  });
});

test('right-clicking empty time, a day, a task or an event opens its menu, and Escape lets it go', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    const menu = page.locator('.popup-menu');
    const rows = () => menu.locator('[role^="menuitem"]').allTextContents();
    const posted = () => page.evaluate(() => window.calls.filter(c => c.method === 'POST').map(c => c.body));
    const at = await point(page, '2026-11-06', 14 * 60 + 5);
    await page.mouse.click(at.x, at.y, { button: 'right' });
    await expect(menu).toBeVisible();
    expect(await rows()).toEqual(['New task at 2:00 PM', 'Go to today', 'Day', 'Week', 'Month']);
    await expect(menu.getByRole('menuitemradio', { name: 'Week' })).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.evaluate(({ x, y }) => document.elementFromPoint(x, y).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y, ctrlKey: true })), at);
    await expect(menu, 'a Control-click opens the menu').toBeVisible();
    await page.mouse.up();
    await expect(menu).toBeVisible();
    await expect(page.locator('.cal-compose-input'), 'and starts no new task').toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await page.mouse.click(at.x, at.y, { button: 'right' });
    await menu.getByRole('menuitem', { name: 'New task at 2:00 PM' }).click();
    const input = page.locator('.cal-compose-input');
    await input.fill('From the menu');
    await input.press('Enter');
    await settled(page);
    expect(await posted()).toEqual([{ title: 'From the menu', date: '2026-11-06', time: '14:00', end: '15:00', kind: 'other' }]);

    const lab = page.locator('.cal-item[data-id="task-lab"]');
    await lab.click({ button: 'right' });
    expect(await rows()).toEqual(['Open', 'Mark done', 'Delete task']);
    await menu.getByRole('menuitem', { name: 'Mark done' }).click();
    await settled(page);
    expect(await patches(page, 'task-lab')).toEqual([{ done: true }]);
    await lab.click({ button: 'right' });
    expect(await rows()).toEqual(['Open', 'Mark not done', 'Delete task']);
    await menu.getByRole('menuitem', { name: 'Open' }).click();
    await expect(page.locator('#cal-side.peek #cal-peek-title')).toHaveValue('Lab report');
    await page.keyboard.press('Escape');

    await page.locator('.cal-tray-row', { hasText: 'Pay rent' }).click({ button: 'right' });
    expect(await rows()).toEqual(['Open', 'Mark done', 'Delete task']);
    await menu.getByRole('menuitem', { name: 'Delete task' }).click();
    await settled(page);
    expect(await page.evaluate(() => window.db.tasks.some(t => t.id === 'task-rent'))).toBe(false);
    await expect(page.locator('.toast')).toContainText('Deleted “Pay rent”');

    await page.locator('.cal-item[data-id="e-maya"]').click({ button: 'right' });
    expect(await rows()).toEqual(['Details', 'Record this event']);
    await menu.getByRole('menuitem', { name: 'Record this event' }).click();
    expect(await page.evaluate(() => window.went)).toEqual(['#/record?event=e-maya&kind=microphone']);
    await page.locator('.cal-item[data-id="e-week"]').first().click({ button: 'right' });
    expect(await rows(), 'nor can an all-day event').toEqual(['Details']);
    await page.keyboard.press('Escape');
    await page.locator('.cal-item[data-id="e-lecture"]').click({ button: 'right' });
    expect(await rows(), 'an event that has ended cannot be recorded').toEqual(['Details']);
    await menu.getByRole('menuitem', { name: 'Details' }).click();
    await expect(page.locator('#cal-side.peek .cal-peek-title')).toHaveText('CS 241 lecture');

    await page.locator('.cal-item[data-id="task-study"] .cal-open').focus();
    await page.keyboard.press('Shift+F10');
    expect(await rows()).toEqual(['Open', 'Mark done', 'Delete task']);
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);

    await page.locator('.cal-dayhead').first().click({ button: 'right' });
    await expect(menu, 'a day heading keeps the browser menu').toHaveCount(0);
    const row = await page.locator('.cal-item[data-id="task-study"] .cal-open').boundingBox();
    await page.mouse.move(row.x + 50, row.y + 8);
    await page.mouse.down();
    await page.mouse.move(row.x + 50, row.y + 60, { steps: 4 });
    expect(await page.evaluate(() => document.querySelector('.cal-col').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })))).toBe(false);
    await expect(menu, 'no menu opens while a task is being dragged').toHaveCount(0);
    await page.mouse.up();
    await settled(page);

    await page.locator('.cal-views [data-view="month"]').click();
    const cell = page.locator('.cal-cell[data-day="2026-11-10"]');
    await cell.click({ position: { x: 20, y: 60 }, button: 'right' });
    expect(await rows()).toEqual(['New task on Tue, Nov 10', 'Go to today', 'Day', 'Week', 'Month']);
    await menu.getByRole('menuitem', { name: 'New task on Tue, Nov 10' }).click();
    await input.fill('Someday soon');
    await input.press('Enter');
    await settled(page);
    expect((await posted()).at(-1)).toEqual({ title: 'Someday soon', date: '2026-11-10', time: null, end: null, kind: 'other' });
    await page.locator('.cal-cell[data-day="2026-11-24"]').click({ position: { x: 20, y: 60 }, button: 'right' });
    await menu.getByRole('menuitemradio', { name: 'Day' }).click();
    await expect(page.locator('.cal-dayhead')).toHaveCount(1);
    await page.locator('.cal-col').click({ position: { x: 40, y: 40 }, button: 'right' });
    await menu.getByRole('menuitem', { name: 'Go to today' }).click();
    await expect(page.locator('.cal-dayhead.today')).toContainText('3');
  });
});

test('a task without a date drags from the tray onto the week', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    const row = await page.locator('.cal-tray-row', { hasText: 'Draft essay outline' }).boundingBox();
    await dragTo(page, { x: row.x + row.width / 2, y: row.y + row.height / 2 }, await point(page, '2026-11-05', 15 * 60));
    expect(await task(page, 'task-essay')).toMatchObject({ date: '2026-11-05', time: '15:00:00', end: '16:00:00' });
    await expect(page.locator('.cal-tray-row', { hasText: 'Draft essay outline' })).toHaveCount(0);
  });
});

test('one day of a repeating task moves alone, or every day moves together', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    const gym = page.locator('.cal-col[data-day="2026-11-04"] .cal-item', { hasText: 'Gym' });
    let box = await gym.boundingBox();
    await dragTo(page, { x: box.x + box.width / 2, y: box.y + 10 }, await point(page, '2026-11-05', 17 * 60 + 12.5));
    await page.locator('#cal-move-one').click();
    await settled(page);
    expect(await patches(page, 'task-gym')).toEqual([{ occurrence: '2026-11-04', date: '2026-11-05', time: '17:00', end: '18:00' }]);
    await expect(page.locator('.cal-col[data-day="2026-11-04"] .cal-item', { hasText: 'Gym' })).toHaveCount(0);
    await expect(page.locator('.cal-col[data-day="2026-11-05"] .cal-item', { hasText: 'Gym' })).toHaveCount(1);
    await expect(page.locator('.cal-col[data-day="2026-11-02"] .cal-item', { hasText: 'Gym' })).toHaveCount(1);

    box = await page.locator('.cal-col[data-day="2026-11-02"] .cal-item', { hasText: 'Gym' }).boundingBox();
    await dragTo(page, { x: box.x + box.width / 2, y: box.y + 10 }, await point(page, '2026-11-03', 16 * 60 + 12.5));
    await page.locator('#cal-move-all').click();
    await settled(page);
    expect((await patches(page, 'task-gym')).at(-1)).toEqual({ date: '2026-11-03', time: '16:00', end: '17:00', repeat: [1, 3] });
  });
});

test('a task opens beside the calendar, edits save, and Escape closes it', async ({ browser }, testInfo) => {
  await calendarFixture(browser, async page => {
    await page.locator('.cal-item[data-id="task-lab"] .cal-open').click();
    const side = page.locator('#cal-side.peek');
    await expect(side.locator('#cal-peek-title')).toHaveValue('Lab report');
    await expect(page.locator('#explorer')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('calendar-peek.png') });
    await side.locator('#cal-peek-title').fill('Lab report v2');
    await side.locator('#cal-peek-title').press('Enter');
    await settled(page);
    expect((await task(page, 'task-lab')).title).toBe('Lab report v2');
    await expect(page.locator('.cal-item[data-id="task-lab"] .cal-title')).toHaveText('Lab report v2');
    await side.locator('#cal-peek-about').fill('Bring the data sheet');
    await side.locator('#cal-peek-about').blur();
    await settled(page);
    expect((await task(page, 'task-lab')).description).toBe('Bring the data sheet');
    await side.locator('#cal-peek-start').fill('09:30');
    await side.locator('#cal-peek-start').dispatchEvent('change');
    await settled(page);
    expect(await task(page, 'task-lab')).toMatchObject({ time: '09:30:00' });
    await page.locator('.cal-name').click();
    await page.keyboard.press('Escape');
    await expect(page.locator('#cal-side.peek')).toHaveCount(0);
    await expect(page.locator('.cal-mini')).toBeVisible();

    await page.locator('.cal-item', { hasText: 'CS 241 lecture' }).locator('.cal-open').click();
    await expect(page.locator('#cal-side.peek .cal-peek-title')).toHaveText('CS 241 lecture');
    await expect(page.locator('#cal-side.peek')).toContainText('DC 1351');
    await expect(page.locator('#cal-side.peek .cal-item, #cal-side.peek input')).toHaveCount(0);

    await page.locator('.cal-name').click();
    await page.keyboard.press('Escape');
    await page.locator('.cal-tray-row .cal-open', { hasText: 'Draft essay outline' }).click();
    await expect(page.locator('#cal-side [data-action="task-google"]')).toHaveCount(0);
    await page.locator('#cal-peek-date').fill('2026-11-06');
    await page.locator('#cal-peek-date').dispatchEvent('change');
    await expect(page.locator('#cal-peek-start')).toBeEnabled();
    await expect(page.locator('#cal-side [data-action="task-google"]')).toBeVisible();
    await expect(page.locator('#cal-side a[download]')).toBeVisible();
  });
});

test('Day, Week and Month switch by the control or the keyboard, and the choice is kept', async ({ browser }, testInfo) => {
  await calendarFixture(browser, async page => {
    await page.locator('.cal-views [data-view="month"]').click();
    await settled(page);
    await expect(page.locator('.cal-cell')).toHaveCount(42);
    await expect(page.locator('.cal-cell.today .cal-num')).toHaveText('3');
    await page.screenshot({ path: testInfo.outputPath('calendar-month.png') });
    expect(await page.evaluate(() => localStorage.getItem('leo-calendar-view'))).toBe('month');
    const lab = await page.locator('.cal-cell[data-day="2026-11-05"] .cal-item[data-id="task-lab"]').boundingBox();
    const cell = await page.locator('.cal-cell[data-day="2026-11-12"]').boundingBox();
    await dragTo(page, { x: lab.x + lab.width / 2, y: lab.y + lab.height / 2 }, { x: cell.x + cell.width / 2, y: cell.y + cell.height - 10 });
    expect(await task(page, 'task-lab')).toMatchObject({ date: '2026-11-12', time: '11:00:00' });

    await page.keyboard.press('d');
    await settled(page);
    await expect(page.locator('.cal-dayhead')).toHaveCount(1);
    await page.keyboard.press('j');
    await settled(page);
    await expect(page.locator('.cal-dayhead')).toContainText('4');
    await page.keyboard.press('t');
    await page.keyboard.press('w');
    await settled(page);
    await expect(page.locator('.cal-dayhead')).toHaveCount(7);
    await page.locator('.cal-dayhead', { hasText: '5' }).click();
    await expect(page.locator('.cal-dayhead')).toHaveCount(1);
    expect(await page.evaluate(() => localStorage.getItem('leo-calendar-view'))).toBe('day');
  });
});

test('the tray and the peek share one column, so opening and closing never moves the calendar', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    const width = () => page.locator('#cal-side').evaluate(el => el.getBoundingClientRect().width);
    const grid = () => page.locator('#cal-main').evaluate(el => el.getBoundingClientRect().width);
    await expect(page.locator('#cal-side .cal-mini')).toBeVisible();
    const [side, main] = [await width(), await grid()];
    expect(side).toBe(320);
    await page.locator('.cal-item[data-id="task-lab"] .cal-open').click();
    await expect(page.locator('#cal-side.peek #cal-peek-title')).toBeVisible();
    expect(await width()).toBe(side);
    expect(await grid()).toBe(main);
    expect(await page.locator('#cal-side').evaluate(el => getComputedStyle(el).position)).not.toBe('fixed');
    await page.locator('[data-action="cal-peek-close"]').click();
    await expect(page.locator('#cal-side .cal-mini')).toBeVisible();
    expect(await width()).toBe(side);
    expect(await grid()).toBe(main);
  });
});

test('on a narrow window the calendar keeps the explorer and the peek covers only the calendar', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    await expect(page.locator('.cal-side')).toBeVisible();
    await page.locator('.cal-item[data-id="task-lab"] .cal-open').click();
    const side = await page.locator('#cal-side.peek').boundingBox();
    const explorer = await page.locator('#explorer').boundingBox();
    expect(side.x).toBeGreaterThanOrEqual(explorer.x + explorer.width - 1);
    await page.locator('[data-action="cal-peek-close"]').click();
    await expect(page.locator('#cal-side .cal-tray-row').first()).toBeVisible();
  }, { width: 1000, view: 'day' });
});

test('dating and clearing a task updates export actions without replacing focused fields', async ({ browser }) => {
  await calendarFixture(browser,async page=>{
    await page.locator('.cal-tray-row[data-id="task-essay"] .cal-open').click();
    const date=page.locator('#cal-peek-date'), google=page.locator('#cal-side [data-action="task-google"]'), ics=page.locator('#cal-side a[download]');
    await expect(google).toBeHidden();
    await page.evaluate(()=>window.keptDate=document.querySelector('#cal-peek-date'));
    await date.fill('2026-11-06');
    await date.dispatchEvent('change');
    await settled(page);
    await expect(google).toBeVisible();
    await expect(ics).toBeVisible();
    await expect(date).toBeFocused();
    expect(await page.evaluate(()=>keptDate===document.querySelector('#cal-peek-date'))).toBe(true);
    await date.fill('');
    await date.dispatchEvent('change');
    await settled(page);
    await expect(google).toBeHidden();
    await expect(ics).toBeHidden();
    await expect(page.locator('#cal-peek-start')).toBeDisabled();
    await expect(date).toBeFocused();
  });
});

test('creating a time range respects grid boundaries and either drag direction', async ({ browser }) => {
  await calendarFixture(browser,async page=>{
    for(const [start,end] of [[720,810],[810,720],[0,15],[1425,1440]]) {
      await page.locator('#cal-scroll').evaluate((el,minute)=>{el.scrollTop=Math.max(0,(minute/60-1)*48);},Math.min(start,end));
      const a=await point(page,'2026-11-07',start), b=await point(page,'2026-11-07',end);
      await dragTo(page,{x:a.x,y:a.y+(start>0&&start%60===0?-0.4:0.4)},{x:b.x,y:b.y-0.4});
      const input=page.locator('.cal-compose-input');
      await expect(input).toBeFocused();
      await input.fill('Range '+start);
      await input.press('Enter');
      await settled(page);
      const request=await page.evaluate(()=>window.calls.filter(c=>c.method==='POST').at(-1).body);
      const hm=m=>{m=Math.min(1439,m);return String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');};
      expect(request).toMatchObject({time:hm(Math.min(start,end)),end:hm(Math.max(start,end))});
    }
  });
});

test('calendar tasks have readable blocks and compact accessible action icons', async ({ browser }, testInfo) => {
  for (const view of ['week', 'day', 'month', 'all-day']) {
    await calendarFixture(browser, async page => {
      const item = page.locator('.cal-item[data-id="task-lab"]').first();
      await page.evaluate(allDay => {
        const task = cal.data.tasks.find(task => task.id === 'task-lab');
        task.title = 'Math 164 homework — finish exercises 1–20 and submit the worked solutions before the deadline';
        if (allDay) { task.time = null; task.end = null; }
        Object.assign(window.db.tasks.find(saved => saved.id === task.id), task);
        drawCalendar();
      }, view === 'all-day');

      if (view === 'day') {
        await page.locator('.cal-dayhead').first().click();
        await page.evaluate(() => { cal.selected = '2026-11-05'; drawCalendar(); });
      }
      if (view === 'month') await page.locator('[data-action="cal-view"][data-view="month"]').click();
      await settled(page);
      await expect(item).toBeVisible();
      const height = (await item.boundingBox()).height;
      expect(height).toBeGreaterThanOrEqual(view === 'all-day' ? 44 : 60);
      expect(await item.locator('.cal-title').evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(13);
      if (view !== 'day') expect((await item.locator('.cal-title').boundingBox()).height).toBeGreaterThan(25);
      if (view === 'week') await item.screenshot({ path: testInfo.outputPath('readable-task.png') });
      await item.locator('.cal-open').click();
      const actions = page.locator('#cal-peek-acts');
      for (const name of ['Add to Google Calendar', 'Download .ics', 'Delete']) {
        const control = actions.getByRole(name === 'Download .ics' ? 'link' : 'button', { name, exact: true });
        await expect(control).toBeVisible();
        await expect(control.locator('svg')).toHaveCount(1);
        expect((await control.textContent()).trim()).toBe('');
        await expect(control).toHaveAttribute('title', name);
      }
      const boxes = await actions.locator('.icon-btn').evaluateAll(controls => controls.map(control => control.getBoundingClientRect().y));
      expect(Math.max(...boxes) - Math.min(...boxes)).toBeLessThan(1);
      await page.screenshot({ path: testInfo.outputPath('task-icons-' + view + '.png') });
      if (view === 'week') await actions.screenshot({ path: testInfo.outputPath('task-action-icons.png') });
    });
  }
});

test('readable minimum task heights participate in calendar overlap layout', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    await page.evaluate(() => {
      const task = cal.data.tasks.find(task => task.id === 'task-lab');
      cal.data.tasks.push({ ...task, id: 'task-nearby', title: 'Nearby deadline', time: '11:45:00' });
      drawCalendar();
    });
    const first = await page.locator('.cal-item[data-id="task-lab"]').boundingBox();
    const second = await page.locator('.cal-item[data-id="task-nearby"]').boundingBox();
    expect(second.x).toBeGreaterThan(first.x + 5);
  }, { width: 1900 });
});

for (const [width, tiles] of [[1360, 1], [1900, 2]]) test(`three tasks at the end of a week day show ${tiles} readable tile${tiles > 1 ? 's' : ''} at ${width} px, a count beside them, and the day shows all three`, async ({ browser }) => {
  await calendarFixture(browser, async page => {
    await page.evaluate(() => {
      const task = cal.data.tasks.find(task => task.id === 'task-lab');
      for (const [id, time] of [['task-a', '23:00:00'], ['task-b', '23:30:00'], ['task-c', '23:45:00']]) {
        const late = { ...task, id, title: 'Late ' + id, time, end: null };
        cal.data.tasks.push(late);
        window.db.tasks.push(late);
      }
      drawCalendar();
    });
    const col = page.locator('.cal-col[data-day="2026-11-05"]');
    await expect(col.locator('.cal-item[data-id^="task-"]').filter({ hasText: 'Late' })).toHaveCount(tiles);
    const more = col.locator('.cal-stack-more');
    await expect(more).toHaveText(`+${3 - tiles}`);
    const edge = (await more.boundingBox()).x;
    for (const box of await col.locator('.cal-item', { hasText: 'Late' }).evaluateAll(els => els.map(el => el.getBoundingClientRect().toJSON()))) {
      expect(box.width).toBeGreaterThan(55);
      expect(box.right, 'the count sits beside the tiles, not on them').toBeLessThanOrEqual(edge + 0.5);
    }
    await more.click();
    await expect(page.locator('.cal-item', { hasText: 'Late' })).toHaveCount(3);
    await expect(page.locator('.cal-item', { hasText: 'Late task-c' })).toContainText('11:45');
  }, { width });
});

test('a task at the end of the day stays inside the grid and keeps its real time', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    await page.evaluate(() => {
      const task = cal.data.tasks.find(task => task.id === 'task-lab');
      cal.data.tasks.push({ ...task, id: 'task-late', title: 'Late deadline', time: '23:59:00', end: null });
      drawCalendar();
    });
    const column = await page.locator('.cal-col[data-day="2026-11-05"]').boundingBox();
    const late = await page.locator('.cal-item[data-id="task-late"]').boundingBox();
    expect(late.y + late.height).toBeLessThanOrEqual(column.y + column.height);
    expect(await page.locator('#cal-scroll').evaluate(el => el.scrollHeight)).toBeLessThanOrEqual(24 * 48 + 2);
  });
});

test('a task with an end is as tall as its time: 2 to 3 PM stops at the 3 PM line, half an hour shows title and time on one line', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    await page.evaluate(() => {
      const task = cal.data.tasks.find(task => task.id === 'task-lab');
      for (const [id, time, end] of [['task-hour', '14:00:00', '15:00:00'], ['task-half', '16:00:00', '16:30:00']]) {
        const made = { ...task, id, title: 'Block ' + id, time, end };
        cal.data.tasks.push(made);
        window.db.tasks.push(made);
      }
      drawCalendar();
    });
    const column = await page.locator('.cal-col[data-day="2026-11-05"]').boundingBox();
    const hour = await page.locator('.cal-item[data-id="task-hour"]').boundingBox();
    expect(hour.height).toBeCloseTo(46, 0);
    expect(hour.y + hour.height).toBeLessThanOrEqual(column.y + 15 * 48);
    const half = page.locator('.cal-item[data-id="task-half"]');
    expect((await half.boundingBox()).height).toBeCloseTo(22, 0);
    await expect(half).toHaveClass(/inline/);
    const title = await half.locator('.cal-title').boundingBox();
    const sub = await half.locator('.cal-sub').boundingBox();
    expect(sub.width).toBeGreaterThan(0);
    expect(Math.abs((sub.y + sub.height / 2) - (title.y + title.height / 2))).toBeLessThan(8);
    await expect(page.locator('.cal-item[data-id="task-lab"]')).toHaveCount(1);
    expect((await page.locator('.cal-item[data-id="task-lab"]').boundingBox()).height).toBeGreaterThanOrEqual(60);
  });
});

test('resizing a task smaller shrinks it while the pointer is still down', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    const study = page.locator('.cal-item[data-id="task-study"]');
    expect((await study.boundingBox()).height).toBeCloseTo(46, 0);
    const grip = await page.locator('.cal-item[data-id="task-study"] .cal-grip').boundingBox();
    const from = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x, from.y - 6, { steps: 2 });
    await page.mouse.move(from.x, from.y - 24, { steps: 6 });
    await expect.poll(async () => (await study.boundingBox()).height).toBeCloseTo(22, 0);
    await expect(study).toHaveClass(/inline/);
    await expect(study.locator('.cal-sub')).toHaveText(/1:00.*1:30/);
    expect(await patches(page, 'task-study')).toHaveLength(0);
    await page.mouse.up();
    await settled(page);
    expect(await task(page, 'task-study')).toMatchObject({ time: '13:00:00', end: '13:30:00' });
  });
});

test('today is a drawn ring no bigger than the old circle in the mini calendar, the week header and the month', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    const mini = page.locator('.cal-mini-day.today');
    await expect(mini).toHaveText('3');
    const ring = async (host, most) => {
      const look = await host.evaluate(el => {
        const box = el.querySelector(':scope > .cal-ring').getBoundingClientRect();
        const ink = document.body.appendChild(document.createElement('i'));
        ink.style.background = 'var(--accent)';
        const accent = getComputedStyle(ink).backgroundColor;
        ink.remove();
        return { filled: getComputedStyle(el).backgroundColor === accent, width: box.width, height: box.height, d: el.querySelector('.cal-ring path').getAttribute('d') };
      });
      expect(look.filled).toBe(false);
      expect(look.width).toBeLessThanOrEqual(most);
      expect(look.height).toBeLessThanOrEqual(most);
      return look.d;
    };
    const drawn = [await ring(mini, 26), await ring(page.locator('.cal-dayhead.today b'), 26)];
    await page.evaluate(() => drawCalendar());
    expect([await ring(mini, 26), await ring(page.locator('.cal-dayhead.today b'), 26)]).toEqual(drawn);
    expect(drawn[1]).toBe(drawn[0]);
    await page.locator('.cal-views [data-view="month"]').click();
    await settled(page);
    expect(await ring(page.locator('.cal-cell.today .cal-num'), 24)).toBe(drawn[0]);
    expect(await ring(page.locator('.cal-mini-day.today'), 26)).toBe(drawn[0]);
  });
});

test('today\'s ring draws once as the calendar opens, a redraw keeps the end frame, and reduced motion shows only the end frames', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    const look = () => page.evaluate(() => {
      const path = document.querySelector('.cal-dayhead.today .cal-ring path');
      const tick = document.querySelector('.cal-check');
      tick.checked = true;
      const after = getComputedStyle(tick, '::after');
      return { inking: path.classList.contains('inking'), animation: getComputedStyle(path).animationName, offset: parseFloat(getComputedStyle(path).strokeDashoffset), tick: parseFloat(after.transitionDuration), clip: /^inset\(0(px)?( 0(px)?)*\)$/.test(after.clipPath) };
    });
    expect(await page.evaluate(() => {
      cal.ringAt = null;
      const still = calRing(S.dayKey(new Date()), true);
      return [still.includes('inking'), cal.ringAt];
    }), 'home\'s finished ring never starts the Calendar\'s draw').toEqual([false, null]);
    await page.evaluate(() => { showCalendar(); });
    expect(await look()).toMatchObject({ inking: true, animation: 'pencil-draw', tick: 0.16 });
    await page.waitForTimeout(350);
    await page.evaluate(() => drawCalendar());
    expect(await look()).toMatchObject({ inking: false, animation: 'none', offset: 0 });
    await settled(page);
    expect(await page.evaluate(() => {
      document.querySelector('.cal-item[data-id="task-study"] .cal-check').click();
      const box = document.querySelector('.cal-item[data-id="task-study"] .cal-check');
      return [box.checked, box.hasAttribute('data-writing'), box.getAnimations({ subtree: true }).map(run => run.animationName)];
    })).toEqual([true, true, ['tick-write']]);
    await settled(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.evaluate(() => { showCalendar(); });
    expect(await look()).toEqual({ inking: true, animation: 'none', offset: 0, tick: 0, clip: true });
    await settled(page);
  });
});

test('task boxes are drawn marks whose variant follows the task and survives a redraw', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    const marks = () => page.evaluate(() => [...document.querySelectorAll('.cal-check')].map(el => {
      const style = getComputedStyle(el);
      return [el.dataset.id, style.appearance, style.getPropertyValue('--tick'), (getComputedStyle(el, '::before').maskImage || getComputedStyle(el, '::before').webkitMaskImage) !== 'none'];
    }));
    const before = await marks();
    expect(before.length).toBeGreaterThan(2);
    for (const [, appearance, tick, box] of before) expect([appearance, Boolean(tick), box]).toEqual(['none', true, true]);
    expect(new Set(before.map(([, , tick]) => tick)).size).toBeGreaterThan(1);
    await page.evaluate(() => drawCalendar());
    expect(await marks()).toEqual(before);
    const box = await page.locator('#cal-side .cal-check').first().boundingBox();
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(24);
    const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.classList.contains('cal-check'), { x: box.x + box.width / 2 + 10, y: box.y + box.height / 2 });
    expect(hit).toBe(true);
  }, { width: 1360 });
});

test('the hour grid reaches the bottom of the calendar in a tall window', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    await page.evaluate(() => {
      const task = cal.data.tasks.find(task => task.id === 'task-lab');
      cal.data.tasks.push({ ...task, id: 'task-late', title: 'Late deadline', time: '23:59:00', end: null });
      drawCalendar();
    });
    const gap = await page.evaluate(() => {
      const scroll = document.querySelector('#cal-scroll');
      const col = document.querySelector('.cal-col');
      return { band: scroll.getBoundingClientRect().bottom - col.getBoundingClientRect().bottom };
    });
    expect(gap.band).toBeLessThanOrEqual(1);
  }, { height: 1500 });
});

test('enlarged task blocks do not change duration on a horizontal resize drag', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    for (const end of [null, '11:01:00', '11:05:00', '11:15:00', '11:17:00', '12:00:00']) {
      await page.evaluate(end => {
        for (const tasks of [cal.data.tasks, window.db.tasks]) tasks.find(task => task.id === 'task-lab').end = end;
        drawCalendar();
      }, end);
      const before = (await patches(page, 'task-lab')).length;
      const grip = await page.locator('.cal-item[data-id="task-lab"] .cal-grip').boundingBox();
      const from = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
      await dragTo(page, from, { x: from.x + 12, y: from.y });
      expect((await task(page, 'task-lab')).end).toBe(end);
      expect((await patches(page, 'task-lab')).length).toBe(before);
    }
  });
});

test('larger month tasks keep every preview and the more action inside their day', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    await page.evaluate(() => {
      const task = window.db.tasks.find(task => task.id === 'task-lab');
      for (let index = 0; index < 4; index++) window.db.tasks.push({ ...task, id: 'month-task-' + index, title: 'Additional homework ' + index });
      for (let week = 1; week < 6; week++) {
        for (let index = 0; index < 3; index++) window.db.tasks.push({ ...task, id: `busy-${week}-${index}`, date: S.dayKey(S.addDays(S.fromKey(task.date), week * 7)) });
      }

    });
    await page.locator('.cal-views [data-view="month"]').click();
    await settled(page);
    const cell = page.locator('.cal-cell[data-day="2026-11-05"]');
    await expect(cell.locator('.cal-item')).toHaveCount(3);
    const bounds = await cell.boundingBox();
    const more = await cell.getByRole('button', { name: '3 more' }).boundingBox();
    expect(more.y + more.height).toBeLessThanOrEqual(bounds.y + bounds.height);
    await page.locator('.cal-month-grid').evaluate(grid => { grid.scrollTop = 40; });
    await page.evaluate(() => drawCalendar());
    expect(await page.locator('.cal-month-grid').evaluate(grid => grid.scrollTop)).toBe(40);
    await page.locator('.cal-month-grid').evaluate(grid => { grid.scrollTop = 0; });

    const next = page.locator('.cal-cell[data-day="2026-11-06"]');
    const [before, nextBefore] = [await cell.boundingBox(), await next.boundingBox()];
    for (const close of [() => page.keyboard.press('Escape'), () => page.locator('.cal-month-names').click(), () => cell.getByRole('button', { name: 'Show less' }).click()]) {
      await cell.getByRole('button', { name: '3 more' }).click();
      await expect(cell).toHaveClass(/open/);
      await expect(cell.locator('.cal-pop .cal-item')).toHaveCount(6);
      await expect(cell.getByRole('button', { name: 'Show less' })).toBeFocused();
      expect(await cell.boundingBox()).toEqual(before);
      expect(await next.boundingBox()).toEqual(nextBefore);
      expect(await cell.locator('.cal-pop').evaluate((pop) => getComputedStyle(pop).boxShadow)).not.toBe('none');
      await expect(page.locator('.cal-dayhead')).toHaveCount(0);
      await close();
      await expect(cell).not.toHaveClass(/open/);
      await expect(cell.locator('.cal-pop')).toHaveCount(0);
    }
    await cell.getByRole('button', { name: '3 more' }).click();
    await cell.locator('.cal-num').click();
    await expect(page.locator('.cal-dayhead')).toHaveCount(1);
    await expect(page.locator('.cal-item[data-kind="task"]')).toHaveCount(5);
  });
});

test("month view's more link and task times use the calendar's own styles", async ({ browser }) => {
  await calendarFixture(browser, async page => {
    await page.evaluate(() => {
      const task = window.db.tasks.find(task => task.id === 'task-lab');
      for (let index = 0; index < 4; index++) window.db.tasks.push({ ...task, id: 'month-task-' + index, title: 'Additional homework ' + index });
    });
    await page.locator('.cal-views [data-view="month"]').click();
    await settled(page);
    const look = await page.evaluate(() => {
      const size = (el) => getComputedStyle(el).fontSize;
      const probe = document.createElement('span');
      probe.style.fontSize = 'var(--fs-xs)';
      document.body.append(probe);
      const xs = getComputedStyle(probe).fontSize;
      probe.remove();
      return {
        morePad: getComputedStyle(document.querySelector('.cal-cell .cal-more')).paddingTop,
        subs: [...document.querySelectorAll('.cal-cell .cal-sub')].map(size),
        xs,
        name: getComputedStyle(document.querySelector('.cal-name')).fontWeight,
      };
    });
    expect(look.morePad).toBe('0px');
    expect(look.subs.length).toBeGreaterThan(0);
    for (const size of look.subs) expect(size).toBe(look.xs);
    expect(look.name).toBe('500');
  });
});

test('a sideways deadline resize at the scroll edge still preserves its absent end', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    await page.evaluate(() => {
      for (const tasks of [cal.data.tasks, window.db.tasks]) Object.assign(tasks.find(task => task.id === 'task-lab'), { time: '20:00:00', end: null });
      drawCalendar();
      const grip = document.querySelector('.cal-item[data-id="task-lab"] .cal-grip');
      const scroll = document.querySelector('#cal-scroll');
      scroll.scrollTop += grip.getBoundingClientRect().bottom - (scroll.getBoundingClientRect().bottom - 10);
    });
    const grip = await page.locator('.cal-item[data-id="task-lab"] .cal-grip').boundingBox();
    const from = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
    await dragTo(page, from, { x: from.x + 12, y: from.y });
    expect((await task(page, 'task-lab')).end).toBe(null);
    expect(await patches(page, 'task-lab')).toHaveLength(0);
  });
});

test('a click outside the side peek closes it and returns focus, and another item switches it', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    const side = page.locator('#cal-side.peek');
    await page.locator('.cal-item[data-id="task-lab"] .cal-open').click();
    await expect(side.locator('#cal-peek-title')).toHaveValue('Lab report');
    await side.locator('#cal-peek-title').click();
    await expect(side).toHaveCount(1);
    await page.locator('.cal-item[data-id="task-study"] .cal-title').click();
    await expect(side.locator('#cal-peek-title')).toHaveValue('Study group');
    await page.locator('.cal-name').click();
    await expect(side).toHaveCount(0);
    await expect(page.locator('.cal-item[data-id="task-study"] .cal-open')).toBeFocused();
  });
});

test('every part of a calendar item but its checkbox opens it, the resize edge included', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    const dead = () => page.evaluate(() => [...document.querySelectorAll('.cal-item, .cal-tray-row')].flatMap(item => {
      const box = item.getBoundingClientRect();
      const misses = [];
      for (let x = box.left + 2; x < box.right - 2; x += 3) {
        for (let y = box.top + 2; y < box.bottom - 2; y += 3) {
          const hit = document.elementFromPoint(x, y);
          if (hit && item.contains(hit) && !hit.closest('.cal-open, .cal-check, .cal-grip')) misses.push(`${item.dataset.id} ${Math.round(x - box.left)},${Math.round(y - box.top)}`);
        }
      }
      return misses;
    }));
    const checks = () => page.evaluate(() => [...document.querySelectorAll(':is(.cal-item, .cal-tray-row) .cal-check')].every(check => {
      const box = check.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return hit === check || !hit.closest('.cal-item, .cal-tray-row')?.contains(check);
    }));
    for (const view of ['week', 'day', 'month']) {
      await page.locator(`.cal-views [data-view="${view}"]`).click();
      await settled(page);
      expect(await dead()).toEqual([]);
      expect(await checks()).toBe(true);
    }
    await page.locator('.cal-views [data-view="week"]').click();
    await settled(page);
    const side = page.locator('#cal-side.peek');
    const week = await page.locator('.cal-item[data-id="e-week"]').boundingBox();
    await page.mouse.click(week.x + week.width - 6, week.y + week.height - 6);
    await expect(side.locator('.cal-peek-title')).toHaveText('Reading week');
    const grip = await page.locator('.cal-item[data-id="task-study"] .cal-grip').boundingBox();
    await page.mouse.click(grip.x + grip.width / 2, grip.y + grip.height / 2);
    await expect(side.locator('#cal-peek-title')).toHaveValue('Study group');
    expect(await patches(page, 'task-study')).toEqual([]);
  });
});

test('a redraw that lands while the mouse is down waits for the click', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    const side = page.locator('#cal-side.peek');
    const press = async id => {
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      const box = await page.evaluate(id => document.querySelector(`.cal-item[data-id="${id}"]`).getBoundingClientRect().toJSON(), id);
      await page.mouse.move(box.x + box.width - 10, box.y + box.height / 2);
      await page.mouse.down();
    };
    for (const [id, title] of [['e-lecture', 'CS 241 lecture'], ['task-study', 'Study group']]) {
      await press(id);
      await page.evaluate(() => { drawCalendar(); return loadSchedule(); });
      await page.mouse.up();
      await expect(side).toContainText(id === 'e-lecture' ? title : 'Task');
      expect(await page.evaluate(() => cal.peek.id)).toBe(id);
      await page.evaluate(() => calClosePeek());
    }
    await expect.poll(() => page.evaluate(() => cal.redraw || cal.stale)).toBe(false);

    await page.locator('.cal-item[data-id="task-lab"] .cal-open').click();
    await page.locator('#cal-peek-about').fill('Bring goggles');
    await press('e-lecture');
    await expect.poll(async () => (await task(page, 'task-lab')).description).toBe('Bring goggles');
    await settled(page);
    await page.mouse.up();
    await expect(side.locator('.cal-peek-title')).toHaveText('CS 241 lecture');

    for (const [end, id] of [['blur', 78], ['', 77]]) {
      await page.evaluate(([end, id]) => {
        document.querySelector('.cal-dayhead').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, buttons: 1, isPrimary: true, pointerId: id, pointerType: 'touch' }));
        if (end) window.dispatchEvent(new Event(end));
      }, [end, id]);
      expect(await page.evaluate(() => Boolean(cal.drag))).toBe(!end);
    }
    await page.evaluate(() => document.querySelector('.cal-dayhead').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, buttons: 1, isPrimary: true, pointerId: 77, pointerType: 'touch' })));
    await page.evaluate(() => drawCalendar());
    expect(await page.evaluate(() => cal.redraw)).toBe(true);
    await page.locator('.cal-item[data-id="e-maya"] .cal-open').click();
    await expect(side.locator('.cal-peek-title')).toHaveText('1:1 Maya');
    await expect.poll(() => page.evaluate(() => Boolean(cal.drag || cal.redraw))).toBe(false);
  });
});

test('one click on empty time starts a task while a panel or a month day is open, and typed words are never dropped', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    const input = page.locator('.cal-compose-input');
    const posts = () => page.evaluate(() => window.calls.filter(c => c.method === 'POST').map(c => c.body.title));
    const clickAt = async (day, minutes) => {
      const at = await point(page, day, minutes);
      await page.mouse.click(at.x, at.y);
    };
    await page.locator('.cal-item[data-id="task-lab"] .cal-open').click();
    await clickAt('2026-11-06', 14 * 60);
    await expect(page.locator('#cal-side.peek')).toHaveCount(0);
    await expect(input).toBeFocused();

    await input.fill('First');
    await clickAt('2026-11-07', 14 * 60);
    await expect.poll(posts).toEqual(['First']);
    await settled(page);
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('');
    await input.fill('Second');
    await page.evaluate(() => drawCalendar());
    await expect(input).toHaveValue('Second');
    await page.locator('.cal-item[data-id="e-lecture"]').click();
    await expect.poll(posts).toEqual(['First', 'Second']);
    await expect(page.locator('.cal-side.peek .cal-peek-title')).toHaveText('CS 241 lecture');
    await expect(page.locator('.cal-compose')).toHaveCount(0);
    await expect(page.locator('.cal-item', { hasText: /First|Second/ })).toHaveCount(2);

    await dragTo(page, await point(page, '2026-11-06', 11 * 60), await point(page, '2026-11-06', 12 * 60));
    await expect(page.locator('#cal-side.peek')).toHaveCount(0);
    await input.fill('Third');
    await page.evaluate(() => { window.failNext = 'Leo could not save the task.'; });
    await input.press('Enter');
    await settled(page);
    expect(await page.evaluate(() => window.toasts.at(-1))).toEqual({ message: 'Leo could not save the task.', bad: true });
    await expect(input).toHaveValue('Third');
    await input.press('Enter');
    await expect(page.locator('.cal-item', { hasText: 'Third' })).toHaveCount(1);
    await expect(page.locator('.cal-compose')).toHaveCount(0);

    await page.evaluate(() => {
      const lab = window.db.tasks.find(t => t.id === 'task-lab');
      for (let index = 0; index < 4; index++) window.db.tasks.push({ ...lab, id: 'more-' + index });
    });
    await page.locator('.cal-views [data-view="month"]').click();
    await page.evaluate(() => loadSchedule());
    await page.locator('.cal-cell[data-day="2026-11-05"] .cal-more').click();
    const cell = await page.locator('.cal-cell[data-day="2026-11-10"]').boundingBox();
    await page.mouse.click(cell.x + cell.width / 2, cell.y + cell.height / 2);
    await expect(page.locator('.cal-cell.open')).toHaveCount(0);
    await expect(page.locator('.cal-cell[data-day="2026-11-10"] .cal-compose-input')).toBeFocused();
  });
});

test('words typed for a task that could not be saved survive another click, another week and a redraw until they are saved', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    const input = page.locator('.cal-compose-input');
    const posts = () => page.evaluate(() => window.calls.filter(c => c.method === 'POST').map(c => [c.body.title, c.body.date]));
    const failing = () => page.evaluate(() => { window.failNext = 'Leo could not save the task.'; });
    const click = async (day, minutes) => {
      const at = await point(page, day, minutes);
      await page.mouse.click(at.x, at.y);
    };
    await click('2026-11-06', 14 * 60);
    await input.fill('Kept words');
    await failing();
    await input.press('Enter');
    await settled(page);
    await page.evaluate(() => loadSchedule());
    await expect(input).toHaveValue('Kept words');
    await expect(input).toBeFocused();
    await page.locator('[data-action="cal-next"]').click();
    await settled(page);
    await expect(input).toHaveCount(0);
    await page.locator('[data-action="cal-prev"]').click();
    await settled(page);
    await expect(input).toHaveValue('Kept words');
    await page.evaluate(() => showCalendar());
    await settled(page);
    await expect(input).toHaveValue('Kept words');
    await page.keyboard.press('Escape');
    await expect(input).toBeFocused();
    await click('2026-11-07', 12 * 60);
    await expect(input).toHaveValue('Kept words');
    await expect(page.locator('.cal-col[data-day="2026-11-07"] .cal-compose')).toHaveCount(1);
    expect(await posts()).toEqual([['Kept words', '2026-11-06']]);
    await input.fill('Kept words too');
    await failing();
    await page.locator('.cal-name').click();
    await settled(page);
    await expect(input).toHaveValue('Kept words too');
    await page.evaluate(() => { window.slow = 200; });
    await failing();
    await input.press('Enter');
    await page.locator('.cal-views [data-view="month"]').click();
    await expect(page.locator('.cal-cell')).toHaveCount(42);
    await settled(page);
    await page.evaluate(() => { window.slow = 0; });
    await page.locator('.cal-views [data-view="week"]').click();
    await settled(page);
    await expect(input).toHaveValue('Kept words too');

    await page.evaluate(() => { window.slow = 200; });
    await input.fill('First of two');
    await failing();
    await click('2026-11-02', 12 * 60);
    await expect(input).toHaveValue('');
    await settled(page);
    await page.evaluate(() => { window.slow = 0; });
    await page.locator('.toast button', { hasText: 'Try again' }).click();
    await settled(page);
    await expect(page.locator('.cal-item', { hasText: 'First of two' })).toHaveCount(1);
    await expect(page.locator('.cal-compose')).toHaveCount(0);
    expect(await page.evaluate(() => Boolean(cal.drag || cal.compose || cal.redraw || cal.stale))).toBe(false);
  });
});

test('a new task being typed is saved when the page is changed under it', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    const at = await point(page, '2026-11-06', 14 * 60);
    await page.mouse.click(at.x, at.y);
    await page.locator('.cal-compose-input').fill('Left in a hurry');
    await page.evaluate(() => { location.hash = '#/boards'; document.querySelector('#app').innerHTML = ''; });
    await expect.poll(() => page.evaluate(() => window.db.tasks.some(t => t.title === 'Left in a hurry'))).toBe(true);
    await settled(page);
    expect(await page.evaluate(() => window.calls.filter(c => c.method === 'POST').length)).toBe(1);
    expect(await page.evaluate(() => Boolean(cal.compose))).toBe(false);
  });
});

test('a press interrupted by the window, a cancel, another pointer or a release elsewhere never leaves the calendar stuck', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    const grip = await page.locator('.cal-item[data-id="task-study"] .cal-grip').boundingBox();
    await page.mouse.move(grip.x + grip.width / 2, grip.y + 3);
    await page.mouse.down();
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await page.mouse.up();
    await expect(page.locator('#cal-side.peek #cal-peek-title')).toHaveValue('Study group');
    await page.evaluate(() => calClosePeek());

    const head = await page.locator('.cal-dayhead').first().boundingBox();
    await page.mouse.move(head.x + 10, head.y + 10);
    await page.mouse.down();
    await page.evaluate(() => { window.db.tasks.find(t => t.id === 'task-lab').title = 'Renamed lab'; return loadSchedule(); });
    await expect(page.locator('.cal-item', { hasText: 'Renamed lab' })).toHaveCount(0);
    await page.mouse.move(5, 5);
    await page.mouse.up();
    await expect(page.locator('.cal-item', { hasText: 'Renamed lab' })).toHaveCount(1);

    const fire = (type, id, more = {}) => page.evaluate(([type, id, more]) => document.querySelector('.cal-dayhead').dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, buttons: 1, isPrimary: true, pointerId: id, pointerType: 'touch', ...more })), [type, id, more]);
    const stuck = () => page.evaluate(() => Boolean(cal.drag || cal.redraw));
    await fire('pointerdown', 81);
    await fire('pointercancel', 81);
    expect(await stuck()).toBe(false);
    await fire('pointerdown', 82);
    await fire('pointermove', 82, { clientX: 40, clientY: 40 });
    expect(await stuck()).toBe(false);

    const study = await page.locator('.cal-item[data-id="task-study"] .cal-open').boundingBox();
    await page.mouse.move(study.x + 50, study.y + 30);
    await page.mouse.down();
    await page.mouse.move(study.x + 50, study.y + 60, { steps: 4 });
    await fire('pointerdown', 83);
    expect(await page.evaluate(() => cal.drag?.live)).toBe(true);
    await page.mouse.up();
    await settled(page);
    expect(await patches(page, 'task-study')).toHaveLength(1);
    expect(await stuck()).toBe(false);
  });
});

test('an event with a meeting link shows Join with that link, in its peek and its menu, unless it was declined', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    await page.evaluate(() => {
      const at = (d, h) => new Date(2026, 10, d, h).toISOString();
      window.db.events.push(
        { id: 'e-meet', title: 'Design sync', start: at(5, 9), end: at(5, 10), all_day: false, calendar: 'Work', context: 'Agenda https://example.com/doc and https://meet.google.com/abc-defg-hij', location: '' },
        { id: 'e-nolink', title: 'Walk', start: at(5, 15), end: at(5, 16), all_day: false, calendar: 'Work', context: '', location: 'Campus' },
        { id: 'e-no', title: 'Skipped call', start: at(6, 9), end: at(6, 10), all_day: false, calendar: 'Work', context: '', location: 'https://us02web.zoom.us/j/1', reply: 'declined' }
      );
    });
    await page.evaluate(() => loadSchedule());
    const menu = page.locator('.popup-menu');
    await page.locator('.cal-item[data-id="e-meet"]').click({ button: 'right' });
    expect(await menu.locator('[role^="menuitem"]').allTextContents()).toEqual(['Details', 'Join meeting', 'Record this event']);
    await page.keyboard.press('Escape');
    await page.locator('.cal-item[data-id="e-meet"]').click();
    const join = page.locator('#cal-side.peek a.btn', { hasText: 'Join' });
    await expect(join).toHaveAttribute('href', 'https://meet.google.com/abc-defg-hij');
    await expect(join).toHaveAttribute('target', '_blank');
    await page.locator('.cal-item[data-id="e-nolink"]').click();
    await expect(page.locator('#cal-side.peek .cal-peek-title')).toHaveText('Walk');
    await expect(page.locator('#cal-side.peek a.btn')).toHaveCount(0);
    await page.locator('.cal-item[data-id="e-no"]').click();
    await expect(page.locator('#cal-side.peek .cal-peek-title')).toHaveText('Skipped call');
    await expect(page.locator('#cal-side.peek a.btn')).toHaveCount(0);
  });
});

test('two overlapping busy items are both marked and the peek names the other, while free and declined ones do not count', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    await page.locator('[data-action="cal-view"][data-view="day"]').click();
    await settled(page);
    await page.evaluate(() => {
      const at = (h, m = 0) => new Date(2026, 10, 3, h, m).toISOString();
      window.db.events.push(
        { id: 'e-stand', title: 'Standup', start: at(8), end: at(8, 30), all_day: false, calendar: 'Work', context: '' },
        { id: 'e-sync', title: 'Sync', start: at(8, 15), end: at(9), all_day: false, calendar: 'Work', context: '' },
        { id: 'e-lunch', title: 'Lunch', start: at(15), end: at(16), all_day: false, calendar: 'Work', context: '' },
        { id: 'e-focus', title: 'Focus block', start: at(15), end: at(16), all_day: false, calendar: 'Work', context: '', free: true },
        { id: 'e-skip', title: 'Skipped call', start: at(15), end: at(16), all_day: false, calendar: 'Work', context: '', reply: 'declined' }
      );
    });
    await page.evaluate(() => loadSchedule());
    const stand = page.locator('.cal-item[data-id="e-stand"]');
    await expect(stand).toHaveClass(/overlap/);
    await expect(page.locator('.cal-item[data-id="e-sync"]')).toHaveClass(/overlap/);
    for (const id of ['e-lunch', 'e-focus', 'e-skip']) await expect(page.locator(`.cal-item[data-id="${id}"]`)).not.toHaveClass(/overlap/);
    await expect(stand.locator('.cal-overlap-mark')).toHaveAttribute('aria-hidden', 'true');
    await expect(stand.locator('.cal-open')).toHaveAttribute('aria-label', /, overlaps another item$/);
    await stand.click();
    await expect(page.locator('#cal-side.peek')).toContainText(/Overlaps Sync 8:15\s*–\s*9:00\s*AM/);
    await page.locator('.cal-item[data-id="e-lunch"]').click();
    await expect(page.locator('#cal-side.peek .cal-peek-title')).toHaveText('Lunch');
    await expect(page.locator('#cal-side.peek')).not.toContainText('Overlaps');
  });
});

test('with a second time zone chosen the peeks of an event and a timed task show the span there, and nothing when it matches', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    const peek = page.locator('#cal-side.peek');
    const open = async (id, title) => {
      await page.locator(`.cal-item[data-id="${id}"]`).click();
      await expect(peek.locator('.cal-peek-title')).toHaveText(title);
    };
    await open('e-lecture', 'CS 241 lecture');
    await expect(peek).not.toContainText('London');
    await page.evaluate(() => localStorage.setItem('leo-second-zone', 'Europe/London'));
    await page.locator('.cal-item[data-id="task-study"]').click();
    await expect(peek.locator('#cal-peek-title')).toHaveValue('Study group');
    await expect(peek.locator('#cal-peek-extra')).toContainText(/9:00\s*–\s*10:00\s*PM London/);
    await open('e-lecture', 'CS 241 lecture');
    await expect(peek.locator('.cal-zone')).toHaveText(/^6:00\s*–\s*7:30\s*PM London$/);
    await page.evaluate(() => localStorage.setItem('leo-second-zone', 'America/Los_Angeles'));
    await page.locator('.cal-item[data-id="task-study"]').click();
    await expect(peek.locator('#cal-peek-title')).toHaveValue('Study group');
    await expect(peek.locator('#cal-peek-extra')).toBeEmpty();
    await open('e-lecture', 'CS 241 lecture');
    await expect(peek.locator('.cal-zone')).toHaveCount(0);
  }, { zone: 'America/Los_Angeles' });
});

test('Find a time lists the free slots of the next working days, circles the picked ones and copies them', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    await page.evaluate(() => {
      window.copied = [];
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.copied.push(text); } }, configurable: true });
      window.db.events.push({ id: 'e-full', title: 'Offsite', start: new Date(2026, 10, 4, 9).toISOString(), end: new Date(2026, 10, 4, 17).toISOString(), all_day: false, calendar: 'Work', context: '' });
    });
    await page.evaluate(() => loadSchedule());
    await page.getByRole('button', { name: 'Find a time' }).click();
    const sheet = page.locator('.sheet');
    await expect(sheet).toContainText('Mon–Fri');
    const days = sheet.locator('.find-day');
    await expect(days).toHaveCount(5);
    await expect(days.nth(0).locator('.source-label')).toHaveText('Tue, Nov 3');
    const chips = days.nth(0).locator('.slot-chip');
    expect(await chips.allTextContents().then(all => all.map(t => t.replace(/\s+/g, ' ')))).toEqual(['12:00 – 12:30 PM', '12:30 – 1:00 PM', '2:00 – 2:30 PM', '2:30 – 3:00 PM', '3:00 – 3:30 PM', '3:30 – 4:00 PM', '4:00 – 4:30 PM', '4:30 – 5:00 PM']);
    await expect(days.nth(1)).toContainText('No free time');
    await expect(days.nth(4).locator('.source-label')).toHaveText('Mon, Nov 9');
    await expect(sheet.locator('#find-copy')).toBeDisabled();
    await chips.nth(0).click();
    await chips.nth(2).click();
    await expect(chips.nth(0)).toHaveAttribute('aria-pressed', 'true');
    await expect(chips.nth(0).locator('.cal-ring')).toHaveCount(1);
    await expect(chips.nth(1)).toHaveAttribute('aria-pressed', 'false');
    await expect(sheet.locator('#find-count')).toHaveText('2 picked');
    await sheet.locator('#find-copy').click();
    await expect(page.locator('.toast')).toContainText('Copied');
    expect(await page.evaluate(() => window.copied.map(t => t.replace(/\s+/g, ' ')))).toEqual(['Tue, Nov 3: 12:00 – 12:30 PM, 2:00 – 2:30 PM']);
    await page.evaluate(() => localStorage.setItem('leo-second-zone', 'Europe/London'));
    await sheet.locator('#find-copy').click();
    expect(await page.evaluate(() => window.copied.at(-1).replace(/\s+/g, ' '))).toBe('Tue, Nov 3: 12:00 – 12:30 PM (8:00 – 8:30 PM London), 2:00 – 2:30 PM (10:00 – 10:30 PM London)');
    await chips.nth(0).click();
    await expect(chips.nth(0).locator('.cal-ring')).toHaveCount(0);
    await expect(sheet.locator('#find-count')).toHaveText('1 picked');
    await sheet.getByRole('radio', { name: '1 h' }).click();
    await expect(sheet.locator('#find-count')).toHaveText('0 picked');
    await expect(days.nth(0).locator('.slot-chip').first()).toHaveText(/^12\s*–\s*1\s*PM$/);
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
  }, { zone: 'America/Los_Angeles' });
});

test('a declined event is drawn muted and says so in its peek, and a free one is dashed', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    await page.evaluate(() => {
      const at = (d, h) => new Date(2026, 10, d, h).toISOString();
      window.db.events.push(
        { id: 'e-declined', title: 'Budget review', start: at(6, 15), end: at(6, 16), all_day: false, calendar: 'Work', context: '', reply: 'declined' },
        { id: 'e-free', title: 'Focus block', start: at(6, 9), end: at(6, 10), all_day: false, calendar: 'Work', context: '', free: true }
      );
    });
    await page.evaluate(() => loadSchedule());
    const declined = page.locator('.cal-item[data-id="e-declined"]');
    await expect(declined).toHaveClass(/declined/);
    await expect(page.locator('.cal-item[data-id="e-free"]')).toHaveClass(/free/);
    await expect(page.locator('.cal-item[data-id="e-lecture"]')).not.toHaveClass(/declined|free/);
    expect(await declined.locator('.cal-title').evaluate(el => getComputedStyle(el).textDecorationLine)).toBe('none');
    await declined.click({ button: 'right' });
    expect(await page.locator('.popup-menu [role^="menuitem"]').allTextContents()).toEqual(['Details']);
    await page.keyboard.press('Escape');
    await declined.click();
    await expect(page.locator('#cal-side.peek')).toContainText('You declined');
    await expect(page.locator('#cal-side.peek')).not.toContainText('Record this');
    await page.locator('.cal-item[data-id="e-free"]').click();
    await expect(page.locator('#cal-side.peek')).toContainText('Shown as free');
  });
});

test('the task tray filters by words, source, kind and time, says what is hidden, and keeps a saved view across a reload', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    const own = (id, title, kind, date) => ({ id, source: 'leo', title, description: '', kind, done: false, date, time: null, end: null, note: null, found: true, promoted: false });
    const fromNote = (id, title, kind, date, note) => ({ ...own(id, title, kind, date), source: 'note', note });
    await page.evaluate(async tasks => { window.db.tasks = tasks; await loadSchedule(); }, [
      own('t-rent', 'Pay rent', 'other', '2026-11-01'),
      fromNote('t-lecture', 'Review lecture notes', 'assignment', '2026-10-30', { id: 'n2', title: 'Chemistry' }),
      own('t-essay', 'Draft essay outline', 'assignment', null),
      fromNote('t-slides', 'Read slides', 'other', null, { id: 'n3', title: 'Physics' }),
    ]);
    const side = page.locator('#cal-side');
    const rows = () => side.locator('.cal-tray-row .cal-title').allTextContents();
    const field = name => side.locator(`[data-cal-filter="${name}"]`);
    const hidden = side.locator('.cal-hidden');
    const chip = side.locator('.views-chip');
    const open = async () => { await chip.click(); await expect(page.locator('.popup-menu')).toBeVisible(); };
    const item = name => page.getByRole('menuitem', { name }).or(page.getByRole('menuitemradio', { name }));
    expect(await rows()).toEqual(['Pay rent', 'Review lecture notes', 'Draft essay outline', 'Read slides']);
    await expect(hidden).toHaveCount(0);

    await field('from').selectOption('notes');
    expect(await rows()).toEqual(['Review lecture notes', 'Read slides']);
    await expect(hidden).toHaveText('2 tasks hidden by this view');
    await expect(side.locator('.cal-tray-list h2 .cal-count')).toHaveText(['1', '1']);
    await field('from').selectOption('own');
    expect(await rows()).toEqual(['Pay rent', 'Draft essay outline']);
    await field('from').selectOption('notes');
    await field('kind').selectOption('assignment');
    expect(await rows()).toEqual(['Review lecture notes']);
    await expect(hidden).toHaveText('3 tasks hidden by this view');
    await field('kind').selectOption('');
    await field('time').selectOption('none');
    expect(await rows()).toEqual(['Read slides']);
    await field('time').selectOption('earlier');
    expect(await rows()).toEqual(['Review lecture notes']);
    await field('time').selectOption('');
    await field('words').fill('SLIDES');
    expect(await rows()).toEqual(['Read slides']);
    await expect(field('words')).toBeFocused();
    await field('words').fill('');
    await field('kind').selectOption('assignment');
    expect(await rows()).toEqual(['Review lecture notes']);

    await open();
    await item('Save view…').click();
    await page.locator('#views-name').fill('Notes work');
    await page.locator('#views-yes').click();
    await expect(chip).toHaveText('Notes work');
    await expect(chip).toHaveClass(/\bon\b/);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('leo-views-tasks')))).toEqual([{ name: 'Notes work', words: '', from: 'notes', kind: 'assignment', time: '' }]);
    expect(await page.evaluate(() => localStorage.getItem('leo-view-tasks'))).toBe('Notes work');

    await page.evaluate(() => localStorage.setItem('leo-views-tasks', JSON.stringify([{ name: 'Notes work', words: '', from: 'notes', kind: 'assignment', time: '' }, { name: 'Old', words: '', from: 'notes', kind: 'retired', time: 'someday' }])));
    await open();
    await item('Old').click();
    await expect(field('kind')).toHaveValue('');
    await expect(field('time')).toHaveValue('');
    expect(await rows()).toEqual(['Review lecture notes', 'Read slides']);
    await expect(chip).toHaveText('Old');

    await page.reload();
    await expect(page.locator('.cal-item').first()).toBeVisible();
    await expect(chip).toHaveText('Old');
    await expect(field('from')).toHaveValue('notes');
    await expect(hidden).toHaveText('2 tasks hidden by this view');
    expect(await rows()).toEqual([]);
    await open();
    await item('Notes work').click();
    await expect(field('kind')).toHaveValue('assignment');
    await expect(chip).toHaveText('Notes work');
    await open();
    await item('All tasks').click();
    await expect(chip).toHaveText('Views');
    await expect(hidden).toHaveCount(0);
    expect(await rows()).toEqual(['Pay rent', 'Draft essay outline']);
    await field('words').fill('rent');
    expect(await rows()).toEqual(['Pay rent']);
    await expect(hidden).toHaveText('1 task hidden by this view');
  });
});

test('an event about to start shows last time\'s brief and records with the event filled in', async ({ browser }) => {
  await calendarFixture(browser, async page => {
    await page.evaluate(async () => {
      window.db.events.push({ id: 'e-cs163', series: 'cs163', title: 'CS163 lecture', start: new Date(2026, 10, 3, 11, 50).toISOString(), end: new Date(2026, 10, 3, 12, 50).toISOString(), all_day: false, calendar: 'School', context: '', location: 'https://zoom.us/j/1' });
      window.lastNote = { id: 'n-graphs', title: 'Graphs, week 6', updated_at: '2026-10-27T12:00:00Z', summary: 'We covered shortest paths.', questions: ['Why do negative edges break Dijkstra?'], open: ['Problem set 4', 'Read 24.3'], open_total: 2 };
      await showCalendar();
    });
    await settled(page);
    await page.locator('.cal-item[data-id="e-cs163"] .cal-open').click();
    const side = page.locator('#cal-side');
    await expect(side.locator('.cal-peek-title')).toHaveText('CS163 lecture');
    const brief = side.locator('.last-time');
    await expect(brief).toContainText('Last time');
    await expect(brief.locator('a')).toHaveAttribute('href', '#/n/n-graphs');
    await expect(brief).toContainText('We covered shortest paths.');
    await expect(brief).toContainText('You asked: Why do negative edges break Dijkstra?');
    await expect(brief).toContainText('Open: Problem set 4 and 1 more');
    await expect(side.getByRole('link', { name: 'Record this meeting' })).toHaveAttribute('href', '#/record?event=e-cs163&kind=call');
    expect(await page.evaluate(() => window.calls.filter(c => c.url === '/api/calendar/last').length)).toBe(1);
    if (process.env.LEO_SHOTS) {
      for (const scheme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme: scheme });
        await side.screenshot({ path: path.join(process.env.LEO_SHOTS, `brief-peek-${scheme}.png`) });
      }
    }
  });
});
