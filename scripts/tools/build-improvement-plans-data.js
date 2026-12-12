'use strict';
/* أداة تطوير (لا تُشحن): تبني app/js/improvement-plans-data.js من
   (1) قائمة المؤشرات المعتمدة في المشروع: server/data/evidence-manifest.json  (النص القديم المعتمد في البرنامج)
   (2) الملفات المرجعية الأربعة المستخرجة إلى scripts/fixtures/improvement-plans-ref/*.json
       (gov-pm / priv-pm / gov-sec / priv-sec) + reference-audit.json  [الاستخراج: scripts/tools/extract-reference-plans.py]
   القواعد (لا مطابقة تقريبية وقت التشغيل):
   • مفتاح الخطة وقت التشغيل = النص الرسمي المطبَّع (النص المرجعي)، والرقم للتحقق والعرض فقط.
   • النص المرجعي هو النص الرسمي. نص المشروع القديم يُحفظ مرادفًا موثقًا (aliases) إن اختلف، ولا يُقبل المرادف إلا إذا
     طابق الرمز نفسه وتشابهت الكلمات (≥ 0.6) — وإلا يفشل البناء ويُطبع السبب (لا يُربط بلا دليل).
   • المحتوى لنفس النص يجب أن يتطابق حرفيًا في كل الملفات المرجعية؛ أي تعارض يوقف البناء.
   • رموز مشوّهة في المصدر («-1-1-5»، «33-1-1-1») تُصحَّح بهوية النص مع المؤشر المعتمد، لا بالرقم.
   • مؤشرا الثانوية (3-1-1-1 الاختبارات التحصيلية، 3-1-1-2 القدرات العامة) خطتان مستقلتان (stage: sec)؛ ومؤشرات 3-1-1-1..6
     للابتدائي/المتوسط (stage: pm) لا تنطبق على الثانوي.
   • الدرجات/المستهدفات التي في الملفات المرجعية (عيّنة) لم تُستخرج ولا تدخل البيانات. */
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const FXDIR = path.join(ROOT, 'scripts/fixtures/improvement-plans-ref');
const CASES = ['gov-pm', 'priv-pm', 'gov-sec', 'priv-sec'];

/** نفس دالة ImprovementPlans.norm حرفيًا: تُستخرج من مصدر improvement-plans.js نفسه (لا نسخة موازية قد تنحرف). */
const norm = (() => {
  const src = fs.readFileSync(path.join(ROOT, 'app/js/improvement-plans.js'), 'utf8');
  const m = src.match(/function norm\(s\) \{[\s\S]*?\n  \}/);
  if (!m) throw new Error('تعذر استخراج norm من improvement-plans.js');
  return new Function('return ' + m[0])();
})();
const jac = (a, b) => { const x = new Set(norm(a).split(' ')), y = new Set(norm(b).split(' ')); let i = 0; x.forEach((w) => { if (y.has(w)) i++; }); return i / (x.size + y.size - i); };
// أرقام غربية وعلامة % لتتسق مع بقية أرقام البرنامج (عرض فقط؛ لا يمس النص الرسمي للمؤشر)
const disp = (x) => (typeof x === 'string' ? x.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/٪/g, '%').replace(/(\d)\s+%/g, '$1%') : Array.isArray(x) ? x.map(disp) : x);
const FIELDS = ['rec', 'init', 'team', 'prog', 'evid', 'ftm', 'per', 'kpi', 'need'];

const man = JSON.parse(fs.readFileSync(path.join(ROOT, 'server/data/evidence-manifest.json'), 'utf8'));
const audit = JSON.parse(fs.readFileSync(path.join(FXDIR, 'reference-audit.json'), 'utf8'));
const fx = {}; CASES.forEach((c) => { fx[c] = JSON.parse(fs.readFileSync(path.join(FXDIR, c + '.json'), 'utf8')); });
const manByKey = new Map(Object.entries(man).map(([code, m]) => [norm(m.text), code]));
const SEC_CODES = ['3-1-1-1', '3-1-1-2'];
const isSecText = (t) => /للمرحلة الثانوية/.test(t);
const errors = [];
// استثناءات موثقة وحيدة لقاعدة المرادف (كلمة واحدة تختلف في المصدر المرجعي نفسه، فيُعتمد المرادف صراحةً لا تقريبًا)
const ACCEPTED_ALIASES = { '4-1-1-1': 'المرجع يكتب «مبنى تعليمي» بدل «مبنى تعليميًا» (عيب إملائي في المصدر المرجعي نفسه: Word وPDF)؛ باقي النص مطابق ويمتد بعبارة «من حيث النوع والخدمات المساندة»' };

