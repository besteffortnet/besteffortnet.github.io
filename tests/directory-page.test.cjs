/* 一覧ページ全体のスクリプトを、代用のDOMで実際に動かして確かめる。見た目は確かめない。 */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const {createDocument, makeEvent, Emitter} = require('./support/mini-dom.cjs');

const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');

function open({query = '', storage = {}, fetch, blocked = false} = {}) {
  const url = new URL('https://fixture.invalid/webui-apps.html' + query);
  const document = createDocument(read('webui-apps.html'), url.href);
  const window = new Emitter();
  const store = new Map(Object.entries(storage));
  const localStorage = {
    getItem: key => store.has(key) ? store.get(key) : null,
    setItem: (key, value) => { if (blocked) throw new Error('保存できません'); store.set(key, String(value)); },
    removeItem: key => store.delete(key),
  };
  const location = {get href() { return url.href; }, get search() { return url.search; }};
  const history = {state: null, replaceState: (_, __, next) => { url.href = new URL(next, url).href; }};
  const media = () => ({matches: false, addEventListener() {}});
  const quietTimeout = (run, ms) => { const timer = setTimeout(run, ms); if (timer.unref) timer.unref(); return timer; };
  class CustomEvent { constructor(type, init) { Object.assign(this, makeEvent(type, init)); } }
  const context = vm.createContext({document, window, localStorage, location, history, matchMedia: media, navigator: {}, URL, URLSearchParams,
    Event: CustomEvent, CustomEvent, setTimeout: quietTimeout, clearTimeout, AbortController, console, fetch: fetch || (async () => { throw new Error('offline'); }),
    requestAnimationFrame: quietTimeout, cancelAnimationFrame: clearTimeout});
  Object.assign(window, {matchMedia: media, localStorage});
  const scripts = document.querySelectorAll('script');
  for (const script of scripts) {
    const src = script.getAttribute('src');
    vm.runInContext(src ? read(src.split('?')[0]) : script.textContent, context, {filename: src || 'inline'});
  }
  const $ = text => document.querySelector(text), $$ = text => document.querySelectorAll(text);
  const card = name => $$('tr.app-card').find(row => row.querySelector('.service-link').textContent.trim() === name);
  const type = value => { const box = $('#app-search'); box.value = value; box.dispatchEvent(makeEvent('input', {bubbles: true})); };
  const shown = () => $$('tr.app-card').filter(row => !row.classList.contains('is-filtered-out')).map(row => row.querySelector('.service-link').textContent.trim());
  const star = name => card(name).querySelector('.favorite-toggle');
  return {document, window, $, $$, card, type, shown, star, store, url, favorites: () => $$('#favorites-list a').map(a => a.textContent)};
}

test('見出しの件数は実際の行数から出し、停止中は一番下に置いて分類ボタンに出さない', () => {
  const page = open();
  const groups = page.$$('.app-group');
  groups.forEach(group => assert.equal(group.querySelector('.group-count').textContent, group.querySelectorAll('tr.app-card').length + '件'));
  assert.equal(groups.at(-1).dataset.group, 'stopped');
  assert.deepEqual(page.$$('#group-chips .chip-label').map(el => el.textContent), ['すべて', '教材', '本棚', 'ツールアプリ', 'モニタ', '外部サイト']);
  assert.deepEqual(page.$$('#group-chips .chip-count').map(el => el.textContent), ['30', '3', '8', '13', '3', '3']);
  assert.equal(page.$('#filter-status').textContent, '全30件を表示');
});

test('保存した大項目の順でも、停止中は一番下のまま', () => {
  const page = open({storage: {'webui.group-order.v1': '["layer-c","monitor","study"]'}});
  assert.deepEqual(page.$$('.app-group').map(group => group.dataset.group), ['layer-c', 'monitor', 'study', 'library', 'other', 'stopped']);
});

