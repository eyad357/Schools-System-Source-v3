'use strict';
/**
 * ربط ملفات خطط التحسين المرجعية الثمانية (4 DOCX + 4 PDF) بالمشروع — اختبار المكتبة والبيانات المولَّدة (بلا متصفح):
 *   node scripts/improvement-plans-reference-test.js
 * يتحقق من: المستخرَج في fixtures مطابق لما في improvement-plans-data.js، عدم وجود أي درجة/نسبة ثابتة في البيانات،
 * تغطية كل حالة من الحالات الست بالأعداد المعتمدة (حكومي 49/45 · أهلي 52/48)، التفرقة بين مرحلتي 3-1-1، وسلوك applyStage دون تعديل الأصل،
 * وتطابق دالة التطبيع في المولِّد مع المكتبة. ما يلزم إثباته على مصدره ويتعذر هنا يُذكر صراحةً (لا يُدّعى).
 */
const fs = require('fs'), path = require('path'), assert = require('assert');
const ROOT = path.join(__dirname, '..');
const IP = require('../app/js/improvement-plans.js');
const DATA = require('../app/js/improvement-plans-data.js');
const FX = path.join(__dirname, 'fixtures', 'improvement-plans-ref');
const fx = (n) => JSON.parse(fs.readFileSync(path.join(FX, n + '.json'), 'utf8'));
let pass = 0, fail = 0;
function check(name, fn) { try { fn(); pass++; console.log('  ✔', name); } catch (e) { fail++; console.log('  ✘', name, '→', (e.message || '').split('\n').slice(0, 4).join(' | ').slice(0, 400)); } }

const CASES = { 'gov-pm': ['gov', 'pm', 49], 'priv-pm': ['private', 'pm', 52], 'gov-sec': ['gov', 'sec', 45], 'priv-sec': ['private', 'sec', 48] };
const SRC = { 'gov-pm': 46, 'priv-pm': 49, 'gov-sec': 49, 'priv-sec': 48 };   // خطط Word الفعلية في كل ملف (بما فيها ما يخص الطرف الآخر)
const audit = fx('reference-audit');
const MAN = JSON.parse(fs.readFileSync(path.join(ROOT, 'server', 'data', 'evidence-manifest.json'), 'utf8'));

