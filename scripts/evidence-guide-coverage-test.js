'use strict';
/**
 * تحقق من تغطية «دليل الشاهد» لجميع مؤشرات ملفات PDF الأربعة (لا عينة):
 *  1) اكتمال البيانات المستخرجة لكل مؤشر (49) + مطابقتها لملفات PDF عبر أداة التدقيق المستقلة (إن توفرت pdfplumber).
 *  2) ربط كل مؤشر من مؤشرات البرنامج (حكومي/أهلي، طفولة مبكرة، تربية خاصة) وتسجيل حالته وسببها في docs/evidence-guide-coverage.md.
 */
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert'), cp = require('child_process');
const ROOT = path.join(__dirname, '..');
const Match = require('../app/js/evidence-guide-match.js');
const GJ = JSON.parse(fs.readFileSync(path.join(ROOT, 'server', 'data', 'evidence-guide.json'), 'utf8'));
const IND = GJ.indicators, PEERS = Object.values(IND);
let pass = 0, failN = 0;
function check(name, fn) { try { fn(); pass++; console.log('  ✔', name); } catch (e) { failN++; console.log('  ✘', name, '→', e.message); } }

console.log('اكتمال البيانات المستخرجة (49 مؤشرًا)');
check('49 indicators = 16+13+13+7; every one has text, ≥1 document, ≥1 record, ≥1 evidence', () => {
  assert.strictEqual(Object.keys(IND).length, 49);
  const per = {}; for (const e of PEERS) per[e.domain] = (per[e.domain] || 0) + 1;
  assert.deepStrictEqual(per, { 1: 16, 2: 13, 3: 13, 4: 7 });
  for (const e of PEERS) { assert(e.text && e.standard, e.code); assert(e.documents.length && e.records.length && e.evidences.length, e.code); assert(e.code.startsWith(e.domain + '-'), e.code); }
});
check('evidences are numbered 1..n in source order, no duplicates, no empty text', () => {
  for (const e of PEERS) { e.evidences.forEach((x, i) => { assert.strictEqual(x.n, i + 1, e.code); assert(x.text.trim().length > 5, e.code + '#' + x.n); }); assert.strictEqual(new Set(e.evidences.map((x) => x.text)).size, e.evidences.length, e.code); }
});
check('every source page lies inside its PDF (page ≤ page count)', () => {
  for (const e of PEERS) { const f = GJ.files[e.domain]; assert(e.source.page >= 1 && e.source.pageEnd <= f.pages && e.source.page <= e.source.pageEnd, e.code); }
});
check('independent audit vs the original PDFs (◈ markers = extracted items; no char invented; code on its source page)', () => {
  const r = cp.spawnSync('python3', ['-I', path.join(__dirname, 'tools', 'audit_evidence_guide.py'), path.join(ROOT, 'server', 'data', 'evidence-guide.json'), path.join(ROOT, 'server', 'data', 'evidence-guide')], { encoding: 'utf8' });
  if (/No module named 'pdfplumber'|ModuleNotFoundError/.test(r.stderr || '')) { console.log('     (SKIPPED: pdfplumber غير متوفرة — لم يُنفَّذ التدقيق المستقل)'); return; }
  console.log('     ' + (r.stdout || '').trim().split('\n').join('\n     '));
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
});