test('一覧から消したアプリが保存値に残っていても、残りの並び・移動先・☆を保つ', () => {
  const ids = open().$$('[data-order-group="other"] tr.app-card').map(row => row.dataset.orderId).reverse();
  const gone = 'https://github.com/besteffortnet/qwen3-tts-mlx';
  const page = open({storage: {
    'webui.row-order.v2.other-b': JSON.stringify([ids[0], gone, 'spacer:a', ...ids.slice(1)]),
    'webui.row-order.v2.stopped': JSON.stringify([gone]),
    'webui.row-group.v1': JSON.stringify({[gone]: 'study', [ids[1]]: 'library'}),
    'webui.favorites.v1': JSON.stringify([gone, ids[0]]),
  }});
  const left = [ids[0], ...ids.slice(2)];
  assert.deepEqual(page.$$('[data-order-group="other"] tr.app-card').map(row => row.dataset.orderId), left);
  assert.equal(page.$$('[data-order-group="other"] tr.spacer-slot').length, 1);
  assert.equal(page.$$('[data-order-group="library"] tr.app-card').at(-1).dataset.orderId, ids[1]);
  assert.equal(page.$$('[data-order-group="stopped"] tr.app-card').length, 0);
  assert.equal(page.$('.app-group[data-group="stopped"] .group-count').textContent, '0件');
  assert.equal(page.favorites().length, 1);
  assert.equal(page.$('#order-status').textContent, '');
  assert.equal(page.shown().length, 30);
  // 次に移したとき、消えたアプリの記録も片付く。
  alt(page, names(page, 'other').at(-1), 'ArrowDown');
  assert.doesNotMatch(page.store.get('webui.row-group.v1') + page.store.get('webui.row-order.v2.other-b'), /qwen/);
  assert.equal(JSON.parse(page.store.get('webui.row-group.v1'))[ids[1]], 'library');
});

test('検索欄: 絞り込み、URL、解除、該当なし', () => {
  const page = open();
  page.type('ＴＯＥＩＣ');
  assert.deepEqual(page.shown(), ['TOEIC Study']);
  assert.equal(page.url.searchParams.get('q'), 'ＴＯＥＩＣ');
  assert.equal(page.$('#clear-query').hidden, false);
  page.type('存在しない語');
  assert.equal(page.$('#empty-state').hidden, false);
  page.$('#clear-query').click();
  assert.equal(page.$('#app-search').value, '');
  assert.equal(page.shown().length, 30);
  page.type('uekiakio.com');
  assert.equal(page.$('.app-group[data-group="layer-c"]').open, true);
  page.$$('#group-chips .chip')[0].click();
  assert.equal(page.$('#app-search').value, '');
  assert.equal(page.$('.app-group[data-group="layer-c"]').open, false);
  assert.equal(open({query: '?q=comic'}).$('#app-search').value, 'comic');
});

test('カードはアプリ名と状態だけで、詳細を開くと残りが出る', () => {
  const page = open();
  page.$$('tr.app-card').forEach(row => {
    assert(row.classList.contains('compact-card') && !row.classList.contains('is-open'));
    assert.equal(row.querySelectorAll('.desc-switch').length, 1);
    assert.equal(row.querySelectorAll('.favorite-toggle').length, 1);
    assert.equal(row.cells.length, 4);
  });
  const row = page.card('TOEIC Study');
  row.querySelector('.desc-switch').click();
  assert(row.classList.contains('is-open'));
  assert.equal(row.querySelector('.desc-text').hidden, false);
  page.$('#detail-all').click();
  assert(page.$$('tr.app-card').every(item => item.classList.contains('is-open') && !item.querySelector('.desc-text').hidden));
  assert(open({storage: {'webui.detail-all': '1'}}).$$('tr.app-card').every(item => item.classList.contains('is-open')));
});

test('☆で一番上に固定し、保存・解除・絞り込み中の非表示ができる', () => {
  const page = open();
  assert.equal(page.$('#favorites').hidden, true);
  page.star('miniui').click();
  page.star('音の本棚').click();
  assert.deepEqual(page.favorites(), ['miniui', '音の本棚']);
  assert.equal(page.$('#favorites').hidden, false);
  assert.equal(page.star('miniui').getAttribute('aria-pressed'), 'true');
  assert.equal(page.$('#favorites-list a').href, page.card('miniui').querySelector('.service-link').href);
  page.type('toeic');
  assert.equal(page.$('#favorites').hidden, true);
  page.type('');
  assert.equal(page.$('#favorites').hidden, false);
  const saved = page.store.get('webui.favorites.v1');
  const again = open({storage: {'webui.favorites.v1': saved}});
  assert.deepEqual(again.favorites(), ['miniui', '音の本棚']);
  again.$('#favorites-list .favorite-toggle').click();
  assert.deepEqual(again.favorites(), ['音の本棚']);
  assert.equal(again.star('miniui').getAttribute('aria-pressed'), 'false');
});

