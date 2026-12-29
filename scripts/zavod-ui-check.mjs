/* global localStorage, window, document, navigator */
// Optional browser regression suite. Run with Playwright installed:
// node scripts/zavod-ui-check.mjs [chromium|webkit] [--screenshots]
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { baseline } from '../Zavod/store.js';

const root = new URL('../Zavod/', import.meta.url);
const origin = 'http://127.0.0.1:4173/';
const cableId = 'h07v-k--h05v-k';
const example = { cableId, section: 0.75, coreClass: 5, mode: 'dual', material: 'Padana', length: '15000', breakdowns: '' };
const workbook = (count = 9) => ({
  version: 1, cableId, section: 0.75, material: 'Padana', colorLength: '15000', journalLast: '126',
  drums: Array.from({ length: count }, (_, index) => ({
    ...example, id: 'demo-' + index, color: ['brown','yellow-green','blue','blue','blue','white','red','gray','black'][index % 9],
    ...(index === 0 ? { journalNumber: 126 } : {}),
    status: index === 0 ? 'done' : index === 1 ? 'active' : 'queued'
  }))
});
const shots = process.argv.includes('--screenshots');
const read = page => page.evaluate(() => JSON.parse(localStorage.getItem('zavod-workbook-v1')));
async function shot(page, name) {
  if (!shots) return;
  const path = fileURLToPath(new URL('test-results/zavod/' + name + '.png', new URL('../', import.meta.url)));
  await page.screenshot({ path });
}

async function checkLayout(page, label) {
  const problems = await page.evaluate(() => {
    const bad = [];
    const doc = document.documentElement;
    const area = document.querySelector('dialog[open]') || doc;
    if (doc.scrollWidth > doc.clientWidth + 1 || area.scrollWidth > area.clientWidth + 1) bad.push('horizontal overflow');
    for (const el of area.querySelectorAll('button,summary,input,textarea,select,.primary,label:has(input[type="checkbox"])')) {
      if (!el.getClientRects().length || (el.checkVisibility && !el.checkVisibility()) ||
          (el.parentElement?.closest('details:not([open])') && el.tagName !== 'SUMMARY') || el.matches('input[type="checkbox"],[disabled]')) continue;
      const { width, height } = el.getBoundingClientRect();
      const name = el.id || el.name || el.textContent.slice(0, 20);
      if (width < 43.9 || height < 43.9) bad.push(`${name} ${width}×${height}`);
      if (el.matches('input,textarea,select') && parseFloat(window.getComputedStyle(el).fontSize) < 16) bad.push('small ' + name);
    }
    return bad;
  });
  assert.deepEqual(problems, [], label);
}

async function checkContrast(page) {
  const ratios = await page.evaluate(() => {
    const style = window.getComputedStyle(document.documentElement);
    const luminance = name => {
      const hex = style.getPropertyValue('--' + name).trim().slice(1);
      const full = hex.length === 3 ? [...hex].map(c => c + c).join('') : hex;
      const [r, g, b] = full.match(/../g).map(x => parseInt(x, 16) / 255)
        .map(x => x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4);
      return r * .2126 + g * .7152 + b * .0722;
    };
    const compare = (fg, bg) => {
      const a = luminance(fg), b = luminance(bg);
      return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
    };
    return ['paper', 'panel', 'field', 'highlight'].flatMap(bg =>
      ['ink', 'muted', 'accent', 'danger'].map(fg => [fg + '/' + bg, compare(fg, bg), 4.5])
    ).concat([['button', compare('on-accent', 'accent'), 4.5], ['edge', compare('edge', 'field'), 3]]);
  });
  for (const [label, ratio, limit] of ratios) assert.ok(ratio >= limit, `${label} contrast ${ratio}`);
}

