// 大項目の並べ替えを、マウス・指・キーボードと、本人が使う画面の大きさで確かめる。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium, webkit} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const origin = 'https://fixture.invalid';
const root = path.resolve(__dirname, '..');
const initial = ['study', 'library', 'other', 'monitor', 'layer-c'];
const shots = process.env.SCREENSHOT_DIR;

(async () => {
  for (const [name, engine, options] of [
    ['Chrome', chromium, process.env.DIRECTORY_CHROME ? {executablePath: process.env.DIRECTORY_CHROME} : {}],
    ['WebKit', webkit, {}],
  ]) {
    const browser = await engine.launch(options);
    try {
      for (const [width, height, touch] of [[393, 852, true], [852, 393, true], [1032, 1376, true], [1376, 1032, true], [1440, 900, false]]) {
        const context = await browser.newContext({viewport: {width, height}, hasTouch: touch, isMobile: touch, serviceWorkers: 'block'});
        await context.route('**/*', route => {
          const url = new URL(route.request().url());
          const file = path.join(root, url.pathname.slice(1));
          if (url.origin !== origin || !/^\/[\w.-]+$/.test(url.pathname) || !fs.existsSync(file)) return route.abort();
          return route.fulfill({path: file, contentType: file.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/javascript'});
        });
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(origin + '/webui-apps.html');
        const label = `${name} ${width}×${height}`;
        const order = () => page.locator('.app-group:not([data-fixed])').evaluateAll(groups => groups.map(group => group.dataset.group));
        const chipOrder = () => page.locator('#group-chips .chip').evaluateAll(chips => chips.slice(1).map(chip => chip.dataset.group));
        const opened = () => page.locator('.app-group').evaluateAll(groups => Object.fromEntries(groups.map(group => [group.dataset.group, group.open])));
        const heading = id => page.locator(`.app-group[data-group="${id}"] > summary`);
        const grip = id => heading(id).locator('.group-grip');
        const settled = () => page.waitForFunction(() => !document.querySelector('.group-placeholder') && !document.documentElement.classList.contains('group-ordering'));
        const reset = () => page.locator('#reset-order').evaluate(button => button.click());
        const move = async (id, onto, {input, from = 'grip', cancel = false}) => {
          await heading(id).evaluate(el => el.scrollIntoView({block: 'center', behavior: 'instant'}));
          const box = await (from === 'grip' ? grip(id) : heading(id)).boundingBox();
          const x = from === 'grip' ? box.x + box.width / 2 : box.x + 60;
          let y = box.y + box.height / 2;
          const send = async (type, py) => {
            if (input === 'mouse') return type === 'down' ? (await page.mouse.move(x, py), page.mouse.down()) : type === 'move' ? page.mouse.move(x, py) : page.mouse.up();
            if (name === 'Chrome') {
              move.cdp ||= new Map();
              if (!move.cdp.has(page)) move.cdp.set(page, await context.newCDPSession(page));
              return move.cdp.get(page).send('Input.dispatchTouchEvent', {
                type: {down: 'touchStart', move: 'touchMove', up: 'touchEnd'}[type], touchPoints: type === 'up' ? [] : [{x, y: py}]});
            }
            // WebKit では実際の指の移動を送れないため、同じ Pointer Events で確かめる。
            return page.evaluate(({type, x, y, id}) => {
              const target = document.querySelector(`.app-group[data-group="${id}"] .group-grip`);
              target.dispatchEvent(new PointerEvent('pointer' + type, {bubbles: true, cancelable: true, pointerId: 9, pointerType: 'touch', isPrimary: true, button: type === 'move' ? -1 : 0, clientX: x, clientY: y}));
            }, {type, x, y: py, id});
          };
          await send('down', y);
          const sign = initial.length && (await order()).indexOf(onto) > (await order()).indexOf(id) ? 1 : -1;
          await send('move', y += 8 * sign);
          await page.waitForSelector('.group-placeholder', {state: 'attached'});
          // つかんだ見出しは、縮めた直後も指の位置に残る。
          const held = await heading(id).boundingBox();
          assert(y >= held.y - 4 && y <= held.y + held.height + 4, `${label}: 見出しが指から離れた (${y}, ${held.y})`);
          if (shots && !cancel) await page.screenshot({path: path.join(shots, `${name}-${width}-drag-${id}.png`)});
          const target = await heading(onto).evaluate(el => { const group = el.parentElement; return group.offsetTop - document.querySelector('.group-placeholder').offsetTop; });
          const finalY = y + target;
          for (let i = 1; i <= 8; i++) { await send('move', y + (finalY - y) * i / 8); await page.waitForTimeout(20); }
          // 離す前に、ほかの見出しが場所を空けている。
          await page.waitForFunction(({onto, sign}) => {
            const items = [...document.querySelectorAll('.app-group:not(.group-dragging), .group-placeholder')];
            const at = items.findIndex(item => item.classList.contains('group-placeholder'));
            return items[at - sign]?.dataset.group === onto;
          }, {onto, sign}, {timeout: 5000});
          if (cancel) await page.keyboard.press('Escape');
          await send('up', finalY);
          await settled();
          if (!cancel) assert.equal(await page.locator('#order-status').textContent(), '大項目の順序を保存しました。', label);
        };

        // 並びと件数。見出しのつまみは指で押せる大きさがある。
        assert.deepEqual(await order(), initial);
        assert.deepEqual(await page.locator('.app-group > summary').evaluateAll(items => items.map(item => item.textContent.trim().replace(/\s+/g, ' '))),
          ['教材 3件', '本棚 8件', 'ツールアプリ 13件', 'モニタ 3件', '外部サイト 3件', '停止中 0件']);
        assert.deepEqual(await page.locator('[data-group="monitor"] .service-link').allTextContents(), ['AIタスクモニタ', 'AIエージェント稼働状況', 'M4 バックアップ状況']);
        for (const id of initial) { const box = await grip(id).boundingBox(); assert(box.width >= 44 && box.height >= 44); }
        const before = await opened();
        // つまみは、開いていても閉じていても常に見出しの左端（内側の余白 2px）にあり、開閉の印や分類名と重ならない。
        const gripLeft = () => page.locator('.app-group:not([data-fixed]) > summary').evaluateAll(items => items.map(item => {
          const range = document.createRange();
          range.selectNodeContents(item.firstChild);
          const box = item.getBoundingClientRect(), hold = item.querySelector('.group-grip').getBoundingClientRect(), dots = item.querySelector('.group-grip svg').getBoundingClientRect();
          return {left: dots.left - box.left, inside: hold.left >= 0, clear: range.getBoundingClientRect().left - hold.right >= 12, row: hold.bottom <= (item.parentElement.querySelector('.app-card')?.getBoundingClientRect().top || Infinity)};
        }));
        const checkGrips = async () => { for (const at of await gripLeft()) assert(Math.abs(at.left) <= 2.5 && at.inside && at.clear && (at.row || at.row === null), `${label}: ${JSON.stringify(at)}`); };
        await checkGrips();
        await page.locator('.app-group').evaluateAll(groups => groups.forEach(group => { group.dataset.was = group.open; group.open = !group.open; }));
        await checkGrips();
        await page.locator('.app-group').evaluateAll(groups => groups.forEach(group => { group.open = group.dataset.was === 'true'; }));
        if (shots) await page.screenshot({path: path.join(shots, `${name}-${width}.png`)});

        // つまみ: 下へ、上へ。開閉の状態は変えず、上部の分類も同じ順になる。
        const input = touch ? 'touch' : 'mouse';
        await move('study', 'other', {input});
        assert.deepEqual(await order(), ['library', 'other', 'study', 'monitor', 'layer-c'], label);
        assert.deepEqual(await chipOrder(), await order());
        assert.deepEqual(await opened(), before);
        await move('monitor', 'library', {input});
        assert.deepEqual(await order(), ['monitor', 'library', 'other', 'study', 'layer-c'], label);
        assert.deepEqual(await opened(), before);
        await page.reload();
        assert.deepEqual(await order(), ['monitor', 'library', 'other', 'study', 'layer-c']);
        assert.deepEqual(await chipOrder(), await order());

        // 途中でやめると元の並びへ戻る。
        await move('library', 'layer-c', {input, cancel: true});
        assert.deepEqual(await order(), ['monitor', 'library', 'other', 'study', 'layer-c']);

        // マウスなら見出しのどこでも動かせ、動かした後のクリックで閉じない。
        if (!touch) {
          await move('library', 'monitor', {input, from: 'heading'});
          assert.deepEqual(await order(), ['library', 'monitor', 'other', 'study', 'layer-c']);
          assert.deepEqual(await opened(), before);
          await page.mouse.click((await heading('library').boundingBox()).x + 60, (await heading('library').boundingBox()).y + 15);
          assert.equal((await opened()).library, false);
          await heading('library').click({position: {x: 60, y: 15}});
        } else if (name === 'Chrome') {
          // 指で見出しをなぞるとスクロールし、大項目は動かない。
          await page.evaluate(() => window.scrollTo(0, 0));
          const box = await heading('monitor').boundingBox();
          const cdp = await context.newCDPSession(page);
          await cdp.send('Input.synthesizeScrollGesture', {x: box.x + 60, y: box.y + box.height / 2, yDistance: -60, speed: 400});
          assert(await page.evaluate(() => scrollY) > 0);
          assert.deepEqual(await order(), ['monitor', 'library', 'other', 'study', 'layer-c']);
        }

        // キーボード: 大項目と行の並べ替えは互いに影響しない。
        await reset();
        assert.deepEqual(await order(), initial);
        assert.equal(await page.locator('#reset-order').isDisabled(), true);
        const rowsBefore = await page.locator('[data-group="library"] .service-link').allTextContents();
        await heading('library').focus();
        await page.keyboard.press('Alt+ArrowUp');
        assert.deepEqual(await order(), ['library', 'study', 'other', 'monitor', 'layer-c']);
        assert.equal(await heading('library').evaluate(el => el === document.activeElement), true);
        assert.equal(await page.locator('#reset-order').isDisabled(), false);
        assert.deepEqual(await page.locator('[data-group="library"] .service-link').allTextContents(), rowsBefore);
        await page.locator('[data-group="library"] .service-link').first().focus();
        await page.keyboard.press('Alt+ArrowDown');
        assert.deepEqual(await order(), ['library', 'study', 'other', 'monitor', 'layer-c']);
        assert.equal((await page.locator('[data-group="library"] .service-link').allTextContents())[1], rowsBefore[0]);
        await reset();

        // 絞り込み中は動かさない。
        await page.locator('#group-chips .chip[data-group="library"]').click();
        await heading('library').focus();
        await page.keyboard.press('Alt+ArrowDown');
        assert.deepEqual(await order(), initial);
        await page.locator('#group-chips .chip[data-group="all"]').click();

        // 前の版で保存した行の順序を、分かれたグループが引き継ぐ。元の保存値は変えない。
        const ids = await page.locator('[data-group="other"] .app-card, [data-group="monitor"] .app-card').evaluateAll(rows => rows.map(row => row.dataset.orderId));
        const tools = await page.locator('[data-group="other"] .service-link').allTextContents();
        const oldOrder = ids.filter(id => !id.includes('webterm')).reverse();
        await page.evaluate(saved => {
          localStorage.clear();
          localStorage.setItem('webui.row-order.v2.other-a', saved);
        }, JSON.stringify(oldOrder));
        await page.reload();
        assert.deepEqual(await page.locator('[data-group="monitor"] .service-link').allTextContents(), ['M4 バックアップ状況', 'AIエージェント稼働状況', 'AIタスクモニタ']);
        assert.deepEqual(await page.locator('[data-group="other"] .service-link').allTextContents(), [...tools.filter(tool => tool !== 'hubterm').reverse(), 'hubterm']);
        await page.locator('[data-group="other"] .service-link').first().focus();
        await page.keyboard.press('Alt+ArrowDown');
        await page.reload();
        assert.deepEqual(await page.locator('[data-group="monitor"] .service-link').allTextContents(), ['M4 バックアップ状況', 'AIエージェント稼働状況', 'AIタスクモニタ']);
        assert.equal(await page.evaluate(() => localStorage.getItem('webui.row-order.v2.other-a')), JSON.stringify(oldOrder));

        // 知らない大項目や欠けた大項目が保存されていても、全部を表示する。
        await page.evaluate(() => localStorage.setItem('webui.group-order.v1', '["layer-c","gone","study"]'));
        await page.reload();
        assert.deepEqual(await order(), ['layer-c', 'study', 'library', 'other', 'monitor']);
        await page.evaluate(() => localStorage.setItem('webui.group-order.v1', '{broken'));
        await page.reload();
        assert.deepEqual(await order(), initial);
        assert.deepEqual(errors, []);
        console.log(`PASS ${label} group drag, keyboard, storage`);
        await context.close();
      }

      // 上部の見出しと分類は、どの幅でも1段に収まり、はみ出さない。
      const context = await browser.newContext({viewport: {width: 1440, height: 900}});
      const page = await context.newPage();
      await page.route('**/*', route => {
        const file = path.join(root, new URL(route.request().url()).pathname.slice(1));
        return fs.existsSync(file) ? route.fulfill({path: file, contentType: file.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/javascript'}) : route.abort();
      });
      await page.goto(origin + '/webui-apps.html');
      const bad = [];
      for (const width of [320, 340, 360, 375, 381, 393, 402, 430, 470, 471, 500, 520, 521, 560, 600, 660, 661, 680, 720, 760, 780, 781, 810, 852, 1000, 1001, 1024, 1032, 1080, 1120, 1121, 1180, 1200, 1201, 1280, 1281, 1300, 1376, 1440]) {
        await page.setViewportSize({width, height: 900});
        const result = await page.evaluate(() => {
          const bar = document.querySelector('.theme-bar');
          const boxes = [...bar.querySelectorAll('h1, .chip, #copy-all-links')].map(el => el.getBoundingClientRect());
          const last = [...bar.querySelectorAll('button, a')].filter(el => el.offsetParent).map(el => el.getBoundingClientRect().right);
          const labels = [...bar.querySelectorAll('.chip')].map(el => [el.scrollHeight - el.clientHeight, el.scrollWidth - el.clientWidth]).flat();
          return {overlap: boxes.some((box, i) => i && box.left < boxes[i - 1].right - 1), right: Math.max(...last), client: document.documentElement.clientWidth,
            grip: Math.max(...[...document.querySelectorAll('.app-group:not([data-fixed]) > summary')].map(item => Math.abs(item.querySelector('.group-grip svg').getBoundingClientRect().left - item.getBoundingClientRect().left))),
            bar: bar.offsetHeight, chip: Math.max(...boxes.slice(1, -1).map(box => box.height)), spill: Math.max(...labels)};
        });
        if (result.overlap || result.right > result.client || result.bar > 60 || result.chip > 46 || result.spill > 1 || result.grip > 2.5) bad.push([width, JSON.stringify(result)]);
        if (shots && [320, 393, 600, 1032].includes(width)) await page.screenshot({path: path.join(shots, `${name}-bar-${width}.png`), clip: {x: 0, y: 0, width, height: 120}});
      }
      assert.deepEqual(bad, [], `${name}: header`);
      console.log(`PASS ${name} header at every width`);
      await context.close();
    } finally {
      await browser.close();
    }
  }
})().catch(error => { console.error(error); process.exit(1); });