// 1) كتالوج النصوص المرجعية: المفتاح = النص المرجعي المطبَّع
const cat = new Map();
const defects = [];
CASES.forEach((c) => fx[c].plans.forEach((p) => {
  const k = norm(p.text);
  let code = p.code;
  if (!code) {
    const m = manByKey.get(k);
    if (!m) { errors.push(`${c}: رمز مشوَّه «${p.codeInSource}» ولا يطابق نصه أي مؤشر معتمد: ${p.text}`); return; }
    code = m; defects.push({ case: c, codeInSource: p.codeInSource, resolvedCode: m, by: 'نص رسمي مطابق (لا بالرقم)' });
  }
  let e = cat.get(k);
  if (!e) { e = { key: k, text: p.text, code, content: {}, cases: [], codesInSource: new Set() }; FIELDS.forEach((f) => { e.content[f] = disp(p[f] == null ? '' : p[f]); }); cat.set(k, e); }
  else {
    if (e.code !== code) errors.push(`تعارض رمز لنفس النص (${e.code} ≠ ${code}) في ${c}: ${p.text}`);
    FIELDS.forEach((f) => { if (JSON.stringify(e.content[f]) !== JSON.stringify(disp(p[f] == null ? '' : p[f]))) errors.push(`تعارض محتوى «${f}» لنفس النص في ${c} للمؤشر ${code}`); });
  }
  e.cases.push(c); e.codesInSource.add(p.codeInSource);
}));
// جدول قياس النواتج = البرامج نفسها (لا حقل مستقل في البيانات). نقص صفوف الجدول عيب مصدر يُسجَّل ولا يُنقل؛ غير ذلك خطأ.
const sourceDefects = [];
CASES.forEach((c) => fx[c].plans.forEach((p) => {
  if (JSON.stringify(p.meas) === JSON.stringify(p.prog)) return;
  const sub = p.meas.every((x, i) => x === p.prog[i]) && p.meas.length < p.prog.length;
  if (sub) sourceDefects.push({ case: c, code: p.code || p.codeInSource, kind: 'MEASUREMENT_TABLE_MISSING_ROWS', detail: `جدول قياس النواتج فيه ${p.meas.length} من ${p.prog.length} برامج؛ اعتُمدت البرامج الخمسة كما في بقية الملفات` });
  else errors.push(`جدول قياس النواتج ≠ البرامج في ${c} للمؤشر ${p.code || p.codeInSource}`);
}));

// 2) خطط المؤشرات المعتمدة في المشروع (52) + مؤشرا الثانوية
const plans = [];
const usedKeys = new Set();
const aliasPairs = [];
for (const code of Object.keys(man).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))) {
  const m = man[code];
  let e = cat.get(norm(m.text)), via = 'official';
  if (e && e.code !== code) { errors.push(`نص ${code} يطابق خطة برمز آخر ${e.code}`); continue; }
  if (!e) {
    const cands = [...cat.values()].filter((x) => x.code === code && !(SEC_CODES.includes(code) && isSecText(x.text)) && !usedKeys.has(x.key));
    if (cands.length !== 1) { errors.push(`لا خطة مرجعية مطابقة للمؤشر ${code}: ${m.text} (مرشحون ${cands.length})`); continue; }
    e = cands[0]; via = 'alias';
    const j = jac(m.text, e.text);
    const pt = new Set(norm(m.text).split(' ')), rt = new Set(norm(e.text).split(' ')); const contained = [...pt].every((w) => rt.has(w));
    if (j < 0.6 && !contained && !ACCEPTED_ALIASES[code]) { errors.push(`مرادف مرفوض للمؤشر ${code}: تشابه ${j.toFixed(2)}\n   المشروع: ${m.text}\n   المرجع : ${e.text}`); continue; }
    aliasPairs.push({ code, projectText: m.text, referenceText: e.text, similarity: Math.round(j * 100) / 100, referenceExtendsProject: contained, acceptedBy: ACCEPTED_ALIASES[code] || null });
  }
  usedKeys.add(e.key);
  plans.push({ code, text: e.text, ...(norm(e.text) === norm(m.text) ? {} : { legacyText: m.text }), priv: !!m.priv, stage: code.startsWith('3-1-1-') ? 'pm' : 'all',
    aliases: norm(e.text) === norm(m.text) ? [] : [m.text], tplStd: fx['gov-pm'].plans.find((p) => norm(p.text) === e.key)?.std || [...CASES].map((c) => fx[c].plans.find((p) => norm(p.text) === e.key)).filter(Boolean)[0].std,
    init: e.content.init, rec: e.content.rec, team: e.content.team, prog: e.content.prog, evid: e.content.evid, ftm: e.content.ftm, per: e.content.per, kpi: e.content.kpi, need: e.content.need,
    src: { cases: e.cases.slice().sort(), via } });
}
// مؤشرا الثانوية
const secEntries = [...cat.values()].filter((x) => SEC_CODES.includes(x.code) && isSecText(x.text)).sort((a, b) => a.code.localeCompare(b.code));
if (secEntries.length !== 2) errors.push('متوقع مؤشران خاصان بالثانوية، وُجد ' + secEntries.length);
secEntries.forEach((e) => {
  usedKeys.add(e.key);
  plans.push({ code: e.code, text: e.text, priv: false, stage: 'sec', aliases: [], tplStd: fx['priv-sec'].plans.find((p) => norm(p.text) === e.key).std,
    init: e.content.init, rec: e.content.rec, team: e.content.team, prog: e.content.prog, evid: e.content.evid, ftm: e.content.ftm, per: e.content.per, kpi: e.content.kpi, need: e.content.need,
    src: { cases: e.cases.slice().sort(), via: 'official' } });
});
const orphan = [...cat.values()].filter((x) => !usedKeys.has(x.key));
orphan.forEach((x) => errors.push(`خطة مرجعية بلا مؤشر معتمد في المشروع: ${x.code} ${x.text}`));

