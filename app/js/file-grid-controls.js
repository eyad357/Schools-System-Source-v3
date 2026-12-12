/* ════════════════════════════════════════════════════════════
   FILE GRID CONTROLS — بحث / فلترة بنوع الملف / فرز / ترتيب يدوي بالسحب
   ────────────────────────────────────────────────────────────
   يعيد رسم قائمة الملفات المحمّلة أصلًا (window.__lastFilesByCode[code]) على جهة العميل
   فلا طلبات شبكة إضافية للبحث/الفرز/الفلترة. يستخدم buildFileCard(code, file) الموجود.

   • الفلترة: «الكل» + أنواع الملفات الموجودة فعلًا في المؤشر فقط (مع العدد) — اختيار واحد.
   • الفرز: الاسم / التاريخ / الحجم / النوع / «ترتيبي (يدوي)».
   • الترتيب اليدوي: ضغط مطوّل بالماوس على ملف ثم سحبه إلى مكانه. يُحفظ في الخادم
     (PUT /api/files-order/:code) ويرجع كما هو بعد إغلاق البرنامج. الملفات الجديدة تُضاف في النهاية.
     يعمل مع الفلترة/البحث: تُعاد ترتيب الملفات الظاهرة فقط وتبقى المخفية في أماكنها.
   ════════════════════════════════════════════════════════════ */

