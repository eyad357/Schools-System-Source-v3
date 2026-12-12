'use strict';

/**
 * اختبار صحة فهرس الشواهد (المرحلة 2): بيئة معزولة (مجلدات مؤقتة + بيانات اصطناعية) ومراقب ملفات حقيقي.
 * يقارن دائمًا نتائج الواجهات (/api/stats, /api/progress, /api/files, /api/structure) بفحص مباشر مستقل لنظام الملفات.
 *   node scripts/evidence-index-test.js            (PROJ=<مسار> لتشغيله على نسخة أخرى — الحالات الخاصة بالفهرس تُتخطى إن لم يوجد)
 * لا يُغني عن تجربة ويندوز: سلوك chokidar/النظام الحقيقي هناك يحتاج اختبارًا يدويًا (انظر PROJECT_NOTES.md).
 */
const path = require('path');
const os = require('os');
const fs = require('fs');
const Module = require('module');
const http = require('http');
const assert = require('assert');

const PROJ = process.env.PROJ || path.join(__dirname, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// عدّاد fs: فقط الاستدعاءات الصادرة من server/services وserver/routes
const C = { readdir: 0, stat: 0, lstat: 0, exists: 0 };
function counted(obj, name, key) { const o = obj[name]; obj[name] = function () { const s = new Error().stack || ''; if (/[\\/]server[\\/](services|routes)[\\/]/.test(s) && !/chokidar/.test(s)) C[key]++; return o.apply(this, arguments); }; }
counted(fs.promises, 'readdir', 'readdir'); counted(fs, 'readdirSync', 'readdir'); counted(fs.promises, 'stat', 'stat'); counted(fs, 'statSync', 'stat'); counted(fs.promises, 'lstat', 'lstat'); counted(fs, 'lstatSync', 'lstat'); counted(fs, 'existsSync', 'exists');
const ops = () => C.readdir + C.stat + C.lstat + C.exists;

const dirs = (() => { const tag = Date.now() + '-' + Math.floor(Math.random() * 1e5); return { ud: path.join(os.tmpdir(), 'eidx-ud-' + tag), dc: path.join(os.tmpdir(), 'eidx-docs-' + tag) }; })();
fs.mkdirSync(dirs.ud, { recursive: true }); fs.mkdirSync(dirs.dc, { recursive: true });

async function boot() {
  for (const k of Object.keys(require.cache)) if (k.startsWith(PROJ + path.sep) && !k.includes('node_modules')) delete require.cache[k];
  process.env.SCHOOL_APP_TEST_INSTALL_DIR = dirs.dc;
  const fe = { app: { isPackaged: false, getPath: (n) => (n === 'userData' ? dirs.ud : n === 'documents' ? dirs.dc : os.tmpdir()), getVersion: () => '1.0.0-test', requestSingleInstanceLock: () => true, whenReady: () => new Promise(() => {}), on() {}, quit() {}, getAppPath: () => PROJ }, shell: { openPath: async () => '' }, ipcMain: { handle() {}, on() {} }, BrowserWindow: function () {}, dialog: {}, Menu: {}, session: {} };
  const o = Module._load; Module._load = function (r, p, m) { if (r === 'electron') return fe; return o.call(this, r, p, m); };
  const { createApp } = require(path.join(PROJ, 'server/app'));
  const app = await createApp();
  Module._load = o;
  const server = http.createServer(app); await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const ev = require(path.join(PROJ, 'server/services/evidenceService'));
  const watcher = require(path.join(PROJ, 'server/services/evidenceWatcher'));
  let idx = null; try { idx = require(path.join(PROJ, 'server/services/evidenceIndex')); } catch (_) { /* نسخة قبل المرحلة 2 */ }
  for (let i = 0; i < 150 && typeof watcher.isReady === 'function' && !watcher.isReady(); i++) await sleep(100);
  await sleep(500);
  return { app, server, base: 'http://127.0.0.1:' + server.address().port, ev, watcher, idx };
}
async function shutdown(b) { await b.watcher.stop(); await new Promise((r) => b.server.close(r)); }

const J = async (b, p, init) => { const r = await fetch(b.base + p, init); return r.json(); };
function truth(b) {
  const type = b.app.locals.store.school.school_type; const root = b.app.locals.evidenceRoot; const per = {}; let tf = 0, wf = 0, by = 0;
  for (const code of b.ev.applicableCodes(type)) {
    const dir = path.join(root, ...b.ev.manifestFor(type)[code].relPath.split('/')); const files = [];
    if (fs.existsSync(dir)) for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (e.isFile()) { const st = fs.statSync(path.join(dir, e.name)); files.push({ name: e.name, bytes: st.size }); }
    per[code] = files; tf += files.length; if (files.length) wf++; by += files.reduce((a, f) => a + f.bytes, 0);
  }
  return { per, tf, wf, by };
}
async function matchesTruth(b, label) {
  const t = truth(b); const st = await J(b, '/api/stats'), pr = await J(b, '/api/progress');
  assert.strictEqual(st.totalFiles, t.tf, `${label}: stats.totalFiles ${st.totalFiles} != ${t.tf}`);
  assert.strictEqual(st.indicatorsWithFiles, t.wf, `${label}: indicatorsWithFiles`);
  assert.strictEqual(pr.school.totalFiles, t.tf, `${label}: progress.school.totalFiles`); assert.strictEqual(pr.school.totalBytes, t.by, `${label}: progress bytes`);
  for (const [c, files] of Object.entries(t.per)) { assert.strictEqual(pr.indicators[c].totalFiles, files.length, `${label}: ${c} count`); assert.strictEqual(pr.indicators[c].totalBytes, files.reduce((a, f) => a + f.bytes, 0), `${label}: ${c} bytes`); }
  return { st, pr, t };
}
async function eventually(fn, ms = 6000) { const t = Date.now(); let last; while (Date.now() - t < ms) { try { await fn(); return Date.now() - t; } catch (e) { last = e; await sleep(150); } } throw last; }

let pass = 0, failN = 0; const sig = [];
async function check(name, fn) { try { await fn(); pass++; console.log('  ✔', name); } catch (e) { failN++; console.log('  ✘', name, '→', (e.message || '').split('\n').slice(0, 3).join(' | ')); } }

(async () => {
  let b = await boot(); const hasIdx = !!b.idx;
  console.log(hasIdx ? '— فهرس الشواهد: موجود —' : '— نسخة قبل الفهرس (قياس مرجعي) —');
  await J(b, '/api/school', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'اختبار', stage: 'متوسط', admin_name: 'x', school_type: 'gov', setup_done: true }) });
  const type = 'gov'; const codes = b.ev.applicableCodes(type); const dirOf = (c) => b.ev.folderForCode(b.app.locals.evidenceRoot, c, type);
  const CA = codes[0], CB = codes[1], CC = codes[2], CD = codes[3];
  // بيانات اصطناعية سابقة للتشغيل
  for (const [i, c] of codes.entries()) for (let k = 0; k < (i % 4); k++) fs.writeFileSync(path.join(dirOf(c), `سابق ${k + 1}.pdf`), Buffer.alloc(500 + k));
  if (hasIdx) await b.idx.status && null;
  const sse = []; const sseReq = await new Promise((resolve) => { const req = http.get(b.base + '/api/events', (res) => { res.on('data', (d) => { for (const m of String(d).matchAll(/data: (.*)\n/g)) { try { sse.push(JSON.parse(m[1])); } catch (_) { /* ignore */ } } }); resolve(req); }); });
  await sleep(1500); sse.length = 0;
  // أول طلب بعد الإنشاء الخارجي: قد لا يكون المراقب سجّل الأحداث بعد (awaitWriteFinish) — ننتظر ثبات النتائج
  await eventually(async () => { await matchesTruth(b, 'بدء'); });

  console.log('1) بدء مع شواهد محفوظة مسبقًا');
  await check('الإحصاءات والتقدّم والملفات تطابق الفحص المباشر', async () => { await matchesTruth(b, 'بدء'); const f = await J(b, '/api/files/' + codes[3]); assert.strictEqual(f.files.length, truth(b).per[codes[3]].length); });

  console.log('2) طلبات متكررة دون تغيير');
  await check('عدّاد عمليات الملفات ثابت (0 في الطلبات المتكررة بالفهرس)، والنتائج متطابقة', async () => {
    await matchesTruth(b, 'تسخين'); const a = await J(b, '/api/stats'); const p0 = await J(b, '/api/progress'); const before = ops();
    for (let i = 0; i < 15; i++) { const x = await J(b, '/api/stats'); const y = await J(b, '/api/progress'); assert.deepStrictEqual(x, a); assert.deepStrictEqual(y, p0); await J(b, '/api/files/' + CA); }
    const d = ops() - before; sig.push('repeat15x3_fsOps=' + d);
    if (hasIdx) assert.strictEqual(d, 0, 'عمليات fs في الطلبات المتكررة: ' + d); else console.log('     (قياس مرجعي) عمليات fs في 45 طلبًا =', d);
  });

  console.log('3) إضافة شاهد (من البرنامج) — 4) حذفه — إعادة تسمية');
  const seq = () => b.app.locals.store.data._auditSeq;
  const actsSince = (s0) => b.app.locals.store.data.audit.filter((e) => e.id > s0).map((e) => e.action).reverse();
  await check('رفع شاهد ⇒ الإحصاءات/التقدّم/القائمة محدّثة فورًا + سجل التدقيق', async () => {
    const pre = await J(b, '/api/stats'); const a0 = seq();
    const up = await J(b, '/api/upload/' + CB, { method: 'POST', headers: { 'x-filename': encodeURIComponent('رفع جديد.pdf'), 'Content-Type': 'application/octet-stream' }, body: Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(300)]) });
    assert.ok(up.success, JSON.stringify(up));
    const { st } = await matchesTruth(b, 'بعد الرفع'); assert.strictEqual(st.totalFiles, pre.totalFiles + 1);
    assert.ok((await J(b, '/api/files/' + CB)).files.some((f) => f.name === 'رفع جديد.pdf'));
    await sleep(1200); const newActs = actsSince(a0); assert.ok(newActs.includes('file_uploaded'), newActs.join(',')); sig.push('upload_audit=' + newActs.join('+'));
  });
  await check('إعادة التسمية ⇒ محدّثة فورًا + file_renamed', async () => {
    const a0 = seq(); const r = await J(b, '/api/file/' + CB + '/rename', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ oldName: 'رفع جديد.pdf', newName: 'اسم آخر.pdf' }) });
    assert.ok(r.success, JSON.stringify(r)); await matchesTruth(b, 'بعد إعادة التسمية');
    const names = (await J(b, '/api/files/' + CB)).files.map((f) => f.name); assert.ok(names.includes('اسم آخر.pdf') && !names.includes('رفع جديد.pdf'));
    await sleep(1200); const newActs = actsSince(a0); assert.ok(newActs.includes('file_renamed')); sig.push('rename_audit=' + newActs.join('+'));
  });
  await check('الحذف ⇒ محدّثة فورًا + file_deleted', async () => {
    const pre = await J(b, '/api/stats'); const a0 = seq();
    const r = await J(b, '/api/file/' + CB + '/' + encodeURIComponent('اسم آخر.pdf'), { method: 'DELETE' }); assert.ok(r.success);
    const { st } = await matchesTruth(b, 'بعد الحذف'); assert.strictEqual(st.totalFiles, pre.totalFiles - 1);
    await sleep(1200); const newActs = actsSince(a0); assert.ok(newActs.includes('file_deleted')); sig.push('delete_audit=' + newActs.join('+'));
  });

  console.log('5) تغيير ملف موجود (خارجيًا) — 7) تغييرات خارجية');
  await check('تعديل محتوى ملف خارجيًا ⇒ يتحدّث الحجم/وقت التعديل في التقدّم والقائمة', async () => {
    const f = path.join(dirOf(CC), 'خارجي-تعديل.docx'); fs.writeFileSync(f, Buffer.alloc(100)); await eventually(async () => { await matchesTruth(b, 'إضافة خارجية'); });
    const m0 = (await J(b, '/api/files/' + CC)).files.find((x) => x.name === 'خارجي-تعديل.docx').modified;
    await sleep(1100); fs.writeFileSync(f, Buffer.alloc(4096));
    const t = await eventually(async () => { const x = (await J(b, '/api/files/' + CC)).files.find((y) => y.name === 'خارجي-تعديل.docx'); assert.strictEqual(x.bytes, 4096); assert.notStrictEqual(x.modified, m0); await matchesTruth(b, 'بعد التعديل'); });
    sig.push('external_change_visible=yes'); console.log('     (زمن ظهور التعديل الخارجي ≈ ' + t + ' ms في بيئة الاختبار)');
  });
  await check('إضافة وحذف وإعادة تسمية خارجية (Explorer) ⇒ تنعكس', async () => {
    const d = dirOf(CD); fs.writeFileSync(path.join(d, 'x1.png'), Buffer.alloc(10)); fs.writeFileSync(path.join(d, 'x2.png'), Buffer.alloc(20));
    await eventually(async () => { await matchesTruth(b, 'إضافة خارجية'); });
    fs.renameSync(path.join(d, 'x1.png'), path.join(d, 'x1-renamed.png')); fs.unlinkSync(path.join(d, 'x2.png'));
    await eventually(async () => { await matchesTruth(b, 'تغيير خارجي'); const n = (await J(b, '/api/files/' + CD)).files.map((f) => f.name); assert.ok(n.includes('x1-renamed.png') && !n.includes('x2.png') && !n.includes('x1.png')); });
  });
  await check('ملف مخفي وThumbs.db خارجيًا ⇒ يُحتسبان كما كان (سلوك العدّ لم يتغير) دون إشعارات واجهة', async () => {
    const d = dirOf(CA); const ssePre = sse.length; fs.writeFileSync(path.join(d, 'Thumbs.db'), Buffer.alloc(8)); fs.writeFileSync(path.join(d, '.مخفي'), Buffer.alloc(8));
    await eventually(async () => { await matchesTruth(b, 'مخفي'); });
    await sleep(700); assert.strictEqual(sse.slice(ssePre).filter((e) => /Thumbs|مخفي/.test(e.file || '')).length, 0, 'لا إشعارات للمخفي');
    fs.unlinkSync(path.join(d, 'Thumbs.db')); fs.unlinkSync(path.join(d, '.مخفي')); await eventually(async () => { await matchesTruth(b, 'بعد حذف المخفي'); });
  });
  await check('حذف مجلد مؤشر كاملًا خارجيًا ثم إعادة إنشائه ⇒ folderExists يتبع الواقع', async () => {
    const d = dirOf(CD); fs.rmSync(d, { recursive: true, force: true });
    await eventually(async () => { assert.strictEqual((await J(b, '/api/files/' + CD)).folderExists, false); await matchesTruth(b, 'بعد حذف مجلد'); });
    fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'عاد.pdf'), Buffer.alloc(5));
    await eventually(async () => { const f = await J(b, '/api/files/' + CD); assert.strictEqual(f.folderExists, true); assert.strictEqual(f.files.length, 1); await matchesTruth(b, 'بعد إعادة المجلد'); });
    const sm = await J(b, '/api/structure'); assert.ok(sm.indicatorMap[CD]);
  });

  console.log('6) تغييرات متقاربة زمنيًا');
  await check('30 ملفًا خارجيًا + 5 رفعات + حذف دفعة واحدة ⇒ نتيجة نهائية صحيحة ثم لا عمليات fs في الطلبات اللاحقة', async () => {
    const ssePre = sse.length; const d = dirOf(codes[5]);
    for (let i = 0; i < 30; i++) fs.writeFileSync(path.join(d, `دفعة ${i}.png`), Buffer.alloc(10 + i));
    await Promise.all([1, 2, 3, 4, 5].map((i) => J(b, '/api/upload/' + codes[6], { method: 'POST', headers: { 'x-filename': encodeURIComponent(`رفع-${i}.png`), 'Content-Type': 'application/octet-stream' }, body: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Buffer.alloc(40)]) })));
    for (let i = 0; i < 10; i++) fs.unlinkSync(path.join(d, `دفعة ${i}.png`));
    // طلبات أثناء العاصفة لا تفسد النتيجة النهائية
    for (let i = 0; i < 6; i++) { await J(b, '/api/stats'); await J(b, '/api/progress'); await sleep(60); }
    await eventually(async () => { await matchesTruth(b, 'دفعة'); }, 10000);
    const before = ops(); for (let i = 0; i < 10; i++) { await J(b, '/api/stats'); await J(b, '/api/progress'); }
    const d2 = ops() - before; if (hasIdx) assert.strictEqual(d2, 0, 'عمليات fs بعد الاستقرار: ' + d2);
    const adds = sse.slice(ssePre).filter((e) => e.event === 'add').length; sig.push('burst_sse_add_events=' + adds); console.log('     (أحداث add المُرسلة للواجهة في العاصفة: ' + adds + ')');
  });

  if (hasIdx) {
    console.log('9) ملف تعذّر الوصول إليه');
    await check('stat يفشل لملف واحد ⇒ يُتخطى دون إفساد الفهرس، ولا يُثبَّت الخطأ: بعد زواله يظهر الملف', async () => {
      const d = dirOf(codes[8]); const bad = path.join(d, 'مقفل.pdf'); fs.writeFileSync(bad, Buffer.alloc(33)); await eventually(async () => { await matchesTruth(b, 'قبل القفل'); });
      b.idx.invalidateDir(d); const orig = fs.promises.stat; let failing = true;
      fs.promises.stat = async function (p) { if (failing && String(p).endsWith('مقفل.pdf')) { const e = new Error('EACCES: permission denied'); e.code = 'EACCES'; throw e; } return orig.apply(this, arguments); };
      try {
        const f1 = await J(b, '/api/files/' + codes[8]); assert.ok(!f1.files.some((x) => x.name === 'مقفل.pdf'), 'تُخطي أثناء القفل');
        const st1 = await J(b, '/api/stats'); assert.ok(st1.totalFiles >= 0);
        failing = false; // زال القفل — لا إبطال ولا حدث ملف: يجب ألا يكون الخطأ العابر مخزَّنًا
        const f2 = await J(b, '/api/files/' + codes[8]); assert.ok(f2.files.some((x) => x.name === 'مقفل.pdf'), 'الخطأ العابر لا يُثبَّت في الفهرس');
      } finally { fs.promises.stat = orig; }
      await matchesTruth(b, 'بعد القفل');
    });
    await check('ملف يُحذف بين readdir وstat (سباق) ⇒ لا انهيار والنتيجة تطابق الواقع', async () => {
      const d = dirOf(codes[9]); fs.writeFileSync(path.join(d, 'يختفي.pdf'), Buffer.alloc(7)); await eventually(async () => { await matchesTruth(b, 'قبل السباق'); });
      b.idx.invalidateDir(d); const orig = fs.promises.stat; let once = true;
      fs.promises.stat = async function (p) { if (once && String(p).endsWith('يختفي.pdf')) { once = false; fs.unlinkSync(String(p)); } return orig.apply(this, arguments); };
      try { const f = await J(b, '/api/files/' + codes[9]); assert.ok(!f.files.some((x) => x.name === 'يختفي.pdf')); } finally { fs.promises.stat = orig; }
      await eventually(async () => { await matchesTruth(b, 'بعد السباق'); });
    });
    console.log('10) مقارنة الفهرس بمصدر الحقيقة + إعادة البناء');
    await check('verify ⇒ لا اختلافات؛ بعد إفساد متعمَّد داخل الذاكرة ⇒ verify يكشف ⇒ rebuild يصلح', async () => {
      await matchesTruth(b, 'قبل التحقق'); const v1 = await J(b, '/api/index/verify'); assert.strictEqual(v1.ok, true, JSON.stringify(v1.mismatches)); assert.ok(v1.checked > 40);
      const listing = b.idx.peekListing(dirOf(CA)); assert.ok(listing); listing.files.pop(); listing.files.push({ name: 'وهمي.pdf', bytes: 1, modified: new Date().toISOString() });
      const v2 = await J(b, '/api/index/verify'); assert.strictEqual(v2.ok, false); assert.ok(v2.mismatches.some((m) => m.code === CA));
      const rb = await J(b, '/api/index/rebuild', { method: 'POST' }); assert.strictEqual(rb.ok, true);
      const v3 = await J(b, '/api/index/verify'); assert.strictEqual(v3.ok, true, JSON.stringify(v3.mismatches)); await matchesTruth(b, 'بعد إعادة البناء');
    });
    await check('مفتاح الإيقاف SCHOOL_APP_EVIDENCE_INDEX=off ⇒ قراءة مباشرة بنتائج صحيحة', async () => {
      process.env.SCHOOL_APP_EVIDENCE_INDEX = 'off'; try { const b0 = ops(); await matchesTruth(b, 'off'); assert.ok(ops() - b0 > 100, 'تمت قراءة مباشرة'); assert.strictEqual((await J(b, '/api/index/status')).trusted, false); } finally { delete process.env.SCHOOL_APP_EVIDENCE_INDEX; }
    });
  }

  console.log('8) إعادة تشغيل البرنامج');
  sseReq.destroy(); const preRestart = truth(b); await shutdown(b);
  // تغيير أثناء توقف البرنامج
  const type2 = 'gov'; const rootDir = (() => { const ev = b.ev; return b.app.locals.evidenceRoot; })();
  const stoppedDir = b.ev.folderForCode(rootDir, codes[11], type2); fs.writeFileSync(path.join(stoppedDir, 'أثناء-التوقف.pdf'), Buffer.alloc(77));
  b = await boot();
  await check('بعد إعادة التشغيل: النتائج تطابق الواقع (بما فيه تغيير حدث أثناء التوقف)، والفهرس يبدأ فارغًا ثم يُبنى', async () => {
    if (hasIdx) assert.strictEqual(b.idx.status().counters.hits, 0, 'الفهرس بدأ فارغًا (لا إصابات قبل أول طلب) — لا حالة محفوظة على القرص');
    const { t } = await matchesTruth(b, 'بعد إعادة التشغيل'); assert.strictEqual(t.tf, preRestart.tf + 1);
    if (hasIdx) { const before = ops(); await J(b, '/api/stats'); await J(b, '/api/progress'); assert.strictEqual(ops() - before, 0); }
  });
  if (hasIdx) {
    console.log('13) شبكة الأمان: انتهاء عمر الفهرس يلتقط حدثًا فاته المراقب');
    await shutdown(b); process.env.SCHOOL_APP_EVIDENCE_INDEX_MAX_AGE_MS = '1000';
    b = await boot();
    await check('مراقب «ميّت صامتًا» ⇒ قد يتأخر الظهور حتى انتهاء العمر الأقصى، ثم يظهر بلا تدخل', async () => {
      await b.watcher.stop(); b.idx.setReady(true); // نحاكي مراقبًا توقف دون خطأ والفهرس ما زال موثوقًا
      await matchesTruth(b, 'تسخين'); const d = b.ev.folderForCode(b.app.locals.evidenceRoot, codes[12], type); fs.writeFileSync(path.join(d, 'فاته-المراقب.pdf'), Buffer.alloc(9));
      const stale = (await J(b, '/api/files/' + codes[12])).files.some((f) => f.name === 'فاته-المراقب.pdf'); sig.push('missed_event_stale_before_expiry=' + stale);
      await sleep(1300); const fresh = (await J(b, '/api/files/' + codes[12])).files.some((f) => f.name === 'فاته-المراقب.pdf'); assert.strictEqual(fresh, true); await matchesTruth(b, 'بعد انتهاء العمر'); assert.ok(b.idx.status().counters.expiries >= 1);
    });
    delete process.env.SCHOOL_APP_EVIDENCE_INDEX_MAX_AGE_MS;
  }
  await shutdown(b);
  console.log('\nبصمة السلوك (للمقارنة قبل/بعد):', sig.filter((x) => !/fsOps|stale_before|visible/.test(x)).join(' ; '));
  console.log(`النتيجة: ${pass} نجح، ${failN} فشل`);
  for (const d of Object.values(dirs)) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) { /* ignore */ } }
  process.exit(failN ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
