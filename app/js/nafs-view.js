/* ════════════════════════════════════════════════════════════
   «📊 تحليل نافس» — واجهة القسم (مستقلة تمامًا عن «التحليل وخطة التحسين»: صفحة وحالة ومسار /api/nafs مستقلة)
   ────────────────────────────────────────────────────────────
   ملف واحد فقط: بطاقة نافس الرسمية (المصدر الوحيد للنتائج والمستهدفات). يُنشأ منها تقرير تحليلي جديد (معاينة داخل البرنامج + PDF).
   القراءة محلية في المتصفح عبر pdf.js المضمّن (PDFEngine) ثم NafsExtract؛ الحسابات NafsAnalysis؛ التقرير NafsReportHtml؛ PDF عبر NafsPdf؛ التفاصيل NafsTabs؛ Word عبر NafsReport.
   ضمانات:
     • لا يُعتمد شيء قبل نجاح القراءة والتحقق؛ فشل الرفع يُبقي التحليل السابق كما هو.
     • استبدال ملف له تحليل سابق يتطلب تأكيدًا بعد عرض الفروق؛ ملف تغيّر على القرص يمنع التصدير حتى إعادة التحليل.
     • زر الرفع يُعطَّل أثناء المعالجة (لا نقر مكرر).
   ════════════════════════════════════════════════════════════ */
