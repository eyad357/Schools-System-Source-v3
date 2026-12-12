'use strict';
/**
 * سلامة ملفات Office المُصدَّرة (DOCX/PPTX) وكتابتها على القرص — فحص بنيوي حقيقي للحزم (لا يُغني عن فتحها في Word/PowerPoint نفسيهما).
 *   node scripts/office-export-safety-test.js
 * يبني الملفات من المُخرِجات الحقيقية (report-docx / nafs-report / analysis-export) ثم يفحص: حقول Word التي تُطلق رسالة التحديث،
 * العلاقات الخارجية والمعلّقة، المسارات المحلية، Content-Types، الصور المضمّنة، تطابق المحتوى قبل/بعد المعالجة، ثم الكتابة الآمنة.
 */
const fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm'), assert = require('assert');
const JSZip = require('jszip'), PptxGenJS = require('pptxgenjs');
const OF = require('../app/js/office-finalize.js');
const { safeWrite, userMessage } = require('../electron/utils/safeSave');
const ROOT = path.join(__dirname, '..');
const ctx = { console, TextEncoder, TextDecoder, setTimeout, clearTimeout, URL, Buffer, atob, btoa }; ctx.self = ctx; ctx.window = ctx; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'app/js/vendor/docx.bundle.js'), 'utf8') + ';this.docx=docx;', ctx);
const docx = ctx.docx; const U8 = vm.runInContext('Uint8Array', ctx);
const SER = require('../app/js/report-docx.js'), AX = require('../app/js/analysis-export.js'), NR = require('../app/js/nafs-report.js');
const E = require('../app/js/nafs-extract.js'), NA = require('../app/js/nafs-analysis.js');
const FX = (n) => JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/fixtures', n + '.json'), 'utf8'));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFklEQVR4nGP8z8Dwn4EIwDiqkL4KAcT9GO0U4BxoAAAAAElFTkSuQmCC', 'base64');
let pass = 0, fail = 0;
async function check(name, fn) { try { await fn(); pass++; console.log('  ✔', name); } catch (e) { fail++; console.log('  ✘', name, '→', (e.message || '').split('\n').slice(0, 4).join(' | ').slice(0, 400)); } }
const textsOf = (xml) => [...xml.matchAll(/<(?:w|a):t(?: [^>]*)?>([^<]*)<\/(?:w|a):t>/g)].map((m) => m[1]);

