/* ════════════════════════════════════════════════════════════
   NafsAnalysis — حسابات وتحليل «تحليل نافس» (بلا DOM، تعمل في المتصفح وNode)
   ────────────────────────────────────────────────────────────
   المُدخل: نتيجة NafsExtract (بطاقة نافس الرسمية) + مراجعات المستخدم + مدخلات المتابعة.
   المخرج: كائن تحليل واحد يُبنى منه كل شيء: اللوحة، الجداول، الرسوم، وتقريرا Word وPDF — فلا تتباين الأرقام بين أي منها.

   قواعد صارمة:
     • مصدر الأرقام الوحيد هو بطاقة نافس (الملف الرسمي). لا يُعتمد أي مصدر آخر، ولا يستبدل قيمة.
     • القيمة المفقودة تبقى null وتُكتب «غير متاح في المصدر» — لا تُحوَّل إلى صفر أبدًا.
     • كل رقم مشتق يحمل حالة (status) = أسوأ حالة بين مدخلاته (موثّق < يحتاج مراجعة < تعارض).
     • لا ادعاء دلالة إحصائية ولا سببية: كل تفسير يُصاغ «تشير البيانات إلى…» وتُصنَّف الأسباب (مؤكد/فرضية/غير قابل للتحديد).
     • المستهدفات الرسمية (من البطاقة) تُفصل تمامًا عن المستهدفات المقترحة للمدرسة (من المستخدم)، ولا تُعرض مقترحة كأنها رسمية.
     • الطلبة غير المختبرين لا يُفترض أنهم يشبهون المختبرين: يُعرض نطاق حدّي (أسوأ/أفضل حالة) لا تقدير.
   ════════════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./nafs-extract.js'));
  else root.NafsAnalysis = factory(root.NafsExtract);
})(typeof self !== 'undefined' ? self : this, function (NE) {
  'use strict';

  const SUBJECTS = NE.SUBJECTS, LEVELS = NE.LEVELS, SERIES_AR = NE.SERIES_AR, ST_AR = NE.ST_AR;
  const YEARS = NE.YEARS; // ['2023','2025','2026']
  const LATEST = YEARS[YEARS.length - 1], PREV = YEARS[YEARS.length - 2], BASE = YEARS[0];
  const NA = 'غير متاح في المصدر';
  const SEV_AR = { high: 'مرتفعة', medium: 'متوسطة', low: 'منخفضة' };
  const IMPORTANCE_AR = { high: 'مرتفعة', medium: 'متوسطة', low: 'منخفضة' };
  const INIT_STATUS = { todo: 'لم يبدأ', doing: 'قيد التنفيذ', late: 'متأخر', done: 'مكتمل' };
  const CLASS_AR = { confirmed: 'مؤكّد بالأدلة المتاحة', hypothesis: 'فرضية تحتاج إلى تحقق', unknown: 'غير قابل للتحديد من البيانات الحالية' };
  const TAG_AR = { src: 'من البطاقة', calc: 'محسوب', ana: 'تحليل', sug: 'مقترح', na: 'غير متاح' };
  const RANK = { verified: 0, review: 1, missing: 1, conflict: 2 };

  const r1 = (v) => (v == null || !isFinite(v) ? null : Math.round(v * 10) / 10);
  const r2 = (v) => (v == null || !isFinite(v) ? null : Math.round(v * 100) / 100);
  const num = (v, d = 1) => (v == null ? NA : (d === 2 ? r2(v) : r1(v)).toString());
  const signed = (v, d = 1) => (v == null ? NA : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(d === 2 ? r2(v) : r1(v)));
  const worst = (...sts) => sts.filter(Boolean).reduce((a, b) => (RANK[b] > RANK[a] ? b : a), 'verified');
  const sub = (a, b) => (a == null || b == null ? null : a - b);

  // ── تطبيق مراجعات المستخدم على سجل المؤشرات ─────────────────
  /** reviews: { [entryId]: { action:'confirm'|'correct', value?, note?, at? } } ← خريطة id → مدخل فعّال. */
  function effectiveRegister(register, reviews) {
    const map = {}; const list = [];
    (register || []).forEach((e) => {
      const rv = reviews && reviews[e.id];
      const o = Object.assign({}, e, { readValue: e.readValue != null ? e.readValue : e.value, reviewed: false, reviewNote: null });
      if (rv && rv.action === 'correct' && typeof rv.value === 'number' && isFinite(rv.value)) {
        o.value = rv.value; o.status = 'verified'; o.reviewed = true; o.reviewNote = rv.note || 'صحّح المستخدم القيمة بعد المراجعة اليدوية'; o.correctedFrom = e.value;
      } else if (rv && rv.action === 'confirm') {
        o.status = 'verified'; o.reviewed = true; o.reviewNote = rv.note || 'أكّد المستخدم القيمة بعد مراجعتها في الملف الأصلي';
      }
      map[o.id] = o; list.push(o);
    });
    return { map, list };
  }

  /** مراجعات لم يعد لها مدخل مطابق بالقيمة نفسها (بعد استبدال ملف) — تُسقط ولا تُطبَّق بصمت. */
  function staleReviews(oldReviews, newRegister) {
    const byId = {}; (newRegister || []).forEach((e) => { byId[e.id] = e; });
    const stale = [];
    Object.keys(oldReviews || {}).forEach((id) => {
      const rv = oldReviews[id], e = byId[id];
      if (!e) { stale.push({ id, reason: 'لم يعد المؤشر موجودًا في الملف الجديد' }); return; }
      if (rv.baseValue != null && e.value != null && rv.baseValue !== e.value) stale.push({ id, reason: `تغيّرت القيمة المقروءة (${rv.baseValue} ← ${e.value})` });
    });
    return stale;
  }

  /** مقارنة سجلين (قبل/بعد استبدال البطاقة): للإفصاح عن الفروق قبل الاعتماد. */
  function diffRegisters(oldReg, newReg) {
    const o = {}, n = {}; (oldReg || []).forEach((e) => { o[e.id] = e; }); (newReg || []).forEach((e) => { n[e.id] = e; });
    const changed = [], added = [], removed = [];
    Object.keys(n).forEach((id) => { if (!o[id]) added.push(id); else if (o[id].value !== n[id].value) changed.push({ id, from: o[id].value, to: n[id].value, label: n[id].label }); });
    Object.keys(o).forEach((id) => { if (!n[id]) removed.push(id); });
    return { changed, added, removed, same: !changed.length && !added.length && !removed.length };
  }

  // ── المعرفة المهنية الثابتة (مقترحات قابلة للتعديل — ليست نتائج) ──
  const KB = {
    'math|الأعداد والعمليات عليها': { intervention: 'تدريب إجرائي قصير يومي (10 دقائق) على العمليات والكسور والنسب مع صياغة قائمة بالأخطاء الشائعة وعلاجها', role: 'معلم الرياضيات بالتعاون مع منسق المادة', weeks: [2, 10], kpi: 'نسبة الإتقان في «الأعداد والعمليات» في القياس البعدي' },
    'math|الجبر': { intervention: 'وحدات علاجية مركزة على المتغيرات والمعادلات والتعبير الجبري باستخدام النماذج المحسوسة ثم المجردة، مع اختبارات قصيرة أسبوعية', role: 'معلم الرياضيات + مشرف/منسق المادة', weeks: [2, 10], kpi: 'نسبة الإتقان في «الجبر» في القياس البعدي' },
    'math|الهندسة والقياس': { intervention: 'أنشطة تطبيقية على القياس والمساحات والحجوم والتحويلات، مع ربطها بمواقف حياتية وأدوات رسم/قياس', role: 'معلم الرياضيات', weeks: [3, 10], kpi: 'نسبة الإتقان في «الهندسة والقياس» في القياس البعدي' },
    'math|البيانات والاحتمالات': { intervention: 'مهام قراءة جداول ورسوم وحساب مقاييس النزعة المركزية والاحتمال البسيط ضمن مشاريع قصيرة', role: 'معلم الرياضيات', weeks: [3, 10], kpi: 'نسبة الإتقان في «البيانات والاحتمالات» في القياس البعدي' },
    'reading|استيعاب المقروء': { intervention: 'استراتيجيات الاستيعاب الصريحة (التنبؤ، التلخيص، طرح الأسئلة، الاستنتاج) على نصوص معلوماتية وأدبية بمعدل حصة أسبوعية موثقة', role: 'معلم اللغة العربية + مسؤول مصادر التعلم', weeks: [2, 11], kpi: 'نسبة الإتقان في «استيعاب المقروء» في القياس البعدي' },
    'reading|دلالات الألفاظ': { intervention: 'برنامج مفردات أسبوعي (كلمات مستهدفة، سياق، مرادف/ضد، استخدام كتابي) وجدار كلمات وقراءة موجهة للسياق', role: 'معلم اللغة العربية', weeks: [2, 11], kpi: 'نسبة الإتقان في «دلالات الألفاظ» في القياس البعدي' },
    'science|علوم الحياة': { intervention: 'الحفاظ على ممارسات المجال الأقوى وتوثيقها ونقلها (مهام استقصائية، نماذج وصور)، ودمجها كمثال لمعلمي المجالات الأخرى', role: 'معلم العلوم', weeks: [4, 12], kpi: 'بقاء نسبة الإتقان في «علوم الحياة» عند مستواها أو أعلى' },
    'science|علم الأرض والفلك': { intervention: 'أنشطة نمذجة وخرائط ومحاكاة للظواهر الأرضية والفلكية وربطها بالقراءة العلمية', role: 'معلم العلوم', weeks: [4, 12], kpi: 'نسبة الإتقان في «علم الأرض والفلك» في القياس البعدي' },
    'science|العلوم الفيزيائية والكيميائية': { intervention: 'تجارب عملية مبسطة وحل مسائل كمية قصيرة، مع تقوية مفاهيم المادة والطاقة والحركة', role: 'معلم العلوم + محضّر المختبر', weeks: [3, 11], kpi: 'نسبة الإتقان في «العلوم الفيزيائية والكيميائية» في القياس البعدي' },
  };
  const SUBJECT_STEPS = {
    math: ['تحليل أخطاء الطلبة في الرياضيات على مستوى المجال الفرعي من تقويمات المدرسة الداخلية (وليس من بطاقة نافس).', 'تقسيم الطلبة إلى مجموعات حسب المستوى، وتخصيص زمن علاجي أسبوعي للمجموعات الأضعف.', 'اعتماد اختبار قصير أسبوعي بنمط أسئلة نافس لقياس التقدم.', 'مراجعة توزيع الحصص والتسلسل التعليمي للوحدات الأضعف.'],
    reading: ['إجراء تشخيص قصير للطلاقة القرائية والمفردات لطلبة المستويين «منخفض» و«منخفض جدًا».', 'تفعيل القراءة الموجهة اليومية وربطها بمواد أخرى (القراءة عبر المنهج).', 'برنامج مفردات أسبوعي واختبار استيعاب قصير كل أسبوعين.', 'متابعة أثر البرنامج بقياس قبلي وبعدي.'],
    science: ['الحفاظ على المستوى الحالي وتوثيق الممارسات الناجحة في المجال الأقوى.', 'تركيز دعم إضافي على المجال الفرعي الأقل بين المجالات الثلاثة.', 'ربط التجارب العملية بأسئلة بنمط نافس.', 'مراقبة الاتجاه (تراجع طفيف عن 2025) وعدم افتراض أنه ثابت أو مؤقت.'],
  };

  function latestOf(trend) { return trend ? trend[LATEST] : null; }

  /** البناء الرئيسي. input: { card, ref, cross, reviews, proposed, importance, followups, initiatives, now } */
  function build(input) {
    const card = input.card, ref = input.ref || null;
    if (!card || !card.ok) return { ok: false, reason: 'NO_CARD' };
    const reviews = input.reviews || {};
    const eff = effectiveRegister(card.register, reviews);
    const E = eff.map;
    const get = (id) => E[id] || null;
    const val = (id) => { const e = get(id); return e && e.status !== 'missing' && typeof e.value === 'number' ? e.value : null; };
    const st = (id) => { const e = get(id); return e ? e.status : 'missing'; };
    const srcOf = (...ids) => ({ ids, status: worst(...ids.map(st)) });
    const refById = ref && ref.ok ? ref : null;

    // ── المدرسة والمشاركة ────────────────────────────────────
    const S = card.school || {};
    const enrolled = S.enrolled && typeof S.enrolled.value === 'number' ? S.enrolled.value : null;
    const tested = S.tested && typeof S.tested.value === 'number' ? S.tested.value : null;
    const participation = { enrolled, tested, untested: null, rate: null, untestedRate: null, valid: false, note: '' };
    if (enrolled != null && tested != null && enrolled > 0 && tested >= 0 && tested <= enrolled) {
      participation.untested = enrolled - tested;
      participation.rate = r1(tested / enrolled * 100);
      participation.untestedRate = r1(participation.untested / enrolled * 100);
      participation.valid = true;
      participation.note = 'نسبة المشاركة = عدد المختبرين ÷ عدد المسجلين × 100. لا يُفترض أن الطلبة غير المختبرين يشبهون المختبرين، ولذلك تُعرض نتائج المواد كنتائج «للمختبرين فقط» مع نطاق حدّي عند الحاجة.';
    } else {
      participation.note = 'تعذر حساب المشاركة: عدد المسجلين أو المختبرين غير متاح أو غير منطقي (المختبرون أكثر من المسجلين).';
    }
    const bounds = (p) => {
      if (p == null || !participation.valid) return null;
      const lo = p * tested / enrolled; // لو لم يجتز أي من غير المختبرين
      return { low: r1(lo), high: r1(lo + participation.untestedRate), note: 'نطاق حدّي: الحد الأدنى بافتراض أن أحدًا من غير المختبرين لم يبلغ الإتقان، والأعلى بافتراض أنهم جميعًا بلغوه. ليس تقديرًا للنتيجة الفعلية.' };
    };

    // ── النتيجة العامة (المجالات الثلاثة معًا) ─────────────────
    const ovCard = card.overall || {};
    const overall = { prof: {}, change: {}, status: worst(...YEARS.map((y) => st('overall.prof.school.' + y))), domains: ovCard.domains || 3, label: ovCard.label || 'المجالات الثلاثة معًا' };
    YEARS.forEach((y) => { overall.prof[y] = val('overall.prof.school.' + y); });
    overall.change.d2526 = r1(sub(overall.prof[LATEST], overall.prof[PREV]));
    overall.change.d2326 = r1(sub(overall.prof[LATEST], overall.prof[BASE]));
    overall.bounds = bounds(overall.prof[LATEST]);

    // ── المواد ───────────────────────────────────────────────
    const checks = [];
    const subjects = SUBJECTS.map((sj) => {
      const id = sj.id;
      const m = { id, ar: sj.ar, icon: sj.icon, page: (card.subjects[id] && card.subjects[id].page) || null, present: !!card.subjects[id] };
      if (!m.present) { m.missing = true; return m; }
      const series = {};
      ['school', 'admin', 'kingdom'].forEach((s) => {
        series[s] = { prof: {}, avg: {} };
        YEARS.forEach((y) => { series[s].prof[y] = val(`${id}.prof.${s}.${y}`); series[s].avg[y] = val(`${id}.avg.${s}.${y}`); });
      });
      m.series = series;
      m.status = worst(...['school', 'admin', 'kingdom'].flatMap((s) => YEARS.flatMap((y) => [st(`${id}.prof.${s}.${y}`), st(`${id}.avg.${s}.${y}`)])));
      // الاتجاه
      const trend = (s, k) => {
        const t = series[s][k], dec = k === 'avg' ? 2 : 1, rr = k === 'avg' ? r2 : r1;
        const d = (a, b) => rr(sub(t[a], t[b]));
        const rel = (a, b) => (t[a] != null && t[b] != null && t[b] !== 0 ? r1((t[a] - t[b]) / t[b] * 100) : null);
        return { d2325: d(PREV, BASE), d2526: d(LATEST, PREV), d2326: d(LATEST, BASE), rel2526: rel(LATEST, PREV), rel2326: rel(LATEST, BASE), dec };
      };
      m.trend = { prof: { school: trend('school', 'prof'), admin: trend('admin', 'prof'), kingdom: trend('kingdom', 'prof') }, avg: { school: trend('school', 'avg'), admin: trend('admin', 'avg'), kingdom: trend('kingdom', 'avg') } };
      // فوارق 2026 عن المرجعيات
      const cur = series.school.prof[LATEST], curAvg = series.school.avg[LATEST];
      m.current = { prof: cur, avg: curAvg };
      m.vs = {
        profAdmin: r1(sub(cur, series.admin.prof[LATEST])), profKingdom: r1(sub(cur, series.kingdom.prof[LATEST])),
        avgAdmin: r2(sub(curAvg, series.admin.avg[LATEST])), avgKingdom: r2(sub(curAvg, series.kingdom.avg[LATEST])),
      };
      // الهدف الرسمي
      const tg = {};
      ['2023', '2026', '2030'].forEach((y) => { tg[y] = { value: val(`${id}.tgt.${y}`), status: st(`${id}.tgt.${y}`) }; });
      m.targets = tg;
      const t26 = tg['2026'].value;
      m.targetGap = { year: '2026', target: t26, current: cur, gapPp: t26 != null && cur != null ? r1(t26 - cur) : null, met: t26 != null && cur != null ? cur >= t26 : null, status: worst(tg['2026'].status, st(`${id}.prof.school.${LATEST}`)) };
      // التغير المعلن في البطاقة مقابل المحسوب
      const chgP = val(`${id}.chg.prof`), chgA = val(`${id}.chg.avg`);
      m.reportedChange = { prof: chgP, avg: chgA };
      if (chgP != null && m.trend.prof.school.d2526 != null) checks.push({ id: `${id}.chg.prof`, ok: Math.abs(chgP - m.trend.prof.school.d2526) <= 0.15, text: `${sj.ar}: التغير المعلن في نسبة الإتقان (${signed(chgP)}) مقابل المحسوب من قيمتي ${PREV} و${LATEST} (${signed(m.trend.prof.school.d2526)})` });
      if (chgA != null && m.trend.avg.school.d2526 != null) checks.push({ id: `${id}.chg.avg`, ok: Math.abs(chgA - m.trend.avg.school.d2526) <= 0.02, text: `${sj.ar}: التغير المعلن في متوسط الدرجة (${signed(chgA, 2)}) مقابل المحسوب (${signed(m.trend.avg.school.d2526, 2)})` });
      // المستويات
      const pcts = {}; LEVELS.forEach((l) => { pcts[l.id] = val(`${id}.lvl.${l.id}`); });
      const haveAll = LEVELS.every((l) => pcts[l.id] != null);
      const sum = haveAll ? LEVELS.reduce((a, l) => a + pcts[l.id], 0) : null;
      const lv = { pcts, sum: r1(sum), status: worst(...LEVELS.map((l) => st(`${id}.lvl.${l.id}`))), counts: null, refCounts: null, countsMatchRef: null };
      if (haveAll && participation.valid) {
        // توزيع بأكبر باقٍ ليبقى المجموع = عدد المختبرين (تقديري لأن النسب مقرّبة)
        const raw = LEVELS.map((l) => pcts[l.id] * tested / 100), fl = raw.map(Math.floor);
        let left = tested - fl.reduce((a, b) => a + b, 0);
        raw.map((x, i) => ({ i, f: x - Math.floor(x) })).sort((a, b) => b.f - a.f).forEach((o) => { if (left > 0) { fl[o.i]++; left--; } });
        lv.counts = {}; LEVELS.forEach((l, i) => { lv.counts[l.id] = fl[i]; });
        lv.countsNote = 'أعداد تقديرية = النسبة × عدد المختبرين (' + tested + ')، مقرّبة لأعداد صحيحة ومجموعها يساوي عدد المختبرين؛ النسب المنشورة مقرّبة فقد تختلف الأعداد الفعلية بطالب واحد.';
      }
      const rf = refById && refById.subjects && refById.subjects[id];
      if (rf && rf.levels && rf.levels.length === 4 && rf.levels.every((x) => typeof x.count === 'number')) {
        lv.refCounts = {}; LEVELS.forEach((l, i) => { lv.refCounts[l.id] = rf.levels[i].count; });
        if (lv.counts) lv.countsMatchRef = LEVELS.every((l) => Math.abs(lv.counts[l.id] - lv.refCounts[l.id]) <= 1);
      }
      lv.lowShare = haveAll ? r1(pcts.low + pcts.veryLow) : null;
      lv.profFromLevels = haveAll ? r1(pcts.high + pcts.medium) : null;
      m.levels = lv;
      if (haveAll) checks.push({ id: `${id}.lvl.sum`, ok: Math.abs(sum - 100) <= 0.5, text: `${sj.ar}: مجموع نسب المستويات الأربعة = ${r1(sum)}%` });
      if (haveAll && cur != null) checks.push({ id: `${id}.lvl.prof`, ok: Math.abs((pcts.high + pcts.medium) - cur) <= 0.5, text: `${sj.ar}: (مرتفع + متوسط) = ${r1(pcts.high + pcts.medium)}% مقابل نسبة الإتقان المعلنة ${num(cur)}%` });
      // كم طالبًا يلزم لبلوغ مستهدف 2026 (على افتراض ثبات عدد المختبرين)
      m.studentsToTarget = (m.targetGap.gapPp != null && m.targetGap.gapPp > 0 && participation.valid) ? Math.ceil(m.targetGap.gapPp * tested / 100) : (m.targetGap.gapPp != null && m.targetGap.gapPp <= 0 ? 0 : null);
      m.bounds = bounds(cur);
      // المجالات الفرعية
      const cardSubs = card.subjects[id] && Array.isArray(card.subjects[id].subNames) && card.subjects[id].subNames.length ? card.subjects[id].subNames : sj.subs; // أسماء المجالات الفرعية كما وردت في البطاقة (تختلف بين الصفوف)
      m.subs = cardSubs.map((name) => {
        const g = (s) => val(`${id}.sub.${name}.${s}`);
        const o = { name, school: g('school'), admin: g('admin'), kingdom: g('kingdom'), status: worst(st(`${id}.sub.${name}.school`), st(`${id}.sub.${name}.admin`), st(`${id}.sub.${name}.kingdom`)) };
        o.gapAdmin = r1(sub(o.school, o.admin)); o.gapKingdom = r1(sub(o.school, o.kingdom));
        const hi = o.admin != null && o.kingdom != null ? Math.max(o.admin, o.kingdom) : (o.admin != null ? o.admin : o.kingdom);
        o.gapBench = r1(sub(o.school, hi)); // الفجوة عن المرجع الأعلى (الأقسى)
        const step = (refById && refById.methodology && refById.methodology.interimStepPp) || 8;
        o.interim = o.school != null ? r1(Math.min(100, o.school + step)) : null; // هدف مرحلي مقترح (ليس رسميًا)
        o.interimStep = step;
        const rs = rf && rf.subs && Object.keys(rf.subs).find((k) => NE.key(k) === NE.key(name));
        o.refInterim = rs ? rf.subs[rs].interim : null;
        o.refSchool = rs ? rf.subs[rs].school : null;
        return o;
      });
      const withVal = m.subs.filter((x) => x.school != null).sort((a, b) => a.school - b.school);
      m.weakestSub = withVal.length ? withVal[0].name : null; m.strongestSub = withVal.length ? withVal[withVal.length - 1].name : null;
      return m;
    });
    const SJ = {}; subjects.forEach((s) => { SJ[s.id] = s; });

    // ── مصفوفة الأولويات (قاعدة معلنة) ────────────────────────
    const sc = (cond) => cond;
    const priority = [];
    subjects.filter((s) => s.present).forEach((s) => {
      s.subs.forEach((o) => {
        const comp = [];
        const a = o.school == null ? null : o.school < 40 ? 3 : o.school < 50 ? 2 : o.school < 60 ? 1 : 0;
        const b = o.gapBench == null ? null : o.gapBench <= -3 ? 3 : o.gapBench <= -1 ? 2 : o.gapBench < 1 ? 1 : 0;
        const tr = s.trend.prof.school.d2526;
        const c = tr == null ? null : tr <= -10 ? 2 : tr < 0 ? 1 : 0;
        const ls = s.levels.lowShare;
        const d = ls == null ? null : ls >= 60 ? 2 : ls >= 40 ? 1 : 0;
        const gp = s.targetGap.gapPp;
        const e = gp == null ? null : gp > 10 ? 2 : gp > 0 ? 1 : 0;
        const parts = [a, b, c, d, e];
        const complete = parts.every((x) => x != null);
        const score = parts.reduce((x, y) => x + (y || 0), 0);
        const sev = !complete ? null : score >= 9 ? 'high' : score >= 6 ? 'medium' : 'low';
        const kb = KB[s.id + '|' + o.name] || {};
        const impKey = s.id + '|' + o.name;
        const imp = (input.importance && input.importance[impKey]) || null;
        const evidence = [];
        if (o.school != null) evidence.push(`نسبة الإتقان في المجال الفرعي ${num(o.school)}%`);
        if (o.admin != null) evidence.push(`إدارة التعليم ${num(o.admin)}%`);
        if (o.kingdom != null) evidence.push(`المملكة ${num(o.kingdom)}%`);
        if (tr != null) evidence.push(`تغير نسبة إتقان المادة ${signed(tr)} نقطة مئوية (${PREV}←${LATEST})`);
        if (ls != null) evidence.push(`نسبة المستويين «منخفض» و«منخفض جدًا» في المادة ${num(ls)}%`);
        priority.push({
          key: impKey, subject: s.id, subjectAr: s.ar, subdomain: o.name, current: o.school, admin: o.admin, kingdom: o.kingdom,
          benchmarkText: `إدارة التعليم ${num(o.admin)}% — المملكة ${num(o.kingdom)}%`, gapBench: o.gapBench, gapAdmin: o.gapAdmin, gapKingdom: o.gapKingdom,
          components: { level: a, benchmark: b, trend: c, lowShare: d, targetGap: e }, score: complete ? score : null, complete, severity: sev, severityAr: sev ? SEV_AR[sev] : 'يحتاج إلى مراجعة المدخلات',
          importance: imp, importanceAr: imp ? IMPORTANCE_AR[imp] : 'يحدده فريق المدرسة',
          intervention: kb.intervention || 'يحدده فريق المدرسة', timeline: kb.weeks ? `الأسابيع ${kb.weeks[0]}–${kb.weeks[1]}` : 'يحدده فريق المدرسة', weeks: kb.weeks || null,
          role: kb.role || 'يحدده فريق المدرسة', evidence: evidence.join(' — '), kpi: kb.kpi || 'يحدده فريق المدرسة', interim: o.interim, status: worst(o.status, s.status),
        });
      });
    });
    const impRank = { high: 2, medium: 1, low: 0 };
    priority.sort((x, y) => ((y.score == null ? -1 : y.score) - (x.score == null ? -1 : x.score)) || ((impRank[y.importance] == null ? -1 : impRank[y.importance]) - (impRank[x.importance] == null ? -1 : impRank[x.importance])) || ((x.current == null ? 999 : x.current) - (y.current == null ? 999 : y.current)));
    priority.forEach((p, i) => { p.rank = i + 1; });
    const rule = {
      title: 'قاعدة الترتيب',
      text: 'تُحتسب درجة الشدة لكل مجال فرعي من خمسة مكوّنات تُجمع (الحد الأقصى 12): ① مستوى إتقان المجال الفرعي (أقل من 40% = 3، 40–<50 = 2، 50–<60 = 1، غير ذلك 0) ② الفجوة عن المرجع الأعلى بين إدارة التعليم والمملكة (−3 فأقل = 3، −1 فأقل = 2، ضمن ±1 = 1، فوق ذلك 0) ③ اتجاه إتقان المادة بين ' + PREV + ' و' + LATEST + ' (−10 نقاط فأقل = 2، أي انخفاض = 1، غير ذلك 0) ④ نسبة المستويين «منخفض» و«منخفض جدًا» في المادة (60% فأكثر = 2، 40% فأكثر = 1) ⑤ الفجوة عن مستهدف ' + LATEST + ' الرسمي للمادة (أكثر من 10 نقاط = 2، أي فجوة = 1). الشدة: 9 فأكثر مرتفعة، 6–8 متوسطة، أقل من ذلك منخفضة. عند التساوي يُقدَّم ما حدّد فريق المدرسة أهميته أعلى، ثم الأقل إتقانًا. «الأهمية/الأثر» تُترك لتقدير فريق المدرسة ولا تُحتسب تلقائيًا لأن البطاقة لا تتضمن ما يسمح بتقديرها.',
    };

    // ── التفسيرات والحدود لكل مادة ────────────────────────────
    subjects.filter((s) => s.present).forEach((s) => {
      const lines = [];
      const cur = s.current.prof, t = s.trend.prof.school;
      if (cur != null) lines.push(`تشير البيانات إلى أن نسبة الطلبة المختبرين الذين بلغوا حد الإتقان في ${s.ar} هي ${num(cur)}% في ${LATEST}` + (t.d2526 != null ? `، بتغير قدره ${signed(t.d2526)} نقطة مئوية عن ${PREV}` : '') + (t.d2326 != null ? ` و${signed(t.d2326)} نقطة مئوية عن ${BASE}` : '') + '.');
      if (s.vs.profAdmin != null && s.vs.profKingdom != null) lines.push(`مقارنةً بالمرجعيات: ${signed(s.vs.profAdmin)} نقطة عن إدارة التعليم و${signed(s.vs.profKingdom)} نقطة عن المملكة في نسبة الإتقان` + (s.vs.avgAdmin != null ? `، و${signed(s.vs.avgAdmin, 2)} و${signed(s.vs.avgKingdom, 2)} درجة في متوسط الدرجة.` : '.'));
      if (s.targetGap.gapPp != null) lines.push(s.targetGap.met ? `نسبة الإتقان تتجاوز المستهدف الرسمي لعام ${LATEST} (${num(s.targetGap.target)}%) بمقدار ${num(-s.targetGap.gapPp)} نقطة مئوية.` : `الفجوة عن المستهدف الرسمي لعام ${LATEST} (${num(s.targetGap.target)}%) تبلغ ${num(s.targetGap.gapPp)} نقطة مئوية` + (s.studentsToTarget != null ? `، أي ما يقارب ${s.studentsToTarget} طالبًا إضافيًا من المختبرين (بافتراض ثبات عددهم) لبلوغه.` : '.'));
      if (s.levels.lowShare != null) lines.push(`يقع ${num(s.levels.lowShare)}% من المختبرين في المستويين «منخفض» و«منخفض جدًا»` + (s.levels.counts ? ` (تقديريًا ${s.levels.counts.low + s.levels.counts.veryLow} طالبًا)` : '') + '.');
      if (s.weakestSub) { const w = s.subs.find((x) => x.name === s.weakestSub); lines.push(`أدنى المجالات الفرعية إتقانًا في المدرسة: «${w.name}» (${num(w.school)}%)` + (s.subs.length > 1 ? `، وأعلاها «${s.strongestSub}».` : '.')); }
      s.interpretation = lines;
      s.steps = SUBJECT_STEPS[s.id] || [];
      s.limits = [
        'النتائج خاصة بالطلبة المختبرين فقط' + (participation.valid ? ` (${participation.tested} من ${participation.enrolled}، مشاركة ${num(participation.rate)}%)` : '') + '.',
        'كل عام يمثل فوجًا مختلفًا من الطلبة؛ المقارنة بين الأعوام مقارنة بين أفواج لا تتبّع لنفس الطلبة.',
        'لا تتضمن البطاقة هامش خطأ أو دلالة إحصائية، لذلك لا يُحكم بأن أي تغير «جوهري» أو «غير جوهري».',
        'لا تتضمن البطاقة نتائج عام 2024.',
        'المجالات الفرعية متاحة لعام ' + LATEST + ' فقط، فلا يُعرض لها اتجاه تاريخي.',
      ];
    });

    // ── الفرضيات وتصنيفها ─────────────────────────────────────
    const hyp = [];
    const H = (cls, title, evidence, verify, tag) => hyp.push({ cls, clsAr: CLASS_AR[cls], title, evidence, verify: verify || '', tag: tag || (cls === 'confirmed' ? 'calc' : 'ana') });
    subjects.filter((s) => s.present).forEach((s) => {
      const t = s.trend.prof.school.d2526;
      if (t != null && t < 0) H('confirmed', `تراجعت نسبة الإتقان في ${s.ar} بين ${PREV} و${LATEST}`, `من ${num(s.series.school.prof[PREV])}% إلى ${num(s.series.school.prof[LATEST])}% (${signed(t)} نقطة مئوية)؛ يوافق التغير المعلن في البطاقة${s.reportedChange.prof != null ? ' (' + signed(s.reportedChange.prof) + ')' : ''}.`, '', 'calc');
      if (s.targetGap.met === true) H('confirmed', `${s.ar}: النتيجة تتجاوز المستهدف الرسمي ${LATEST}`, `${num(s.current.prof)}% مقابل مستهدف ${num(s.targetGap.target)}%.`, '', 'calc');
      if (s.targetGap.met === false) H('confirmed', `${s.ar}: النتيجة دون المستهدف الرسمي ${LATEST}`, `${num(s.current.prof)}% مقابل مستهدف ${num(s.targetGap.target)}% (فجوة ${num(s.targetGap.gapPp)} نقطة مئوية).`, '', 'calc');
    });
    const cmp = subjects.filter((s) => s.present && s.vs.profAdmin != null && s.vs.profKingdom != null);
    cmp.forEach((s) => { if (s.vs.profAdmin > 0 && s.vs.profKingdom > 0) H('confirmed', `${s.ar}: أداء المدرسة أعلى من إدارة التعليم والمملكة في نسبة الإتقان ${LATEST}`, `${signed(s.vs.profAdmin)} نقطة عن الإدارة و${signed(s.vs.profKingdom)} عن المملكة.`, '', 'calc'); });
    subjects.filter((s) => s.present).forEach((s) => {
      const below = s.subs.filter((x) => x.school != null && x.admin != null && x.kingdom != null && x.school < x.admin && x.school < x.kingdom);
      below.forEach((x) => H('confirmed', `${s.ar}: «${x.name}» أدنى من إدارة التعليم والمملكة معًا`, `${num(x.school)}% مقابل ${num(x.admin)}% للإدارة و${num(x.kingdom)}% للمملكة.`, '', 'calc'));
    });
    if (SJ.reading && SJ.reading.present && SJ.reading.levels.lowShare != null) H('hypothesis', 'ارتفاع نسبة «منخفض جدًا» في القراءة قد يعكس ضعفًا في الطلاقة القرائية أو المفردات لدى فئة محددة من الطلبة', `المستوى «منخفض جدًا» ${num(SJ.reading.levels.pcts.veryLow)}% من المختبرين.`, 'اختبار طلاقة قصير ومقياس مفردات للطلبة في هذا المستوى، ومطابقة أسمائهم بسجل المدرسة وتقويماتها الداخلية.');
    if (SJ.math && SJ.math.present) H('hypothesis', 'ضعف الجبر قد يرتبط بالانتقال من الحساب الإجرائي إلى التعامل مع المتغيرات والتعبيرات الجبرية', 'الجبر أدنى من المرجعين، بينما الهندسة والبيانات أعلى منهما.', 'تحليل أخطاء عينة من أوراق الطلبة في وحدات الجبر، ومراجعة الزمن المخصص لها في الخطة الفصلية.');
    H('hypothesis', 'اختلاف تركيبة الفوج بين الأعوام قد يفسر جزءًا من التغير', 'كل عام مرحلة/صف فوجه مختلف؛ والبطاقة لا تتبّع الطلبة أنفسهم.', 'مقارنة نتائج هذا الفوج في تقويمات المدرسة السابقة (الصفين الأول والثاني المتوسط) بنتائج الفوج السابق.');
    if (participation.valid && participation.untested > 0) H('hypothesis', 'غياب ' + participation.untested + ' طالبًا عن الاختبار قد يؤثر في النتائج المعلنة بقدر لا يمكن تحديده من البطاقة', `المشاركة ${num(participation.rate)}%؛ النطاق الحدّي لنسبة إتقان ${overall.prof[LATEST] != null ? 'المجالات الثلاثة' : 'المادة'} موضح في قسم المشاركة.`, 'مراجعة تحصيل الطلبة غير المختبرين في تقويمات المدرسة الداخلية وأسباب غيابهم.');
    H('unknown', `سبب التراجع بين ${PREV} و${LATEST} (طرائق التدريس، تغير المعلمين، المنهج، جاهزية الاختبار…)`, 'البطاقة تعرض نتائج مجمّعة فقط ولا تتضمن بيانات عن العوامل المدرسية.', 'لا يمكن تحديده من البيانات الحالية؛ يحتاج بيانات داخلية من المدرسة (سجلات المعلمين، الزيارات الصفية، تقويمات الفصل).');
    H('unknown', 'أثر أي تدخلات سابقة في النتائج', 'لا تحتوي البطاقة على معلومات عن تدخلات المدرسة السابقة.', 'يتطلب توثيق التدخلات السابقة وتواريخها.');
    H('unknown', 'الدلالة الإحصائية للتغيرات بين الأعوام', 'لا تتضمن البطاقة أخطاء معيارية أو أعداد المختبرين في الأعوام السابقة.', 'غير ممكن من البطاقة؛ لذلك لا تُوصف أي تغيرات بأنها «جوهرية».');
    H('unknown', 'نتائج عام 2024', 'لا يوجد عام 2024 في البطاقة (2023 و2025 و' + LATEST + ' فقط).', 'يتطلب مصدرًا إضافيًا.');

    // ── الخطط ────────────────────────────────────────────────
    const stateInit = input.initiatives || {};
    const mkInit = (o) => Object.assign({ owner: '', support: '', status: 'todo', statusAr: INIT_STATUS.todo, note: '', tag: 'sug' }, o, stateInit[o.id] ? { status: stateInit[o.id].status || 'todo', statusAr: INIT_STATUS[stateInit[o.id].status] || INIT_STATUS.todo, note: stateInit[o.id].note || '', ownerOverride: stateInit[o.id].owner || '' } : {});
    const subjectPlans = subjects.filter((s) => s.present).map((s) => {
      const pri = priority.filter((p) => p.subject === s.id);
      const items = [];
      items.push(mkInit({ id: `${s.id}-1`, title: `تشخيص مستوى الطلبة في ${s.ar}`, description: `تحليل أخطاء الطلبة وتحديد مجموعات الدعم اعتمادًا على سجلات المدرسة الداخلية والمجال الفرعي الأضعف («${s.weakestSub || NA}»).`, subdomain: 'جميع المجالات الفرعية', owner: 'معلم المادة ومنسقها', startWeek: 1, endWeek: 2, kpi: 'قائمة مجموعات الدعم المعتمدة', baseline: null, target: null, evidence: 'محضر التشخيص وقوائم المجموعات', risk: 'ضعف توفر بيانات الطلبة الفردية' }));
      pri.forEach((p, k) => items.push(mkInit({ id: `${s.id}-${k + 2}`, title: `تدخل: ${p.subdomain}`, description: p.intervention, subdomain: p.subdomain, owner: p.role, startWeek: p.weeks ? p.weeks[0] : null, endWeek: p.weeks ? p.weeks[1] : null, kpi: p.kpi, baseline: p.current, target: p.interim, evidence: 'اختبارات قصيرة وعينات أعمال الطلبة', risk: 'التزام الطلبة بالحضور وضيق زمن الحصة', severity: p.severity })));
      if (s.levels.counts) items.push(mkInit({ id: `${s.id}-${pri.length + 2}`, title: `دعم الطلبة في مستوى «منخفض» في ${s.ar}`, description: `مجموعات دعم صغيرة لنحو ${s.levels.counts.low} طالبًا (تقديري) في مستوى «منخفض» لأنهم الأقرب إلى حد الإتقان، ومتابعة فردية للمستوى «منخفض جدًا» (${s.levels.counts.veryLow} تقديريًا).`, subdomain: 'جميع المجالات الفرعية', owner: 'معلم المادة + مرشد الطلاب', startWeek: 3, endWeek: 11, kpi: 'انتقال طلبة من «منخفض» إلى «متوسط» في القياس البعدي', baseline: s.levels.pcts.low, target: null, evidence: 'قوائم المجموعات ونتائج القياسين القبلي والبعدي', risk: 'تفاوت جاهزية الطلبة' }));
      return { subject: s.id, ar: s.ar, icon: s.icon, goal: s.targetGap.gapPp != null && !s.targetGap.met ? `رفع نسبة الإتقان من ${num(s.current.prof)}% نحو المستهدف الرسمي ${num(s.targetGap.target)}% (هدف مدرسة مقترح يحدده الفريق)` : `الحفاظ على نسبة الإتقان (${num(s.current.prof)}%) وتحسينها`, items, steps: s.steps };
    });
    const lowAll = subjects.filter((s) => s.present && s.levels.counts).map((s) => s.levels.counts.low + s.levels.counts.veryLow);
    const integrated = [
      mkInit({ id: 'S1', title: 'فريق بيانات نافس بالمدرسة', description: 'تشكيل فريق يحلل نتائج نافس ويربطها بسجلات المدرسة الداخلية ويرفع تقريرًا شهريًا لقائد المدرسة.', owner: 'قائد المدرسة / وكيل الشؤون التعليمية', startWeek: 1, endWeek: 12, kpi: 'عدد اجتماعات الفريق وتقاريره الموثقة', baseline: null, target: 12, evidence: 'محاضر الاجتماعات', risk: 'تعدد المهام' }),
      mkInit({ id: 'S2', title: 'تطوير مهني للمعلمين على المجالات الفرعية الأعلى أولوية', description: 'ورش وزيارات تبادلية تركز على: ' + priority.filter((p) => p.severity === 'high').map((p) => p.subdomain).slice(0, 4).join('، ') + '.', owner: 'وكيل الشؤون التعليمية + المشرف التربوي', startWeek: 2, endWeek: 10, kpi: 'عدد الزيارات التبادلية والورش المنفذة', baseline: null, target: null, evidence: 'سجلات الزيارات والحضور', risk: 'ضيق الجدول' }),
      mkInit({ id: 'S3', title: 'مسار دعم متدرج للطلبة في مستويي «منخفض» و«منخفض جدًا»', description: 'مجموعات دعم أسبوعية' + (lowAll.length ? ` (إجمالي المقاعد المقدّرة عبر المواد الثلاث: ${lowAll.reduce((a, b) => a + b, 0)} مقعدًا لا طالبًا فريدًا)` : '') + ' مع قوائم متابعة فردية.', owner: 'مرشد الطلاب + معلمو المواد', startWeek: 3, endWeek: 11, kpi: 'نسبة طلبة المجموعات الذين تحسن مستواهم في القياس البعدي', baseline: null, target: null, evidence: 'قوائم المجموعات ونتائج القياسات', risk: 'تفاوت الحضور' }),
      mkInit({ id: 'S4', title: 'القراءة عبر المنهج', description: 'دمج نصوص قرائية موجهة في العلوم والرياضيات لدعم مهارات الاستيعاب والمفردات.', owner: 'معلمو اللغة العربية + معلمو العلوم والرياضيات', startWeek: 3, endWeek: 11, kpi: 'عدد الدروس المدمجة فيها نصوص موجهة', baseline: null, target: null, evidence: 'خطط الدروس', risk: 'الالتزام بالتطبيق' }),
      mkInit({ id: 'S5', title: 'رفع المشاركة والجاهزية للاختبار', description: participation.valid ? `بلغت المشاركة ${num(participation.rate)}% (غياب ${participation.untested} طالبًا). تحديد أسباب الغياب والتأكد من حضور جميع الطلبة المسجلين يوم الاختبار.` : 'التأكد من حضور جميع الطلبة المسجلين يوم الاختبار.', owner: 'وكيل شؤون الطلاب', startWeek: 1, endWeek: 12, kpi: 'نسبة المشاركة المستهدفة', baseline: participation.rate, target: participation.valid ? Math.min(100, Math.max(95, Math.ceil(participation.rate))) : null, evidence: 'كشوف الحضور يوم الاختبار', risk: 'غياب لأسباب خارجة عن المدرسة' }),
      mkInit({ id: 'S6', title: 'لوحة المتابعة والقياسان القبلي والبعدي', description: 'قياس قبلي في الأسبوع 1–2 وبعدي في الأسبوع 11–12 بنمط أسئلة نافس، وتحديث لوحة المتابعة شهريًا.', owner: 'منسق الجودة/التقويم', startWeek: 1, endWeek: 12, kpi: 'اكتمال القياسين وتحديث اللوحة', baseline: null, target: null, evidence: 'نتائج القياسين', risk: 'اختلاف صعوبة الاختبارين' }),
    ];
    const W = (n, focus, tasks, deliver, owner) => ({ week: n, focus, tasks, deliverable: deliver, owner });
    const roadmap = [
      W(1, 'التشخيص', 'مراجعة بطاقة نافس مع الفريق، تشخيص أخطاء الطلبة، تحديد مجموعات الدعم، قياس قبلي', 'تقرير التشخيص وقوائم المجموعات', 'فريق بيانات نافس'),
      W(2, 'تحديد المستهدفات والمسؤوليات', 'اعتماد مستهدفات المدرسة المقترحة (غير الرسمية) وتوزيع المسؤوليات والمؤشرات', 'وثيقة المستهدفات والمسؤوليات', 'قائد المدرسة'),
      W(3, 'إطلاق تدخلات الرياضيات', 'بدء وحدات الجبر والأعداد والهندسة والبيانات العلاجية ومجموعات الدعم', 'جدول الحصص العلاجية', 'معلمو الرياضيات'),
      W(4, 'إطلاق تدخلات القراءة والعلوم', 'بدء برنامج المفردات والاستيعاب وأنشطة العلوم الأقل أداءً', 'جدول البرامج', 'معلمو العربية والعلوم'),
      W(5, 'التطوير المهني (الدورة الأولى)', 'ورشة تحليل الأخطاء وطرائق التدريس الموجهة', 'محضر الورشة وحضورها', 'وكيل الشؤون التعليمية'),
      W(6, 'القياس التكويني الأول', 'اختبار قصير بنمط نافس ومقارنة بالقياس القبلي', 'تقرير القياس الأول', 'منسق الجودة/التقويم'),
      W(7, 'تعديل المجموعات والخطة', 'إعادة توزيع الطلبة على المجموعات وتعديل التدخلات', 'قوائم محدّثة', 'فريق بيانات نافس'),
      W(8, 'زيارات تبادلية', 'زيارات صفية تبادلية وتغذية راجعة', 'نماذج الزيارات', 'المعلمون والمشرف التربوي'),
      W(9, 'القياس التكويني الثاني', 'قياس ثانٍ ومراجعة الاتجاه', 'تقرير القياس الثاني', 'منسق الجودة/التقويم'),
      W(10, 'تكثيف الدعم', 'تكثيف المجموعات الأقرب إلى حد الإتقان', 'سجل حضور المجموعات', 'معلمو المواد'),
      W(11, 'الاختبار التجريبي الختامي', 'اختبار شبيه بنافس لقياس الجاهزية', 'نتائج الاختبار التجريبي', 'منسق الجودة/التقويم'),
      W(12, 'التقييم النهائي', 'قياس بعدي ومقارنته بالقبلي، وتقرير نهائي بالدروس المستفادة', 'التقرير النهائي للخطة', 'قائد المدرسة'),
    ];

    // ── المستهدفات والمتابعة ──────────────────────────────────
    const proposed = input.proposed || {}, follow = input.followups || {};
    const tracking = subjects.filter((s) => s.present).map((s) => {
      const cur = s.current.prof, off = s.targets['2026'];
      const pr = typeof proposed[s.id] === 'number' && isFinite(proposed[s.id]) ? proposed[s.id] : null;
      const fl = (follow[s.id] || []).filter((f) => typeof f.value === 'number' && isFinite(f.value));
      const lastF = fl.length ? fl[fl.length - 1] : null;
      const calc = (target) => {
        if (target == null || cur == null) return { gapPp: null, scoreGap: null };
        return { gapPp: r1(target - cur) };
      };
      const imp = lastF && cur != null ? { abs: r1(lastF.value - cur), rel: cur !== 0 ? r1((lastF.value - cur) / cur * 100) : null } : { abs: null, rel: null };
      const completion = (target) => (lastF && cur != null && target != null && target > cur ? r1((lastF.value - cur) / (target - cur) * 100) : null);
      return {
        subject: s.id, ar: s.ar, baseline: cur, baselineStatus: st(`${s.id}.prof.school.${LATEST}`),
        official: { year: '2026', value: off.value, status: off.status, label: 'المستهدف الرسمي (من بطاقة نافس)' },
        official2030: { value: s.targets['2030'].value, status: s.targets['2030'].status },
        proposed: { value: pr, label: 'مستهدف المدرسة المقترح (غير رسمي)', gapPp: pr != null && cur != null ? r1(pr - cur) : null },
        gapOfficial: calc(off.value).gapPp,
        followups: fl, last: lastF, improvement: imp,
        completionOfficial: completion(off.value), completionProposed: completion(pr),
        avg: { current: s.current.avg, official: null, note: 'البطاقة لا تتضمن مستهدف متوسط الدرجة؛ تُحسب فجوة متوسط الدرجة عن إدارة التعليم والمملكة فقط.', vsAdmin: s.vs.avgAdmin, vsKingdom: s.vs.avgKingdom },
      };
    });
    const allInit = subjectPlans.flatMap((p) => p.items).concat(integrated);
    const cnt = { todo: 0, doing: 0, late: 0, done: 0 }; allInit.forEach((i) => { cnt[i.status] = (cnt[i.status] || 0) + 1; });
    const initProgress = { total: allInit.length, counts: cnt, completionRate: allInit.length ? r1(cnt.done / allInit.length * 100) : null };

    // ── جودة البيانات ─────────────────────────────
    const dq = { verified: 0, review: 0, missing: 0, conflict: 0, total: eff.list.length, reviewed: 0 };
    eff.list.forEach((e) => { dq[e.status] = (dq[e.status] || 0) + 1; if (e.reviewed) dq.reviewed++; });
    const cross = input.cross || { notes: [], conflicts: [], matched: 0 };

    // ── ملخص تنفيذي (جمل تعتمد على الأرقام فقط) ───────────────
    const exec = [];
    if (overall.prof[LATEST] != null) exec.push(`بلغت نسبة الطلبة الذين اجتازوا حد الإتقان في ${overall.label} ${num(overall.prof[LATEST])}% في ${LATEST}` + (overall.change.d2526 != null ? ` (${signed(overall.change.d2526)} نقطة مئوية عن ${PREV})` : '') + '.');
    subjects.filter((s) => s.present && s.current.prof != null).forEach((s) => exec.push(`${s.ar}: ${num(s.current.prof)}%` + (s.targetGap.gapPp != null ? (s.targetGap.met ? ` — يتجاوز المستهدف الرسمي ${num(s.targetGap.target)}%` : ` — دون المستهدف الرسمي ${num(s.targetGap.target)}% بمقدار ${num(s.targetGap.gapPp)} نقطة`) : '') + '.'));
    if (priority.length) exec.push('أعلى أولوية للتدخل: ' + priority.slice(0, 3).map((p) => `${p.subjectAr} — ${p.subdomain}`).join('، ') + '.');
    if (participation.valid) exec.push(`المشاركة ${num(participation.rate)}% (${participation.tested} من ${participation.enrolled}).`);

    return {
      ok: true, imageMode: !!card.imageMode, builtFrom: { cardCode: S.code && S.code.text, year: S.year && S.year.value, hasRef: !!refById }, latest: LATEST, years: YEARS,
      school: S, participation, overall, subjects, priority, rule, hypotheses: hyp, subjectPlans, integrated, roadmap, tracking, initProgress,
      checks, dataQuality: dq, register: eff.list, cross, executive: exec,
      refMethod: refById ? refById.methodology : null, refNotes: refById ? (refById.notes || []) : [],
    };
  }

  /** حساب تتبّع قيمة واحدة (يُستخدم في الواجهة عند إدخال متابعة جديدة دون إعادة بناء كل شيء). */
  function trackingCalc(baseline, target, followValue) {
    const gap = baseline != null && target != null ? r1(target - baseline) : null;
    const abs = baseline != null && followValue != null ? r1(followValue - baseline) : null;
    const rel = abs != null && baseline ? r1(abs / baseline * 100) : null;
    const completion = baseline != null && target != null && followValue != null && target > baseline ? r1((followValue - baseline) / (target - baseline) * 100) : null;
    return { gapPp: gap, absImprovement: abs, relImprovement: rel, completion };
  }

  return { build, effectiveRegister, staleReviews, diffRegisters, trackingCalc, KB, INIT_STATUS, SEV_AR, CLASS_AR, TAG_AR, NA, ST_AR, SERIES_AR, num, signed, LATEST, PREV, BASE };
});