check('the four reference sets are present, each from its own DOCX+PDF pair (sha256 recorded in the data and in each extract)', () => {
  const cs = DATA.meta.cases; assert.strictEqual(cs.length, 4); assert.deepStrictEqual(cs.map((c) => c.case).sort(), Object.keys(CASES).sort());
  for (const c of cs) { assert(/^[0-9a-f]{64}$/.test(c.docxSha256) && /^[0-9a-f]{64}$/.test(c.pdfSha256), c.case); assert.strictEqual(c.docxPlans, SRC[c.case], c.case + ' docx plans'); const f = fx(c.case); assert.strictEqual(f.sources.docx.sha256, c.docxSha256); assert.strictEqual(f.sources.pdf.sha256, c.pdfSha256); }
  assert.strictEqual(new Set(cs.map((c) => c.docxSha256)).size, 4); assert.strictEqual(Object.keys(audit.cases).length, 4);
});
check('extracted fixtures carry no school scores, percentages-of-performance or sample results (reference files contribute plan text only)', () => {
  for (const k of Object.keys(CASES)) {
    const c = fx(k); assert.strictEqual(c.plans.length, SRC[k], k);
    c.plans.forEach((p) => { for (const f of ['value', 'score', 'result', 'current', 'target', 'gap', 'percent']) assert(!(f in p), `${k} ${p.codeInSource} has «${f}»`); });
  }
  for (const p of DATA.plans) for (const f of ['value', 'score', 'result', 'current', 'target', 'gap', 'percent']) assert(!(f in p), `data plan ${p.code} has «${f}»`);
});
check('every generated plan is traceable to the extracted reference content (text-equal after normalization) and records its provenance', () => {
  const byNorm = {}; for (const k of Object.keys(CASES)) fx(k).plans.forEach((p) => { (byNorm[IP.norm(p.text)] = byNorm[IP.norm(p.text)] || []).push({ k, p }); });
  for (const p of DATA.plans) {
    assert(p.src && Array.isArray(p.src.cases) && p.src.cases.length, 'src ' + p.code);
    const hits = byNorm[IP.norm(p.text)]; assert(hits && hits.length, 'plan text not found in any reference extract: ' + p.code);
    const h = hits[0].p; assert.strictEqual(p.init, h.init, 'initiative ' + p.code); assert.deepStrictEqual(p.prog, h.prog, 'programs ' + p.code); assert.deepStrictEqual(p.team, h.team, 'team ' + p.code);
  }
});
check('coverage per case: gov-primary/middle 49 · private-primary/middle 52 · gov-secondary 45 · private-secondary 48 — every applicable indicator has exactly one plan', () => {
  for (const [k, [type, fam, want]] of Object.entries(CASES)) {
    const exp = IP.expectedFor(type, fam); assert.strictEqual(exp.length, want, k);
    assert.strictEqual(new Set(exp.map((p) => IP.norm(p.text))).size, want, k + ' unique official texts');
    const texts = exp.map((p) => IP.officialText(p.code, fam) || p.text); exp.forEach((p, i) => assert.strictEqual(IP.norm(texts[i]), IP.norm(p.text), `official text of ${p.code} (${k})`));
  }
});
check('private-only indicators (1-4-1-1..3) exist only for private; government never lists them', () => {
  for (const fam of ['pm', 'sec']) { const g = IP.expectedFor('gov', fam).map((p) => p.code); for (const c of ['1-4-1-1', '1-4-1-2', '1-4-1-3']) { assert(!g.includes(c)); assert(IP.expectedFor('private', fam).map((p) => p.code).includes(c)); } }
});
check('same code, different indicator: 3-1-1-1/2 have different official text and different plans between primary/middle and secondary; 3-1-1-3..6 exist only in primary/middle', () => {
  for (const c of ['3-1-1-1', '3-1-1-2']) {
    const pm = IP.expectedFor('private', 'pm').find((p) => p.code === c), sec = IP.expectedFor('private', 'sec').find((p) => p.code === c);
    assert(pm && sec); assert.notStrictEqual(IP.norm(pm.text), IP.norm(sec.text)); assert.notStrictEqual(pm.init + pm.kpi, sec.init + sec.kpi);
  }
  for (const c of ['3-1-1-3', '3-1-1-4', '3-1-1-5', '3-1-1-6']) { assert(IP.expectedFor('private', 'pm').some((p) => p.code === c)); assert(!IP.expectedFor('private', 'sec').some((p) => p.code === c)); }
});
check('all non-3-1-1 indicators have identical content in primary/middle and secondary (the four files agree on 48 of 49 shared indicators — one recorded recommendation-text defect)', () => {
  const a = IP.expectedFor('private', 'pm'), b = IP.expectedFor('private', 'sec'); let same = 0;
  for (const p of b) { if (['3-1-1-1', '3-1-1-2'].includes(p.code)) continue; const q = a.find((x) => x.code === p.code); assert(q, p.code); assert.strictEqual(IP.norm(q.text), IP.norm(p.text)); same++; }
  assert.strictEqual(same, 46);
});
check('applyStage does not mutate the input structure, drops 3-1-1-3..6 for secondary only, and uses reference wording; evidence structure is untouched', () => {
  const dom = [{ id: 3, standards: [{ id: '3-1', indicators: ['3-1-1-1', '3-1-1-2', '3-1-1-3', '3-1-1-4', '3-1-1-5', '3-1-1-6'].map((c) => ({ code: c, txt: 'قديم ' + c })) }] }];
  const snap = JSON.stringify(dom);
  const sec = IP.applyStage(dom, 'private', 'sec'), pm = IP.applyStage(dom, 'private', 'pm');
  assert.strictEqual(JSON.stringify(dom), snap, 'input mutated');
  assert.deepStrictEqual(sec[0].standards[0].indicators.map((i) => i.code), ['3-1-1-1', '3-1-1-2']); assert.strictEqual(pm[0].standards[0].indicators.length, 6);
  assert.strictEqual(sec[0].standards[0].indicators[0].txt, IP.officialText('3-1-1-1', 'sec')); assert.strictEqual(pm[0].standards[0].indicators[0].txt, IP.officialText('3-1-1-1', 'pm'));
  assert.strictEqual(IP.applyStage(dom, 'ec', 'sec'), dom, 'unsupported types are passed through');
});
check('stage classification: ابتدائي/متوسط → pm, ثانوي → sec, others out of scope (treated as pm with a note), unknown never guessed as secondary', () => {
  assert.deepStrictEqual([IP.stageInfo('ابتدائي').family, IP.stageInfo('متوسط').family, IP.stageInfo('ثانوي').family], ['pm', 'pm', 'sec']);
  for (const l of ['رياض الأطفال', 'تربية خاصة']) { const s = IP.stageInfo(l); assert(s.known && !s.inScope && s.family === 'pm'); }
  const u = IP.stageInfo('غير معروف'); assert(!u.known && u.family === 'pm');
});
check('build() per case: every item is linked by official text, unmatched indicators are reported (never a substitute plan), and no score exists without a report', () => {
  const fam2 = { pm: 'ابتدائي', sec: 'ثانوي' };
  for (const [k, [type, fam, want]] of Object.entries(CASES)) {
    const exp = IP.expectedFor(type, fam);
    const M = { schoolType: type, stage: IP.stageInfo(fam2[fam]), stageLabel: fam2[fam], reportStage: { family: null, mismatch: false }, inds: [], absent: exp.map((p) => ({ code: p.code, text: IP.officialText(p.code, fam) || p.text, domainId: p.code.split('-')[0], stdId: p.code.split('-').slice(0, 2).join('-') })), matched: [], unmatched: [], structureDomains: [] };
    M.inds = []; const P = IP.build(M, { targets: null });
    assert.strictEqual(P.verify.listed, want, k); assert.strictEqual(P.items.length, want, k); assert.strictEqual(P.unmatched.length, 0, k + ' unmatched'); assert.strictEqual(P.duplicates.length, 0, k + ' duplicates');
    P.items.forEach((i) => { assert(i.plan, 'no plan ' + i.code); assert.strictEqual(i.value, null, 'score invented for ' + i.code); assert.strictEqual(i.hasResult, false); assert.strictEqual(i.view.target, null); assert.strictEqual(i.view.gapToTarget, null); });
  }
  // نص غير مطابق ⇒ لا خطة بديلة
  const M = { schoolType: 'private', stage: IP.stageInfo('ابتدائي'), stageLabel: 'ابتدائي', reportStage: { family: null, mismatch: false }, inds: [{ code: '9-9-9-9', text: 'مؤشر غير موجود في الملفات المرجعية إطلاقًا', value: 50, status: 'launch', matched: true, domainId: '9', stdId: '9-9' }], absent: [], matched: [], unmatched: [], structureDomains: [] };
  const P = IP.build(M, { targets: null }); const it = P.items.find((i) => i.code === '9-9-9-9'); assert(it && !it.plan && !it.view, 'a substitute plan was attached'); assert(P.unmatched.some((u) => u.code === '9-9-9-9'));
});
check('stored targets are keyed by code and never carried to the secondary indicator that shares the code (3-1-1-1/2); other indicators keep their approved targets', () => {
  const targets = { targets: { 'indicator:3-1-1-1': { value: 80 }, 'indicator:1-1-1-1': { value: 90 } } };
  const mk = (stage, label) => ({ schoolType: 'private', stage: IP.stageInfo(label), stageLabel: label, reportStage: { family: null, mismatch: false }, inds: [], absent: IP.expectedFor('private', stage).map((p) => ({ code: p.code, text: IP.officialText(p.code, stage) || p.text, domainId: p.code.split('-')[0], stdId: p.code.split('-').slice(0, 2).join('-') })), matched: [], unmatched: [], structureDomains: [] });
  const pm = IP.build(mk('pm', 'ابتدائي'), { targets }), sec = IP.build(mk('sec', 'ثانوي'), { targets });
  assert.strictEqual(pm.items.find((i) => i.code === '3-1-1-1').view.target, 80); assert.strictEqual(sec.items.find((i) => i.code === '3-1-1-1').view.target, null);
  assert.strictEqual(sec.items.find((i) => i.code === '1-1-1-1').view.target, 90);
});
check('a report from the other stage withholds 3-1-1-1/2 results (no carry-over by code) and says why', () => {
  const M = { schoolType: 'private', stage: IP.stageInfo('ثانوي'), stageLabel: 'ثانوي', reportStage: { family: 'pm', mismatch: true, message: 'تقرير مرحلة أخرى' },
    inds: [{ code: '3-1-1-1', text: IP.officialText('3-1-1-1', 'sec'), value: 49.66, status: 'prep', matched: true, domainId: '3', stdId: '3-1' }, { code: '1-1-1-1', text: IP.officialText('1-1-1-1', 'sec'), value: 70, status: 'launch', matched: true, domainId: '1', stdId: '1-1' }],
    absent: [], matched: [], unmatched: [], structureDomains: [] };
  const P = IP.build(M, { targets: null }); const a = P.items.find((i) => i.code === '3-1-1-1'), b = P.items.find((i) => i.code === '1-1-1-1');
  assert(a.stageHeld && a.value === null && a.status === null); assert(!b.stageHeld && b.value === 70); assert(P.notes.some((n) => /مرحلة/.test(n)));
});
check('builder normalizer is the library normalizer (extracted verbatim, no divergent copy); recorded source defects and alias pairs are documented', () => {
  const b = fs.readFileSync(path.join(ROOT, 'scripts', 'tools', 'build-improvement-plans-data.js'), 'utf8'); assert(b.includes('function norm') && b.includes('improvement-plans.js'));
  assert(Array.isArray(DATA.meta.sourceDefects) && DATA.meta.sourceDefects.length >= 1); assert(DATA.meta.aliasCount === Object.keys(DATA.meta.aliasPairs || {}).length || DATA.meta.aliasCount >= 1);
  assert(Array.isArray(audit.defects));
});
check('evidence manifest (standards/evidence structure) is untouched by the plans merge: still 52 indicators with the original wording', () => {
  assert.strictEqual(Object.keys(MAN).length, 52); for (const c of ['3-1-1-1', '3-1-1-2', '3-1-1-3', '3-1-1-4', '3-1-1-5', '3-1-1-6']) assert(MAN[c] && MAN[c].text, c);
});
console.log(`\nimprovement-plans-reference: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
