/* ════════════════════════════════════════════════════════════
   NafsImage — بطاقة نافس «المصوَّرة» (PDF بلا نص: ممسوح/مطبوع كصورة).
   ────────────────────────────────────────────────────────────
   المبدأ: لا يُقرأ أي رقم آليًا ولا يُخمَّن. يُبنى هيكل بطاقة فارغ (كل مؤشر «غير متاح») وتُعرض صور الصفحات بجانب خانات الإدخال؛
   المستخدم هو من يكتب كل رقم من الصورة، وكل رقم يُسجَّل كمراجعة يدوية (reviews) فيُعامل كقيمة موثّقة بإقرار المستخدم.
   ما يُترك فارغًا يبقى «غير متاح في المصدر» ولا يُحسب صفرًا. لا يعتمد على DOM إلا في renderPages.
   ════════════════════════════════════════════════════════════ */
var NafsImage = (function () {
  'use strict';
  const X = () => NafsExtract;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const STAGES = ['المرحلة الابتدائية', 'المرحلة المتوسطة', 'المرحلة الثانوية', 'المرحلة الابتدائية والمتوسطة', 'المرحلة المتوسطة والثانوية'];
  const GRADES = ['', 'أول ابتدائي', 'ثاني ابتدائي', 'ثالث ابتدائي', 'رابع ابتدائي', 'خامس ابتدائي', 'سادس ابتدائي', 'أول متوسط', 'ثاني متوسط', 'ثالث متوسط', 'أول ثانوي', 'ثاني ثانوي', 'ثالث ثانوي'];
  const TEXT_FIELDS = [['code', 'الرقم الوزاري', 'مثال: S-11083'], ['name', 'اسم المدرسة', ''], ['admin', 'إدارة التعليم', ''], ['region', 'المنطقة', '']];
  const SUBS_DEFAULT = () => { const o = {}; X().SUBJECTS.forEach((s) => { o[s.id] = s.subs.slice(); }); return o; };

  function emptyForm(prevCard) {
    const f = { school: { code: '', name: '', gender: '', admin: '', region: '', stage: '', grade: '', year: '', enrolled: '', tested: '' }, subjects: {}, subs: SUBS_DEFAULT(), domains: 3 };
    X().SUBJECTS.forEach((s) => { f.subjects[s.id] = true; });
    if (prevCard && prevCard.school) { // إعادة فتح بطاقة مصوَّرة محفوظة: تُستعاد هويتها وموادها
      const sc = prevCard.school;
      ['code', 'name', 'gender', 'admin', 'region', 'stage', 'grade'].forEach((k) => { if (sc[k] && sc[k].text) f.school[k] = sc[k].text; });
      if (sc.year && sc.year.value) f.school.year = String(sc.year.value);
      if (sc.enrolled && sc.enrolled.value != null) f.school.enrolled = String(sc.enrolled.value);
      if (sc.tested && sc.tested.value != null) f.school.tested = String(sc.tested.value);
      if (prevCard.subjects) X().SUBJECTS.forEach((s) => { f.subjects[s.id] = !!prevCard.subjects[s.id]; if (prevCard.subjects[s.id] && prevCard.subjects[s.id].subNames) f.subs[s.id] = prevCard.subjects[s.id].subNames.slice(); });
      if (prevCard.overall && prevCard.overall.domains) f.domains = prevCard.overall.domains;
    }
    return f;
  }

  /** يتحقق من نموذج الهوية؛ يعيد رسالة خطأ أو ''. */
  function formProblem(form) {
    const s = form.school;
    if (!X().SUBJECTS.some((x) => form.subjects[x.id])) return 'اختر مادة واحدة على الأقل من المواد الموجودة في البطاقة.';
    for (const x of X().SUBJECTS) if (form.subjects[x.id] && (form.subs[x.id] || []).filter(Boolean).length < 1) return 'اكتب اسم مجال فرعي واحدًا على الأقل لمادة «' + x.ar + '».';
    const en = s.enrolled === '' ? null : Number(s.enrolled), te = s.tested === '' ? null : Number(s.tested);
    if (en != null && (!isFinite(en) || en < 0 || en !== Math.floor(en))) return 'عدد الطلبة الإجمالي يجب أن يكون عددًا صحيحًا.';
    if (te != null && (!isFinite(te) || te < 0 || te !== Math.floor(te))) return 'عدد المختبرين يجب أن يكون عددًا صحيحًا.';
    if (en != null && te != null && te > en) return 'عدد المختبرين أكبر من إجمالي الطلبة — راجع الرقمين على الصورة.';
    if (s.year !== '' && !/^\d{4}$/.test(String(s.year).trim())) return 'العام الدراسي: أدخل أربعة أرقام (مثل 1447).';
    return '';
  }

  const mk = (id, o) => Object.assign({ id, page: null, status: 'missing', value: null, readValue: null, unit: '%', notes: [], source: 'image', corroborated: false }, o);

  /** يبني بطاقة بالشكل الذي يستهلكه NafsAnalysis، كل قيمتها فارغة/«غير متاح»، وهويتها مما كتبه المستخدم. */
  function buildCard(form) {
    const SERIES_AR = X().SERIES_AR, YEARS = X().YEARS, LEVELS = X().LEVELS, SERIES = X().SERIES;
    const t = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
    const school = {};
    ['code', 'name', 'gender', 'admin', 'region', 'stage', 'grade'].forEach((k) => {
      const v = t(form.school[k]);
      school[k] = v ? { raw: v, text: v, status: 'verified', page: 1, source: 'user' } : { raw: null, text: null, status: 'missing', page: 1 };
    });
    const yr = t(form.school.year);
    school.year = /^\d{4}$/.test(yr) ? { raw: yr, text: yr + ' هـ', value: Number(yr), status: 'verified', page: 1, source: 'user' } : { raw: null, text: null, status: 'missing', page: 1 };
    ['enrolled', 'tested'].forEach((k) => { const v = t(form.school[k]); school[k] = v !== '' && isFinite(Number(v)) ? { value: Number(v), status: 'verified', page: 1, source: 'user' } : { value: null, status: 'missing', page: 1 }; });
    school.printedAt = null;
    const dl = form.domains === 2 ? 'المجالين معًا' : 'المجالات الثلاثة معًا';
    const register = [], subjects = {};
    YEARS.forEach((y) => register.push(mk('overall.prof.school.' + y, { subject: null, metric: 'prof', series: 'school', year: y, label: 'نسبة الطلبة الذين اجتازوا الحد الأدنى للإتقان في ' + dl, page: 1 })));
    register.push(mk('overall.chg.school.2026', { subject: null, metric: 'chg', series: 'school', year: '2026', unit: 'نقطة مئوية', label: 'مقدار التغير المعلن (' + dl + ')', page: 1 }));
    X().SUBJECTS.forEach((S) => {
      if (!form.subjects[S.id]) return;
      const names = (form.subs[S.id] || []).map(t).filter(Boolean);
      subjects[S.id] = { id: S.id, ar: S.ar, page: null, levels: {}, prof: { school: {}, admin: {}, kingdom: {} }, avg: { school: {}, admin: {}, kingdom: {} }, targets: {}, change: {}, subs: {}, subNames: names, imageEntry: true };
      const add = (id, o) => register.push(mk(S.id + '.' + id, Object.assign({ subject: S.id }, o)));
      LEVELS.forEach((L) => add('lvl.' + L.id, { metric: 'lvl', level: L.id, series: 'school', year: '2026', label: 'نسبة طلبة المدرسة في مستوى «' + L.ar + '»' }));
      ['prof', 'avg'].forEach((m) => SERIES.forEach((s) => YEARS.forEach((y) => add(m + '.' + s + '.' + y, { metric: m, series: s, year: y, unit: m === 'prof' ? '%' : 'درجة', label: (m === 'prof' ? 'نسبة الطلبة الذين اجتازوا الحد الأدنى للإتقان — ' : 'متوسط درجة الطلبة — ') + SERIES_AR[s] }))));
      ['prof', 'avg'].forEach((m) => add('chg.' + m, { metric: 'chg', chgOf: m, series: 'school', year: '2026', unit: m === 'prof' ? 'نقطة مئوية' : 'درجة', label: m === 'prof' ? 'مقدار التغير المعلن في نسبة الإتقان' : 'مقدار التغير المعلن في متوسط الدرجة' }));
      YEARS.forEach((y) => add('tgt.' + y, { metric: 'tgt', series: 'target', year: y, label: 'المستهدف المرتبط بعلامة ** لعام ' + y }));
      names.forEach((nm) => SERIES.forEach((s) => add('sub.' + nm + '.' + s, { metric: 'sub', subdomain: nm, sub: nm, series: s, year: '2026', label: 'نسبة الطلبة الذين اجتازوا الحد الأدنى للإتقان في «' + nm + '» — ' + SERIES_AR[s] })));
    });
    return {
      ok: true, schema: X().SCHEMA, imageMode: true, school, overall: { prof: {}, reportedChange: null, domains: form.domains === 2 ? 2 : 3, label: dl }, subjects, register,
      issues: ['بطاقة مصوَّرة (بلا نص): لم تُقرأ أي قيمة آليًا. كل رقم يُدخله المستخدم من صورة الصفحة، وما لم يُدخل يبقى «غير متاح».'], pages: 0, printedAt: null,
    };
  }

  /** حدود إدخال كل نوع قيمة. */
  function limits(e) {
    if (e.metric === 'chg') return e.chgOf === 'avg' ? [-1000, 1000] : [-100, 100];
    if (e.metric === 'avg') return [0, 1000];
    return [0, 100];
  }

  // ── عرض صفحات PDF صورًا ──────────────────────────────────
  async function renderPages(buf, engine, onProgress) {
    const doc = await engine.openDocument({ data: buf.slice(0) });
    const out = [];
    try {
      for (let p = 1; p <= doc.numPages; p++) {
        const pg = await doc.getPage(p), base = pg.getViewport({ scale: 1 });
        const sc = Math.min(2.6, 1700 / base.width), vp = pg.getViewport({ scale: sc });
        const cv = document.createElement('canvas'); cv.width = Math.floor(vp.width); cv.height = Math.floor(vp.height);
        const ctx = cv.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
        await pg.render({ canvasContext: ctx, viewport: vp }).promise;
        out.push({ n: p, url: cv.toDataURL('image/jpeg', 0.86), w: cv.width, h: cv.height });
        cv.width = cv.height = 1;
        if (onProgress) onProgress(Math.round(p / doc.numPages * 100));
        await new Promise((r) => setTimeout(r, 0));
      }
    } finally { try { engine.destroyDocument(doc); } catch (_) { /* ignore */ } }
    return out;
  }

  // ── واجهة: لوحة الصفحات ───────────────────────────────────
  function pagesPanel(pages, ui) {
    if (!pages || !pages.length) return '<div class="nf-msg info">جاري تجهيز صور الصفحات...</div>';
    const cur = Math.min(Math.max(ui.page || 1, 1), pages.length), pg = pages[cur - 1], z = ui.zoom || 100;
    return `<div class="ni-pages"><div class="ni-ptabs">${pages.map((p) => `<button type="button" class="nf-tab${p.n === cur ? ' on' : ''}" data-act="ni-page" data-n="${p.n}">ص ${p.n}</button>`).join('')}
      <label class="ni-zoom">تكبير <input type="range" min="60" max="260" step="10" value="${z}" data-act="ni-zoom" aria-label="تكبير الصورة"> <span data-ni-zoomv>${z}%</span></label></div>
      <div class="ni-img"><img alt="صفحة ${cur} من بطاقة نافس" src="${pg.url}" style="width:${z}%"></div></div>`;
  }

  // ── واجهة: معالج البداية (هوية المدرسة + المواد) ────────────
  function wizard(img) {
    const f = img.form, s = f.school, msg = img.problem ? `<div class="nf-msg err" role="alert">${esc(img.problem)}</div>` : '';
    const inp = (k, label, ph, ex) => `<label class="ni-f"><span>${label}</span><input type="text" data-ni-school="${k}" value="${esc(s[k])}" placeholder="${esc(ph || '')}" ${ex || ''}></label>`;
    const sel = (k, label, list) => `<label class="ni-f"><span>${label}</span><select data-ni-school="${k}">${list.map((v) => `<option value="${esc(v)}"${v === s[k] ? ' selected' : ''}>${esc(v || '— اختر —')}</option>`).join('')}</select></label>`;
    let h = `<div class="nf-sec"><h3>📷 بطاقة مصوَّرة — إدخال القيم من الصورة</h3>
      <p class="nf-lead">هذا الملف صورة بلا نص، ولا يمكن قراءة أرقامه آليًا بدقة مضمونة. <b>لم يُرفض الملف</b>: ستكتب الأرقام بنفسك بجانب صورة كل صفحة، ولا يدخل التقرير إلا ما أدخلته. ما تتركه فارغًا يبقى «غير متاح» ولا يُحسب صفرًا.</p>${msg}
      <div class="ni-split"><div class="ni-side"><h4>① بيانات المدرسة (من الصفحة الأولى)</h4><div class="ni-grid">
      ${TEXT_FIELDS.map(([k, l, ph]) => inp(k, l, ph)).join('')}${sel('gender', 'جنس المدرسة', ['', 'بنين', 'بنات'])}${sel('stage', 'المرحلة الدراسية', [''].concat(STAGES))}${sel('grade', 'الصف الدراسي', GRADES)}
      ${inp('year', 'العام الدراسي (هـ)', '1447', 'inputmode="numeric"')}${inp('enrolled', 'إجمالي الطلبة', '', 'inputmode="numeric"')}${inp('tested', 'عدد المختبرين', '', 'inputmode="numeric"')}</div>
      <h4>② ما الموجود في البطاقة؟</h4><div class="ni-grid">
      <label class="ni-f"><span>النتيجة العامة تشمل</span><select data-ni-domains><option value="3"${f.domains !== 2 ? ' selected' : ''}>المجالات الثلاثة معًا</option><option value="2"${f.domains === 2 ? ' selected' : ''}>المجالين معًا</option></select></label></div>
      ${X().SUBJECTS.map((S) => `<div class="ni-subj"><label><input type="checkbox" data-ni-subject="${S.id}"${f.subjects[S.id] ? ' checked' : ''}> <b>${S.icon} ${S.ar}</b></label>
        ${f.subjects[S.id] ? `<label class="ni-f"><span>المجالات الفرعية (اسم في كل سطر كما في البطاقة)</span><textarea rows="${Math.max(2, (f.subs[S.id] || []).length)}" data-ni-subs="${S.id}">${esc((f.subs[S.id] || []).join('\n'))}</textarea></label>` : ''}</div>`).join('')}
      ${img.hasOld ? '<div class="nf-msg info">يوجد تحليل سابق: سيُطلب تأكيد الاستبدال بعد هذه الخطوة.</div>' : ''}
      <div class="acts"><button class="an-btn primary" data-act="ni-start" ${img.busy ? 'disabled' : ''}>متابعة إلى إدخال الأرقام</button><button class="an-btn ghost" data-act="ni-cancel">إلغاء</button></div></div>
      <div class="ni-main">${pagesPanel(img.pages, img.ui)}</div></div></div>`;
    return h;
  }

  // ── واجهة: تبويب إدخال الأرقام (أساسي ظاهر + تفاصيل إضافية مطوية) ──────
  const CALC_NOTE = 'محسوبة من مجموع المستويات = 100 (لم تُقرأ من الصورة)';
  /** معرّفات الخانات «الأساسية» (عام 2026 فقط) — الباقي اختياري. */
  function essentialIds(card) {
    const ids = ['overall.prof.school.2026'];
    X().SUBJECTS.forEach((S) => {
      if (!card.subjects || !card.subjects[S.id]) return;
      X().LEVELS.forEach((L) => ids.push(S.id + '.lvl.' + L.id));
      X().SERIES.forEach((s) => ids.push(S.id + '.prof.' + s + '.2026'));
      ids.push(S.id + '.avg.school.2026', S.id + '.tgt.2026');
      (card.subjects[S.id].subNames || []).forEach((nm) => ids.push(S.id + '.sub.' + nm + '.school'));
    });
    return ids;
  }
  function entryTab(ctx) {
    const A = ctx.A, card = ctx.card, pages = ctx.pages, byId = {};
    A.register.forEach((e) => { byId[e.id] = e; });
    const cell = (id, extra) => {
      const e = byId[id]; if (!e) return '<td></td>';
      const lim = limits(e), v = e.value == null || e.status === 'missing' ? '' : e.value, calc = v !== '' && e.reviewNote === CALC_NOTE;
      return `<td><input type="text" inputmode="decimal" class="ni-in${v !== '' ? ' ok' : ''}${calc ? ' calc' : ''}" data-ni-eid="${esc(id)}" data-min="${lim[0]}" data-max="${lim[1]}" ${calc ? 'data-calc="1" title="' + CALC_NOTE + '"' : ''} value="${esc(v)}" aria-label="${esc(e.label)}" ${extra || ''}></td>`;
    };
    const YEARS = X().YEARS, LEVELS = X().LEVELS, SAR = X().SERIES_AR, SER = X().SERIES.slice().reverse(); // المدرسة ثم الإدارة ثم المملكة
    const OLD = YEARS.filter((y) => y !== '2026'), th = (a) => a.map((x) => `<th>${x}</th>`).join('');
    const ess = essentialIds(card), essDone = ess.filter((id) => byId[id] && byId[id].status !== 'missing' && byId[id].value != null).length;
    const allDone = A.register.filter((e) => e.status !== 'missing' && e.value != null).length;
    let h = `<div class="nf-sec"><h3>📷 إدخال القيم من صورة البطاقة</h3><p class="nf-lead">اكتب الأرقام <b>الأساسية</b> (عام 2026) كما تظهر في الصورة بدون علامة %؛ ودوس <b>Enter</b> للانتقال للخانة التالية. الأعوام الأقدم والتغيرات في «تفاصيل إضافية» وهي اختيارية. الخانة الفاضية = «غير متاح» وليست صفرًا، وكل رقم تحفظه يُعامل كقيمة راجعتها بنفسك. <b>الأساسي: ${essDone} من ${ess.length}</b> · الكل: ${allDone} من ${A.register.length}.</p>
      <div class="ni-split"><div class="ni-side" id="ni-form">`;
    h += `<h4>النتيجة العامة (${esc(card.overall.label)}) — 2026</h4><table class="ni-t"><tr><th>المدرسة %</th></tr><tr>${cell('overall.prof.school.2026')}</tr></table>`;
    h += `<details class="ni-more"><summary>تفاصيل إضافية للنتيجة العامة (اختياري)</summary><table class="ni-t"><tr><th></th>${th(OLD)}<th>التغير المعلن</th></tr><tr><td>المدرسة %</td>${OLD.map((y) => cell('overall.prof.school.' + y)).join('')}${cell('overall.chg.school.2026')}</tr></table></details>`;
    X().SUBJECTS.forEach((S) => {
      const sj = card.subjects && card.subjects[S.id]; if (!sj) return;
      const nm = sj.subNames || [];
      h += `<h4>${S.icon} ${S.ar}</h4>`;
      h += `<table class="ni-t"><tr><th>توزيع طلبة المدرسة على المستويات %</th>${th(LEVELS.map((L) => L.ar))}<th>المجموع</th></tr><tr><td>المدرسة</td>${LEVELS.map((L) => cell(S.id + '.lvl.' + L.id, `data-ni-lvl="${S.id}"`)).join('')}<td><span data-ni-sum="${S.id}">—</span> <button type="button" class="an-btn sm ghost" data-act="ni-calc" data-s="${S.id}" title="يحسب الخانة الأخيرة من 100 − مجموع الثلاث الأخرى">احسب الأخير</button></td></tr></table>`;
      h += `<table class="ni-t"><tr><th>2026</th>${th(['نسبة اجتياز الحد الأدنى % — المدرسة', 'الإدارة', 'المملكة', 'متوسط الدرجة — المدرسة', 'المستهدف %'])}</tr><tr><td>${S.ar}</td>${SER.map((s) => cell(S.id + '.prof.' + s + '.2026')).join('')}${cell(S.id + '.avg.school.2026')}${cell(S.id + '.tgt.2026')}</tr></table>`;
      if (nm.length) h += `<table class="ni-t"><tr><th>المجالات الفرعية — المدرسة %</th><th>2026</th></tr>${nm.map((n) => `<tr><td>${esc(n)}</td>${cell(S.id + '.sub.' + n + '.school')}</tr>`).join('')}</table>`;
      h += `<details class="ni-more"><summary>تفاصيل إضافية لـ ${S.ar} (اختياري: أعوام سابقة، تغيرات، مرجعيات المجالات)</summary>
        <table class="ni-t"><tr><th>نسبة الإتقان %</th>${th(OLD)}</tr>${SER.map((s) => `<tr><td>${SAR[s]}</td>${OLD.map((y) => cell(S.id + '.prof.' + s + '.' + y)).join('')}</tr>`).join('')}<tr><td>التغير المعلن (نقطة)</td>${cell(S.id + '.chg.prof')}<td></td></tr></table>
        <table class="ni-t"><tr><th>متوسط الدرجة</th>${th(YEARS)}</tr>${SER.map((s) => `<tr><td>${SAR[s]}</td>${YEARS.map((y) => (s === 'school' && y === '2026') ? '<td>(في الأساسي)</td>' : cell(S.id + '.avg.' + s + '.' + y)).join('')}</tr>`).join('')}<tr><td>التغير المعلن (درجة)</td>${cell(S.id + '.chg.avg')}<td></td><td></td></tr></table>
        <table class="ni-t"><tr><th>مستهدفات رسمية %</th>${th(OLD)}</tr><tr><td>المستهدف</td>${OLD.map((y) => cell(S.id + '.tgt.' + y)).join('')}</tr></table>
        ${nm.length ? `<table class="ni-t"><tr><th>المجالات الفرعية 2026 %</th><th>الإدارة</th><th>المملكة</th></tr>${nm.map((n) => `<tr><td>${esc(n)}</td>${cell(S.id + '.sub.' + n + '.admin')}${cell(S.id + '.sub.' + n + '.kingdom')}</tr>`).join('')}</table>` : ''}</details>`;
    });
    h += `<div class="acts"><button class="an-btn primary" data-act="ni-save" ${ctx.busy ? 'disabled' : ''}>💾 حفظ القيم</button><span class="ni-warn" data-ni-msg role="status" aria-live="polite"></span></div></div>
      <div class="ni-main">${pagesPanel(pages, ctx.ui)}</div></div></div>`;
    return h;
  }

  /** زر «احسب الأخير»: إن كُتب ثلاثة مستويات تُحسب الرابعة = 100 − المجموع وتُعلَّم «محسوبة». يعيد رسالة خطأ أو ''. */
  function calcLast(root, subj) {
    const ins = Array.from(root.querySelectorAll('[data-ni-lvl="' + subj + '"]')), filled = ins.filter((i) => i.value.trim() !== ''), empty = ins.filter((i) => i.value.trim() === '');
    if (empty.length !== 1) return empty.length === 0 ? 'المستويات الأربعة مكتوبة بالفعل.' : 'اكتب ثلاثة مستويات أولًا ثم اضغط «احسب الأخير».';
    const vals = filled.map((i) => Number(i.value.replace(/[٪%\s]/g, '')));
    if (vals.some((v) => !isFinite(v) || v < 0 || v > 100)) return 'راجع المستويات المكتوبة: أرقام بين 0 و100.';
    const rest = Math.round((100 - vals.reduce((a, v) => a + v, 0)) * 10) / 10;
    if (rest < 0 || rest > 100) return 'مجموع الثلاثة أكبر من 100 — راجعها على الصورة.';
    empty[0].value = String(rest); empty[0].dataset.calc = '1'; empty[0].classList.add('ok', 'calc'); empty[0].title = CALC_NOTE;
    levelSums(root); return '';
  }
  /** Enter ينقل إلى الخانة الظاهرة التالية. */
  function focusNext(inp) {
    const all = Array.from(inp.ownerDocument.querySelectorAll('#ni-form [data-ni-eid]')).filter((i) => (i.checkVisibility ? i.checkVisibility() : i.offsetParent !== null));
    const k = all.indexOf(inp); const nx = all[k + 1]; if (nx) { nx.focus(); nx.select(); } else { const b = inp.ownerDocument.querySelector('[data-act="ni-save"]'); if (b) b.focus(); }
  }

  /** يقرأ خانات الإدخال ويحوّلها إلى خريطة reviews جديدة (بدون لمس مراجعات خانات لم تتغير). يعيد {reviews, errors}. */
  function collect(root, oldReviews, A) {
    const reviews = Object.assign({}, oldReviews || {}), errors = [], now = new Date().toISOString(), byId = {};
    A.register.forEach((e) => { byId[e.id] = e; });
    root.querySelectorAll('[data-ni-eid]').forEach((inp) => {
      const id = inp.dataset.niEid, e = byId[id]; if (!e) return;
      const raw = inp.value.replace(/[٪%\s]/g, '').replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/٫/g, '.').replace(/[−–]/g, '-');
      if (raw === '') { delete reviews[id]; return; }
      const v = Number(raw), lim = limits(e);
      if (!/^-?\d+(\.\d+)?$/.test(raw) || !isFinite(v) || v < lim[0] || v > lim[1]) { errors.push({ id, label: e.label, lim }); inp.classList.add('bad'); return; }
      inp.classList.remove('bad');
      const old = reviews[id];
      if (!old || old.action !== 'correct' || old.value !== v || (inp.dataset.calc === '1') !== (old.note === CALC_NOTE)) reviews[id] = { action: 'correct', value: v, baseValue: null, note: inp.dataset.calc === '1' ? CALC_NOTE : 'أُدخلت يدويًا من صورة صفحة البطاقة', at: now };
    });
    return { reviews, errors };
  }

  /** مجموع مستويات المادة وتنبيه إن لم يكن ≈ 100 (للعرض الفوري). */
  function levelSums(root) {
    const bySubj = {};
    root.querySelectorAll('[data-ni-lvl]').forEach((i) => { const s = i.dataset.niLvl; (bySubj[s] = bySubj[s] || []).push(i.value.trim()); });
    Object.keys(bySubj).forEach((s) => {
      const cell = root.querySelector('[data-ni-sum="' + s + '"]'); if (!cell) return;
      const vals = bySubj[s]; if (vals.some((v) => v === '' || !isFinite(Number(v)))) { cell.textContent = '—'; cell.className = ''; return; }
      const sum = vals.reduce((a, v) => a + Number(v), 0), ok = Math.abs(sum - 100) <= 0.5;
      cell.textContent = (Math.round(sum * 10) / 10) + (ok ? ' ✓' : ' ⚠ ≠ 100'); cell.className = ok ? 'ni-ok' : 'ni-bad';
    });
  }

  return { emptyForm, formProblem, buildCard, renderPages, wizard, entryTab, pagesPanel, collect, levelSums, calcLast, focusNext, essentialIds, limits, STAGES };
})();
if (typeof module === 'object' && module.exports) module.exports = NafsImage;
