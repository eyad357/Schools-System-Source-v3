/* ════════════════════════════════════════════════════════════
   GatAnalysis — تحليل مستخرجات «بطاقات القدرات والتحصيلي» (GatExtract.parseCard) إلى نموذج جاهز للعرض والتصدير
   ────────────────────────────────────────────────────────────
   • لا أرقام ثابتة ولا نصوص تتضمن أرقام بطاقة بعينها: كل رقم في الملاحظات يُحسب من القيم المستخرجة.
   • نقاط القوة/التحسين/التوصيات قواعد مقارنة بسيطة (أعلى/أدنى من المرجع، أقوى/أضعف مجال) مرتبطة بالقيم الفعلية؛
     وتُوسَم «تحليل/توصية تحليلية» وليست نتائج رسمية صادرة عن المنصة.
   • القيمة المفقودة تبقى null ولا تدخل في أي مقارنة. المقارنة مع إدارة التعليم/المملكة لا تُنشأ إلا عند وجود القيمتين.
   build(parsed) → { ok, school, tests:[...], overall, quality, ... }
   ════════════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./gat-extract.js'));
  else root.GatAnalysis = factory(root.GatExtract);
})(typeof self !== 'undefined' ? self : this, function (GE) {
  'use strict';

  const NA = 'غير متاح في المصدر';
  const isNum = (v) => typeof v === 'number' && isFinite(v);
  const r1 = (v) => Math.round(v * 10) / 10;
  const r2 = (v) => Math.round(v * 100) / 100;
  const num = (v, d) => (isNum(v) ? String(Math.round(v * Math.pow(10, d == null ? 1 : d)) / Math.pow(10, d == null ? 1 : d)) : NA);
  const sgn = (v, d) => (isNum(v) ? (v > 0 ? '+' : v < 0 ? '−' : '') + num(Math.abs(v), d) : NA);
  const LV_AR = { high: 'مرتفع', medium: 'متوسط', low: 'منخفض', veryLow: 'منخفض جدًا' };

  function level(avg, th) {
    if (!isNum(avg) || !th) return null;
    if (th.high && avg >= th.high.min) return 'high';
    if (th.medium && avg >= th.medium.min) return 'medium';
    if (th.low && avg >= th.low.min) return 'low';
    if (th.veryLow || th.low) return 'veryLow';
    return null;
  }

  function analyzeTest(t) {
    const o = { id: t.id, kind: t.kind, track: t.track, title: t.title, notes: (t.notes || []).slice() };
    const cmp = t.comparison || {};
    o.tested = t.tested.value; o.avg = t.avg.value; o.change = t.change.value; o.year = cmp.year || null;
    o.levels = t.levels.map((l) => ({ id: l.id, ar: l.ar, value: l.value, status: l.status, source: l.source, notes: l.notes || [] }));
    const lv = (id) => (o.levels.find((l) => l.id === id) || {}).value;
    const known = o.levels.filter((l) => isNum(l.value));
    o.levelsComplete = known.length === o.levels.length;
    o.highShare = isNum(lv('high')) ? lv('high') : null;
    o.lowShare = isNum(lv('low')) || isNum(lv('veryLow')) ? r1((lv('low') || 0) + (lv('veryLow') || 0)) : null;
    o.belowHigh = o.highShare != null && o.levelsComplete ? r1(100 - o.highShare) : null;
    o.cmp = { school: cmp.school, admin: cmp.admin, kingdom: cmp.kingdom, status: cmp.status };
    // الفجوة تُحسب بمتوسط الرسم (دقيق لخانتين) للمدرسة وللمرجع معًا حتى تكون المقارنة متجانسة
    const gapOf = (ref) => (isNum(cmp.school) && isNum(ref) ? r2(cmp.school - ref) : null);
    o.gapAdmin = gapOf(cmp.admin); o.gapKingdom = gapOf(cmp.kingdom);
    o.subdomains = (t.subdomains || []).map((s) => Object.assign({}, s));
    const sv = o.subdomains.filter((s) => isNum(s.value)).sort((a, b) => b.value - a.value);
    o.subSorted = sv;
    o.subStrong = sv.length > 1 ? sv[0] : null; o.subWeak = sv.length > 1 ? sv[sv.length - 1] : null;
    o.subSpread = sv.length > 1 ? r1(sv[0].value - sv[sv.length - 1].value) : null;
    o.ranking = t.ranking || {};
    o.thresholds = t.thresholds || {};
    o.perfLevel = level(t.avg.value, o.thresholds);
    // ── نقاط القوة / فرص التحسين / التوصيات (قواعد مقارنة، موسومة تحليلًا) ──
    const S = [], W = [], R = [];
    const nm = o.kind + (o.track ? ' (' + o.track + ')' : '');
    if (isNum(o.gapAdmin)) (o.gapAdmin > 0 ? S : o.gapAdmin < 0 ? W : []).push('متوسط ' + nm + ' ' + (o.gapAdmin > 0 ? 'أعلى' : 'أدنى') + ' من متوسط إدارة التعليم بفارق ' + num(Math.abs(o.gapAdmin), 2) + ' نقطة مئوية.');
    if (isNum(o.gapKingdom)) (o.gapKingdom > 0 ? S : o.gapKingdom < 0 ? W : []).push('متوسط ' + nm + ' ' + (o.gapKingdom > 0 ? 'أعلى' : 'أدنى') + ' من متوسط المملكة بفارق ' + num(Math.abs(o.gapKingdom), 2) + ' نقطة مئوية.');
    if (isNum(o.change)) (o.change > 0 ? S : o.change < 0 ? W : []).push('مقدار التغير المسجَّل في البطاقة ' + (o.change > 0 ? 'إيجابي' : 'سلبي') + ' (' + sgn(o.change, 2) + '%).');
    if (o.levelsComplete && isNum(o.highShare) && isNum(o.lowShare)) {
      if (o.highShare > o.lowShare) S.push('نسبة طلبة المستوى المرتفع (' + num(o.highShare) + '%) أكبر من نسبة طلبة المستويين المنخفض والمنخفض جدًا معًا (' + num(o.lowShare) + '%).');
      else if (o.lowShare > o.highShare) W.push('نسبة طلبة المستويين المنخفض والمنخفض جدًا معًا (' + num(o.lowShare) + '%) أكبر من نسبة المستوى المرتفع (' + num(o.highShare) + '%).');
    }
    if (isNum(o.lowShare) && o.lowShare > 0) W.push('نحو ' + num(o.lowShare) + '% من المختبرين في المستويين المنخفض أو المنخفض جدًا، وهم الفئة الأولى بالدعم.');
    ['kingdom', 'admin'].forEach((k) => {
      const r = o.ranking[k]; if (!r || !isNum(r.pct) || r.status === 'missing') return;
      const ref = k === 'kingdom' ? 'المملكة' : 'إدارة التعليم';
      const txt = 'النسبة المئوية الترتيبية على مستوى ' + ref + ' ' + num(r.pct, 2) + '%' + (isNum(r.rank) && isNum(r.total) ? ' (المرتبة ' + r.rank + ' من ' + r.total + ')' : '') + '، أي أعلى من ' + num(r.pct, 0) + '% تقريبًا من المدارس.';
      if (r.pct >= 50) S.push(txt); else W.push(txt);
    });
    if (o.subStrong && o.subWeak && isNum(o.avg)) {
      if (o.subStrong.value > o.avg) S.push('أقوى المجالات الفرعية «' + o.subStrong.name + '» (≈' + num(o.subStrong.value) + '%).');
      if (o.subWeak.value < o.avg) W.push('أضعف المجالات الفرعية «' + o.subWeak.name + '» (≈' + num(o.subWeak.value) + '%)، وهو دون متوسط الاختبار بنحو ' + num(o.avg - o.subWeak.value) + ' نقطة.');
      if (o.subSpread != null) o.notes.push('الفارق بين أقوى المجالات وأضعفها ≈' + num(o.subSpread) + ' نقطة (قيم المجالات تقديرية من الرسم).');
    }
    o.subBelow = o.subSorted.filter((s) => isNum(o.avg) && s.value < o.avg - 0.0001);
    // توصيات: كل توصية مرتبطة بمعطى فعلي
    if (o.subWeak && isNum(o.avg) && o.subWeak.value < o.avg) R.push({ text: 'ركّز برامج التقوية على مجال «' + o.subWeak.name + '» (الأدنى بين مجالات ' + nm + ') بخطة علاجية قصيرة المدى تُقاس بنهاية الفصل.', basis: 'مقارنة المجالات الفرعية' });
    if (o.subBelow.length > 1) R.push({ text: 'راجع توزيع الحصص والأنشطة على المجالات: ' + o.subBelow.map((s) => '«' + s.name + '»').join('، ') + ' أقل من متوسط الاختبار.', basis: 'مجالات دون متوسط الاختبار' });
    if (isNum(o.lowShare) && o.lowShare > 0) R.push({ text: 'حدّد الطلبة في المستويين المنخفض والمنخفض جدًا ببيانات المدرسة نفسها (أسماء الطلبة غير واردة في البطاقة) وابنِ لهم مسار دعم فردي أو مجموعات صغيرة.', basis: 'توزيع مستويات الأداء' });
    if (o.levelsComplete && isNum(o.belowHigh) && o.belowHigh > 0 && isNum(o.highShare)) R.push({ text: 'ضع هدفًا لنقل جزء من طلبة المستوى المتوسط إلى المرتفع (نسبة من لم يبلغوا المرتفع ' + num(o.belowHigh) + '%) عبر نماذج تدريبية دورية.', basis: 'من لم يبلغ المستوى المرتفع' });
    if (isNum(o.gapAdmin) && o.gapAdmin < 0 || isNum(o.gapKingdom) && o.gapKingdom < 0) R.push({ text: 'حلّل أسباب الفجوة عن المرجع الأدنى (إدارة التعليم/المملكة) مع معلمي المادة، وراجع مخرجات التعلم الأضعف تغطيةً.', basis: 'الفجوة عن المرجعيات' });
    if (isNum(o.change) && o.change < 0) R.push({ text: 'قارن أداء هذه الدورة بالدورة السابقة على مستوى المجال لتحديد أسباب التراجع قبل الدورة القادمة.', basis: 'مقدار التغير السلبي' });
    if (!R.length && (S.length || W.length)) R.push({ text: 'حافظ على الممارسات الحالية وتابع المؤشرات في الدورة القادمة، وحدّث المقارنة عند صدور بطاقة جديدة.', basis: 'لا فجوات مرصودة في البيانات المتاحة' });
    o.strengths = S; o.improvements = W; o.recommendations = R;
    o.available = { tested: isNum(o.tested), avg: isNum(o.avg), change: isNum(o.change), levels: known.length > 0, comparison: isNum(o.cmp.school) && (isNum(o.cmp.admin) || isNum(o.cmp.kingdom)), subdomains: sv.length > 0, ranking: ['kingdom', 'admin'].some((k) => o.ranking[k] && isNum(o.ranking[k].pct)) };

    // ── مؤشرات مشتقة: كلها تُحسب من قيم البطاقة المستخرجة، ولا تُضاف أي قيمة جديدة من خارجها ──
    const D = { sentences: [] };
    D.counts = o.levels.map((l) => ({ id: l.id, ar: l.ar, share: l.value, status: l.status, count: isNum(l.value) && isNum(o.tested) ? Math.round(l.value / 100 * o.tested) : null }));
    const cnt = (id) => (D.counts.find((c) => c.id === id) || {}).count;
    D.highCount = isNum(cnt('high')) ? cnt('high') : null;
    D.supportCount = isNum(cnt('low')) || isNum(cnt('veryLow')) ? (cnt('low') || 0) + (cnt('veryLow') || 0) : null;
    const th = o.thresholds || {}, mn = (k) => (th[k] ? th[k].min : null);
    D.bands = isNum(mn('low')) && isNum(mn('medium')) && isNum(mn('high')) ? [{ id: 'veryLow', from: 0, to: mn('low') }, { id: 'low', from: mn('low'), to: mn('medium') }, { id: 'medium', from: mn('medium'), to: mn('high') }, { id: 'high', from: mn('high'), to: 100 }] : null;
    const ORD = ['veryLow', 'low', 'medium', 'high'];
    if (D.bands && isNum(o.avg) && o.perfLevel) {
      const i = ORD.indexOf(o.perfLevel);
      D.aboveFloor = i > 0 ? r1(o.avg - D.bands[i].from) : null;
      D.nextLevel = i < 3 ? ORD[i + 1] : null; D.toNext = i < 3 ? r1(D.bands[i + 1].from - o.avg) : null;
      const sp = 'متوسط ' + nm + ' (' + num(o.avg) + ') يقع ضمن مستوى «' + LV_AR[o.perfLevel] + '»' + (D.aboveFloor != null ? '، ويعلو حدّه الأدنى (' + D.bands[i].from + ') بنحو ' + num(D.aboveFloor) + ' نقطة' : '') + (D.toNext != null ? '، ويبعد ' + num(D.toNext) + ' نقطة عن حدّ مستوى «' + LV_AR[D.nextLevel] + '» (' + D.bands[i + 1].from + ')' : '، وهو أعلى مستويات الأداء في البطاقة') + '.';
      D.sentences.push(sp);
    }
    if (isNum(D.highCount) || isNum(D.supportCount)) D.sentences.push('بتقدير حسابي (النسبة × عدد المختبرين) يقابل ذلك نحو ' + (isNum(D.highCount) ? D.highCount + ' طالبًا في المستوى المرتفع' : '') + (isNum(D.highCount) && isNum(D.supportCount) ? ' ونحو ' : '') + (isNum(D.supportCount) ? D.supportCount + ' طالبًا في المستويين المنخفض والمنخفض جدًا' : '') + '؛ والأعداد مقرَّبة ولا تُعدّ أرقامًا رسمية.');
    const rel = (g, ref) => (isNum(g) && isNum(ref) && ref > 0 ? r1(g / ref * 100) : null);
    D.relAdmin = rel(o.gapAdmin, o.cmp.admin); D.relKingdom = rel(o.gapKingdom, o.cmp.kingdom);
    if (isNum(D.relKingdom)) D.sentences.push('الفارق عن متوسط المملكة (' + sgn(o.gapKingdom, 2) + ' نقطة) يعادل ' + sgn(D.relKingdom, 1) + '% من متوسط المملكة' + (isNum(D.relAdmin) ? '، وعن إدارة التعليم ' + sgn(D.relAdmin, 1) + '% من متوسطها' : '') + '.');
    D.top = {};
    ['kingdom', 'admin'].forEach((k) => { const r = o.ranking[k]; if (r && isNum(r.rank) && isNum(r.total) && r.total > 0 && r.status !== 'missing') { D.top[k] = r1(r.rank / r.total * 100); D.sentences.push('الرتبة ' + r.rank + ' من ' + r.total + ' على مستوى ' + (k === 'kingdom' ? 'المملكة' : 'إدارة التعليم') + ' تعني أن المدرسة ضمن أعلى ' + num(D.top[k]) + '% من المدارس.'); } });
    // المجالات الفرعية تُقارَن ببعضها (بمتوسطها البسيط) لأن قيمها مقدّرة من الرسم وقد لا تتطابق مقياسًا مع متوسط الاختبار
    const sm = o.subSorted.length ? r1(o.subSorted.reduce((a, s) => a + s.value, 0) / o.subSorted.length) : null;
    D.subMean = sm;
    D.subDev = o.subSorted.map((s) => ({ name: s.name, value: s.value, dev: sm != null ? r1(s.value - sm) : null }));
    D.subOneSided = isNum(o.avg) && o.subSorted.length > 1 && (o.subSorted.every((s) => s.value < o.avg) || o.subSorted.every((s) => s.value > o.avg));
    if (D.subOneSided) D.subNote = 'جميع قيم المجالات الفرعية تقع في جهة واحدة من متوسط الاختبار، وهي قيم مقدّرة من الرسم؛ لذلك تُقارَن المجالات ببعضها (بمتوسطها ' + num(sm) + ') لا بمتوسط الاختبار.';
    if (o.subSorted.length > 1 && isNum(o.subSpread)) D.sentences.push('متوسط المجالات الفرعية نحو ' + num(sm) + '؛ والفارق بين أقوى مجال («' + o.subStrong.name + '») وأضعفها («' + o.subWeak.name + '») نحو ' + num(o.subSpread) + ' نقطة.');
    o.derived = D;
    return o;
  }

  const ORD2 = ['veryLow', 'low', 'medium', 'high'];
  function build(parsed) {
    if (!parsed || !parsed.ok) return { ok: false, error: (parsed && parsed.error) || 'لا توجد نتائج صالحة للتحليل.', code: parsed && parsed.code };
    const tests = parsed.tests.map(analyzeTest);
    const q = [];
    (parsed.register || []).forEach((e) => { if (e.status === 'review') q.push({ label: e.label, value: e.value, note: (e.notes || []).join(' ') || 'يحتاج إلى مراجعة.', status: e.status }); });
    const missing = (parsed.register || []).filter((e) => e.status === 'missing').map((e) => e.label);
    const graphic = (parsed.register || []).filter((e) => e.source === 'graphic' && e.value != null).length;

    // ── مقارنة بين الاختبارين + أولويات المتابعة (محسوبة من القيم نفسها) ──
    const compare = tests.length > 1 ? { rows: tests.map((t) => ({ id: t.id, title: t.title, avg: t.avg, school: t.cmp.school, admin: t.cmp.admin, kingdom: t.cmp.kingdom, gapAdmin: t.gapAdmin, gapKingdom: t.gapKingdom, high: t.highShare, low: t.lowShare, rankK: t.ranking.kingdom && t.ranking.kingdom.pct, rankA: t.ranking.admin && t.ranking.admin.pct, change: t.change })), notes: [] } : null;
    if (compare) {
      const pick = (key, cmpFn) => { const c = compare.rows.filter((r) => isNum(r[key])); return c.length > 1 ? c.slice().sort(cmpFn(key))[0] : null; };
      const desc = (k) => (a, b) => b[k] - a[k];
      let r;
      if ((r = pick('gapKingdom', desc))) compare.notes.push('أكبر فارق إيجابي أو أقل فارق سلبي عن متوسط المملكة في «' + r.title + '» (' + sgn(r.gapKingdom, 2) + ' نقطة).');
      if ((r = pick('gapAdmin', desc))) compare.notes.push('أكبر فارق عن متوسط إدارة التعليم في «' + r.title + '» (' + sgn(r.gapAdmin, 2) + ' نقطة).');
      if ((r = pick('high', desc))) compare.notes.push('أعلى نسبة للمستوى المرتفع في «' + r.title + '» (' + num(r.high) + '%).');
      if ((r = pick('low', (k) => (a, b) => a[k] - b[k]))) compare.notes.push('أقل نسبة للمستويين المنخفض والمنخفض جدًا في «' + r.title + '» (' + num(r.low) + '%).');
      if ((r = pick('rankK', desc))) compare.notes.push('أعلى نسبة مئوية ترتيبية على المملكة في «' + r.title + '» (' + num(r.rankK, 2) + '%).');
      compare.caution = 'المقارنة هنا بين مؤشرات نسبية (فوارق ونسب وترتيب) لكل اختبار مقابل مرجعه؛ أما متوسطا الاختبارين فمقياسان مختلفان ولا يُفاضل بينهما مباشرة.';
    }
    const priorities = [];
    tests.forEach((t) => {
      const D = t.derived, nmT = t.title;
      [['kingdom', 'المملكة', t.gapKingdom], ['admin', 'إدارة التعليم', t.gapAdmin]].forEach((g) => { if (isNum(g[2]) && g[2] < 0) priorities.push({ test: nmT, rank: 1, area: 'الفجوة عن ' + g[1], finding: 'متوسط المدرسة أدنى من متوسط ' + g[1] + ' بنحو ' + num(Math.abs(g[2]), 2) + ' نقطة.', measure: 'الفارق عن متوسط ' + g[1] + ' في القياس القادم', value: sgn(g[2], 2) + ' نقطة' }); });
      if (isNum(t.change) && t.change < 0) priorities.push({ test: nmT, rank: 2, area: 'اتجاه التغير', finding: 'التغير المسجَّل في البطاقة سلبي.', measure: 'مقدار التغير في الدورة القادمة', value: sgn(t.change, 2) + '%' });
      if (isNum(t.lowShare) && t.lowShare > 0) priorities.push({ test: nmT, rank: 3, area: 'طلبة المستويات الدنيا', finding: 'نسبة المستويين المنخفض والمنخفض جدًا ' + num(t.lowShare) + '%' + (isNum(D.supportCount) ? ' (نحو ' + D.supportCount + ' طالبًا بتقدير حسابي)' : '') + '.', measure: 'نسبة المستويين المنخفض والمنخفض جدًا', value: num(t.lowShare) + '%' });
      if (t.subWeak && isNum(t.avg) && t.subWeak.value < t.avg) priorities.push({ test: nmT, rank: 4, area: 'مجال «' + t.subWeak.name + '»', finding: 'أضعف المجالات الفرعية، ودون متوسط الاختبار بنحو ' + num(t.avg - t.subWeak.value) + ' نقطة.', measure: 'متوسط مجال «' + t.subWeak.name + '»', value: '≈' + num(t.subWeak.value) + '%' });
      if (isNum(D.toNext)) priorities.push({ test: nmT, rank: 5, area: 'الارتقاء للمستوى التالي', finding: 'يبعد المتوسط ' + num(D.toNext) + ' نقطة عن حدّ مستوى «' + LV_AR[D.nextLevel] + '».', measure: 'متوسط الدرجات مقابل الحد (' + (D.bands ? D.bands[ORD2.indexOf(D.nextLevel)].from : '') + ')', value: num(t.avg) });
    });
    priorities.sort((a, b) => a.rank - b.rank);
    const kinds = Array.from(new Set(tests.map((t) => t.kind)));
    // الجمع بين الاختبارين لعرضٍ جنبًا إلى جنب فقط — بلا ترتيب «أفضل/أسوأ» لأن المقياسين مختلفان
    const overall = { kinds, both: kinds.length > 1, count: tests.length, testedTotalNote: tests.length > 1 ? 'أعداد المختبرين تخص كل اختبار على حدة ولا تُجمع (قد يؤدي الطالب الاختبارين).' : null };
    return { ok: true, school: parsed.school, tests, overall, compare, priorities, quality: { review: q, missing, graphicCount: graphic, issues: parsed.issues || [] }, pages: parsed.pages, register: parsed.register };
  }

  return { build, level, NA, num, sgn, r1, LV_AR, isNum };
});