const FileGridControls = (function () {
  'use strict';

  const FILTER_ORDER = ['pdf', 'word', 'excel', 'csv', 'powerpoint', 'image', 'video', 'audio', 'text', 'archive', 'other'];
  const LONG_PRESS_MS = 180;   // مدة الضغط المطوّل قبل بدء السحب
  const MOVE_TOLERANCE = 7;    // حركة أكبر من هذا قبل انتهاء المدة = ليس سحبًا مقصودًا

  function meta(cat) { return FileSupportPolicy.getCategoryMeta(cat); }
  function filterBucket(name) { return FileSupportPolicy.getCategory(name); }

  // code -> { search, sortField, sortDir, filter:null|category }
  const state = new Map();
  function getState(code) {
    if (!state.has(code)) state.set(code, { search: '', sortField: 'manual', sortDir: 'asc', filter: null, cwd: '' });
    return state.get(code);
  }
  const allFilesOf = (code) => (window.__lastFilesByCode && window.__lastFilesByCode[code]) || [];
  const allDirsOf = (code) => (window.__lastDirsByCode && window.__lastDirsByCode[code]) || [];
  const parentOf = (rel) => (rel.lastIndexOf('/') >= 0 ? rel.slice(0, rel.lastIndexOf('/')) : '');
  const baseOf = (rel) => rel.slice(rel.lastIndexOf('/') + 1);
  const inScope = (rel, cwd) => !cwd || rel.startsWith(cwd + '/');
  /** عناصر مجلد واحد (مجلدات فرعية مباشرة + ملفات مباشرة). */
  function childrenOf(code, parent) {
    const out = [];
    allDirsOf(code).forEach((d) => { if (d.parent === parent) out.push({ kind: 'dir', key: d.rel, data: d }); });
    allFilesOf(code).forEach((f) => { if (f.dir === parent || (f.dir === undefined && parent === '')) out.push({ kind: 'file', key: f.name, data: f }); });
    return out;
  }
  const savedOrder = (code) => ((window.__fileOrderByCode && window.__fileOrderByCode[code]) || []);

  // الأقسام المستقلة («من نحن؟»/«سجل التقويم»/«الاستبانات») تُخزَّن تحت
  // مفتاح 'section:<id>' في نفس الخرائط تمامًا — نفس الشغل بالضبط، وكل
  // الاختلاف هنا هو اختيار مسار الـAPI الصحيح حسب نوع المفتاح فقط:
  //   مؤشر:  PUT /api/files-order/:code          DELETE /api/folder/:code/:rel
  //   قسم:   PUT /api/sections/:id/files-order   DELETE /api/sections/:id/folder/:rel
  const isSection = (code) => typeof code === 'string' && code.startsWith('section:');
  const sectionIdOf = (code) => code.slice('section:'.length);
  const orderUrl = (code) => isSection(code) ? `/api/sections/${encodeURIComponent(sectionIdOf(code))}/files-order` : `/api/files-order/${encodeURIComponent(code)}`;
  const folderUrl = (code, rel) => isSection(code) ? `/api/sections/${encodeURIComponent(sectionIdOf(code))}/folder/${encodeURIComponent(rel)}` : `/api/folder/${encodeURIComponent(code)}/${encodeURIComponent(rel)}`;
  const afterDataChange = (code) => { // تحديث القائمة بعد حذف مجلد/ترتيب: نفس دالتي تحميل كل نوع
    if (isSection(code)) { if (typeof loadSectionFiles === 'function') loadSectionFiles(sectionIdOf(code)); }
    else { if (typeof loadFiles === 'function') loadFiles(code); if (typeof loadStats === 'function') loadStats(); }
  };

  let drag = null;            // الجلسة الجارية للسحب (إن وُجدت)
  let pendingRender = null;   // إعادة رسم مؤجَّلة لحين انتهاء السحب
  let suppressClickUntil = 0;

  function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  const toast = (m, t) => { if (typeof showToast === 'function') showToast(m, t); };

  function mountToolbar(code) {
    const el = document.getElementById(`ev-toolbar-${code}`);
    if (!el) return;
    if (el.querySelector('.fgc-row')) { bindDelegation(); return; }
    el.innerHTML = `
      <div class="fgc-row">
        <input class="fgc-search" id="fgc-search-${code}" placeholder="🔎 ابحث بالاسم…" autocomplete="off">
        <span class="fgc-result-count" id="fgc-count-${code}"></span>
      </div>
      <div class="fgc-crumbs" id="fgc-crumbs-${code}" style="display:none"></div>
      <div class="fgc-chips" id="fgc-chips-${code}" role="group" aria-label="تصفية حسب نوع الملف"></div>
      <div class="fgc-hint" id="fgc-hint-${code}"></div>`;
    const s = getState(code);
    el.querySelector('.fgc-search').value = s.search || ''; // بدون #id: مفتاح القسم فيه ':' لا يصلح محدّدًا
    bindDelegation();
  }

  // تفويض الأحداث على مستوى المستند: يعمل حتى لو أُعيد بناء/نسخ عنصر الشريط (فلا تضيع المستمعات).
  let delegated = false, searchTimer = 0;
  function bindDelegation() {
    if (delegated) return; delegated = true;
    const ctx = (t) => { const tb = t && t.closest && t.closest('.fgc-toolbar'); return tb ? { tb, code: tb.id.replace(/^ev-toolbar-/, '') } : null; };
    document.addEventListener('input', (e) => {
      const c = ctx(e.target); if (!c || !e.target.classList.contains('fgc-search')) return;
      const code = c.code, v = e.target.value.trim().toLowerCase();
      clearTimeout(searchTimer); searchTimer = setTimeout(() => { getState(code).search = v; render(code); }, 160);
    });
    document.addEventListener('click', (e) => {
      const c = ctx(e.target); if (!c) return;
      const s = getState(c.code);
      const crumb = e.target.closest('.fgc-crumb');
      if (crumb) { goTo(c.code, crumb.dataset.cwd || ''); return; }
      const chip = e.target.closest('.fgc-chip');
      if (chip) { s.filter = chip.dataset.filter === 'all' ? null : chip.dataset.filter; render(c.code); }
    });
  }

  // البحث بالاسم فقط (اسم الملف/المجلد نفسه — لا الامتداد ولا النوع ولا التاريخ ولا الحجم ولا اسم المجلد الأب).
  const nameOf = (rel) => rel.slice(rel.lastIndexOf('/') + 1).toLowerCase();
  const itemName = (it) => (it.kind === 'dir' ? it.data.name : baseOf(it.data.name));

  /** الترتيب اليدوي: ما له موضع محفوظ بترتيبه، والباقي (جديد) في النهاية: المجلدات أولًا ثم الملفات بترتيب وصولها. */
  function manualSorted(code, items) {
    const idx = new Map(); savedOrder(code).forEach((n, i) => { if (!idx.has(n)) idx.set(n, i); });
    const known = items.filter((it) => idx.has(it.key)).sort((a, b) => idx.get(a.key) - idx.get(b.key));
    const rest = items.filter((it) => !idx.has(it.key));
    return known.concat(rest.filter((it) => it.kind === 'dir').sort((a, b) => a.data.name.localeCompare(b.data.name, 'ar')), rest.filter((it) => it.kind === 'file'));
  }

  // الترتيب دائمًا: ما رتّبته بيدك يبقى كما هو، والباقي (الجديد) في النهاية بتاريخ الرفع الأحدث أولًا، والمجلدات قبل الملفات.
  const sortItems = (code, items) => manualSorted(code, items);

  /** ما يظهر الآن: داخل المجلد الحالي عرض عادي؛ مع بحث/فلتر: كل ما تحته (بكل المستويات) كقائمة واحدة. */
  function visibleItems(code, s) {
    if (s.search || s.filter) {
      let files = allFilesOf(code).filter((f) => inScope(f.name, s.cwd));
      if (s.filter) files = files.filter((f) => filterBucket(f.name) === s.filter);
      if (s.search) files = files.filter((f) => nameOf(f.name).includes(s.search));
      let out = files.map((f) => ({ kind: 'file', key: f.name, data: f }));
      if (s.search && !s.filter) {
        allDirsOf(code).filter((d) => inScope(d.rel, s.cwd) && nameOf(d.rel).includes(s.search)).forEach((d) => out.push({ kind: 'dir', key: d.rel, data: d }));
      }
      return sortItems(code, out, s);
    }
    return sortItems(code, childrenOf(code, s.cwd), s);
  }

  /** أزرار الفلترة: «الكل» + الأنواع الموجودة فعلًا (تحت المجلد الحالي) مع عدد كل نوع. */
  function renderChips(code, scopeFiles, s) {
    const box = document.getElementById(`fgc-chips-${code}`); if (!box) return;
    const counts = {}; scopeFiles.forEach((f) => { const b = filterBucket(f.name); counts[b] = (counts[b] || 0) + 1; });
    if (s.filter && !counts[s.filter]) s.filter = null;
    const present = FILTER_ORDER.filter((k) => counts[k]);
    const chip = (k, label, n) => `<button type="button" class="fgc-chip${(s.filter || 'all') === k ? ' active' : ''}" data-filter="${k}" aria-pressed="${(s.filter || 'all') === k}">${label} <span class="fgc-chip-n">${n}</span></button>`;
    box.innerHTML = chip('all', 'الكل', scopeFiles.length) + (present.length > 1 || s.filter ? present.map((k) => chip(k, `${meta(k).icon} ${meta(k).labelAr}`, counts[k])).join('') : '');
    // نوع واحد فقط → «الكل» يكفي ولا داعي لأزرار مكرَّرة.
    box.style.display = present.length > 1 ? '' : 'none';
  }

  function renderCrumbs(code, s) {
    let box = document.getElementById(`fgc-crumbs-${code}`);
    if (!box) { const tb = document.getElementById(`ev-toolbar-${code}`); const row = tb && tb.querySelector('.fgc-row'); if (!row) return; box = document.createElement('div'); box.className = 'fgc-crumbs'; box.id = `fgc-crumbs-${code}`; row.after(box); }
    if (!allDirsOf(code).length && !s.cwd) { box.style.display = 'none'; box.innerHTML = ''; return; }
    const parts = s.cwd ? s.cwd.split('/') : [];
    let acc = '';
    box.innerHTML = `<button type="button" class="fgc-crumb${parts.length ? '' : ' current'}" data-cwd="">🏠 كل الملفات</button>` + parts.map((p, i) => {
      acc = acc ? `${acc}/${p}` : p;
      return `<span class="fgc-crumb-sep">›</span><button type="button" class="fgc-crumb${i === parts.length - 1 ? ' current' : ''}" data-cwd="${esc(acc)}">📁 ${esc(p)}</button>`;
    }).join('');
    box.style.display = '';
  }

  function goTo(code, cwd) {
    const s = getState(code);
    s.cwd = cwd; s.search = ''; s.filter = null;
    const inp = document.getElementById(`fgc-search-${code}`); if (inp) inp.value = '';
    lastSig[code] = null; render(code);
  }

  function buildFolderCard(code, d) {
    const card = document.createElement('div');
    card.className = 'file-card fgc-folder-card';
    const subs = allDirsOf(code).filter((x) => x.parent === d.rel).length;
    card.innerHTML = `
      <div class="file-card-icon fgc-folder-icon">📁</div>
      <div class="file-card-name" title="${esc(d.rel)}">${esc(d.name)}</div>
      <div class="file-card-meta">${d.files} ملف${subs ? ` · ${subs} مجلد` : ''}</div>
      <div class="file-card-del" title="حذف المجلد بكل ما فيه">🗑</div>`;
    card.onclick = () => goTo(code, d.rel);
    card.querySelector('.file-card-del').onclick = (e) => deleteFolder(e, code, d);
    card.oncontextmenu = (e) => e.preventDefault();
    return card;
  }

  async function deleteFolder(e, code, d) {
    e.stopPropagation();
    if (!confirm(`⚠️ هل تريد حذف المجلد "${d.name}" بكل ما فيه (${d.files} ملف)؟\nلا يمكن التراجع عن هذا الحذف.`)) return;
    try {
      const r = await fetch(`${typeof API === 'string' ? API : ''}${folderUrl(code, d.rel)}`, { method: 'DELETE' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      toast('🗑 تم حذف المجلد');
      afterDataChange(code);
    } catch (err) { toast('❌ فشل حذف المجلد', 'error'); }
  }

  const lastSig = {}, renderToken = {};
  function render(code) {
    if (drag && drag.code === code) { pendingRender = code; return; } // لا نُعيد الرسم أثناء السحب
    const body = document.getElementById(`ev-body-${code}`); if (!body) return;
    const files = allFilesOf(code), dirs = allDirsOf(code);
    if (!files.length && !dirs.length) return; // loadFiles() يرسم حالة «لا توجد ملفات»
    const s = getState(code);
    if (s.cwd && !dirs.some((d) => d.rel === s.cwd)) s.cwd = ''; // المجلد الحالي حُذف/لم يعد موجودًا
    const scopeFiles = files.filter((f) => inScope(f.name, s.cwd));
    renderCrumbs(code, s);
    renderChips(code, scopeFiles, s);
    const visible = visibleItems(code, s);
    const flat = !!(s.search || s.filter);
    const sameParent = new Set(visible.map((it) => parentOf(it.key))).size <= 1;
    const canDrag = visible.length > 1 && sameParent;

    const countEl = document.getElementById(`fgc-count-${code}`);
    if (countEl) countEl.textContent = flat ? `${visible.length} من ${scopeFiles.length}` : `${scopeFiles.length} ملف`;
    const hint = document.getElementById(`fgc-hint-${code}`);
    if (hint) hint.textContent = canDrag ? '💡 لترتيب الملفات والمجلدات بيدك: اضغط مطولًا على العنصر ثم اسحبه إلى مكانه.' : (flat && visible.length > 1 ? '💡 الترتيب اليدوي متاح داخل المجلد نفسه (بدون بحث/فلتر).' : '');

    if (!visible.length) {
      body.innerHTML = `<div class="evidence-empty"><div class="evidence-empty-icon">${flat ? '🔍' : '📭'}</div><div class="evidence-empty-text">${flat ? 'لا توجد ملفات مطابقة للبحث/الفلتر الحالي' : 'هذا المجلد فارغ'}</div></div>`;
      lastSig[code] = null;
      return;
    }
    // لو لم يتغير شيء (نفس الملفات/الترتيب/الفلتر/المجلد) لا نعيد بناء الشبكة: يمنع الوميض والتعليق عند تحديثات الخادم المتكررة.
    const sig = visible.map((it) => it.key + '|' + (it.kind === 'dir' ? it.data.files + '|' + it.data.modified : it.data.size + '|' + it.data.modified)).join('\n') + '#' + s.sortField + s.sortDir + '@' + s.cwd + (canDrag ? '1' : '0');
    if (body.querySelector('.fgc-grid') && lastSig[code] === sig) return;
    lastSig[code] = sig;
    const token = (renderToken[code] = (renderToken[code] || 0) + 1);
    const grid = document.createElement('div');
    grid.className = 'file-grid fgc-grid';
    body.innerHTML = '';
    body.appendChild(grid);
    attachReorder(code, grid, canDrag);
    // بناء البطاقات على دفعات صغيرة حتى لا تتجمّد الواجهة مع مئات الملفات.
    let i = 0; const CHUNK = 24;
    const step = () => {
      if (renderToken[code] !== token || !grid.isConnected) return;
      const frag = document.createDocumentFragment();
      for (const end = Math.min(i + CHUNK, visible.length); i < end; i++) {
        const it = visible[i];
        const c = it.kind === 'dir' ? buildFolderCard(code, it.data) : buildFileCard(code, it.data);
        if (it.kind === 'file' && flat && it.data.dir) { const pth = document.createElement('div'); pth.className = 'fgc-path'; pth.textContent = '📁 ' + it.data.dir; pth.title = it.data.dir; c.querySelector('.file-card-name').after(pth); }
        c.dataset.name = it.key; frag.appendChild(c);
      }
      grid.appendChild(frag);
      if (i < visible.length) requestAnimationFrame(step);
    };
    step();
  }

  // ════════════ الترتيب اليدوي بالضغط المطوّل والسحب ════════════
  function attachReorder(code, grid, canDrag) {
    grid.addEventListener('dragstart', (e) => e.preventDefault()); // لا سحب أصلي للصور/الروابط
    grid.addEventListener('click', (e) => { if (Date.now() < suppressClickUntil) { e.stopPropagation(); e.preventDefault(); } }, true);
    grid.addEventListener('pointerdown', (e) => {
      if (!canDrag || e.button !== 0 || e.pointerType === 'touch' || drag) return;
      const card = e.target.closest('.file-card');
      if (!card || e.target.closest('.file-card-del')) return;
      const name = card.dataset.name; let last = { x: e.clientX, y: e.clientY }, timer = null;
      const stop = () => { clearTimeout(timer); document.removeEventListener('pointermove', mv, true); document.removeEventListener('pointerup', stop, true); document.removeEventListener('pointercancel', stop, true); };
      const mv = (ev) => { last = { x: ev.clientX, y: ev.clientY }; if (Math.hypot(last.x - e.clientX, last.y - e.clientY) > MOVE_TOLERANCE) stop(); };
      document.addEventListener('pointermove', mv, true); document.addEventListener('pointerup', stop, true); document.addEventListener('pointercancel', stop, true);
      timer = setTimeout(() => { stop(); beginDrag(code, name, last); }, LONG_PRESS_MS);
    });
  }

  function beginDrag(code, name, pt) {
    lastSig[code] = null; // بعد السحب يجب أن يُعاد رسم الشبكة دائمًا
    const s = getState(code);
    
    const body = document.getElementById(`ev-body-${code}`), grid = body && body.querySelector('.fgc-grid'); if (!grid) return;
    const card = Array.from(grid.children).find((c) => c.dataset.name === name); if (!card) return;
    const parent = parentOf(name);
    const rect = card.getBoundingClientRect();
    const ghost = card.cloneNode(true); ghost.classList.add('fgc-ghost'); ghost.style.width = rect.width + 'px';
    document.body.appendChild(ghost);
    card.classList.add('fgc-placeholder'); document.body.classList.add('fgc-dragging-body');
    drag = { code, card, grid, ghost, dx: pt.x - rect.left, dy: pt.y - rect.top, x: pt.x, y: pt.y, parent, base: manualSorted(code, childrenOf(code, parent)).map((it) => it.key), startOrder: Array.from(grid.children), raf: 0 };
    moveGhost();
    document.addEventListener('pointermove', onDragMove, true); document.addEventListener('pointerup', onDragEnd, true);
    document.addEventListener('pointercancel', onDragCancel, true); document.addEventListener('keydown', onDragKey, true);
    drag.raf = requestAnimationFrame(autoScroll);
  }
  function moveGhost() { drag.ghost.style.left = (drag.x - drag.dx) + 'px'; drag.ghost.style.top = (drag.y - drag.dy) + 'px'; }
  function onDragMove(e) {
    if (!drag) return; e.preventDefault();
    drag.x = e.clientX; drag.y = e.clientY; moveGhost(); reorderAt(drag.x, drag.y);
  }
  function reorderAt(x, y) {
    const hit = document.elementsFromPoint(x, y).map((n) => n.closest && n.closest('.file-card')).find((c) => c && c !== drag.card && c.parentNode === drag.grid);
    if (!hit) return;
    const cards = Array.from(drag.grid.children);
    if (cards.indexOf(drag.card) < cards.indexOf(hit)) hit.after(drag.card); else hit.before(drag.card);
  }
  function scroller(el) {
    for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) { const o = getComputedStyle(n).overflowY; if ((o === 'auto' || o === 'scroll') && n.scrollHeight > n.clientHeight) return n; }
    return document.scrollingElement || document.documentElement;
  }
  function autoScroll() {
    if (!drag) return;
    const sc = scroller(drag.grid), r = sc === document.scrollingElement || sc === document.documentElement ? { top: 0, bottom: innerHeight } : sc.getBoundingClientRect();
    const EDGE = 70; let v = 0;
    if (drag.y < r.top + EDGE) v = -Math.ceil((r.top + EDGE - drag.y) / 5); else if (drag.y > r.bottom - EDGE) v = Math.ceil((drag.y - (r.bottom - EDGE)) / 5);
    if (v) { sc.scrollTop += Math.max(-24, Math.min(24, v)); reorderAt(drag.x, drag.y); }
    drag.raf = requestAnimationFrame(autoScroll);
  }
  function endSession() {
    cancelAnimationFrame(drag.raf); drag.ghost.remove(); drag.card.classList.remove('fgc-placeholder'); document.body.classList.remove('fgc-dragging-body');
    document.removeEventListener('pointermove', onDragMove, true); document.removeEventListener('pointerup', onDragEnd, true);
    document.removeEventListener('pointercancel', onDragCancel, true); document.removeEventListener('keydown', onDragKey, true);
    suppressClickUntil = Date.now() + 350;
  }
  function onDragEnd() {
    if (!drag) return;
    const d = drag, names = Array.from(d.grid.children).map((c) => c.dataset.name);
    endSession(); drag = null;
    commitOrder(d.code, d.parent, d.base, names);
    if (pendingRender) { const c = pendingRender; pendingRender = null; render(c); }
  }
  function onDragCancel() { abort(); }
  function onDragKey(e) { if (e.key === 'Escape') { e.preventDefault(); abort(); } }
  function abort() { // إلغاء: يعود كل شيء كما كان
    if (!drag) return; const d = drag; d.startOrder.forEach((c) => d.grid.appendChild(c)); endSession(); drag = null;
    if (pendingRender) { const c = pendingRender; pendingRender = null; render(c); }
  }

  /** يدمج ترتيب الظاهرين الجدد في ترتيب إخوتهم (نفس المجلد)، ويُبقي ترتيب بقية المجلدات كما هو، ثم يحفظ. */
  async function commitOrder(code, parent, base, visibleNames) {
    const vis = new Set(visibleNames); let k = 0;
    const next = base.map((n) => (vis.has(n) ? visibleNames[k++] : n));
    if (next.join('\u0000') === base.join('\u0000')) return; // لم يتغير شيء
    const prev = savedOrder(code);
    const full = prev.filter((n) => parentOf(n) !== parent).concat(next);
    window.__fileOrderByCode = window.__fileOrderByCode || {}; window.__fileOrderByCode[code] = full;
    try {
      const r = await fetch(`${typeof API === 'string' ? API : ''}${orderUrl(code)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ order: full }) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      toast('✅ حُفظ الترتيب');
    } catch (err) {
      window.__fileOrderByCode[code] = prev; lastSig[code] = null; render(code);
      toast('⚠️ تعذر حفظ الترتيب. حاول مرة أخرى.', 'error');
    }
  }

  return { mountToolbar, render, getState, getCwd: (code) => getState(code).cwd || '' };
})();
