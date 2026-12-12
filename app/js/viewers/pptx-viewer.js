/* ════════════════════════════════════════════════════════════
   PRESENTATION (.pptx / .ppsx) VIEWER ENGINE — Phase 8
   ────────────────────────────────────────────────────────────
   Shell-facing orchestrator: slide loop, presentation-specific UX
   (zoom/navigation/fullscreen/presentation mode/keyboard), and the DOM
   scaffold — same responsibility as before.

   OOXML parsing/rendering itself no longer lives in this repo. It was
   previously a from-scratch parser split across pptx-common.js /
   pptx-shapes.js / pptx-charts.js / pptx-smartart.js (Phase 6A-F).
   Those four files are removed. Rendering is now delegated to the
   maintained, browser-native @aiden0z/pptx-renderer library, vendored
   at js/vendor/pptx-renderer/aiden0z-pptx-renderer.browser.es.js — a
   single self-contained ESM bundle (JSZip + ECharts already inlined,
   zero bare-specifier imports) loaded here via a dynamic import() of
   its root-relative URL, so no bundler and no change to how the rest
   of the app loads scripts.

   Why the switch: a real-Electron/Chromium benchmark against this
   repo's actual evidence file (58-slide Arabic .ppsx, mixed Arabic/
   Latin, split OOXML text runs, tables, gradients, images) rendered
   correctly with zero slide/node errors — including Arabic run-
   splitting cases the custom engine had to special-case by hand.

   Contract: window.PptxViewer.render(ctx) — UNCHANGED from before, so
   viewer.js's renderPptx() adapter, app/index.html's script include,
   and scripts/viewer-lifecycle-test.js did not need to change:
     ctx.fetchBytes()           -> Promise<ArrayBuffer> current file's bytes
     ctx.showLoading(msg)       -> shows the shell's loading state
     ctx.showError(title, body) -> shows the shell's error state
     ctx.setInfoExtra(html)     -> populates the shell's info panel
     ctx.addSearchToggle()      -> wires the shell's in-viewer search button
     ctx.esc(str)               -> shared HTML-escaping helper
     ctx.dom.content            -> the shell's content container element
     ctx.dom.toolbar            -> the shell's toolbar element
     ctx.dom.statusLeft         -> the shell's status-bar left-side element
     ctx.state                  -> the shell's current-file state object
                                    (only `state.searchTarget` is written here)
     ctx.addToolBtn(label, title, onClick, opts?) -> shared toolbar button factory
     ctx.addSep()                -> shared toolbar separator
     ctx.addZoomControls(onZoom, initialPct) -> shared −/pct/+/reset zoom widget
                                    (this engine keeps its OWN zoom level, via
                                    the renderer's own setZoom() API — it does
                                    not use state.zoom/applyContentZoom)
     ctx.toggleFullscreen()      -> shared fullscreen toggle for the whole viewer overlay
     ctx.setKeyHandler(fn)       -> registers fn(KeyboardEvent) => boolean as
                                    THIS render's keyboard handler
     ctx.onCleanup(fn)           -> registers fn() to run once when the shell
                                    tears this viewer down — used here to call
                                    the renderer's own destroy(), which disposes
                                    its internal ResizeObserver/chart instances.

   FIDELITY MODEL (what this does and does not reproduce)
   ────────────────────────────────────────────────────────────
   Reproduced (verified against this repo's real evidence file in real
   Electron/Chromium): real slide dimensions, per-shape position/size/
   rotation, text runs incl. Arabic RTL and text split across multiple
   OOXML runs, per-run font size/weight/italic/underline/color, linear
   AND radial gradient fills, images (with cropping), tables incl. per-
   cell fills, autoshapes, connectors, embedded charts (rendered via
   ECharts), theme/layout/master inheritance, and PowerPoint's stored
   autofit.
   Not attempted: animations/transitions (this is a static preview by
   design), pixel-exact font substitution, and SmartArt/EMF fallback
   previews that specifically require the optional pdfjs-dist peer
   dependency (not bundled here — keeps the vendored bundle self-
   contained and lightweight; a slide using one of those renders its
   other content normally and only that one node is skipped, isolated
   the same way a single bad node/slide always is — see onNodeError/
   onSlideError below).
   See file-support-policy.js's fidelity:'partial' flag, which stays
   correct — this is a much closer practical approximation, not a
   pixel-perfect PowerPoint clone.
   ════════════════════════════════════════════════════════════ */