test('☆: 壊れた保存値、無くなったアプリ、別のタブの変更、保存できないブラウザ', () => {
  assert.deepEqual(open({storage: {'webui.favorites.v1': '{'}}).favorites(), []);
  const gone = 'https://example.invalid/gone';
  const page = open({storage: {'webui.favorites.v1': JSON.stringify([gone, 3])}});
  assert.equal(page.$('#favorites').hidden, true);
  page.store.set('webui.favorites.v1', JSON.stringify([page.card('hubterm').dataset.orderId]));
  page.star('miniui').click();
  assert.deepEqual(page.favorites(), ['hubterm', 'miniui']);
  const blocked = open({blocked: true});
  blocked.star('miniui').click();
  assert.deepEqual(blocked.favorites(), ['miniui']);
  assert.match(blocked.$('#order-status').textContent, /保存できない/);
});

test('観測できた行だけ、閉じたカードにも時刻を出す', async () => {
  const collected_at = new Date(Date.now() - 1000).toISOString();
  const page = open({fetch: async () => ({ok: true, json: async () => [{id: 'site-tuner', collected_at}]})});
  page.$('#observation-times').click();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(page.$('[data-observation-id="site-tuner"]').dataset.observed, 'true');
  assert.equal(page.$('[data-observation-id="toeic"]').dataset.observed, undefined);
});

const alt = (page, name, key, times = 1) => {
  const handle = page.card(name).querySelector('.service-link');
  for (let i = 0; i < times; i++) handle.dispatchEvent(makeEvent('keydown', {bubbles: true, key, altKey: true}));
};
const names = (page, group) => page.$$(`[data-order-group="${group}"] .service-link`).map(link => link.textContent.trim());
const counts = page => page.$$('#group-chips .chip-count').map(el => el.textContent);
const saved = page => Object.fromEntries(page.store);

test('アプリを隣の大項目へ移すと、件数・分類・検索がそろい、読み込み直しても残る', () => {
  const page = open();
  const study = names(page, 'study'), library = names(page, 'library');
  const name = study.at(-1);
  alt(page, name, 'ArrowDown');
  assert.deepEqual(names(page, 'study'), study.slice(0, -1));
  assert.deepEqual(names(page, 'library'), [name, ...library]);
  assert.deepEqual(counts(page), ['30', '2', '9', '13', '3', '3']);
  assert.equal(page.$('[data-group="library"] .group-count').textContent, '9件');
  assert.equal(page.$('#order-status').textContent, `「${name}」を「本棚」へ移しました。`);
  assert.equal(page.$('#reset-order').disabled, false);
  alt(page, name, 'ArrowDown');
  assert.deepEqual(names(page, 'library').slice(0, 2), [library[0], name]);

  const again = open({storage: saved(page)});
  assert.deepEqual(names(again, 'study'), study.slice(0, -1));
  assert.deepEqual(names(again, 'library'), names(page, 'library'));
  assert.deepEqual(counts(again), ['30', '2', '9', '13', '3', '3']);
  assert.equal(again.$('#reset-order').disabled, false);
  // 検索は、今いる大項目の名前で当たる。
  assert.doesNotMatch(again.card(name).textContent, /本棚/);
  again.type('本棚');
  assert(again.shown().includes(name));
  again.type('');

  // 元の大項目へ戻すと、移動の記録が消える。
  alt(again, name, 'ArrowUp', 2);
  assert.deepEqual(names(again, 'study'), study);
  assert.deepEqual(names(again, 'library'), library);
  assert.equal(again.store.get('webui.row-group.v1'), '{}');
  assert.equal(again.$('#reset-order').disabled, true);
});

test('初期順に戻すと、移したアプリも元の大項目へ戻る', () => {
  const page = open();
  const before = ['study', 'library', 'other', 'monitor', 'layer-c', 'stopped'].map(group => names(page, group));
  alt(page, names(page, 'study').at(-1), 'ArrowDown');
  alt(page, names(page, 'monitor')[0], 'ArrowUp');
  page.$('#reset-order').click();
  const after = shown => ['study', 'library', 'other', 'monitor', 'layer-c', 'stopped'].map(group => names(shown, group));
  assert.deepEqual(after(page), before);
  assert.deepEqual(counts(page), ['30', '3', '8', '13', '3', '3']);
  assert.equal(page.store.has('webui.row-group.v1'), false);
  assert.deepEqual(after(open({storage: saved(page)})), before);
});

