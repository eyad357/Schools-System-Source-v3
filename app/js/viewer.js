/* ════════════════════════════════════════════════════════════
   PROFESSIONAL DOCUMENT VIEWER — Phase 1.5
   ────────────────────────────────────────────────────────────
   Additive module. Exposes a single global `Viewer` object with
   `Viewer.open(code, file)` / `Viewer.close()`.
   Does not read or write anything the rest of the app depends on;
   it only fetches the same file bytes the old modal already used
   (`/api/file/:code/:name`) and renders them locally in-page using
   bundled libraries (pdf.js, mammoth.js, SheetJS, JSZip) — no
   backend changes, no CDN calls, everything served same-origin.
   ════════════════════════════════════════════════════════════ */

const Viewer = (function () {
  'use strict';

  const VAPI = ''; // same-origin, mirrors API in index.html

  // File-type classification (category, icon, label, preview capability)
  // all comes from FileSupportPolicy (app/js/file-support-policy.js) — the
  // single source of truth shared with the backend, the uploader, and
  // every other screen that shows a file icon/label. Do not reintroduce a
  // local extension map here.
  function extOf(name) { return FileSupportPolicy.getExtension(name); }
  function categoryOf(name) { return FileSupportPolicy.getCategory(name); }

  // ── PPTX layout-approximation logic now lives in its own specialized
  // engine, app/js/viewers/pptx-viewer.js (Phase 7.5 shell/engine split —
  // see that file's header comment for the ctx contract). renderPptx()
  // below is the shell-side adapter: it stays in the renderersByEngine
  // table under the same name so the dispatch table and the existing
  // regression guards (scripts/viewer-lifecycle-test.js) keep working
  // unchanged, but the actual OOXML parsing/positioning logic is no
  // longer duplicated here.

  // Section-based files ("من نحن؟" / "سجل التقويم") have no indicator code —
  // they're addressed by a fixed sectionId instead (see server/routes/sections.js
  // and app/index.html's openSectionFile()). Reusing this SAME viewer for them
  // just means resolving the right same-origin file URL/label from that
  // sectionId instead of an indicator code; nothing else about the viewer
  // (rendering, zoom, search, info panel, etc.) changes. See Viewer.openSection().
  const SECTION_LABEL = { about: 'من نحن؟', 'calendar-log': 'سجل التقويم', 'evaluation-report': 'تقرير التقويم المدرسي', surveys: 'الاستبانات', nafs: 'تحليل نافس', gat: 'تحليل القدرات والتحصيلي' };
  function isSectionCode(code) { return typeof code === 'string' && code.startsWith('section:'); }
  function sectionIdOf(code) { return code.slice('section:'.length); }
  function urlForCode(code, file) {
    if (isSectionCode(code)) {
      return `${VAPI}/api/sections/${sectionIdOf(code)}/file/${encodeURIComponent(file.name)}`;
    }
    return `${VAPI}/api/file/${code}/${encodeURIComponent(file.name)}`;
  }

  function fmtBytes(n) {
    if (n == null) return '—';
    // The evidence-listing API (server/services/evidenceService.js
    // listFiles()) returns BOTH a raw byte count (`bytes`) and an
    // already human-formatted string (`size`, e.g. "12.4 KB") — callers
    // are expected to prefer `bytes` and only pass `size` as a last
    // resort. If a pre-formatted string still arrives here, use it
    // as-is instead of running byte math on it (which produced the
    // "NaN KB" display bug: `'12.4 KB' / 1024` is NaN).
    if (typeof n === 'string' && !/^\d+$/.test(n.trim())) return n;
    n = Number(n);
    if (!Number.isFinite(n)) return '—';
    if (n < 1024) return n + ' B';
    const u = ['KB', 'MB', 'GB']; let i = -1;
    do { n /= 1024; i++; } while (n >= 1024 && i < u.length - 1);
    return n.toFixed(n < 10 ? 2 : 1) + ' ' + u[i];
  }
  function fmtDate(d) {
    if (!d) return '—';
    try { return new Date(d).toLocaleString('ar-EG', { dateStyle: 'medium', timeStyle: 'short' }); }
    catch { return String(d); }
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // ── module state ──
  let dom = null;
  let state = null;
  // Generic extension points any specialized viewer engine can use via its
  // ctx object — NOT pptx-specific. A render function may register at most
  // one of each; the shell invokes/clears them itself so an engine never
  // has to know about (or duplicate) cleanupPrevious()/onKeydown().
  let extraKeyHandler = null; // (KeyboardEvent) => boolean — return true if handled (stops the shell's own key handling for that event)
  let extraCleanup = null;    // () => void — called once by cleanupPrevious() before the next file opens or the viewer closes

  // ── المرحلة 3: حماية من النتائج المتأخرة + إلغاء أعمال الرسم + تحرير الموارد ──
  // open() يستبدل الحالة العامة `state`؛ أي رندرر غير متزامن (PDF/Word/Excel/نص/PPTX) كان يكمل بعد وصول بياناته ويكتب
  // في الواجهة الحالية محتوى ملف سابق. كل رندرر يلتقط حالته عند البدء ويتحقق بعد كل await (stale).
  let pdfGen = 0;                 // رقم دورة رسم صفحات PDF (يزيد مع كل إعادة رسم/إغلاق/فتح)
  const activeTasks = new Set();  // RenderTask الجارية (للإلغاء عند الإغلاق/إعادة الرسم)
  let pdfThumbObserver = null;
  const thumbTasks = new Set(); // مهام المصغّرات: لا تُلغى عند إعادة رسم الصفحات (تكبير/تدوير) بل عند الإغلاق فقط (المرحلة 4)
  async function runTask(task, set) {
    const tasks = set || activeTasks;
    tasks.add(task);
    try { await task.promise; return true; }
    catch (e) { if (e && e.name === 'RenderingCancelledException') return false; throw e; }
    finally { tasks.delete(task); }
  }
  function cancelTasks() { for (const t of activeTasks) { try { t.cancel(); } catch (_) { /* ignore */ } } activeTasks.clear(); }
  function cancelThumbTasks() { for (const t of thumbTasks) { try { t.cancel(); } catch (_) { /* ignore */ } } thumbTasks.clear(); }
  // دمج النقرات المتكررة (تكبير/تصغير): أول نقرة تُنفَّذ فورًا، وما يليها خلال النافذة يُدمج في تنفيذ واحد أخير بالقيمة النهائية (المرحلة 4)
  function makeCoalescer(fn, ms) {
    let timer = null, pending = false;
    function tick() { timer = null; if (pending) { pending = false; fn(); timer = setTimeout(tick, ms); } }
    return { call() { if (timer) { pending = true; return; } fn(); timer = setTimeout(tick, ms); }, cancel() { if (timer) clearTimeout(timer); timer = null; pending = false; } };
  }
  const ZOOM_COALESCE_MS = 250;
  const pdfZoomCo = makeCoalescer(() => { if (state && !state.closed) renderAllPdfPages(); }, ZOOM_COALESCE_MS);
  // تحرير الـcanvas (الذاكرة الخلفية ليست في ذاكرة JS) والمحتوى بعد الإغلاق بدل بقائه حيًا حتى الفتح التالي
  function releaseContent() {
    if (!dom) return;
    // c.remove(): pdf.js يحتفظ بمرجع للـcanvas (سياق الرسم) فكان يُبقي معه شجرة الصفحات كلها (wrap/الحاوية) حيّة بعد الإغلاق
    try { [dom.content, dom.sidebar].forEach((root) => root.querySelectorAll('canvas').forEach((c) => { c.width = 0; c.height = 0; c.remove(); })); } catch (_) { /* ignore */ }
    try { dom.content.querySelectorAll('img').forEach((i) => { i.removeAttribute('src'); }); } catch (_) { /* ignore */ }
    dom.content.innerHTML = ''; dom.sidebar.innerHTML = '';
  }

  function freshState() {
    return {
      code: null, file: null, url: null, category: null,
      zoom: 1, rotation: 0, pdfRotation: 0,
      pdfDoc: null, pdfScaleBase: 1, pdfPages: [], pdfCurrentPage: 1,
      searchOpen: false, searchHits: [], searchIndex: -1, searchSource: null,
      objectUrls: [], pan: { x: 0, y: 0, dragging: false },
      abort: null,
      galleryFiles: null, galleryIndex: -1,
    };
  }
  // Remembers the last-viewed PDF page per file for this app session only
  // (same ephemeral-by-design tradeoff as recent-views: a browsing nicety,
  // not data worth persisting to disk or round-tripping to the server).
  const lastPdfPage = new Map();

  // ══════════════════════════════════════════════════════════
  // DOM SCAFFOLD (built once, reused)
  // ══════════════════════════════════════════════════════════
  function ensureDOM() {
    if (dom) return dom;
    const overlay = document.createElement('div');
    overlay.className = 'dv-overlay';
    overlay.id = 'dv-overlay';
    overlay.innerHTML = `
      <div class="dv-topbar">
        <div class="dv-title-wrap">
          <span class="dv-icon" id="dv-icon">📄</span>
          <div>
            <div class="dv-filename" id="dv-filename"></div>
            <div class="dv-subtitle" id="dv-subtitle"></div>
          </div>
        </div>
        <div class="dv-toolbar" id="dv-toolbar"></div>
        <div class="dv-actions">
          <button class="dv-btn dv-btn-icon-only" id="dv-info-btn" title="معلومات الملف">ℹ️ معلومات</button>
          <button class="dv-btn dv-btn-icon-only" id="dv-fullscreen-btn" title="ملء الشاشة (F)">⛶</button>
          <a class="dv-btn dv-btn-icon-only" id="dv-download-btn" download title="تحميل">⬇</a>
          <button class="dv-btn dv-btn-close" id="dv-close-btn" title="إغلاق (Esc)">✕ إغلاق</button>
        </div>
      </div>
      <div class="dv-search-bar" id="dv-search-bar" hidden>
        <input id="dv-search-input" placeholder="بحث في المستند…" autocomplete="off">
        <span id="dv-search-count"></span>
        <button class="dv-btn dv-btn-icon-only" id="dv-search-prev" title="السابق">▲</button>
        <button class="dv-btn dv-btn-icon-only" id="dv-search-next" title="التالي">▼</button>
        <button class="dv-btn dv-btn-icon-only" id="dv-search-close" title="إغلاق البحث">✕</button>
      </div>
      <div class="dv-body-wrap">
        <div class="dv-sidebar" id="dv-sidebar" hidden></div>
        <div class="dv-content" id="dv-content"></div>
        <div class="dv-info-panel" id="dv-info-panel" hidden></div>
      </div>
      <div class="dv-statusbar" id="dv-statusbar"><span id="dv-status-left"></span><span id="dv-status-right"></span></div>
    `;
    document.body.appendChild(overlay);

    dom = {
      overlay,
      icon: overlay.querySelector('#dv-icon'),
      filename: overlay.querySelector('#dv-filename'),
      subtitle: overlay.querySelector('#dv-subtitle'),
      toolbar: overlay.querySelector('#dv-toolbar'),
      infoBtn: overlay.querySelector('#dv-info-btn'),
      fsBtn: overlay.querySelector('#dv-fullscreen-btn'),
      dlBtn: overlay.querySelector('#dv-download-btn'),
      closeBtn: overlay.querySelector('#dv-close-btn'),
      searchBar: overlay.querySelector('#dv-search-bar'),
      searchInput: overlay.querySelector('#dv-search-input'),
      searchCount: overlay.querySelector('#dv-search-count'),
      searchPrev: overlay.querySelector('#dv-search-prev'),
      searchNext: overlay.querySelector('#dv-search-next'),
      searchClose: overlay.querySelector('#dv-search-close'),
      sidebar: overlay.querySelector('#dv-sidebar'),
      content: overlay.querySelector('#dv-content'),
      infoPanel: overlay.querySelector('#dv-info-panel'),
      statusLeft: overlay.querySelector('#dv-status-left'),
      statusRight: overlay.querySelector('#dv-status-right'),
    };

    dom.closeBtn.addEventListener('click', close);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
    dom.fsBtn.addEventListener('click', toggleFullscreen);
    dom.infoBtn.addEventListener('click', toggleInfoPanel);
    dom.searchClose.addEventListener('click', closeSearch);
    dom.searchPrev.addEventListener('click', () => stepSearch(-1));
    dom.searchNext.addEventListener('click', () => stepSearch(1));
    dom.searchInput.addEventListener('input', () => runSearch(dom.searchInput.value));
    dom.searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') stepSearch(e.shiftKey ? -1 : 1);
      if (e.key === 'Escape') closeSearch();
    });
    document.addEventListener('keydown', onKeydown);

    return dom;
  }

  function onKeydown(e) {
    if (!dom || !dom.overlay.classList.contains('open')) return;
    if (extraKeyHandler && extraKeyHandler(e)) return;
    if (e.key === 'Escape') {
      if (state.searchOpen) closeSearch(); else close();
    } else if (e.key === 'f' || e.key === 'F') {
      if (document.activeElement !== dom.searchInput) toggleFullscreen();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault(); openSearch();
    } else if (e.key === '+' || e.key === '=') {
      if (document.activeElement !== dom.searchInput) { zoomBy(0.15); e.preventDefault(); }
    } else if (e.key === '-') {
      if (document.activeElement !== dom.searchInput) { zoomBy(-0.15); e.preventDefault(); }
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      if (state.category === 'image' && document.activeElement !== dom.searchInput) {
        navigateGallery(e.key === 'ArrowLeft' ? -1 : 1);
        e.preventDefault();
      }
    }
  }

  // ══════════════════════════════════════════════════════════
  // OPEN / CLOSE
  // ══════════════════════════════════════════════════════════
  function open(code, file) {
    ensureDOM();
    cleanupPrevious();
    state = freshState();
    state.code = code;
    state.file = file;
    state.category = categoryOf(file.name);
    state.url = urlForCode(code, file);

    if (state.category === 'image') {
      const siblings = (window.__lastFilesByCode && window.__lastFilesByCode[code]) || [];
      state.galleryFiles = siblings.filter(f => categoryOf(f.name) === 'image');
      state.galleryIndex = state.galleryFiles.findIndex(f => f.name === file.name);
      if (state.galleryIndex === -1) { state.galleryFiles = [file]; state.galleryIndex = 0; }
    }

    dom.filename.textContent = file.base || file.name;
    dom.subtitle.textContent = `${FileSupportPolicy.labelFor(file.name)} · ${fmtBytes(file.bytes ?? file.size)}`;
    dom.icon.textContent = FileSupportPolicy.iconFor(file.name);
    dom.dlBtn.href = state.url;
    dom.dlBtn.download = file.base || file.name;
    dom.toolbar.innerHTML = '';
    dom.sidebar.hidden = true;
    dom.sidebar.innerHTML = '';
    dom.infoPanel.hidden = true;
    dom.content.className = 'dv-content';
    dom.content.innerHTML = '';
    dom.statusLeft.textContent = '';
    dom.statusRight.textContent = '';
    closeSearch(true);
    buildInfoPanel();

    dom.overlay.classList.add('open');

    // Which render function handles a file is driven by its policy entry's
    // preview.engine (FileSupportPolicy), not a hand-maintained per-category
    // table — adding/changing a format's preview capability only requires
    // editing app/js/file-support-policy.js.
    const renderersByEngine = {
      'pdfjs': renderPdf,
      'native-image': renderImage,
      'native-media-video': renderVideo,
      'native-media-audio': renderAudio,
      'mammoth': renderWordDocx,
      'sheetjs': renderExcel,
      'pptx-text-extract': renderPptx,
      'plaintext': renderText,
    };
    const policy = FileSupportPolicy.getPolicy(state.file.name);
    if (policy && policy.preview.supported && renderersByEngine[policy.preview.engine]) {
      renderersByEngine[policy.preview.engine]();
    } else if (policy && policy.fallback === 'external-open') {
      renderUnsupportedOffice();
    } else {
      renderFallback();
    }
  }

  function close() {
    if (!dom) return;
    dom.overlay.classList.remove('open');
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    cleanupPrevious();
  }

  // تغيير حجم نافذة التطبيق: يعيد العارض الملاءمة تلقائيًا ما دام المستخدم لم يكبّر/يصغّر يدويًا (مؤجَّل لتفادي إعادة الرسم المتكررة)
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    if (!state || state.closed || !state.autoFit) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (!state || state.closed || !state.autoFit) return;
      if (state.category === 'pdf' && state.pdfDoc) fitPdf(state.autoFit);
      else if (state.category === 'image') fitImage();
    }, 180);
  });

  function cleanupPrevious() {
    if (!state) return;
    state.closed = true; // أي عملية غير متزامنة التقطت هذه الحالة تعتبر نفسها قديمة بعد الإغلاق (المرحلة 3)
    if (extraCleanup) { try { extraCleanup(); } catch {} extraCleanup = null; }
    extraKeyHandler = null;
    state.objectUrls.forEach(u => { try { URL.revokeObjectURL(u); } catch {} });
    if (state.pdfDoc && typeof PDFEngine !== 'undefined') PDFEngine.destroyDocument(state.pdfDoc);
    else if (state.pdfDoc) { try { state.pdfDoc.destroy(); } catch {} }
    state.pdfDoc = null;
    // PDF's two IntersectionObservers (lazy page rendering + current-page
    // tracking) were previously only ever disconnected at the START of
    // the NEXT renderAllPdfPages() call — i.e. only when re-viewing
    // another PDF. Closing the viewer entirely, or switching to a
    // non-PDF file, left both observers (and their closures over the
    // old document's `wraps`/page objects) alive and registered
    // indefinitely. Fixed here so every viewer-closing path (not just
    // "open another PDF") tears them down, matching the same pattern
    // already used for pdfDoc/objectUrls/mediaCleanup right above and
    // below.
    if (pdfObserver) { pdfObserver.disconnect(); pdfObserver = null; }
    if (pdfPageTracker) { pdfPageTracker.disconnect(); pdfPageTracker = null; }
    if (pdfThumbObserver) { pdfThumbObserver.disconnect(); pdfThumbObserver = null; }
    pdfGen++; cancelTasks(); cancelThumbTasks(); // أي رسم جارٍ لهذا المستند يتوقف ولا يكمل بعد الإغلاق
    pdfZoomCo.cancel();
    if (state.pdfScrollOff) { state.pdfScrollOff(); state.pdfScrollOff = null; }
    state.searchTarget = null; state.searchHits = []; state.flushRows = null; // لا نحتفظ بجدول/مستند مغلق حتى الفتح التالي (كان يبقى ~20MB لجدول كبير)
    if (state.mediaCleanup) { try { state.mediaCleanup(); } catch {} }
    const v = dom && dom.content.querySelector('video, audio');
    if (v) { try { v.pause(); v.src = ''; v.load(); } catch {} }
    // Same class of gap as the PDF observers above: the image viewer's
    // pan (drag-to-move) listeners live on `window` (needed so dragging
    // still tracks the mouse outside the image element) and were
    // previously only removed right before the NEXT image render, not on
    // close/switch-away. Bounded (never more than one stale pair at a
    // time) but real, and unnecessary — remove them on every cleanup.
    if (imgPanMove) { window.removeEventListener('mousemove', imgPanMove); imgPanMove = null; }
    if (imgPanEnd) { window.removeEventListener('mouseup', imgPanEnd); imgPanEnd = null; }
    releaseContent();
  }

  function toggleFullscreen() {
    if (!document.fullscreenElement) dom.overlay.requestFullscreen?.().catch(() => {});
    else document.exitFullscreen().catch(() => {});
  }

  function toggleInfoPanel() {
    dom.infoPanel.hidden = !dom.infoPanel.hidden;
  }

  function buildInfoPanel() {
    const f = state.file;
    const codeRowLabel = isSectionCode(state.code) ? 'القسم' : 'رمز المؤشر';
    const codeRowValue = isSectionCode(state.code) ? (SECTION_LABEL[sectionIdOf(state.code)] || sectionIdOf(state.code)) : state.code;
    dom.infoPanel.innerHTML = `
      <h4>معلومات الملف</h4>
      <div class="dv-info-row"><span class="k">الاسم</span><span class="v">${esc(f.name)}</span></div>
      <div class="dv-info-row"><span class="k">النوع</span><span class="v">${esc(FileSupportPolicy.labelFor(f.name))}</span></div>
      <div class="dv-info-row"><span class="k">الحجم</span><span class="v">${fmtBytes(f.bytes ?? f.size)}</span></div>
      <div class="dv-info-row"><span class="k">آخر تعديل</span><span class="v">${fmtDate(f.modified || f.mtime)}</span></div>
      <div class="dv-info-row"><span class="k">${esc(codeRowLabel)}</span><span class="v">${esc(codeRowValue)}</span></div>
      <div id="dv-info-extra"></div>
    `;
  }
  function setInfoExtra(html) {
    const el = dom.infoPanel.querySelector('#dv-info-extra');
    if (el) el.innerHTML = html;
  }

  // ── generic loading/error states ──
  function showLoading(msg) {
    dom.content.className = 'dv-content dv-content-center';
    dom.content.innerHTML = `<div class="dv-state"><div class="dv-spinner"></div><div class="dv-state-title">${esc(msg || 'جارٍ التحميل…')}</div></div>`;
  }
  function showError(title, sub) {
    dom.content.className = 'dv-content dv-content-center';
    dom.content.innerHTML = `<div class="dv-state"><div class="dv-state-icon">⚠️</div><div class="dv-state-title">${esc(title)}</div><div class="dv-state-sub">${esc(sub || '')}</div></div>`;
  }

  async function fetchBytes() {
    const res = await fetch(state.url);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.arrayBuffer();
  }

  // ══════════════════════════════════════════════════════════
  // TOOLBAR HELPERS
  // ══════════════════════════════════════════════════════════
  function addToolBtn(label, title, onClick, opts) {
    opts = opts || {};
    const b = document.createElement('button');
    b.className = 'dv-btn' + (opts.iconOnly ? ' dv-btn-icon-only' : '');
    b.title = title || label;
    b.textContent = label;
    b.addEventListener('click', onClick);
    dom.toolbar.appendChild(b);
    return b;
  }
  function addSep() {
    const s = document.createElement('div'); s.className = 'dv-sep'; dom.toolbar.appendChild(s);
  }
  function addZoomControls(onZoom, initialPct) {
    addToolBtn('－', 'تصغير', () => onZoom(-0.15), { iconOnly: true });
    const pct = document.createElement('span'); pct.className = 'dv-zoom-pct'; pct.id = 'dv-zoom-pct';
    pct.textContent = Math.round((initialPct || 1) * 100) + '%';
    dom.toolbar.appendChild(pct);
    addToolBtn('＋', 'تكبير', () => onZoom(0.15), { iconOnly: true });
    addToolBtn('⟲', 'إعادة الضبط', () => onZoom(0), { iconOnly: true });
  }
  function updateZoomPct() {
    const el = dom.toolbar.querySelector('#dv-zoom-pct');
    if (el) el.textContent = Math.round(state.zoom * 100) + '%';
  }

  // ══════════════════════════════════════════════════════════
  // SEARCH (generic text-highlight engine used by word/excel/text;
  // PDF has its own page-aware implementation below)
  // ══════════════════════════════════════════════════════════
  async function openSearch() {
    if (!dom.toolbar.querySelector('.dv-search-toggle')) return; // type doesn't support search
    dom.searchBar.hidden = false;
    state.searchOpen = true;
    dom.searchInput.value = '';
    dom.searchInput.focus();
    dom.searchCount.textContent = '';
    if (state.category === 'pdf' && state.pdfEnsureAllText) {
      dom.searchCount.textContent = 'جارٍ تجهيز الفهرس…';
      await state.pdfEnsureAllText();
      dom.searchCount.textContent = '';
    }
  }
  function closeSearch(silent) {
    if (dom) { dom.searchBar.hidden = true; }
    if (state) { state.searchOpen = false; state.searchHits = []; state.searchIndex = -1; }
    if (!silent) clearHighlights();
  }
  function clearHighlights() {
    if (!dom) return;
    dom.content.querySelectorAll('mark.dv-hit').forEach(m => {
      const parent = m.parentNode;
      parent.replaceChild(document.createTextNode(m.textContent), m);
      parent.normalize();
    });
  }
  function runSearch(term) {
    if (state.flushRows) state.flushRows(); // جدول Excel يُرسم على دفعات: أكمله قبل البحث
    clearHighlights();
    state.searchHits = []; state.searchIndex = -1;
    if (!term) { dom.searchCount.textContent = ''; return; }
    const root = state.searchTarget || dom.content;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        if (!n.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        if (n.parentElement && ['SCRIPT', 'STYLE'].includes(n.parentElement.tagName)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    const lower = term.toLowerCase();
    const nodes = [];
    let n;
    while ((n = walker.nextNode())) nodes.push(n);
    nodes.forEach(node => {
      const text = node.nodeValue;
      const lowerText = text.toLowerCase();
      let idx = 0, found = false;
      const frag = document.createDocumentFragment();
      let lastEnd = 0;
      while (true) {
        const pos = lowerText.indexOf(lower, idx);
        if (pos === -1) break;
        found = true;
        frag.appendChild(document.createTextNode(text.slice(lastEnd, pos)));
        const mark = document.createElement('mark');
        mark.className = 'dv-hit';
        mark.textContent = text.slice(pos, pos + term.length);
        frag.appendChild(mark);
        state.searchHits.push(mark);
        lastEnd = pos + term.length;
        idx = lastEnd;
      }
      if (found) {
        frag.appendChild(document.createTextNode(text.slice(lastEnd)));
        node.parentNode.replaceChild(frag, node);
      }
    });
    if (state.searchHits.length) {
      state.searchIndex = 0;
      focusHit();
    }
    dom.searchCount.textContent = state.searchHits.length ? `${state.searchIndex + 1}/${state.searchHits.length}` : 'لا نتائج';
  }
  function stepSearch(dir) {
    if (!state.searchHits.length) return;
    state.searchIndex = (state.searchIndex + dir + state.searchHits.length) % state.searchHits.length;
    focusHit();
    dom.searchCount.textContent = `${state.searchIndex + 1}/${state.searchHits.length}`;
  }
  function focusHit() {
    state.searchHits.forEach(h => h.classList.remove('dv-hit-current'));
    const cur = state.searchHits[state.searchIndex];
    if (cur) { cur.classList.add('dv-hit-current'); cur.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
  }
  function addSearchToggle() {
    const b = addToolBtn('🔎 بحث', 'بحث في المستند (Ctrl+F)', openSearch, {});
    b.classList.add('dv-search-toggle');
  }

  // ══════════════════════════════════════════════════════════
  // ZOOM (image + generic scalable content)
  // ══════════════════════════════════════════════════════════
  function zoomBy(delta) {
    if (state.category === 'pdf') return zoomPdf(delta);
    state.autoFit = null;
    if (delta === 0) { state.zoom = 1; state.pan = { x: 0, y: 0, dragging: false }; }
    else state.zoom = Math.min(6, Math.max(0.05, state.zoom + delta));
    updateZoomPct();
    applyContentZoom(); // (Word/نص: المتصفح يدمج تغييرات الخط في إطار واحد أصلًا — قياس المرحلة 4 لم يُظهر فائدة من دمج إضافي)
  }
  // Dispatches the zoom-percent change to whichever content element the
  // current category actually renders. Previously this always called
  // applyImageTransform() regardless of category — harmless for images
  // (the only category the function actually knows about), but a real,
  // silent no-op for word/text: their zoom +/- buttons updated the
  // percentage label yet visibly did nothing, because
  // applyImageTransform() only ever touches #dv-image-el, which doesn't
  // exist outside the image viewer.
  function applyContentZoom() {
    if (state.category === 'image') { applyImageTransform(); return; }
    if (state.category === 'word') { applyDocZoom(); return; }
    const pre = dom.content.querySelector('#dv-text-pre');
    if (pre) pre.style.fontSize = (0.82 * state.zoom) + 'rem';
  }

  // ══════════════════════════════════════════════════════════
  // IMAGE RENDERER (+ gallery mode across the indicator's images)
  // ══════════════════════════════════════════════════════════
  let imgPanMove = null, imgPanEnd = null;
  function navigateGallery(delta) {
    if (!state.galleryFiles || state.galleryFiles.length < 2) return;
    const n = state.galleryFiles.length;
    const next = (state.galleryIndex + delta + n) % n;
    open(state.code, state.galleryFiles[next]);
  }
  function fitImage() {
    const img = dom.content.querySelector('#dv-image-el'); if (!img || !img.naturalWidth) return;
    const bx = contentBox(); if (bx.w <= 0 || bx.h <= 0) return;
    state.zoom = Math.max(0.02, Math.min(1, bx.w / img.naturalWidth, bx.h / img.naturalHeight));
    state.pan = { x: 0, y: 0, dragging: false }; state.autoFit = 'page';
    updateZoomPct(); applyImageTransform();
  }
  function renderImage() {
    addZoomControls(zoomBy, 1);
    addSep();
    addToolBtn('⟳ تدوير', 'تدوير 90°', () => {
      state.rotation = (state.rotation + 90) % 360;
      applyImageTransform();
    });
    if (state.galleryFiles && state.galleryFiles.length > 1) {
      addSep();
      addToolBtn('◀', 'الصورة السابقة (←)', () => navigateGallery(-1), { iconOnly: true });
      const counter = document.createElement('span');
      counter.className = 'dv-gallery-counter';
      counter.textContent = `${state.galleryIndex + 1} / ${state.galleryFiles.length}`;
      dom.toolbar.appendChild(counter);
      addToolBtn('▶', 'الصورة التالية (→)', () => navigateGallery(1), { iconOnly: true });
    }
    dom.content.className = 'dv-content dv-content-center';
    dom.content.innerHTML = `<div class="dv-image-stage" id="dv-image-stage"><img id="dv-image-el" src="${state.url}" alt=""></div>`;
    const stage = dom.content.querySelector('#dv-image-stage');
    const img = dom.content.querySelector('#dv-image-el');
    const mineImg = state; // صورة سابقة أُزيلت أثناء تحميلها قد تطلق error/load بعد فتح ملف آخر: نتجاهلها
    img.addEventListener('error', () => { if (state !== mineImg || mineImg.closed) return; showError('تعذّر عرض الصورة', 'قد يكون الملف تالفًا أو بصيغة غير مدعومة للمعاينة.'); });
    img.addEventListener('load', () => {
      if (state !== mineImg || mineImg.closed) return;
      dom.statusLeft.textContent = `${img.naturalWidth} × ${img.naturalHeight} px`;
      fitImage(); // الوضع الافتراضي: ملاءمة الصورة للمساحة المتاحة (دون تكبير فوق حجمها الطبيعي)
    });
    // mouse-wheel zoom + drag-to-pan
    stage.addEventListener('wheel', (e) => {
      e.preventDefault();
      zoomBy(e.deltaY < 0 ? 0.12 : -0.12);
    }, { passive: false });
    stage.addEventListener('mousedown', (e) => {
      state.pan.dragging = true; state.pan.sx = e.clientX; state.pan.sy = e.clientY;
      state.pan.ox = state.pan.x; state.pan.oy = state.pan.y;
      stage.classList.add('dv-grabbing');
    });
    // Each call to renderImage() previously added a fresh pair of window
    // listeners that were never removed (harmless with one image, but
    // gallery mode can call this dozens of times per minute) — remove any
    // prior pair first so listeners never accumulate.
    if (imgPanMove) window.removeEventListener('mousemove', imgPanMove);
    if (imgPanEnd) window.removeEventListener('mouseup', imgPanEnd);
    imgPanMove = (e) => {
      if (!state.pan.dragging) return;
      state.pan.x = state.pan.ox + (e.clientX - state.pan.sx);
      state.pan.y = state.pan.oy + (e.clientY - state.pan.sy);
      applyImageTransform();
    };
    imgPanEnd = () => { state.pan.dragging = false; stage.classList.remove('dv-grabbing'); };
    window.addEventListener('mousemove', imgPanMove);
    window.addEventListener('mouseup', imgPanEnd);
  }
  function applyImageTransform() {
    const img = dom.content.querySelector('#dv-image-el');
    if (!img) return;
    img.style.transform = `translate(${state.pan.x}px, ${state.pan.y}px) scale(${state.zoom}) rotate(${state.rotation}deg)`;
  }

  // ══════════════════════════════════════════════════════════
  // PDF RENDERER (pdf.js)
  // ══════════════════════════════════════════════════════════
  // مساحة العرض الفعلية داخل .dv-content (تُقاس من الحشوة الفعلية لا من رقم ثابت)
  function contentBox() {
    const cs = getComputedStyle(dom.content);
    const px = (v) => parseFloat(v) || 0;
    return { w: dom.content.clientWidth - px(cs.paddingLeft) - px(cs.paddingRight), h: dom.content.clientHeight - px(cs.paddingTop) - px(cs.paddingBottom) };
  }
  function zoomPdf(delta) {
    state.autoFit = null; // تكبير يدوي: لا إعادة ملاءمة تلقائية عند تغيير الحجم
    if (delta === 0) state.zoom = 1;
    else state.zoom = Math.min(4, Math.max(0.3, state.zoom + delta));
    updateZoomPct();
    pdfZoomCo.call();
  }
  function rotatePdf() {
    state.pdfRotation = (state.pdfRotation + 90) % 360;
    renderAllPdfPages();
  }
  async function fitPdf(mode) {
    const doc = state.pdfDoc;
    if (!doc) return;
    const page = await doc.getPage(1);
    const natural = page.getViewport({ scale: 1.35, rotation: state.pdfRotation });
    const box = contentBox(); const availW = box.w, availH = box.h; // حشوة .dv-content الفعلية
    const widthRatio = availW / natural.width;
    const heightRatio = availH / natural.height;
    state.zoom = mode === 'width' ? widthRatio : Math.min(widthRatio, heightRatio);
    state.zoom = Math.max(0.2, Math.min(4, state.zoom));
    state.autoFit = mode === 'width' ? 'width' : 'page';
    updateZoomPct();
    await renderAllPdfPages();
  }
  function goToPdfPage(n) {
    const wraps = dom.content.querySelectorAll('.dv-pdf-page-wrap');
    const target = wraps[Math.max(0, Math.min(wraps.length - 1, n - 1))];
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function updatePageCounter() {
    const el = dom.toolbar.querySelector('#dv-page-input');
    if (el) el.value = state.pdfCurrentPage;
  }

  async function printPdf() {
    if (!state.pdfDoc || !state.pdfEnsureAllCanvases) return;
    dom.statusRight.textContent = 'جارٍ تجهيز الطباعة…';
    await state.pdfEnsureAllCanvases();
    const canvases = Array.from(dom.content.querySelectorAll('.dv-pdf-page-wrap canvas'));
    const printRoot = document.createElement('div');
    printRoot.id = 'dv-print-root';
    canvases.forEach(c => {
      const img = document.createElement('img');
      img.src = c.toDataURL('image/png');
      printRoot.appendChild(img);
    });
    document.body.appendChild(printRoot);
    document.body.classList.add('dv-printing');
    dom.statusRight.textContent = '';
    window.print();
    setTimeout(() => {
      document.body.classList.remove('dv-printing');
      printRoot.remove();
      if (state) state.pdfLock = false; // انتهت الطباعة: يعود تحرير الصفحات البعيدة
    }, 500);
  }

  async function renderPdf() {
    const mine = state; const stale = () => state !== mine || mine.closed;
    showLoading('جارٍ تحميل ملف PDF…');
    addZoomControls(zoomPdf, 1);
    addSep();
    addToolBtn('⟳', 'تدوير الصفحات', rotatePdf, { iconOnly: true });
    addToolBtn('↔ ملء العرض', 'ملاءمة العرض', () => fitPdf('width'));
    addToolBtn('▢ ملء الصفحة', 'ملاءمة الصفحة', () => fitPdf('page'));
    addSep();
    addSearchToggle();
    addToolBtn('🖨️ طباعة', 'طباعة المستند', printPdf);
    addSep();
    addToolBtn('🧾 الصور المصغّرة', 'إظهار/إخفاء الصفحات', () => {
      dom.sidebar.hidden = !dom.sidebar.hidden;
    });
    addSep();
    addToolBtn('◀', 'الصفحة السابقة', () => goToPdfPage(state.pdfCurrentPage - 1), { iconOnly: true });
    const pageNav = document.createElement('span');
    pageNav.className = 'dv-page-nav';
    pageNav.innerHTML = `<input type="number" min="1" id="dv-page-input" class="dv-page-input"> / <span id="dv-page-total"></span>`;
    dom.toolbar.appendChild(pageNav);
    addToolBtn('▶', 'الصفحة التالية', () => goToPdfPage(state.pdfCurrentPage + 1), { iconOnly: true });
    dom.toolbar.querySelector('#dv-page-input').addEventListener('change', (e) => {
      goToPdfPage(parseInt(e.target.value, 10) || 1);
    });

    state.searchTarget = null; // set once text layers exist

    if (typeof PDFEngine === 'undefined') { showError('تعذّر تحميل عارض PDF', 'مكوّن العرض غير متاح.'); return; }

    try {
      const buf = await fetchBytes();
      if (stale()) return; // فُتح ملف آخر أثناء التحميل
      // All worker bootstrap, cmap/font paths, and version pinning live in
      // PDFEngine (app/js/pdf-engine.js) — the single source of truth
      // shared with thumbnails.js and dialogs.js. See that file's header
      // comment for the Arabic-rendering disableFontFace note.
      const doc = await PDFEngine.openDocument({ data: buf });
      if (stale()) { PDFEngine.destroyDocument(doc); return; }
      state.pdfDoc = doc;
      dom.content.className = 'dv-content';
      dom.content.innerHTML = `<div class="dv-pdf-pages" id="dv-pdf-pages"></div>`;
      state.searchTarget = dom.content.querySelector('#dv-pdf-pages');
      const totalEl = dom.toolbar.querySelector('#dv-page-total');
      if (totalEl) totalEl.textContent = doc.numPages;
      dom.statusLeft.textContent = `${doc.numPages} صفحة`;
      setInfoExtra(`<div class="dv-info-row"><span class="k">عدد الصفحات</span><span class="v">${doc.numPages}</span></div>`);
      buildPdfThumbnails(doc);
      try { // الوضع الافتراضي: ملاءمة عرض الصفحة لمساحة العرض المتاحة (قبل أول رسم فلا إعادة رسم إضافية)
        const p1 = await doc.getPage(1), nat = p1.getViewport({ scale: 1.35, rotation: state.pdfRotation }), bx = contentBox();
        if (bx.w > 0 && nat.width > 0) { state.zoom = Math.max(0.2, Math.min(4, bx.w / nat.width)); state.autoFit = 'width'; updateZoomPct(); }
      } catch (_) { /* يبقى 100% */ }
      await renderAllPdfPages();
      if (stale()) return;

      // Jump back to the last page viewed this session for this exact file,
      // if any (in-memory only — see the note by lastPdfPage above).
      const key = `${state.code}/${state.file.name}`;
      const remembered = lastPdfPage.get(key);
      if (remembered && remembered > 1) setTimeout(() => goToPdfPage(remembered), 150);
    } catch (err) {
      if (stale()) return;
      // PDFEngine already logged technical detail via console.error and
      // classified the error — the user only ever sees the friendly
      // Arabic message, never a raw pdf.js/worker exception.
      const friendlyTitle = err && err.friendlyTitle;
      const friendlyDetail = err && err.friendlyDetail;
      showError(friendlyTitle || 'تعذّر فتح ملف PDF', friendlyDetail || 'الملف قد يكون تالفًا أو محميًا بكلمة مرور.');
    }
  }
  // Lazy, viewport-driven page rendering: builds correctly-sized empty page
  // placeholders instantly (so scroll height/thumbnails are right away), then
  // only actually rasterizes a page (canvas + text layer) once it scrolls
  // near the visible area. This keeps large PDFs (hundreds of pages) fast
  // and light on memory instead of rendering the whole document up front.
  let pdfObserver = null;
  let pdfPageTracker = null;
  async function renderAllPdfPages() {
    const doc = state.pdfDoc;
    if (!doc) return;
    const container = dom.content.querySelector('#dv-pdf-pages');
    if (!container) return;
    // إعادة الرسم (تكبير/تدوير سريع) تُلغي الدورة السابقة وأعمالها بدل تداخل دورتين تُنتجان صفحات مكررة
    const mine = state, gen = ++pdfGen;
    const stale = () => state !== mine || mine.closed || gen !== pdfGen;
    cancelTasks();
    if (state.pdfScrollOff) { state.pdfScrollOff(); state.pdfScrollOff = null; }
    container.innerHTML = '';
    if (pdfObserver) { pdfObserver.disconnect(); pdfObserver = null; }
    if (pdfPageTracker) { pdfPageTracker.disconnect(); pdfPageTracker = null; }

    const wraps = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      if (stale()) return;
      const viewport = page.getViewport({ scale: 1.35 * state.zoom, rotation: state.pdfRotation });
      const wrap = document.createElement('div');
      wrap.className = 'dv-pdf-page-wrap dv-pdf-page-skeleton';
      wrap.dataset.pageNum = String(i);
      wrap.dataset.rendered = '0';
      wrap.style.width = viewport.width + 'px';
      wrap.style.height = viewport.height + 'px';
      wrap.innerHTML = `<span class="dv-pdf-page-label">صفحة ${i}</span>`;
      container.appendChild(wrap);
      wraps.push({ wrap, page, viewport });
    }

    async function ensureTextLayer(entry) {
      const { wrap, page, viewport } = entry;
      if (wrap.dataset.textReady === '1') return;
      wrap.dataset.textReady = '1';
      const textLayer = document.createElement('div');
      textLayer.className = 'dv-pdf-textlayer';
      textLayer.style.width = viewport.width + 'px';
      textLayer.style.height = viewport.height + 'px';
      try {
        const textContent = await page.getTextContent();
        if (stale()) return;
        const frag = document.createDocumentFragment();
        textContent.items.forEach(item => {
          const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
          const span = document.createElement('span');
          span.textContent = item.str;
          const fontHeight = Math.hypot(tx[2], tx[3]);
          span.style.left = tx[4] + 'px';
          span.style.top = (tx[5] - fontHeight) + 'px';
          span.style.fontSize = fontHeight + 'px';
          frag.appendChild(span);
        });
        textLayer.appendChild(frag);
      } catch {}
      wrap.appendChild(textLayer);
    }
    // ── جدولة رسم الصفحات (المرحلة 4) ──
    // قبل: كل صفحة تمرّ بجوار منطقة العرض تُرسم فورًا ولا تُحرَّر أبدًا (التمرير السريع/القفز البعيد يرسم عشرات الصفحات التي لن تُرى،
    // وتبقى كل canvas حيّة: ~3.5MB لكل صفحة). الآن: تُرسم الأقرب إلى منتصف العرض أولًا بتوازٍ محدود، ويُلغى رسم صفحة غادرت المنطقة قبل اكتماله،
    // وتُحرَّر canvas الصفحات البعيدة عند تجاوز ميزانية بكسلات (تُعاد عند العودة). الطباعة تقفل التحرير مؤقتًا (تحتاج كل الصفحات).
    const byWrap = new Map(wraps.map((e) => [e.wrap, e]));
    const near = new Set();
    const MAX_PARALLEL = 2;
    const LIVE_BUDGET_BYTES = (window.__PDF_LIVE_BUDGET_MB || 160) * 1024 * 1024; // المتغير للاختبارات فقط
    let running = 0;
    state.pdfLock = false;
    // تمرير سريع جدًا (> FAST_PX_S) ⇒ لا نبدأ رسم صفحات تمرّ في أجزاء من الثانية؛ يبدأ الرسم عند التباطؤ/التوقف (60ms بلا تمرير).
    const FAST_PX_S = 2500;
    let fast = false, lastTop = dom.content.scrollTop, lastT = performance.now(), idleTimer = null;
    const onScroll = () => {
      const now = performance.now(), top = dom.content.scrollTop, dt = now - lastT;
      const wasFast = fast;
      if (dt > 0) fast = Math.abs(top - lastTop) / dt * 1000 > FAST_PX_S;
      lastTop = top; lastT = now;
      if (wasFast && !fast) pump(); // تباطأ التمرير: ابدأ برسم الصفحات القريبة
      clearTimeout(idleTimer); idleTimer = setTimeout(() => { fast = false; pump(); }, 60);
    };
    dom.content.addEventListener('scroll', onScroll, { passive: true });
    state.pdfScrollOff = () => { clearTimeout(idleTimer); dom.content.removeEventListener('scroll', onScroll); };
    function distToCenter(e) {
      const cr = dom.content.getBoundingClientRect(), r = e.wrap.getBoundingClientRect();
      return Math.abs((r.top + r.height / 2) - (cr.top + cr.height / 2));
    }
    function doRenderOne(entry) {
      return (async () => {
        const { wrap, page, viewport } = entry;
        // Render into a detached canvas and only attach it once painted —
        // rendering directly into a canvas that's already part of the live
        // document can corrupt glyph positioning for some embedded fonts.
        // Never reorder this to insert-then-render. See the contract note
        // on PDFEngine.renderPageToCanvas in app/js/pdf-engine.js.
        const canvas = document.createElement('canvas');
        const task = PDFEngine.renderPageToCanvas(page, canvas, viewport);
        entry.task = task;
        const done = await runTask(task);
        entry.task = null;
        if (!done || stale()) { canvas.width = 0; canvas.height = 0; if (!stale()) wrap.dataset.rendered = '0'; return; } // أُلغي الرسم (غادرت الصفحة المنطقة) أو أُغلق العارض
        wrap.classList.remove('dv-pdf-page-skeleton');
        wrap.insertBefore(canvas, wrap.firstChild.nextSibling); // after the page-label span
        await ensureTextLayer(entry);
      })();
    }
    function renderOne(entry) {
      if (entry.wrap.dataset.rendered === '1') return entry.p || Promise.resolve();
      entry.wrap.dataset.rendered = '1';
      entry.p = doRenderOne(entry);
      return entry.p;
    }
    function releasePage(e) {
      const c = e.wrap.querySelector('canvas');
      if (c) { c.width = 0; c.height = 0; c.remove(); }
      e.wrap.dataset.rendered = '0'; e.p = null;
      e.wrap.classList.add('dv-pdf-page-skeleton');
    }
    function trim() {
      if (stale() || state.pdfLock) return;
      const live = []; let bytes = 0;
      for (const e of wraps) { const c = e.wrap.querySelector('canvas'); if (c) { live.push(e); bytes += c.width * c.height * 4; } }
      if (bytes <= LIVE_BUDGET_BYTES) return;
      const far = live.filter((e) => !near.has(e)).map((e) => ({ e, d: distToCenter(e) })).sort((x, y) => y.d - x.d);
      for (const { e } of far) {
        if (bytes <= LIVE_BUDGET_BYTES) break;
        const c = e.wrap.querySelector('canvas'); bytes -= c ? c.width * c.height * 4 : 0; releasePage(e);
      }
    }
    function pump() {
      if (stale() || fast) return;
      while (running < MAX_PARALLEL) {
        let best = null, bd = Infinity;
        for (const e of near) { if (e.wrap.dataset.rendered === '1') continue; const d = distToCenter(e); if (d < bd) { bd = d; best = e; } }
        if (!best) break;
        running++;
        renderOne(best).catch(() => {}).finally(() => { running--; trim(); pump(); });
      }
    }

    // Render the first couple of pages immediately (so the viewer never
    // opens to a blank screen), then lazily render the rest as they
    // approach the visible viewport. (عند إعادة الرسم أثناء التمرير العميق لا حاجة لرسم الصفحتين الأوليين.)
    if (dom.content.scrollTop < 2) for (const entry of wraps.slice(0, 2)) { await renderOne(entry); if (stale()) return; }

    pdfObserver = new IntersectionObserver((observed) => {
      observed.forEach(o => {
        const entry = byWrap.get(o.target);
        if (!entry) return;
        if (o.isIntersecting) near.add(entry);
        else {
          near.delete(entry);
          if (entry.task && !state.pdfLock) { try { entry.task.cancel(); } catch (_) { /* ignore */ } } // غادرت المنطقة قبل اكتمال رسمها
        }
      });
      pump();
    }, { root: dom.content, rootMargin: '600px 0px 600px 0px' });
    wraps.forEach(({ wrap }) => pdfObserver.observe(wrap));

    // Tracks whichever page is most visible to drive the page counter and
    // to remember the last-viewed page for this file (session-only).
    pdfPageTracker = new IntersectionObserver((observed) => {
      let best = null;
      observed.forEach(o => {
        if (o.isIntersecting && (!best || o.intersectionRatio > best.intersectionRatio)) best = o;
      });
      if (best) {
        const n = parseInt(best.target.dataset.pageNum, 10);
        state.pdfCurrentPage = n;
        updatePageCounter();
        lastPdfPage.set(`${state.code}/${state.file.name}`, n);
      }
    }, { root: dom.content, threshold: [0.5] });
    wraps.forEach(({ wrap }) => pdfPageTracker.observe(wrap));

    // Full-document search must work regardless of which pages have been
    // scrolled into view yet, so keep a way to backfill every text layer
    // on demand (cheap — no canvas rasterization) right before a search runs.
    state.pdfEnsureAllText = async () => { for (const entry of wraps) await ensureTextLayer(entry); };
    // Printing needs actual pixels, so this backfill does the (heavier)
    // canvas rasterization for any pages the user hasn't scrolled to yet.
    // يقفل تحرير الصفحات البعيدة (pdfLock) حتى تنتهي الطباعة (انظر printPdf).
    state.pdfEnsureAllCanvases = async () => {
      state.pdfLock = true;
      for (const entry of wraps) { await renderOne(entry); if (entry.wrap.dataset.rendered === '0' && !stale()) await renderOne(entry); }
    };
  }
  // مصغّرات الصفحات في الشريط الجانبي: تُرسم عند ظهورها فقط (كانت تُرسم كل الصفحات فورًا ولو كان الشريط مخفيًا —
  // مستند من 200 صفحة = 200 رسم متزامن مع الصفحة الرئيسية). الشريط مخفي افتراضيًا فلا كلفة حتى يُفتح.
  function buildPdfThumbnails(doc) {
    dom.sidebar.innerHTML = '';
    if (pdfThumbObserver) { pdfThumbObserver.disconnect(); pdfThumbObserver = null; }
    const mine = state; const stale = () => state !== mine || mine.closed || state.pdfDoc !== doc;
    const holders = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const t = document.createElement('div');
      t.className = 'dv-thumb';
      t.dataset.page = String(i);
      t.style.aspectRatio = '1 / 1.414'; // ارتفاع مؤقت للمصغّرة الفارغة كي لا تظهر كلها دفعة واحدة فتُرسم كلها؛ يُزال عند إضافة الـcanvas
      t.innerHTML = `<span class="dv-thumb-num">${i}</span>`;
      t.addEventListener('click', () => goToPdfPage(i));
      dom.sidebar.appendChild(t);
      holders.push(t);
    }
    async function renderThumb(t) {
      const i = parseInt(t.dataset.page, 10);
      try {
        const page = await doc.getPage(i);
        if (stale()) return;
        const vp = page.getViewport({ scale: 0.2 });
        const c = document.createElement('canvas');
        // Render into a detached canvas and only attach it once painted — same contract as renderOne() above and
        // PDFEngine.renderPageToCanvas (see its header comment in app/js/pdf-engine.js).
        const ok = await runTask(PDFEngine.renderPageToCanvas(page, c, vp), thumbTasks);
        if (!ok || stale() || !t.isConnected) { c.width = 0; c.height = 0; return; }
        t.style.aspectRatio = '';
        t.appendChild(c);
      } catch (err) { if (!stale()) console.warn('[viewer] thumbnail failed', i, err); }
    }
    pdfThumbObserver = new IntersectionObserver((entries) => {
      entries.forEach((e) => { if (e.isIntersecting) { pdfThumbObserver && pdfThumbObserver.unobserve(e.target); renderThumb(e.target); } });
    }, { root: dom.sidebar, rootMargin: '300px 0px 300px 0px' });
    holders.forEach((t) => pdfThumbObserver.observe(t));
  }

  // ══════════════════════════════════════════════════════════
  // VIDEO / AUDIO RENDERER (custom themed controls over native element)
  // ══════════════════════════════════════════════════════════
  function renderVideo() { renderMedia('video'); }
  function renderAudio() { renderMedia('audio'); }
  function renderMedia(kind) {
    dom.content.className = 'dv-content dv-content-center';
    const mediaTag = kind === 'video'
      ? `<video class="dv-video-frame" id="dv-media-el" preload="metadata"></video>`
      : `<div class="dv-audio-art">🎧</div>`;
    dom.content.innerHTML = `
      <div class="dv-media-wrap">
        ${mediaTag}
        ${kind === 'audio' ? `<audio id="dv-media-el" preload="metadata" style="display:none"></audio>` : ''}
        <div class="dv-media-controls">
          <div class="dv-media-row">
            <button class="dv-play-btn" id="dv-play-btn">▶</button>
            <button class="dv-skip-btn" id="dv-skip-back" title="رجوع 10 ثوانٍ">⏪ 10</button>
            <span class="dv-media-time" id="dv-time-cur">00:00</span>
            <div class="dv-seek-wrap" id="dv-seek-wrap">
              <div class="dv-media-buffered" id="dv-buffered"></div>
              <input type="range" class="dv-media-seek" id="dv-seek" min="0" max="100" value="0" step="0.1">
              <div class="dv-seek-preview" id="dv-seek-preview" hidden><canvas width="120" height="68"></canvas><span id="dv-seek-preview-time"></span></div>
            </div>
            <span class="dv-media-time" id="dv-time-dur" title="اضغط للتبديل بين الوقت المتبقي/الكلي">00:00</span>
            <button class="dv-skip-btn" id="dv-skip-fwd" title="تقديم 10 ثوانٍ">10 ⏩</button>
          </div>
          <div class="dv-media-sub-row">
            <span class="dv-vol-icon" id="dv-mute-btn">🔊</span>
            <input type="range" id="dv-vol" min="0" max="1" step="0.01" value="1" style="width:90px">
            <span>السرعة:</span>
            <select id="dv-speed">
              <option value="0.5">0.5x</option><option value="0.75">0.75x</option>
              <option value="1" selected>1x</option><option value="1.25">1.25x</option>
              <option value="1.5">1.5x</option><option value="2">2x</option>
            </select>
          </div>
        </div>
      </div>`;
    const mineM = state; // (المرحلة 4) حدث error ينتج عن تفريغ src عند الإغلاق كان يكتب رسالة خطأ في العارض بعد إغلاقه/داخل ملف آخر
    const media = dom.content.querySelector('#dv-media-el');
    media.src = state.url;
    const playBtn = dom.content.querySelector('#dv-play-btn');
    const seek = dom.content.querySelector('#dv-seek');
    const seekWrap = dom.content.querySelector('#dv-seek-wrap');
    const buffered = dom.content.querySelector('#dv-buffered');
    const curEl = dom.content.querySelector('#dv-time-cur');
    const durEl = dom.content.querySelector('#dv-time-dur');
    const vol = dom.content.querySelector('#dv-vol');
    const muteBtn = dom.content.querySelector('#dv-mute-btn');
    const speed = dom.content.querySelector('#dv-speed');
    const skipBack = dom.content.querySelector('#dv-skip-back');
    const skipFwd = dom.content.querySelector('#dv-skip-fwd');
    const previewBox = dom.content.querySelector('#dv-seek-preview');
    const previewCanvas = previewBox.querySelector('canvas');
    const previewTime = dom.content.querySelector('#dv-seek-preview-time');
    let showRemaining = false;

    function fmtT(s) {
      if (!isFinite(s)) return '00:00';
      const m = Math.floor(s / 60), sec = Math.floor(s % 60);
      return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
    }
    function updateDurLabel() {
      if (!isFinite(media.duration)) return;
      durEl.textContent = showRemaining ? '-' + fmtT(media.duration - media.currentTime) : fmtT(media.duration);
    }
    playBtn.addEventListener('click', () => { media.paused ? media.play() : media.pause(); });
    media.addEventListener('play', () => playBtn.textContent = '⏸');
    media.addEventListener('pause', () => playBtn.textContent = '▶');
    media.addEventListener('loadedmetadata', () => {
      updateDurLabel();
      dom.statusLeft.textContent = kind === 'video' && media.videoWidth ? `${media.videoWidth}×${media.videoHeight}` : '';
      setInfoExtra(`<div class="dv-info-row"><span class="k">المدة</span><span class="v">${fmtT(media.duration)}</span></div>`);
    });
    media.addEventListener('timeupdate', () => {
      if (!seek.dragging) seek.value = (media.duration ? media.currentTime / media.duration * 100 : 0);
      curEl.textContent = fmtT(media.currentTime);
      updateDurLabel();
    });
    media.addEventListener('progress', () => {
      if (media.duration && media.buffered.length) {
        const end = media.buffered.end(media.buffered.length - 1);
        buffered.style.width = Math.min(100, (end / media.duration) * 100) + '%';
      }
    });
    media.addEventListener('error', () => { if (state !== mineM || mineM.closed) return; showError('تعذّر تشغيل الملف', 'قد تكون الصيغة غير مدعومة من المشغّل المدمج. يمكنك تحميل الملف لفتحه في مشغّل خارجي.'); });
    seek.addEventListener('mousedown', () => seek.dragging = true);
    seek.addEventListener('mouseup', () => seek.dragging = false);
    seek.addEventListener('input', () => {
      if (media.duration) media.currentTime = seek.value / 100 * media.duration;
    });
    durEl.addEventListener('click', () => { showRemaining = !showRemaining; updateDurLabel(); });
    skipBack.addEventListener('click', () => { media.currentTime = Math.max(0, media.currentTime - 10); });
    skipFwd.addEventListener('click', () => { media.currentTime = Math.min(media.duration || Infinity, media.currentTime + 10); });
    vol.addEventListener('input', () => { media.volume = vol.value; muteBtn.textContent = vol.value == 0 ? '🔇' : '🔊'; });
    muteBtn.addEventListener('click', () => {
      media.muted = !media.muted;
      muteBtn.textContent = media.muted ? '🔇' : '🔊';
    });
    speed.addEventListener('change', () => media.playbackRate = parseFloat(speed.value));

    if (kind === 'video') {
      media.addEventListener('dblclick', toggleFullscreen);
      setupScrubPreview();
    }

    // Hover-scrub thumbnail preview: seeks a hidden, muted clone of the video
    // to the hovered timestamp and grabs a frame — throttled and cached per
    // ~2s bucket so rapid hovering doesn't re-seek constantly.
    function setupScrubPreview() {
      let shadow = null;
      let pending = false;
      const frameCache = new Map();
      function ensureShadow() {
        if (shadow) return shadow;
        shadow = document.createElement('video');
        shadow.src = state.url; shadow.muted = true; shadow.preload = 'auto';
        shadow.style.display = 'none';
        document.body.appendChild(shadow);
        return shadow;
      }
      seekWrap.addEventListener('mousemove', (e) => {
        if (!media.duration || seek.dragging) { previewBox.hidden = true; return; }
        const rect = seekWrap.getBoundingClientRect();
        const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
        const t = ratio * media.duration;
        previewBox.hidden = false;
        previewBox.style.left = Math.min(rect.width - 66, Math.max(0, ratio * rect.width - 60)) + 'px';
        previewTime.textContent = fmtT(t);
        const bucket = Math.floor(t / 2);
        if (frameCache.has(bucket)) {
          drawPreview(frameCache.get(bucket));
          return;
        }
        if (pending) return;
        pending = true;
        const sv = ensureShadow();
        const onSeeked = () => {
          try {
            const ctx = previewCanvas.getContext('2d');
            ctx.drawImage(sv, 0, 0, previewCanvas.width, previewCanvas.height);
            const data = previewCanvas.toDataURL('image/jpeg', 0.6);
            frameCache.set(bucket, data);
          } catch {}
          pending = false;
          sv.removeEventListener('seeked', onSeeked);
        };
        sv.addEventListener('seeked', onSeeked);
        try { sv.currentTime = bucket * 2; } catch { pending = false; }
      });
      seekWrap.addEventListener('mouseleave', () => { previewBox.hidden = true; });
      function drawPreview(dataUrl) {
        const ctx = previewCanvas.getContext('2d');
        const img = new Image();
        img.onload = () => ctx.drawImage(img, 0, 0, previewCanvas.width, previewCanvas.height);
        img.src = dataUrl;
      }
      // Clean up the shadow video whenever this viewer instance closes.
      const prevCleanup = state.mediaCleanup;
      state.mediaCleanup = () => { prevCleanup && prevCleanup(); if (shadow) { shadow.src = ''; shadow.remove(); } };
    }
  }

  // ══════════════════════════════════════════════════════════
  // WORD (.docx) via mammoth.js
  // ══════════════════════════════════════════════════════════
  async function renderWordDocx() {
    const mine = state; const stale = () => state !== mine || mine.closed;
    showLoading('جارٍ تحميل مستند Word…');
    addSearchToggle();
    addSep();
    addZoomControls(zoomBy, 1);
    if (typeof mammoth === 'undefined') { showError('تعذّر تحميل عارض Word', 'مكوّن العرض غير متاح.'); return; }
    try {
      const buf = await fetchBytes();
      if (stale()) return;
      const result = await mammoth.convertToHtml({ arrayBuffer: buf });
      if (stale()) return;
      dom.content.className = 'dv-content';
      dom.content.innerHTML = `<div class="dv-office-doc" id="dv-office-doc">${result.value}</div>`;
      state.searchTarget = dom.content.querySelector('#dv-office-doc');
      applyDocZoom();
      const wc = (dom.content.textContent || '').trim().split(/\s+/).filter(Boolean).length;
      setInfoExtra(`<div class="dv-info-row"><span class="k">عدد الكلمات (تقريبي)</span><span class="v">${wc}</span></div>`);
      if (result.messages && result.messages.length) {
        dom.statusRight.textContent = 'تم العرض مع بعض التبسيط في التنسيق';
      }
    } catch (err) {
      console.error(err);
      if (stale()) return;
      showError('تعذّر عرض المستند', 'قد يكون الملف تالفًا أو محميًا بكلمة مرور.');
    }
  }
  function applyDocZoom() {
    const el = dom.content.querySelector('#dv-office-doc');
    if (el) el.style.fontSize = (0.95 * state.zoom) + 'rem';
  }

  // ══════════════════════════════════════════════════════════
  // EXCEL / CSV via SheetJS
  // ══════════════════════════════════════════════════════════
  async function renderExcel() {
    const mine = state; const stale = () => state !== mine || mine.closed;
    showLoading('جارٍ تحميل جدول البيانات…');
    addSearchToggle();
    if (typeof XLSX === 'undefined') { showError('تعذّر تحميل عارض الجداول', 'مكوّن العرض غير متاح.'); return; }
    try {
      const buf = await fetchBytes();
      if (stale()) return;
      // (المرحلة 4) تحليل المصنّف كله كان يجمّد الواجهة: 6 أوراق × 42 ألف خلية ≈ 6.2 ثانية (مقاس). للمصنّفات متعددة الأوراق بصيغة xlsx/xlsm
      // نقرأ الأسماء فقط (~0.08 ث) ثم نحلّل الورقة المعروضة فقط (~1.1 ث) عند أول زيارة، ونحتفظ بالصفوف المحلَّلة لإعادة العرض دون إعادة تحليل.
      // أي فشل/صيغة أخرى ⇒ المسار القديم نفسه (قراءة كاملة).
      const lazyOk = /\.(xlsx|xlsm)$/i.test(state.file.name);
      let wb = null, names = null;
      if (lazyOk) {
        try { const probe = XLSX.read(buf, { type: 'array', bookSheets: true }); if (probe && probe.SheetNames && probe.SheetNames.length > 1) names = probe.SheetNames; } catch (_) { names = null; }
      }
      if (!names) { wb = XLSX.read(buf, { type: 'array' }); names = wb.SheetNames; }
      if (stale()) return;
      const rowsCache = new Map();
      function rowsOf(name) {
        if (rowsCache.has(name)) return rowsCache.get(name);
        let sheet = wb && wb.Sheets[name];
        if (!sheet) {
          const w1 = XLSX.read(buf, { type: 'array', sheets: names.indexOf(name) });
          sheet = w1.Sheets[name];
          if (!sheet) { wb = XLSX.read(buf, { type: 'array' }); sheet = wb.Sheets[name]; } // احتياط: الصيغة لا تدعم القراءة الجزئية
        }
        const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, blankrows: false, defval: '' });
        rowsCache.set(name, rows);
        return rows;
      }
      dom.content.className = 'dv-content dv-content-flush';
      dom.content.innerHTML = `<div style="display:flex;flex-direction:column;width:100%;height:100%">
        <div class="dv-sheet-tabs" id="dv-sheet-tabs"></div>
        <div class="dv-table-wrap" id="dv-table-wrap"></div>
      </div>`;
      const tabsEl = dom.content.querySelector('#dv-sheet-tabs');
      const wrapEl = dom.content.querySelector('#dv-table-wrap');
      setInfoExtra(`<div class="dv-info-row"><span class="k">عدد الأوراق</span><span class="v">${names.length}</span></div>`);
      // (المرحلة 4) رسم الصفوف على دفعات: أول دفعة فورًا ثم الباقي بين الإطارات (جدول 3000 صف كان يحجب الواجهة ≈0.9 ث دفعة واحدة).
      // البحث يستدعي state.flushRows() فيكتمل الجدول قبل البحث. تبديل الورقة أو الإغلاق يوقف الدفعات.
      const FIRST_CHUNK = 400, CHUNK = 600;
      let sheetToken = 0, tabClicks = 0;
      function drawSheet(name) {
        const rows = rowsOf(name);
        const token = ++sheetToken;
        const rowHtml = (row, ri) => '<tr>' + `<td class="dv-row-idx">${ri + 1}</td>` + row.map(c => `<td>${esc(c)}</td>`).join('') + '</tr>';
        wrapEl.innerHTML = '<table class="dv-table"><tbody></tbody></table>';
        const body = wrapEl.querySelector('tbody');
        let next = 0;
        const addRows = (n) => { const end = Math.min(rows.length, next + n); let html = ''; for (let i = next; i < end; i++) html += rowHtml(rows[i], i); body.insertAdjacentHTML('beforeend', html); next = end; };
        const live = () => token === sheetToken && !stale();
        addRows(FIRST_CHUNK);
        state.flushRows = () => { if (live() && next < rows.length) addRows(rows.length - next); };
        (function more() { if (!live() || next >= rows.length) return; setTimeout(() => { if (!live()) return; addRows(CHUNK); more(); }, 0); })();
        state.searchTarget = wrapEl;
        dom.statusLeft.textContent = `${rows.length} صف`;
      }
      names.forEach((name, i) => {
        const tab = document.createElement('div');
        tab.className = 'dv-sheet-tab' + (i === 0 ? ' active' : '');
        tab.textContent = name;
        tab.addEventListener('click', () => {
          tabsEl.querySelectorAll('.dv-sheet-tab').forEach(t => t.classList.remove('active'));
          tab.classList.add('active');
          const want = ++tabClicks;
          if (rowsCache.has(name)) { drawSheet(name); return; }
          // (المرحلة 4) أول زيارة لورقة تحتاج تحليلًا (~1 ث): نُظهر التبويب النشط والرسالة أولًا ثم نحلّل بعد الرسم
          dom.statusLeft.textContent = 'جارٍ تحميل الورقة…';
          setTimeout(() => { if (want === tabClicks && !stale()) drawSheet(name); }, 40);
        });
        tabsEl.appendChild(tab);
      });
      drawSheet(names[0]);
    } catch (err) {
      console.error(err);
      if (stale()) return;
      showError('تعذّر عرض الجدول', 'قد يكون الملف تالفًا أو بصيغة غير مدعومة.');
    }
  }

  // ══════════════════════════════════════════════════════════
  // TEXT (.txt/.md/.log/.json/.xml)
  // ══════════════════════════════════════════════════════════
  async function renderText() {
    const mine = state; const stale = () => state !== mine || mine.closed;
    showLoading('جارٍ تحميل الملف النصي…');
    addSearchToggle();
    addSep();
    addZoomControls(zoomBy, 1);
    try {
      const res = await fetch(state.url);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const text = await res.text();
      if (stale()) return;
      dom.content.className = 'dv-content dv-content-flush';
      const pre = document.createElement('pre');
      pre.className = 'dv-text-pre';
      pre.id = 'dv-text-pre';
      pre.textContent = text;
      pre.style.fontSize = (0.82 * state.zoom) + 'rem';
      dom.content.appendChild(pre);
      state.searchTarget = pre;
      const lines = text.split('\n').length;
      dom.statusLeft.textContent = `${lines} سطر · ${text.length} حرف`;
    } catch (err) {
      console.error(err);
      if (stale()) return;
      showError('تعذّر عرض الملف', 'حدث خطأ أثناء تحميل محتوى الملف.');
    }
  }

  // ══════════════════════════════════════════════════════════
  // PPTX — thin shell-side adapter. The actual OOXML slide-layout
  // parsing lives in the specialized engine app/js/viewers/pptx-viewer.js
  // (Phase 7.5 shell/engine split). This function stays in
  // renderersByEngine under its original name purely so the dispatch
  // table and existing regression guards don't need to change; all it
  // does is build the small ctx contract that engine expects and hand
  // off to it.
  // ══════════════════════════════════════════════════════════
  function renderPptx() {
    return PptxViewer.render({
      fetchBytes, showLoading, showError, setInfoExtra, addSearchToggle, esc, dom, state,
      addToolBtn, addSep, addZoomControls, toggleFullscreen,
      isStale: ((mine) => () => state !== mine || mine.closed)(state), // true إن فُتح ملف آخر/أُغلق العارض أثناء التحميل (المرحلة 3)
      setKeyHandler: (fn) => { extraKeyHandler = fn; },
      onCleanup: (fn) => { extraCleanup = fn; },
    });
  }

  // ══════════════════════════════════════════════════════════
  // Legacy office formats (.doc/.ppt/.odt/.odp/.ods) — no reliable
  // client-side parser exists for these binary/ODF formats; be
  // honest about it and offer the download instead of a fake preview.
  // ══════════════════════════════════════════════════════════
  function renderUnsupportedOffice() {
    showError(
      'هذا التنسيق لا يمكن معاينته داخل التطبيق حاليًا',
      'صيغة الملف قديمة أو غير قابلة للتحليل من المتصفح مباشرة. يمكنك تحميل الملف وفتحه في برنامجه الأصلي.'
    );
  }
  function renderFallback() {
    showError('لا تتوفر معاينة لهذا النوع من الملفات', 'يمكنك تحميل الملف لفتحه خارج التطبيق.');
  }

  // Public: open a file that belongs to a section ("من نحن؟" / "سجل التقويم")
  // rather than an indicator — same viewer, same rendering, just a different
  // (still same-origin) file URL. See urlForCode()/SECTION_LABEL above.
  function openSection(sectionId, file) {
    open('section:' + sectionId, file);
  }

  return { open, openSection, close };
})();