console.log('ربط مؤشرات البرنامج بالدليل (كل الهياكل الثلاثة)');
const html = fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8');
const ctx = {}; vm.createContext(ctx);
vm.runInContext(html.slice(html.indexOf('const DOMAINS = ['), html.indexOf('function activeDomains')).replace(/const (DOMAINS|EC_DOMAINS|SE_DOMAINS)/g, 'var $1') + ';this.G=DOMAINS;this.E=EC_DOMAINS;this.S=SE_DOMAINS;', ctx);
const flat = (D) => D.flatMap((d) => d.standards.flatMap((s) => s.indicators.map((i) => ({ code: i.code, txt: i.txt, priv: !!i.priv, std: s.name }))));
const fams = [['gen', 'التعليم العام (حكومي/أهلي)', ctx.G, false], ['ec', 'الطفولة المبكرة', ctx.E, true], ['se', 'التربية الخاصة', ctx.S, true]];
const REASON = {
  none: 'رمز المؤشر غير موجود في الدليل (الدليل يغطي 49 مؤشرًا للتعليم العام فقط)',
  mismatch: 'الرمز موجود في الدليل لكن نص مؤشر الدليل يختلف جوهريًا (مؤشر مختلف بالرمز نفسه)',
  ambiguous: 'مؤشر آخر في الدليل أشبه بنص مؤشر البرنامج من صاحب الرمز — لم يُربط تجنبًا لعرض شواهد مؤشر آخر',
};
const rows = {};
for (const [k, , D, strict] of fams) rows[k] = flat(D).map((x) => ({ x, r: Match.matchIndicator(x.txt, IND[x.code], { strict, peers: PEERS }) }));
check('general education: all 49 guide indicators are linked (25 exact + 24 subsequence); only the 3 private-only ones have no guide', () => {
  const m = rows.gen, conf = m.filter((y) => y.r.status === 'confirmed');
  assert.strictEqual(conf.length, 49); assert.deepStrictEqual(new Set(conf.map((y) => y.x.code)), new Set(Object.keys(IND)));
  const none = m.filter((y) => y.r.status === 'none'); assert.strictEqual(none.length, 3); assert(none.every((y) => y.x.priv));
});
check('1-1-1-1 is linked in ALL three structures (wording «مكتملة العناصر» vs «شاملة» no longer blocks) with its 7 evidences', () => {
  for (const [k] of fams) { const y = rows[k].find((z) => z.x.code === '1-1-1-1'); assert.strictEqual(y.r.status, 'confirmed', k); }
  assert.strictEqual(IND['1-1-1-1'].evidences.length, 7);
});
check('no link is made to a different indicator: every confirmed pair is the closest of all 49 guide texts', () => {
  for (const [k] of fams) for (const y of rows[k]) if (y.r.status === 'confirmed' && y.r.method !== 'exact') {
    const own = Match.similarity(y.x.txt, IND[y.x.code].text).ratio;
    for (const g of PEERS) if (g.code !== y.x.code) assert(Match.similarity(y.x.txt, g.text).ratio < own, k + ' ' + y.x.code + ' vs ' + g.code);
  }
});
check('the full per-indicator coverage report is written (docs/evidence-guide-coverage.md)', () => {
  const L = ['# تقرير تغطية «عرض دليل الشاهد»', '', `مولَّد آليًا بواسطة \`scripts/evidence-guide-coverage-test.js\` من الملفات الأربعة (49 مؤشرًا: 16 + 13 + 13 + 7).`, '',
    '**الحالات:** مؤكَّد = يُعرض الدليل كاملًا · يحتاج مراجعة = لا يُعرض (مؤشر آخر أشبه) · غير متاح = لا يُعرض.', ''];
  L.push('## أ) مؤشرات الدليل (49) — هل أُخرج محتواها كاملًا؟', '', '| الرمز | المجال | الشواهد | الوثائق | السجلات | المصدر |', '|---|---|---|---|---|---|');
  for (const e of PEERS) L.push(`| ${e.code} | ${e.domain} | ${e.evidences.length} | ${e.documents.length} | ${e.records.length} | ${e.source.file} ص${e.source.page}${e.source.pageEnd !== e.source.page ? '–' + e.source.pageEnd : ''} |`);
  L.push('', 'أُخرجت جميع نقاط الشواهد والوثائق والسجلات لكل مؤشر (مطابقة ◈ في الـPDF = العناصر المستخرجة). **الملحق التفصيلي غير موجود في الملفات الأربعة** (زر بلا رابط ولا صفحات)، فلا يُعرض منه شيء.', '');
  for (const [k, name, , ] of fams) {
    const m = rows[k]; const cnt = (f) => m.filter(f).length;
    L.push(`## ${k === 'gen' ? 'ب' : k === 'ec' ? 'ج' : 'د'}) ${name} — ${m.length} مؤشرًا`, '', `مؤكَّد: ${cnt((y) => y.r.status === 'confirmed')} · يحتاج مراجعة: ${cnt((y) => y.r.status === 'review')} · غير مربوط (مؤشر مختلف): ${cnt((y) => y.r.status === 'mismatch')} · غير موجود في الدليل: ${cnt((y) => y.r.status === 'none')}`, '', '| الرمز | الحالة | طريقة الربط/السبب | نسبة التشابه |', '|---|---|---|---|');
    for (const y of m) { const s = y.r.status; const why = s === 'confirmed' ? ({ exact: 'نص مطابق', subsequence: 'كلمات الأقصر موجودة بترتيبها في الأطول', 'code-context': 'الرمز + أقرب نص بين مؤشرات الدليل كلها' })[y.r.method] : REASON[s === 'review' ? 'ambiguous' : s];
      L.push(`| ${y.x.code}${y.x.priv ? ' (أهلي فقط)' : ''} | ${({ confirmed: 'مؤكَّد', review: 'يحتاج مراجعة', mismatch: 'غير متاح', none: 'غير متاح' })[s]} | ${why}${y.r.rival ? ' (الأقرب: ' + y.r.rival.code + ')' : ''} | ${s === 'none' ? '—' : Math.round(y.r.ratio * 100) + '%'} |`); }
    L.push('');
  }
  fs.writeFileSync(path.join(ROOT, 'docs', 'evidence-guide-coverage.md'), L.join('\n'), 'utf8');
  for (const [k] of fams) { const m = rows[k]; console.log('     ' + k + ': ' + ['confirmed', 'review', 'mismatch', 'none'].map((s) => s + '=' + m.filter((y) => y.r.status === s).length).join(' ')); }
});
console.log(`\nevidence-guide-coverage: ${pass} passed, ${failN} failed`);
process.exit(failN ? 1 : 0);
