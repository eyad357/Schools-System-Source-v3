/* ════════════════════════════════════════════════════════════
   GatView — صفحة قسم «📊 تحليل بطاقة القدرات والتحصيلي» (قسم مستقل في القائمة الجانبية، منفصل تمامًا عن تحليل نافس)
   ────────────────────────────────────────────────────────────
   المسار: رفع PDF ← تحقق ← قراءة الصفحات (PDFEngine) ← GatExtract ← GatAnalysis ← حفظ الملف والنتائج في /api/gat ← عرض النتائج.
   الخصائص (على نمط تحليل نافس، بحالة ومسار ومجلد منفصلة):
     🔍 عرض التقرير داخل البرنامج · 📥 PDF · 📄 Word · 🔄 رفع بطاقة جديدة (استبدال بتأكيد) · 👁 عرض الملف الأصلي · 🗑 حذف · 🔄 إعادة التحليل إن تغيّر الملف.
   • لا تقرأ ولا تكتب حالة نافس ولا تستدعي /api/nafs؛ حالتها في /api/gat وملفها في مجلد «تحليل القدرات والتحصيلي».
   • النتائج المعروضة تُبنى دائمًا من المحفوظ؛ وعند فشل ملف جديد لا يتغير المحفوظ ولا تُعرض أرقام غير موثوقة.
   • حالة الحفظ صادقة: «تم حفظ التقرير» فقط بعد كتابة الملف فعلًا، و«أُلغي الحفظ» فقط إن أغلق المستخدم نافذة الحفظ، والفشل برسالة سببه.
   • PDF: electronAPI.printReportToPdf (محرك Chromium المدمج) ثم فحص الملف الناتج؛ Word: docx.Packer + OfficeFinalize.
   ════════════════════════════════════════════════════════════ */
