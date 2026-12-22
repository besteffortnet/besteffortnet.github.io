/* 行順はこのブラウザ内に保存。
   2列グリッド対応、position:fixedフローティングドラッグ（瞬間移動・ズレの完全防止）、
   リアルタイムプレースホルダー、FLIPスライドアニメーション、隙間マス対応。 */
(function () {
  'use strict';
  const orderStates = new Map();
  function updateReset() {
    const reset = document.getElementById('reset-order');
    if (reset) reset.disabled = Array.from(orderStates.values()).every(Boolean);
  }
  document.querySelectorAll('tbody[data-order-group]').forEach(function (body) {
  const original = Array.from(body.rows);
  const prefix = 'webui.row-order.v2.';
  const key = prefix + (body.dataset.orderStorage || body.dataset.orderGroup);
  const status = document.getElementById('order-status');
  const reset = document.getElementById('reset-order');
  const addSpacer = document.getElementById('add-spacer');
  const rows = () => Array.from(body.rows).filter(r => !r.classList.contains('drag-placeholder') && r.style.position !== 'fixed');
  const maxSpacers = 100;
  let drag = null, suppressClick = false, invalidSavedOrder = false;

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
      tr.remove();
      refresh();
      save('隙間のマスを削除しました。');
    });

    td.append(label, removeBtn);
    tr.append(td);
    return tr;
  }

  original.forEach(initAppRow);

  function refresh() {
    let count = 0;
    rows().forEach(r => {
      if (r.classList.contains('app-card')) {
        count++;
        const num = r.querySelector('.row-number');
        if (num) num.textContent = count;
      }
    });
    if (reset) {
      const current = rows();
      const hasSpacer = current.some(r => r.classList.contains('spacer-slot'));
      orderStates.set(body, !invalidSavedOrder && !hasSpacer && current.every((r, i) => r === original[i]));
      updateReset();
    }
  }

  function save(message) {
    refresh();
    if (invalidSavedOrder) {
      if (status) status.textContent = message + ' 保存済みの順序を保護しています。保存を再開するには初期順に戻してください。';
      return;
    }
    try { localStorage.setItem(key, JSON.stringify(rows().map(r => r.dataset.orderId))); }
    catch (_) { message += ' このブラウザでは保存できないため、再読込で元に戻ります。'; }
    if (status) status.textContent = message;
  }

  try {
    let raw = localStorage.getItem(key);
    const legacy = raw === null;
    // Read the old group without overwriting it so the other groups can still inherit their order.
    if (legacy) for (const from of (body.dataset.orderFrom || '').split(' ').filter(Boolean)) {
      raw = localStorage.getItem(prefix + from);
      if (raw !== null) break;
    }
    if (raw === null) raw = localStorage.getItem('webui.row-order.v1');
    let saved = raw === null ? null : JSON.parse(raw);
    if (legacy && Array.isArray(saved) && saved.every(id => typeof id === 'string') && new Set(saved).size === saved.length && saved.filter(id => id.startsWith('spacer:')).length <= maxSpacers) {
      const ids = new Set(original.map(r => r.dataset.orderId));
      saved = saved.filter(id => ids.has(id) || (body.dataset.orderGroup === 'other' && typeof id === 'string' && id.startsWith('spacer:')));
    }
    const ids = original.map(r => r.dataset.orderId);
    const duplicateIds = new Set(ids).size !== ids.length || ids.some(id => !id);
    const invalidList = raw !== null && (!Array.isArray(saved) ||
      saved.some(id => typeof id !== 'string') ||
      saved.filter(id => id.startsWith('spacer:')).length > maxSpacers ||
      new Set(saved).size !== saved.length);
    if (duplicateIds || invalidList) {
      invalidSavedOrder = true;
      if (status) status.textContent = '保存順を安全に復元できないため初期順で表示しています。保存データは保持しています。';
    } else if (saved) {
      const remaining = new Map(original.map(r => [r.dataset.orderId, r]));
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
    invalidSavedOrder = true;
    if (status) status.textContent = '保存順を読み取れないため初期順で表示しています。保存データは保持しています。';
  }
  refresh();

  function cleanupTransforms() {
    Array.from(body.children).forEach(r => {
      if (!drag || r !== drag.row) {
        r.style.transform = '';
        r.style.transition = '';
      }
    });
  }

  // プレースホルダーの挿入位置更新とFLIPアニメーション
  function updatePlaceholder(clientX, clientY) {
    if (!drag || !drag.placeholder) return;

    const bodyRect = body.getBoundingClientRect();
    const mx = clientX - bodyRect.left;
    const my = clientY - bodyRect.top;

    // グリッド内の全要素（プレースホルダーを含む、ドラッグ中のfixed行は除く）
    const gridItems = Array.from(body.children).filter(r => r !== drag.row);
    if (gridItems.length <= 1) return;

    const pIndex = gridItems.indexOf(drag.placeholder);
    if (pIndex === -1) return;

    // 各要素の静的中心座標（offsetLeft/offsetTop は CSS transform の影響を受けない）
    let closestItem = null;
    let minDistance = Infinity;

    gridItems.forEach((r, idx) => {
      const cx = r.offsetLeft + r.offsetWidth / 2;
      const cy = r.offsetTop + r.offsetHeight / 2;
      let dist = Math.hypot(mx - cx, my - cy);

      // 現在のプレースホルダー位置に吸着バイアス（ヒステリシス）を付与
      // 別のカードの中心に明確に近づくまで、現在の位置をキープする
      if (idx === pIndex) {
        dist *= 0.65; // 35%の吸着バイアスでチャタリング・ちらつきを完全防止
      }

      if (dist < minDistance) {
        minDistance = dist;
        closestItem = r;
      }
    });

    // 最も近いのが現在のプレースホルダーなら、何もしない（安定静止）
    if (!closestItem || closestItem === drag.placeholder) {
      return;
    }

    const tIndex = gridItems.indexOf(closestItem);
    // 挿入先の計算:
    // プレースホルダーより後方の要素に向かって移動したなら、その要素の後ろへ
    // プレースホルダーより前方の要素に向かって移動したなら、その要素の前へ
    const nextSibling = (pIndex < tIndex) ? closestItem.nextElementSibling : closestItem;

    // すでにその位置にある場合は何もしない
    if (drag.placeholder === nextSibling || drag.placeholder.nextElementSibling === nextSibling) {
      return;
    }

    // FLIP: 移動前の全グリッド要素の画面上Rectを記録
    const firstRects = new Map();
    gridItems.forEach(r => {
      if (r !== drag.placeholder) {
        firstRects.set(r, r.getBoundingClientRect());
      }
    });

    // DOM 移動
    body.insertBefore(drag.placeholder, nextSibling);
    refresh();

    // FLIP アニメーション適用（滑らかに退避移動）
    gridItems.forEach(r => {
      if (r === drag.placeholder) return;
      const first = firstRects.get(r);
      if (!first) return;
      const last = r.getBoundingClientRect();
      const dx = first.left - last.left;
      const dy = first.top - last.top;

      if (dx !== 0 || dy !== 0) {
        r.style.transition = 'none';
        r.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
        r.offsetHeight; // 強制リフローで初期位置を確定
        r.style.transition = 'transform 0.22s cubic-bezier(0.2, 0, 0, 1)';
        r.style.transform = '';
      }
    });
  }

  function finish(cancelled) {
    if (!drag) return;
    const d = drag; drag = null;

    if (d.placeholder) {
      if (!cancelled) {
        body.insertBefore(d.row, d.placeholder);
      }
      d.placeholder.remove();
    }

    if (cancelled) {
      body.replaceChildren();
      d.before.forEach(r => body.append(r));
    }

    // fixed スタイルを完全にリセット
    d.row.classList.remove('row-dragging');
    d.row.style.position = '';
    d.row.style.left = '';
    d.row.style.top = '';
    d.row.style.width = '';
    d.row.style.height = '';
    d.row.style.margin = '';
    d.row.style.zIndex = '';
    d.row.style.transform = '';
    d.row.style.pointerEvents = '';
    document.documentElement.classList.remove('ordering');

    try {
      if (d.handle.hasPointerCapture(d.id)) d.handle.releasePointerCapture(d.id);
    } catch (_) {}

    cleanupTransforms();
    refresh();

    if (d.active) {
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 120);
      d.handle.focus({preventScroll:true});
      if (!cancelled) save('順序を保存しました。');
    }
    if (cancelled && status) status.textContent = '移動を取り消しました。';
  }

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
    if (document.getElementById('filter-bar')?.dataset.queryActive === 'true') {
      return;
    }
    const row = handle.closest('tr');
    drag = {
      row,
      handle,
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      before: rows(),
      active: false,
      placeholder: null,
      initialBox: null
    };
  });

  body.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;

    if (!drag.active) {
      if (Math.hypot(dx, dy) < 6) return;
      drag.active = true;

      // 移動前の矩形を正確に記録
      const box = drag.row.getBoundingClientRect();
      drag.initialBox = box;

      // プレースホルダーの生成と配置
      const ph = document.createElement('tr');
      ph.className = 'drag-placeholder ' + (drag.row.classList.contains('spacer-slot') ? 'spacer-placeholder' : 'app-placeholder');
      const td = document.createElement('td');
      td.colSpan = 4;
      ph.append(td);
      ph.style.height = box.height + 'px';
      ph.style.minHeight = box.height + 'px';

      drag.placeholder = ph;
      // 元の位置にプレースホルダーを配置
      body.insertBefore(ph, drag.row);

      // ドラッグ要素をグリッドフローから完全に切り離し、fixed で浮かせる（瞬間移動・ズレの完全防止）
      drag.row.classList.add('row-dragging');
      drag.row.style.position = 'fixed';
      drag.row.style.left = box.left + 'px';
      drag.row.style.top = box.top + 'px';
      drag.row.style.width = box.width + 'px';
      drag.row.style.height = box.height + 'px';
      drag.row.style.margin = '0';
      drag.row.style.zIndex = '9999';
      drag.row.style.pointerEvents = 'none';

      document.documentElement.classList.add('ordering');
      try { drag.handle.setPointerCapture(e.pointerId); } catch (_) {}
    }

    // fixed な要素を移動量 (dx, dy) でピタッとマウスに追従！
    drag.row.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(1.03)`;

    // 画面端の自動スクロール
    const edge = 65, y = e.clientY;
    if (y < edge) window.scrollBy(0, -10);
    else if (y > innerHeight - edge) window.scrollBy(0, 10);

    // プレースホルダーの移動と周囲要素のFLIPスライド
    updatePlaceholder(e.clientX, e.clientY);
  });

  // 移動開始前に一覧の外で離した場合も、操作中の状態を解除する。
  window.addEventListener('pointerup', e => { if (drag && e.pointerId === drag.id) finish(false); });
  window.addEventListener('pointercancel', e => { if (drag && e.pointerId === drag.id) finish(true); });
  window.addEventListener('blur', () => finish(true));

  // キーボード移動時もFLIPアニメーション
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && drag) { e.preventDefault(); finish(true); return; }
    const handle = e.target.closest('.row-handle');
    if (!handle || !body.contains(handle) || !e.altKey || !['ArrowUp', 'ArrowDown'].includes(e.key) || drag) return;
    e.preventDefault();
    const row = handle.closest('tr');
    const isPrev = e.key === 'ArrowUp';
    const sibling = isPrev ? row.previousElementSibling : row.nextElementSibling;
    if (!sibling) return;

    const firstRects = new Map();
    rows().forEach(r => firstRects.set(r, r.getBoundingClientRect()));

    body.insertBefore(row, isPrev ? sibling : sibling.nextElementSibling);
    refresh();

    rows().forEach(r => {
      const first = firstRects.get(r);
      if (!first) return;
      const last = r.getBoundingClientRect();
      const dx = first.left - last.left;
      const dy = first.top - last.top;
      if (dx !== 0 || dy !== 0) {
        r.style.transition = 'none';
        r.style.transform = `translate(${dx}px, ${dy}px)`;
        r.offsetHeight;
        r.style.transition = 'transform 0.22s cubic-bezier(0.2, 0, 0, 1)';
        r.style.transform = '';
      }
    });

    handle.focus();
    save('順序を保存しました。');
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

  // 隙間のマスを追加するボタン
  if (addSpacer && body.dataset.orderGroup === 'other') {
    addSpacer.addEventListener('click', () => {
      if (rows().filter(r => r.classList.contains('spacer-slot')).length >= maxSpacers) {
        if (status) status.textContent = '隙間は100個まで追加できます。';
        return;
      }
      const spacer = createSpacerRow();
      body.append(spacer);
      refresh();
      save('隙間のマスを追加しました。ドラッグして任意の位置へ移動できます。');
    });
  }

  // 初期順に戻すボタン
  if (reset) {
    reset.addEventListener('click', () => {
      finish(true);
      body.replaceChildren();
      original.forEach(r => body.append(r));
      const ids = original.map(r => r.dataset.orderId);
      invalidSavedOrder = ids.some(id => !id) || new Set(ids).size !== ids.length;
      save('初期順に戻しました。');
    });
  }
  });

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
