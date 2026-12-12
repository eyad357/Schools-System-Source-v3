/* ════════════════════════════════════════════════════════════
   «دليل المؤشر» — نافذة داخلية للدليل المرجعي لكل مؤشر
   ────────────────────────────────────────────────────────────
   • مصدر البيانات: /api/evidence-guide (مستخرجة مسبقًا من ملفات PDF الأربعة؛ لا
     تحليل عند الضغط). قراءة فقط: لا تمسّ ملفات المدرسة المرفوعة ولا معاينتها ولا حذفها.
   • لا يُعرض دليل إلا إذا تطابق رمز المؤشر ونصّه مع مؤشر البرنامج
     (EvidenceGuideMatch). عند الشك: رسالة «غير متاح / يحتاج مراجعة» دون تخمين.
   • فتح النافذة وإغلاقها لا يغيّر حالة المؤشر المفتوح ولا يعيد تحميل الصفحة؛ يعود
     التركيز إلى زر الدليل نفسه عند الإغلاق.
   ════════════════════════════════════════════════════════════ */
const EvidenceGuide = (function () {
  'use strict';

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const M = () => (typeof EvidenceGuideMatch !== 'undefined' ? EvidenceGuideMatch : null);
  const fam = () => { const t = (typeof schoolType !== 'undefined') ? schoolType : 'gov'; return t === 'ec' || t === 'se' ? t : 'gen'; };

  let idx = null, idxLoading = null;
  let overlay = null, panel = null, trigger = null, savedOverflow = '', curCode = null, ticket = 0;

  // ── الربط ببنية البرنامج ──
  function flatIndicators() {
    const out = [];
    try {
      (typeof activeDomains === 'function' ? activeDomains() : []).forEach((d) => d.standards.forEach((s) => s.indicators.forEach((i) => {
        if (i.priv && typeof schoolType !== 'undefined' && schoolType === 'gov') return; // مخفي لهذا النوع
        out.push({ d, s, i });
      })));
    } catch (_) { /* البنية غير جاهزة */ }
    return out;
  }
  function appIndicator(code) { return flatIndicators().find((x) => x.i.code === code) || null; }

  async function jget(url) {
    const r = await fetch(url);
    if (!r.ok) { const j = await r.json().catch(() => ({})); const e = new Error(j.error || 'HTTP ' + r.status); e.status = r.status; e.reason = j.reason; throw e; }
    return r.json();
  }
  function loadIndex(force) {
    if (idx && !force) return Promise.resolve(idx);
    if (!idxLoading || force) idxLoading = jget('/api/evidence-guide').then((j) => { idx = j; return j; }).finally(() => { idxLoading = null; });
    return idxLoading;
  }
  function matchFor(code) {
    const app = appIndicator(code);
    const entry = idx && idx.indicators ? idx.indicators[code] : null;
    return { app, entry, m: M().matchIndicator(app ? app.i.txt : null, entry, { strict: fam() !== 'gen', peers: idx && idx.indicators ? Object.values(idx.indicators) : null }) };
  }

  /** يلوّن أزرار الدليل الظاهرة حسب توفر دليل مؤكَّد (الزر يعمل دائمًا ويشرح السبب). */
  function decorate() {
    if (!idx || !M()) return;
    document.querySelectorAll('.ev-btn-guide[data-code]').forEach((b) => {
      const { m } = matchFor(b.dataset.code);
      b.dataset.egs = m.status;
      b.title = m.status === 'confirmed' ? 'عرض الدليل المرجعي للشواهد والوثائق والسجلات لهذا المؤشر'
        : m.status === 'review' ? 'الدليل يحتاج إلى مراجعة (لم تتأكد مطابقته)' : 'الدليل المرجعي غير متاح لهذا المؤشر';
    });
  }
  async function init() { try { await loadIndex(); decorate(); } catch (e) { console.warn('[EvidenceGuide] index unavailable', e && e.message); } }

  /** HTML الزر — يُدرَج بجوار قسم الشواهد والأدلة في كل مؤشر. */
  function buttonHtml(code) {
    return `<button type="button" class="ev-btn ev-btn-guide" data-code="${esc(code)}" title="عرض الدليل المرجعي لهذا المؤشر" onclick="event.stopPropagation();EvidenceGuide.open('${esc(code)}',this)">📖 دليل المؤشر</button>`;
  }

  // ── النافذة ──
  function viewerOpen() { const v = document.getElementById('dv-overlay'); return !!(v && v.classList.contains('open')); }
  function ensureDom() {
    if (overlay) return;
    overlay = document.createElement('div');
    overlay.className = 'eg-overlay'; overlay.id = 'eg-overlay'; overlay.hidden = true;
    overlay.innerHTML = '<div class="eg-panel" role="dialog" aria-modal="true" aria-labelledby="eg-title" tabindex="-1"></div>';
    panel = overlay.firstChild;
    overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) close(); });
    document.body.appendChild(overlay);
    document.addEventListener('keydown', onKey);
  }
  function onKey(e) {
    if (!overlay || overlay.hidden) return;
    if (viewerOpen()) return;                       // المعاين الداخلي فوق النافذة: له Escape الخاص به
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key === 'Tab') {                          // احتواء التركيز داخل النافذة
      const f = [...panel.querySelectorAll('button:not([disabled]),[href],summary,input,[tabindex]:not([tabindex="-1"])')].filter((x) => x.offsetParent !== null);
      if (!f.length) { e.preventDefault(); return; }
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === panel)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  }
  function close() {
    if (!overlay || overlay.hidden) return;
    ticket++;                                       // يُبطل أي طلب لم يكتمل
    overlay.hidden = true; panel.innerHTML = '';
    document.body.style.overflow = savedOverflow;
    const t = trigger; trigger = null; curCode = null;
    if (t && document.contains(t)) t.focus();
  }

  const shell = (head, body, foot) => `${head}<div class="eg-body">${body}</div>${foot}`;
  const closeBtn = '<button type="button" class="eg-close" data-eg="close">إغلاق</button>';
  const xBtn = '<button type="button" class="eg-x" data-eg="close" aria-label="إغلاق">✕</button>';
  const plainHead = (title) => `<div class="eg-head"><div class="eg-badges"><span class="eg-ref">دليل مرجعي</span></div><div class="eg-title" id="eg-title">${esc(title)}</div>${xBtn}</div>`;

  function stateView(icon, title, msg, extra) {
    return shell(plainHead('دليل المؤشر'), `<div class="eg-state"><div class="ic" aria-hidden="true">${icon}</div><h3>${esc(title)}</h3><p>${msg}</p>${extra || ''}</div>`, `<div class="eg-foot">${closeBtn}</div>`);
  }

  function neighbours(code) {
    const list = flatIndicators(); const i = list.findIndex((x) => x.i.code === code);
    return { prev: i > 0 ? list[i - 1].i.code : null, next: i >= 0 && i < list.length - 1 ? list[i + 1].i.code : null };
  }
  const list = (arr, cls) => `<ul class="${cls || 'eg-list'}">${arr.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`;

  function fullView(app, entry, m) {
    const color = (app && app.d.hex) || '#0a3d6b';
    const nb = neighbours(entry.code);
    const domName = app ? (app.d.shortTitle || app.d.title) : '';
    const titleTxt = app ? app.i.txt : entry.text;
    const guideDiffers = app && M().normalize(app.i.txt) !== M().normalize(entry.text);
    const head = `<div class="eg-head" style="--eg-c:${esc(color)}">
      <div class="eg-badges"><span class="eg-code">${esc(entry.code)}</span><span class="eg-ref">دليل مرجعي — ليس ملفًا مرفوعًا</span>
        <span class="eg-crumb">${esc(domName)}${app ? ' › ' + esc(app.s.name) : entry.standard ? ' › ' + esc(entry.standard) : ''}</span></div>
      <div class="eg-title" id="eg-title">${esc(titleTxt)}</div>${xBtn}</div>`;
    const evs = entry.evidences.map((e) => e.text);
    const body = `
      <div class="eg-note">هذه شواهد ووثائق وسجلات <b>مرجعية للاسترشاد</b> مأخوذة من الدليل. أما ملفات مدرستك الفعلية فتُرفع وتُعاين وتُحذف من قسم «الشواهد والأدلة» في المؤشر، ولا تتأثر بهذه النافذة.</div>
      ${guideDiffers ? `<div class="eg-same"><b>نص المؤشر في الدليل:</b> ${esc(entry.text)}<br>ربط هذا الدليل بمؤشر البرنامج تم بالرمز <b>${esc(entry.code)}</b> بعد التحقق من أن نص مؤشر الدليل هو الأقرب بين مؤشرات الدليل كلها (اختلاف في الصياغة فقط).</div>` : ''}
      <div class="eg-cols">
        <div class="eg-card"><h4>📄 الوثائق المرتبطة <em>${entry.documents.length}</em></h4>${entry.documents.length ? list(entry.documents) : '<div class="eg-same">لا توجد وثائق مذكورة.</div>'}</div>
        <div class="eg-card"><h4>🗂 السجلات المرتبطة <em>${entry.records.length}</em></h4>${entry.records.length ? list(entry.records) : '<div class="eg-same">لا توجد سجلات مذكورة.</div>'}</div>
      </div>
      <div class="eg-card"><h4>✓ أهم الشواهد <em>${evs.length}</em></h4>${evs.length ? list(evs, 'eg-ol') : '<div class="eg-same">لا توجد شواهد مذكورة.</div>'}</div>`;
    const foot = `<div class="eg-foot">
      <button type="button" class="eg-nav" data-eg="go" data-code="${esc(nb.next || '')}" ${nb.next ? '' : 'disabled'}>‹ المؤشر التالي</button>
      <button type="button" class="eg-nav" data-eg="go" data-code="${esc(nb.prev || '')}" ${nb.prev ? '' : 'disabled'}>المؤشر السابق ›</button>${closeBtn}</div>`;
    return shell(head, body, foot);
  }

  async function render(code) {
    const my = ++ticket; curCode = code;
    panel.innerHTML = shell(plainHead('دليل المؤشر'), '<div class="eg-state"><div class="ic" aria-hidden="true">⏳</div><p>جارٍ تحميل الدليل...</p></div>', `<div class="eg-foot">${closeBtn}</div>`);
    try {
      await loadIndex();
      if (my !== ticket) return;
      if (!M()) throw new Error('matcher');
      const { app, entry, m } = matchFor(code);
      const label = app ? esc(code) + ' — ' + esc(app.i.txt) : esc(code);
      if (m.status === 'confirmed') {
        const full = await jget('/api/evidence-guide/' + encodeURIComponent(code));
        if (my !== ticket) return;
        panel.innerHTML = fullView(app, full, m);
      } else if (m.status === 'review') {
        panel.innerHTML = stateView('⚠️', 'الدليل يحتاج إلى مراجعة',
          (m.method === 'ambiguous' && m.rival
            ? `رمز المؤشر <b>${esc(code)}</b> موجود في الدليل المرجعي، لكن نص مؤشر البرنامج يشبه مؤشرًا آخر في الدليل (الرمز <b>${esc(m.rival.code)}</b>) بقدر أكبر أو مساوٍ، فلم يُربط تلقائيًا حتى لا تُعرض شواهد مؤشر آخر.`
            : `رمز المؤشر <b>${esc(code)}</b> موجود في الدليل المرجعي، لكن صياغته لا تطابق نص المؤشر في البرنامج بما يكفي للتأكد، فلم يُربط تلقائيًا حتى لا تُعرض شواهد مؤشر آخر.`),
          `<div class="eg-cmp"><div><b>نص المؤشر في البرنامج</b>${esc(app ? app.i.txt : '—')}</div><div><b>نص المؤشر في الدليل</b>${esc(entry ? entry.text : '—')}</div></div>`);
      } else if (m.status === 'mismatch') {
        panel.innerHTML = stateView('🚫', 'الدليل غير متاح لهذا المؤشر',
          `الرمز <b>${esc(code)}</b> موجود في الدليل المرجعي لكنه يخص مؤشرًا مختلفًا عن مؤشر البرنامج، فلم يُربط.`);
      } else {
        panel.innerHTML = stateView('📭', 'الدليل غير متاح لهذا المؤشر',
          `لا يتضمن الدليل المرجعي المؤشر <b>${label}</b>.`);
      }
    } catch (err) {
      if (my !== ticket) return;
      console.error('[EvidenceGuide] failed', err);
      panel.innerHTML = stateView('🔌', 'تعذر تحميل بيانات الدليل',
        'لم نتمكن من قراءة بيانات الدليل المرجعي الآن. تأكد من تشغيل البرنامج ثم أعد المحاولة.',
        '<button type="button" class="eg-nav eg-retry" data-eg="retry">إعادة المحاولة</button>');
    }
    if (my === ticket) { const f = panel.querySelector('.eg-close') || panel; f.focus({ preventScroll: true }); }
  }

  function open(code, el) {
    ensureDom();
    if (overlay.hidden) { trigger = el || document.activeElement; savedOverflow = document.body.style.overflow; document.body.style.overflow = 'hidden'; }
    overlay.hidden = false;
    render(String(code));
  }

  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-eg]');
    if (!b || !overlay || !overlay.contains(b)) return;
    const a = b.dataset.eg;
    if (a === 'close') close();
    else if (a === 'go' && b.dataset.code) render(b.dataset.code);
    else if (a === 'retry') { idx = null; render(curCode); }
  });

  /** مضمون الدليل لمؤشر مؤكَّد المطابقة فقط (وثائق/سجلات/شواهد) أو null — لاستعمال التقارير المصدَّرة؛ لا يخمّن ولا يربط بالتشابه. */
  async function lookup(code) {
    try {
      await loadIndex();
      if (!M()) return null;
      const { m } = matchFor(String(code));
      if (!m || m.status !== 'confirmed') return null;
      const e = await jget('/api/evidence-guide/' + encodeURIComponent(code));
      return { code: e.code, documents: e.documents || [], records: e.records || [], evidences: (e.evidences || []).map((x) => x.text) };
    } catch (_) { return null; }
  }

  return { open, close, init, decorate, buttonHtml, lookup, _test: { matchFor, loadIndex: () => loadIndex() } };
})();