var GatView = (function () {
  'use strict';
  const MAX_BYTES = 60 * 1024 * 1024;
  const S = { phase: 'loading', error: '', srv: null, A: null, srcName: '', busy: false, prog: null, name: '', msg: null, pending: null, confirmDel: false, exporting: false, exportFmt: null, expMsg: '', expKind: '', preview: false };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const $ = (id) => document.getElementById(id);
  const toast = (m, t) => { if (typeof showToast === 'function') showToast(m, t); };
  function fail(code, message) { const e = new Error(message); e.userCode = code; return e; }
  const NAV = 'غير متاح';
  const isNum = (v) => typeof v === 'number' && isFinite(v);
  const f1 = (v, d) => (isNum(v) ? String(Math.round(v * Math.pow(10, d == null ? 1 : d)) / Math.pow(10, d == null ? 1 : d)) : NAV);
  const fmtSize = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' م.ب' : Math.max(1, Math.round(b / 1024)) + ' ك.ب');
  const fmtDate = (iso) => { try { const d = new Date(iso); return isNaN(d) ? '—' : d.toLocaleString('ar-SA-u-nu-latn-ca-gregory', { dateStyle: 'medium', timeStyle: 'short' }); } catch (_) { return '—'; } };

  // ── الخادم (/api/gat فقط) ────────────────────────────────
  async function jget(url) { const r = await fetch(url); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }
  async function jsend(method, url, body) {
    const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, data: j };
  }
  async function sha256(buf) { const h = await crypto.subtle.digest('SHA-256', buf); return Array.from(new Uint8Array(h)).map((b) => b.toString(16).padStart(2, '0')).join(''); }
  const stateOf = () => (S.srv && S.srv.state ? S.srv.state : null);
  const docOf = () => { const st = stateOf(); return st && st.doc ? st.doc : null; };
  const fileInfo = () => (S.srv && S.srv.file) || {};

  /** النتائج تُبنى دائمًا من المحفوظ على الخادم (لا نسخة قديمة في الذاكرة). */
  function rebuild() {
    const st = stateOf(); S.A = null; S.srcName = '';
    if (!st || !st.extracted || !st.doc) return;
    try { const A = GatAnalysis.build(st.extracted); if (A && A.ok) { S.A = A; S.srcName = st.doc.originalName || st.doc.filename || ''; } } catch (e) { console.error('[GatView] rebuild', e); }
  }
  async function load() { S.srv = await jget('/api/gat'); rebuild(); }

  // ── قراءة PDF (نفس بنية صفحات نافس لكن بدون المساس بوحدته) ──────
  async function readPdf(buf, onProgress) {
    if (typeof PDFEngine === 'undefined') throw fail('LIB', 'مكوّن قراءة PDF غير متاح. أعد تشغيل البرنامج.');
    let doc;
    try { doc = await PDFEngine.openDocument({ data: buf.slice(0) }); } catch (e) {
      if (e && e.name === 'PasswordException') throw fail('ENCRYPTED', 'الملف محمي بكلمة مرور. أزل الحماية ثم أعد رفعه.');
      throw fail('CORRUPT', 'تعذر فتح الملف: قد يكون تالفًا أو غير مكتمل.');
    }
    try {
      const pages = [];
      for (let p = 1; p <= doc.numPages; p++) {
        const pg = await doc.getPage(p), vp = pg.getViewport({ scale: 1 }), tc = await pg.getTextContent();
        let fills = [];
        try { if (typeof pdfjsLib !== 'undefined' && pdfjsLib.OPS && typeof NafsExtract !== 'undefined' && NafsExtract.collectFills) fills = NafsExtract.collectFills(await pg.getOperatorList(), pdfjsLib.OPS, vp.height); } catch (_) { fills = []; }
        pages.push({ page: p, w: vp.width, h: vp.height, items: tc.items.filter((i) => i.str !== undefined && i.str !== '').map((i) => ({ str: i.str, x: i.transform[4], y: i.transform[5], w: i.width, h: i.height })), fills });
        if (onProgress) onProgress(Math.round(p / doc.numPages * 100));
        if (p % 2 === 0) await tick();
      }
      return pages;
    } finally { try { PDFEngine.destroyDocument(doc); } catch (_) { /* ignore */ } }
  }

  /** من صفحات PDF إلى {parsed, A}: يرفض الملف غير الصالح برسالة عربية دون إرجاع أرقام غير موثوقة. */
  function parsePages(pages) {
    const parsed = GatExtract.parseCard(pages);
    if (!parsed.ok) throw fail(parsed.code || 'PARSE', parsed.error || 'تعذر تحليل الملف.');
    const prob = GatExtract.essentialProblem(parsed); if (prob) throw fail('NO_RESULTS', prob);
    const A = GatAnalysis.build(parsed);
    if (!A.ok) throw fail('NO_RESULTS', A.error);
    return { parsed, A };
  }
  const analyzePages = (pages) => parsePages(pages).A;

  // ── رفع/استبدال ─────────────────────────────────────────
  function setMsg(text, kind) { S.msg = text ? { text, kind: kind || 'info' } : null; }
  function setProg(pct, label) { S.prog = { pct, label }; const el = $('gat-prog'); if (el) { el.firstElementChild.style.width = pct + '%'; el.nextElementSibling.textContent = label || ''; } }
  const BAD = 'تعذر تحليل الملف. تأكد أنه بطاقة القدرات والتحصيلي الصادرة من المنصة بصيغة PDF.';

  async function handleFile(file) {
    if (!file || S.busy) return;
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') { setMsg('الملف المختار ليس PDF. اختر بطاقة القدرات والتحصيلي بصيغة PDF.', 'err'); return render(); }
    if (!file.size) { setMsg('الملف فارغ.', 'err'); return render(); }
    if (file.size > MAX_BYTES) { setMsg('حجم الملف أكبر من الحد المسموح (60 ميغابايت).', 'err'); return render(); }
    S.busy = true; setMsg(null); S.pending = null; S.confirmDel = false; S.name = file.name; S.prog = { pct: 3, label: 'جاري قراءة الملف...' }; render();
    try {
      const buf = await file.arrayBuffer();
      if (new TextDecoder('latin1').decode(buf.slice(0, 5)) !== '%PDF-') throw fail('NOT_PDF', 'الملف ليس PDF سليمًا أو تالف.');
      await analyzeBuffer(buf, { name: file.name, size: file.size, fromDisk: false });
    } catch (err) {
      console.error('[GatView]', err);
      setMsg((err && err.userCode ? err.message : BAD) + (S.A ? ' بقيت نتائج البطاقة الحالية «' + (S.srcName || '') + '» كما هي.' : ''), 'err');
    } finally { S.busy = false; S.prog = null; render(); }
  }

  /** قراءة + استخراج + تحقق. إن كانت هناك بطاقة محفوظة يُوقَف الاعتماد على تأكيد المستخدم؛ ولا يتغير المحفوظ قبل نجاح كل الخطوات. */
  async function analyzeBuffer(buf, meta) {
    const pages = await readPdf(buf, (p) => setProg(5 + Math.round(p * 0.6), 'قراءة الصفحات... ' + p + '%'));
    setProg(70, 'استخراج النتائج وتحليلها...'); await tick();
    const { parsed, A } = parsePages(pages);
    const sha = await sha256(buf);
    const oldDoc = docOf();
    if (oldDoc && oldDoc.sha256 === sha && !meta.fromDisk) { setMsg('هذا الملف مطابق تمامًا للبطاقة المحلَّلة حاليًا؛ لم يُغيَّر شيء.', 'info'); return; }
    const pend = { buf, name: meta.name, size: meta.size, sha, pages: pages.length, parsed, A, fromDisk: !!meta.fromDisk };
    if (oldDoc) { S.pending = pend; setMsg(null); setProg(100, ''); return; } // يلزم التأكيد
    await commit(pend);
  }

  async function commit(pend) {
    setProg(85, 'جاري حفظ الملف والتحليل...');
    const st = stateOf();
    let staged = null;
    if (!pend.fromDisk) {
      const up = await fetch('/api/gat/stage', { method: 'POST', headers: { 'Content-Type': 'application/pdf', 'x-filename': encodeURIComponent(pend.name) }, body: pend.buf });
      const uj = await up.json().catch(() => ({}));
      if (!up.ok) throw fail('STORAGE', uj.error || 'تعذر حفظ الملف.');
      if (uj.sha256 !== pend.sha) throw fail('STORAGE', 'تعذر التحقق من سلامة الملف المرفوع. أعد المحاولة.');
      staged = uj.staged;
    }
    const r = await jsend('PUT', '/api/gat/commit', { staged, originalName: pend.name, extracted: pend.parsed, baseRevision: st ? st.revision : 0, sha256: pend.sha, pages: pend.pages });
    if (!r.ok) {
      if (r.status === 409 && r.data.reason === 'STALE') { await load(); throw fail('STALE', 'تغيّر التحليل المحفوظ أثناء المعالجة. حُدّثت الصفحة؛ أعد رفع الملف.'); }
      throw fail('STORAGE', r.data.error || 'تعذر حفظ نتيجة التحليل. لم يتغير التحليل السابق.');
    }
    await load();
    // النجاح لا يُعلن إلا بعد استرجاع المحفوظ فعليًا والتأكد أنه لهذا الملف
    const d = docOf();
    if (!d || d.sha256 !== pend.sha || !S.A) throw fail('STORAGE', 'تعذر التحقق من حفظ التحليل. لم يتغير التحليل السابق.');
    S.pending = null; S.expMsg = ''; S.expKind = ''; setMsg(null);
    toast('✅ اكتمل تحليل البطاقة وجاهزية التقرير');
  }
  async function confirmPending() {
    const pend = S.pending; if (!pend || S.busy) return;
    S.busy = true; render();
    try { await commit(pend); } catch (err) { console.error('[GatView]', err); setMsg(err.userCode ? err.message : 'تعذر حفظ التحليل. لم يتغير التحليل السابق.', 'err'); } finally { S.busy = false; S.prog = null; render(); }
  }
  function cancelPending() { S.pending = null; setMsg('أُلغي الاستبدال؛ بقيت البطاقة الحالية ونتائجها كما هي.', 'info'); render(); }

  /** إعادة تحليل الملف الموجود في المجلد (بعد أن تغيّر على القرص). */
  async function reanalyze() {
    if (S.busy) return;
    const d = docOf(); if (!d) return;
    S.busy = true; setMsg(null); S.name = d.originalName || d.filename; S.prog = { pct: 3, label: 'جاري قراءة الملف الحالي من المجلد...' }; render();
    try {
      const r = await fetch('/api/sections/gat/file/' + encodeURIComponent(d.filename));
      if (!r.ok) throw fail('MISSING', 'تعذر قراءة الملف من مجلد «تحليل القدرات والتحصيلي». أعد رفعه.');
      const buf = await r.arrayBuffer();
      await analyzeBuffer(buf, { name: d.originalName, size: buf.byteLength, fromDisk: true });
    } catch (err) { console.error('[GatView]', err); setMsg(err.userCode ? err.message : 'تعذرت إعادة التحليل.', 'err'); } finally { S.busy = false; S.prog = null; render(); }
  }

  async function removeDoc() {
    S.confirmDel = false;
    try {
      const r = await fetch('/api/gat/doc', { method: 'DELETE' });
      if (!r.ok) { const j = await r.json().catch(() => ({})); setMsg(j.error || 'تعذر حذف الملف.', 'err'); return render(); }
      closePreview(); await load(); S.pending = null; S.expMsg = ''; S.expKind = ''; setMsg('حُذفت البطاقة ونتائج تحليلها من هذا القسم. لم يتأثر أي قسم آخر.', 'info');
    } catch (e) { console.error('[GatView]', e); setMsg('تعذر حذف الملف.', 'err'); }
    render();
  }
  function viewDoc() {
    const d = docOf(); if (!d) return;
    if (typeof Viewer === 'undefined') { setMsg('تعذر فتح عارض الملفات.', 'err'); return render(); }
    Viewer.openSection('gat', { name: d.filename, ext: '.pdf', bytes: d.size, size: d.size, modified: d.uploadedAt, created: d.uploadedAt });
  }

  // ── التنزيل والمعاينة ───────────────────────────────────
  function exportBlock() {
    if (!S.A) return 'لا يوجد تحليل صالح للتصدير. ارفع بطاقة القدرات والتحصيلي أولًا.';
    const f = fileInfo();
    if (f.changed) return 'ملف البطاقة تغيّر في المجلد عمّا حُلِّل. أعد تحليله أولًا؛ لا يُصدَّر تقرير من تحليل قديم.';
    if (S.pending) return 'هناك استبدال معلّق بانتظار تأكيدك. اعتمده أو ألغه قبل التصدير.';
    return '';
  }
  function setExp(msg, kind) { S.expMsg = msg || ''; S.expKind = kind || ''; const el = $('gat-exp'); if (el) { el.textContent = msg || ''; el.className = 'gat-exp ' + (kind || ''); } }
  /** حالة «جارٍ التصدير»: الأزرار تُعطَّل ويظهر مؤشر تحميل داخل الزر المضغوط نفسه (مؤشر الماوس يبقى طبيعيًا). */
  function setBusyBtns(on, fmt) { S.exporting = on; S.exportFmt = on ? fmt : null; const w = $('gat-bar'); if (w) w.outerHTML = exportBar(); const pv = $('gat-prev'); if (pv) pv.querySelectorAll('[data-pv]').forEach((b) => { b.disabled = on; }); }
  /**
   * يسلّم الملف للمستخدم ويُرجع نتيجة صريحة: {saved:true, where} | {canceled:true}. الفشل يُرمى كخطأ برسالة سببه.
   * «أُلغي» لا يُعلن إلا إن أغلق المستخدم نافذة الحفظ فعلًا؛ و«تم الحفظ» لا يُعلن إلا بمسار مكتوب فعلًا.
   */
  async function deliver(data, name, mime, title, filterName, ext) {
    if (window.electronAPI && typeof window.electronAPI.saveFile === 'function') {
      const r = await window.electronAPI.saveFile({ defaultName: name, data, title, filters: [{ name: filterName, extensions: [ext] }] });
      if (r && r.canceled === true) return { canceled: true };
      if (!r || r.error) throw fail('SAVE', (r && r.error) || 'تعذر حفظ الملف.');
      if (typeof r.filePath !== 'string' || !r.filePath) throw fail('SAVE', 'لم يؤكد البرنامج كتابة الملف. لم يُعلَن نجاح الحفظ؛ أعد المحاولة.');
      return { saved: true, where: r.filePath };
    }
    const url = URL.createObjectURL(new Blob([data], { type: mime }));
    const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    return { saved: true, where: name, download: true };
  }
  const input = () => ({ A: S.A, schoolName: (S.A.school && S.A.school.name && S.A.school.name.text) || '', now: new Date().toISOString() });
  async function chartImages(inp) {
    if (typeof GatReportHtml === 'undefined') return [];
    try { if (typeof NafsLoader !== 'undefined') await NafsLoader.ensureFonts(); } catch (_) { /* الخط اختياري هنا */ }
    const html = GatReportHtml.build(inp, { fonts: false }).html;
    const fonts = typeof NafsReportFonts !== 'undefined' ? NafsReportFonts : null;
    const style = fonts ? '<style>@font-face{font-family:NafsTajawal;font-weight:400;src:url(data:font/ttf;base64,' + fonts.regular + ')}@font-face{font-family:NafsTajawal;font-weight:700;src:url(data:font/ttf;base64,' + fonts.bold + ')}</style>' : '';
    const out = [], re = /<figure class="chart"><figcaption>([\s\S]*?)<\/figcaption>(<svg[\s\S]*?<\/svg>)/g; let m;
    const dec = (t) => { const e = document.createElement('textarea'); e.innerHTML = t; return e.value; };
    while ((m = re.exec(html))) {
      const vb = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(m[2]); if (!vb) continue;
      const W = +vb[1], H = +vb[2], SC = 3;
      const svg = m[2].replace(/width="100%"/, 'width="' + W * SC + '" height="' + H * SC + '"').replace(/(<svg[^>]*>)/, '$1' + style);
      const img = new Image(); const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
      await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('svg')); img.src = url; });
      if (document.fonts && document.fonts.ready) await document.fonts.ready;
      const cv = document.createElement('canvas'); cv.width = W * SC; cv.height = H * SC; const cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height); cx.drawImage(img, 0, 0, cv.width, cv.height);
      const blob = await new Promise((r) => cv.toBlob(r, 'image/png')); if (!blob) continue;
      out.push({ title: dec(m[1].replace(/<[^>]+>/g, '')), data: new Uint8Array(await blob.arrayBuffer()), width: W, height: H });
    }
    return out;
  }
  /** فحص ملف PDF الناتج: ترويسة %PDF، نهاية %%EOF، حجم معقول، وفتحه بـ pdf.js وعدد الصفحات. */
  async function checkPdf(bytes) {
    const head = String.fromCharCode.apply(null, bytes.subarray(0, 5));
    const tail = String.fromCharCode.apply(null, bytes.subarray(Math.max(0, bytes.length - 1100)));
    if (head !== '%PDF-' || tail.indexOf('%%EOF') < 0) throw fail('BAD_FILE', 'الملف الناتج ليس PDF سليمًا.');
    if (bytes.length < 10 * 1024) throw fail('BAD_FILE', 'ملف PDF الناتج صغير جدًا ويبدو فارغًا.');
    let pages = null;
    if (typeof PDFEngine !== 'undefined') {
      let doc; try { doc = await PDFEngine.openDocument({ data: bytes.slice().buffer }); } catch (e) { throw fail('BAD_FILE', 'تعذر فتح ملف PDF الناتج للتحقق منه.'); }
      pages = doc.numPages; try { PDFEngine.destroyDocument(doc); } catch (_) { /* ignore */ }
      if (!pages) throw fail('BAD_FILE', 'ملف PDF الناتج بلا صفحات.');
    }
    return pages;
  }
  async function exportReport(fmt) {
    if (S.exporting || !S.A) return;
    const isPdf = fmt === 'pdf';
    setBusyBtns(true);
    try {
      let data, mime, title, filterName, ext;
      const inp = input();
      if (!isPdf) {
        if (typeof docx === 'undefined' || typeof GatReportDocx === 'undefined') throw fail('LIB', 'مكوّن إنشاء Word غير متاح. أعد تشغيل البرنامج.');
        setExp('جاري تجهيز الرسوم البيانية...', 'busy'); await tick();
        let ci = []; try { ci = await chartImages(inp); } catch (e) { console.warn('[GatView] chart images skipped', e); }
        setExp('جاري إنشاء مستند Word...', 'busy'); await tick();
        const built = GatReportDocx.make(docx, Object.assign({}, inp, { chartImages: ci }));
        const blob = await docx.Packer.toBlob(built.document);
        data = new Uint8Array(await blob.arrayBuffer());
        if (!data.length || data[0] !== 0x50 || data[1] !== 0x4b) throw fail('BAD_FILE', 'تعذر إنشاء ملف Word.');
        if (typeof OfficeFinalize !== 'undefined' && typeof JSZip !== 'undefined') { try { data = await OfficeFinalize.finalize(JSZip, data); } catch (e) { console.error('[GatView] DOCX finalize failed', e); throw fail('BAD_FILE', 'تعذر إنهاء ملف Word بصورة سليمة.'); } }
        mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'; title = 'حفظ تقرير القدرات والتحصيلي (Word)'; filterName = 'مستند Word'; ext = 'docx';
      } else {
        const api = window.electronAPI;
        if (!api || typeof api.printReportToPdf !== 'function') throw fail('NO_PRINTER', 'إنشاء PDF يتطلب تشغيل البرنامج المكتبي (محرك الطباعة غير متاح في هذا العرض). يمكنك تنزيل نسخة Word.');
        if (typeof GatReportHtml === 'undefined') throw fail('LIB', 'مكوّن إنشاء PDF غير متاح. أعد تشغيل البرنامج.');
        if (typeof NafsLoader !== 'undefined') { try { await NafsLoader.ensureFonts(); } catch (_) { throw fail('LIB', 'تعذر تحميل خطوط التقرير. أعد المحاولة أو أعد تشغيل البرنامج.'); } }
        setExp('جاري تجهيز صفحات التقرير...', 'busy'); await tick();
        const built = GatReportHtml.build(inp, {});
        const r = await api.printReportToPdf(built.html);
        if (!r || r.error || !r.data) throw fail('PRINT', (r && r.error) || 'تعذر إنشاء PDF من محرك الطباعة.');
        data = new Uint8Array(r.data);
        setExp('جاري التحقق من الملف الناتج...', 'busy'); await tick();
        await checkPdf(data);
        mime = 'application/pdf'; title = 'حفظ تقرير القدرات والتحصيلي (PDF)'; filterName = 'ملف PDF'; ext = 'pdf';
      }
      setExp('اختر مكان حفظ الملف...', 'busy');
      const name = 'تقرير_القدرات_والتحصيلي.' + ext;
      const where = await deliver(data, name, mime, title, filterName, ext);
      if (where == null) return;
      setExp('✅ ' + (window.electronAPI ? 'حُفظ التقرير: ' + where : 'تم إنشاء التقرير وتنزيله: ' + name), 'ok');
    } catch (err) {
      console.error('[GatView] export failed', isPdf ? 'PDF' : 'DOCX', err);
      setExp('⚠️ ' + (err && err.userCode ? err.message : (isPdf ? 'تعذر إنشاء PDF.' : 'تعذر إنشاء ملف Word.') + ' حاول مرة أخرى.'), 'err');
    } finally { setBusyBtns(false); }
  }


  async function exportReport(fmt) {
    if (S.exporting) return;
    const isPdf = fmt === 'pdf';
    const blocked = exportBlock(); if (blocked) { setExp('⚠️ ' + blocked, 'err'); return; }
    setBusyBtns(true, fmt);
    try {
      if ((isPdf && typeof GatReportHtml === 'undefined') || (!isPdf && (typeof docx === 'undefined' || typeof GatReportDocx === 'undefined'))) throw fail('LIB', 'مكوّن إنشاء التقرير غير متاح. أعد تشغيل البرنامج.');
      setExp('جاري تحميل أحدث تحليل محفوظ...', 'busy'); await tick();
      await load();
      if (!S.A) throw fail('NO_ANALYSIS', 'لا يوجد تحليل صالح للتصدير.');
      const stamp = stateOf().revision;
      let data, mime, title, filterName, ext, pages = null;
      const inp = input();
      if (!isPdf) {
        setExp('جاري تجهيز الرسوم البيانية...', 'busy'); await tick();
        let ci = []; try { ci = await chartImages(inp); } catch (e) { console.warn('[GatView] chart images skipped', e); }
        setExp('جاري إنشاء مستند Word...', 'busy'); await tick();
        const built = GatReportDocx.make(docx, Object.assign({}, inp, { chartImages: ci }));
        const blob = await docx.Packer.toBlob(built.document);
        data = new Uint8Array(await blob.arrayBuffer());
        if (!data.length || data[0] !== 0x50 || data[1] !== 0x4b) throw fail('BAD_FILE', 'تعذر إنشاء ملف Word.');
        if (typeof OfficeFinalize !== 'undefined' && typeof JSZip !== 'undefined') { try { data = await OfficeFinalize.finalize(JSZip, data); } catch (e) { console.error('[GatView] DOCX finalize failed', e); throw fail('BAD_FILE', 'تعذر إنهاء ملف Word بصورة سليمة.'); } }
        mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'; title = 'حفظ تقرير القدرات والتحصيلي (Word)'; filterName = 'مستند Word'; ext = 'docx';
      } else {
        const api = window.electronAPI;
        if (!api || typeof api.printReportToPdf !== 'function') throw fail('NO_PRINTER', 'إنشاء PDF يتطلب تشغيل البرنامج المكتبي (محرك الطباعة غير متاح في هذا العرض). يمكنك تنزيل نسخة Word.');
        if (typeof NafsLoader !== 'undefined') { try { await NafsLoader.ensureFonts(); } catch (_) { throw fail('LIB', 'تعذر تحميل خطوط التقرير. أعد المحاولة أو أعد تشغيل البرنامج.'); } }
        setExp('جاري تجهيز صفحات التقرير...', 'busy'); await tick();
        const built = GatReportHtml.build(inp, {});
        const r = await api.printReportToPdf(built.html);
        if (!r || r.error || !r.data) throw fail('PRINT', (r && r.error) || 'تعذر إنشاء PDF من محرك الطباعة.');
        data = new Uint8Array(r.data);
        setExp('جاري التحقق من الملف الناتج...', 'busy'); await tick();
        pages = await checkPdf(data);
        mime = 'application/pdf'; title = 'حفظ تقرير القدرات والتحصيلي (PDF)'; filterName = 'ملف PDF'; ext = 'pdf';
      }
      const chk = await jget('/api/gat').catch(() => null);
      if (!chk || !chk.state || chk.state.revision !== stamp) throw fail('STALE', 'تغيّر التحليل أثناء إنشاء التقرير. أعد المحاولة ليُبنى من التحليل الحالي.');
      const name = 'تقرير_القدرات_والتحصيلي.' + ext;
      setExp('اختر مكان حفظ الملف...', 'busy');
      const res = await deliver(data, name, mime, title, filterName, ext);
      if (res.canceled) { setExp('لم يُحفظ الملف: أُغلقت نافذة الحفظ دون اختيار مكان، ولم يُكتب أي ملف.', 'info'); return; }
      const rec = await jsend('POST', '/api/gat/exports', { kind: isPdf ? 'pdf' : 'docx', filename: name, size: data.length, pages, revision: stamp });
      if (rec.ok && S.srv && S.srv.state) S.srv.state.exportsHistory = rec.data.exportsHistory;
      setExp('✅ ' + (res.download ? 'تم إنشاء التقرير وبدأ تنزيله: ' + res.where : 'تم حفظ التقرير في: ' + res.where), 'ok');
    } catch (err) {
      console.error('[GatView] export failed', isPdf ? 'PDF' : 'DOCX', err);
      setExp('⚠️ ' + (err && err.userCode ? err.message : (isPdf ? 'تعذر إنشاء PDF.' : 'تعذر إنشاء ملف Word.') + ' حاول مرة أخرى.'), 'err');
    } finally { setBusyBtns(false); }
  }

  // ── المعاينة الكاملة داخل البرنامج ────────────────────────
  function closePreview() { const o = $('gat-prev'); if (o) o.remove(); S.preview = false; document.removeEventListener('keydown', prevKey); }
  function prevKey(e) { if (e.key === 'Escape') closePreview(); }
  async function openPreview() {
    if (S.exporting) return;
    const blocked = exportBlock(); if (blocked) { setExp('⚠️ ' + blocked, 'err'); return; }
    try {
      if (typeof GatReportHtml === 'undefined') throw fail('LIB', 'مكوّن عرض التقرير غير متاح. أعد تشغيل البرنامج.');
      await load();
      if (!S.A) throw fail('NO_ANALYSIS', 'لا يوجد تحليل صالح لعرضه.');
      const built = GatReportHtml.build(input(), { fonts: false }); // الخط المضمّن data: يمنعه CSP التطبيق في المعاينة؛ يُضمَّن في PDF فقط
      closePreview();
      const o = document.createElement('div'); o.id = 'gat-prev'; o.className = 'gat-prev'; o.setAttribute('role', 'dialog'); o.setAttribute('aria-modal', 'true'); o.setAttribute('aria-label', 'عرض التقرير التحليلي');
      o.innerHTML = '<div class="gat-prev-bar"><b>📄 التقرير التحليلي لبطاقة القدرات والتحصيلي</b><span class="grow"></span><button class="an-btn sm primary" data-pv="pdf">📥 تحميل PDF</button><button class="an-btn sm primary" data-pv="docx">📄 تحميل Word</button><button class="an-btn sm ghost" data-pv="close">✕ إغلاق</button></div><iframe class="gat-prev-frame" title="التقرير التحليلي" sandbox=""></iframe>';
      document.body.appendChild(o);
      o.querySelector('iframe').srcdoc = built.html;
      o.onclick = (e) => { const b = e.target.closest('[data-pv]'); if (!b || b.disabled) return; if (b.dataset.pv === 'close') closePreview(); else { const f = b.dataset.pv; closePreview(); exportReport(f); } };
      document.addEventListener('keydown', prevKey); S.preview = true;
    } catch (err) { console.error('[GatView] preview', err); setExp('⚠️ ' + (err && err.userCode ? err.message : 'تعذر عرض التقرير.'), 'err'); }
  }

  // ── العرض ───────────────────────────────────────────────
  function kpi(label, val, sub) { return '<div class="gat-kpi"><span>' + esc(label) + '</span><b>' + val + '</b>' + (sub ? '<small>' + sub + '</small>' : '') + '</div>'; }
  function resultHtml() {
    const A = S.A, sc = A.school || {};
    const t = (k) => (sc[k] && sc[k].text) || '';
    let h = '<div class="gat-school"><b>' + esc(t('name') || 'اسم المدرسة غير متوفر') + '</b><span>' + esc([t('stage'), t('gender'), t('region'), t('admin')].filter(Boolean).join(' — ')) + '</span></div>';
    A.tests.forEach((x) => {
      const ch = isNum(x.change) ? '<span class="gat-' + (x.change > 0 ? 'up' : x.change < 0 ? 'dn' : 'eq') + '">' + (x.change > 0 ? '+' : x.change < 0 ? '−' : '') + f1(Math.abs(x.change), 2) + '%</span>' : NAV;
      h += '<div class="gat-test"><h4>' + esc(x.title) + (x.year ? ' <small>(' + esc(x.year) + ')</small>' : '') + '</h4><div class="gat-kpis">' +
        kpi('عدد المختبرين', isNum(x.tested) ? String(x.tested) : NAV) + kpi('متوسط الدرجات', f1(x.avg, 1), x.perfLevel ? 'مستوى «' + esc(GatAnalysis.LV_AR[x.perfLevel]) + '»' : '') + kpi('مقدار التغير', ch) +
        kpi('الترتيب على المملكة', x.ranking.kingdom && isNum(x.ranking.kingdom.pct) ? f1(x.ranking.kingdom.pct, 2) + '%' : NAV) + '</div>';
      const bars = x.levels.filter((l) => isNum(l.value));
      if (bars.length) h += '<div class="gat-stack" role="img" aria-label="توزيع المستويات">' + bars.map((l) => '<i class="lv-' + l.id + '" style="width:' + Math.max(l.value, 6) + '%" title="' + esc(l.ar) + '">' + f1(l.value) + '%</i>').join('') + '</div><div class="gat-lg">' + x.levels.map((l) => '<span><i class="lv-' + l.id + '"></i>' + esc(l.ar) + '</span>').join('') + '</div>';
      const chips = [];
      if (x.notes.length || x.levels.some((l) => l.status === 'review')) chips.push('تحتوي بعض القيم على تقدير من الرسم — راجع التقرير.');
      if (!x.available.subdomains) chips.push('لا مجالات فرعية في البطاقة');
      if (!x.available.comparison) chips.push('لا مقارنة بالمرجعيات في البطاقة');
      if (!x.available.ranking) chips.push('لا ترتيب في البطاقة');
      if (chips.length) h += '<p class="gat-note">' + chips.map(esc).join(' · ') + '</p>';
      h += '</div>';
    });
    if (A.quality.issues.length) h += '<div class="gat-warn"><b>تنبيهات اتساق</b><br>' + A.quality.issues.map(esc).join('<br>') + '</div>';
    h += '<p class="gat-note">التقارير تحليل مبني على أرقام البطاقة؛ التوصيات تحليلية وليست نتائج رسمية.</p>';
    return h;
  }
  const SPIN = '<span class="gat-spin" aria-hidden="true"></span>';
  /** شريط التقرير: أول عنصر في أعلى النتائج (عرض + PDF + Word) مع الحالة. */
  function exportBar() {
    const blocked = exportBlock(), off = S.exporting || S.busy || !!blocked, dis = off ? ' disabled' : '';
    const btn = (cls, act, ic, label) => {
      const busy = S.exporting && S.exportFmt === act;
      return '<button type="button" class="gat-exp-btn ' + cls + (busy ? ' is-busy' : '') + '" data-gact="' + act + '"' + dis + (busy ? ' aria-busy="true"' : '') + '>' + (busy ? SPIN + '<span>جارٍ تجهيز التقرير...</span>' : '<span class="ic" aria-hidden="true">' + ic + '</span><span>' + label + '</span>') + '</button>';
    };
    return '<div id="gat-bar" class="gat-exportbar" role="group" aria-label="التقرير التحليلي"><div class="gat-exp-btns">'
      + btn('view', 'preview', '▤', '🔍 عرض التقرير التحليلي') + btn('pdf', 'pdf', 'PDF', '📥 تحميل التقرير التحليلي PDF') + btn('word', 'docx', 'W', '📄 تحميل التقرير التحليلي Word') + '</div>'
      + '<div id="gat-exp" class="gat-exp ' + esc(S.expKind) + '" role="status" aria-live="polite">' + esc(S.expMsg) + '</div>'
      + (blocked && !S.exporting && !S.pending ? '<div class="gat-msg err">' + esc(blocked) + '</div>' : '') + '</div>';
  }
  /** مجموعة إدارة البطاقة: استبدال / عرض الأصل / حذف / إعادة تحليل. */
  function managePanel() {
    const d = docOf(), f = fileInfo(), off = S.busy || S.exporting ? ' disabled' : '';
    let h = '<div class="gat-manage" role="group" aria-label="إدارة البطاقة"><div class="gat-manage-h"><b>🗂 إدارة البطاقة</b>' + (d ? '<span>' + esc(d.originalName || d.filename) + ' · ' + esc(fmtSize(d.size || 0)) + ' · حُلِّلت ' + esc(fmtDate(d.analyzedAt)) + '</span>' : '') + '</div><div class="gat-acts">';
    h += '<button type="button" class="an-btn sm primary" data-gact="pick"' + off + '>🔄 رفع بطاقة جديدة (استبدال)</button>';
    if (d) {
      h += '<button type="button" class="an-btn sm ghost" data-gact="view-doc"' + (f.missing ? ' disabled' : '') + '>👁 عرض ملف البطاقة</button>';
      if (f.changed) h += '<button type="button" class="an-btn sm primary" data-gact="reanalyze"' + off + '>🔄 إعادة تحليل الملف الحالي</button>';
      h += S.confirmDel ? '<button type="button" class="an-btn sm danger" data-gact="del-ok">تأكيد الحذف</button><button type="button" class="an-btn sm ghost" data-gact="del-cancel">تراجع</button>' : '<button type="button" class="an-btn sm danger" data-gact="del"' + off + '>🗑 حذف الملف</button>';
    }
    h += '</div>';
    if (S.confirmDel) h += '<p class="gat-note">سيُحذف ملف البطاقة ونتائج تحليلها من هذا القسم فقط؛ ولا يتأثر قسم نافس ولا أي بيانات أخرى.</p>';
    if (f.missing) h += '<div class="gat-msg err">لم يعد ملف البطاقة موجودًا في مجلد «تحليل القدرات والتحصيلي». النتائج المعروضة محفوظة؛ أعد رفع البطاقة للتحقق منها.</div>';
    if (f.changed) h += '<div class="gat-msg err">تغيّر ملف البطاقة في المجلد بعد تحليله؛ لن يُصدَّر تقرير قبل إعادة التحليل.</div>';
    return h + '<input type="file" id="gat-file" accept="application/pdf,.pdf" hidden></div>';
  }
  function pendingBox() {
    const p = S.pending; if (!p) return '';
    const n = (p.A.tests || []).map((t) => esc(t.title)).join('، ');
    return '<div class="gat-pending"><b>تأكيد ' + (p.fromDisk ? 'إعادة التحليل' : 'استبدال البطاقة') + ':</b> قُرئ الملف «' + esc(p.name) + '» بنجاح (' + esc(n) + ').<br>' + (p.fromDisk ? '' : 'ستحلّ نتائجه وتقريره وملفه محل البطاقة الحالية «' + esc(S.srcName) + '» دون دمج بيانات القديمة معها. ') + 'لن يُعتمد شيء حتى تؤكد؛ والتقرير الحالي باقٍ كما هو.<div class="gat-acts"><button type="button" class="an-btn sm primary" data-gact="confirm-pending"' + (S.busy ? ' disabled' : '') + '>اعتماد وتحليل</button><button type="button" class="an-btn sm ghost" data-gact="cancel-pending"' + (S.busy ? ' disabled' : '') + '>إلغاء</button></div></div>';
  }
  function uploadHtml() {
    return '<div class="gat-drop" id="gat-dz" role="button" tabindex="0" data-gact="pick"><span class="ic">📤</span><b>ارفع بطاقة القدرات والتحصيلي (اسحبها هنا أو اضغط للاختيار)</b><small>ملف PDF واحد — بطاقة القدرات والتحصيلي الصادرة من المنصة</small></div><input type="file" id="gat-file" accept="application/pdf,.pdf" hidden>';
  }
  const HERO = '<div class="gat-hero"><h2>📊 تحليل بطاقة القدرات والتحصيلي</h2><p>ارفع بطاقة القدرات والتحصيلي (PDF) لاستخراج نتائج كل اختبار وتحليلها، ثم اعرض التقرير أو نزّله بصيغة Word أو PDF. القسم مستقل عن تحليل نافس ولا يستخدم بياناته.</p></div>';
  function render() {
    const m = $('gat-view'); if (!m) return;
    if (!m.dataset.gatWired) { m.dataset.gatWired = '1'; m.addEventListener('click', onClick); m.addEventListener('change', onChange); wireDrop(m); }
    let body;
    if (S.phase === 'loading') body = '<div class="gat-loading" role="status"><div class="spin" aria-hidden="true"></div><h3>جاري تحميل القسم...</h3></div>';
    else if (S.phase === 'error') body = '<div class="gat-msg err" role="alert"><b>تعذر التحميل</b><br>' + esc(S.error) + '<div class="gat-acts"><button type="button" class="an-btn sm" data-gact="retry">إعادة المحاولة</button></div></div>';
    else if (S.busy) { const p = S.prog || { pct: 3, label: '' }; body = '<div class="gat-loading" role="status" aria-live="polite"><div class="spin" aria-hidden="true"></div><h3>جاري تحليل البطاقة...</h3><p>' + esc(S.name) + '</p><div class="nf-prog" id="gat-prog"><i style="width:' + p.pct + '%"></i></div><small>' + esc(p.label) + '</small></div>'; }
    else {
      const msg = S.msg ? '<div class="gat-msg ' + S.msg.kind + '" role="alert">' + esc(S.msg.text) + '</div>' : '';
      body = S.A ? msg + pendingBox() + exportBar() + managePanel() + '<div class="gat-src">نتائج الملف: <b>' + esc(S.srcName) + '</b></div>' + resultHtml()
        : msg + pendingBox() + uploadHtml();
    }
    m.innerHTML = '<div class="gat-page">' + HERO + body + '</div>';
  }
  function onClick(e) {
    const b = e.target.closest('[data-gact]'); if (!b || b.disabled) return;
    const a = b.dataset.gact;
    if (a === 'pick') { if (!S.busy && !S.exporting) { const f = $('gat-file'); if (f) f.click(); } }
    else if (a === 'docx' || a === 'pdf') exportReport(a);
    else if (a === 'preview') openPreview();
    else if (a === 'view-doc') viewDoc();
    else if (a === 'reanalyze') reanalyze();
    else if (a === 'del') { S.confirmDel = true; render(); }
    else if (a === 'del-cancel') { S.confirmDel = false; render(); }
    else if (a === 'del-ok') removeDoc();
    else if (a === 'confirm-pending') confirmPending();
    else if (a === 'cancel-pending') cancelPending();
    else if (a === 'retry') show();
  }
  function onChange(e) { if (e.target.id === 'gat-file') { const f = e.target.files && e.target.files[0]; e.target.value = ''; handleFile(f); } }
  function wireDrop(m) {
    m.addEventListener('dragover', (e) => { if (e.target.closest('#gat-dz')) { e.preventDefault(); $('gat-dz').classList.add('over'); } });
    m.addEventListener('dragleave', (e) => { const z = e.target.closest('#gat-dz'); if (z) z.classList.remove('over'); });
    m.addEventListener('drop', (e) => { if (e.target.closest('#gat-dz')) { e.preventDefault(); const z = $('gat-dz'); if (z) z.classList.remove('over'); handleFile(e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]); } });
    m.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.id === 'gat-dz') { e.preventDefault(); const f = $('gat-file'); if (f) f.click(); } });
  }
  /** يُستدعى عند فتح القسم من القائمة: يحمّل المحفوظ من الخادم ثم يرسم (النتائج تبقى بعد إعادة تشغيل البرنامج). */
  async function show() {
    if (S.busy || S.exporting) { render(); return; }
    S.msg = null; S.phase = S.srv ? 'ready' : 'loading'; render();
    try { await load(); S.phase = 'ready'; } catch (e) { console.error('[GatView]', e); if (!S.srv) { S.phase = 'error'; S.error = 'تعذر تحميل بيانات هذا القسم من البرنامج.'; } else S.phase = 'ready'; }
    render();
  }
  return { show, closePreview, _test: { state: () => S, handleFile, analyzePages, parsePages, exportReport, readPdf, openPreview, viewDoc, removeDoc, reanalyze, confirmPending, cancelPending, load } };
})();