test('空にした大項目は残り、閉じた大項目へも移せる', () => {
  const page = open();
  names(page, 'study').reverse().forEach(name => alt(page, name, 'ArrowDown'));
  assert.deepEqual(names(page, 'study'), []);
  assert.equal(page.$('.app-group[data-group="study"]').hidden, false);
  assert.equal(page.$('[data-order-group="study"]').dataset.empty, 'true');
  assert.equal(page.$('[data-group="study"] .group-count').textContent, '0件');
  alt(page, names(page, 'library')[0], 'ArrowUp');
  assert.equal(names(page, 'study').length, 1);
  assert.equal(page.$('[data-order-group="study"]').dataset.empty, undefined);

  const name = names(page, 'monitor').at(-1);
  assert.equal(page.$('.app-group[data-group="layer-c"]').open, false);
  alt(page, name, 'ArrowDown');
  assert.equal(names(page, 'layer-c')[0], name);
  assert.equal(page.$('.app-group[data-group="layer-c"]').open, true);
  assert.equal(page.store.has('webui.group.layer-c'), false);
});

test('これまでの並び順と大項目の順を、移動の記録が無くてもそのまま読む', () => {
  const ids = group => open().$$(`[data-order-group="${group}"] tr.app-card`).map(row => row.dataset.orderId);
  const storage = {
    'webui.group-order.v1': '["monitor","library","study","other","layer-c"]',
    'webui.row-order.v2.library': JSON.stringify(ids('library').reverse()),
    'webui.row-order.v2.other-b': JSON.stringify(['spacer:a', ...ids('other').reverse()]),
  };
  const page = open({storage});
  assert.deepEqual(page.$$('[data-order-group="library"] tr.app-card').map(row => row.dataset.orderId), ids('library').reverse());
  assert.deepEqual(saved(page), storage);
  // 画面で隣にある大項目（モニタの次は本棚）へ移り、ほかの保存値は変えない。
  const name = names(page, 'monitor').at(-1);
  alt(page, name, 'ArrowDown');
  assert.equal(names(page, 'library')[0], name);
  assert.equal(page.store.get('webui.row-order.v2.other-b'), storage['webui.row-order.v2.other-b']);
  assert.equal(page.store.get('webui.group-order.v1'), storage['webui.group-order.v1']);
  assert.deepEqual(JSON.parse(page.store.get('webui.row-order.v2.library')).slice(1), ids('library').reverse());
});

test('移動の記録が壊れている・行き先が無いときは、元の大項目に全部出す', () => {
  const home = open();
  const id = home.card('miniui').dataset.orderId;
  for (const value of ['{', '[]', 'null', '3', JSON.stringify({[id]: 'gone', 'https://example.invalid/x': 'study', toString: 'study'}), JSON.stringify({[id]: 5})]) {
    const page = open({storage: {'webui.row-group.v1': value}});
    assert.deepEqual(names(page, 'other'), names(home, 'other'), value);
    assert.equal(page.shown().length, 30);
    assert.equal(page.store.get('webui.row-group.v1'), value);
  }
  const page = open({storage: {'webui.row-group.v1': JSON.stringify({[id]: 'study'})}});
  assert.equal(names(page, 'study').at(-1), 'miniui');
});

test('検索中・分類で絞り込み中は別の大項目へ移さない。隙間は移せる', () => {
  const page = open();
  const study = names(page, 'study');
  page.type('toeic');
  alt(page, 'TOEIC Study', 'ArrowDown', 5);
  page.type('');
  page.$('#group-chips .chip[data-group="study"]').click();
  alt(page, study.at(-1), 'ArrowDown');
  assert.deepEqual(names(page, 'study'), study);
  page.$$('#group-chips .chip')[0].click();
  page.$('#add-spacer').click();
  page.$('tr.spacer-slot').dispatchEvent(makeEvent('keydown', {bubbles: true, key: 'ArrowDown', altKey: true}));
  assert.equal(page.$$('[data-order-group="monitor"] tr.spacer-slot').length, 1);
  assert.equal(open({storage: saved(page)}).$$('[data-order-group="monitor"] tr.spacer-slot').length, 1);
  page.$('.spacer-remove').click();
  assert.doesNotMatch(page.store.get('webui.row-order.v2.monitor'), /spacer:/);
});
