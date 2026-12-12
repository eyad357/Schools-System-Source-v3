/* اختبارات خدمة حفظ «تحليل بطاقة القدرات والتحصيلي» (الملف + الحالة + الاستبدال + الحذف) — node scripts/gat-service-test.js
   تعمل بدون Electron: logger يُستبدل بمُبطِّل. مجلد القسم مؤقت ومنفصل تمامًا عن مجلد نافس. */
const Module = require('module'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const orig = Module._load; const lg = { error() {}, warn() {}, info() {}, debug() {} };
Module._load = function (r) { if (/utils\/logger$/.test(r)) return lg; return orig.apply(this, arguments); };
const G = require('../server/services/gatService');
const pdf = (n) => Buffer.from('%PDF-1.4\n' + 'x'.repeat(n) + '\n%%EOF');
const ex = (t) => ({ ok: true, tests: [{ title: t }], register: [], school: {} });
let pass = 0, fail = 0;
function t(n, f) { try { f(); pass++; console.log('✓ ' + n); } catch (e) { fail++; console.log('✗ ' + n + '\n   ' + e.message); } }
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gatsvc-')), dir = path.join(root, 'gat'), nafs = path.join(root, 'nafs');
fs.mkdirSync(dir); fs.mkdirSync(nafs); fs.writeFileSync(path.join(nafs, 'nafs-file.pdf'), 'NAFS');
let rev = 0;
t('لا شيء محفوظ في البداية', () => { const d = G.describe(dir); assert(!d.state || !d.state.doc); });
t('رفع مرحلي ثم اعتماد يحفظ الملف والحالة', () => {
  const s = G.stageUpload(dir, pdf(100)); const r = G.commit(dir, { staged: s.staged, originalName: 'a.pdf', extracted: ex('A'), baseRevision: 0, sha256: s.sha256, pages: 4 });
  assert(r.ok, JSON.stringify(r)); rev = r.revision || G.describe(dir).state.revision; const d = G.describe(dir);
  assert(d.file.present && !d.file.changed && d.state.doc.originalName === 'a.pdf' && fs.existsSync(path.join(dir, d.state.doc.filename)));
});
t('نسخة قديمة (STALE) تُرفض ولا يتغير شيء', () => { const s = G.stageUpload(dir, pdf(50)); const r = G.commit(dir, { staged: s.staged, originalName: 'b.pdf', extracted: ex('B'), baseRevision: 0, sha256: s.sha256 }); assert(!r.ok && r.reason === 'STALE'); assert.strictEqual(G.describe(dir).state.doc.originalName, 'a.pdf'); });
t('ملف ليس PDF يُرفض', () => { assert(!G.isPdfBuffer(Buffer.from('hello'))); assert(G.isPdfBuffer(pdf(5))); });
t('بيانات تحليل غير صالحة تُرفض', () => { const s = G.stageUpload(dir, pdf(60)); const r = G.commit(dir, { staged: s.staged, originalName: 'c.pdf', extracted: { ok: false }, baseRevision: G.describe(dir).state.revision, sha256: s.sha256 }); assert(!r.ok); });
t('الاستبدال: ملف ونتائج جديدة فقط ولا بقايا من القديم', () => {
  const cur = G.describe(dir).state; const s = G.stageUpload(dir, pdf(200)); const r = G.commit(dir, { staged: s.staged, originalName: 'new.pdf', extracted: ex('NEW'), baseRevision: cur.revision, sha256: s.sha256 });
  assert(r.ok); const d = G.describe(dir); assert.strictEqual(d.state.extracted.tests[0].title, 'NEW'); assert.strictEqual(d.state.extracted.tests.length, 1);
  assert.deepStrictEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.pdf')), [d.state.doc.filename]); assert(d.state.revision > cur.revision);
});
t('تغيّر الملف على القرص يُكتشف (changed) ويُحذف المفقود (missing)', () => {
  const d0 = G.describe(dir), fp = path.join(dir, d0.state.doc.filename); fs.writeFileSync(fp, pdf(999)); assert(G.describe(dir).file.changed);
  fs.unlinkSync(fp); assert(G.describe(dir).file.missing);
});
t('تسجيل تصدير لا يغيّر النسخة', () => { const r0 = G.describe(dir).state.revision; G.recordExport(dir, { kind: 'pdf', filename: 'x.pdf', size: 1, revision: r0 }); const d = G.describe(dir).state; assert.strictEqual(d.revision, r0); assert(d.exportsHistory.length >= 1); });
t('الحذف يزيل الملف والنتائج فقط ولا يمس نافس', () => {
  const s = G.stageUpload(dir, pdf(300)); G.commit(dir, { staged: s.staged, originalName: 'z.pdf', extracted: ex('Z'), baseRevision: G.describe(dir).state.revision, sha256: s.sha256 });
  const r = G.removeDoc(dir); assert(r.ok !== false); const d = G.describe(dir);
  assert(!d.state.doc && !d.state.extracted && !fs.readdirSync(dir).some((f) => f.endsWith('.pdf')));
  assert.strictEqual(fs.readFileSync(path.join(nafs, 'nafs-file.pdf'), 'utf8'), 'NAFS');
});
t('اسم مرحلي مزوّر مرفوض (لا مرور مسارات)', () => { const r = G.commit(dir, { staged: '../../etc/passwd', originalName: 'q.pdf', extracted: ex('Q'), baseRevision: G.describe(dir).state.revision }); assert(!r.ok && r.reason === 'BAD_STAGED'); });
console.log('\n' + pass + ' ناجح · ' + fail + ' فاشل'); process.exit(fail ? 1 : 0);