export async function newSheet(browser, width, height, { count, telegram, photo, dark, deviceScaleFactor = 1 } = {}) {
  const mobile = width < 600;
  const context = await browser.newContext({ viewport: { width, height }, locale: 'uk-UA', hasTouch: mobile,
    isMobile: mobile, deviceScaleFactor, serviceWorkers: 'block', colorScheme: dark ? 'dark' : 'light' });
  const page = await context.newPage();
  const errors = [], submitted = [];
  let approved = false;
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(6000);
  // A new isolated origin, local project files and canned API replies only.
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.href.startsWith(origin) && /^\/[a-z0-9.-]*$/i.test(url.pathname)) {
      return route.fulfill({ path: fileURLToPath(new URL(url.pathname.slice(1) || 'index.html', root)) });
    }
    if (url.hostname === 'telegram.org') return route.fulfill({ contentType: 'text/javascript', body: '' });
    if (url.pathname === '/reports') {
      const data = route.request().postDataJSON();
      submitted.push(data);
      return route.fulfill({json:{received:true,id:data.id}});
    }
    if (telegram && url.pathname === '/admin/reports') {
      if (route.request().method() === 'POST') approved = route.request().postDataJSON().decision === 'approve';
      const sample = {...example, id:'test-1', color:'blue', extruder1:25, extruder2:80, maxSpeed:160, optionId:cableId};
      return route.fulfill({json:{count:approved?0:1,reports:approved?[]:[{measurement:sample,journalNumber:127,submittedAt:new Date().toISOString()}]}});
    }
    const mock = {
      '/visit': {}, '/admin/auth': { username: 'demo' }, '/admin/measurements': { measurements: [] },
      '/photos/batch': { state: photo, rows: [{ ...example, colors: ['blue','brown'], lengthsText: '15', totalKm: '15', uncertain: true }] },
    };
    if (telegram && url.pathname === '/catalog') return route.fulfill({ json: baseline() });
    if (telegram && mock[url.pathname]) return route.fulfill({ json: mock[url.pathname] });
    return route.abort();
  });
  await context.addInitScript(({ state, telegram, photo }) => {
    if (!localStorage.getItem('zavod-workbook-v1')) localStorage.setItem('zavod-workbook-v1', JSON.stringify(state));
    if (telegram) window.Telegram = { WebApp: { initData: 'test', initDataUnsafe: { start_param: photo ? 'photo_' + 'a'.repeat(32) : '' },
      platform: 'ios', colorScheme: 'dark', safeAreaInset: { top: 24, bottom: 20 }, contentSafeAreaInset: { top: 10 },
      isVersionAtLeast() { return true; }, BackButton: { onClick(fn) { window.testBack = fn; }, show() {}, hide() {} },
      ready() {}, expand() {}, onEvent() {} } };
  }, { state: workbook(count), telegram, photo });
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#edit-working-speed', { state: 'attached' });
  const finish = async () => { assert.deepEqual(errors, []); await context.close(); };
  return { page, finish, submitted };
}