const NafsView = (function () {
  'use strict';

  const MAX_BYTES = 60 * 1024 * 1024;
  const SLOT = { card: { ar: 'بطاقة نافس الرسمية' } };
  const S = {
    phase: 'init', srv: null, A: null, busy: { card: false }, msg: { card: null }, prog: { card: null }, pending: { card: null }, detailsOpen: false, preview: false,
    tab: 'summary', img: null, entry: { sha: null, pages: null, loading: false, saving: false }, ui: { reg: { q: '', status: '', subject: '' }, revOpen: null, plan: 'math', img: { page: 1, zoom: 100 } }, exporting: false, exportMsg: '', confirmDel: null, error: null,
  };

  const $ = (id) => document.getElementById(id);
  const root = () => $('nafs-view');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m, t) => { if (typeof showToast === 'function') showToast(m, t); };
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const fail = (code, message, stage) => { const e = new Error(message); e.userCode = code; e.stage = stage || null; return e; };
  const fmtDate = (iso) => { try { const d = new Date(iso); return isNaN(d) ? '—' : d.toLocaleString('ar-SA-u-nu-latn-ca-gregory', { dateStyle: 'medium', timeStyle: 'short' }); } catch (_) { return '—'; } };
  const fmtSize = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' م.ب' : Math.max(1, Math.round(b / 1024)) + ' ك.ب');
  const storeGet = (k) => { try { return sessionStorage.getItem(k); } catch (_) { return null; } };
  const storeSet = (k, v) => { try { sessionStorage.setItem(k, v); } catch (_) { /* غير متاح */ } };

  // ── الخادم ───────────────────────────────────────────────
  async function jget(url) { const r = await fetch(url); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }
  async function jsend(method, url, body) {
    const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, data: j };
  }
  async function sha256(buf) { const h = await crypto.subtle.digest('SHA-256', buf); return Array.from(new Uint8Array(h)).map((b) => b.toString(16).padStart(2, '0')).join(''); }

  async function load() {
    S.srv = await jget('/api/nafs');
    rebuild();
  }
  function stateOf() { return S.srv && S.srv.state ? S.srv.state : null; }
  /** كائن التحليل يُبنى دائمًا من المحفوظ (بطاقة نقية + مطابقة تُحسب هنا) — لا نسخة قديمة في الذاكرة. */
  function rebuild() {
    const st = stateOf();
    S.A = null;
    if (!st || !st.extracted || !st.extracted.card) return;
    const card = NafsExtract.upgradeIdentity(clone(st.extracted.card));
    S.A = NafsAnalysis.build({ card, ref: null, cross: null, reviews: st.reviews || {}, proposed: st.proposed || {}, importance: st.importance || {}, followups: st.followups || {}, initiatives: st.initiatives || {} });
    if (S.A && !S.A.ok) S.A = null;
  }

  // ── قراءة PDF ────────────────────────────────────────────
  async function readPdf(buf, onProgress) {
    if (typeof PDFEngine === 'undefined') throw fail('LIB', 'مكوّن قراءة PDF غير متاح. أعد تشغيل البرنامج.');
    let doc;
    try { doc = await PDFEngine.openDocument({ data: buf.slice(0) }); } catch (e) {
      const n = e && e.name;
      if (n === 'PasswordException') throw fail('ENCRYPTED', 'الملف محمي بكلمة مرور. أزل الحماية ثم أعد رفعه.');
      throw fail('CORRUPT', 'تعذر فتح الملف: قد يكون تالفًا أو غير مكتمل.');
    }
    try {
      const pages = [];
      for (let p = 1; p <= doc.numPages; p++) {
        const pg = await doc.getPage(p), vp = pg.getViewport({ scale: 1 }), tc = await pg.getTextContent();
        // ألوان الرسم (مطابقة الشرائح بمستوياتها والبطاقات بسلاسلها): اختيارية — فشلها يُرجع القراءة النصية وحدها ولا يمنع الرفع
        let fills = [];
        try { if (typeof pdfjsLib !== 'undefined' && pdfjsLib.OPS && typeof NafsExtract !== 'undefined' && NafsExtract.collectFills) fills = NafsExtract.collectFills(await pg.getOperatorList(), pdfjsLib.OPS, vp.height); } catch (_) { fills = []; }
        pages.push({ page: p, w: vp.width, h: vp.height, items: tc.items.filter((i) => i.str !== undefined && i.str !== '').map((i) => ({ str: i.str, x: i.transform[4], y: i.transform[5], w: i.width, h: i.height })), fills });
        if (onProgress) onProgress(Math.round(p / doc.numPages * 100));
        if (p % 2 === 0) await tick();
      }
      return pages;
    } finally { try { PDFEngine.destroyDocument(doc); } catch (_) { /* ignore */ } }
  }

  function parseError(slot, res) {
    const code = res && res.code;
    if (code === 'NO_TEXT') return 'تعذّر قراءة الأرقام من هذا الملف لأنه لا يحتوي نصًا قابلًا للقراءة (يبدو صورة أو نسخة ممسوحة ضوئيًا). لن يُنشأ تقرير غير موثوق. ارفع النسخة الأصلية من بطاقة نافس بصيغة PDF النصية.';
    if (code === 'NOT_CARD') return 'هذا الملف لا يبدو «بطاقة نافس» الرسمية (لم يُعثر على عنوان البطاقة وبياناتها). ارفع بطاقة نتائج نافس الصادرة من المنصة بصيغة PDF.';
    return (res && res.error) || 'تعذرت قراءة البيانات الأساسية من الملف، ولذلك لم يُنشأ تقرير. تأكد أنه بطاقة نافس الرسمية الكاملة.';
  }

  // ── رفع/استبدال ملف ──────────────────────────────────────
  function setMsg(slot, text, kind) { S.msg[slot] = text ? { text, kind: kind || 'info' } : null; }
  function setProg(slot, pct, label) { S.prog[slot] = pct == null ? null : { pct, label }; const el = $('nf-prog-' + slot); if (el) { el.firstElementChild.style.width = pct + '%'; el.nextElementSibling.textContent = label || ''; } else render(); }

  async function handleFile(slot, file) {
    if (!file || S.busy[slot]) return;
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') { setMsg(slot, 'الملف المختار ليس PDF. اختر ملف ' + SLOT[slot].ar + ' بصيغة PDF.', 'err'); return render(); }
    if (!file.size) { setMsg(slot, 'الملف فارغ.', 'err'); return render(); }
    if (file.size > MAX_BYTES) { setMsg(slot, 'حجم الملف أكبر من الحد المسموح (60 ميغابايت).', 'err'); return render(); }
    S.busy[slot] = true; setMsg(slot, null); S.pending[slot] = null; render(); setProg(slot, 3, 'جاري قراءة الملف...');
    try {
      const buf = await file.arrayBuffer();
      if (new TextDecoder('latin1').decode(buf.slice(0, 5)) !== '%PDF-') throw fail('NOT_PDF', 'الملف ليس PDF سليمًا أو تالف.');
      await analyzeBuffer(slot, buf, { name: file.name, size: file.size, fromDisk: false });
    } catch (err) {
      console.error('[NafsView]', err);
      setMsg(slot, err && err.userCode ? err.message : 'تعذر تحليل الملف. تأكد أنه الملف الصحيح ثم أعد المحاولة. لم يتغير التحليل السابق.', 'err');
    } finally { S.busy[slot] = false; S.prog[slot] = null; render(); }
  }

  /** قراءة + استخراج + تحقق + مطابقة. إن كان للخانة تحليل سابق يُوقَف الاعتماد على تأكيد المستخدم. */
  async function analyzeBuffer(slot, buf, meta) {
    const pages = await readPdf(buf, (p) => setProg(slot, 5 + Math.round(p * 0.6), 'قراءة الصفحات... ' + p + '%'));
    if (!pages.some((p) => p.items.length)) return startImage(slot, buf, meta);
    setProg(slot, 70, 'استخراج القيم والتحقق منها...'); await tick();
    const res = NafsExtract.parseCard(pages);
    if (!res.ok && res.code === 'NO_TEXT') return startImage(slot, buf, meta);
    if (!res.ok) throw fail(res.code || 'PARSE', parseError(slot, res));
    const essential = NafsExtract.essentialProblem(res);
    if (essential) throw fail('ESSENTIAL', essential);
    const st = stateOf();
    const cross = null;
    const sha = await sha256(buf);
    const old = st && st.extracted && st.extracted[slot] ? st.extracted[slot] : null;
    const oldDoc = st && st.docs ? st.docs[slot] : null;
    const pend = { slot, buf, name: meta.name, size: meta.size, sha, pages: pages.length, result: res, cross, fromDisk: !!meta.fromDisk, createdAt: Date.now() };
    if (oldDoc && oldDoc.sha256 === sha && !meta.fromDisk) { setMsg(slot, 'هذا الملف مطابق تمامًا للملف المحلَّل حاليًا؛ لم يُغيَّر شيء.', 'info'); return; }
    {
      pend.diff = old ? NafsAnalysis.diffRegisters(old.register, res.register) : null;
      const rv = (st && st.reviews) || {};
      pend.staleReviews = NafsAnalysis.staleReviews(rv, res.register).map((x) => x.id);
    }
    if (res.issues && res.issues.length) pend.issues = res.issues;
    if (oldDoc) { S.pending[slot] = pend; setMsg(slot, null); setProg(slot, 100, ''); return; } // يلزم التأكيد
    await commit(pend);
  }

  // ── بطاقة مصوَّرة (PDF بلا نص): لا رفض ولا قراءة آلية؛ إدخال يدوي بجانب صورة الصفحة ──────────────
  async function startImage(slot, buf, meta) {
    if (typeof NafsImage === 'undefined') throw fail('NO_TEXT', parseError(slot, { code: 'NO_TEXT' }));
    const st = stateOf(), sha = await sha256(buf);
    const oldDoc = st && st.docs ? st.docs[slot] : null;
    if (oldDoc && oldDoc.sha256 === sha && !meta.fromDisk) { setMsg(slot, 'هذا الملف مطابق تمامًا للملف المحلَّل حاليًا؛ لم يُغيَّر شيء.', 'info'); return; }
    setProg(slot, 30, 'الملف صورة بلا نص — جاري تجهيز صور الصفحات...'); await tick();
    const pages = await NafsImage.renderPages(buf, PDFEngine, (p) => setProg(slot, 30 + Math.round(p * 0.65), 'تجهيز صور الصفحات... ' + p + '%'));
    const prev = st && st.extracted && st.extracted[slot] && st.extracted[slot].imageMode ? st.extracted[slot] : null;
    S.img = { slot, buf, name: meta.name, size: meta.size, sha, fromDisk: !!meta.fromDisk, pages, form: NafsImage.emptyForm(prev), problem: '', hasOld: !!oldDoc, ui: { page: 1, zoom: 100 } };
    setMsg(slot, null);
  }
  async function imgStart() {
    const img = S.img; if (!img || S.busy[img.slot]) return;
    img.problem = NafsImage.formProblem(img.form);
    if (img.problem) { render(); return; }
    const card = NafsImage.buildCard(img.form); card.pages = img.pages.length;
    const slot = img.slot, st = stateOf();
    const pend = { slot, buf: img.buf, name: img.name, size: img.size, sha: img.sha, pages: img.pages.length, result: card, cross: null, fromDisk: img.fromDisk, createdAt: Date.now(), imageMode: true, diff: null };
    const rv = (st && st.reviews) || {};
    pend.staleReviews = NafsAnalysis.staleReviews(rv, card.register).map((x) => x.id);
    const oldDoc = st && st.docs ? st.docs[slot] : null;
    S.img = null;
    if (oldDoc) { S.pending[slot] = pend; render(); return; }
    S.busy[slot] = true; render();
    try { await commit(pend); S.tab = 'entry'; S.detailsOpen = true; storeSet('nafs-tab', 'entry'); } catch (err) { console.error('[NafsView]', err); setMsg(slot, err.userCode ? err.message : 'تعذر حفظ التحليل. لم يتغير التحليل السابق.', 'err'); } finally { S.busy[slot] = false; S.prog[slot] = null; render(); }
  }
  function imgCancel() { const slot = S.img && S.img.slot; S.img = null; if (slot) setMsg(slot, 'أُلغي رفع الملف؛ لم يتغير شيء.', 'info'); render(); }
  function isImageCard() { const st = stateOf(); return !!(st && st.extracted && st.extracted.card && st.extracted.card.imageMode); }
  /** صور صفحات الملف المحفوظ لتبويب الإدخال (تُحمَّل مرة واحدة لكل ملف). */
  async function ensureEntryPages() {
    const st = stateOf(), d = st && st.docs && st.docs.card; if (!d || S.entry.loading || (S.entry.pages && S.entry.sha === d.sha256)) return;
    S.entry.loading = true;
    try {
      const r = await fetch('/api/sections/nafs/file/' + encodeURIComponent(d.filename)); if (!r.ok) throw new Error('HTTP ' + r.status);
      S.entry.pages = await NafsImage.renderPages(await r.arrayBuffer(), PDFEngine); S.entry.sha = d.sha256;
    } catch (e) { console.error('[NafsView]', e); S.entry.pages = []; S.entry.sha = d.sha256; toast('⚠️ تعذر عرض صور صفحات البطاقة. تأكد أن الملف موجود في مجلد «تحليل نافس».'); }
    finally { S.entry.loading = false; if (S.detailsOpen && S.tab === 'entry') niPagesRefresh(); } // لا يُعاد رسم النموذج: قد يكون المستخدم بدأ الكتابة
  }
  async function imgSave() {
    const st = stateOf(), form = $('ni-form'); if (!st || !form || S.entry.saving) return;
    const out = NafsImage.collect(form, st.reviews || {}, S.A), msg = form.querySelector('[data-ni-msg]');
    if (out.errors.length) { const e = out.errors[0]; if (msg) msg.textContent = '⚠ ' + out.errors.length + ' خانة غير صالحة (باللون الأحمر). مثال: «' + e.label + '» يجب أن تكون بين ' + e.lim[0] + ' و' + e.lim[1] + '.'; return; }
    S.entry.saving = true; S.keepScroll = true;
    const keep = S.ui.img;
    const ok = await patch({ reviews: out.reviews }, '✅ حُفظت القيم المُدخلة');
    S.entry.saving = false; S.ui.img = keep; if (ok) renderBody();
  }
  function niPagesRefresh() {
    const main = document.querySelector('#nafs-view .ni-main'); if (!main) return;
    const ui = S.img ? S.img.ui : S.ui.img, pages = S.img ? S.img.pages : S.entry.pages;
    main.innerHTML = NafsImage.pagesPanel(pages, ui);
  }
  /** معالجة أحداث الإدخال الخاصة بالبطاقة المصوَّرة؛ تعيد true إن عالجها. */
  function niInput(e, committed) {
    const t = e.target, d = t.dataset || {};
    if (S.img) {
      const f = S.img.form;
      if (d.niSchool !== undefined) { f.school[d.niSchool] = t.value; return true; }
      if (d.niDomains !== undefined) { f.domains = Number(t.value); return true; }
      if (d.niSubject !== undefined) { f.subjects[d.niSubject] = t.checked; if (committed) render(); return true; }
      if (d.niSubs !== undefined) { f.subs[d.niSubs] = t.value.split('\n').map((x) => x.trim()).filter(Boolean); return true; }
    }
    if (d.act === 'ni-zoom') { const ui = S.img ? S.img.ui : S.ui.img; ui.zoom = Number(t.value); const im = document.querySelector('#nafs-view .ni-img img'); if (im) im.style.width = ui.zoom + '%'; const sp = document.querySelector('#nafs-view [data-ni-zoomv]'); if (sp) sp.textContent = ui.zoom + '%'; return true; }
    if (d.niEid !== undefined) { if (!committed) { delete t.dataset.calc; t.classList.remove('calc'); t.removeAttribute('title'); } t.classList.remove('bad'); t.classList.toggle('ok', t.value.trim() !== ''); NafsImage.levelSums($('ni-form')); return true; }
    return false;
  }

  async function commit(pend) {
    const slot = pend.slot;
    setProg(slot, 85, 'جاري حفظ الملف والتحليل...');
    const st = stateOf();
    let staged = null;
    if (!pend.fromDisk) {
      const up = await fetch('/api/nafs/stage/' + slot, { method: 'POST', headers: { 'Content-Type': 'application/pdf', 'x-filename': encodeURIComponent(pend.name) }, body: pend.buf });
      const uj = await up.json().catch(() => ({}));
      if (!up.ok) throw fail('STORAGE', uj.error || 'تعذر حفظ الملف.');
      if (uj.sha256 !== pend.sha) throw fail('STORAGE', 'تعذر التحقق من سلامة الملف المرفوع. أعد المحاولة.');
      staged = uj.staged;
    }
    let reviews = st && st.reviews ? clone(st.reviews) : {};
    if (pend.staleReviews && pend.staleReviews.length) pend.staleReviews.forEach((id) => { delete reviews[id]; });
    const extracted = {}; extracted[slot] = pend.result;
    const r = await jsend('PUT', '/api/nafs/commit', { slot, staged, originalName: pend.name, extracted, reviews, baseRevision: st ? st.revision : 0, sha256: pend.sha, pages: pend.pages });
    if (!r.ok) {
      if (r.status === 409 && r.data.reason === 'STALE') { await load(); throw fail('STALE', 'تغيّر التحليل المحفوظ أثناء المعالجة. حُدّثت الصفحة؛ أعد رفع الملف.'); }
      throw fail('STORAGE', r.data.error || 'تعذر حفظ نتيجة التحليل. لم يتغير التحليل السابق.');
    }
    await load();
    // النجاح لا يُعلن إلا بعد استرجاع المحفوظ فعليًا والتأكد أنه لهذا الملف
    const d = S.srv.state && S.srv.state.docs[slot];
    if (!d || d.sha256 !== pend.sha) throw fail('STORAGE', 'تعذر التحقق من حفظ التحليل. لم يتغير التحليل السابق.');
    S.pending[slot] = null; S.ui.revOpen = null;
    setMsg(slot, null);
    toast(pend.imageMode ? '✅ حُفظت البطاقة المصوَّرة — أدخل الأرقام من الصورة ثم احفظها' : '✅ اكتمل تحليل البطاقة وجاهزية التقرير');
  }

  async function confirmPending(slot) {
    const pend = S.pending[slot]; if (!pend || S.busy[slot]) return;
    S.busy[slot] = true; render();
    try { await commit(pend); } catch (err) { console.error('[NafsView]', err); setMsg(slot, err.userCode ? err.message : 'تعذر حفظ التحليل. لم يتغير التحليل السابق.', 'err'); } finally { S.busy[slot] = false; S.prog[slot] = null; render(); }
  }
  function cancelPending(slot) { S.pending[slot] = null; setMsg(slot, 'أُلغي الاستبدال؛ بقي التحليل السابق كما هو.', 'info'); render(); }

  /** إعادة تحليل الملف الموجود في المجلد (بعد أن تغيّر على القرص). */
  async function reanalyze(slot) {
    if (S.busy[slot]) return;
    const st = stateOf(), d = st && st.docs[slot]; if (!d) return;
    S.busy[slot] = true; setMsg(slot, null); render(); setProg(slot, 3, 'جاري قراءة الملف الحالي من المجلد...');
    try {
      const r = await fetch('/api/sections/nafs/file/' + encodeURIComponent(d.filename));
      if (!r.ok) throw fail('MISSING', 'تعذر قراءة الملف من مجلد «تحليل نافس». أعد رفعه.');
      const buf = await r.arrayBuffer();
      await analyzeBuffer(slot, buf, { name: d.originalName, size: buf.byteLength, fromDisk: true });
    } catch (err) { console.error('[NafsView]', err); setMsg(slot, err.userCode ? err.message : 'تعذرت إعادة التحليل.', 'err'); } finally { S.busy[slot] = false; S.prog[slot] = null; render(); }
  }

  async function removeDoc(slot) {
    S.confirmDel = null;
    const r = await fetch('/api/nafs/doc/' + slot, { method: 'DELETE' });
    if (!r.ok) { setMsg(slot, 'تعذر حذف الملف.', 'err'); return render(); }
    await load(); setMsg(slot, null); render();
  }

  function viewDoc(slot) {
    const st = stateOf(), d = st && st.docs[slot]; if (!d || typeof Viewer === 'undefined') return;
    Viewer.openSection('nafs', { name: d.filename, ext: '.pdf', bytes: d.size, size: d.size, modified: d.uploadedAt, created: d.uploadedAt });
  }

  // ── تعديلات الحالة (مراجعات/مستهدفات/متابعة…) ─────────────
  async function patch(partial, okMsg) {
    const st = stateOf(); if (!st) return false;
    const r = await jsend('PATCH', '/api/nafs/state', { baseRevision: st.revision, patch: partial });
    if (!r.ok) {
      if (r.status === 409) { await load(); render(); toast('⚠️ تغيّر التحليل المحفوظ؛ حُدّثت الصفحة، أعد المحاولة.'); } else toast('⚠️ ' + (r.data.error || 'تعذر الحفظ'));
      return false;
    }
    S.srv.state = r.data.state; rebuild(); render(); if (okMsg) toast(okMsg); return true;
  }
  const mergeDeep = (base, add) => Object.assign({}, base || {}, add);

  // ── التصدير ──────────────────────────────────────────────
  function exportBlock() {
    const f = S.srv && S.srv.files;
    if (!S.A) return 'لا يوجد تحليل صالح للتصدير. ارفع بطاقة نافس الرسمية أولًا.';
    if (f && f.card && f.card.changed) return 'ملف البطاقة تغيّر في المجلد عمّا حُلِّل. أعد تحليله أولًا؛ لا يُصدَّر تقرير من تحليل قديم.';
    if (S.pending.card) return 'هناك استبدال معلّق بانتظار تأكيدك. اعتمده أو ألغه قبل التصدير.';
    if (isImageCard()) {
      const lat = S.A.latest, subs = S.A.subjects.filter((m) => m.present), have = subs.filter((m) => m.current && m.current.prof != null);
      const miss = [];
      if (S.A.overall.prof[lat] == null) miss.push('النسبة العامة للإتقان لعام ' + lat);
      if (!have.length) miss.push('نسبة الإتقان لعام ' + lat + ' لمادة واحدة على الأقل (' + subs.map((m) => m.ar).join(' أو ') + ')');
      if (miss.length) return 'بطاقة مصوَّرة: لم يُدخَل بعد: ' + miss.join(' + ') + '. أدخلها من صورة البطاقة ثم احفظ؛ وما لم تُدخله يظهر «غير متاح» في التقرير.';
    }
    return '';
  }
  function setExpStatus(msg, kind) { S.exportMsg = msg || ''; S.exportKind = kind || ''; document.querySelectorAll('#nafs-view [data-expstatus]').forEach((el) => { el.textContent = msg || ''; el.className = 'an-exp-status' + (kind ? ' ' + kind : ''); }); }
  function setExpBusy(on) { S.exporting = on; document.querySelectorAll('#nafs-view [data-act="export-pdf"],#nafs-view [data-act="export-docx"],#nafs-view [data-act="preview"]').forEach((b) => { b.disabled = on; }); }
  async function deliver(data, name, mime, title, filterName, ext) {
    if (window.electronAPI && typeof window.electronAPI.saveFile === 'function') {
      const r = await window.electronAPI.saveFile({ defaultName: name, data, title, filters: [{ name: filterName, extensions: [ext] }] });
      if (r && r.canceled) { setExpStatus('أُلغي الحفظ.', ''); return null; }
      if (!r || r.error) throw fail('SAVE', (r && r.error) || 'تعذر حفظ الملف.');
      return r.filePath;
    }
    const url = URL.createObjectURL(new Blob([data], { type: mime }));
    const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    return name;
  }
  function reportInput() {
    const sch = S.A.school || {};
    return { A: S.A, meta: { revision: stateOf().revision, savedAt: stateOf().savedAt, docs: stateOf().docs }, schoolName: (sch.name && sch.name.text) || '', now: new Date().toISOString() };
  }
  const FILE_BASE = 'تقرير_تحليل_نافس';
  const PDF_BASE = 'تقرير_تحليل_نافس';
  // رسوم Word: نفس رسوم PDF (SVG داخل HTML التقرير) تُحوَّل صورًا عالية الدقة (3×) لتُضمَّن في مستند Word.
  async function chartImages(input) {
    if (typeof NafsReportHtml === 'undefined') return [];
    try { if (typeof NafsLoader !== 'undefined') await NafsLoader.ensureFonts(); } catch (_) { /* الخط اختياري هنا */ }
    const html = NafsReportHtml.build(input, { fonts: false }).html;
    const fonts = typeof NafsReportFonts !== 'undefined' ? NafsReportFonts : null;
    const style = fonts ? '<style>@font-face{font-family:NafsTajawal;font-weight:400;src:url(data:font/ttf;base64,' + fonts.regular + ')}@font-face{font-family:NafsTajawal;font-weight:700;src:url(data:font/ttf;base64,' + fonts.bold + ')}</style>' : '';
    const out = [], re = /<figure class="chart"><figcaption>([\s\S]*?)<\/figcaption>(<svg[\s\S]*?<\/svg>)/g; let m;
    const dec = (t) => { const e = document.createElement('textarea'); e.innerHTML = t; return e.value; };
    while ((m = re.exec(html))) {
      const vb = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(m[2]); if (!vb) continue;
      const W = +vb[1], H = +vb[2], SC = 3;
      const svg = (/^<svg[^>]*\sxmlns=/.test(m[2]) ? m[2] : m[2].replace(/<svg /, '<svg xmlns="http://www.w3.org/2000/svg" ')).replace(/width="100%"/, 'width="' + W * SC + '" height="' + H * SC + '"').replace(/(<svg[^>]*>)/, '$1' + style);
      const img = new Image(); const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
      await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('svg')); img.src = url; });
      if (document.fonts && document.fonts.ready) await document.fonts.ready;
      const cv = document.createElement('canvas'); cv.width = W * SC; cv.height = H * SC; const cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height); cx.drawImage(img, 0, 0, cv.width, cv.height);
      const blob = await new Promise((r) => cv.toBlob(r, 'image/png')); if (!blob) continue;
      out.push({ title: dec(m[1].replace(/<[^>]+>/g, '')), data: new Uint8Array(await blob.arrayBuffer()), width: W, height: H });
    }
    return out;
  }
  async function exportReport(fmt) {
    if (S.exporting) return;
    const isPdf = fmt === 'pdf';
    const blocked = exportBlock(); if (blocked) { setExpStatus('⚠️ ' + blocked, 'err'); return; }
    setExpBusy(true);
    try {
      if ((isPdf && typeof NafsPdf === 'undefined') || (!isPdf && (typeof NafsReport === 'undefined' || typeof docx === 'undefined'))) throw fail('LIB', 'مكوّن إنشاء التقرير غير متاح. أعد تشغيل البرنامج.');
      setExpStatus('جاري تحميل أحدث تحليل محفوظ...', 'busy'); await tick();
      await load();
      if (!S.A) throw fail('NO_ANALYSIS', 'لا يوجد تحليل صالح للتصدير.');
      const stamp = stateOf().revision;
      const input = reportInput();
      let data, mime, title, filterName, ext, pages = null;
      if (!isPdf) {
        setExpStatus('جاري إنشاء مستند Word...', 'busy'); await tick();
        setExpStatus('جاري تجهيز الرسوم البيانية...', 'busy'); await tick();
        let ci = []; try { ci = await chartImages(input); } catch (e) { console.warn('[NafsView] chart images skipped', e); }
        const built = NafsReport.make(docx, Object.assign({}, input, { chartImages: ci }));
        const blob = await docx.Packer.toBlob(built.document);
        data = new Uint8Array(await blob.arrayBuffer());
        if (!data.length || data[0] !== 0x50 || data[1] !== 0x4b) throw fail('BAD_FILE', 'تعذر إنشاء ملف Word.');
        try { data = await OfficeFinalize.finalize(JSZip, data); } catch (e) { console.error('[NafsView] DOCX finalize failed', e); throw fail('BAD_FILE', 'تعذر إنهاء ملف Word بصورة سليمة.'); }
        mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'; title = 'حفظ تقرير نافس (Word)'; filterName = 'مستند Word'; ext = 'docx';
      } else {
        const api = window.electronAPI;
        const printer = api && typeof api.printReportToPdf === 'function' ? async (html) => {
          const r = await api.printReportToPdf(html);
          if (!r || r.error || !r.data) throw fail('PRINT', (r && r.error) || 'تعذر إنشاء PDF من محرك الطباعة.');
          return new Uint8Array(r.data);
        } : null;
        // خط التقرير المضمّن (≈160KB) يُحمَّل هنا عند أول تصدير PDF فقط؛ فشل تحميله يوقف التصدير بدل إنتاج PDF بخط مختلف.
        if (typeof NafsLoader !== 'undefined') { try { await NafsLoader.ensureFonts(); } catch (_) { throw fail('LIB', 'تعذر تحميل خطوط التقرير. أعد المحاولة أو أعد تشغيل البرنامج.'); } }
        const out = await NafsPdf.generate(input, printer, PDFEngine, (m) => setExpStatus(m, 'busy'));
        data = out.data; pages = out.pages; mime = 'application/pdf'; title = 'حفظ التقرير التحليلي لنتائج نافس (PDF)'; filterName = 'ملف PDF'; ext = 'pdf';
      }
      const chk = await jget('/api/nafs').catch(() => null);
      if (!chk || !chk.state || chk.state.revision !== stamp) throw fail('STALE', 'تغيّر التحليل أثناء إنشاء التقرير. أعد المحاولة ليُبنى من التحليل الحالي.');
      const name = (isPdf ? PDF_BASE : FILE_BASE) + '.' + ext;
      setExpStatus('اختر مكان حفظ الملف...', 'busy');
      const where = await deliver(data, name, mime, title, filterName, ext);
      if (where == null) return;
      const rec = await jsend('POST', '/api/nafs/exports', { kind: isPdf ? 'pdf' : 'docx', filename: name, size: data.length, pages, revision: stamp });
      if (rec.ok) { S.srv.state.exportsHistory = rec.data.exportsHistory; }
      setExpStatus('✅ ' + (window.electronAPI ? 'حُفظ التقرير: ' + where : 'تم إنشاء التقرير وتنزيله: ' + name), 'ok');
      S.lastExport = { fmt, size: data.length, pages, name, stamp };
    } catch (err) {
      console.error('[NafsView] export failed', isPdf ? 'PDF' : 'DOCX', 'stage=' + (err && err.stage), err && err.diag ? JSON.stringify(err.diag) : '', err);
      S.lastExportError = { fmt, stage: err && err.stage || null, code: err && err.userCode || null, diag: err && err.diag || null };
      const base = err && err.userCode ? err.message : (isPdf ? 'تعذر إنشاء PDF.' : 'تعذر إنشاء التقرير.') + ' حاول مرة أخرى.';
      setExpStatus('⚠️ ' + base + (isPdf && err && err.stage ? ' (رمز: PDF-' + String(err.stage).toUpperCase() + ')' : '') + (isPdf && err && !['STALE', 'NO_ANALYSIS', 'NO_PRINTER'].includes(err.userCode) ? ' يمكنك معاينة التقرير داخل البرنامج أو تحميل نسخة Word من «التحليل التفصيلي».' : ''), 'err');
    } finally { setExpBusy(false); }
  }

  // ── المعاينة الكاملة داخل البرنامج ────────────────────────
  function closePreview() { const o = $('nf-prev'); if (o) o.remove(); S.preview = false; document.removeEventListener('keydown', prevKey); }
  function prevKey(e) { if (e.key === 'Escape') closePreview(); }
  async function openPreview() {
    if (S.exporting) return;
    const blocked = exportBlock(); if (blocked) { setExpStatus('⚠️ ' + blocked, 'err'); return; }
    try {
      if (typeof NafsReportHtml === 'undefined') throw fail('LIB', 'مكوّن عرض التقرير غير متاح. أعد تشغيل البرنامج.');
      await load();
      if (!S.A) throw fail('NO_ANALYSIS', 'لا يوجد تحليل صالح لعرضه.');
      const built = NafsReportHtml.build(reportInput(), { fonts: false }); // الخط المضمّن data: يمنعه CSP التطبيق في المعاينة؛ يُضمَّن في PDF فقط
      closePreview();
      const o = document.createElement('div'); o.id = 'nf-prev'; o.className = 'nf-prev'; o.setAttribute('role', 'dialog'); o.setAttribute('aria-modal', 'true'); o.setAttribute('aria-label', 'عرض التقرير التحليلي');
      o.innerHTML = '<div class="nf-prev-bar"><b>📄 التقرير التحليلي لنتائج نافس</b><span class="grow"></span><button class="an-btn sm primary" data-pv="pdf">📥 تحميل PDF</button><button class="an-btn sm ghost" data-pv="close">✕ إغلاق</button></div><iframe class="nf-prev-frame" title="التقرير التحليلي" sandbox=""></iframe>';
      document.body.appendChild(o);
      o.querySelector('iframe').srcdoc = built.html;
      o.onclick = (e) => { const b = e.target.closest('[data-pv]'); if (!b) return; if (b.dataset.pv === 'close') closePreview(); else { closePreview(); exportReport('pdf'); } };
      document.addEventListener('keydown', prevKey); S.preview = true;
    } catch (err) { console.error('[NafsView] preview', err); setExpStatus('⚠️ ' + (err && err.userCode ? err.message : 'تعذر عرض التقرير.'), 'err'); }
  }

  // ── العرض ────────────────────────────────────────────────
  const DESC = 'تحليل نتائج بطاقة نافس الرسمية وإنشاء تقرير تحليلي وخطة تحسين مبنية على النتائج.';

  function dropZone(label, compact) {
    const busy = S.busy.card;
    return `<div class="nf-drop${compact ? ' compact' : ''}" id="nf-dz-card" role="button" tabindex="0" ${busy ? 'aria-disabled="true"' : ''} data-act="pick" data-slot="card"><span class="ic">📤</span><b>${label}</b><small>ملف PDF واحد — بطاقة نافس الرسمية</small></div><input type="file" id="nf-file-card" accept="application/pdf,.pdf" hidden>`;
  }
  function loadingPanel() {
    const pr = S.prog.card || { pct: 3, label: 'جاري قراءة الملف...' };
    return `<div class="nf-sec nf-loading" role="status" aria-live="polite"><div class="spin" aria-hidden="true"></div><h3>جاري تحليل بطاقة نافس...</h3><p class="nf-lead">تُقرأ الأرقام من الملف وتُراجع ثم يُجهَّز التقرير. لا تغلق هذه الصفحة.</p><div class="nf-prog" id="nf-prog-card"><i style="width:${pr.pct}%"></i></div><div class="nf-lead" style="margin:4px 0 0">${esc(pr.label || '')}</div></div>`;
  }
  function pendingBox() {
    const pend = S.pending.card; if (!pend) return '';
    const busy = S.busy.card, sv = pend.diff;
    let h = `<div class="nf-pending"><b>تأكيد ${pend.fromDisk ? 'إعادة التحليل' : 'استبدال البطاقة'}:</b> ${pend.imageMode ? 'بطاقة مصوَّرة «' + esc(pend.name) + '» جاهزة لإدخال القيم يدويًا (لم تُقرأ أي قيمة آليًا).' : 'قُرئ الملف «' + esc(pend.name) + '» بنجاح.'}`;
    if (sv) h += `<br>مقارنة بالتحليل الحالي: ${sv.same ? 'لا فروق في القيم المقروءة.' : `${sv.changed.length} قيمة تغيّرت · ${sv.added.length} مضافة · ${sv.removed.length} محذوفة.`}${sv.changed.slice(0, 6).map((c) => `<br>• ${esc(c.label || c.id)}: ${esc(c.from)} ← ${esc(c.to)}`).join('')}${sv.changed.length > 6 ? '<br>…' : ''}`;
    if (pend.staleReviews && pend.staleReviews.length) h += `<br>⚠ ستُسقط ${pend.staleReviews.length} مراجعة يدوية سابقة لأن قيمها لم تعد مطابقة للملف الجديد.`;
    return h + `<br>لن يُعتمد شيء حتى تؤكد؛ التقرير الحالي باقٍ كما هو.<div class="acts"><button class="an-btn sm" data-act="confirm-pending" data-slot="card" ${busy ? 'disabled' : ''}>اعتماد وتحليل</button><button class="an-btn sm ghost" data-act="cancel-pending" data-slot="card" ${busy ? 'disabled' : ''}>إلغاء</button></div></div>`;
  }
  function msgBox() {
    const m = S.msg.card; return m ? `<div class="nf-msg ${m.kind}" role="${m.kind === 'err' ? 'alert' : 'status'}">${esc(m.text)}</div>` : '';
  }
  function reportPanel() {
    const st = stateOf(), d = st && st.docs ? st.docs.card : null, f = S.srv && S.srv.files ? S.srv.files.card : null;
    const blocked = exportBlock(), dis = S.exporting || blocked ? 'disabled' : '';
    let h = `<div class="nf-sec nf-report"><h3>📄 التقرير التحليلي لنتائج نافس</h3><p class="nf-lead">تقرير جديد أُنشئ من بطاقة نافس الرسمية: النتائج العامة، تحليل كل مادة ومجالاتها الفرعية، ترتيب الأولويات، التوصيات، وخطة التحسين مع المتابعة وقياس الأثر.</p>`;
    h += `<div class="nf-inline"><button class="an-btn primary" data-act="preview" ${dis}>🔍 عرض التقرير التحليلي</button><button class="an-btn primary" id="nf-rep-pdf" data-act="export-pdf" ${dis}>📥 تحميل التقرير التحليلي PDF</button><button class="an-btn primary" id="nf-rep-word" data-act="export-docx" ${dis}>📄 تحميل التقرير التحليلي Word</button></div>`;
    h += `<div class="an-exp-status${S.exportKind ? ' ' + S.exportKind : ''}" data-expstatus role="status" aria-live="polite">${esc(S.exportMsg || '')}</div>`;
    if (blocked && !S.exporting) h += `<div class="nf-msg err">${esc(blocked)}</div>`;
    if (blocked && !S.exporting && isImageCard() && !(f && f.changed) && !S.pending.card) h += `<div class="acts"><button class="an-btn primary" data-act="go-entry">📷 اذهب إلى إدخال القيم من الصورة</button></div>`;
    if (f && f.changed) h += `<div class="nf-msg err">تغيّر ملف البطاقة في المجلد بعد تحليله؛ لن يُصدَّر تقرير قبل إعادة التحليل.</div>`;
    if (f && f.missing) h += `<div class="nf-msg err">لم يعد ملف البطاقة موجودًا في مجلد «تحليل نافس». التقرير المعروض ما زال محفوظًا؛ أعد رفع البطاقة للتحقق منه.</div>`;
    h += '<div class="acts nf-manage">';
    h += `<button class="an-btn sm" data-act="pick-btn" ${S.busy.card ? 'disabled' : ''}>🔄 رفع بطاقة جديدة (استبدال)</button>`;
    if (d) {
      h += `<button class="an-btn sm ghost" data-act="view-doc" data-slot="card" ${f && f.missing ? 'disabled' : ''}>👁 عرض ملف البطاقة</button>`;
      if (f && f.changed) h += `<button class="an-btn sm" data-act="reanalyze" data-slot="card" ${S.busy.card ? 'disabled' : ''}>🔄 إعادة تحليل الملف الحالي</button>`;
      h += S.confirmDel === 'card' ? `<button class="an-btn sm danger" data-act="del-ok" data-slot="card">تأكيد الحذف</button><button class="an-btn sm ghost" data-act="del-cancel">تراجع</button>` : `<button class="an-btn sm danger" data-act="del" data-slot="card" ${S.busy.card ? 'disabled' : ''}>🗑 حذف الملف</button>`;
    }
    return h + '</div><input type="file" id="nf-file-card" accept="application/pdf,.pdf" hidden></div>';
  }
  function detailsPanel() {
    return `<details class="nf-more" id="nf-more"${S.detailsOpen ? ' open' : ''}><summary>🔎 التحليل التفصيلي ومراجعة القيم (اختياري)</summary><nav class="nf-tabs" role="tablist">${NafsTabs.TABS.filter((t) => t[0] !== 'entry' || isImageCard()).map(([k, n]) => `<button class="nf-tab${S.tab === k ? ' on' : ''}" role="tab" aria-selected="${S.tab === k}" data-act="tab" data-tab="${k}">${esc(n)}</button>`).join('')}</nav><div id="nf-body">${S.detailsOpen ? tabContent() : ''}</div></details>`;
  }
  function tabContent() {
    if (!S.A) return '';
    const ctx = { A: S.A, st: stateOf(), ui: S.ui, files: S.srv.files, exporting: S.exporting, exportMsg: S.exportMsg, exportBlock: exportBlock() };
    if (S.tab === 'entry') { if (!isImageCard()) return ''; ctx.card = stateOf().extracted.card; ctx.pages = S.entry.pages; ctx.busy = S.entry.saving; ctx.ui = Object.assign({}, S.ui, S.ui.img); ensureEntryPages(); }
    return NafsTabs.render(S.tab, ctx);
  }

  function render() {
    const el = root(); if (!el) return;
    if (S.phase === 'loading') { el.innerHTML = '<div class="an-loading">جاري تحميل تحليل نافس...</div>'; return; }
    if (S.phase === 'error') { el.innerHTML = `<div class="an-errbox"><h3>تعذر التحميل</h3><p>${esc(S.error || '')}</p><button class="an-btn" data-act="retry">إعادة المحاولة</button></div>`; bind(); return; }
    const scrollY = window.scrollY;
    let body;
    if (S.busy.card) body = loadingPanel();
    else if (S.img) body = msgBox() + NafsImage.wizard(S.img);
    else if (S.A) body = msgBox() + pendingBox() + reportPanel() + detailsPanel();
    else body = msgBox() + pendingBox() + `<div class="nf-sec nf-upload">${dropZone('ارفع بطاقة نافس الرسمية (اسحبها هنا أو اضغط للاختيار)')}</div>`;
    el.innerHTML = `<div class="an-head"><div class="an-head-top"><div><h2>📊 تحليل نافس</h2><div class="sub">${DESC}</div></div></div></div>${body}`;
    bind();
    if (S.keepScroll) { window.scrollTo(0, scrollY); S.keepScroll = false; }
  }
  function renderBody() { const b = $('nf-body'); if (b) { b.innerHTML = S.detailsOpen ? tabContent() : ''; } document.querySelectorAll('#nafs-view .nf-tab').forEach((t) => { t.classList.toggle('on', t.dataset.tab === S.tab); t.setAttribute('aria-selected', String(t.dataset.tab === S.tab)); }); }

  // ── الأحداث ──────────────────────────────────────────────
  function bind() {
    const el = root(); if (!el) return;
    ['card'].forEach((slot) => {
      const inp = $('nf-file-' + slot); if (!inp) return;
      const dz = $('nf-dz-' + slot);
      inp.onchange = () => { const f = inp.files[0]; inp.value = ''; handleFile(slot, f); };
      if (!dz) return;
      const pick = () => { if (!S.busy[slot]) inp.click(); };
      dz.onclick = pick; dz.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } };
      ['dragenter', 'dragover'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); if (!S.busy[slot]) dz.classList.add('over'); }));
      ['dragleave', 'drop'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove('over'); }));
      dz.addEventListener('drop', (e) => handleFile(slot, e.dataTransfer.files[0]));
    });
    const det = $('nf-more'); if (det) det.ontoggle = () => { S.detailsOpen = det.open; if (det.open) renderBody(); };
    el.onclick = async (e) => {
      const b = e.target.closest('[data-act]'); if (!b || b.disabled || b.tagName === 'SELECT') return;
      const a = b.dataset.act, d = b.dataset;
      if (a === 'pick') return; // يعالجه dz.onclick
      if (a === 'pick-btn') { const i = $('nf-file-card'); if (i && !S.busy.card) i.click(); return; }
      if (a === 'preview') return openPreview();
      if (a === 'go-entry') { S.tab = 'entry'; S.detailsOpen = true; storeSet('nafs-tab', 'entry'); render(); const m = document.getElementById('nf-more'); if (m) m.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
      if (a === 'ni-calc') { const m = NafsImage.calcLast($('ni-form'), d.s), ms = document.querySelector('#ni-form [data-ni-msg]'); if (ms) ms.textContent = m ? '⚠ ' + m : ''; return; }
      if (a === 'ni-start') return imgStart();
      if (a === 'ni-cancel') return imgCancel();
      if (a === 'ni-save') return imgSave();
      if (a === 'ni-page') { const ui = S.img ? S.img.ui : S.ui.img; ui.page = Number(d.n); return niPagesRefresh(); }
      if (a === 'tab' || a === 'goto') { S.tab = d.tab; storeSet('nafs-tab', S.tab); if (a === 'goto' && !S.detailsOpen) { S.detailsOpen = true; render(); } else renderBody(); }
      else if (a === 'retry') show();
      else if (a === 'confirm-pending') confirmPending(d.slot);
      else if (a === 'cancel-pending') cancelPending(d.slot);
      else if (a === 'reanalyze') reanalyze(d.slot);
      else if (a === 'view-doc') viewDoc(d.slot);
      else if (a === 'view-card') viewDoc('card');
      else if (a === 'del') { S.confirmDel = d.slot; render(); }
      else if (a === 'del-cancel') { S.confirmDel = null; render(); }
      else if (a === 'del-ok') removeDoc(d.slot);
      else if (a === 'plan-tab') { S.ui.plan = d.k; renderBody(); }
      else if (a === 'rev-open') { S.ui.revOpen = S.ui.revOpen === d.id ? null : d.id; renderBody(); }
      else if (a === 'rev-confirm' || a === 'rev-correct' || a === 'rev-clear') reviewEntry(a, d.id);
      else if (a === 'save-prop') saveProposed(d.s);
      else if (a === 'add-follow') addFollow(d.s);
      else if (a === 'del-follow') delFollow(d.s, d.id);
      else if (a === 'export-docx') exportReport('docx');
      else if (a === 'export-pdf') exportReport('pdf');
    };
    el.onchange = (e) => {
      if (niInput(e, true)) return;
      const t = e.target;
      if (t.id === 'nf-reg-status') { S.ui.reg.status = t.value; renderBody(); }
      else if (t.id === 'nf-reg-subject') { S.ui.reg.subject = t.value; renderBody(); }
      else if (t.dataset && t.dataset.act === 'importance') { const cur = Object.assign({}, (stateOf().importance) || {}); if (t.value) cur[t.dataset.key] = t.value; else delete cur[t.dataset.key]; S.keepScroll = true; patch({ importance: cur }); }
      else if (t.dataset && t.dataset.act === 'init-status') { const cur = Object.assign({}, (stateOf().initiatives) || {}); cur[t.dataset.id] = Object.assign({}, cur[t.dataset.id], { status: t.value }); S.keepScroll = true; patch({ initiatives: cur }); }
    };
    el.onkeydown = (e) => { if (e.key === 'Enter' && e.target.matches && e.target.matches('[data-ni-eid]')) { e.preventDefault(); NafsImage.focusNext(e.target); } };
    el.oninput = (e) => { if (niInput(e, false)) return; if (e.target.id === 'nf-reg-q') { S.ui.reg.q = e.target.value; const pos = e.target.selectionStart; renderBody(); const q = $('nf-reg-q'); if (q) { q.focus(); q.setSelectionRange(pos, pos); } } };
  }

  async function reviewEntry(a, id) {
    const st = stateOf(), e = S.A && S.A.register.find((x) => x.id === id); if (!e) return;
    const cur = Object.assign({}, st.reviews || {});
    if (a === 'rev-clear') delete cur[id];
    else if (a === 'rev-confirm') cur[id] = { action: 'confirm', baseValue: e.readValue, note: ($('nf-rev-note') && $('nf-rev-note').value) || '', at: new Date().toISOString() };
    else {
      const v = Number($('nf-rev-val').value);
      if ($('nf-rev-val').value === '' || !isFinite(v) || v < -100 || v > 1000) return toast('⚠️ أدخل قيمة رقمية صحيحة');
      cur[id] = { action: 'correct', value: v, baseValue: e.readValue, note: ($('nf-rev-note').value || ''), at: new Date().toISOString() };
    }
    S.keepScroll = true;
    if (await patch({ reviews: cur }, a === 'rev-clear' ? 'أُلغيت المراجعة' : '✅ حُفظت المراجعة')) S.ui.revOpen = null, renderBody();
  }
  async function saveProposed(s) {
    const inp = $('nf-prop-' + s); const raw = inp.value.trim(); const cur = Object.assign({}, (stateOf().proposed) || {});
    if (raw === '') delete cur[s]; else { const v = Number(raw); if (!isFinite(v) || v < 0 || v > 100) return toast('⚠️ أدخل نسبة بين 0 و100'); cur[s] = v; }
    S.keepScroll = true; patch({ proposed: cur }, '✅ حُفظ مستهدف المدرسة المقترح');
  }
  async function addFollow(s) {
    const v = Number($('nf-fv-' + s).value); if ($('nf-fv-' + s).value === '' || !isFinite(v) || v < 0 || v > 100) return toast('⚠️ أدخل نسبة بين 0 و100');
    const cur = Object.assign({}, (stateOf().followups) || {}); const arr = (cur[s] || []).slice();
    arr.push({ id: 'f' + Date.now().toString(36), label: $('nf-fl-' + s).value.trim(), at: $('nf-fa-' + s).value.trim(), value: v }); cur[s] = arr;
    S.keepScroll = true; patch({ followups: cur }, '✅ أُضيف القياس');
  }
  async function delFollow(s, id) {
    const cur = Object.assign({}, (stateOf().followups) || {}); cur[s] = (cur[s] || []).filter((f) => f.id !== id); S.keepScroll = true; patch({ followups: cur }, 'حُذف القياس');
  }

  // ── عام ──────────────────────────────────────────────────
  async function show() {
    const saved = storeGet('nafs-tab'); if (saved && NafsTabs.TABS.some((t) => t[0] === saved)) S.tab = saved;
    if (S.busy.card || S.exporting) { render(); return; }
    S.phase = 'loading'; render();
    try { await load(); S.phase = 'ready'; if (S.tab === 'entry' && !isImageCard()) S.tab = 'summary'; } catch (e) { console.error('[NafsView]', e); S.phase = 'error'; S.error = 'تعذر تحميل بيانات تحليل نافس من البرنامج.'; }
    render();
  }
  return { show, _test: { state: () => S, openPreview, closePreview, reportInput, exportReport, handleFile, patch, reanalyze, rebuild } };
})();
