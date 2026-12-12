'use strict';

/**
 * قياس أداء المرحلة 2 (فهرسة الشواهد): عدّ عمليات نظام الملفات وزمن الاستجابة لطلبات الإحصاءات/التقدّم/الملفات/الهيكل
 * على شجرة شواهد اصطناعية (مجلدات مؤقتة، لا تمس بيانات المستخدم) + مقارنة دقة النتائج بفحص مستقل مباشر.
 *   PROJ=<مسار مشروع> SCALES=2,10,40 REPEAT=20 OUT=<ملف json> node scripts/perf-phase2-bench.js
 * يُحصي فقط استدعاءات fs الصادرة من server/services وserver/routes (بحسب مسار الاستدعاء) فلا يختلط بعمل chokidar الداخلي.
 * الأزمنة اصطناعية على بيئة الاختبار الحالية — ليست قياسًا لجهاز المستخدم على Windows.
 */
const path = require('path');
const os = require('os');
const fs = require('fs');
const Module = require('module');
const http = require('http');
const PROJ = process.env.PROJ || path.join(__dirname, '..');
const SCALES = (process.env.SCALES || '2,10,40').split(',').map(Number);
const REPEAT = +(process.env.REPEAT || 20);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── عدّادات fs (تُحسب فقط إذا صدر الاستدعاء من server/services أو server/routes) ──
const C = { readdir: 0, stat: 0, lstat: 0, exists: 0 };
function counted(obj, name, key) {
  const orig = obj[name];
  obj[name] = function () { const s = new Error().stack || ''; if (/[\\/]server[\\/](services|routes)[\\/]/.test(s) && !/chokidar/.test(s)) C[key]++; return orig.apply(this, arguments); };
}
counted(fs.promises, 'readdir', 'readdir'); counted(fs, 'readdirSync', 'readdir');
counted(fs.promises, 'stat', 'stat'); counted(fs, 'statSync', 'stat');
counted(fs.promises, 'lstat', 'lstat'); counted(fs, 'lstatSync', 'lstat');
counted(fs, 'existsSync', 'exists');
const snap = () => ({ ...C });
const diff = (a, b) => ({ readdir: b.readdir - a.readdir, stat: b.stat - a.stat, lstat: b.lstat - a.lstat, exists: b.exists - a.exists });
const total = (d) => d.readdir + d.stat + d.lstat + d.exists;

async function boot() {
  const tag = Date.now() + '-' + Math.floor(Math.random() * 1e5);
  const userData = path.join(os.tmpdir(), 'p2b-ud-' + tag), docs = path.join(os.tmpdir(), 'p2b-docs-' + tag);
  fs.mkdirSync(userData, { recursive: true }); fs.mkdirSync(docs, { recursive: true });
  process.env.SCHOOL_APP_TEST_INSTALL_DIR = docs;
  const fe = { app: { isPackaged: false, getPath: (n) => (n === 'userData' ? userData : n === 'documents' ? docs : os.tmpdir()), getVersion: () => '1.0.0-test', requestSingleInstanceLock: () => true, whenReady: () => new Promise(() => {}), on() {}, quit() {}, getAppPath: () => PROJ }, shell: { openPath: async () => '' }, ipcMain: { handle() {}, on() {} }, BrowserWindow: function () {}, dialog: {}, Menu: {}, session: {} };
  const o = Module._load; Module._load = function (r, p, m) { if (r === 'electron') return fe; return o.call(this, r, p, m); };
  const { createApp } = require(path.join(PROJ, 'server/app'));
  const app = await createApp();
  const server = http.createServer(app); await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { app, server, base: 'http://127.0.0.1:' + server.address().port };
}
const get = async (base, p) => { const r = await fetch(base + p); return r.json(); };
function pct(a, p) { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; }
const ms = (ns) => +(Number(ns) / 1e6).toFixed(2);

async function timed(base, p, n) {
  const times = []; const c0 = snap();
  for (let i = 0; i < n; i++) { const t = process.hrtime.bigint(); await get(base, p); times.push(ms(process.hrtime.bigint() - t)); }
  const d = diff(c0, snap());
  return { avgMs: +(times.reduce((a, b) => a + b, 0) / n).toFixed(2), p50Ms: pct(times, 0.5), p95Ms: pct(times, 0.95), firstMs: times[0], fsPerRequest: +(total(d) / n).toFixed(1), readdirPerReq: +(d.readdir / n).toFixed(1), statPerReq: +((d.stat + d.lstat) / n).toFixed(1), existsPerReq: +(d.exists / n).toFixed(1) };
}