async function testViewport(browser, width, height) {
  const { page, finish, submitted } = await newSheet(browser, width, height);
  const mobile = width < 600;
  const click = selector => mobile ? page.tap(selector) : page.click(selector);
  const close = () => click('dialog[open] .close');
  await checkLayout(page, 'Setup ' + width);
  await checkContrast(page);
  if (width === 1366) {
    await page.focus('#toggle-extruder-2');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#source-details[open]');
    await page.keyboard.press('Escape');
    assert.ok(await page.locator('.instrument-bar [data-dialog]:focus').count());
  }
  const heightUsed = await page.evaluate(() => document.documentElement.scrollHeight);
  if (width === 390) assert.ok(heightUsed <= height, `${heightUsed}px setup`);
  await shot(page, 'line-' + width);
  const speed = await page.innerText('#edit-working-speed .readout');
  await click('#toggle-extruder-2');
  assert.equal(await page.getAttribute('#toggle-extruder-2','aria-pressed'), 'false');
  assert.equal(await page.innerText('#edit-working-speed .readout'), speed);
  assert.equal(await page.locator('#color-point .event-row').count(), 2);
  await click('#toggle-extruder-2');
  await click('#edit-working-speed');
  await page.fill('#working-speed-input','0');
  assert.ok(await page.isDisabled('#apply-working-speed'));
  await page.fill('#working-speed-input','120');
  await click('#apply-working-speed');
  assert.equal(await page.innerText('#edit-working-speed .readout'), '120');
  await click('#edit-working-speed'); await click('#reset-working-speed');
  await click('[data-setup="first-change"]');
  const before = await read(page);
  if (width === 390) {
    await page.setViewportSize({ width, height: 430 });
    await page.locator('#color-rpm-2').fill('80');
    await checkLayout(page, 'Trial with keyboard');
    await page.locator('#color-rpm-2').scrollIntoViewIfNeeded();
    const box = await page.locator('#color-rpm-2').boundingBox();
    assert.ok(box.y >= 0 && box.y + box.height <= 430);
    await page.setViewportSize({width,height});
  }
  await page.fill('#color-rpm-1','60');
  await checkLayout(page, 'Trial');
  await click('#color-run-form button[type="submit"]');
  assert.deepEqual(await read(page), before);
  await click('#tech-open'); await checkLayout(page,'Technology'); await close();
  await click('.instrument-bar [data-dialog]'); await checkLayout(page,'Sources'); await close();
  await page.selectOption('#cable', 'thread-bundle');
  assert.ok(await page.isHidden('#first-change'));
  await page.fill('#thread-final-diameter','1,6');
  await checkLayout(page,'Thread');
  await page.selectOption('#cable',{label:'Z-FLEX CLASSIC-OB · спільна карта'});
  await checkLayout(page,'Long name');
  await page.selectOption('#cable', cableId); await page.selectOption('#section', '0.75');
  await click('#open-plan');
  await checkLayout(page, 'Player ' + width);
  assert.equal(await page.locator('.drum-player .event-row').count(), 3);
  const original = await read(page);
  await page.fill('[data-restart-counter]', '14871');
  assert.equal((await page.innerText('[data-restart-target]')).replace(/\s/g,''), '15041');
  await click('[data-player="next"]'); await click('[data-player="previous"]');
  assert.equal(await page.inputValue('[data-restart-counter]'),'14871');
  assert.deepEqual(await read(page),original);
  await page.evaluate(() => {document.activeElement.blur(); window.scrollTo(0,0);});
  if (shots) await page.waitForSelector('#toast',{state:'hidden'});
  await shot(page,'plan-' + width);
  await click('.player-instructions summary');
  assert.ok(await page.isVisible('.player-instructions .steps'));
  await click('.player-instructions summary');
  await click('[data-player="info"]');
  await checkLayout(page,'Setup from plan');
  await click('#plan-control'); await checkLayout(page,'Control from setup'); await close();
  await click('#return-to-plan');
  assert.equal(await page.inputValue('[data-restart-counter]'),'14871');
  await click('[data-player="control"]');
  await checkLayout(page, 'Control');
  await page.fill('input[name="lot"]', 'DEMO');
  await click('.control-form .primary');
  assert.equal(await page.locator('.tech-history details').count(),1);
  await close();
  await click('#resource-open'); await click('[data-resource-panel="stock"] summary');
  await page.fill('[data-stock-field="piecesText"]', '3000');
  await checkLayout(page,'Resources'); await close();
  if (mobile) await click('button[data-pane="queue"]');
  await checkLayout(page,'Queue');
  await shot(page,'queue-' + width);
  await click('#dye-slots summary'); await checkLayout(page,'Dyes'); await click('#dye-slots summary');
  await click('[data-drum="demo-2"] [data-action="select"]');
  assert.deepEqual((await read(page)).drums, original.drums);
  await click('[data-player="edit"]');
  await page.fill('[data-field="breakdowns"]','5385;8459');
  await checkLayout(page,'Editor');
  assert.match(await page.innerText('#drum-editor [data-output]'), /150 × 100 м[\s\S]*\+159 м[\s\S]*15\s?159 м/);
  await close();
  for (const status of ['active','done','queued']) {
    await click('[data-player="cycle-status"]');
    assert.equal((await read(page)).drums[2].status,status);
    if (status === 'done') {
      await page.waitForSelector('#run-report[open]');
      await checkLayout(page, 'Completion');
      assert.equal(await page.inputValue('#report-form [name=maxSpeed]'),'');
      await click('#report-form .secondary');
      assert.equal(submitted.length,0);
      await click('[data-player=report]');
      await page.fill('#report-form [name=maxSpeed]', '160');
      await page.fill('#report-form [name=extruder1]', '28,5');
      await page.fill('#report-form [name=extruder2]', '81');
      await click('#report-form summary');
      await page.fill('#report-form [name=screenMetres]', '15850');
      await click('#report-form .primary');
      await page.waitForSelector('#run-report',{state:'hidden'});
      assert.equal(submitted[0].extruder1,28.5);
      assert.equal(submitted[0].screenMetres,15850);
      assert.equal(submitted[0].sikoraWire,null);
    }
  }
  if (mobile) await click('button[data-pane="queue"]');
  const handle = page.locator('[data-drum="demo-2"] [data-drag-handle]');
  await handle.press('ArrowUp');
  assert.equal((await read(page)).drums[1].id,'demo-2');
  await handle.press('ArrowDown');
  assert.equal((await read(page)).drums[2].id,'demo-2');
  const from = await handle.boundingBox();
  const to = await page.locator('[data-drum="demo-3"]').boundingBox();
  const start = { x: from.x + 16, y: from.y + 18 };
  const end = { x: from.x + 16, y: to.y + to.height * .8 };
  if (mobile && browser.browserType().name() === 'chromium') {
    const touch = await page.context().newCDPSession(page);
    const send = (type, ...touchPoints) => touch.send('Input.dispatchTouchEvent', { type, touchPoints });
    await send('touchStart',start);
    for (let i = 1; i <= 6; i++) {
      await send('touchMove',{ x:start.x, y:start.y + (end.y - start.y) * i / 6 });
    }
    await page.waitForSelector('.drop-after');
    // Pause at the insertion line before lifting, avoiding a synthetic fling.
    await page.waitForTimeout(180);
    await send('touchEnd');
    await page.waitForSelector('.drag-preview', {state:'detached'});
    await page.waitForSelector('#drums .queue-card:nth-child(4)[data-drum="demo-2"]');
    await touch.detach();
  } else {
    await page.mouse.move(start.x,start.y); await page.mouse.down(); await page.mouse.move(end.x,end.y,{steps:8});
    await page.waitForSelector('.drop-after'); await page.mouse.up();
  }
  assert.equal((await read(page)).drums[3].id,'demo-2');
  await click('#prepare-plan');
  await page.waitForSelector('#job-builder[open]');
  assert.ok(await page.isHidden('.plan-work'));
  await page.fill('[data-job-field="lengthsText"]','2*15');
  await click('[data-job-color="black"]');
  await click('[data-job-field="marking"]');
  await click('[data-job-field="idealColor"]');
  await checkLayout(page,'Preparation');
  await click('#add-job'); assert.equal(await page.locator('.job-card').count(),2);
  page.once('dialog', d => d.accept());
  await page.locator('[data-job-action="remove"]').last().click();
  await click('#generate-plan');
  assert.ok(await page.isVisible('#drum-player'), await page.textContent('#job-message'));
  assert.ok(await page.isHidden('#jobs'));
  await click('[data-dialog="plan-menu"]'); await click('[data-dialog="splice-planner"]:visible');
  await page.fill('#splice-length','15000'); await page.fill('#splice-breakdowns','5385,8459');
  assert.equal(await page.innerText('#splice-label'),'(5380+3070+6550)');
  await checkLayout(page,'Splice'); await close();
  await finish();
  console.log(`${width}×${height} · setup ${heightUsed}px · passed`);
}

