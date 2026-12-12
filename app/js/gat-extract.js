/* ════════════════════════════════════════════════════════════
   GatExtract — قراءة «بطاقات القدرات والتحصيلي» (منصة تميز الرقمية) من نصوص PDF ورسومه (بلا DOM، تعمل في المتصفح وNode)
   ────────────────────────────────────────────────────────────
   المُدخل: صفحات { page, w, h, items:[{str,x,y,w,h}], fills:[{x0,x1,y0,y1,c}] } كما يبنيها GatView/اختبارات Node من pdf.js
   (نفس شكل صفحات NafsExtract؛ fills من NafsExtract.collectFills).
   المبادئ:
     • لا ثوابت بيانات: لا اسم مدرسة ولا أرقام ولا أسماء مجالات؛ كل ما يُقرأ يُقرأ من الملف، وما لا يوجد يُسجَّل «غير متاح في المصدر».
     • اختبار واحد أو أكثر في البطاقة الواحدة: كل اختبار (مثل «التحصيلي - علمي»، «القدرات العامة - علمي») كتلة مستقلة
       تبدأ بعنوانها وتمتد حتى عنوان الاختبار التالي (قد تمتد عبر صفحات).
     • مصدر كل قيمة موسوم: text (مكتوبة في البطاقة) | graphic (مقروءة من هندسة الرسم، تقريبية) | calc (محسوبة من قيم البطاقة).
     • فحوص التناسق: مجموع المستويات ≈ 100، عرض الشرائح ≈ نسبها، متوسط البطاقة العلوية = متوسط المدرسة في الرسم،
       النسبة المئوية الترتيبية = (ن − الرتبة) ÷ (ن − 1). أي فشل يُسجَّل ملاحظة ويُوسَم «يحتاج إلى مراجعة».
     • الاعتماد على NafsExtract للأدوات المشتركة فقط (تقطيع الصفحة إلى مقاطع نصية ومفتاح مطابقة العربية)؛ لا يُعدَّل شيء فيه.
   ════════════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./nafs-extract.js'));
  else root.GatExtract = factory(root.NafsExtract);
})(typeof self !== 'undefined' ? self : this, function (NE) {
  'use strict';

  const SCHEMA = 1;
  const ST = { ok: 'verified', review: 'review', missing: 'missing' };
  const ST_AR = { verified: 'موثّق', review: 'يحتاج إلى مراجعة', missing: 'غير متاح في المصدر' };
  const SRC_AR = { text: 'مكتوبة في البطاقة', graphic: 'مقروءة من الرسم (تقريبية)', calc: 'محسوبة' };
  const LEVELS = [{ id: 'high', ar: 'مرتفع' }, { id: 'medium', ar: 'متوسط' }, { id: 'low', ar: 'منخفض' }, { id: 'veryLow', ar: 'منخفض جدًا' }];
  const SERIES = [{ id: 'school', ar: 'المدرسة' }, { id: 'admin', ar: 'إدارة التعليم' }, { id: 'kingdom', ar: 'المملكة' }];
  const TEST_NAMES = ['التحصيلي', 'القدرات العامة'];

  const key = (s) => NE.key(s);
  const norm = (s) => NE.norm(s);
  const r1 = (v) => Math.round(v * 10) / 10;
  const r2 = (v) => Math.round(v * 100) / 100;
  const numOf = (s) => { const m = /^[+\-−]?\d+(?:\.\d+)?$/.exec(String(s).replace(/[\s%]/g, '').replace('−', '-')); return m ? Number(String(s).replace(/[\s%]/g, '').replace('−', '-')) : null; };
  const isPct = (t) => /^[+\-−]?\d+(?:\.\d+)?\s?%$|^%\s?\d+(?:\.\d+)?$/.test(String(t).trim());
  const pos = (c) => c.page * 10000 + c.y;
  const K = {};
  ['بطاقات القدرات والتحصيلي', 'بطاقة القدرات والتحصيلي', 'بطاقة نافس', 'الرقم الوزاري', 'اسم المدرسة', 'جنس المدرسة', 'إدارة التعليم', 'المنطقة', 'المرحلة الدراسية', 'بيانات المدرسة',
    'عدد المختبرين', 'متوسط الدرجات', 'مقدار التغير', 'توزيع طلبة المدرسة على مستويات الأداء', 'متوسط درجة المختبرين', 'متوسط درجات المختبرين في المجالات الفرعية',
    'الترتيب على مستوى', 'المملكة العربية السعودية', 'المملكة', 'المدرسة', 'مرتفع', 'متوسط', 'منخفض', 'منخفض جدا', 'مستوى الأداء'].forEach((t) => { K[t] = key(t); });

  // ── مساعدات هندسية ──────────────────────────────────────
  const fillsOf = (pages) => { const o = {}; pages.forEach((p) => { o[p.page] = Array.isArray(p.fills) ? p.fills : []; }); return o; };
  /** نقطة مفتاح الرسم (مربع/دائرة صغيرة) على يمين نص المفتاح (اتجاه RTL). */
  function legendDot(fl, lab) {
    const c = (fl || []).filter((r) => { const w = r.x1 - r.x0, h = r.y1 - r.y0; return w >= 3 && w <= 10 && h >= 3 && h <= 10 && Math.abs((r.y0 + r.y1) / 2 - lab.y) <= 9 && r.x0 >= lab.x1 - 2 && r.x0 - lab.x1 < 30; });
    return c.sort((a, b) => a.x0 - b.x0)[0] || null;
  }
  const near = (a, b, t) => Math.abs(a - b) <= t;

  // ── تصحيح نص الهوية (ترتيب الروابط والأقواس المعكوسة في بعض ملفات PDF) ──────────
  const WORD_FIX = [['الرتبية', 'التربية'], ['الرتبوية', 'التربوية'], ['املدرسة', 'المدرسة'], ['املتوسطة', 'المتوسطة'], ['اململكة', 'المملكة'], ['املنطقة', 'المنطقة'], ['األهلية', 'الأهلية'], ['االبتدائية', 'الابتدائية'], ['الثانويه', 'الثانوية']];
  /** إصلاح عام لخلل PDF: حرف «ي» في ختام الكلمة يخرج مقلوب الترتيب مع الحرف قبله (بي→يب، ين→ني) حين تكون الكلمة بأشكال العرض.
      يُطبَّق قبل التطبيع على نص الهوية فقط، ولا يمسّ كلمة بلا أشكال عرض (فلا يُفسد كلمات سليمة مثل «قريب»). */
  const SHAPED = /[\uFB50-\uFDFF\uFE70-\uFEFF]/;
  const DUAL = '\u0628\u062A\u062B\u0646\u0633\u0634\u0643\u0644\u0645\u0639\u0641\u0642\u0647\u0626';
  const TAIL = new RegExp('^(.*?)(?:(\\u064A)([' + DUAL + '])|([' + DUAL + '])(\\u064A))$');
  function fixReversedYeh(raw) {
    return String(raw).split(/(\s+)/).map((w) => {
      const core = w.replace(/[()\-،,.:]+$/, ''), tail = w.slice(core.length);
      if (!SHAPED.test(core)) return core + tail;
      const m = TAIL.exec(core); if (!m) return core + tail;
      return m[1] + (m[2] ? m[3] + m[2] : m[5] + m[4]) + tail;
    }).join('');
  }
  function fixName(raw) {
    let t = norm(fixReversedYeh(raw)).replace(/⸗/g, 'ـ');
    WORD_FIX.forEach(([a, b]) => { t = t.split(a).join(b); });
    // أقواس عكسها اتجاه الكتابة: «) النص - (» ← «(النص) -»
    t = t.replace(/\)\s*([^()]+?)\s*-?\s*\(/g, '($1) -').replace(/\s+-\s*-\s*/g, ' - ').replace(/\s{2,}/g, ' ').trim();
    return t;
  }
  const SUBJ = ['أحياء', 'رياضيات', 'فيزياء', 'كيمياء', 'كمي', 'لفظي', 'علوم', 'لغة عربية', 'لغة إنجليزية'];
  const fixSub = (t) => { const n = norm(t); const m = SUBJ.find((x) => key(x) === key(n)); return m || n; };
  function repair(field, raw) {
    if (raw == null) return { text: null, verified: false };
    if (field === 'name') { const t = fixName(raw); return { text: t, verified: false }; }
    const r = NE.repairIdentity(field, fixReversedYeh(raw));
    return { text: r.text, verified: !!r.verified };
  }

  // ═══ التحليل ═════════════════════════════════════════════
  function parseCard(pages) {
    const issues = [];
    const fail = (code, error) => ({ ok: false, code, error, issues });
    if (!pages || !pages.length) return fail('EMPTY', 'الملف لا يحتوي صفحات.');
    const textLen = pages.reduce((a, p) => a + (p.items || []).reduce((b, i) => b + String(i.str || '').replace(/\s/g, '').length, 0), 0);
    if (textLen < 80) return fail('NO_TEXT', 'الملف لا يحتوي نصًا قابلًا للاستخراج (يبدو صورة أو نسخة ممسوحة ضوئيًا). لا تُنشأ نتائج غير موثوقة؛ نزّل بطاقة القدرات والتحصيلي من المنصة بصيغة PDF نصية.');
    // إصلاح الترتيب المقلوب لحرف «ي» في ختام الكلمات على مستوى عناصر النص (قبل فقدان أشكال العرض بالتطبيع)
    pages = pages.map((p) => Object.assign({}, p, { items: (p.items || []).map((i) => (i && typeof i.str === 'string' ? Object.assign({}, i, { str: fixReversedYeh(i.str) }) : i)) }));
    const ch = pages.map((p) => NE._chunkPage(p));
    const noFills = !pages.some((p) => Array.isArray(p.fills) && p.fills.length);
    if (noFills) issues.push('تعذّرت قراءة ألوان الرسوم من الملف؛ لذلك لم تُستخرج النسب والمقارنات التي لا تُكتب أرقامًا في البطاقة (توزيع المستويات والمقارنة والمجالات الفرعية).');
    const all = [].concat(...ch);
    const fills = fillsOf(pages);
    const title = all.find((c) => c.page === 1 && (c.k === K['بطاقات القدرات والتحصيلي'] || c.k === K['بطاقة القدرات والتحصيلي']));
    if (!title) {
      const nafs = all.find((c) => c.page === 1 && c.k === K['بطاقة نافس']);
      return fail('NOT_CARD', 'هذا الملف ليس «بطاقات القدرات والتحصيلي» (لم يُعثر على عنوانها في الصفحة الأولى).' + (nafs ? ' يبدو أنه «بطاقة نافس» — ارفعه في خانة رفع بطاقة نافس الرسمية.' : ''));
    }

    // ── هوية المدرسة ───────────────────────────────────
    const p1 = ch[0];
    const labels = { code: 'الرقم الوزاري', name: 'اسم المدرسة', gender: 'جنس المدرسة', admin: 'إدارة التعليم', region: 'المنطقة', stage: 'المرحلة الدراسية' };
    const labelKeys = new Set(Object.values(labels).map(key).concat([K['بيانات المدرسة']]));
    const school = {};
    const firstTest = all.filter((c) => testTitle(c)).sort((a, b) => pos(a) - pos(b))[0];
    const idLimit = firstTest && firstTest.page === 1 ? firstTest.y - 3 : 1e9;
    Object.keys(labels).forEach((f) => {
      const lab = p1.find((c) => c.k === key(labels[f]) && c.y > 100);
      if (!lab) { school[f] = { raw: null, text: null, status: ST.missing, page: 1 }; return; }
      const below = p1.filter((c) => c.y > lab.y + 3 && c.y < Math.min(lab.y + 70, idLimit) && Math.abs(c.x1 - lab.x1) <= 12 && !labelKeys.has(c.k)).sort((a, b) => a.y - b.y);
      const got = []; let last = lab.y;
      for (const c of below) { if (c.y - last > 26) break; got.push(c); last = c.y; if (f !== 'name' && f !== 'admin') break; }
      if (!got.length) { school[f] = { raw: null, text: null, status: ST.missing, page: 1 }; return; }
      const raw = got.map((c) => c.t).join(' ');
      const r = repair(f, raw);
      school[f] = { raw, text: r.text, status: f === 'code' || r.verified ? ST.ok : ST.review, page: 1 };
    });
    const printed = (pages[0].items || []).find((i) => /\d{1,2}\/\d{1,2}\/\d{4}/.test(String(i.str)));
    school.printedAt = printed ? (/(\d{1,2}\/\d{1,2}\/\d{4})/.exec(String(printed.str)) || [])[1] || null : null;

    // ── كتل الاختبارات ─────────────────────────────────
    function testTitle(c) {
      const t = norm(c.t); const i = t.indexOf(' - '); if (i < 1) return null;
      const name = TEST_NAMES.find((n) => key(n) === key(t.slice(0, i)));
      if (!name) return null;
      const track = t.slice(i + 3).trim();
      return { name, track: track || null, text: t };
    }
    const heads = all.map((c) => ({ c, t: testTitle(c) })).filter((x) => x.t).sort((a, b) => pos(a.c) - pos(b.c));
    if (!heads.length) return fail('NO_TESTS', 'لم يُعثر على اختبار في البطاقة (التحصيلي أو القدرات العامة). تأكد أنها بطاقات القدرات والتحصيلي الصادرة من المنصة.');
    const reg = [];
    const tests = heads.map((h, idx) => {
      const next = heads[idx + 1];
      const lo = pos(h.c), hi = next ? pos(next.c) : Infinity;
      const region = all.filter((c) => pos(c) > lo + 0.5 && pos(c) < hi);
      return parseTest(h, idx, region, fills, issues, reg);
    });
    if (!tests.some((t) => t.tested.value != null || t.avg.value != null || t.levels.some((l) => l.value != null))) {
      return fail('NO_RESULTS', 'تعذّر استخراج نتائج أي اختبار (عدد المختبرين أو المتوسط أو مستويات الأداء) من البطاقة. لم يُنشأ تقرير.');
    }
    return { ok: true, schema: SCHEMA, school, tests, register: reg, issues, pages: pages.length };
  }

  function parseTest(h, idx, region, fills, issues, reg) {
    const id = 't' + (idx + 1);
    const T = { id, kind: h.t.name, track: h.t.track, title: h.t.text, page: h.c.page, notes: [] };
    const tag = T.kind + (T.track ? ' - ' + T.track : '');
    const add = (sid, label, value, o) => { const e = Object.assign({ id: id + '.' + sid, test: id, label: tag + ' — ' + label, value, unit: '%', page: h.c.page, source: 'text', status: value == null ? ST.missing : ST.ok, notes: [] }, o || {}); reg.push(e); return e; };
    const mark = (e, status, note) => { if (note) e.notes.push(note); if (status === ST.review && e.status !== ST.missing) e.status = ST.review; };
    const findLab = (k, from) => region.filter((c) => c.k === key(k) && (from == null || pos(c) >= from)).sort((a, b) => pos(a) - pos(b))[0] || null;

    // ── البطاقات الثلاث: عدد المختبرين / متوسط الدرجات / مقدار التغير ──
    const kLabs = ['عدد المختبرين', 'متوسط الدرجات', 'مقدار التغير'].map((n) => ({ n, c: n === 'مقدار التغير' ? (region.filter((c) => /^مقدار\s+التغ/.test(norm(c.t))).sort((a, b) => pos(a) - pos(b))[0] || null) : findLab(n) }));
    const kval = {};
    kLabs.forEach((L) => {
      if (!L.c) return;
      const row = region.filter((c) => c.page === L.c.page && near(c.y, L.c.y, 6) && c.x1 <= L.c.x0 + 1).sort((a, b) => b.x1 - a.x1);
      const others = kLabs.filter((o) => o.c && o !== L && o.c.page === L.c.page && o.c.x1 <= L.c.x0 + 1).map((o) => o.c.x1);
      const lim = others.length ? Math.max.apply(null, others) : -1e9;
      const v = row.find((c) => c.x0 > lim - 1 && numOf(c.t) != null);
      kval[L.n] = v ? { v: numOf(v.t), raw: v.t, page: v.page } : null;
    });
    const tV = kval['عدد المختبرين'], aV = kval['متوسط الدرجات'], cV = kval['مقدار التغير'];
    T.tested = { value: tV ? tV.v : null, status: tV ? ST.ok : ST.missing, source: 'text', page: tV ? tV.page : h.c.page };
    T.avg = { value: aV ? aV.v : null, status: aV ? ST.ok : ST.missing, source: 'text', page: aV ? aV.page : h.c.page };
    T.change = { value: cV ? cV.v : null, unit: '%', status: cV ? ST.ok : ST.missing, source: 'text', page: cV ? cV.page : h.c.page, raw: cV ? cV.raw : null };
    if (tV && (!Number.isInteger(tV.v) || tV.v < 0)) { T.tested.status = ST.review; T.notes.push('عدد المختبرين غير صحيح.'); }
    add('tested', 'عدد المختبرين', T.tested.value, { unit: 'طالبة/طالب' });
    add('avg', 'متوسط الدرجات', T.avg.value, { unit: 'درجة' });
    add('change', 'مقدار التغير', T.change.value, { unit: '%' });

    // ── توزيع المستويات ─────────────────────────────────
    const distTitle = findLab('توزيع طلبة المدرسة على مستويات الأداء');
    const avgTitle = findLab('متوسط درجة المختبرين');
    const dLo = distTitle ? pos(distTitle) : -Infinity, dHi = avgTitle ? pos(avgTitle) : Infinity;
    const dRegion = region.filter((c) => pos(c) > dLo && pos(c) < dHi);
    const flp = (p) => fills[p] || [];
    // مفتاح الألوان: كل تسمية مستوى ← لون نقطتها
    const colorLevel = {};
    [['high', 'مرتفع'], ['medium', 'متوسط'], ['low', 'منخفض'], ['veryLow', 'منخفض جدا']].forEach(([lid, ar]) => {
      const lab = dRegion.filter((c) => c.k === key(ar)).sort((a, b) => b.y - a.y)[0]; // أسفل المقاطع (صف المفتاح)
      const dot = lab ? legendDot(flp(lab.page), lab) : null;
      if (dot) colorLevel[dot.c] = lid;
    });
    const segPage = distTitle ? distTitle.page : h.c.page;
    const segs = flp(segPage).filter((r) => { const w = r.x1 - r.x0, hh = r.y1 - r.y0; return hh >= 14 && hh <= 30 && w >= 4 && colorLevel[r.c] && r.y0 > (distTitle ? distTitle.y : 0) - 2; });
    const rowY = segs.length ? segs.slice().sort((a, b) => a.y0 - b.y0)[0].y0 : null;
    const rowSegs = segs.filter((r) => near(r.y0, rowY, 2)).sort((a, b) => a.x0 - b.x0);
    const totalW = rowSegs.reduce((a, r) => a + (r.x1 - r.x0), 0);
    const levels = LEVELS.map((L) => ({ id: L.id, ar: L.ar, value: null, status: ST.missing, source: 'text', page: segPage, notes: [] }));
    const lvOf = (lid) => levels.find((l) => l.id === lid);
    const pcts = dRegion.filter((c) => c.page === segPage && /^\d+(?:\.\d+)?\s?%$/.test(c.t));
    pcts.forEach((c) => {
      const seg = rowSegs.find((r) => c.cx >= r.x0 - 0.5 && c.cx <= r.x1 + 0.5);
      if (!seg) return;
      const L = lvOf(colorLevel[seg.c]); if (!L || L.value != null) return;
      L.value = numOf(c.t); L.status = ST.ok;
      if (totalW > 0) { const byW = ((seg.x1 - seg.x0) / totalW) * 100; if (Math.abs(byW - L.value) > 0.6) { L.status = ST.review; L.notes.push('عرض الشريحة في الرسم (' + r1(byW) + '%) لا يطابق النسبة المكتوبة.'); } }
    });
    // شريحة بلا نسبة مكتوبة (ضيقة جدًا): تُقدَّر من عرضها وتُوسَم بوضوح
    rowSegs.forEach((seg) => {
      const L = lvOf(colorLevel[seg.c]); if (!L || L.value != null || totalW <= 0) return;
      L.value = r1(((seg.x1 - seg.x0) / totalW) * 100); L.status = ST.review; L.source = 'graphic';
      L.notes.push('نسبة هذا المستوى غير مكتوبة في البطاقة (الشريحة ضيقة)؛ قُدّرت من عرض الشريحة في الرسم ولا تُعدّ رقمًا رسميًا.');
    });
    const known = levels.filter((l) => l.value != null);
    if (known.length) {
      const sum = known.reduce((a, l) => a + l.value, 0);
      T.levelsSum = r1(sum);
      if (Math.abs(sum - 100) > 1.2) { issues.push(tag + ': مجموع نسب المستويات (' + r1(sum) + '%) لا يقارب 100% — يحتاج إلى مراجعة.'); known.forEach((l) => { if (l.status === ST.ok) l.status = ST.review; }); }
    }
    levels.forEach((l) => { const e = add('level.' + l.id, 'نسبة الطلبة في مستوى «' + l.ar + '»', l.value, { source: l.source, page: l.page, status: l.status, notes: l.notes.slice() }); void e; });
    T.levels = levels;

    // ── المقارنة: متوسط درجة المختبرين (المدرسة / إدارة التعليم / المملكة) ───
    const subTitle = findLab('متوسط درجات المختبرين في المجالات الفرعية');
    const rankTitle = findLab('الترتيب على مستوى');
    const aLo = avgTitle ? pos(avgTitle) : -Infinity, aHi = subTitle ? pos(subTitle) : (rankTitle ? pos(rankTitle) : Infinity);
    const aRegion = region.filter((c) => pos(c) > aLo && pos(c) < aHi);
    const cmp = { year: null, school: null, admin: null, kingdom: null, status: ST.missing };
    const yearC = aRegion.find((c) => /^1[34]\d{2}$/.test(c.t));
    cmp.year = yearC ? yearC.t : null;
    const apage = avgTitle ? avgTitle.page : h.c.page;
    // مفتاح السلاسل (المدرسة | إدارة التعليم | المملكة) ← لون النقطة
    const serColor = {};
    SERIES.forEach((s) => {
      const lab = aRegion.filter((c) => c.k === key(s.ar)).sort((a, b) => b.y - a.y)[0];
      const dot = lab ? legendDot(flp(lab.page), lab) : null;
      if (dot) serColor[dot.c] = s.id;
    });
    const vals = aRegion.filter((c) => /^\d+(?:\.\d+)?\s?%$/.test(c.t) && (yearC ? Math.abs(c.cx - yearC.cx) <= 20 : true)).map((c) => ({ v: numOf(c.t), c }));
    const chips = flp(apage).filter((r) => { const w = r.x1 - r.x0, hh = r.y1 - r.y0; return w >= 20 && w <= 60 && hh >= 8 && hh <= 14 && serColor[r.c] && r.y0 > (avgTitle ? avgTitle.y : 0); }).sort((a, b) => a.y0 - b.y0);
    if (vals.length && chips.length === vals.length) {
      // الأعلى قيمةً الأعلى موضعًا: القيم تنازليًا ↔ الشارات من أعلى
      const sv = vals.slice().sort((a, b) => b.v - a.v);
      // معايرة المحور: 0% و100% (مراسيهما نصوص «0%»/«100%» بجانب الرسم)
      const t100 = aRegion.find((c) => c.t === '100%'), t0 = aRegion.find((c) => c.t === '0%');
      const k = t100 && t0 ? (t0.y - t100.y) / 100 : null;
      let geo = true;
      chips.forEach((chip, i) => { if (i > 0 && k) { const dy = chip.y0 - chips[i - 1].y0, dv = sv[i - 1].v - sv[i].v; if (Math.abs(dy - dv * k) > 1.2) geo = false; } });
      chips.forEach((chip, i) => { cmp[serColor[chip.c]] = sv[i].v; });
      cmp.status = geo ? ST.ok : ST.review;
      if (!geo) T.notes.push('تعذّر التأكد من نسب مواضع القيم في رسم المقارنة؛ تُراجع قيم إدارة التعليم والمملكة.');
      if (k == null) T.notes.push('تعذّرت معايرة محور رسم المقارنة؛ الإسناد إلى السلاسل بحسب الألوان وترتيب الرسم.');
    } else if (vals.length) {
      cmp.status = ST.review; T.notes.push('تعذّر إسناد قيم رسم المقارنة إلى المدرسة/إدارة التعليم/المملكة بثقة؛ لن تُستخدم مقارنات غير موثوقة.');
    }
    // تطابق متوسط المدرسة مع بطاقة «متوسط الدرجات» العلوية (البطاقة مقرّبة لرقم عشري واحد)
    if (cmp.school != null && T.avg.value != null) {
      if (Math.abs(cmp.school - T.avg.value) > 0.06) { cmp.status = ST.review; issues.push(tag + ': متوسط المدرسة في الرسم (' + cmp.school + ') لا يطابق متوسط الدرجات المكتوب (' + T.avg.value + ').'); }
    }
    T.comparison = cmp;
    SERIES.forEach((s) => add('cmp.' + s.id, 'متوسط درجة المختبرين — ' + s.ar + (cmp.year ? ' (' + cmp.year + ')' : ''), cmp[s.id], { status: cmp[s.id] == null ? ST.missing : cmp.status, page: apage }));

    // ── المجالات الفرعية (أعمدة أفقية: القيمة من طول العمود قياسًا إلى المحور 0–100) ──
    const subs = [];
    if (subTitle) {
      const sLo = pos(subTitle), sHi = rankTitle ? pos(rankTitle) : Infinity;
      const sReg = region.filter((c) => pos(c) > sLo && pos(c) < sHi);
      const pgs = Array.from(new Set(sReg.map((c) => c.page).concat([subTitle.page])));
      pgs.forEach((pg) => {
        const rows = {};
        flp(pg).filter((r) => { const hh = r.y1 - r.y0; return hh >= 12 && hh <= 26 && r.x1 - r.x0 > 40 && (pg > subTitle.page || r.y0 > subTitle.y - 2) && !(rankTitle && rankTitle.page === pg && r.y0 > rankTitle.y - 2); }).forEach((r) => { const kk = Math.round(r.y0); (rows[kk] = rows[kk] || []).push(r); });
        const ticks = sReg.filter((c) => c.page === pg && /^(0|20|40|60|80|100)$/.test(c.t));
        const tz = ticks.find((c) => c.t === '0'), t100 = ticks.find((c) => c.t === '100');
        Object.keys(rows).map(Number).sort((a, b) => a - b).forEach((kk) => {
          const rs = rows[kk].slice().sort((a, b) => (b.x1 - b.x0) - (a.x1 - a.x0));
          const bg = rs[0], fg = rs.slice(1).filter((r) => r.x1 - r.x0 < bg.x1 - bg.x0 + 0.5);
          const cy = (bg.y0 + bg.y1) / 2;
          const lab = sReg.filter((c) => c.page === pg && near(c.y, cy, 9) && c.x0 >= bg.x1 - 1 && !/^\d+(\.\d+)?%?$/.test(c.t)).sort((a, b) => a.x0 - b.x0)[0];
          if (!lab) return;
          let st = ST.ok, note = null;
          if (fg.length !== 1) { subs.push({ name: fixSub(lab.t), value: null, status: fg.length ? ST.review : ST.missing, source: 'graphic', page: pg, notes: [fg.length ? 'أكثر من عمود في الصف نفسه؛ لا يُستخرج رقم موثوق.' : 'لا عمود قيمة لهذا المجال.'] }); return; }
          const barW = bg.x1 - bg.x0;
          if (tz && t100) { const axisW = (tz.x0 + tz.w / 2) - (t100.x0 + t100.w / 2); if (Math.abs(axisW - barW) > Math.max(3, barW * 0.015)) { st = ST.review; note = 'عرض خلفية العمود لا يطابق مقياس المحور 0–100.'; } }
          else { note = 'لم تُوجد تسميات المحور للمعايرة؛ اعتُبر عرض الخلفية = 100.'; }
          const v = r1(((fg[0].x1 - fg[0].x0) / barW) * 100);
          subs.push({ name: fixSub(lab.t), value: v, status: st, source: 'graphic', page: pg, notes: ['القيمة غير مكتوبة في البطاقة؛ قُدّرت من طول العمود قياسًا إلى المحور 0–100 (دقتها تقريبية ±0.5).'].concat(note ? [note] : []) });
        });
      });
      subs.forEach((s, i) => add('sub.' + (i + 1), 'متوسط المجال الفرعي «' + s.name + '»', s.value, { source: 'graphic', page: s.page, status: s.status, notes: s.notes.slice() }));
    }
    T.subdomains = subs;

    // ── الترتيب على مستوى المملكة وإدارة التعليم ──────────────
    const rank = { kingdom: null, admin: null };
    const rkReg = rankTitle ? region.filter((c) => pos(c) > pos(rankTitle)) : [];
    if (rankTitle) {
      const entLabels = [{ id: 'kingdom', c: rkReg.filter((c) => c.k === K['المملكة العربية السعودية']).sort((a, b) => pos(a) - pos(b))[0] },
        { id: 'admin', c: rkReg.filter((c) => c.k === K['إدارة التعليم']).sort((a, b) => pos(a) - pos(b))[0] }].filter((e) => e.c);
      entLabels.forEach((e) => {
        const nextLab = entLabels.filter((o) => o !== e && pos(o.c) > pos(e.c)).sort((a, b) => pos(a.c) - pos(b.c))[0];
        const lo = pos(e.c), hi = nextLab ? pos(nextLab.c) : lo + 80;
        const mine = rkReg.filter((c) => pos(c) > lo && pos(c) < hi);
        const txtA = mine.find((c) => c.x1 < 200 && /^%?\s?\d+(?:\.\d+)?\s?%?\s+من\s+أعلى/.test(norm(c.t)) || (c.x1 < 200 && /^%\s?\d+(?:\.\d+)?$/.test(c.t.trim())));
        const txtB = mine.find((c) => c.x1 < 200 && /^[()\s]*\d+[()\s]+من[()\s]+\d+[()\s]*$/.test(norm(c.t)));
        const bar = mine.find((c) => /^\d+(?:\.\d+)?\s?%$/.test(c.t) && c.x0 > 150);
        const pctNum = txtA ? numOf((/(\d+(?:\.\d+)?)/.exec(txtA.t) || [])[1]) : (bar ? numOf(bar.t) : null);
        const nums = txtB ? (norm(txtB.t).match(/\d+/g) || []).map(Number).sort((a, b) => a - b) : [];
        const r = { pct: pctNum, rank: nums.length >= 2 ? nums[0] : null, total: nums.length >= 2 ? nums[1] : null, status: pctNum == null ? ST.missing : ST.ok, source: 'text', page: e.c.page, notes: [] };
        if (r.pct != null && r.rank != null && r.total > 1) {
          const calc = r2(((r.total - r.rank) / (r.total - 1)) * 100);
          if (Math.abs(calc - r.pct) > 0.06) { r.status = ST.review; r.notes.push('النسبة المئوية الترتيبية المكتوبة (' + r.pct + ') لا تطابق المحسوبة من الرتبة (' + calc + ').'); issues.push(tag + ': ترتيب «' + (e.id === 'kingdom' ? 'المملكة' : 'إدارة التعليم') + '» غير متسق مع الرتبة والعدد الكلي.'); }
          else r.calcCheck = calc;
        }
        if (r.pct != null && bar && numOf(bar.t) != null && Math.abs(numOf(bar.t) - r.pct) > 0.06) { r.status = ST.review; r.notes.push('نسبة الشريط (' + numOf(bar.t) + ') تخالف النص (' + r.pct + ').'); }
        rank[e.id] = r;
      });
    }
    T.ranking = rank;
    [['kingdom', 'المملكة'], ['admin', 'إدارة التعليم']].forEach(([k2, ar]) => {
      const r = rank[k2];
      add('rank.' + k2 + '.pct', 'النسبة المئوية الترتيبية — ' + ar, r ? r.pct : null, { status: r ? r.status : ST.missing, page: r ? r.page : h.c.page, notes: r ? r.notes.slice() : [] });
      add('rank.' + k2 + '.pos', 'ترتيب المدرسة — ' + ar, r ? r.rank : null, { unit: 'رتبة', status: r && r.rank != null ? r.status : ST.missing, page: r ? r.page : h.c.page });
      add('rank.' + k2 + '.total', 'عدد المدارس — ' + ar, r ? r.total : null, { unit: 'مدرسة', status: r && r.total != null ? r.status : ST.missing, page: r ? r.page : h.c.page });
    });

    // ── حدود مستويات الأداء (مفتاح البطاقة: «مرتفع - من 75 فأكثر» …) ──────
    const th = {};
    const lv = [['high', 'مرتفع'], ['medium', 'متوسط'], ['low', 'منخفض'], ['veryLow', 'منخفض جدا']];
    region.forEach((c) => {
      const t = norm(c.t); const m = /^(.+?) - (.*\d.*)$/.exec(t); if (!m) return;
      const L = lv.find(([, ar]) => key(ar) === key(m[1])); if (!L) return;
      const n = (m[2].match(/\d+(?:\.\d+)?/g) || []).map(Number);
      if (L[0] === 'high' && n.length === 1) th.high = { min: n[0], text: t };
      else if ((L[0] === 'medium' || L[0] === 'low') && n.length === 2) th[L[0]] = { min: n[0], max: n[1], text: t };
      else if (L[0] === 'veryLow' && n.length === 1) th.veryLow = { max: n[0], text: t };
    });
    T.thresholds = th;
    return T;
  }

  // ═══ التحقق من اكتمال الأساسيات ═══════════════════════════
  /** نص مشكلة عند غياب كل ما يلزم لإنشاء تقرير، وإلا ''. */
  function essentialProblem(res) {
    if (!res || !res.ok) return (res && res.error) || 'تعذّر تحليل الملف.';
    const usable = (res.tests || []).filter((t) => t.tested.value != null || t.avg.value != null || (t.levels || []).some((l) => l.value != null));
    if (!usable.length) return 'تعذّر استخراج نتائج الاختبارات من البطاقة. لم يُنشأ تقرير.';
    return '';
  }

  return { parseCard, essentialProblem, _fixReversedYeh: fixReversedYeh, SCHEMA, ST, ST_AR, SRC_AR, LEVELS, SERIES, TEST_NAMES };
});
