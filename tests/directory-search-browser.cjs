const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium, webkit} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const origin = 'https://fixture.invalid';
const root = path.resolve(__dirname, '..');
const orderKey = 'webui.row-order.v2.library';

// 検索・絞り込み・概要の先出し・スマホ2列表示を、実ブラウザで確認する。
(async () => {
  for (const [name, engine, options] of [
    ['Chrome', chromium, process.env.DIRECTORY_CHROME ? {executablePath: process.env.DIRECTORY_CHROME} : {}],
    ['WebKit', webkit, {}],
  ]) {
    const browser = await engine.launch(options);
    try {
      for (const [width, height] of [[320, 740], [390, 844], [810, 1080], [1440, 900]]) {
        const context = await browser.newContext({viewport: {width, height}, hasTouch: width < 1440, serviceWorkers: 'block'});
        try {
          await context.route('**/*', route => {
            const url = new URL(route.request().url());
            if (route.request().method() !== 'GET' || url.origin !== origin) return route.abort();
            const file = path.join(root, url.pathname === '/' ? 'webui-apps.html' : url.pathname.slice(1));
            if (!/^\/(?:[\w.-]+)?$/.test(url.pathname) || !fs.existsSync(file)) return route.fulfill({status: 404});
            return route.fulfill({path: file, contentType: file.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/javascript'});
          });
          const page = await context.newPage();
          const errors = [];
          page.on('pageerror', error => errors.push(error.message));
          await page.goto(origin + '/webui-apps.html');

          const openQuery = query => page.goto(origin + '/webui-apps.html?q=' + encodeURIComponent(query));
          const status = page.locator('#filter-status');
          const visibleCards = () => page.locator('tbody tr.app-card:not(.is-filtered-out)').count();
          const chip = id => page.locator(`#group-chips .chip[data-group="${id}"]`);
          const storedGroup = id => page.evaluate(key => localStorage.getItem(key), 'webui.group.' + id);

          // 初期表示は全件。固定バーのボタンはモバイルでも表示される。
          assert.equal(await page.locator('#filter-bar').isVisible(), true);
          assert.equal(await visibleCards(), 31);
          assert.equal(await status.textContent(), '全31件を表示');
          assert.equal(await chip('all').getAttribute('aria-pressed'), 'true');
          assert.deepEqual(await page.locator('#group-chips .chip-label').allTextContents(), ['すべて', '教材', '本棚', 'ツールアプリ', 'モニタ', '外部サイト']);
          assert.deepEqual(await page.locator('#group-chips .chip-count').allTextContents(), ['31', '3', '8', '13', '3', '3']);

          const clipboardButton = page.locator('.theme-bar #copy-all-links');
          assert.equal(await page.locator('#app-search').evaluate(el => parseFloat(getComputedStyle(el).fontSize) >= 16 && el.getBoundingClientRect().height >= 44), true);
          const expected = await page.locator('tbody tr.app-card').evaluateAll(rows => rows.map(row => [
            row.querySelector('.service-link').textContent.trim(),
            ...Array.from(row.querySelectorAll('.service-link, .alternate-service-link'), a => 'サービスURL: ' + a.href),
            'リポジトリURL: ' + row.querySelector('.repo-link').href,
          ].join('\n')).join('\n\n'));
          assert(expected.includes('https://192.168.68.221:8019/'));
          assert(expected.includes('https://github.com/besteffortnet/satto-yomiage'));
          await page.evaluate(() => {
            Object.defineProperty(navigator, 'clipboard', {configurable:true, value:{writeText: async value => { window.copiedList = value; }}});
            window.scrollTo(0, document.body.scrollHeight);
          });
          for (const control of [...await page.locator('.theme-bar #group-chips button').all(), clipboardButton]) {
            const box = await control.boundingBox();
            assert(box && box.y >= 0 && box.y + box.height <= height && box.x >= 0 && box.x + box.width <= width);
          }
          const title = await page.locator('.theme-bar h1').boundingBox();
          const buttons = await page.locator('#group-chips .chip').all();
          let right = title.x + title.width;
          for (const button of buttons) {
            const box = await button.boundingBox();
            assert(box.x >= right - 1 && box.x - right <= 10, '見出しと分類が順に隣接する');
            assert(Math.abs((box.y + box.height / 2) - (title.y + title.height / 2)) < 2, '分類は見出しと同じ段に並ぶ');
            right = box.x + box.width;
          }
          assert((await clipboardButton.boundingBox()).x >= right - 1);
          await chip('study').click();
          await clipboardButton.click();
          assert.equal(await page.evaluate(() => window.copiedList), expected);
          assert.match(await page.locator('#copy-all-status').textContent(), /31件/);
          await chip('all').click();

          // カード: 閉じている間はアプリ名と状態だけ。ポート番号とリポジトリは詳細に入れる。
          const toeic = page.locator('tbody tr.app-card').filter({hasText: 'TOEIC Study'});
          assert.equal(await toeic.locator('.status-link').isVisible(), true);
          assert.equal(await toeic.locator('.port-badge').isVisible(), false);
          assert.equal(await toeic.locator('.repo-link').isVisible(), false);
          // コピーは詳細を閉じたまま押せる。状態リンクと同じ行の右隣に置く。
          assert.equal(await toeic.locator('.status-link + .copy-app-links').isVisible(), true);
          const [statusBox, copyBox] = await Promise.all(['.status-link', '.copy-app-links'].map(s => toeic.locator(s).boundingBox()));
          assert.ok(copyBox.x >= statusBox.x + statusBox.width && copyBox.y < statusBox.y + statusBox.height, 'コピーは状態リンクの右隣');
          assert.equal(await page.locator('tr.app-card td:nth-child(3) .copy-app-links').count(), 0);
          assert.equal(await page.locator('tr.app-card .card-meta .copy-app-links').count(), await page.locator('tr.app-card').count());
          assert.equal(await toeic.locator('.desc-title').textContent(), '詳細');
          assert.equal(await toeic.locator('.card-meta .status-link').count(), 1);
          assert.equal(await toeic.locator('.card-meta [data-observation-id="toeic"]').count(), 1);
          assert.equal(await toeic.locator('.desc-text').isVisible(), false);
          const studio = page.locator('tbody[data-order-group="other"] tr.app-card').filter({hasText: 'Video Studio 221'});
          assert.equal(await studio.count(), 1);
          assert.equal(await studio.locator('.service-link').getAttribute('href'), 'https://192.168.68.221:8024/');
          assert.equal(await studio.locator('.port-badge').textContent(), 'PORT 8024');
          await openQuery('8024');
          assert.equal(await visibleCards(), 1);
          assert.equal(await studio.isVisible(), true);
          // 検索中もカードのリンクを普通に開ける。実サービスへの通信は発生させない。
          const editorUrl = 'https://192.168.68.221:8024/';
          await context.route(editorUrl, route => route.fulfill({status: 200, contentType: 'text/html', body: '<title>Video Studio 221</title>'}));
          await Promise.all([page.waitForURL(editorUrl), studio.locator('.service-link').click()]);
          assert.equal(await page.title(), 'Video Studio 221');
          await context.unroute(editorUrl);
          await page.goto(origin + '/webui-apps.html');

          // 列数: 800px 以下は2列、それより広いと3列。
          const columns = await page.locator('.app-group[open] tbody').first().evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length);
          assert.equal(columns, width <= 800 ? 2 : 3);
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), true);
          // 固定の停止表示は無く、停止中のアプリは一番下の大項目にまとまる。
          assert.doesNotMatch(await page.locator('main').textContent(), /11\/14確認/);
          assert.equal(await page.locator('.app-group').last().getAttribute('data-group'), 'stopped');
          const ldt = page.locator('tbody tr.app-card').filter({hasText: 'LAN間ファイル移動'});
          assert.match(await ldt.textContent(), /LOCAL 8401/);
          for (const card of await page.locator('.app-group[open] tbody tr.app-card:not(.is-filtered-out)').all()) {
            const box = await card.boundingBox();
            assert(box && box.x >= -1 && box.x + box.width <= width + 1, 'カードが画面外に出ています');
          }

          // 検索: 全角・大文字小文字を同一視し、複数語は AND で絞る。
          await openQuery('ＰＯＲＴ 8015');
          assert.equal(await visibleCards(), 1);
          assert.equal(await page.locator('tbody tr.app-card:not(.is-filtered-out) .service-link').textContent(), '音の本棚');
          assert.equal(await status.textContent(), '31件中 1件を表示');
          assert.equal(await page.locator('.app-group[data-group="library"] .group-count').textContent(), '1/8件');
          assert.equal(await page.locator('.app-group[data-group="study"]').isVisible(), false);
          assert.equal(new URL(page.url()).searchParams.get('q'), 'ＰＯＲＴ 8015');

          // 閉じているグループにも該当を出し、解除すると元の開閉へ戻る。保存値は変えない。
          await openQuery('uekiakio.com');
          assert.equal(await visibleCards(), 1);
          const external = page.locator('.app-group[data-group="layer-c"]');
          assert.equal(await external.evaluate(el => el.open), true);
          assert.equal(await storedGroup('layer-c'), null);
          await page.locator('#clear-query').click();
          assert.equal(await page.locator('#app-search').inputValue(), '');
          assert.equal(await external.evaluate(el => el.open), false);
          assert.equal(await storedGroup('layer-c'), null);
          assert.equal(await visibleCards(), 31);
          assert.equal(new URL(page.url()).searchParams.has('q'), false);

          // 該当なし: 説明と解除ボタンを出す。
          await openQuery('存在しない語');
          assert.equal(await visibleCards(), 0);
          assert.equal(await page.locator('#empty-state').isVisible(), true);
          await page.locator('#empty-reset').click();
          assert.equal(await page.locator('#empty-state').isVisible(), false);
          assert.equal(await visibleCards(), 31);

          // グループチップ: 1つに絞り、もう一度押すと全件へ戻る。
          await chip('library').click();
          assert.equal(await visibleCards(), 8);
          assert.equal(await chip('library').getAttribute('aria-pressed'), 'true');
          assert.equal(new URL(page.url()).searchParams.get('g'), 'library');
          assert.equal(await page.locator('.app-group[data-group="study"]').isVisible(), false);
          await chip('library').click();
          assert.equal(await visibleCards(), 31);

          // 検索中は並べ替えを止め、検索解除後は従来どおり並べ替えられる。
          await openQuery('shelf');
          const handle = page.locator('tbody tr.app-card:not(.is-filtered-out) .row-handle').first();
          await handle.focus();
          const beforeOrder = await page.evaluate(key => localStorage.getItem(key), orderKey);
          await page.keyboard.press('Alt+ArrowDown');
          assert.equal(await page.evaluate(key => localStorage.getItem(key), orderKey), beforeOrder);
          assert.match(await page.locator('#order-status').textContent(), /検索中は並べ替えできません/);
          const handles = page.locator('tbody tr.app-card:not(.is-filtered-out) .row-handle');
          assert(await handles.count() >= 2);
          await handles.nth(1).scrollIntoViewIfNeeded();
          const from = await handles.first().boundingBox(), to = await handles.nth(1).boundingBox();
          await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
          await page.mouse.down();
          await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, {steps: 6});
          await page.mouse.up();
          assert.equal(await page.evaluate(key => localStorage.getItem(key), orderKey), beforeOrder);
          assert.equal(await page.locator('.drag-placeholder').count(), 0);
          await openQuery('');
          const library = page.locator('tbody[data-order-group="library"] .service-link');
          const first = (await library.allTextContents())[0];
          await library.first().focus();
          await page.keyboard.press('Alt+ArrowDown');
          assert.notEqual((await library.allTextContents())[0], first);
          await page.locator('#reset-order').evaluate(el => el.click());

          // 詳細の一括表示: 全カードを開閉し、保存する。個別操作と同期する。
          await page.locator('#detail-all').evaluate(el => el.click());
          assert.equal(await page.locator('tbody .desc-text:visible').count() > 0, true);
          assert.equal(await toeic.locator('.desc-text').isVisible(), true);
          assert.equal(await page.evaluate(() => localStorage.getItem('webui.detail-all')), '1');
          await toeic.locator('.desc-switch').evaluate(el => el.click());
          assert.equal(await page.locator('#detail-all').isChecked(), false);
          await page.locator('#detail-all').evaluate(el => el.click());
          await page.locator('#detail-all').evaluate(el => el.click());
          assert.equal(await toeic.locator('.desc-text').isVisible(), false);

          // URL の検索語とグループから同じ表示を復元する。
          await page.goto(origin + '/webui-apps.html?q=comic&g=library');
          assert.equal(await page.locator('#clear-query').isVisible(), true);
          assert.equal(await visibleCards(), 1);
          assert.equal(await chip('library').getAttribute('aria-pressed'), 'true');
          await page.goto(origin + '/webui-apps.html?g=unknown');
          assert.equal(await visibleCards(), 31);

          assert.deepEqual(errors, []);
          console.log(`PASS ${name} ${width}×${height} search, filters, details and keyboard`);
        } finally {
          await context.close();
        }
      }
    } finally {
      await browser.close();
    }
  }
})().catch(error => {
  console.error(error);
  process.exit(1);
});