async function testExtras(browser) {
  const { page, finish } = await newSheet(browser, 1440, 900, {count: 120, dark:true});
  await checkContrast(page);
  await shot(page,'line-dark');
  await page.click('#open-plan');
  await shot(page,'plan-dark');
  assert.equal(await page.locator('#drums .queue-card').count(),120);
  await page.locator('[data-drum="demo-119"] .drum-summary').click();
  assert.match(await page.innerText('.player-top'),/120 \/ 120/);
  await checkLayout(page,'Long queue');
  await page.evaluate(() => {
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async text => { window.copied = text; }}});
    window.print = () => {
      window.dispatchEvent(new window.Event('beforeprint'));
      window.printed = document.querySelectorAll('#print-drums article').length;
      window.dispatchEvent(new window.Event('afterprint'));
    };
  });
  const menu = async id => { await page.click('[data-dialog="plan-menu"]'); await page.click('#'+id); };
  await menu('copy-plan');
  assert.match(await page.evaluate(() => window.copied),/Барабан 120/);
  await menu('print-plan');
  assert.equal(await page.evaluate(() => window.printed),120);
  assert.equal(await page.locator('#print-drums article').count(),0);
  page.once('dialog', d => d.dismiss()); await menu('clear-plan');
  assert.equal((await read(page)).drums.length,120);
  page.once('dialog', d => d.accept()); await menu('clear-plan');
  await page.waitForSelector('.empty-queue');
  await checkLayout(page, 'Empty');
  await page.click('[data-undo-clear]');
  assert.equal((await read(page)).drums.length,120);
  await menu('restore-plan-order');
  await finish();
  console.log('Long queue, clipboard, print, clear, undo passed');
}