const PptxViewer = (function () {
  'use strict';

  // Resolved as a root-relative URL — the app is served from the server
  // root by server/app.js's express.static, so this always resolves to
  // .../js/vendor/pptx-renderer/... regardless of which page evaluates it.
  // NOTE: dynamic import() requires a real relative-URL or absolute-path
  // specifier — unlike a <script src="js/..."> tag, a bare "js/..." string
  // is treated as a module *name* (like an npm package) and rejected with
  // "Failed to resolve module specifier", since the browser has no import
  // map for bare specifiers. A leading "/" makes it an unambiguous root-
  // relative URL, which resolves correctly regardless of exactly which
  // page/base-URL this script happens to be evaluated from.
  const VENDOR_URL = '/js/vendor/pptx-renderer/aiden0z-pptx-renderer.browser.es.js';

  const MIN_ZOOM = 20, MAX_ZOOM = 400;

  // ── معالجة الوسائط (صور/فيديو/صوت) داخل العرض ─────────────────────────
  // الأسباب المثبتة (انظر PROJECT_NOTES.md): (1) غياب media-src في CSP حجب كل <video>/<audio> (تم إصلاحه في الخادم)،
  // (2) صور TIFF لا يفك ترميزها Chromium/Electron فتظهر مكسورة. هنا: تحويل TIFF→PNG محليًا، وبديل عربي واضح لأي
  // صورة/وسائط تفشل بدل الأيقونة المكسورة، مع رابط لتنزيل الملف الأصلي. كل ما يُنشأ هنا يُحرَّر في onCleanup.
  const MAX_TIFF_PIXELS = 40e6;

  async function inflateZlib(bytes) {
    if (typeof DecompressionStream === 'undefined') throw new Error('deflate-unsupported');
    const ds = new DecompressionStream('deflate');
    const out = new Response(new Blob([bytes]).stream().pipeThrough(ds));
    return new Uint8Array(await out.arrayBuffer());
  }
  function unpackBits(src, expected) {
    const out = new Uint8Array(expected); let i = 0, o = 0;
    while (i < src.length && o < expected) {
      let n = src[i++]; if (n > 127) n -= 256;
      if (n >= 0) { for (let k = 0; k <= n && o < expected; k++) out[o++] = src[i++]; }
      else if (n !== -128) { const v = src[i++]; for (let k = 0; k < 1 - n && o < expected; k++) out[o++] = v; }
    }
    return out;
  }
  // فك ترميز TIFF الشائع (IFD الأول، شرائح، ضغط: بلا/PackBits/Deflate، رمادي/RGB/لوحة ألوان، 8 أو 16 بت) إلى Blob من نوع PNG.
  // الصيغ غير المدعومة (JPEG-in-TIFF, LZW, CMYK…) ترمي خطأ فيظهر البديل العربي.
  async function tiffBlobToPngBlob(blob) {
    const buf = await blob.arrayBuffer();
    const dv = new DataView(buf);
    if (buf.byteLength < 8) throw new Error('tiff-short');
    const le = dv.getUint16(0) === 0x4949;
    if (!le && dv.getUint16(0) !== 0x4d4d) throw new Error('tiff-magic');
    const u16 = (o) => dv.getUint16(o, le), u32 = (o) => dv.getUint32(o, le);
    if (u16(2) !== 42) throw new Error('tiff-version');
    let ifd = u32(4); const n = u16(ifd); const tags = {};
    const SZ = { 1: 1, 2: 1, 3: 2, 4: 4, 6: 1, 7: 1, 8: 2, 9: 4, 11: 4 };
    for (let i = 0; i < n; i++) {
      const e = ifd + 2 + i * 12, tag = u16(e), type = u16(e + 2), cnt = u32(e + 4);
      const size = (SZ[type] || 1) * cnt, off = size <= 4 ? e + 8 : u32(e + 8);
      const vals = [];
      for (let k = 0; k < cnt && k < 4096; k++) {
        vals.push(type === 3 ? u16(off + k * 2) : type === 4 ? u32(off + k * 4) : type === 1 || type === 7 || type === 2 ? dv.getUint8(off + k) : 0);
      }
      tags[tag] = vals;
    }
    const W = tags[256][0], H = tags[257][0];
    if (!W || !H || W * H > MAX_TIFF_PIXELS) throw new Error('tiff-size');
    const bps = (tags[258] || [1]); const spp = (tags[277] || [1])[0];
    const comp = (tags[259] || [1])[0], photo = (tags[262] || [1])[0], planar = (tags[284] || [1])[0];
    const bits = bps[0];
    if (planar !== 1 || (bits !== 8 && bits !== 16) || bps.some(b => b !== bits)) throw new Error('tiff-layout');
    if (![1, 8, 32946, 32773].includes(comp)) throw new Error('tiff-compression-' + comp);
    if (![0, 1, 2, 3].includes(photo)) throw new Error('tiff-photometric-' + photo);
    const bpp = (bits / 8) * spp, rowBytes = W * bpp;
    const rps = (tags[278] || [H])[0] >= H ? H : (tags[278] || [H])[0];
    const offs = tags[273], cnts = tags[279] || [];
    if (!offs) throw new Error('tiff-strips');
    const raw = new Uint8Array(rowBytes * H); let pos = 0;
    for (let s = 0; s < offs.length && pos < raw.length; s++) {
      const rows = Math.min(rps, H - s * rps), want = rows * rowBytes;
      let chunk = new Uint8Array(buf, offs[s], cnts[s] != null ? cnts[s] : Math.min(want, buf.byteLength - offs[s]));
      if (comp === 32773) chunk = unpackBits(chunk, want);
      else if (comp === 8 || comp === 32946) chunk = await inflateZlib(chunk);
      raw.set(chunk.subarray(0, Math.min(want, chunk.length)), pos); pos += want;
    }
    const pal = tags[320];
    const rgba = new Uint8ClampedArray(W * H * 4);
    const px = (i, c) => bits === 16 ? raw[(i * spp + c) * 2 + (le ? 1 : 0)] : raw[i * spp + c];
    const extra = (tags[338] || [])[0];
    for (let i = 0; i < W * H; i++) {
      let r, g, b, a = 255;
      if (photo === 2) { r = px(i, 0); g = px(i, 1); b = px(i, 2); if (spp >= 4) a = px(i, 3); }
      else if (photo === 3 && pal) { const idx = bits === 16 ? (raw[i * 2 + (le ? 1 : 0)] << 8 | raw[i * 2 + (le ? 0 : 1)]) : raw[i]; const m = pal.length / 3; r = pal[idx] >> 8; g = pal[m + idx] >> 8; b = pal[2 * m + idx] >> 8; }
      else { r = g = b = px(i, 0); if (photo === 0) { r = g = b = 255 - r; } if (spp >= 2) a = px(i, 1); }
      const o = i * 4; rgba[o] = r; rgba[o + 1] = g; rgba[o + 2] = b; rgba[o + 3] = (extra === 0 && spp < 4 && photo === 2) ? 255 : a;
    }
    const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
    canvas.getContext('2d').putImageData(new ImageData(rgba, W, H), 0, 0);
    const png = await new Promise((res) => canvas.toBlob(res, 'image/png'));
    canvas.width = canvas.height = 0;
    if (!png) throw new Error('tiff-png');
    return png;
  }

  const MEDIA_EXT = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/avi': 'avi', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg', 'image/tiff': 'tif' };

  // يُركَّب قبل Renderer.open ويُفكّك في onCleanup. يلتقط Blob URLs للوسائط/TIFF التي تنشئها المكتبة (لا تُنشأ إلا من
  // الملف المفتوح) ويعالج أخطاء التحميل بالتقاط الأحداث على الحاوية؛ لا يعدّل المكتبة المضمّنة.
  function installMediaGuard(mount, esc) {
    const origCreate = URL.createObjectURL;
    const blobs = new Map();       // blob: URL (للمكتبة) -> Blob لـ tiff/video/audio
    const converted = new Map();   // blob: URL (TIFF) -> blob: URL (PNG) أنشأناه نحن (نحرّره عند الإغلاق)
    const pending = new Map();     // تجنّب فك الترميز المكرر
    let disposed = false;
    URL.createObjectURL = function (obj) {
      const u = origCreate.apply(URL, arguments);
      try { if (obj && obj.type && /^(image\/tiff|video\/|audio\/)/.test(obj.type)) blobs.set(u, obj); } catch (_) { /* ignore */ }
      return u;
    };
    const stats = { tiffConverted: 0, imageFallbacks: 0, mediaErrors: 0 };

    function placeholder(el, text) {
      const ph = document.createElement('div');
      ph.className = 'dv-media-fallback dv-media-fallback-img';
      ph.setAttribute('role', 'img'); ph.setAttribute('aria-label', text);
      const cs = el.style;
      ph.style.cssText = `position:${cs.position || 'absolute'};left:${cs.left};top:${cs.top};width:${cs.width};height:${cs.height};transform:${cs.transform};` +
        'display:flex;align-items:center;justify-content:center;box-sizing:border-box;background:#f3f4f6;border:1px dashed #9ca3af;color:#6b7280;font:600 12px/1.4 Tahoma,sans-serif;text-align:center;direction:rtl;overflow:hidden;padding:4px';
      ph.textContent = '🖼 ' + text;
      el.replaceWith(ph); stats.imageFallbacks++;
    }
    async function onImgError(img) {
      const src = img.getAttribute('src') || '';
      if (img.dataset.dvFallback) { placeholder(img, 'تعذّر عرض الصورة'); return; }
      img.dataset.dvFallback = '1';
      const blob = blobs.get(src);
      if (blob && blob.type === 'image/tiff') {
        try {
          let p = converted.get(src);
          if (!p) {
            if (!pending.has(src)) pending.set(src, tiffBlobToPngBlob(blob).then((png) => { const u = origCreate.call(URL, png); converted.set(src, u); return u; }));
            p = await pending.get(src);
          }
          if (disposed || !img.isConnected) return;
          img.src = p; stats.tiffConverted++;
          return;
        } catch (e) { console.warn('[pptx-viewer] TIFF decode failed', e && e.message); }
      }
      if (!disposed && img.isConnected) placeholder(img, 'تعذّر عرض الصورة');
    }
    function onMediaError(el) {
      if (el.dataset.dvMediaErr) return; el.dataset.dvMediaErr = '1'; stats.mediaErrors++;
      const isVideo = el.tagName === 'VIDEO';
      const src = el.currentSrc || el.getAttribute('src') || '';
      const blob = blobs.get(src);
      const ext = (blob && MEDIA_EXT[blob.type]) || (isVideo ? 'mp4' : 'mp3');
      const parent = el.parentElement; if (!parent) return;
      if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative';
      const pr = parent.getBoundingClientRect(); const small = pr.width < 150 || pr.height < 70; // أيقونات وسائط صغيرة (شائعة في العروض): الشرح الكامل في شريط الوسائط
      const box = document.createElement('div');
      box.className = 'dv-media-fallback dv-media-fallback-av' + (small ? ' dv-media-fallback-compact' : '');
      if (small) box.title = isVideo ? 'تعذّر تشغيل هذا الفيديو داخل المعاينة — استخدم شريط الوسائط أسفل الشريحة لحفظ الملف الأصلي' : 'تعذّر تشغيل هذا المقطع الصوتي داخل المعاينة';
      box.style.cssText = 'position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;background:rgba(17,24,39,.88);color:#fff;font:600 12px/1.5 Tahoma,sans-serif;text-align:center;direction:rtl;padding:6px;z-index:5';
      const msg = document.createElement('div');
      msg.textContent = small ? '⚠' : (isVideo ? '🎞 تعذّر تشغيل هذا الفيديو داخل المعاينة (الترميز أو الصيغة غير مدعومة في هذا العارض).' : '🔈 تعذّر تشغيل هذا المقطع الصوتي داخل المعاينة.');
      box.appendChild(msg);
      if (blob && !small) {
        const a = document.createElement('a');
        a.href = src; a.download = (isVideo ? 'video-' : 'audio-') + 'media.' + ext; a.textContent = '⬇ حفظ الملف الأصلي لتشغيله ببرنامج آخر';
        a.style.cssText = 'color:#93c5fd;text-decoration:underline;cursor:pointer';
        box.appendChild(a);
      }
      parent.appendChild(box);
    }
    // مشغّل منبثق: يُستخدم لمقاطع الوسائط (حتى لو كانت أيقونة صغيرة داخل الشريحة) — نفس blob: ولا نسخ جديدة من البيانات.
    let pop = null;
    function closePlayer() {
      if (!pop) return;
      try { const m = pop.querySelector('video,audio'); if (m) { m.pause(); m.removeAttribute('src'); m.load(); } } catch (_) { /* ignore */ }
      pop.remove(); pop = null;
    }
    function saveLink(src, blob, label) {
      const a = document.createElement('a'); const isV = /^video\//.test(blob.type);
      a.href = src; a.download = (isV ? 'video-' : 'audio-') + 'media.' + (MEDIA_EXT[blob.type] || (isV ? 'mp4' : 'mp3')); a.textContent = label;
      a.style.cssText = 'color:#93c5fd;text-decoration:underline;cursor:pointer;font-size:12px'; return a;
    }
    function openPlayer(el, host) {
      closePlayer();
      const src = el.currentSrc || el.getAttribute('src') || ''; const blob = blobs.get(src); const isVideo = el.tagName === 'VIDEO';
      pop = document.createElement('div'); pop.className = 'dv-media-pop';
      pop.style.cssText = 'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:30;background:#111827;color:#fff;border-radius:10px;padding:10px;box-shadow:0 10px 40px rgba(0,0,0,.5);max-width:92%;direction:rtl;font:600 12px/1.5 Tahoma,sans-serif;text-align:center';
      const head = document.createElement('div'); head.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:6px';
      const x = document.createElement('button'); x.type = 'button'; x.textContent = '✕ إغلاق'; x.style.cssText = 'background:#374151;color:#fff;border:0;border-radius:6px;padding:3px 10px;cursor:pointer'; x.onclick = closePlayer;
      const t = document.createElement('span'); t.textContent = isVideo ? '🎞 مقطع فيديو من العرض' : '🔈 مقطع صوتي من العرض';
      head.appendChild(t); head.appendChild(x); pop.appendChild(head);
      const m = document.createElement(isVideo ? 'video' : 'audio'); m.controls = true; m.preload = 'metadata';
      if (isVideo) m.style.cssText = 'display:block;max-width:100%;max-height:60vh;min-width:260px;background:#000'; else m.style.cssText = 'display:block;min-width:260px';
      pop.appendChild(m);
      m.addEventListener('error', () => {
        if (pop && !pop.querySelector('.dv-media-pop-err')) {
          m.style.display = 'none'; const e = document.createElement('div'); e.className = 'dv-media-pop-err'; e.style.cssText = 'padding:14px 8px;max-width:340px';
          e.textContent = isVideo ? 'تعذّر تشغيل هذا الفيديو داخل المعاينة (الترميز أو الصيغة غير مدعومة في هذا العارض).' : 'تعذّر تشغيل هذا المقطع الصوتي داخل المعاينة.';
          pop.appendChild(e); if (blob) { const d = document.createElement('div'); d.appendChild(saveLink(src, blob, '⬇ حفظ الملف الأصلي لتشغيله ببرنامج آخر')); pop.appendChild(d); }
        }
      });
      m.src = src; host.appendChild(pop);
      m.play().catch(() => { /* قد يمنع التشغيل التلقائي: المستخدم يضغط ▶ */ });
    }
    // قائمة مقاطع الوسائط في الشريحة المعروضة (لشريط الوسائط)
    function listMedia() { return [...mount.querySelectorAll('video,audio')].map((el) => ({ el, isVideo: el.tagName === 'VIDEO', blob: blobs.get(el.currentSrc || el.getAttribute('src') || '') })); }
    function onError(ev) {
      const t = ev.target; if (!t || !t.tagName || disposed) return;
      if (t.tagName === 'IMG') onImgError(t);
      else if (t.tagName === 'VIDEO' || t.tagName === 'AUDIO') onMediaError(t);
    }
    mount.addEventListener('error', onError, true);
    // مصدر <video> قد يفشل بعد النقر على التشغيل مع preload=none: خطأ العنصر نفسه يُلتقط أعلاه، وكذلك أخطاء <source> الفرعية:
    function dispose() {
      if (disposed) return; disposed = true;
      mount.removeEventListener('error', onError, true);
      closePlayer();
      if (URL.createObjectURL !== origCreate) URL.createObjectURL = origCreate;
      for (const u of converted.values()) { try { URL.revokeObjectURL(u); } catch (_) { /* ignore */ } }
      converted.clear(); pending.clear(); blobs.clear();
    }
    return { dispose, stats, openPlayer, closePlayer, listMedia, saveLink };
  }

  async function render(ctx) {
    const {
      fetchBytes, showLoading, showError, setInfoExtra, addSearchToggle, esc, dom, state,
      addToolBtn, addSep, addZoomControls, toggleFullscreen, setKeyHandler, onCleanup,
    } = ctx;
    const isStale = typeof ctx.isStale === 'function' ? ctx.isStale : () => false; // المرحلة 3: فُتح ملف آخر/أُغلق العارض أثناء التحميل

    showLoading('جارٍ تحليل عرض PowerPoint…');

    let mod, buf;
    try {
      [mod, buf] = await Promise.all([import(VENDOR_URL), fetchBytes()]);
    } catch (err) {
      console.error('[pptx-viewer] failed to load renderer or file bytes', err);
      if (isStale()) return;
      showError('تعذّر تحميل عارض العروض', 'حدث خطأ أثناء تحميل مكوّن العرض أو قراءة الملف.');
      return;
    }
    if (isStale()) return;
    const Renderer = mod.PptxViewer;

    // ── DOM scaffold (same class names as before — app/css/viewer.css's
    // rail/stage/presenting-mode rules are unchanged) ──
    dom.content.className = 'dv-content dv-content-flush';
    dom.content.innerHTML = `<div class="dv-slides-wrap">
      <div class="dv-slides-rail" id="dv-slides-rail"></div>
      <div class="dv-slide-stage" id="dv-slide-stage"><div class="dv-slide-mount" id="dv-slide-mount"></div></div>
    </div>`;
    const wrap = dom.content.querySelector('.dv-slides-wrap');
    const rail = dom.content.querySelector('#dv-slides-rail');
    const stage = dom.content.querySelector('#dv-slide-stage');
    const mount = dom.content.querySelector('#dv-slide-mount');

    // A single malformed/unusual slide must not take down the whole
    // presentation. The renderer already isolates per-slide and
    // per-node failures internally (onSlideError/onNodeError below);
    // this try/catch covers the outer open() call itself (a corrupt
    // ZIP, an unreadable presentation.xml, etc).
    let viewer;
    const failedSlides = new Set();
    const mediaGuard = installMediaGuard(mount, esc);
    window.__pptxMediaStats = mediaGuard.stats;
    try {
      viewer = await Renderer.open(buf, mount, {
        fitMode: 'contain', // fits the mount's own CSS width and re-fits it automatically on resize
        renderMode: 'slide',
        onSlideError: (index, err) => {
          failedSlides.add(index);
          console.warn('[pptx-viewer] slide', index, 'failed to render', err);
        },
        onNodeError: (nodeId, err) => {
          console.warn('[pptx-viewer] node', nodeId, 'failed to render', err);
        },
      });
    } catch (err) {
      console.error('[pptx-viewer] failed to open presentation', err);
      mediaGuard.dispose();
      if (isStale()) return;
      showError('تعذّر عرض هذا الملف', 'قد يكون الملف تالفًا أو بصيغة غير مدعومة.');
      return;
    }

    if (isStale()) { mediaGuard.dispose(); try { viewer.destroy(); } catch {} return; } // فُتح ملف آخر أثناء التحليل: لا نكتب في الواجهة الحالية
    // ملاحظة: onCleanup في الغلاف يحمل دالة واحدة فقط (الأخيرة تحلّ محل السابقة) ⇒ نسجّل دالة واحدة تجمع تفكيك الحارس وviewer.destroy().
    onCleanup(() => { mediaGuard.dispose(); try { viewer.destroy(); } catch {} });
    const slideCount = viewer.slideCount;
    if (!slideCount) {
      showError('العرض التقديمي فارغ', 'لم يتم العثور على أي شرائح في هذا الملف.');
      return;
    }

    setInfoExtra(`<div class="dv-info-row"><span class="k">عدد الشرائح</span><span class="v">${slideCount}</span></div>
      <div class="dv-info-row"><span class="k">ملاحظة</span><span class="v" style="font-size:.68rem;font-weight:500">معاينة تقريبية تحاكي التصميم الأصلي (الخلفية والخطوط والألوان والجداول) — الرسوم المتحركة والتأثيرات المتقدمة غير مدعومة</span></div>`);

    // ── slide titles for the thumbnail rail. Prefers the slide's title
    // placeholder text; many real-world decks (like this repo's own
    // sample) don't use one on every slide, so this falls back to the
    // first non-empty top-level text shape, same as the previous engine. ──
    function plainText(node) {
      if (!node.textBody) return '';
      return node.textBody.paragraphs.map(p => p.runs.map(r => r.text).join('')).join(' ').replace(/\s+/g, ' ').trim();
    }
    function titleFor(index) {
      try {
        const nodes = viewer.presentationData.slides[index].nodes || [];
        const textShapes = nodes.filter(n => n.nodeType === 'shape' && n.textBody);
        const titleShape = textShapes.find(n => n.placeholder && /title/i.test(n.placeholder.type || ''));
        let text = titleShape ? plainText(titleShape) : '';
        if (!text) {
          const firstText = textShapes.map(plainText).find(Boolean);
          if (firstText) text = firstText;
        }
        return text.length > 60 ? text.slice(0, 60) + '…' : text;
      } catch { return ''; }
    }

    // ── presentation-specific state (owned entirely by this engine) ──
    let current = 0;
    let zoomPct = 100;
    let presenting = false;

    const counterEl = document.createElement('span');
    counterEl.className = 'dv-slide-counter';

    function updateNavUi() {
      counterEl.textContent = `${current + 1} / ${slideCount}`;
      rail.querySelectorAll('.dv-slide-thumb').forEach((t, ti) => t.classList.toggle('active', ti === current));
      const activeThumb = rail.children[current];
      if (activeThumb) activeThumb.scrollIntoView({ block: 'nearest' });
    }

    // شريط الوسائط: يظهر فقط إن كانت الشريحة تحوي فيديو/صوت — تشغيل داخل المعاينة (حتى لو كان العنصر أيقونة صغيرة) وحفظ الأصل.
    if (getComputedStyle(wrap).position === 'static') wrap.style.position = 'relative';
    const mediaBar = document.createElement('div'); mediaBar.className = 'dv-media-bar';
    mediaBar.style.cssText = 'display:none;position:absolute;left:50%;bottom:10px;transform:translateX(-50%);z-index:20;background:rgba(17,24,39,.92);color:#fff;border-radius:999px;padding:5px 12px;gap:8px;align-items:center;direction:rtl;font:600 12px Tahoma,sans-serif;box-shadow:0 4px 18px rgba(0,0,0,.35);max-width:90%;flex-wrap:wrap;justify-content:center';
    wrap.appendChild(mediaBar);
    function refreshMediaBar() {
      mediaGuard.closePlayer(); mediaBar.textContent = '';
      const items = mediaGuard.listMedia();
      if (!items.length) { mediaBar.style.display = 'none'; return; }
      mediaBar.style.display = 'flex';
      const lab = document.createElement('span'); lab.textContent = '🎞 وسائط الشريحة:'; mediaBar.appendChild(lab);
      items.forEach((it, k) => {
        const b = document.createElement('button'); b.type = 'button'; b.textContent = `▶ ${it.isVideo ? 'فيديو' : 'صوت'}${items.length > 1 ? ' ' + (k + 1) : ''}`;
        b.style.cssText = 'background:#2563eb;color:#fff;border:0;border-radius:999px;padding:3px 12px;cursor:pointer;font:inherit';
        b.onclick = () => mediaGuard.openPlayer(it.el, wrap); mediaBar.appendChild(b);
        if (it.blob) mediaBar.appendChild(mediaGuard.saveLink(it.el.currentSrc || it.el.getAttribute('src'), it.blob, '⬇ حفظ'));
      });
    }

    async function goTo(i) {
      current = Math.max(0, Math.min(slideCount - 1, i));
      try {
        await viewer.goToSlide(current);
      } catch (err) {
        console.warn('[pptx-viewer] failed to render slide', current, err);
      }
      if (isStale()) return;
      try { refreshMediaBar(); } catch (e) { console.warn('[pptx-viewer] media bar', e); }
      state.searchTarget = mount;
      updateNavUi();
    }

    // ── navigation toolbar ──
    addToolBtn('⏮', 'الشريحة الأولى', () => goTo(0), { iconOnly: true });
    addToolBtn('◀', 'الشريحة السابقة', () => goTo(current - 1), { iconOnly: true });
    dom.toolbar.appendChild(counterEl);
    addToolBtn('▶', 'الشريحة التالية', () => goTo(current + 1), { iconOnly: true });
    addToolBtn('⏭', 'الشريحة الأخيرة', () => goTo(slideCount - 1), { iconOnly: true });
    addSep();

    function setZoomPct(pct) {
      zoomPct = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(pct)));
      viewer.setZoom(zoomPct).catch(() => {});
      const pctEl = dom.toolbar.querySelector('#dv-zoom-pct');
      if (pctEl) pctEl.textContent = zoomPct + '%';
    }
    addZoomControls((delta) => {
      // addZoomControls' onZoom passes a fractional delta (±0.15, matching
      // every other viewer engine's zoom widget) or exactly 0 for reset —
      // translate that into our own whole-percent zoom scale.
      setZoomPct(delta === 0 ? 100 : zoomPct + delta * 100);
    }, 1);

    addToolBtn('↔ ملء العرض', 'ملاءمة العرض', () => setZoomPct(100));
    addToolBtn('▢ ملء الشريحة', 'ملاءمة الشريحة داخل الإطار', () => {
      const box = mount.firstElementChild;
      if (!box) return;
      const renderedHeight = box.getBoundingClientRect().height;
      if (!renderedHeight) return;
      const heightAt100 = renderedHeight / (zoomPct / 100);
      const available = stage.clientHeight - 52; // stage padding
      setZoomPct(Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, 100 * available / heightAt100)));
    });
    addSep();
    const presentBtn = addToolBtn('🖵 عرض تقديمي', 'وضع العرض التقديمي (ملء الشاشة، إخفاء قائمة الشرائح)', togglePresent);

    function togglePresent() {
      presenting = !presenting;
      wrap.classList.toggle('dv-presenting', presenting);
      presentBtn.classList.toggle('dv-btn-active', presenting);
      if (presenting && !document.fullscreenElement) toggleFullscreen();
      else if (!presenting && document.fullscreenElement) toggleFullscreen();
    }

    // ── keyboard navigation (same bindings as before) ──
    setKeyHandler((e) => {
      const typing = document.activeElement && (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA');
      if (typing) return false;
      if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') { goTo(current + 1); e.preventDefault(); return true; }
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') { goTo(current - 1); e.preventDefault(); return true; }
      if (e.key === 'Home') { goTo(0); e.preventDefault(); return true; }
      if (e.key === 'End') { goTo(slideCount - 1); e.preventDefault(); return true; }
      if (e.key === 'Escape' && presenting) { togglePresent(); e.preventDefault(); return true; }
      return false; // let the shell handle plain Escape (close), F (fullscreen), Ctrl/Cmd+F (search)
    });

    // Dispose the renderer's internal state (ResizeObserver, mounted
    // chart instances, etc.) — mirrors the old engine's onCleanup use
    // for its own hand-rolled ResizeObserver, now owned by the library.

    // ── thumbnail rail ──
    const railFrag = document.createDocumentFragment();
    for (let i = 0; i < slideCount; i++) {
      const t = document.createElement('div');
      t.className = 'dv-slide-thumb';
      const title = titleFor(i);
      t.innerHTML = `<span class="dv-slide-thumb-num">${i + 1}</span>${esc(title || (failedSlides.has(i) ? '⚠ تعذّر عرض هذه الشريحة' : '(بدون عنوان)'))}`;
      t.addEventListener('click', () => goTo(i));
      railFrag.appendChild(t);
    }
    rail.appendChild(railFrag);

    await goTo(0);
    addSearchToggle();
  }

  return { render };
})();
