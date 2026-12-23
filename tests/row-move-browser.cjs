// アプリを別の大項目へ移す操作を、マウスと指、本人が使う画面の大きさで確かめる。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium, webkit} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const origin = 'https://fixture.invalid';
const root = path.resolve(__dirname, '..');
const shots = process.env.SCREENSHOT_DIR;
const GROUPS = ['study', 'library', 'other', 'monitor', 'layer-c', 'stopped'];

(async () => {
  for (const [engineName, engine, options] of [
    ['Chrome', chromium, process.env.DIRECTORY_CHROME ? {executablePath: process.env.DIRECTORY_CHROME} : {}],
    ['WebKit', webkit, {}],
  ]) {
    const browser = await engine.launch(options);
    try {
      for (const [width, height, touch] of [[393, 852, true], [852, 393, true], [1032, 1376, true], [1376, 1032, true], [1440, 900, false]]) {
        const label = `${engineName} ${width}×${height}`;
        const context = await browser.newContext({viewport: {width, height}, hasTouch: touch, isMobile: touch, serviceWorkers: 'block'});
        await context.route('**/*', route => {
          const url = new URL(route.request().url());
          const file = path.join(root, url.pathname.slice(1));
          if (url.origin !== origin || !/^\/[\w.-]+$/.test(url.pathname) || !fs.existsSync(file)) return route.abort();
          return route.fulfill({path: file, contentType: file.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/javascript'});
        });
        const page = await context.newPage();
        const errors = [], popups = [];
        page.on('pageerror', error => errors.push(error.message));
        page.on('popup', popup => popups.push(popup.url()));
        await page.goto(origin + '/webui-apps.html');
        const home = page.url();
        const cdp = touch && engineName === 'Chrome' ? await context.newCDPSession(page) : null;

        const names = () => page.evaluate(groups => Object.fromEntries(groups.map(group =>
          [group, [...document.querySelectorAll(`[data-order-group="${group}"] tr.app-card .service-link`)].map(link => link.textContent.trim())])), GROUPS);
        const counts = () => page.evaluate(() => [...document.querySelectorAll('.app-group .group-count')].map(el => parseInt(el.textContent, 10)));
        const chips = () => page.evaluate(() => [...document.querySelectorAll('#group-chips .chip-count')].map(el => Number(el.textContent)));
        const opened = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.app-group')].map(group => [group.dataset.group, group.open])));
        const status = () => page.locator('#order-status').textContent();
        const frames = count => page.evaluate(count => new Promise(done => { const next = () => count-- ? requestAnimationFrame(next) : done(); next(); }), count);
        const holding = () => page.evaluate(() => document.querySelector('.drag-placeholder')?.parentElement.dataset.orderGroup);

        // つかむ → 行き先まで運ぶ（画面の外なら端で待つ）→ 離す。行き先は {group, name} のカードか、{group} の見出しや空の場所。
        const carry = async (name, to, {cancel = false, shot = ''} = {}) => {
          await page.evaluate(name => {
            const link = [...document.querySelectorAll('tr.app-card .service-link')].find(el => el.textContent.trim() === name);
            document.querySelectorAll('[data-carry]').forEach(el => delete el.dataset.carry);
            link.dataset.carry = '1';
            link.scrollIntoView({block: 'center', behavior: 'instant'});
          }, name);
          await frames(2);
          const box = await page.locator('[data-carry]').boundingBox();
          let x = box.x + Math.min(20, box.width / 2), y = box.y + box.height / 2;
          const send = async (type, px, py) => {
            if (!touch) return type === 'down' ? (await page.mouse.move(px, py), page.mouse.down()) : type === 'move' ? page.mouse.move(px, py) : page.mouse.up();
            if (cdp) return cdp.send('Input.dispatchTouchEvent', {
              type: {down: 'touchStart', move: 'touchMove', up: 'touchEnd'}[type], touchPoints: type === 'up' ? [] : [{x: px, y: py}]});
            // WebKit では実際の指の移動を送れないため、同じ Pointer Events で確かめる。
            return page.evaluate(({type, px, py}) => document.querySelector('[data-carry]').dispatchEvent(new PointerEvent('pointer' + type, {
              bubbles: true, cancelable: true, pointerId: 9, pointerType: 'touch', isPrimary: true, button: type === 'move' ? -1 : 0, clientX: px, clientY: py})), {type, px, py});
          };
          const glide = async (tx, ty) => {
            const [sx, sy] = [x, y];
            for (let i = 1; i <= 6; i++) { x = sx + (tx - sx) * i / 6; y = sy + (ty - sy) * i / 6; await send('move', x, y); await frames(1); }
          };
          const goal = () => page.evaluate(({group, name}) => {
            const box = document.querySelector(`.app-group[data-group="${group}"]`);
            const body = box.querySelector('tbody'), summary = box.querySelector('summary');
            const card = name && [...body.querySelectorAll('.service-link')].find(el => el.textContent.trim() === name).closest('tr');
            const at = (card || (box.open ? body : summary)).getBoundingClientRect();
            return {x: at.left + Math.min(at.width / 2, 120), y: at.top + Math.min(at.height / 2, 40), top: document.querySelector('.theme-bar').getBoundingClientRect().bottom, bottom: innerHeight};
          }, to);

          // 行き先（閉じているときは見出し）が指の下にある。
          const under = () => page.evaluate(({group, x, y}) => {
            const ph = document.querySelector('.drag-placeholder'), box = ph.closest('.app-group');
            const at = (box.open ? ph : box.querySelector('summary')).getBoundingClientRect();
            return box.dataset.group === group && y >= at.top - 20 && y <= at.bottom + 20 && x >= at.left - 20 && x <= at.right + 20;
          }, {group: to.group, x, y});

          await send('down', x, y);
          await glide(x + 9, y);
          assert.equal(await page.locator('.drag-placeholder').count(), 1, `${label}: ${name} をつかめない`);
          let reached = false;
          for (let i = 0; i < 400 && !reached; i++) {
            const at = await goal();
            // 端から離れた場所に見えたら、そこへ動かす。端のスクロールでずれた分は、もう一度合わせる。
            const low = at.y < at.top + 75, high = at.y > at.bottom - 75;
            if (!low && !high) { await glide(at.x, at.y); await frames(3); reached = await under(); }
            else if (low && y !== at.top + 8) await glide(at.x, at.top + 8);
            else if (high && y !== at.bottom - 8) await glide(at.x, at.bottom - 8);
            else await frames(2);
          }
          assert(reached, `${label}: ${name} が ${to.group} に届かない（${await holding()}）`);
          // 指を止めている間は、行き先が揺れない。
          const place = () => page.evaluate(() => { const ph = document.querySelector('.drag-placeholder'); return ph.parentElement.dataset.orderGroup + ':' + [...ph.parentElement.children].indexOf(ph) + ':' + Math.round(scrollY); });
          const still = await place();
          await frames(20);
          assert.equal(await place(), still, `${label}: 行き先が揺れた`);
          const held = await page.locator('.row-dragging').boundingBox();
          assert(y >= held.y - 6 && y <= held.y + held.height + 6, `${label}: カードが指から離れた`);
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), true, `${label}: 横にはみ出した`);
          if (shots && shot) await page.screenshot({path: path.join(shots, `${engineName}-${width}-${shot}.png`)});
          if (cancel) await page.keyboard.press('Escape');
          await send('up', x, y);
          await frames(3);
          assert.deepEqual(await page.evaluate(() => [document.querySelectorAll('.drag-placeholder, .row-dragging, .drop-target').length,
            document.documentElement.classList.contains('ordering'), [...document.querySelectorAll('tbody')].filter(el => el.style.minHeight).length]), [0, false, 0], label);
          if (!cancel && (await opened())[to.group]) {
            // 離した後もカードが指の下に残り、フォーカスも付いてくる。
            const landed = await page.locator('tr:has([data-carry])').boundingBox();
            // ページの一番下では、短くなった分だけ下がることがある。
            const atEnd = await page.evaluate(() => scrollY + innerHeight >= document.documentElement.scrollHeight - 2);
            assert(y >= landed.y - (atEnd ? landed.height : 22) && y <= landed.y + landed.height + 22, `${label}: 離したカードが飛んだ (${y}, ${JSON.stringify(landed)})`);
            assert.equal(await page.evaluate(() => document.activeElement.dataset.carry), '1');
          }
        };

        const start = await names();
        const doors = await opened();
        assert.deepEqual(await counts(), [3, 8, 13, 3, 3, 0]);

        // 開いている大項目の途中へ。
        const [first] = start.study;
        await carry(first, {group: 'library', name: start.library[2]}, {shot: 'move-open'});
        let now = await names();
        assert.deepEqual(now.study, start.study.slice(1), label);
        assert.deepEqual(now.library.filter(name => name !== first), start.library, label);
        assert(now.library.indexOf(first) > 0 && now.library.indexOf(first) < start.library.length, `${label}: ${now.library}`);
        assert.equal(await status(), `「${first}」を「本棚」へ移しました。`);
        assert.deepEqual(await counts(), [2, 9, 13, 3, 3, 0]);
        assert.deepEqual(await chips(), [30, 2, 9, 13, 3, 3]);

        // 閉じている大項目の見出しへ。閉じたまま、一番後ろに入る。
        const [watch, ...rest] = start.monitor;
        await carry(watch, {group: 'layer-c'}, {shot: 'move-closed'});
        now = await names();
        assert.deepEqual(now.monitor, rest, label);
        assert.deepEqual(now['layer-c'], [...start['layer-c'], watch], label);
        assert.deepEqual(await opened(), doors);

        // 読み込み直しても、行き先・順序・件数・開閉が残る。
        const saved = now;
        await page.reload();
        assert.deepEqual(await names(), saved, label);
        assert.deepEqual(await counts(), [2, 9, 13, 2, 4, 0]);
        assert.deepEqual(await chips(), [30, 2, 9, 13, 2, 4]);
        assert.deepEqual(await opened(), doors);

        // 空にした大項目へ戻す。
        for (const name of rest) await carry(name, {group: 'other', name: start.other.at(-1)});
        assert.deepEqual((await names()).monitor, []);
        assert.equal(await page.locator('.app-group[data-group="monitor"]').isVisible(), true);
        await carry(rest[0], {group: 'monitor'}, {shot: 'move-empty'});
        assert.deepEqual((await names()).monitor, [rest[0]], label);

        // 途中でやめると、行き先に入っていても元のまま。
        const before = await names();
        await carry(start.other[0], {group: 'library', name: start.library[0]}, {cancel: true});
        assert.deepEqual(await names(), before, label);
        assert.equal(await status(), '移動を取り消しました。');

        // 閉じていて空の「停止中」へ入れ、そこから一番上の教材へ。画面の端で待つと、離れた大項目まで届く。
        const far = start.other[1];
        await carry(far, {group: 'stopped'});
        assert.deepEqual((await names()).stopped, [far], label);
        await page.locator('.app-group[data-group="stopped"] > summary').evaluate(el => el.click());
        await carry(far, {group: 'study', name: start.study[1]}, {shot: 'move-far'});
        assert((await names()).study.includes(far), label);
        assert.deepEqual((await names()).stopped, [], label);
        await page.locator('.app-group[data-group="stopped"] > summary').evaluate(el => el.click());

        // 移した先でも、詳細の開閉・リンク・同じ大項目の中の並べ替えが動く。
        const row = page.locator('tr.app-card').filter({has: page.locator('.service-link', {hasText: first})}).first();
        await row.locator('.desc-switch').evaluate(el => el.click());
        assert.equal(await row.locator('.desc-text').isVisible(), true);
        await row.locator('.desc-switch').evaluate(el => el.click());
        assert.equal(await row.locator('.desc-text').isVisible(), false);
        assert.equal(page.url(), home, `${label}: ドラッグでリンクが開いた`);
        assert.deepEqual(popups, []);
        await page.waitForTimeout(150);
        const link = row.locator('.service-link').first();
        await link.evaluate(el => { window.clicked = 0; el.addEventListener('click', event => { event.preventDefault(); window.clicked++; }); });
        if (touch) await link.tap(); else await link.click();
        assert.equal(await page.evaluate(() => window.clicked), 1, `${label}: リンクが押せない`);
        const inside = (await names()).other;
        await carry(inside[0], {group: 'other', name: inside[3]});
        assert.equal(await status(), '順序を保存しました。');
        assert.notDeepEqual((await names()).other, inside);
        assert.deepEqual([...(await names()).other].sort(), [...inside].sort());

        // 初期順に戻すと、全部のアプリが元の大項目へ戻る。
        await page.locator('#reset-order').evaluate(button => button.click());
        assert.deepEqual(await names(), start, label);
        assert.deepEqual(await counts(), [3, 8, 13, 3, 3, 0]);
        await page.reload();
        assert.deepEqual(await names(), start, label);
        assert.equal(await page.locator('#reset-order').isDisabled(), true);
        assert.deepEqual(errors, []);
        console.log(`PASS ${label} move apps between groups`);
        await context.close();
      }
    } finally {
      await browser.close();
    }
  }
})().catch(error => { console.error(error); process.exit(1); });