async function testTelegram(browser, photo) {
  const {page,finish} = await newSheet(browser,390,844,{telegram:true, photo, count:0});
  await page.waitForSelector('#photo-import[open]');
  assert.equal(await page.getAttribute('html','data-telegram-theme'), 'dark');
  await checkContrast(page);
  assert.equal(await page.evaluate(() => window.getComputedStyle(document.body).paddingBottom),'20px');
  assert.equal(await page.evaluate(() => window.getComputedStyle(document.body).paddingTop),'34px');
  if (photo === 'pending') {
    await page.waitForSelector('#photo-progress:visible');
    await checkLayout(page, 'Photo loading');
  } else if (photo === 'failed') {
    await page.waitForSelector('#photo-message:text("Не вдалося")');
    assert.equal((await read(page)).drums.length,0);
    await page.tap('#job-builder > summary');
    await page.waitForSelector('.empty-queue');
    await checkLayout(page,'Empty mobile plan');
    await page.tap('#add-drum');
    await checkLayout(page,'New drum');
    await page.fill('[data-field="length"]','8200');
    await page.tap('#drum-dialog .close');
    assert.equal((await read(page)).drums[0].length, '8200');
    assert.equal(await page.locator('#drums .queue-card').count(),1);
    await checkLayout(page, 'Single drum');
  } else {
    await page.waitForSelector('[data-photo-row]');
    await checkLayout(page,'Photo review');
    await page.tap('#photo-apply');
    assert.equal((await read(page)).drums.length,0);
    await page.tap('#photo-clear'); await page.tap('#photo-undo');
    await page.tap('[data-photo-reviewed]'); await page.tap('#photo-apply');
    await page.waitForSelector('#drum-player');
    assert.equal((await read(page)).drums.length,2);
    await checkLayout(page,'Imported plan');
    await page.tap('button[data-pane="queue"]');
    await page.tap('#prepare-plan');
    await page.tap('[data-dialog="resources-dialog"]:visible');
    await page.evaluate(() => window.testBack());
    assert.ok(await page.isHidden('#resources-dialog'));
    assert.ok(await page.isVisible('#jobs'));
    await page.evaluate(() => window.testBack());
    assert.ok(await page.isVisible('#drums'));
    await page.evaluate(() => window.testBack());
    assert.ok(await page.isVisible('#drum-player'));
    await page.tap('#view-plan .back');
    await page.tap('[data-dialog="setup-menu"]'); await page.tap('[data-view="table"]');
    await page.tap('[data-record]'); await checkLayout(page,'Record');
    await page.tap('#record-dialog .close');
    await page.tap('#view-table .back');
    await page.tap('[data-dialog="setup-menu"]'); await page.tap('[data-view="admin"]');
    await page.waitForSelector('#measurement-form'); await checkLayout(page,'Admin');
    await page.tap('#show-journal'); await page.waitForSelector('#journal-list .card');
    await page.waitForSelector('[data-review=approve]');
    await checkLayout(page,'Pending reports');
    await page.tap('[data-review=approve]');
    await page.waitForSelector('#run-review p:text("Нових замірів")');
  }
  await finish();
  console.log('Telegram · ' + photo + ' passed');
}

export async function verifyZavod(browser) {
  for (const [width,height] of [[390,844],[360,800],[430,932],[1366,768],[1440,900]]) {
    await testViewport(browser, width, height);
  }
  await testExtras(browser);
  await testTelegram(browser, 'ready');
  await testTelegram(browser, 'failed');
  await testTelegram(browser, 'pending');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const playwright = createRequire(import.meta.url)('playwright');
  const engine = process.argv.includes('webkit') ? 'webkit' : 'chromium';
  const browser = await playwright[engine].launch();
  try { await verifyZavod(browser); }
  finally { await browser.close(); }
}