// فحص مستقل مباشر (مرجع الدقة): لا يستخدم أي دالة من الخدمات
function referenceTruth(evidenceRoot, evidenceService, schoolType) {
  const codes = evidenceService.applicableCodes(schoolType); const per = {}; let totalFiles = 0, withFiles = 0, bytes = 0;
  for (const code of codes) {
    const dir = path.join(evidenceRoot, ...evidenceService.manifestFor(schoolType)[code].relPath.split('/'));
    let n = 0, b = 0;
    if (fs.existsSync(dir)) for (const e of fs.readdirSync(dir, { withFileTypes: true })) { if (!e.isFile()) continue; n++; b += fs.statSync(path.join(dir, e.name)).size; }
    per[code] = { n, b }; totalFiles += n; if (n) withFiles++; bytes += b;
  }
  return { per, totalFiles, withFiles, bytes, codes: codes.length };
}

(async () => {
  const results = [];
  for (const avg of SCALES) {
    const { app, server, base } = await boot();
    await fetch(base + '/api/school', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'قياس', stage: 'متوسط', admin_name: 'x', school_type: 'gov', setup_done: true }) });
    const ev = require(path.join(PROJ, 'server/services/evidenceService'));
    const type = app.locals.store.school.school_type; const codes = ev.applicableCodes(type);
    // توزيع حتمي: بعض المؤشرات فارغة، بعضها فوق الحد (6)
    let made = 0;
    codes.forEach((code, i) => {
      const dir = ev.folderForCode(app.locals.evidenceRoot, code, type); fs.mkdirSync(dir, { recursive: true });
      const n = i % 5 === 0 ? 0 : Math.max(1, Math.round(avg * (0.4 + ((i * 7) % 11) / 5)));
      for (let k = 0; k < n; k++) { fs.writeFileSync(path.join(dir, `شاهد ${k + 1}.${['pdf', 'png', 'docx', 'xlsx'][k % 4]}`), Buffer.alloc(1024 + k)); made++; }
    });
    // انتظار جاهزية المراقب إن وُجد، وإلا مهلة ثابتة
    const w = require(path.join(PROJ, 'server/services/evidenceWatcher'));
    for (let i = 0; i < 100 && typeof w.isReady === 'function' && !w.isReady(); i++) await sleep(100);
    await sleep(800);
    const code0 = codes.find((c, i) => i % 5 !== 0);
    const row = { avgFilesPerIndicator: avg, indicators: codes.length, totalFiles: made };
    row.stats = await timed(base, '/api/stats', REPEAT);
    row.progress = await timed(base, '/api/progress', REPEAT);
    row.filesOne = await timed(base, '/api/files/' + code0, REPEAT);
    row.structure = await timed(base, '/api/structure', REPEAT);
    // «تحميل الصفحة الرئيسية»: stats + progress + structure + files للمؤشر بالتوازي
    const c0 = snap(); const t = process.hrtime.bigint();
    for (let i = 0; i < 5; i++) await Promise.all([get(base, '/api/stats'), get(base, '/api/progress'), get(base, '/api/structure'), get(base, '/api/files/' + code0)]);
    row.burst4x5 = { totalMs: ms(process.hrtime.bigint() - t), fsOps: total(diff(c0, snap())) };
    // الدقة
    const truth = referenceTruth(app.locals.evidenceRoot, ev, type);
    const st = await get(base, '/api/stats'), pr = await get(base, '/api/progress');
    const perOk = Object.entries(truth.per).every(([c, v]) => pr.indicators[c].totalFiles === v.n && pr.indicators[c].totalBytes === v.b);
    row.accuracy = { statsTotalFiles: st.totalFiles === truth.totalFiles, statsWithFiles: st.indicatorsWithFiles === truth.withFiles, progressPerIndicator: perOk, progressSchoolFiles: pr.school.totalFiles === truth.totalFiles, progressSchoolBytes: pr.school.totalBytes === truth.bytes };
    results.push(row);
    if (typeof w.stop === 'function') await w.stop();
    server.close();
    Module._load = Module._load; // نفس العملية: التالي يعيد التهيئة
    // إعادة تحميل الوحدات للمقياس التالي (حالة الفهرس/المراقب نظيفة)
    for (const k of Object.keys(require.cache)) if (k.startsWith(PROJ + path.sep) && !k.includes('node_modules')) delete require.cache[k];
  }
  const out = JSON.stringify({ proj: PROJ, repeat: REPEAT, results }, null, 1);
  if (process.env.OUT) fs.writeFileSync(process.env.OUT, out);
  console.log(out);
  process.exit(0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
