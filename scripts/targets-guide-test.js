'use strict';

/**
 * اختبار «المستهدفات» و«دليل الشاهد»:
 *   - /api/targets: التحقق من المدخلات، الحفظ في store.json، الاستعادة بعد «إعادة التشغيل»،
 *     فصل العائلات (gen/ec/se)، الاستقلال التام عن نتائج الهيئة والتقدّم، التدقيق، النسخ الاحتياطي.
 *   - /api/evidence-guide: سلامة البيانات المستخرجة من PDF الأربعة، مسارات القراءة فقط، ملفات PDF المرجعية.
 *   - المطابقة (EvidenceGuideMatch) على الهياكل الثلاثة (حكومي/أهلي، طفولة مبكرة، تربية خاصة):
 *     لا يُربط دليل إلا عند تطابق الرمز والنص؛ والرمز نفسه لمؤشر مختلف لا يُربط.
 *   - عدم المساس بالشواهد المرفوعة: رفع/قائمة/حذف تعمل كما كانت ولا يظهر فيها شيء من ملفات الدليل المرجعية.
 */

const path = require('path');
const os = require('os');
const Module = require('module');

const fakeUserData = path.join(os.tmpdir(), 'tg-test-userdata-' + Date.now());
const fakeDocs = path.join(os.tmpdir(), 'tg-test-docs-' + Date.now());
require('fs').mkdirSync(fakeUserData, { recursive: true });
require('fs').mkdirSync(fakeDocs, { recursive: true });
process.env.SCHOOL_APP_TEST_INSTALL_DIR = fakeDocs;

const fakeElectron = {
  app: { isPackaged: false, getPath: (n) => (n === 'userData' ? fakeUserData : n === 'documents' ? fakeDocs : os.tmpdir()), getVersion: () => '1.0.0-test', requestSingleInstanceLock: () => true, whenReady: () => Promise.resolve(), on: () => {}, quit: () => {} },
  shell: { openPath: async () => {} }, dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }), showErrorBox: () => {} },
  BrowserWindow: class {}, ipcMain: { handle: () => {} }, ipcRenderer: {}, contextBridge: { exposeInMainWorld: () => {} }, screen: {},
};
const origLoad = Module._load;
Module._load = function (request, parent, isMain) { if (request === 'electron') return fakeElectron; return origLoad.call(this, request, parent, isMain); };

