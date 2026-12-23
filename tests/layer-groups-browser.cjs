const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium, webkit} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const origin = 'https://fixture.invalid';
const root = path.resolve(__dirname, '..');
const legacyKey = 'webui.row-order.v2.other';

(async () => {
  for (const [name, engine, options] of [
    ['Chrome', chromium, process.env.DIRECTORY_CHROME ? {executablePath: process.env.DIRECTORY_CHROME} : {}],
    ['WebKit', webkit, {}],
  ]) {
    const browser = await engine.launch(options);
    try {
      for (const [width, height] of [[390, 844], [810, 1080], [1440, 900]]) {
        const context = await browser.newContext({viewport: {width, height}, hasTouch: width < 1440, serviceWorkers: 'block'});
        try {
          await context.route('**/*', route => {
            const url = new URL(route.request().url());
            if (route.request().method() !== 'GET' || url.origin !== origin) return route.abort();
            const file = path.join(root, url.pathname.slice(1));
            if (!/^\/[\w.-]+$/.test(url.pathname) || !fs.existsSync(file)) return route.fulfill({status: 404});
            return route.fulfill({path: file, contentType: file.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/javascript'});
          });
          const page = await context.newPage();
          const errors = [];
          page.on('pageerror', error => errors.push(error.message));
          await page.goto(origin + '/webui-apps.html');
          const groupC = page.locator('[data-group="layer-c"]');
          const other = page.locator('[data-group="other"]');
          const links = group => group.locator('.service-link');
          const title = group => group.locator('summary');
          const names = group => links(group).allTextContents();
          const sites = ['AllTimeBest Navigator', 'Narrative Tsuzuri', 'uekiakio.com'];
          const tools = await names(other);
          assert.equal(await page.locator('[data-group="layer-b"]').count(), 0);
          assert.match(await title(other).textContent(), /^ツールアプリ 13件$/);
          assert.match(await title(groupC).textContent(), /^外部サイト 3件$/);
          assert.equal(tools.length, 13);
          assert.equal(tools.at(-1), 'hubterm');
          assert.deepEqual(await names(groupC), sites);
          assert.equal(await links(other).last().isVisible(), true);
          assert.equal(await links(groupC).first().isVisible(), false);

          // 統合前に「その他」で保存した順序は変えず、hubterm は末尾に加わる。
          const beforeMerge = await other.locator('.app-card').evaluateAll(rows => rows.slice(0, -1).map(row => row.dataset.orderId).reverse());
          await page.evaluate(ids => localStorage.setItem('webui.row-order.v2.other-a', JSON.stringify(ids)), beforeMerge);
          await page.reload();
          assert.deepEqual(await names(other), [...tools.slice(0, -1).reverse(), 'hubterm']);
          await page.evaluate(() => localStorage.removeItem('webui.row-order.v2.other-a'));
          await page.reload();

          const legacy = await page.locator('[data-order-group="other"] .app-card, [data-order-group="monitor"] .app-card, [data-order-group^="layer-"] .app-card')
            .evaluateAll(rows => rows.map(row => row.dataset.orderId).reverse());
          legacy.splice(2, 0, 'spacer:old-layout');
          await page.evaluate(({legacyKey, legacy}) => localStorage.setItem(legacyKey, JSON.stringify(legacy)), {legacyKey, legacy});
          await page.reload();
          assert.deepEqual(await names(other), [...tools].reverse());

          await title(groupC).focus();
          await title(groupC).press('Enter');
          assert.equal(await links(groupC).first().isVisible(), true);
          await page.keyboard.press(name === 'WebKit' ? 'Alt+Tab' : 'Tab');
          assert.equal(await links(groupC).first().evaluate(link => link === document.activeElement), true);
          assert.deepEqual(await names(groupC), [...sites].reverse());
          assert.equal(await other.locator('.spacer-slot').count(), 1);
          assert.equal(await groupC.locator('.spacer-slot').count(), 0);
          const columns = width <= 800 ? 2 : 3;
          for (const group of [other, groupC]) {
            assert.equal(await group.locator('tbody').evaluate(body => getComputedStyle(body).gridTemplateColumns.split(' ').length), columns);
          }
          assert.equal(await groupC.locator('.port-badge').count(), await links(groupC).count());

          await links(other).first().press('Alt+ArrowDown');
          assert.equal((await names(other))[1], 'hubterm');
          if (width === 1440) {
            const last = links(other).last();
            await page.locator('.app-group[data-group="monitor"]').evaluate(el => el.scrollIntoView({block: 'center', behavior: 'instant'}));
            const source = await last.boundingBox();
            const target = await links(groupC).first().boundingBox();
            await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
            await page.mouse.down();
            await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, {steps: 10});
            // 途中で通ったモニタが1段ひろがるので、ずれた分だけ追いかける。
            await page.waitForTimeout(300);
            const now = await links(groupC).first().boundingBox();
            await page.mouse.move(now.x + now.width / 2, now.y + now.height / 2, {steps: 10});
            await page.mouse.up();
            // 別の大項目へ離すと、そこへ移る。
            const moved = tools[0]; // 逆順にしてあるので、一番後ろは最初のアプリ。
            assert.deepEqual((await names(other)).sort(), tools.filter(name => name !== moved).sort());
            assert.deepEqual((await names(groupC)).filter(name => name !== moved), [...sites].reverse());
            assert.equal((await names(groupC)).length, sites.length + 1);
            assert.equal(await page.locator('.drag-placeholder').count(), 0);
          }

          const beforeReload = await names(other), sitesBeforeReload = await names(groupC);
          await title(groupC).press('Enter');
          await page.waitForFunction(() => localStorage.getItem('webui.group.layer-c') === 'closed');
          await page.reload();
          assert.equal(await links(groupC).first().isVisible(), false);
          assert.deepEqual(await names(other), beforeReload);
          assert.deepEqual(await names(groupC), sitesBeforeReload);
          assert.deepEqual(await page.evaluate(key => JSON.parse(localStorage.getItem(key)), legacyKey), legacy);
          if (width <= 1000) await page.locator('#more-toggle').tap();
          await page.locator('#add-spacer').click();
          assert.equal(await other.locator('.spacer-slot').count(), 2);
          if (width <= 1000) await page.locator('#more-toggle').tap();
          await page.locator('#reset-order').click();
          assert.equal(await other.locator('.spacer-slot').count(), 0);
          assert.deepEqual(await names(other), tools);
          assert.deepEqual(await names(groupC), sites);
          assert.deepEqual(await page.evaluate(key => JSON.parse(localStorage.getItem(key)), legacyKey), legacy);
          assert.deepEqual(errors, []);
          console.log(`PASS ${name} ${width}×${height} layers, keyboard, storage and grid`);
        } finally {
          await context.close();
        }
      }
    } finally {
      await browser.close();
    }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
