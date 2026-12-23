/* 行順と、アプリを置いた大項目はこのブラウザ内に保存。
   2列グリッド対応、position:fixedフローティングドラッグ（瞬間移動・ズレの完全防止）、
   リアルタイムプレースホルダー、FLIPスライドアニメーション、隙間マス対応。
   アプリは同じ大項目の中でも、別の大項目（閉じている・空のものも含む）へも動かせる。 */
(function () {
  'use strict';
  const PREFIX = 'webui.row-order.v2.';
  const PLACEMENT_KEY = 'webui.row-group.v1'; // 元の大項目から移したアプリだけを {アプリ: 大項目} で持つ。
  const MAX_SPACERS = 100;
  const SLIDE = 'transform 0.22s cubic-bezier(0.2, 0, 0, 1)';
  const status = document.getElementById('order-status');
  const reset = document.getElementById('reset-order');
  const addSpacer = document.getElementById('add-spacer');
  const orderStates = new Map();
  let drag = null, suppressClick = false;

  function updateReset() {
    if (reset) reset.disabled = Array.from(orderStates.values()).every(Boolean);
  }

  const lists = Array.from(document.querySelectorAll('tbody[data-order-group]'), body => ({
    body,
    name: body.dataset.orderGroup,
    key: PREFIX + (body.dataset.orderStorage || body.dataset.orderGroup),
    group: body.closest('.app-group'),
    original: Array.from(body.rows),
    invalid: false, // 保存値を読み取れないとき、初期順に戻すまで上書きしない。
  }));
  const home = new Map(lists.flatMap(list => list.original.map(row => [row, list])));
  const listOf = row => lists.find(list => list.body === row.parentElement);
  const isSpacer = row => row.classList.contains('spacer-slot');
  const isFloating = row => row.style.position === 'fixed';
  const rowsOf = list => Array.from(list.body.rows).filter(r => !r.classList.contains('drag-placeholder') && !isFloating(r));
  const headingOf = list => list.group && list.group.querySelector('summary');
  const isOpen = list => !list.group || list.group.open;
  const labelOf = list => headingOf(list).firstChild.textContent.trim();
  const nameOf = row => isSpacer(row) ? '隙間' : row.querySelector('.service-link').textContent.trim();

  function initAppRow(row) {
    row.classList.add('app-card');
    const link = row.querySelector('.repo-link');
    if (link && !row.dataset.orderId) row.dataset.orderId = link.href;

    const cell = row.cells[0];
    cell.replaceChildren();
    const number = document.createElement('span');
    number.className = 'row-number';
    cell.append(number);

    const handle = row.querySelector('.service-link');
    if (handle) {
      handle.classList.add('row-handle');
      handle.setAttribute('draggable', 'false');
      handle.setAttribute('aria-describedby', 'order-help');
      handle.title = 'ドラッグで移動（クリックで開く）';
    }
  }

  function createSpacerRow(id) {
    const tr = document.createElement('tr');
    tr.className = 'spacer-slot row-handle';
    tr.dataset.orderId = id || ('spacer:' + Date.now() + '-' + Math.random().toString(36).slice(2, 7));
    tr.setAttribute('draggable', 'false');
    tr.title = 'ドラッグで移動';

    const td = document.createElement('td');
    td.colSpan = 4;

    const label = document.createElement('span');
    label.className = 'spacer-label';
    label.textContent = '隙間';

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'spacer-remove';
    removeBtn.setAttribute('aria-label', '隙間を削除');
    removeBtn.title = 'この隙間を削除';
    removeBtn.textContent = '✕';
    removeBtn.addEventListener('click', e => {
      e.stopPropagation();
      const list = listOf(tr);
      tr.remove();
      save('隙間のマスを削除しました。', list);
    });

    td.append(label, removeBtn);
    tr.append(td);
    return tr;
  }

  function refresh(list) {
    const current = rowsOf(list);
    let count = 0;
    current.forEach(r => {
      if (r.classList.contains('app-card')) {
        count++;
        const num = r.querySelector('.row-number');
        if (num) num.textContent = count;
      }
    });
    // 空になった大項目にも、アプリを戻せる場所を見せる。
    if (Array.from(list.body.rows).every(isFloating)) list.body.dataset.empty = 'true';
    else delete list.body.dataset.empty;
    orderStates.set(list.body, !list.invalid && current.length === list.original.length && current.every((r, i) => r === list.original[i]));
    updateReset();
  }

  function save(message, ...changed) {
    changed.forEach(refresh);
    const writable = changed.filter(list => !list.invalid);
    try { writable.forEach(list => localStorage.setItem(list.key, JSON.stringify(rowsOf(list).map(r => r.dataset.orderId)))); }
    catch (_) { message += ' このブラウザでは保存できないため、再読込で元に戻ります。'; }
    if (writable.length < changed.length) message += ' 保存済みの順序を保護しています。保存を再開するには初期順に戻してください。';
    if (status) status.textContent = message;
  }

  /* ---------- アプリを置いた大項目 ---------- */
  function readPlacement() {
    try {
      const saved = JSON.parse(localStorage.getItem(PLACEMENT_KEY));
      return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
    } catch (_) { return {}; }
  }

  // 大項目を移した行を、両方の大項目の順序と一緒に保存する。
  function saveMove(row, from, to) {
    const id = row.dataset.orderId;
    if (id && home.has(row)) {
      const placement = readPlacement();
      // 一覧から消えたアプリの記録は、ここで片付ける。
      const known = new Set(Array.from(home.keys(), item => item.dataset.orderId));
      Object.keys(placement).forEach(saved => { if (!known.has(saved)) delete placement[saved]; });
      if (home.get(row) === to) delete placement[id]; else placement[id] = to.name;
      try { localStorage.setItem(PLACEMENT_KEY, JSON.stringify(placement)); } catch (_) { /* 保存できないことは save() が伝える。 */ }
    }
    save('「' + nameOf(row) + '」を「' + labelOf(to) + '」へ移しました。', from, to);
    document.dispatchEvent(new CustomEvent('webui:row-group'));
  }

  // 保存後に無くなった大項目や、見分けられないアプリは、元の大項目に置く。
  function restorePlacement() {
    const placement = readPlacement();
    const all = Array.from(home.keys());
    all.forEach(row => {
      const id = row.dataset.orderId;
      if (!id || !Object.prototype.hasOwnProperty.call(placement, id)) return;
      if (all.filter(other => other.dataset.orderId === id).length !== 1) return;
      const list = lists.find(item => item.name === placement[id]);
      if (list && list !== home.get(row)) list.body.append(row);
    });
  }

  function restoreOrder(list) {
    const {body} = list;
    const members = Array.from(body.rows);
    try {
      let raw = localStorage.getItem(list.key);
      const legacy = raw === null;
      // Read the old group without overwriting it so the other groups can still inherit their order.
      if (legacy) for (const from of (body.dataset.orderFrom || '').split(' ').filter(Boolean)) {
        raw = localStorage.getItem(PREFIX + from);
        if (raw !== null) break;
      }
      if (raw === null) raw = localStorage.getItem('webui.row-order.v1');
      let saved = raw === null ? null : JSON.parse(raw);
      const ids = members.map(r => r.dataset.orderId);
      if (legacy && Array.isArray(saved) && saved.every(id => typeof id === 'string') && new Set(saved).size === saved.length && saved.filter(id => id.startsWith('spacer:')).length <= MAX_SPACERS) {
        const known = new Set(ids);
        saved = saved.filter(id => known.has(id) || (list.name === 'other' && id.startsWith('spacer:')));
      }
      const duplicateIds = new Set(ids).size !== ids.length || ids.some(id => !id);
      const invalidList = raw !== null && (!Array.isArray(saved) ||
        saved.some(id => typeof id !== 'string') ||
        saved.filter(id => id.startsWith('spacer:')).length > MAX_SPACERS ||
        new Set(saved).size !== saved.length);
      if (duplicateIds || invalidList) {
        list.invalid = true;
        if (status) status.textContent = '保存順を安全に復元できないため初期順で表示しています。保存データは保持しています。';
      } else if (saved) {
        const remaining = new Map(members.map(r => [r.dataset.orderId, r]));
        body.replaceChildren();
        for (const id of saved) {
          if (id.startsWith('spacer:')) {
            body.append(createSpacerRow(id));
          } else if (remaining.has(id)) {
            body.append(remaining.get(id));
            remaining.delete(id);
          }
        }
        remaining.forEach(r => body.append(r));
      }
    } catch (_) {
      list.invalid = true;
      if (status) status.textContent = '保存順を読み取れないため初期順で表示しています。保存データは保持しています。';
    }
    refresh(list);
  }

  lists.forEach(list => list.original.forEach(initAppRow));
  restorePlacement();
  lists.forEach(restoreOrder);

  /* ---------- ドラッグ ---------- */
  // FLIP: 並びを変え、各要素を今の見た目の位置から新しい位置へ滑らせる。
  function slide(items, move) {
    const first = items.map(item => item.getBoundingClientRect());
    move();
    items.forEach(item => { item.style.transition = 'none'; item.style.transform = ''; });
    const shifts = items.map((item, i) => {
      const last = item.getBoundingClientRect();
      return [first[i].left - last.left, first[i].top - last.top];
    });
    items.forEach((item, i) => {
      const [dx, dy] = shifts[i];
      if (dx || dy) item.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
    });
    if (items.length) items[0].offsetHeight; // 強制リフローで開始位置を確定
    items.forEach((item, i) => {
      item.style.transition = shifts[i][0] || shifts[i][1] ? SLIDE : '';
      item.style.transform = '';
    });
  }

  const visible = list => !list.group || !list.group.hidden;
  // 大項目をまたぐ移動では、後ろの大項目もずれるため、見えている見出しとカードを全部滑らせる。
  const everything = () => lists.filter(visible).flatMap(list =>
    [headingOf(list), ...(isOpen(list) ? rowsOf(list) : [])]).filter(Boolean);

  function barBottom() {
    const bar = document.querySelector('.theme-bar');
    return bar ? bar.getBoundingClientRect().bottom : 0;
  }

  // 一覧の中の座標で一番近い要素。offsetLeft/offsetTop は CSS transform の影響を受けない。
  function nearest(items, mx, my) {
    let closest = null, minDistance = Infinity;
    items.forEach(r => {
      let dist = Math.hypot(mx - (r.offsetLeft + r.offsetWidth / 2), my - (r.offsetTop + r.offsetHeight / 2));
      // 現在のプレースホルダー位置に吸着バイアス（ヒステリシス）を付与し、
      // 別のカードの中心に明確に近づくまで、現在の位置をキープする
      if (r === drag.placeholder) dist *= 0.65; // 35%の吸着バイアスでチャタリング・ちらつきを完全防止
      if (dist < minDistance) { minDistance = dist; closest = r; }
    });
    return closest;
  }

  // 指やマウスの位置に合わせて、着地先の大項目と、その中の位置を決める。
  function aim() {
    const x = drag.x, y = Math.min(Math.max(drag.y, barBottom() + 1), innerHeight - 1);
    const list = lists.find(item => {
      if (!item.group || !visible(item)) return false;
      const box = item.group.getBoundingClientRect();
      return y >= box.top && y <= box.bottom;
    }) || drag.list;
    const entering = list !== drag.list;
    if (!entering && !isOpen(list)) return;

    const bodyRect = list.body.getBoundingClientRect();
    const mx = x - bodyRect.left, my = y - bodyRect.top;
    const items = Array.from(list.body.children).filter(r => r !== drag.row);

    if (entering) {
      let before = null;
      if (isOpen(list) && items.length) {
        const item = nearest(items, mx, my);
        const above = my < item.offsetTop || (my <= item.offsetTop + item.offsetHeight && mx < item.offsetLeft + item.offsetWidth / 2);
        before = above ? item : item.nextElementSibling;
      }
      const from = drag.list;
      slide(everything(), () => {
        // 抜けた大項目を縮めると、行き先が指の下からずれる。離すまで高さを保つ。
        if (isOpen(from)) from.body.style.minHeight = from.body.offsetHeight + 'px';
        list.body.insertBefore(drag.placeholder, before);
      });
      drag.list = list;
      from.group.classList.remove('drop-target');
      if (list !== drag.from) list.group.classList.add('drop-target');
      refresh(from);
      refresh(list);
      return;
    }

    // 最も近いのが現在のプレースホルダーなら、何もしない（安定静止）
    const closest = nearest(items, mx, my);
    if (!closest || closest === drag.placeholder) return;
    // プレースホルダーより後方の要素に向かって移動したなら、その要素の後ろへ
    // プレースホルダーより前方の要素に向かって移動したなら、その要素の前へ
    const before = items.indexOf(drag.placeholder) < items.indexOf(closest) ? closest.nextElementSibling : closest;
    if (drag.placeholder === before || drag.placeholder.nextElementSibling === before) return;
    slide(items.filter(r => r !== drag.placeholder), () => list.body.insertBefore(drag.placeholder, before));
    refresh(list);
  }

  // 指やマウスが止まっていても、画面端では離れた大項目へ向かってスクロールを続ける。
  function tick() {
    if (!drag || !drag.active) return;
    const edge = 65, up = barBottom() + edge - drag.y, down = drag.y - (innerHeight - edge);
    const speed = depth => Math.min(16, 4 + depth * .2);
    const before = window.scrollY;
    if (up > 0 && drag.y < drag.startY - 6) window.scrollBy(0, -speed(up));
    else if (down > 0 && drag.y > drag.startY + 6) window.scrollBy(0, speed(down));
    if (window.scrollY !== before) aim();
    drag.frame = requestAnimationFrame(tick);
  }

  function start() {
    const {row} = drag;
    drag.active = true;

    // 移動前の矩形を正確に記録
    const box = row.getBoundingClientRect();

    // プレースホルダーを元の位置に配置
    const ph = document.createElement('tr');
    ph.className = 'drag-placeholder ' + (isSpacer(row) ? 'spacer-placeholder' : 'app-placeholder');
    const td = document.createElement('td');
    td.colSpan = 4;
    ph.append(td);
    ph.style.height = box.height + 'px';
    ph.style.minHeight = box.height + 'px';
    drag.placeholder = ph;
    drag.from.body.insertBefore(ph, row);

    // ドラッグ要素をグリッドフローから完全に切り離し、fixed で浮かせる（瞬間移動・ズレの完全防止）。
    // 指の操作が途切れないよう、離すまで元の大項目の中に置いたままにする。
    row.classList.add('row-dragging');
    Object.assign(row.style, {
      position: 'fixed', left: box.left + 'px', top: box.top + 'px', width: box.width + 'px', height: box.height + 'px',
      margin: '0', zIndex: '9999', pointerEvents: 'none', transition: '',
    });

    document.documentElement.classList.add('ordering');
    try { drag.handle.setPointerCapture(drag.id); } catch (_) {}
    drag.frame = requestAnimationFrame(tick);
  }

  function finish(cancelled) {
    if (!drag) return;
    const d = drag;
    if (d.active && !cancelled) aim(); // 素早く離したときも、最後の位置まで反映する。
    drag = null;
    if (cancelled && status) status.textContent = '移動を取り消しました。';
    if (!d.active) return;

    cancelAnimationFrame(d.frame);
    const {row, from, list} = d;
    const heading = headingOf(list);
    // 離した場所（閉じた大項目や取り消しでは見出し）を、片付けた後も画面の同じ高さに保つ。
    const landed = !cancelled && isOpen(list);
    const top = (landed ? d.placeholder : heading).getBoundingClientRect().top;

    if (!cancelled) list.body.insertBefore(row, d.placeholder);
    d.placeholder.remove();
    row.classList.remove('row-dragging');
    ['position', 'left', 'top', 'width', 'height', 'margin', 'zIndex', 'pointerEvents'].forEach(name => { row.style[name] = ''; });
    document.documentElement.classList.remove('ordering');
    try { if (d.handle.hasPointerCapture(d.id)) d.handle.releasePointerCapture(d.id); } catch (_) {}
    lists.forEach(item => {
      item.body.style.minHeight = '';
      if (item.group) item.group.classList.remove('drop-target');
      [headingOf(item), ...item.body.rows].forEach(el => { if (el) { el.style.transform = ''; el.style.transition = ''; } });
      refresh(item);
    });
    window.scrollBy(0, (landed ? row : heading).getBoundingClientRect().top - top);

    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 120);
    (landed || cancelled ? d.handle : heading).focus({preventScroll: true});
    if (cancelled) return;
    if (list === from) save('順序を保存しました。', list);
    else saveMove(row, from, list);
  }

  lists.forEach(list => {
    const {body} = list;
    body.addEventListener('dragstart', e => {
      if (e.target.closest('.row-handle')) e.preventDefault();
    });

    body.addEventListener('click', e => {
      if (suppressClick && e.target.closest('.row-handle')) {
        e.preventDefault();
        e.stopPropagation();
        suppressClick = false;
      }
    }, true);

    body.addEventListener('pointerdown', e => {
      if (e.target.closest('.spacer-remove')) return;
      const handle = e.target.closest('.row-handle');
      if (!handle || e.button !== 0 || !e.isPrimary || drag) return;
      if (document.getElementById('filter-bar')?.dataset.queryActive === 'true') return;
      drag = {
        row: handle.closest('tr'), handle, from: list, list, id: e.pointerId,
        startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY,
        active: false, placeholder: null, frame: 0,
      };
    });

    body.addEventListener('pointermove', e => {
      if (!drag || e.pointerId !== drag.id) return;
      drag.x = e.clientX;
      drag.y = e.clientY;
      const dx = drag.x - drag.startX, dy = drag.y - drag.startY;
      if (!drag.active) {
        if (Math.hypot(dx, dy) < 6) return;
        start();
      }
      // fixed な要素を移動量 (dx, dy) でピタッとマウスに追従！
      drag.row.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(1.03)`;
      aim();
    });

    // 概要トグルスイッチの開閉
    body.addEventListener('change', e => {
      if (e.target.matches('.desc-switch')) {
        const cell = e.target.closest('td');
        if (cell) {
          const text = cell.querySelector('.desc-text');
          if (text) text.hidden = !e.target.checked;
        }
      }
    });
  });

  // 移動開始前に一覧の外で離した場合も、操作中の状態を解除する。
  window.addEventListener('pointerup', e => {
    if (!drag || e.pointerId !== drag.id) return;
    if (drag.active) { drag.x = e.clientX; drag.y = e.clientY; }
    finish(false);
  });
  window.addEventListener('pointercancel', e => { if (drag && e.pointerId === drag.id) finish(true); });
  window.addEventListener('blur', () => finish(true));

  // キーボード移動時もFLIPアニメーション。大項目の端でさらに動かすと、隣の大項目へ移る。
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && drag) { e.preventDefault(); finish(true); return; }
    const handle = e.target.closest('.row-handle');
    const row = handle && handle.closest('tr');
    const from = row && listOf(row);
    if (!from || !e.altKey || !['ArrowUp', 'ArrowDown'].includes(e.key) || drag) return;
    e.preventDefault();
    const up = e.key === 'ArrowUp';
    const sibling = up ? row.previousElementSibling : row.nextElementSibling;
    if (sibling) {
      slide(rowsOf(from), () => from.body.insertBefore(row, up ? sibling : sibling.nextElementSibling));
      handle.focus();
      save('順序を保存しました。', from);
      return;
    }
    if (!from.group) return;
    const groups = Array.from(document.querySelectorAll('.app-group')).filter(group => !group.hidden);
    const next = groups[groups.indexOf(from.group) + (up ? -1 : 1)];
    const to = next && lists.find(list => list.group === next);
    if (!to) return;
    next.open = true; // 続けて動かせるよう、移った先を見せる。
    slide(everything(), () => to.body.insertBefore(row, up ? null : to.body.rows[0] || null));
    handle.focus();
    saveMove(row, from, to);
  });

  // 隙間のマスを追加するボタン
  const spacerList = lists.find(list => list.name === 'other');
  if (addSpacer && spacerList) {
    addSpacer.addEventListener('click', () => {
      if (lists.flatMap(rowsOf).filter(isSpacer).length >= MAX_SPACERS) {
        if (status) status.textContent = '隙間は100個まで追加できます。';
        return;
      }
      spacerList.body.append(createSpacerRow());
      save('隙間のマスを追加しました。ドラッグして任意の位置へ移動できます。', spacerList);
    });
  }

  // 初期順に戻すボタン。別の大項目へ移したアプリも、元の大項目へ戻す。
  if (reset) {
    reset.addEventListener('click', () => {
      finish(true);
      const moved = Array.from(home).some(([row, list]) => listOf(row) !== list);
      lists.forEach(list => list.body.replaceChildren());
      lists.forEach(list => {
        list.original.forEach(r => list.body.append(r));
        const ids = list.original.map(r => r.dataset.orderId);
        list.invalid = ids.some(id => !id) || new Set(ids).size !== ids.length;
      });
      try { if (localStorage.getItem(PLACEMENT_KEY) !== null) localStorage.removeItem(PLACEMENT_KEY); } catch (_) {}
      save('初期順に戻しました。', ...lists);
      if (moved) document.dispatchEvent(new CustomEvent('webui:row-group'));
    });
  }

  /* ---------- 大項目（教材・本棚など）の並べ替え ----------
     見出し左端のつまみは指でもマウスでも、見出し全体はマウスで動かせる。
     指で見出しに触れたときは、これまでどおりスクロールと開閉を優先する。 */
  (function () {
    // data-fixed の「停止中」は並べ替えの対象にせず、常に一番下に置く。
    const sortable = '.app-group:not([data-fixed])';
    const initial = Array.from(document.querySelectorAll(sortable));
    if (initial.length < 2) return;
    const parent = initial[0].parentNode;
    const end = initial[initial.length - 1].nextElementSibling;
    const key = 'webui.group-order.v1';
    const status = document.getElementById('order-status');
    const root = document.documentElement;
    const idOf = group => group.dataset.group;
    const current = () => Array.from(parent.querySelectorAll(sortable));
    const headingOf = group => group.querySelector('summary');
    const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const SLIDE = 'transform .22s cubic-bezier(.2, 0, 0, 1)';
    let drag = null, suppressClick = false;

    function place(order) {
      order.forEach(group => parent.insertBefore(group, end));
      changed();
    }
    function changed() {
      orderStates.set(parent, current().every((group, i) => group === initial[i]));
      updateReset();
      document.dispatchEvent(new CustomEvent('webui:group-order'));
    }
    function save(message) {
      changed();
      try { localStorage.setItem(key, JSON.stringify(current().map(idOf))); }
      catch (_) { message += ' このブラウザでは保存できないため、再読込で元に戻ります。'; }
      if (status) status.textContent = message;
    }

    // 保存後に増えた大項目は、初期の並びで直前にある大項目の後ろへ入れる。
    function restore() {
      let saved = null;
      try { saved = JSON.parse(localStorage.getItem(key)); } catch (_) {}
      if (!Array.isArray(saved)) return;
      const order = [];
      saved.forEach(id => {
        const group = initial.find(item => idOf(item) === id);
        if (group && !order.includes(group)) order.push(group);
      });
      initial.forEach((group, i) => {
        if (!order.includes(group)) order.splice(i ? order.indexOf(initial[i - 1]) + 1 : 0, 0, group);
      });
      place(order);
    }

    // 絞り込み中は隠れた大項目との前後が分からないため、並べ替えを止める。
    function blocked() {
      const filtering = document.getElementById('filter-bar')?.dataset.queryActive === 'true' || initial.some(group => group.hidden);
      if (filtering && status) status.textContent = '絞り込み中は大項目を並べ替えできません。「すべて」に戻してください。';
      return filtering;
    }

    // 並びを変え、ほかの大項目を今の見た目の位置から新しい位置へ滑らせる。
    function slide(items, move) {
      const before = new Map(items.map(item => [item, item.getBoundingClientRect().top]));
      move();
      if (calm()) return;
      items.forEach(item => { item.style.transition = 'none'; item.style.transform = ''; });
      const deltas = items.map(item => before.get(item) - item.getBoundingClientRect().top);
      items.forEach((item, i) => { if (deltas[i]) item.style.transform = `translate3d(0, ${deltas[i]}px, 0)`; });
      parent.offsetHeight; // 強制リフローで開始位置を確定
      items.forEach((item, i) => { item.style.transition = deltas[i] ? SLIDE : ''; item.style.transform = ''; });
    }

    function start() {
      const d = drag, group = d.group;
      const box = headingOf(group).getBoundingClientRect();
      d.active = true;
      d.top = box.top;
      d.others = current().filter(item => item !== group);
      root.classList.add('ordering', 'group-ordering');
      const height = headingOf(group).offsetHeight;
      d.placeholder = document.createElement('div');
      d.placeholder.className = 'group-placeholder';
      d.placeholder.style.height = height + 'px';
      // 見出しだけに縮めても、つかんだ見出しが画面上の同じ高さに残るようにする。
      d.offset = document.createElement('div');
      parent.insertBefore(d.offset, current()[0]);
      parent.insertBefore(d.placeholder, group);
      group.classList.add('group-dragging');
      Object.assign(group.style, {left: box.left - 10 + 'px', top: box.top + 'px', width: box.width + 20 + 'px'});
      const scroll = d.placeholder.getBoundingClientRect().top + window.scrollY - box.top;
      d.offset.style.height = Math.max(0, -scroll) + 'px';
      window.scrollTo(0, Math.max(0, scroll));
      try { d.handle.setPointerCapture(d.id); } catch (_) {}
      d.frame = requestAnimationFrame(tick);
    }

    function follow() {
      const d = drag;
      const dy = d.y - d.startY;
      d.group.style.transform = `translate3d(0, ${dy}px, 0) scale(1.01)`;
      // 見出しの6割まで重なったら入れ替える。戻りにも余裕があるため、境目でちらつかない。
      const slack = d.placeholder.offsetHeight * .4;
      const drift = d.top + dy - d.placeholder.getBoundingClientRect().top;
      const near = d.others.map(item => [item, item.offsetTop - d.placeholder.offsetTop]);
      const step = drift > 0
        ? near.filter(([, distance]) => distance > 0 && drift > distance - slack).pop()
        : near.find(([, distance]) => distance < 0 && drift < distance + slack);
      if (!step) return;
      slide(d.others, () => parent.insertBefore(d.placeholder, drift > 0 ? step[0].nextElementSibling : step[0]));
    }

    // 指やマウスが止まっていても、画面端では見出しが残る側へスクロールを続ける。
    function tick() {
      if (!drag || !drag.active || drag.settling) return;
      const edge = 60, bar = document.querySelector('.theme-bar');
      const top = bar ? bar.getBoundingClientRect().bottom : 0;
      const rects = [drag.placeholder, ...drag.others].map(item => item.getBoundingClientRect());
      if (drag.y < top + edge && Math.min(...rects.map(r => r.top)) < top) window.scrollBy(0, -8);
      else if (drag.y > innerHeight - edge && Math.max(...rects.map(r => r.bottom)) > innerHeight) window.scrollBy(0, 8);
      follow();
      drag.frame = requestAnimationFrame(tick);
    }

    function finish(cancelled) {
      if (!drag || drag.settling) return;
      const d = drag;
      if (!d.active) { drag = null; return; }
      if (!cancelled) follow(); // 素早く離したときも、最後の位置まで反映する。
      d.settling = true;
      cancelAnimationFrame(d.frame);
      suppressClick = true;
      if (cancelled) slide(d.others, () => parent.insertBefore(d.placeholder, d.group));
      const target = d.placeholder.getBoundingClientRect().top;
      if (!calm()) {
        d.group.style.transition = 'transform .16s ease-out';
        d.group.style.transform = `translate3d(0, ${target - d.top}px, 0)`;
      }
      setTimeout(() => {
        parent.insertBefore(d.group, d.placeholder);
        d.placeholder.remove();
        d.offset.remove();
        d.group.classList.remove('group-dragging');
        [d.group, ...d.others].forEach(item => ['left', 'top', 'width', 'transform', 'transition'].forEach(name => { item.style[name] = ''; }));
        root.classList.remove('ordering', 'group-ordering');
        try { if (d.handle.hasPointerCapture(d.id)) d.handle.releasePointerCapture(d.id); } catch (_) {}
        drag = null;
        // 中身を戻した後も、離した見出しを同じ高さに保つ。
        window.scrollBy(0, headingOf(d.group).getBoundingClientRect().top - target);
        headingOf(d.group).focus({preventScroll: true});
        if (cancelled) { if (status) status.textContent = '移動を取り消しました。'; }
        else save('大項目の順序を保存しました。');
      }, calm() ? 0 : 170);
    }

    initial.forEach(group => {
      const heading = headingOf(group);
      heading.setAttribute('aria-describedby', 'order-help');
      const grip = document.createElement('span');
      grip.className = 'group-grip';
      grip.setAttribute('aria-hidden', 'true');
      grip.title = 'ドラッグで大項目を移動';
      grip.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>';
      heading.append(grip);
      heading.addEventListener('pointerdown', e => {
        if (drag || e.button !== 0 || !e.isPrimary) return;
        const onGrip = grip.contains(e.target);
        if (!onGrip && e.pointerType !== 'mouse') return;
        drag = {group, handle: onGrip ? grip : heading, id: e.pointerId, startY: e.clientY, startX: e.clientX, y: e.clientY, active: false};
      });
      heading.addEventListener('dragstart', e => e.preventDefault());
      heading.addEventListener('keydown', e => {
        if (e.target !== heading || !e.altKey || !['ArrowUp', 'ArrowDown'].includes(e.key) || drag) return;
        e.preventDefault();
        if (blocked()) return;
        const order = current();
        const up = e.key === 'ArrowUp';
        const other = order[order.indexOf(group) + (up ? -1 : 1)];
        if (!other) return;
        slide(order, () => parent.insertBefore(group, up ? other : other.nextSibling));
        heading.focus({preventScroll: true});
        heading.scrollIntoView({block: 'nearest'});
        save('大項目の順序を保存しました。');
      });
    });

    document.addEventListener('pointermove', e => {
      if (!drag || e.pointerId !== drag.id || drag.settling) return;
      drag.y = e.clientY;
      if (drag.active) return;
      if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 6) return;
      if (blocked()) { drag = null; suppressClick = true; return; }
      start();
    });
    window.addEventListener('pointerup', e => {
      if (!drag || e.pointerId !== drag.id) return;
      if (!drag.settling) drag.y = e.clientY;
      finish(false);
    });
    window.addEventListener('pointercancel', e => { if (drag && e.pointerId === drag.id) finish(true); });
    window.addEventListener('blur', () => finish(true));
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && drag && drag.active) { e.preventDefault(); finish(true); } });
    // 移動の終わりに出るクリックで、大項目を開閉しない。キー操作のクリック（detail が 0）は止めない。
    document.addEventListener('pointerdown', () => { suppressClick = false; }, true);
    document.addEventListener('click', e => {
      if (!suppressClick || !e.detail || !e.target.closest || !e.target.closest('.app-group > summary')) return;
      suppressClick = false;
      e.preventDefault();
      e.stopImmediatePropagation();
    }, true);

    const reset = document.getElementById('reset-order');
    if (reset) reset.addEventListener('click', () => {
      try { localStorage.removeItem(key); } catch (_) {}
      place(initial);
    });
    restore();
  })();
})();