(async () => {
  const fs = require('fs');
  const http = require('http');
  const vm = require('vm');
  const crypto = require('crypto');
  const assert = require('assert');
  const ROOT = path.join(__dirname, '..');
  const { createApp } = require('../server/app');
  const Store = require('../server/store/store');
  const paths = require('../electron/utils/paths');
  const Match = require('../app/js/evidence-guide-match.js');
  const { parseTargetValue } = require('../server/routes/targets');
  const app = await createApp();
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  let pass = 0, failN = 0;
  async function check(name, fn) { try { await fn(); pass++; console.log('  ✔', name); } catch (e) { failN++; console.log('  ✘', name, '→', e.message); } }
  const J = (u, o) => fetch(base + u, o).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null), headers: r.headers }));
  const put = (b) => J('/api/targets', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  const setType = (t) => J('/api/school', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ school_type: t }) });

  // هياكل المعايير الثلاثة من index.html (المصدر الوحيد لنصوص المؤشرات في البرنامج)
  const html = fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8');
  const ctx = {}; vm.createContext(ctx);
  vm.runInContext(html.slice(html.indexOf('const DOMAINS = ['), html.indexOf('function activeDomains')).replace(/const (DOMAINS|EC_DOMAINS|SE_DOMAINS)/g, 'var $1') + ';this.G=DOMAINS;this.E=EC_DOMAINS;this.S=SE_DOMAINS;', ctx);
  const flat = (D) => D.flatMap((d) => d.standards.flatMap((s) => s.indicators.map((i) => ({ domain: d, std: s, code: i.code, txt: i.txt, priv: !!i.priv }))));

  // ═══ المستهدفات ═══
  console.log('targets API');
  await check('GET starts empty', async () => { const r = await J('/api/targets'); assert.strictEqual(r.status, 200); assert.deepStrictEqual(r.body.targets, {}); assert.strictEqual(r.body.family, 'gen'); });
  const evBefore = JSON.stringify((await J('/api/evaluation')).body);
  const progBefore = JSON.stringify((await J('/api/progress')).body);
  await check('PUT saves a domain / standard / indicator target independently', async () => {
    for (const [level, id, value] of [['domain', '1', 90], ['standard', '1-1', 85], ['indicator', '1-1-1-1', 70.5]]) { const r = await put({ level, id, value }); assert.strictEqual(r.status, 200, level); assert.strictEqual(r.body.value, value); }
    const t = (await J('/api/targets')).body.targets;
    assert.strictEqual(t['domain:1'].value, 90); assert.strictEqual(t['standard:1-1'].value, 85); assert.strictEqual(t['indicator:1-1-1-1'].value, 70.5);
    assert(t['domain:1'].updatedAt);
  });
  await check('accepts boundaries 0 and 100 and numeric strings (incl. comma decimal)', async () => {
    assert.strictEqual((await put({ level: 'indicator', id: '1-1-1-2', value: 0 })).status, 200);
    assert.strictEqual((await put({ level: 'indicator', id: '1-1-1-2', value: 100 })).status, 200);
    const r = await put({ level: 'indicator', id: '1-1-1-2', value: '82,5' }); assert.strictEqual(r.status, 200); assert.strictEqual(r.body.value, 82.5);
  });
  await check('rejects invalid values (never stores them)', async () => {
    for (const v of [-1, 101, 100.01, NaN, Infinity, 'abc', '', '85.123', '1e2', null, undefined, true, [], {}, '٨٥']) {
      const r = await put({ level: 'indicator', id: '1-2-1-1', value: v }); assert.strictEqual(r.status, 400, 'value ' + JSON.stringify(v)); assert.strictEqual(r.body.reason, 'BAD_VALUE');
    }
    assert(!('indicator:1-2-1-1' in (await J('/api/targets')).body.targets));
  });
  await check('rejects unknown level / unknown id / malformed id', async () => {
    assert.strictEqual((await put({ level: 'school', id: '1', value: 50 })).body.reason, 'BAD_LEVEL');
    for (const [level, id] of [['indicator', '9-9-9-9'], ['standard', '1-9'], ['domain', '7'], ['indicator', '../x'], ['indicator', null], ['domain', 1]]) assert.strictEqual((await put({ level, id, value: 50 })).body.reason, 'UNKNOWN_ID', level + ' ' + id);
  });
  await check('overwrite replaces, and DELETE clears (idempotent)', async () => {
    await put({ level: 'standard', id: '1-1', value: 95 }); assert.strictEqual((await J('/api/targets')).body.targets['standard:1-1'].value, 95);
    assert.strictEqual((await J('/api/targets/standard/1-1', { method: 'DELETE' })).body.removed, true);
    assert.strictEqual((await J('/api/targets/standard/1-1', { method: 'DELETE' })).body.removed, false);
    assert(!('standard:1-1' in (await J('/api/targets')).body.targets));
    assert.strictEqual((await J('/api/targets/standard/9-9', { method: 'DELETE' })).status, 400);
  });
  await check('persisted in store.json and restored by a fresh Store (app restart)', async () => {
    const file = paths.getStoreFile(); assert(fs.existsSync(file));
    const reborn = new Store(file);
    assert.strictEqual(reborn.getTargets('gen')['domain:1'].value, 90);
    assert.strictEqual(reborn.getTargets('gen')['indicator:1-1-1-1'].value, 70.5);
    assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).targets.gen['domain:1'].value, 90);
  });
  await check('an old store.json without "targets" loads with an empty targets map (upgrade-safe)', async () => {
    const tmp = path.join(fakeUserData, 'old-store.json'); fs.writeFileSync(tmp, JSON.stringify({ school: { name: 'قديم' } }));
    const s = new Store(tmp); assert.deepStrictEqual(s.getTargets('gen'), {}); s.setTarget('gen', 'domain:1', 50); assert.strictEqual(new Store(tmp).getTargets('gen')['domain:1'].value, 50);
  });
  await check('targets never change the Authority results nor completion progress', async () => {
    assert.strictEqual(JSON.stringify((await J('/api/evaluation')).body), evBefore);
    assert.strictEqual(JSON.stringify((await J('/api/progress')).body), progBefore);
  });
  await check('every change is audited', async () => {
    const a = (await J('/api/audit?page=1&limit=50')).body.logs.filter((l) => l.action === 'target_changed'); assert(a.length >= 5); assert(a.some((l) => l.indicator === '1-1-1-1'));
  });
  await check('structure families are separate: switching to ec shows its own (empty) targets and its own id space', async () => {
    await setType('ec');
    const r = await J('/api/targets'); assert.strictEqual(r.body.family, 'ec'); assert.deepStrictEqual(r.body.targets, {});
    assert.strictEqual((await put({ level: 'indicator', id: '1-2-1-6', value: 77 })).status, 200); // مؤشر موجود في الطفولة المبكرة فقط
    await setType('gov');
    assert.strictEqual((await put({ level: 'indicator', id: '1-2-1-6', value: 77 })).status, 400);   // غير موجود في الحكومية
    assert.strictEqual((await J('/api/targets')).body.targets['domain:1'].value, 90);               // مستهدفات العائلة الأصلية سليمة
    assert(!('indicator:1-2-1-6' in (await J('/api/targets')).body.targets));
    await setType('private'); assert.strictEqual((await J('/api/targets')).body.family, 'gen'); await setType('gov');
  });
  await check('parseTargetValue unit cases', () => { assert.strictEqual(parseTargetValue('85'), 85); assert.strictEqual(parseTargetValue(' 7.5 '), 7.5); assert.strictEqual(parseTargetValue('101'), null); assert.strictEqual(parseTargetValue('7.'), null); });
  await check('backup archive contains store.json with the targets (so restore brings them back)', async () => {
    const r = await J('/api/backup', { method: 'POST' }); assert(r.body.success);
    const JSZip = require('jszip'); const f = fs.readdirSync(paths.getBackupsDir()).filter((n) => n.endsWith('.zip')).pop();
    const z = await JSZip.loadAsync(fs.readFileSync(path.join(paths.getBackupsDir(), f)));
    const st = JSON.parse(await z.file('store.json').async('string')); assert.strictEqual(st.targets.gen['domain:1'].value, 90);
  });

  // ═══ بيانات الدليل ═══
  console.log('evidence guide data');
  const DATA = JSON.parse(fs.readFileSync(path.join(ROOT, 'server', 'data', 'evidence-guide.json'), 'utf8'));
  const IND = DATA.indicators;
  await check('49 indicators, 4 domain files (16/13/13/7)', () => {
    assert.strictEqual(Object.keys(IND).length, 49);
    assert.deepStrictEqual(Object.fromEntries(Object.entries(DATA.files).map(([k, v]) => [k, v.indicatorCount])), { 1: 16, 2: 13, 3: 13, 4: 7 });
  });
  await check('each indicator is complete and sits in the file of its own domain / page range', () => {
    for (const [code, e] of Object.entries(IND)) {
      assert.strictEqual(e.code, code); assert.strictEqual(e.domain, code.split('-')[0]); assert.strictEqual(e.source.file, `guide-d${e.domain}.pdf`);
      assert(e.text.length > 15 && e.standard && e.documents.length >= 1 && e.records.length >= 1 && e.evidences.length >= 6, code);
      e.evidences.forEach((x, i) => assert.strictEqual(x.n, i + 1));
      assert(e.source.page >= 2 && e.source.pageEnd >= e.source.page && e.source.pageEnd <= DATA.files[e.domain].pages, code);
      for (const t of [e.text, e.standard, ...e.documents, ...e.records, ...e.evidences.map((x) => x.text)]) { assert(/[ء-ي]/.test(t), code + ' ' + t); assert(!/[ﭐ-﷿ﹰ-﻿]/.test(t), 'presentation forms left in ' + code); assert(!/ {2,}|^\s|\s$/.test(t), 'spacing ' + code); }
    }
  });
  await check('spot checks against the PDF pages (verified visually): 1-2-1-3, 4-1-1-4, 1-2-1-4', () => {
    const a = IND['1-2-1-3']; assert.strictEqual(a.standard, 'قيادة العملية التعليمية');
    assert.deepStrictEqual(a.documents, ['خطة التوجيه الطلابي وتقاريره', 'تقارير الانضباط المدرسي والسلوك']);
    assert.deepStrictEqual(a.records, ['سجل التوجيه الطلابي', 'سجل الانضباط المدرسي', 'سجل التوقيع على قواعد السلوك والمواظبة', 'سجل المخالفات السلوكية', 'سجل الانضباط المدرسي (حصر الغياب والتأخر)']);
    assert.strictEqual(a.evidences[1].text, 'تطبق المدرسة برامج توعوية بقواعد السلوك والمواظبة بأساليب متنوعة ومستمرة');
    assert.strictEqual(a.evidences[5].text, 'نسبة التزام المتعلمين بالحضور: 75% فأعلى');
    assert(IND['4-1-1-4'].evidences[1].text.startsWith('المقصف المدرسي يقدم غذاء') && IND['4-1-1-4'].evidences[1].text.endsWith('الاشتراطات الصحية'));
    assert(IND['1-2-1-4'].text.startsWith('تنفذ المدرسة برامج وأنشطة تربوية داعمة للسلوك الإيجابي') && IND['1-2-1-4'].text.endsWith('وتتابعها.'));
  });
  await check('bundled PDFs exist, are real PDFs and match the recorded sha256', () => {
    for (const [d, f] of Object.entries(DATA.files)) { const p = path.join(ROOT, 'server', 'data', 'evidence-guide', f.file); const b = fs.readFileSync(p); assert.strictEqual(b.slice(0, 4).toString(), '%PDF', d); assert.strictEqual(crypto.createHash('sha256').update(b).digest('hex'), f.sha256, d); }
  });

  console.log('evidence guide API');
  await check('GET /api/evidence-guide returns the index (no full details needed to render buttons)', async () => {
    const r = await J('/api/evidence-guide'); assert.strictEqual(r.status, 200); assert.strictEqual(Object.keys(r.body.indicators).length, 49);
    assert.strictEqual(r.body.indicators['1-1-1-1'].counts.evidences, 7); assert(!r.body.meta && !JSON.stringify(r.body).includes("appendixNote") && !JSON.stringify(r.body).includes("الملحق التفصيلي"));
  });
  await check('GET /api/evidence-guide/:code returns the right indicator (all 49 round-trip)', async () => {
    for (const code of Object.keys(IND)) { const r = await J('/api/evidence-guide/' + code); assert.strictEqual(r.status, 200, code); assert.strictEqual(r.body.code, code); assert.deepStrictEqual(r.body.evidences, IND[code].evidences); }
  });
  await check('unknown / malformed codes → 404 with a friendly Arabic message', async () => {
    for (const c of ['9-9-9-9', '1-1-1-9', 'abc', '1-1-1', '..%2F..%2Fetc', '1-1-1-1%00']) { const r = await J('/api/evidence-guide/' + c); assert.strictEqual(r.status, 404, c); assert(/[ء-ي]/.test(r.body.error)); }
  });
  await check('reference/source info is not sent to the UI at all (index + all 49 entries): no producer, author, sources, scope, title, source page/file', async () => {
    const bad = /الأحساء|فاطمة|الحسين|أداة تحليل الوثائق|هيئة تقويم التعليم والتدريب، سبتمبر|الدليل الإجرائي|الفريق التنفيذي|guide-d\d|ربط مؤشرات التقويم المدرسي بالوثائق/;
    const idxR = await J('/api/evidence-guide'); const txt = JSON.stringify(idxR.body);
    assert(!bad.test(txt), 'index leaks: ' + (txt.match(bad) || [])[0]);
    for (const k of ['producer', 'author', 'sources', 'scope', 'title']) assert(!(k in (idxR.body.meta || {})), 'meta.' + k);
    for (const code of Object.keys(IND)) { const r = await J('/api/evidence-guide/' + code); assert(!('source' in r.body), code); assert(!bad.test(JSON.stringify(r.body)), code); }
  });
  await check('the guide PDFs are no longer served to the UI (no /pdf route), but stay in the project as data', async () => {
    for (const d of [1, 2, 3, 4]) { assert.notStrictEqual((await fetch(`${base}/api/evidence-guide/pdf/${d}`)).status, 200); assert(fs.existsSync(path.join(ROOT, 'server', 'data', 'evidence-guide', `guide-d${d}.pdf`))); }
  });
  await check('guide endpoints are read-only (no write verbs)', async () => {
    for (const m of ['POST', 'PUT', 'DELETE', 'PATCH']) { const r = await fetch(`${base}/api/evidence-guide/1-1-1-1`, { method: m }); assert([404, 405].includes(r.status), m + ' ' + r.status); }
  });

  // ═══ المطابقة على الهياكل الثلاثة ═══
  console.log('matching (code + text) on the three structures');
  const PEERS = Object.values(IND);
  const matchAll = (list, strict) => list.map((x) => ({ x, r: Match.matchIndicator(x.txt, IND[x.code], { strict, peers: PEERS }) }));
  await check('government/private structure: all 49 guide indicators confirmed; the 3 private-only ones are "none"', () => {
    const m = matchAll(flat(ctx.G), false); const c = (s) => m.filter((y) => y.r.status === s);
    assert.strictEqual(c('confirmed').length, 49); assert.strictEqual(c('none').length, 3); assert(c('none').every((y) => y.x.priv)); assert.strictEqual(c('review').length + c('mismatch').length, 0);
  });
  await check('early-childhood / special-education: code is the key, wording differences allowed ONLY when the guide indicator is the closest of all 49 (1-1-1-1 «مكتملة العناصر» ≈ «شاملة» is confirmed)', () => {
    for (const [name, D, min] of [['ec', ctx.E, 25], ['se', ctx.S, 20]]) {
      const L = flat(D), m = matchAll(L, true);
      const y11 = m.find((y) => y.x.code === '1-1-1-1'); assert(/مكتملة العناصر/.test(y11.x.txt) && /شاملة/.test(IND['1-1-1-1'].text), name);
      assert.strictEqual(y11.r.status, 'confirmed', name + ' 1-1-1-1'); assert.strictEqual(y11.r.method, 'code-context');
      for (const y of m) if (y.r.status === 'confirmed') {
        const own = Match.similarity(y.x.txt, IND[y.x.code].text).ratio; assert(own >= 0.6, name + ' ' + y.x.code);
        for (const g of PEERS) if (g.code !== y.x.code) assert(Match.similarity(y.x.txt, g.text).ratio < own || Match.normalize(y.x.txt) === Match.normalize(IND[y.x.code].text), name + ' ' + y.x.code + ' vs ' + g.code);
      }
      assert(m.filter((y) => y.r.status === 'confirmed').length >= min, name + ' confirmed ' + m.filter((y) => y.r.status === 'confirmed').length);
      assert(m.filter((y) => y.r.status === 'none').every((y) => !IND[y.x.code]));
    }
  });
  await check('same code, different indicator is never linked (ec 3-1-1-4 is maths, the guide\'s is reading)', () => {
    const ec = flat(ctx.E).find((x) => x.code === '3-1-1-4'); assert(/الرياضيات/.test(ec.txt)); assert(/القراءة/.test(IND['3-1-1-4'].text));
    assert.notStrictEqual(Match.matchIndicator(ec.txt, IND['3-1-1-4'], { strict: true, peers: PEERS }).status, 'confirmed'); assert.strictEqual(Match.matchIndicator(ec.txt, IND['3-1-1-4'], { peers: PEERS }).method, 'ambiguous');
    assert.notStrictEqual(Match.matchIndicator(ec.txt, IND['3-1-1-4'], { strict: false }).status, 'confirmed');
    const ec125 = flat(ctx.E).find((x) => x.code === '1-2-1-5'); assert.notStrictEqual(Match.matchIndicator(ec125.txt, IND['1-2-1-5'], { peers: PEERS }).status, 'confirmed');
  });
  await check('matcher unit cases: word substitution is not a match; extra clause is; empty/short texts are not', () => {
    assert.strictEqual(Match.matchIndicator('يحقق المتعلمون تقدما في مجال الرياضيات قياسا على المستوى السابق', { text: 'يحقق المتعلمون تقدما في مجال القراءة قياسا على مستوى أداء المدرسة السابق' }).status !== 'confirmed', true);
    assert.strictEqual(Match.matchIndicator('تضع المدرسة خطة تشغيلية شاملة وفق أهداف', { text: 'تضع المدرسة خطة تشغيلية شاملة وفق أهداف تطويرية محددة.' }).status, 'confirmed');
    assert.strictEqual(Match.matchIndicator('', { text: 'نص' }).status, 'review');
    assert.strictEqual(Match.matchIndicator('نص قصير', { text: 'نص قصير' }).method, 'exact');
    assert.strictEqual(Match.matchIndicator('نص', null).status, 'none');
  });

  // ═══ الشواهد المرفوعة لا تتأثر ═══
  console.log('uploaded evidence is untouched');
  await check('upload → list → open → delete still work, and no guide file leaks into the evidence tree', async () => {
    const code = '1-1-1-1', name = 'شاهد-اختبار.pdf';
    const body = Buffer.from('%PDF-1.4\n% evidence\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
    const up = await fetch(`${base}/api/upload-raw/${code}`, { method: 'POST', headers: { 'Content-Type': 'application/pdf', 'x-filename': encodeURIComponent(name) }, body });
    assert.strictEqual(up.status, 200, 'upload ' + up.status);
    const list = (await J('/api/files/' + code)).body; const files = list.files || list; assert(files.some((f) => f.name === name));
    assert(!files.some((f) => /guide|دليل/i.test(f.name)));
    const got = await fetch(`${base}/api/file/${code}/${encodeURIComponent(name)}`); assert.strictEqual(got.status, 200);
    await J('/api/evidence-guide/' + code); await J('/api/evidence-guide'); // قراءة الدليل لا تغيّر شيئًا
    assert((((await J('/api/files/' + code)).body.files) || []).some((f) => f.name === name));
    const del = await fetch(`${base}/api/file/${code}/${encodeURIComponent(name)}`, { method: 'DELETE' }); assert.strictEqual(del.status, 200);
    assert(!(((await J('/api/files/' + code)).body.files) || []).some((f) => f.name === name));
  });
  await check('no reference PDF was written anywhere under the evidence root', () => {
    const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
    assert(!walk(app.locals.evidenceRoot).some((p) => /guide-d\d\.pdf$/.test(p)));
  });

  console.log(`\ntargets-guide: ${pass} passed, ${failN} failed`);
  server.close(); setTimeout(() => process.exit(failN ? 1 : 0), 100);
})().catch((e) => { console.error(e); process.exit(1); });