// 3) ما يوجد في PDF فقط (من التدقيق) يُسجَّل في مصدر الخطة
Object.entries(audit.cases).forEach(([c, a]) => (a.pdfOnlyPlans || []).forEach((x) => {
  const pl = plans.find((p) => norm(p.text) === norm(x.text)); if (!pl) { errors.push('خطة PDF فقط بلا خطة: ' + x.text); return; }
  (pl.src.pdfOnlyIn = pl.src.pdfOnlyIn || []).push(c);
}));

// 4) تغطية كل حالة من الحالات الست (عدد المؤشرات المنطبقة وأصل خطة كل منها)
const coverage = {};
for (const type of ['gov', 'private']) for (const fam of ['pm', 'sec']) {
  const fileCase = (type === 'gov' ? 'gov-' : 'priv-') + fam;
  const req = plans.filter((p) => (p.stage === 'all' || p.stage === fam) && !(type === 'gov' && p.priv));
  const own = req.filter((p) => p.src.cases.includes(fileCase));
  const viaPdf = req.filter((p) => !p.src.cases.includes(fileCase) && (p.src.pdfOnlyIn || []).includes(fileCase));
  const reused = req.filter((p) => !p.src.cases.includes(fileCase) && !(p.src.pdfOnlyIn || []).includes(fileCase));
  coverage[type + '|' + fam] = { fileCase, required: req.length, ownWord: own.length, pdfOnly: viaPdf.map((p) => p.code), reusedFromOtherCase: reused.map((p) => ({ code: p.code, from: p.src.cases })) };
}

if (errors.length) { console.error('✘ فشل البناء:\n - ' + errors.join('\n - ')); process.exit(1); }

const stageProfile = {
  note: 'الثانوي: مؤشران بدل ستة. الابتدائي/المتوسط: مؤشرات 3-1-1-1..6. الرمز يتكرر بين المرحلتين لنصّين مختلفين فلا يكفي مفتاحًا.',
  sec: { texts: Object.fromEntries(secEntries.map((e) => [e.code, e.text])), removed: ['3-1-1-1', '3-1-1-2', '3-1-1-3', '3-1-1-4', '3-1-1-5', '3-1-1-6'].filter((c) => !SEC_CODES.includes(c)) },
};
const officialTexts = Object.fromEntries(plans.filter((p) => p.stage !== 'sec').map((p) => [p.code, p.text]));
const meta = {
  source: 'خطط التحسين المرجعية (Word + PDF) للحالات الأربع: الابتدائي/المتوسط × حكومي/أهلي، الثانوي × حكومي/أهلي',
  plans: plans.length, privateOnly: plans.filter((p) => p.priv).length, aliasCount: plans.filter((p) => p.aliases.length).length,
  secondaryOnly: plans.filter((p) => p.stage === 'sec').length, cases: CASES.map((c) => ({ case: c, label: fx[c].label, docxSha256: fx[c].sources.docx.sha256, pdfSha256: fx[c].sources.pdf.sha256, pdfPages: fx[c].sources.pdf.pages, docxPlans: audit.cases[c].docxPlans, pdfPlanBlocks: audit.cases[c].pdfPlanBlocks })),
  coverage, codeDefectsResolved: defects, sourceDefects, aliasPairs,
};
const out = '/* مولَّد آليًا بـ scripts/tools/build-improvement-plans-data.js — لا يُعدَّل يدويًا.\n   المصدر: الملفات المرجعية الأربعة (محتوى الخطط والنص الرسمي) + قائمة مؤشرات المشروع. المفتاح وقت التشغيل = النص الرسمي المطبَّع، لا الرقم.\n   لا درجات ولا مستهدفات في هذا الملف: تأتي من تقرير الهيئة المرفوع ومستهدفات المدرسة. */\n(function (root, factory) {\n  if (typeof module === \'object\' && module.exports) module.exports = factory();\n  else root.ImprovementPlansData = factory();\n})(typeof self !== \'undefined\' ? self : this, function () {\n  \'use strict\';\n  return ' + JSON.stringify({ meta, stageProfile, officialTexts, plans }, null, 1) + ';\n});\n';
fs.writeFileSync(path.join(ROOT, 'app/js/improvement-plans-data.js'), out);
console.log('plans', plans.length, 'private-only', plans.filter((p) => p.priv).length, 'aliases', plans.filter((p) => p.aliases.length).length, 'secondary-only', secEntries.length);
console.log('code defects resolved:', JSON.stringify(defects));
console.log('coverage:', JSON.stringify(coverage));
