/* ════════════════════════════════════════════════════════════
   مستوى الأداء والمستهدف — شريط مدمج بجوار المجال والمعيار والمؤشر
   ────────────────────────────────────────────────────────────
   • النتيجة الفعلية تأتي حصرًا من تقرير الهيئة المحفوظ في «التحليل والتقييم»
     (/api/evaluation) مع تصحيحات المستخدم المؤكَّدة إن وُجدت. لا تُحسب ولا
     تُخمَّن: لا متوسطات ولا قيم افتراضية. إن غابت تظهر «لم يتم التقييم».
   • التصنيف (التميز/التقدم/الانطلاق/التهيئة) هو تصنيف الهيئة نفسه كما ورد
     في التقرير، وعند تصحيح القيمة يُشتق من حدود الهيئة المعتمدة 90/75/50.
   • المستهدف تحدده المدرسة وتحفظه في /api/targets (store.json)، ومستقل
     تمامًا: تعديله لا يغيّر الدرجة ولا التصنيف. لا يُصنَّف المستهدف.
   • لا يعتمد على بنية الصفحة إلا عبر عناصر نائبة [data-pt-level][data-pt-id].
   ════════════════════════════════════════════════════════════ */
const PerfTargets = (function () {
  'use strict';

  const ST = {
    excellent: { ar: 'التميز', color: '#079455' },
    progress:  { ar: 'التقدم', color: '#1570EF' },
    launch:    { ar: 'الانطلاق', color: '#DC6803' },
    prep:      { ar: 'التهيئة', color: '#D92D20' },
  };
  const LEVEL_AR = { domain: 'المجال', standard: 'المعيار', indicator: 'المؤشر' };
  const REVIEW_ISSUES = ['VALUE_UNREADABLE', 'VALUE_LOW_CONFIDENCE', 'BAND_MISMATCH', 'STANDARD_INCONSISTENT'];
  const CODE_BAD = ['CODE_UNREADABLE', 'CODE_DUPLICATE', 'CODE_OUT_OF_ORDER', 'CODE_NOT_IN_STRUCTURE'];
  // حدود تصنيف الأداء — هي حدود مفتاح مستويات تقرير الهيئة نفسه (ReportAnalyzer.STATUS، وتوثقها صفحة 1 من التقرير):
  // التميز ≥ 90 · التقدم 75 – أقل من 90 · الانطلاق 50 – أقل من 75 · التهيئة أقل من 50. لا حدود أخرى مستعملة.
  const sKey = (v) => (v == null ? null : v >= 90 ? 'excellent' : v >= 75 ? 'progress' : v >= 50 ? 'launch' : 'prep');
  const family = (t) => (t === 'ec' ? 'ec' : t === 'se' ? 'se' : 'gen');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pct = (v) => (Math.round(v * 100) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 }) + '%';
  const keyOf = (level, id) => level + ':' + id;
  const toast = (m, t) => { if (typeof showToast === 'function') showToast(m, t); };

  // results: key → { value, status, review, corrected }   targets: key → { value, updatedAt }
  const S = { results: {}, targets: {}, hasReport: false, mismatch: false, resultsError: false, targetsError: false, loaded: false };
  let pop = null; // popover المفتوح حاليًا

  // ── البناء من البيانات المحفوظة (دوال نقية قابلة للاختبار) ──
  function buildResults(resp) {
    const out = { results: {}, hasReport: false, mismatch: false };
    if (!resp || !resp.exists || !resp.analysis) return out;
    out.hasReport = true;
    const a = resp.analysis, corr = resp.corrections || {};
    if (resp.schoolTypeAtAnalysis && resp.currentSchoolType && family(resp.schoolTypeAtAnalysis) !== family(resp.currentSchoolType)) {
      out.mismatch = true; // اختلف هيكل المعايير: الرمز نفسه قد يدل على مؤشر مختلف، فلا نعرض نتائج
      return out;
    }
    const put = (level, id, raw, corrMap) => {
      if (id == null || !raw) return;
      const corrected = !!(corrMap && corrMap[id] != null);
      const value = corrected ? Number(corrMap[id]) : raw.value;
      if (value == null || !Number.isFinite(value)) return;
      const issues = raw.issues || [];
      out.results[keyOf(level, id)] = {
        value,
        status: (corrected || !raw.colorStatus) ? sKey(value) : raw.colorStatus,
        corrected,
        review: !corrected && issues.some((x) => REVIEW_ISSUES.includes(x)),
      };
    };
    (a.domains || []).forEach((d) => put('domain', String(d.id), d, corr.domains));
    (a.standards || []).forEach((s) => { if (/^\d-\d+$/.test(String(s.id))) put('standard', String(s.id), s, corr.standards); });
    // رمز مكرر أو غير مقروء أو خارج الهيكل ⇒ لا يُعتمد (لا ربط بالتخمين)
    const seen = {};
    (a.indicators || []).forEach((r) => { if (r.code) seen[r.code] = (seen[r.code] || 0) + 1; });
    (a.indicators || []).forEach((r) => {
      if (!r.code || seen[r.code] > 1) return;
      if ((r.issues || []).some((x) => CODE_BAD.includes(x))) return;
      put('indicator', r.code, r, corr.indicators);
    });
    return out;
  }

  /** مقارنة النتيجة بالمستهدف. تعيد null إن تعذّرت المقارنة. */
  function compare(value, target) {
    if (value == null || target == null) return null;
    const gap = Math.round((target - value) * 100) / 100;
    return gap > 0 ? { reached: false, gap } : { reached: true, gap: 0, over: Math.round((value - target) * 100) / 100 };
  }

  // ── الجلب ──
  async function jget(url) { const r = await fetch(url); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }
  async function load() {
    const [ev, tg] = await Promise.all([
      jget('/api/evaluation').then((r) => ({ ok: true, r }), () => ({ ok: false })),
      jget('/api/targets').then((r) => ({ ok: true, r }), () => ({ ok: false })),
    ]);
    S.resultsError = !ev.ok; S.targetsError = !tg.ok;
    const b = ev.ok ? buildResults(ev.r) : { results: {}, hasReport: false, mismatch: false };
    S.results = b.results; S.hasReport = b.hasReport; S.mismatch = b.mismatch;
    S.targets = tg.ok && tg.r && tg.r.targets ? tg.r.targets : {};
    S.loaded = true;
  }

  // ── العرض ──
  function stripHtml(level, id) {
    const res = S.results[keyOf(level, id)];
    const tg = S.targets[keyOf(level, id)];
    const tv = tg ? tg.value : null;
    const cmp = res ? compare(res.value, tv) : null;
    const st = res ? ST[res.status] : null;

    let main;
    if (res) {
      main = `<span class="pt-chip" style="--c:${st.color}" title="الأداء الحالي: تصنيف النتيجة الفعلية حسب تقرير الهيئة${res.corrected ? ' (قيمة صحّحتها المدرسة)' : ''}"><i></i>${st.ar}</span>
        <span class="pt-val" style="color:${st.color}">${pct(res.value)}</span>${res.review ? '<span class="pt-warn" title="قيمة غير مؤكدة القراءة — راجعها في «التحليل وخطة التحسين»">⚠</span>' : ''}`;
    } else {
      const why = S.mismatch ? 'اختلف نوع المدرسة عن وقت تحليل التقرير' : S.resultsError ? 'تعذر قراءة بيانات التقرير' : S.hasReport ? 'لا توجد نتيجة متاحة لهذا العنصر في التقرير' : 'لم يُرفع تقرير الهيئة بعد';
      main = `<span class="pt-chip pt-none" title="${esc(why)}"><i></i>${S.hasReport ? 'لا توجد نتيجة متاحة' : 'لم يتم التقييم'}</span>`;
    }

    // الشريط: التعبئة = النتيجة الفعلية، والعلامة = المستهدف (لا تتداخل دلالتاهما)
    const fill = res ? `<b class="pt-fill" style="width:${Math.max(0, Math.min(100, res.value))}%;background:${st.color}"></b>` : '';
    const tick = tv != null ? `<u class="pt-tick" style="inset-inline-start:${Math.max(0, Math.min(100, tv))}%" title="المستهدف ${pct(tv)}"></u>` : '';
    const bar = `<span class="pt-bar${res ? '' : ' pt-bar-empty'}" role="img" aria-label="${res ? 'النتيجة ' + pct(res.value) : 'لا توجد نتيجة'}${tv != null ? ' والمستهدف ' + pct(tv) : ''}">${fill}${tick}</span>`;

    let tgtLabel, tgtNote = '';
    if (tv != null) {
      tgtLabel = `<span class="pt-tlabel">المستهدف</span><span class="pt-tval">${pct(tv)}</span>`;
      // تصنيف المستهدف (مستوى النسبة المستهدفة وفق حدود التقرير) — منفصل تمامًا عن تصنيف الأداء الفعلي
      const tk = sKey(tv);
      tgtNote = tk ? `<span class="pt-tchip" style="--c:${ST[tk].color}" title="تصنيف المستهدف ${pct(tv)}">${ST[tk].ar}</span>`
        : `<span class="pt-tchip pt-tchip-na" title="تصنيف المستهدف غير محدد">التصنيف غير محدد</span>`;
      if (!cmp) tgtNote += `<span class="pt-note na" title="تُعرض المقارنة عند تسجيل نتيجة فعلية من تقرير الهيئة">المقارنة غير متاحة</span>`;
    } else {
      tgtLabel = `<span class="pt-tadd">＋ حدّد مستهدفًا</span>`;
    }
    const btn = `<button type="button" class="pt-tbtn${tv != null ? ' has' : ''}" data-pt-edit="${esc(level)}|${esc(id)}" aria-label="${tv != null ? 'تعديل' : 'تحديد'} المستهدف" title="${tv != null ? 'تعديل المستهدف' : 'تحديد مستهدف تختاره المدرسة'}">${tgtLabel}<span class="pt-pen">✎</span></button>`;
    return `${main}${bar}${btn}${tgtNote}`;
  }

  /** HTML العنصر النائب — يُدرَج وقت بناء الواجهة، ويُملأ لاحقًا عبر render(). */
  function slot(level, id) {
    return `<span class="pt pt-${level}" data-pt-level="${esc(level)}" data-pt-id="${esc(id)}" dir="rtl">${S.loaded ? stripHtml(level, id) : ''}</span>`;
  }
  function render(root) {
    (root || document).querySelectorAll('.pt[data-pt-level]').forEach((el) => {
      el.innerHTML = stripHtml(el.dataset.ptLevel, el.dataset.ptId);
    });
  }
  async function refresh() {
    try { await load(); } catch (e) { console.error('[PerfTargets] load failed', e); }
    render();
  }

  // ── محرّر المستهدف (نافذة صغيرة مثبّتة بالصفحة لتفادي قصّ overflow) ──
  function closePop(restoreFocus) {
    if (!pop) return;
    const { el, trigger, onDoc, onKey } = pop;
    document.removeEventListener('mousedown', onDoc, true);
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', closePopSoft);
    el.remove(); pop = null;
    if (restoreFocus && trigger && document.contains(trigger)) trigger.focus();
  }
  function closePopSoft() { closePop(false); }
  function labelOf(level, id) {
    try {
      const doms = typeof activeDomains === 'function' ? activeDomains() : [];
      if (level === 'domain') { const d = doms.find((x) => String(x.id) === String(id)); return d ? d.shortTitle || d.title : id; }
      for (const d of doms) for (const s of d.standards) {
        if (level === 'standard' && s.id === id) return s.name;
        if (level === 'indicator') { const i = s.indicators.find((x) => x.code === id); if (i) return i.txt; }
      }
    } catch (_) { /* العرض بلا اسم أفضل من عطل */ }
    return id;
  }
  function openEditor(trigger, level, id) {
    closePop(false);
    const res = S.results[keyOf(level, id)];
    const cur = S.targets[keyOf(level, id)];
    const el = document.createElement('div');
    el.className = 'pt-pop'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'تحديد المستهدف'); el.dir = 'rtl';
    const name = labelOf(level, id);
    el.innerHTML = `
      <div class="pt-pop-h">مستهدف ${LEVEL_AR[level]}: <b>${esc(name)}</b></div>
      <div class="pt-pop-cur">${res ? `الأداء الحالي (من تقرير الهيئة): <b style="color:${ST[res.status].color}">${pct(res.value)}</b> (${ST[res.status].ar})` : 'الأداء الحالي (من تقرير الهيئة): لا توجد نتيجة متاحة'}</div>
      <label class="pt-pop-l" for="pt-inp">المستهدف (نسبة مئوية من 0 إلى 100)</label>
      <div class="pt-pop-row">
        <input id="pt-inp" class="pt-inp" type="text" inputmode="decimal" autocomplete="off" maxlength="6" placeholder="مثال: 85" value="${cur ? esc(String(cur.value)) : ''}">
        <span class="pt-pop-u">%</span>
      </div>
      <div class="pt-pop-cls" aria-live="polite"></div>
      <div class="pt-pop-err" role="alert" hidden></div>
      <div class="pt-pop-act">
        <button type="button" class="pt-b pri" data-a="save">حفظ</button>
        <button type="button" class="pt-b" data-a="cancel">إلغاء</button>
        ${cur ? '<button type="button" class="pt-b del" data-a="clear">مسح المستهدف</button>' : ''}
      </div>`;
    document.body.appendChild(el);
    // الموضع: أسفل الزر وضمن حدود الشاشة (RTL)
    const r = trigger.getBoundingClientRect(), pw = el.offsetWidth, ph = el.offsetHeight;
    let left = Math.min(Math.max(8, r.right - pw), window.innerWidth - pw - 8);
    let top = r.bottom + 6; if (top + ph > window.innerHeight - 8) top = Math.max(8, r.top - ph - 6);
    el.style.left = left + 'px'; el.style.top = top + 'px';

    const inp = el.querySelector('#pt-inp'), err = el.querySelector('.pt-pop-err');
    const showErr = (m) => { err.textContent = m; err.hidden = !m; inp.setAttribute('aria-invalid', m ? 'true' : 'false'); };
    const parse = (raw) => {
      let t = String(raw).trim().replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[٫,]/g, '.').replace(/%/g, '').trim();
      if (t === '') return { err: 'أدخل نسبة بين 0 و100.' };
      if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) return { err: 'القيمة غير صحيحة — أدخل رقمًا فقط (حتى منزلتين عشريتين).' };
      const n = Number(t);
      if (n < 0 || n > 100) return { err: 'المستهدف يجب أن يكون بين 0 و100.' };
      return { n };
    };
    const clsBox = el.querySelector('.pt-pop-cls');
    const showCls = () => {
      const p = parse(inp.value);
      const k = p.err ? null : sKey(p.n);
      clsBox.innerHTML = k ? `تصنيف المستهدف: <b class="pt-cls-v" style="--c:${ST[k].color}">${ST[k].ar}</b>` : (String(inp.value).trim() === '' ? '' : 'التصنيف غير محدد');
    };
    inp.addEventListener('input', showCls); showCls();
    let saving = false;
    const finish = async (action) => {
      if (saving) return; saving = true; showErr('');
      el.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      try {
        if (action === 'clear') {
          const r2 = await fetch(`/api/targets/${level}/${encodeURIComponent(id)}`, { method: 'DELETE' });
          if (!r2.ok) throw new Error((await r2.json().catch(() => ({}))).error || 'تعذر مسح المستهدف.');
          delete S.targets[keyOf(level, id)];
        } else {
          const p = parse(inp.value);
          if (p.err) { showErr(p.err); inp.focus(); saving = false; el.querySelectorAll('button').forEach((b) => { b.disabled = false; }); return; }
          const r2 = await fetch('/api/targets', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ level, id, value: p.n }) });
          const j = await r2.json().catch(() => ({}));
          if (!r2.ok) throw new Error(j.error || 'تعذر حفظ المستهدف.');
          S.targets[keyOf(level, id)] = { value: j.value, updatedAt: j.updatedAt };
        }
        render();                       // تحديث مباشر للشريط
        closePop(true);
        toast(action === 'clear' ? 'تم مسح المستهدف' : 'تم حفظ المستهدف', 'success');
      } catch (e) {
        showErr(e && e.message ? e.message : 'تعذر الحفظ. حاول مرة أخرى.');
        saving = false; el.querySelectorAll('button').forEach((b) => { b.disabled = false; });
      }
    };
    el.addEventListener('click', (e) => { const a = e.target.closest('[data-a]'); if (!a) return; if (a.dataset.a === 'cancel') closePop(true); else finish(a.dataset.a); });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); finish('save'); } });
    inp.addEventListener('input', () => showErr(''));
    const onDoc = (e) => { if (!el.contains(e.target) && !(e.target.closest && e.target.closest('[data-pt-edit]'))) closePop(false); };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); closePop(true); } };
    document.addEventListener('mousedown', onDoc, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', closePopSoft);
    pop = { el, trigger, onDoc, onKey };
    inp.focus(); inp.select();
  }

  // تفويض الأحداث: زر المستهدف لا يطوي المعيار/المؤشر المحيط به
  if (typeof document !== 'undefined') {
    document.addEventListener('click', (e) => {
      const b = e.target.closest && e.target.closest('[data-pt-edit]');
      if (!b) return;
      e.preventDefault(); e.stopPropagation();
      const [level, id] = b.dataset.ptEdit.split('|');
      openEditor(b, level, id);
    }, true);
  }

  return { slot, render, refresh, load, buildResults, compare, stripHtml, _state: S, _test: { sKey, keyOf } };
})();
if (typeof module === 'object' && module.exports) module.exports = PerfTargets;
