/* ════════════════════════════════════════════════════════════
   ImprovementPlans — مكتبة «خطة تحسين لكل مؤشر» والربط بالنص الرسمي (مصدر واحد للواجهة والتقرير والعرض القيادي)
   ────────────────────────────────────────────────────────────
   • لكل مؤشر منطبق خطة مستقلة محتواها من الملفات المرجعية الأربعة (improvement-plans-data.js). المنطبق يتبع نوع المدرسة والمرحلة:
     ابتدائي/متوسط: 49 حكومي / 52 أهلي · ثانوي: 45 حكومي / 48 أهلي (مؤشران بدل ستة في نواتج التعلم 3-1-1).
   • الربط بالنص الرسمي المطبَّع فقط (إزالة التشكيل والتطويل وعلامات الترقيم وتوحيد المسافات وصور الألف/الياء/التاء المربوطة).
     الرقم للعرض والتحقق فقط ولا يُستعمل مفتاحًا. لا تطابق تقريبي: النص غير المطابق يُعرض في «تقرير التحقق» ولا يُمنح خطة بديلة.
   • النص المرجعي هو النص الرسمي؛ صياغة المشروع القديمة تُسجَّل مرادفًا موثقًا (aliases) وتُطابَق به المطابقة التامة بعد التطبيع.
   • الرمز 3-1-1-1/3-1-1-2 يتكرر بين المرحلتين لنصّين مختلفين، لذلك تُحدَّد القائمة والنص بالمرحلة (applyStage) قبل الربط، ولا تُنقل نتيجة
     أو مستهدف بين المرحلتين بتشابه الرمز.
   • مستوى الأداء يحدد «نوع الخطة» (استدامة/تطوير/علاجية) بعتبات البرنامج نفسها (90/75/50) دون عتبات جديدة.
   • المستهدفات والفجوات لا تُعرض رسمية إلا من المستهدفات المعتمدة في البرنامج؛ وإلا «غير متاح».
   الوحدة بلا اعتماد على DOM (متصفح + Node).
   ════════════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./improvement-plans-data.js'), require('./improvement-plans-ecse-data.js'));
  else root.ImprovementPlans = factory(root.ImprovementPlansData, root.ImprovementPlansEcSeData);
})(typeof self !== 'undefined' ? self : this, function (DATA, ES) {
  'use strict';

  const TBD = 'غير متاح';
  const REF = 90; // حد «التميز» في مفتاح التقرير — مرجع مقارنة وليس مستهدفًا معتمدًا
  const codeCmp = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true });

  /** تطبيع آمن للنص الرسمي: لا يغيّر المعنى ولا يدمج نصوصًا مختلفة (يُتحقق من غياب التصادم في الاختبار). */
  function norm(s) {
    return String(s == null ? '' : s)
      .normalize('NFKC')
      .replace(/[​-‏‪-‮⁦-⁩﻿ ]/g, ' ')
      .replace(/[ـً-ٰٟۖ-ۭ]/g, '')       // تطويل + تشكيل
      .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
      .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
      .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')                               // علامات الترقيم → مسافة
      .replace(/\s+/g, ' ').trim();
  }

  // ── الفهرس: النص الرسمي المطبَّع ← الخطة ─────────────────────
  ES = ES || { plans: [], lists: { ec: [], se: [] }, applicability: {}, meta: {} };
  // خطط الحكومي/الأهلي (المرجعية) + خطط الطفولة المبكرة/التربية الخاصة الجديدة (fams) — الفهرس واحد بالنص الرسمي المطبَّع
  const PLANS = DATA.plans.concat(ES.plans);
  const index = new Map(), collisions = [];
  function put(key, plan, via) {
    if (!key) return;
    const ex = index.get(key);
    if (ex && ex.plan !== plan) collisions.push({ key, a: ex.plan.code, b: plan.code });
    else if (!ex) index.set(key, { plan, via });
  }
  PLANS.forEach((p) => { put(norm(p.text), p, 'official'); });
  PLANS.forEach((p) => p.aliases.forEach((a) => put(norm(a), p, 'alias')));

  /** مطابقة تامة بعد التطبيع فقط. */
  function lookup(text) {
    const k = norm(text); if (!k) return null;
    const hit = index.get(k);
    return hit ? { plan: hit.plan, via: hit.via } : null;
  }
  /** مرشحون متشابهون — للتقرير فقط؛ لا يُربط بهم أبدًا. */
  function suggest(text, max = 3) {
    const a = new Set(norm(text).split(' ').filter(Boolean)); if (!a.size) return [];
    const out = [];
    PLANS.forEach((p) => {
      const b = new Set(norm(p.text).split(' ').filter(Boolean)); let inter = 0; a.forEach((w) => { if (b.has(w)) inter++; });
      const j = inter / (a.size + b.size - inter);
      if (j >= 0.6) out.push({ code: p.code, text: p.text, similarity: Math.round(j * 100) / 100 });
    });
    return out.sort((x, y) => y.similarity - x.similarity).slice(0, max);
  }
  const isPrivateOnly = (text) => { const h = lookup(text); return !!(h && h.plan.priv); };
  const isEcSe = (t) => t === 'ec' || t === 'se';
  const supports = () => true;   // الحكومي/الأهلي والطفولة المبكرة/التربية الخاصة كلها مدعومة؛ نوع غير معروف يُعامل كالحكومي/الأهلي
  const planFams = (p) => p.fams || null;      // null = خطة مرجعية للحكومي/الأهلي
  // ── المرحلة: الابتدائي/المتوسط (pm) · الثانوي (sec). غير ذلك (رياض/تربية خاصة/غير محددة) خارج نطاق المراجع ويُعامل كـ pm مع تنبيه ──
  const SP = DATA.stageProfile || { sec: { texts: {}, removed: [] } };
  const STAGE_CODES = ['3-1-1-1', '3-1-1-2', '3-1-1-3', '3-1-1-4', '3-1-1-5', '3-1-1-6']; // رموز تتغير هويتها بين المرحلتين
  function stageInfo(label, schoolType) {
    const t = String(label == null ? '' : label).trim();
    if (isEcSe(schoolType)) return { family: schoolType, known: true, inScope: true, label: t, fixed: true };   // قوائم النوعين مستقلة ولا تتبع الابتدائي/المتوسط/الثانوي
    if (t === 'ثانوي') return { family: 'sec', known: true, inScope: true, label: t };
    if (t === 'ابتدائي' || t === 'متوسط') return { family: 'pm', known: true, inScope: true, label: t };
    if (t === 'رياض الأطفال' || t === 'تربية خاصة') return { family: 'pm', known: true, inScope: false, label: t };
    return { family: 'pm', known: false, inScope: !t ? true : false, label: t };
  }
  const stageFamilyOf = (label) => stageInfo(label).family;
  const normFam = (f) => (f === 'sec' ? 'sec' : 'pm');
  const planApplies = (p, schoolType, fam) => !p.fams && !(schoolType === 'gov' && p.priv) && (p.stage === 'all' || p.stage === normFam(fam));
  /** قائمة مؤشرات النوع الرسمية (الطفولة المبكرة/التربية الخاصة) كما في الملفين الرسميين. */
  const officialList = (t) => (isEcSe(t) ? ES.lists[t] : []);
  /** الخطط المنطبقة: للنوعين الجديدين = خطة كل مؤشر رسمي (بالنص لا بالرقم)؛ وللحكومي/الأهلي قائمتهما المعتادة (دون أي خطة جديدة). */
  const expectedFor = (schoolType, fam) => {
    if (isEcSe(schoolType)) { const out = [], seenP = new Set(); officialList(schoolType).forEach((o) => { const h = lookup(o.text); if (h && !seenP.has(h.plan.code)) { seenP.add(h.plan.code); out.push(h.plan); } }); return out; }
    return PLANS.filter((p) => planApplies(p, schoolType, fam));
  };
  const OFFICIAL = DATA.officialTexts || {};
  /** النص الرسمي (المرجعي) للرمز حسب المرحلة، أو null. */
  const officialText = (code, fam) => (normFam(fam) === 'sec' && SP.sec.texts[code]) || OFFICIAL[code] || null;
  /**
   * يعيد نسخة من هيكل المجالات بنصوص المؤشرات الرسمية (المرجعية) للمرحلة، دون تعديل الأصل.
   * الثانوي: يبقى 3-1-1-1 و3-1-1-2 بنصّيهما الثانويين وتُحذف 3-1-1-3..6. يُستعمل في التحليل فقط (لا يمس هيكل الشواهد).
   */
  function applyStage(domains, schoolType, fam) {
    if (isEcSe(schoolType) || !Array.isArray(domains)) return domains;   // نصوص النوعين الرسمية قائمة بذاتها؛ لا تُستبدل بنصوص الحكومي/الأهلي بتشابه الرمز
    const f = normFam(fam), drop = new Set(f === 'sec' ? SP.sec.removed : []);
    return domains.map((d) => Object.assign({}, d, { standards: d.standards.map((s) => Object.assign({}, s, {
      indicators: s.indicators.filter((i) => !drop.has(i.code)).map((i) => { const t = officialText(i.code, f); return t ? Object.assign({}, i, { txt: t }) : i; }),
    })) }));
  }

  // ── نوع الخطة بحسب مستوى الأداء (عتبات البرنامج 90/75/50) ─────────
  const MODES = {
    sustain: { ar: 'استدامة وتعزيز', short: 'استدامة', color: '079455', tint: 'E6F6EE', rank: 3, cadence: 'متابعة فصلية',
      focus: 'الأداء في مستوى التميز: تُنفَّذ برامج الخطة بوصفها ممارسات مستدامة، وتُوثَّق الأدلة والممارسات الناجحة لتعميمها والحفاظ على المستوى.' },
    develop: { ar: 'تطوير', short: 'تطوير', color: '1570EF', tint: 'E8F0FE', rank: 2, cadence: 'متابعة شهرية',
      focus: 'الأداء في مستوى التقدم: تُنفَّذ برامج الخطة كاملة مع تحليل ما حال دون بلوغ التميز، ومتابعة شهرية لقياس القرب من مرجع التميز.' },
    remedial: { ar: 'علاجية', short: 'علاجية', color: 'D92D20', tint: 'FDECEB', rank: 1, cadence: 'متابعة شهرية مكثفة',
      focus: 'الأداء دون مستوى التقدم: تبدأ الخطة بتشخيص أسباب الانخفاض (أول برامج الخطة)، ثم تُنفَّذ بقية البرامج بمتابعة مكثفة وتقرير علاجي دوري.' },
    unknown: { ar: 'تُحدد بعد تأكيد النتيجة', short: 'غير محدد', color: '4A596C', tint: 'F3F6FA', rank: 4, cadence: TBD,
      focus: 'لا تتوفر نتيجة لهذا المؤشر في تقرير الهيئة؛ تُعرض خطة المؤشر كما هي، ويُحدد نوعها (استدامة/تطوير/علاجية) بعد تأكيد النتيجة.' },
  };
  const modeOf = (status) => (status === 'excellent' ? 'sustain' : status === 'progress' ? 'develop' : (status === 'launch' || status === 'prep') ? 'remedial' : 'unknown');
  const statusOf = (v) => (v == null ? null : v >= 90 ? 'excellent' : v >= 75 ? 'progress' : v >= 50 ? 'launch' : 'prep');
  const URGENCY = { prep: 'عاجلة', launch: 'عالية', progress: 'متوسطة', excellent: 'استدامة' };
  const r2 = (v) => Math.round(v * 100) / 100;

  function planView(plan, o) {
    const mode = o.mode, mi = MODES[mode];
    const T0 = o.target;                    // مستهدف معتمد من البرنامج أو null
    const okV = typeof o.value === 'number' && isFinite(o.value);
    const isDef = !(typeof T0 === 'number' && isFinite(T0)) && okV;   // مستهدف افتراضي محسوب داخليًا: min(100, الحالي + 10)
    const T = isDef ? Math.min(100, o.value + 10) : T0;
    return {
      origin: plan.src && plan.src.origin === 'new' ? 'new' : 'reference',   // new = خطة مُعدّة حديثًا لمؤشر النوعين الجديدين (ليست من ملفات الخطط المرجعية)
      initiative: plan.init, recommendation: plan.rec, programs: plan.prog.slice(), evidence: plan.evid.slice(), team: plan.team.slice(),
      followTeam: plan.ftm, period: plan.per, kpi: plan.kpi, needs: plan.need === '—' ? '' : plan.need,
      mode, modeLabel: mi.ar, modeShort: mi.short, modeColor: mi.color, modeTint: mi.tint, focus: mi.focus,
      cadence: mode === 'remedial' && o.status === 'prep' ? 'متابعة أسبوعية' : mi.cadence,
      urgency: o.status ? URGENCY[o.status] : TBD,
      target: T, targetDefault: isDef, targetText: T != null ? r2(T) + '%' : TBD,
      targetSource: isDef ? 'مستهدف افتراضي محسوب داخليًا (النتيجة الحالية + 10 نقاط بحد أقصى 100%) — غير معتمد من الهيئة' : T != null ? 'مستهدف معتمد في البرنامج' : (o.targetHeld ? 'غير معتمد — لا ينتقل مستهدف مؤشر الابتدائي/المتوسط إلى مؤشر الثانوية؛ ' + TBD : 'غير معتمد — ' + TBD),
      gapToTarget: T != null && o.value != null ? r2(Math.max(0, T - o.value)) : null,
      gapToRef: o.value != null ? r2(Math.max(0, REF - o.value)) : null,
    };
  }

  /**
   * يبني قائمة خطط كل المؤشرات المنطبقة على المدرسة من نموذج التحليل M (مخرجات AnalysisView.buildModel).
   * opts.targets: ناتج /api/targets (اختياري). لا قيم افتراضية؛ لا خطة بديلة لنص غير مطابق.
   */
  function build(M, opts) {
    opts = opts || {};
    const schoolType = M.schoolType;
    const ecse = isEcSe(schoolType);
    const stage = ecse ? stageInfo(M.stageLabel, schoolType) : (M.stage || stageInfo(M.stageLabel));
    const sfam = ecse ? schoolType : normFam(stage.family);
    const rs = ecse ? { family: null, mismatch: false } : (M.reportStage || { family: null, mismatch: false });   // الطفولة المبكرة/التربية الخاصة: لا مرحلة تقرير تُقارَن   // مرحلة التقرير المرفوع (من ختم التحليل أو من رموزه)
    const fam = opts.targets && opts.targets.targets ? opts.targets.targets : {};
    // المستهدف المحفوظ مفتاحه الرمز فقط: لا يُستعمل لمؤشرات تتغير هويتها بالمرحلة إلا حيث الهوية مثبتة (الابتدائي/المتوسط)،
    // ولا يُنقل إلى مؤشر الثانوية بتشابه الرمز.
    const tgt = (code) => { if (sfam === 'sec' && STAGE_CODES.includes(code)) return null; const t = fam['indicator:' + code]; return t && typeof t.value === 'number' ? t.value : null; };
    const res = { schoolType, stage: { family: sfam, label: stage.label || '', known: !!stage.known, inScope: stage.inScope !== false }, reportStage: rs, supported: supports(schoolType), items: [], unmatched: [], excluded: [], duplicates: [], ambiguities: [], collisions: collisions.slice(), notes: [] };
    if (ecse) {
      res.notes.push('قائمة المؤشرات الرسمية لمدارس ' + (schoolType === 'ec' ? 'الطفولة المبكرة - رياض الأطفال' : 'التربية الخاصة') + ' مستقلة عن قوائم الابتدائي/المتوسط/الثانوي؛ تُعاد خطة الحكومي/الأهلي فقط حيث يتطابق نص المؤشر الرسمي، وما عداه له خطة مُعدّة حديثًا لهذا المؤشر.');
      Object.entries(ES.applicability[schoolType] || {}).forEach(([k, v]) => res.notes.push('ملاحظة انطباق من الملف الرسمي — المؤشرات ' + k + ': ' + v + '.'));
    }
    if (stage.inScope === false) res.notes.push(stage.known ? 'المرحلة «' + stage.label + '» خارج نطاق الملفات المرجعية (ابتدائي/متوسط/ثانوي)؛ عُرضت خطط الابتدائي/المتوسط للمؤشرات المشتركة.' : 'المرحلة الدراسية غير محددة أو غير معروفة؛ عُرضت خطط الابتدائي/المتوسط.');
    if (rs.mismatch) res.notes.push(rs.message || 'التقرير المرفوع يخص مرحلة مختلفة عن المرحلة الحالية للمدرسة؛ لا تُنسب نتائج مؤشرات نواتج التحصيل (3-1-1) إلى المرحلة الحالية. ارفع تقرير المرحلة الحالية.');
    if (!res.supported) {
      res.notes.push('مكتبة خطط المؤشرات معتمدة لمعايير المدارس الحكومية والأهلية؛ نوع المدرسة الحالي له معايير مستقلة لا تشملها هذه المكتبة.');
      return finish(res, M);
    }
    const seen = new Map();
    const push = (src, ind, absent) => {
      const text = ind.text || '';
      if (schoolType === 'gov' && ind.priv) { res.excluded.push({ code: ind.code, text, reason: 'مؤشر خاص بالمدارس الأهلية وغير منطبق على المدرسة الحكومية' }); return; }
      let hit = lookup(text);
      const stageHeld = !absent && rs.mismatch && STAGE_CODES.includes(ind.code);   // نتيجة تقرير مرحلة أخرى: لا تُنسب
      const value = absent || stageHeld ? null : ind.value;
      const status = absent || stageHeld ? null : (ind.status || statusOf(value));
      if (hit && hit.plan.fams && !hit.plan.fams.includes(schoolType)) { res.excluded.push({ code: ind.code, text, reason: 'خطة مُعدّة لنوع مدرسة آخر (الطفولة المبكرة/التربية الخاصة) ولا تنطبق على النوع الحالي' }); return; }
      if (hit && !ecse && hit.plan.stage !== 'all' && hit.plan.stage !== sfam) { res.excluded.push({ code: ind.code, text, reason: 'خطة مرحلة أخرى لا تنطبق على المرحلة الحالية' }); return; }
      const it = {
        key: norm(text), code: ind.code, text, domainId: String(ind.domainId), stdId: ind.stdId, domainName: ind.domainName || '', stdName: ind.stdName || '',
        value, status, hasResult: value != null, source: src, priv: !!ind.priv, ev: ind.ev || null, review: !!ind.review, corrected: !!ind.corrected,
        matched: !!hit, via: hit ? hit.via : null, plan: null, mode: null, view: null, stageHeld,
      };
      if (hit) {
        if (seen.has(hit.plan.code)) res.duplicates.push({ code: ind.code, text, plan: hit.plan.code, firstCode: seen.get(hit.plan.code) });
        seen.set(hit.plan.code, ind.code);
        it.plan = hit.plan; it.mode = modeOf(status);
        it.view = planView(hit.plan, { mode: it.mode, status, value, target: tgt(ind.code), targetHeld: sfam === 'sec' && STAGE_CODES.includes(ind.code) });
      } else {
        res.unmatched.push({ code: ind.code, text, reason: text ? 'لا توجد خطة مرجعية مطابقة لهذا المؤشر (النص الرسمي لا يطابق أي خطة بعد التطبيع؛ لا ربط تقريبي)' : 'نص المؤشر غير متاح' });
        const sg = suggest(text); if (sg.length) res.ambiguities.push({ code: ind.code, text, candidates: sg });
      }
      res.items.push(it);
    };
    (M.inds || []).filter((i) => i.code && !i.matched && sfam === 'sec' && SP.sec.removed.includes(i.code)).forEach((i) => res.excluded.push({ code: i.code, text: i.text || '', reason: 'مؤشر خاص بالابتدائي/المتوسط وغير منطبق على المرحلة الثانوية' }));
    (M.inds || []).filter((i) => i.code && i.matched).forEach((i) => push('report', i, false));
    (M.absent || []).forEach((a) => push('absent', { code: a.code, text: a.text, domainId: a.domainId, stdId: a.stdId, domainName: (M.domMap && M.domMap[a.domainId] && M.domMap[a.domainId].name) || '', stdName: (M.stdMap && M.stdMap[a.stdId] && M.stdMap[a.stdId].name) || '', priv: isPrivateOnly(a.text) }, true));
    res.items.sort((a, b) => Number(a.domainId) - Number(b.domainId) || codeCmp(a.stdId, b.stdId) || codeCmp(a.code, b.code));
    return finish(res, M);
  }

  function finish(res, M) {
    const exp = expectedFor(res.schoolType, res.stage && res.stage.family);
    const linkedItems = res.items.filter((i) => i.matched);
    const coverage = new Set(linkedItems.map((i) => i.plan.code));
    const missingPlans = exp.filter((p) => !coverage.has(p.code)).map((p) => ({ code: p.code, text: p.text }));
    const counts = { sustain: 0, develop: 0, remedial: 0, unknown: 0 };
    linkedItems.forEach((i) => { counts[i.mode]++; });
    res.verify = {
      schoolType: res.schoolType, stage: res.stage, reportStage: res.reportStage, stageHeld: res.items.filter((i) => i.stageHeld).length, supported: res.supported, expected: exp.length, listed: res.items.length, linked: linkedItems.length,
      viaOfficial: linkedItems.filter((i) => i.via === 'official').length, viaAlias: linkedItems.filter((i) => i.via === 'alias').length,
      privateOnlyListed: res.items.filter((i) => i.matched && i.plan.priv).length, withoutResult: res.items.filter((i) => !i.hasResult).length,
      unmatched: res.unmatched.length, duplicates: res.duplicates.length, excluded: res.excluded.length, missingPlans, counts,
      ok: res.supported && res.items.length === exp.length && linkedItems.length === exp.length && !res.unmatched.length && !res.duplicates.length && !missingPlans.length && !res.collisions.length,
    };
    // تجميعات مشتقة من الخطط نفسها (مصدر واحد للتقرير والعرض)
    const byTeam = new Map(), byPeriod = new Map(), byInit = [];
    linkedItems.forEach((i) => {
      i.view.team.forEach((t) => byTeam.set(t, (byTeam.get(t) || 0) + 1));
      byPeriod.set(i.view.period, (byPeriod.get(i.view.period) || 0) + 1);
    });
    res.agg = {
      teams: [...byTeam.entries()].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name, 'ar')),
      periods: [...byPeriod.entries()].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n),
      followTeams: [...new Set(linkedItems.map((i) => i.view.followTeam))],
    };
    void byInit;
    /** أولويات التحسين: العلاجية أولًا (الأدنى نتيجة)، ثم التطوير، ثم الاستدامة؛ ما بلا نتيجة في النهاية. */
    res.priority = linkedItems.slice().sort((a, b) => MODES[a.mode].rank - MODES[b.mode].rank || (a.value == null ? 101 : a.value) - (b.value == null ? 101 : b.value) || codeCmp(a.code, b.code));
    res.byCode = {}; res.items.forEach((i) => { res.byCode[i.code] = i; });
    return res;
  }

  return { build, lookup, suggest, norm, modeOf, MODES, TBD, REF, supports, isEcSe, officialList, expectedFor, stageInfo, stageFamilyOf, applyStage, officialText, STAGE_CODES, plans: PLANS, stageProfile: SP, meta: DATA.meta, ecseMeta: ES.meta, ecseApplicability: ES.applicability, _collisions: collisions };
});