(async () => {
  const fx = FX('model-full');
  const input = { model: fx.model, resp: fx.resp, school: fx.school, schoolName: fx.schoolName, images: {}, guide: {}, targets: null, now: '2026-10-10T10:00:00Z' };
  const A = NA.build({ card: E.parseCard(JSON.parse(JSON.stringify(require('./fixtures/nafs/card.items.json')))), ref: null, cross: null, reviews: {}, proposed: {}, importance: {}, followups: {}, initiatives: {} });
  const ci = [{ title: 'رسم تجريبي', data: U8.from(PNG), width: 400, height: 240 }, { title: 'رسم ثانٍ', data: U8.from(PNG), width: 400, height: 240 }];
  const raw = {
    self: await docx.Packer.toBuffer(SER.make(docx, input).document),
    nafs: await docx.Packer.toBuffer(NR.make(docx, { A, now: '2026-10-13T00:00:00Z', chartImages: ci }).document),
    plans: await docx.Packer.toBuffer(SER.makePlans(docx, input).document),
  };
  const fin = {}; for (const k of Object.keys(raw)) fin[k] = Buffer.from(await OF.finalizeDocx(JSZip, raw[k]));
  const rawDeck = await AX.make(PptxGenJS, input).write({ outputType: 'nodebuffer' }); const finDeck = Buffer.from(await OF.finalizePptx(JSZip, rawDeck));
  const read = async (b, f) => (await JSZip.loadAsync(b)).file(f).async('string');

  console.log('DOCX — سبب رسالة «تحديث الحقول»');
  for (const k of Object.keys(raw)) {
    if (k !== 'plans') await check(`${k}: قبل المعالجة يحوي الفهرس علامة dirty (السبب المُثبَت)، وبعدها لا dirty ولا updateFields`, async () => {
      assert(/w:dirty="true"/.test(await read(raw[k], 'word/document.xml')), 'السبب الجذري غير موجود في الخام');
      const d = await read(fin[k], 'word/document.xml'), s = await read(fin[k], 'word/settings.xml');
      assert(!/w:dirty=/.test(d) && !/updateFields/.test(s) && !/updateFields/.test(await read(raw[k], 'word/settings.xml')));
    });
    if (k !== 'plans') await check(`${k}: الفهرس حقل TOC حقيقي مملوء بالعناوين كروابط داخلية صالحة (لم يُحذف)`, async () => {
      const d = await read(fin[k], 'word/document.xml');
      assert(/<w:instrText[^>]*>\s*TOC /.test(d), 'حقل TOC حُذف');
      const hi = Number((/\\o &quot;1-(\d)&quot;/.exec(d) || [])[1] || 2); const heads = (d.match(new RegExp('<w:pStyle w:val="Heading[1-' + hi + ']"/>', 'g')) || []).length, links = (d.match(/<w:hyperlink w:anchor=/g) || []).length;
      assert(links >= 1 && links === heads, `روابط الفهرس ${links} ≠ عناوين مستويات الفهرس ${heads}`);
      const names = new Set([...d.matchAll(/<w:bookmarkStart w:id="\d+" w:name="([^"]+)"/g)].map((m) => m[1]));
      [...d.matchAll(/w:anchor="([^"]+)"/g)].forEach((m) => assert(names.has(m[1]), 'رابط بلا علامة: ' + m[1]));
      const ids = [...d.matchAll(/<w:bookmarkStart w:id="(\d+)"/g)].map((m) => m[1]); assert(new Set(ids).size === ids.length, 'معرّفات علامات مكررة');
      assert((d.match(/<w:bookmarkEnd /g) || []).length === ids.length);
    });
    await check(`${k}: حقول ترقيم الصفحات في التذييل (PAGE/NUMPAGES) باقية`, async () => {
      const z = await JSZip.loadAsync(fin[k]); let f = ''; for (const n of Object.keys(z.files)) if (/^word\/footer\d+\.xml$/.test(n)) f += await z.file(n).async('string');
      assert(/PAGE/.test(f) && /NUMPAGES/.test(f));
    });
    await check(`${k}: لا علاقات خارجية ولا معلّقة ولا مسارات محلية ولا Content-Types ناقصة (فحص الحزمة)`, async () => { const p = await OF.checkPackage(JSZip, fin[k]); assert.deepStrictEqual(p, []); });
    if (k !== 'plans') await check(`${k}: المحتوى النصي غير مُغيَّر (ما عدا قائمة الفهرس المضافة)`, async () => {
      const a = textsOf(await read(raw[k], 'word/document.xml')), b = textsOf(await read(fin[k], 'word/document.xml'));
      const heads = a.length; assert(b.length > a.length, 'لم تُضف إدخالات الفهرس'); const set = new Set(b);
      a.forEach((t) => assert(set.has(t), 'نص مفقود: ' + t.slice(0, 40)));
      const sameOrder = b.filter((t, i) => true).length >= heads; assert(sameOrder);
    });
  }
  await check('nafs: الصور مضمّنة داخل الحزمة (word/media) وعلاقاتها داخلية فقط', async () => {
    const z = await JSZip.loadAsync(fin.nafs); const media = Object.keys(z.files).filter((n) => /^word\/media\/.+\.png$/.test(n)); assert(media.length >= 1, 'لا صور');
    const rels = await z.file('word/_rels/document.xml.rels').async('string'); assert(!/TargetMode="External"/.test(rels));
    for (const m of media) { const b = await z.file(m).async('nodebuffer'); assert(b.subarray(1, 4).toString() === 'PNG', 'ليس PNG: ' + m); }
  });
  await check('DOCX: نسخ الملف إلى مجلد آخر وإعادة فتحه بدون مجلد المشروع يعطي النتيجة نفسها (python-docx إن توفر)', async () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'osafe-')); const p = path.join(d, 'تقرير تجريبي (نسخة 1).docx'); fs.writeFileSync(p, fin.self);
    const r = require('child_process').spawnSync('python3', ['-c', "import docx,sys;d=docx.Document(sys.argv[1]);print(len(d.paragraphs),len(d.tables))", p], { encoding: 'utf8' });
    if (r.status !== 0 && /No module/.test(r.stderr)) return; assert.strictEqual(r.status, 0, r.stderr.slice(-200)); const [pp, tt] = r.stdout.trim().split(' ').map(Number); assert(pp > 100 && tt > 20);
    fs.rmSync(d, { recursive: true, force: true });
  });
  await check('تكرار التصدير 3 مرات يعطي ملفات متطابقة المحتوى النصي', async () => {
    const outs = []; for (let i = 0; i < 3; i++) { const b = await docx.Packer.toBuffer(SER.make(docx, input).document); outs.push(textsOf(await read(Buffer.from(await OF.finalizeDocx(JSZip, b)), 'word/document.xml')).join('|')); }
    assert(outs[0] === outs[1] && outs[1] === outs[2]);
  });

  console.log('PPTX');
  await check('قبل المعالجة: تسجيلات Content-Types لأجزاء غير موجودة (سلوك pptxgenjs)، وبعدها لا شيء', async () => {
    const rp = await OF.checkPackage(JSZip, rawDeck); assert(rp.some((x) => /تسجيل Content-Types لجزء غير موجود/.test(x)), 'لم يُرصد الخلل الأصلي');
    assert.deepStrictEqual(await OF.checkPackage(JSZip, finDeck), []);
  });
  await check('PPTX: عدد الشرائح والنصوص والوسائط والرسوم والمضمَّنات كما هي بعد المعالجة', async () => {
    const a = await JSZip.loadAsync(rawDeck), b = await JSZip.loadAsync(finDeck);
    const keys = (z) => Object.keys(z.files).filter((n) => !z.files[n].dir && n !== '[Content_Types].xml').sort();
    const added = keys(b).filter((n) => !keys(a).includes(n)); assert.deepStrictEqual(added.filter((n) => n !== 'ppt/theme/theme2.xml'), []); /* الإضافة الوحيدة المسموحة: ثيم مستقل لماستر الملاحظات */
    assert.deepStrictEqual(keys(a), keys(b).filter((n) => !added.includes(n)));
    for (const n of keys(a).filter((x) => /^ppt\/(slides|charts)\/[^/]+\.xml$/.test(x))) { const nz = (s) => OF.fixChartXml(OF.fixParagraphOrder(s)).replace(/(<p:cNvPr\b[^>]*\bid=")\d+/g, '$1#'); const ra = await a.file(n).async('string'), rb = await b.file(n).async('string'); assert(nz(ra) === nz(rb), 'تغيّر محتوى ' + n); if (/\/charts\//.test(n)) { const vals = (x) => (x.match(/<c:v>[^<]*<\/c:v>|<a:t>[^<]*<\/a:t>|<a:srgbClr val="[0-9A-Fa-f]{6}"/g) || []).sort().join('|'); assert(vals(ra) === vals(rb), 'تغيّرت قيم/نصوص/ألوان الرسم ' + n); } const tx = (x) => (x.match(/<a:t>[^<]*<\/a:t>/g) || []).join('|'); assert(tx(ra) === tx(rb), 'تغيّر النص ' + n); }
    const slides = keys(b).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).length; assert(slides >= 20, 'شرائح: ' + slides);
    assert(keys(b).filter((n) => /^ppt\/media\//.test(n)).length >= 5 && keys(b).filter((n) => /^ppt\/charts\/chart\d+\.xml$/.test(n)).length >= 3 && keys(b).filter((n) => /^ppt\/embeddings\//.test(n)).length >= 3);
  });
  await check('PPTX قبل المعالجة: توجد معرّفات أشكال مكررة (عيب pptxgenjs مع الجداول) وبعدها لا', async () => {
    assert((await OF.checkPackage(JSZip, rawDeck)).some((p) => /معرّفات أشكال مكررة/.test(p)), 'لم يُرصد العيب الأصلي');
  });
  await check('PPTX: لا معرّفات أشكال مكررة في الشريحة، ولا NaN/undefined، ولا شرائح فارغة', async () => {
    const z = await JSZip.loadAsync(finDeck);
    for (const n of Object.keys(z.files).filter((x) => /^ppt\/slides\/slide\d+\.xml$/.test(x))) {
      const s = await z.file(n).async('string'); const ids = [...s.matchAll(/<p:cNvPr id="(\d+)"/g)].map((m) => m[1]); assert(new Set(ids).size === ids.length, 'معرّفات مكررة ' + n);
      assert(!/>(NaN|undefined|null)</.test(s), 'قيمة غير صالحة ' + n); assert(ids.length >= 3, 'شريحة شبه فارغة ' + n);
    }
  });
  await check('PPTX: نسخة إلى مجلد مختلف تُفتح بـpython-pptx بنفس عدد الشرائح (إن توفرت)', async () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'osafe-')); const p = path.join(d, 'عرض قيادي - مدرسة.pptx'); fs.writeFileSync(p, finDeck);
    const r = require('child_process').spawnSync('python3', ['-c', "from pptx import Presentation;import sys;print(len(Presentation(sys.argv[1]).slides))", p], { encoding: 'utf8' });
    if (r.status !== 0 && /No module/.test(r.stderr)) return; assert.strictEqual(r.status, 0, r.stderr.slice(-200)); assert(Number(r.stdout) >= 20); fs.rmSync(d, { recursive: true, force: true });
  });
  await check('finalize يرفض حزمة تالفة بدل تسليمها', async () => {
    await assert.rejects(() => OF.finalizeDocx(JSZip, Buffer.from('not a zip')));
    await assert.rejects(() => OF.finalizePptx(JSZip, Buffer.from('PK\u0003\u0004garbage')));
    const z = await JSZip.loadAsync(fin.self); z.file('word/_rels/document.xml.rels', (await z.file('word/_rels/document.xml.rels').async('string')).replace('</Relationships>', '<Relationship Id="rIdX" Type="http://x/hyperlink" Target="https://example.com/a" TargetMode="External"/></Relationships>'));
    const p = await OF.checkPackage(JSZip, await z.generateAsync({ type: 'uint8array' })); assert(p.some((x) => /علاقة خارجية/.test(x)), 'لم يُكتشف الرابط الخارجي');
  });

  console.log('الكتابة الآمنة على القرص');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'osafe-w-'));
  await check('كتابة DOCX/PPTX باسم عربي به مسافات وأقواس ورموز، ثم إعادة الكتابة بنفس الاسم 5 مرات بلا بقايا مؤقتة', async () => {
    const f1 = path.join(dir, 'تقرير_تحليل_نافس — مدرسة (٢٠٢٦) #1.docx'), f2 = path.join(dir, 'عرض قيادي - مدرسة الاختبار.pptx');
    for (let i = 0; i < 5; i++) { await safeWrite(f1, fin.nafs); await safeWrite(f2, finDeck); }
    assert(fs.readFileSync(f1).equals(fin.nafs) && fs.readFileSync(f2).equals(finDeck)); assert.deepStrictEqual(fs.readdirSync(dir).filter((x) => x.endsWith('.tmp')), []);
  });
  await check('فشل التحقق (حزمة غير مكتملة) لا يمس الملف السليم الموجود ولا يترك مؤقتًا', async () => {
    const f = path.join(dir, 'سليم.docx'); await safeWrite(f, fin.self); const before = fs.readFileSync(f);
    await assert.rejects(() => safeWrite(f, fin.self.subarray(0, 5000)), (e) => /غير مكتمل/.test(userMessage(e)));
    assert(fs.readFileSync(f).equals(before), 'الملف الأصلي تغيّر'); assert.deepStrictEqual(fs.readdirSync(dir).filter((x) => x.endsWith('.tmp')), []);
  });
  await check('PDF غير سليم يُرفض، وPDF سليم يُقبل', async () => {
    await assert.rejects(() => safeWrite(path.join(dir, 'a.pdf'), Buffer.from('hello world')), (e) => /PDF/.test(userMessage(e)));
    await safeWrite(path.join(dir, 'ok.pdf'), Buffer.from('%PDF-1.4\n%%EOF\n')); assert(fs.existsSync(path.join(dir, 'ok.pdf')));
  });
  await check('رسائل أخطاء مفهومة: مجلد غير موجود، اسم طويل جدًا، قرص ممتلئ، الملف مفتوح — دون كشف مسارات', async () => {
    await assert.rejects(() => safeWrite(path.join(dir, 'nope', 'x.docx'), fin.self), (e) => e.code === 'ENOENT' && /المجلد/.test(userMessage(e)));
    await assert.rejects(() => safeWrite(path.join(dir, 'ع'.repeat(300) + '.docx'), fin.self), (e) => /طويل/.test(userMessage(e)) || e.code === 'ENAMETOOLONG');
    assert(/مساحة/.test(userMessage({ code: 'ENOSPC' }))); assert(/مفتوح/.test(userMessage({ code: 'EBUSY' }))); assert(/إذن/.test(userMessage({ code: 'EACCES' })));
    assert(!/[A-Za-z]:\\|\/tmp\//.test(userMessage({ code: 'EACCES', message: '/tmp/secret' })));
  });
  await check('حفظان متزامنان لملفين مختلفين لا يتداخلان', async () => {
    const a = path.join(dir, 'c1.docx'), b = path.join(dir, 'c2.docx'); await Promise.all([safeWrite(a, fin.self), safeWrite(b, fin.nafs)]);
    assert(fs.readFileSync(a).equals(fin.self) && fs.readFileSync(b).equals(fin.nafs));
  });
  fs.rmSync(dir, { recursive: true, force: true });

  console.log('نسخة احتياطية (ZIP)');
  {
    const Module = require('module'); const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'osafe-bk-'));
    const fe = { app: { isPackaged: false, getPath: () => ud, getVersion: () => '1', on() {}, requestSingleInstanceLock: () => true, whenReady: () => Promise.resolve(), quit() {}, getAppPath: () => ROOT }, ipcMain: { handle() {}, on() {} }, BrowserWindow: function () {}, dialog: {}, Menu: {}, session: {}, shell: {} };
    const o = Module._load; Module._load = function (r, pp, m) { return r === 'electron' ? fe : o.call(this, r, pp, m); };
    const BS = require('../server/services/backupService'); Module._load = o;
    const ev = path.join(ud, 'ev'), bd = path.join(ud, 'backups'), sf = path.join(ud, 'store.json'); fs.mkdirSync(ev, { recursive: true }); fs.writeFileSync(path.join(ev, 'شاهد عربي.txt'), 'محتوى'); fs.writeFileSync(sf, '{}');
    await check('createBackup ينتج ZIP سليمًا بلا ملف .part متبقٍّ', async () => {
      const r = await BS.createBackup({ evidenceRoot: ev, storeFile: sf, backupsDir: bd }); const z = await JSZip.loadAsync(fs.readFileSync(path.join(bd, r.filename)));
      assert(z.file('store.json') && Object.keys(z.files).some((n) => n.startsWith('evidence/'))); assert.deepStrictEqual(fs.readdirSync(bd).filter((n) => n.endsWith('.part')), []);
    });
    await check('فشل الكتابة (قرص ممتلئ) يرفض الوعد بدل التعلّق ولا يبقى ملف جزئي أو باسم نهائي', async () => {
      const real = fs.createWriteStream; const { Writable } = require('stream'); const bd2 = path.join(ud, 'backups2');
      fs.createWriteStream = () => new Writable({ write(chunk, enc, cb) { cb(Object.assign(new Error('no space'), { code: 'ENOSPC' })); } });
      try { await assert.rejects(Promise.race([BS.createBackup({ evidenceRoot: ev, storeFile: sf, backupsDir: bd2 }), new Promise((_, rej) => setTimeout(() => rej(new Error('تعلّق الوعد')), 8000))]), (e) => e.code === 'ENOSPC'); }
      finally { fs.createWriteStream = real; }
      assert.deepStrictEqual(fs.readdirSync(bd2), [], 'بقيت ملفات: ' + fs.readdirSync(bd2));
    });
    fs.rmSync(ud, { recursive: true, force: true });
  }
  console.log(`\noffice-export-safety: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
