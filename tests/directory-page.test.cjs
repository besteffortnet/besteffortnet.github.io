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
  assert.deepEqual(page.$$('#group-chips .chip-count').map(el => el.textContent), ['31', '3', '8', '13', '3', '3']);
  assert.equal(page.$('#filter-status').textContent, '全31件を表示');
});

test('保存した大項目の順でも、停止中は一番下のまま', () => {
  const page = open({storage: {'webui.group-order.v1': '["layer-c","monitor","study"]'}});
  assert.deepEqual(page.$$('.app-group').map(group => group.dataset.group), ['layer-c', 'monitor', 'study', 'library', 'other', 'stopped']);
});

test('以前の並び順にQwenが入っていても、残りの順を保って停止中へ移る', () => {
  const ids = open().$$('[data-order-group="other"] tr.app-card').map(row => row.dataset.orderId).reverse();
  const qwen = 'https://github.com/besteffortnet/qwen3-tts-mlx';
  const page = open({storage: {'webui.row-order.v2.other-b': JSON.stringify([ids[0], qwen, 'spacer:a', ...ids.slice(1)])}});
  assert.deepEqual(page.$$('[data-order-group="other"] tr.app-card').map(row => row.dataset.orderId), ids);
  assert.equal(page.$$('[data-order-group="other"] tr.spacer-slot').length, 1);
  assert.deepEqual(page.$$('[data-order-group="stopped"] tr.app-card').map(row => row.dataset.orderId), [qwen]);
  assert.equal(page.$('#order-status').textContent, '');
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
  assert.equal(page.shown().length, 31);
  page.type('qwen');
  assert.equal(page.$('[data-group="stopped"]').open, true);
  page.$$('#group-chips .chip')[0].click();
  assert.equal(page.$('#app-search').value, '');
  assert.equal(page.$('[data-group="stopped"]').open, false);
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
