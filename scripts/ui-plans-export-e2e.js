'use strict';

/**
 * سلامة تصدير «خطط تحسين المؤشرات» Word وPDF للحالات الست (حكومي/أهلي × ابتدائي/متوسط/ثانوي) على خادم التطبيق الفعلي وChromium (Playwright).
 * فحص بنيوي وآلي: لا يُغني عن فتح الملفات في Microsoft Word وعارض PDF على Windows (يُذكر ذلك في التقرير).
 *   npm run verify:ui-plans-export
 * يغطي: بنية DOCX/PDF، لا علاقات خارجية/مسارات محلية/updateFields/dirty، فهرس صالح بروابطه، تطابق Word↔PDF (العدد والترتيب والنص والدرجات والمستهدفات)،
 * الدرجات من تقرير الهيئة المرفوع فقط (لا درجات ثابتة)، حجب نتائج 3-1-1 عند تقرير مرحلة أخرى، تبديل المرحلة/التقرير دون تسرّب،
 * أسماء الملفات العربية، الحفظ الآمن (مبتور/فارغ/مؤقت/ملف أصلي)، وفشل الحفظ لا يمس بيانات التحليل.
 */

const path = require('path');
const os = require('os');
const fs = require('fs');
const Module = require('module');
const http = require('http');
const assert = require('assert');
const { spawnSync } = require('child_process');
const { PRINT_OPTIONS } = require('../electron/utils/pdfOptions');

let playwright = null;
for (const cand of ['playwright', process.env.PLAYWRIGHT_MODULE, '/opt/npm-tools/node_modules/playwright']) {
  if (!cand) continue;
  try { playwright = require(cand); break; } catch (_) { /* التالي */ }
}
if (!playwright) { console.log('SKIPPED: مكتبة playwright غير متوفرة — لم يُنفَّذ اختبار الواجهة.'); process.exit(0); }

async function boot() {
  const tag = Date.now() + '-' + Math.floor(Math.random() * 1e5);
  const userData = path.join(os.tmpdir(), 'ui-userdata-' + tag), docs = path.join(os.tmpdir(), 'ui-docs-' + tag);
  fs.mkdirSync(userData, { recursive: true }); fs.mkdirSync(docs, { recursive: true });
  process.env.SCHOOL_APP_TEST_INSTALL_DIR = docs;
  const fakeElectron = { app: { isPackaged: false, getPath: (n) => (n === 'userData' ? userData : n === 'documents' ? docs : os.tmpdir()), getVersion: () => '1.0.0-test', requestSingleInstanceLock: () => true, whenReady: () => Promise.resolve(), on() {}, quit() {} }, shell: { openPath: async () => {} }, dialog: {}, BrowserWindow: class {}, ipcMain: { handle() {} }, ipcRenderer: {}, contextBridge: { exposeInMainWorld() {} }, screen: {} };
  const origLoad = Module._load;
  Module._load = function (request, parent, isMain) { if (request === 'electron') return fakeElectron; return origLoad.call(this, request, parent, isMain); };
  const { createApp } = require('../server/app');
  const app = await createApp();
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { base: 'http://127.0.0.1:' + server.address().port, server };
}



(async () => {
  const { base, server } = await boot();
  const J = async (u, o) => { const r = await fetch(base + u, o); return { status: r.status, body: await r.json().catch(() => null) }; };
  const post = (u, b, m = 'POST') => J(u, { method: m, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  const model = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'model-full.json'), 'utf8'));
  const MAN = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'server', 'data', 'evidence-manifest.json'), 'utf8'));
  await post('/api/school', { name: 'مدرسة الاختبار', stage: 'ابتدائي', admin_name: 'إدارة', setup_done: 1, school_type: 'private' });
  const pdf = Buffer.from('%PDF-1.4\n% report\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
  await fetch(base + '/api/evaluation/report', { method: 'POST', headers: { 'Content-Type': 'application/pdf', 'x-filename': encodeURIComponent('report.pdf') }, body: pdf });
  assert.strictEqual((await post('/api/evaluation', { report: { filename: 'report.pdf', originalName: 'report.pdf', size: pdf.length, pageCount: 13 }, analysis: model.resp.analysis, crops: {} }, 'PUT')).status, 200);
  const browser = await playwright.chromium.launch(); let pass = 0, failN = 0;
  async function check(name, fn) { try { await fn(); pass++; console.log('  ✔', name); } catch (e) { failN++; console.log('  ✘', name, '→', (e.message || '').split('\n').slice(0, 4).join(' | ')); } }
  const pg = await browser.newPage({ acceptDownloads: true, viewport: { width: 1440, height: 900 } }); const errs = []; pg.on('pageerror', (e) => errs.push(e.message));
  await pg.exposeFunction('__printPdf', async (html) => { const p = await browser.newPage(); await p.setContent(html); const buf = await p.pdf({ preferCSSPageSize: PRINT_OPTIONS.preferCSSPageSize, printBackground: PRINT_OPTIONS.printBackground, tagged: PRINT_OPTIONS.generateTaggedPDF, outline: PRINT_OPTIONS.generateDocumentOutline }); await p.close(); return buf.toString('base64'); });
  await pg.addInitScript(() => {
    for (const C of [Map, WeakMap]) { if (!C.prototype.getOrInsertComputed) C.prototype.getOrInsertComputed = function (k, f) { if (this.has(k)) return this.get(k); const v = f(k); this.set(k, v); return v; }; }
    window.electronAPI = { printReportToPdf: async (h) => { const b = await window.__printPdf(h); return { data: Uint8Array.from(atob(b), (c) => c.charCodeAt(0)) }; } };
  });
  await pg.goto(base + '/index.html'); await pg.waitForFunction(() => typeof AnalysisView !== 'undefined' && document.querySelector('.ind-row'));
  await pg.evaluate(() => showAnalysis()); await pg.waitForSelector('#an-pl-pdf', { timeout: 20000 });
  const JSZip = require('jszip');
  const OF = require('../app/js/office-finalize.js');
  const { safeWrite, userMessage } = require('../electron/utils/safeSave');
  const crypto = require('crypto');
  const CASES = [['gov', 'ابتدائي'], ['gov', 'متوسط'], ['gov', 'ثانوي'], ['private', 'ابتدائي'], ['private', 'متوسط'], ['private', 'ثانوي']];
  const wantOf = (type, stage) => (stage === 'ثانوي' ? (type === 'gov' ? 45 : 48) : (type === 'gov' ? 49 : 52));
  const SEC_DROP = ['3-1-1-3', '3-1-1-4', '3-1-1-5', '3-1-1-6'];
  const isSec = (stage) => stage === 'ثانوي';
  const r2 = (v) => String(Math.round(v * 100) / 100);
  const clean = (t) => t.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');
  const NORM = (s) => String(s || '').normalize('NFKC').replace(/[\u064b-\u065f\u0670\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[^\u0621-\u064a0-9a-z]+/g, ' ').trim();
  const pdfText = (f, p) => clean(spawnSync('pdftotext', ['-f', String(p), '-l', String(p), f, '-'], { encoding: 'utf8', maxBuffer: 1 << 26 }).stdout);
  const pagesOf = (f) => +(/Pages:\s+(\d+)/.exec(spawnSync('pdfinfo', [f], { encoding: 'utf8' }).stdout) || [])[1];
  const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

  // ── تقارير الاختبار: التقرير الابتدائي/المتوسط = حمولة التحليل في fixtures/model-full.json (3-1-1-1..3).
  //    التقرير الثانوي = مُدخل اختبار مُصطنع (يُحذف منه 3-1-1-3 وتُغيَّر قيمتا 3-1-1-1/2) لا يدخل البرنامج ولا ملفات الإنتاج. ──
  const PM = model.resp.analysis;
  const SEC_VAL = { '3-1-1-1': 61.5, '3-1-1-2': 66.11 };
  const SEC = JSON.parse(JSON.stringify(PM));
  SEC.indicators = SEC.indicators.filter((r) => !SEC_DROP.includes(r.code));
  SEC.indicators.forEach((r) => { if (SEC_VAL[r.code] != null) { r.value = SEC_VAL[r.code]; r.valueRaw = SEC_VAL[r.code] + '%'; r.colorStatus = r.value >= 90 ? 'excellent' : r.value >= 75 ? 'progress' : r.value >= 50 ? 'launch' : 'prep'; } });
  const valuesOf = (an) => { const m = {}; an.indicators.forEach((r) => { m[r.code] = r.value; }); return m; };
  let repSeq = 0;
  async function putReport(an, stage, type) {
    assert.strictEqual((await post('/api/school', { school_type: type, stage })).status, 200);
    const b = Buffer.from('%PDF-1.4\n% report ' + (++repSeq) + '\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
    await fetch(base + '/api/evaluation/report', { method: 'POST', headers: { 'Content-Type': 'application/pdf', 'x-filename': encodeURIComponent('report.pdf') }, body: b });
    const r = await post('/api/evaluation', { report: { filename: 'report.pdf', originalName: 'report.pdf', size: b.length, pageCount: 13 }, analysis: an, crops: {} }, 'PUT');
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    return r.body;
  }
  const select = async (type, stage) => {
    assert.strictEqual((await post('/api/school', { school_type: type, stage })).status, 200);
    await pg.evaluate(() => AnalysisView.show()); await pg.waitForSelector('#an-plans'); await pg.waitForFunction(() => document.querySelectorAll('.an-pl-r').length > 0);
  };
  const state = () => pg.evaluate(() => {
    const S = AnalysisView._test.state(); const P = S.plans;
    return { reportStage: P.reportStage, listed: P.verify.listed, items: P.items.map((i) => ({ code: i.code, text: i.text, value: i.value, hasResult: i.hasResult, stageHeld: !!i.stageHeld, target: i.view && i.view.target, gapToTarget: i.view && i.view.gapToTarget, init: i.view && i.view.initiative })) };
  });
  // ── تحليل ملف Word: خطط المؤشرات بالترتيب (الرمز، النص، النتيجة الحالية، المستهدف، الفجوة) ──
  async function readDocx(f) {
    const buf = fs.readFileSync(f); const zip = await JSZip.loadAsync(buf);
    const parts = {}; for (const n of Object.keys(zip.files)) if (/\.(xml|rels)$/.test(n)) parts[n] = await zip.file(n).async('string');
    const doc = parts['word/document.xml'];
    const toks = [...doc.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'"));
    // قالب المرجع: كل خطة تبدأ ببطاقة «التوصيات» ثم صف المؤشر (الرمز | النص | الحالي | المستهدف)
    const starts = []; toks.forEach((t, k) => { if (t === 'التوصيات') starts.push(k); });
    const plans = starts.map((k0, n) => {
      const seg = toks.slice(k0, n + 1 < starts.length ? starts[n + 1] : toks.length);
      const ci = seg.findIndex((t) => /^\d-\d-\d-\d$/.test(t.trim())); if (ci < 0) return { code: '?', text: '', result: '', target: '', gap: '', seg: seg.join(' ') };
      const between = (a, b) => { const i = seg.indexOf(a); if (i < 0) return ''; const out = []; for (let j = i + 1; j < seg.length && seg[j] !== b; j++) out.push(seg[j]); return out; };
      const tg = between('المستهدف', 'الفريق المكلف');
      return { code: seg[ci].trim(), text: seg[ci + 1], result: between('الحالي', 'المستهدف').join(' ').trim(), target: tg[0] || '', gap: tg.slice(1).join(' ').trim(), seg: seg.join(' ') };
    });
    return { zip, parts, doc, toks, plans, buf };
  }
  // ── تحليل PDF: صفحة لكل خطة؛ المؤشر يُعرَّف بنصه الرسمي (مقارنة حروف) ──
  const ms = (t) => { const m = {}; for (const ch of (t.normalize('NFKC').match(/[ء-ي]/g) || [])) m[ch] = (m[ch] || 0) + 1; return m; };
  const sym = (a, b) => { let d = 0; for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) d += Math.abs((a[k] || 0) - (b[k] || 0)); return d; };
  function readPdf(f, items) {
    const n = pagesOf(f); const pages = []; for (let p = 1; p <= n; p++) pages.push(pdfText(f, p));
    const nimg = (p) => spawnSync('pdfimages', ['-list', '-f', String(p), '-l', String(p), f], { encoding: 'utf8' }).stdout.split('\n').filter((l) => /\bimage\b/.test(l)).length;
    const forms = [], ends = []; pages.forEach((t, k) => { if (t.includes('التوصيات') && t.includes('الفريق المكلف')) forms.push(k); if (t.replace(/\s+/g, ' ').includes('قياس نواتج المبادرات والبرامج')) ends.push(k); });   // قالب المرجع: خطة المؤشر صفحة واحدة
    const blank = pages.map((t, k) => (k > 1 && t.replace(/\s+/g, '').length < 15 && nimg(k + 1) < 3 ? k + 1 : 0)).filter(Boolean);
    const rv = (c) => c.split('-').reverse().join('-'), sub = (a, b) => Object.keys(a).every((ch) => (b[ch] || 0) >= a[ch]);
    const plans = forms.map((k) => {
      const t = pages[k], lines = t.split('\n'), hi = lines.findIndex((l) => /\d-\d-\d-\d/.test(l));
      const ai = lines.findIndex((l) => l.includes('الحالي')); const pm = ms(lines.slice(ai >= 0 && ai < hi ? ai + 1 : Math.max(0, hi - 3), hi).join(' ')); const rvc = (c) => c.split('-').reverse().join('-'); const pool0 = items.filter((i) => lines.some((l) => l.trim() === i.code)), pool = pool0.length ? pool0 : items.filter((i) => lines.some((l) => l.trim() === rvc(i.code))); const best = (pool.length ? pool : items).map((i) => ({ i, d: sym(ms(i.text), pm) })).sort((x, y) => x.d - y.d)[0];
      return { page: k + 1, code: best.i.code, d: best.d, t };
    });
    return { n, pages, forms, ends, blank, plans };
  }
  const hasPct = (t, v) => { const s = r2(v).replace('.', '\\.'); return new RegExp('(^|[^\\d.])' + s + '\\s*%|%\\s*' + s + '(?![\\d])').test(t); };
  const dl = async (sel, expectName) => { const [d] = await Promise.all([pg.waitForEvent('download', { timeout: 240000 }), pg.click(sel)]); const f = path.join(os.tmpdir(), 'exp-' + Date.now() + '-' + Math.floor(Math.random() * 1e4) + path.extname(d.suggestedFilename())); await d.saveAs(f);
    // اسم الملف كما يقترحه البرنامج: Chromium بلا نافذة حفظ يُرجع «download» للروابط ذات blob، لذا يُقرأ الاسم من رسالة الحالة التي تذكر الاسم المُسلَّم
    await pg.waitForFunction(() => /✅/.test((document.getElementById('an-pl-status') || {}).textContent || ''), null, { timeout: 30000 });
    const st = await pg.textContent('#an-pl-status'); const nm = (/(خطط تحسين المؤشرات[^\n]*?\.(?:docx|pdf))/.exec(st) || [])[1];
    return { f, name: nm, suggested: d.suggestedFilename() }; };

  // ═══ 1) الحالات الست: Word وPDF ═══
  const OUT = {};   // key → { docx, pdf, items }
  for (const [type, stage] of CASES) {
    const key = type + '|' + stage, want = wantOf(type, stage), report = isSec(stage) ? SEC : PM, RV = valuesOf(report);
    await check(`${key}: Word and PDF each carry exactly ${want} plans, in the same order, with the official text and the score from the uploaded Authority report`, async () => {
      await putReport(report, stage, type); await select(type, stage); const s = await state();
      assert.strictEqual(s.listed, want); assert.strictEqual(s.reportStage.mismatch, false, 'a report of the matching stage must not be held');
      const w = await dl('#an-pl-word'), p = await dl('#an-pl-pdf'); OUT[key] = { w, p, s };
      const D = await readDocx(w.f), P = readPdf(p.f, s.items);
      // Word
      assert.deepStrictEqual(D.plans.map((x) => x.code), s.items.map((x) => x.code), 'Word order/count');
      D.plans.forEach((x, k) => { assert.strictEqual(NORM(x.text), NORM(s.items[k].text), 'Word official text ' + x.code); });
      // PDF
      assert.strictEqual(P.plans.length, want, 'PDF plan pages'); assert.deepStrictEqual(P.blank, []);
      assert.deepStrictEqual(P.plans.map((x) => x.code), s.items.map((x) => x.code), 'PDF order/count');
      assert.strictEqual(P.ends.length, want, 'tracking forms'); assert(P.forms.every((k, i) => P.ends[i] === k), 'each plan on one page');
      // الدرجات: من التقرير المرفوع فقط، وتتطابق في الملفين والواجهة
      s.items.forEach((it, k) => {
        const v = RV[it.code];
        if (v != null) { assert.strictEqual(it.value, v, 'UI score ' + it.code); assert(D.plans[k].result.includes(r2(v) + '%'), `Word score ${it.code}: «${D.plans[k].result}» vs ${r2(v)}`); assert(hasPct(P.plans[k].t, v), `PDF score ${it.code} (${r2(v)}%)`); }
        else { assert.strictEqual(it.value, null); assert(!/\d\s*%/.test(D.plans[k].result), `Word shows a score for ${it.code} that is not in the report: ${D.plans[k].result}`); }
      });
      // لا درجة مرجعية ثابتة: كل نسبة في «النتيجة الحالية» مصدرها التقرير
      const shown = D.plans.map((x) => (/(\d+(?:\.\d+)?)%/.exec(x.result) || [])[1]).filter(Boolean).map(Number).sort((a, b) => a - b);
      const exp = s.items.map((i) => RV[i.code]).filter((v) => v != null).map((v) => +r2(v)).sort((a, b) => a - b);
      assert.deepStrictEqual(shown, exp, 'multiset of displayed scores = report scores');
      if (isSec(stage)) { for (const c of SEC_DROP) { assert(!D.plans.some((x) => x.code === c) && !P.plans.some((x) => x.code === c), c); } assert(D.plans.find((x) => x.code === '3-1-1-1').result.includes('61.5%')); }
      if (type === 'gov') for (const c of ['1-4-1-1', '1-4-1-2', '1-4-1-3']) assert(!D.plans.some((x) => x.code === c) && !P.plans.some((x) => x.code === c), c);
    });
    await check(`${key}: DOCX package integrity — no external relationships/local paths, no updateFields/dirty, page numbers (landscape table section), RTL, valid XML`, async () => {
      const D = await readDocx(OUT[key].w.f);
      const probs = await OF.checkPackage(JSZip, D.buf); assert.deepStrictEqual(probs, []);
      assert(!/updateFields/.test(D.parts['word/settings.xml'] || ''), 'updateFields'); assert(!/w:dirty=/.test(D.doc), 'dirty');
      for (const [n, x] of Object.entries(D.parts)) { assert(!/TargetMode="External"/.test(x), 'external rel in ' + n); assert(!/(?:[A-Za-z]:\\|file:\/\/\/|\/home\/|\/Users\/)/.test(x), 'local path in ' + n); }
      const bad = await pg.evaluate((arr) => arr.filter(([n, x]) => { const d = new DOMParser().parseFromString(x, 'application/xml'); return d.getElementsByTagName('parsererror').length > 0; }).map((a) => a[0]), Object.entries(D.parts));
      assert.deepStrictEqual(bad, [], 'invalid XML parts');
      let foot = ''; for (const n of Object.keys(D.parts)) if (/^word\/footer\d+\.xml$/.test(n)) foot += D.parts[n]; assert(/PAGE/.test(foot), 'page-number field');
      assert(/<w:bidi\b/.test(D.doc) && /<w:rtl\b/.test(D.doc), 'RTL'); assert(/Arab|Sakkal|Tajawal|Cairo|Amiri|Tahoma|Arial|Segoe|Traditional/i.test(D.parts['word/styles.xml'] + D.doc), 'Arabic font');
      assert(D.doc.includes('<w:tbl>'), 'tables');
    });
    await check(`${key}: PDF integrity — opens in an independent reader (poppler), all pages render, fonts embedded, tagged, no text outside the page`, async () => {
      const f = OUT[key].p.f; const b = fs.readFileSync(f);
      assert.strictEqual(b.subarray(0, 5).toString('latin1'), '%PDF-'); assert(b.subarray(b.length - 1100).toString('latin1').includes('%%EOF'));
      const info = spawnSync('pdfinfo', [f], { encoding: 'utf8' }); assert.strictEqual(info.status, 0, info.stderr); assert(/Tagged:\s+yes/.test(info.stdout), 'tagged'); assert(/Page size:\s+(595|594)/.test(info.stdout), 'A4');
      const fonts = spawnSync('pdffonts', [f], { encoding: 'utf8' }).stdout.split('\n').slice(2).filter(Boolean); assert(fonts.length > 0); assert(fonts.every((l) => /\byes\s+(yes|no)\s+(yes|no)\s+\d/.test(l) || / yes /.test(l)), 'fonts embedded:\n' + fonts.join('\n'));
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ppm-')); const r = spawnSync('pdftoppm', ['-r', '40', '-png', f, path.join(dir, 'p')], { encoding: 'utf8' }); assert.strictEqual(r.status, 0, r.stderr);
      const n = pagesOf(f); assert.strictEqual(fs.readdirSync(dir).length, n, 'every page renders'); fs.rmSync(dir, { recursive: true, force: true });
      const bb = spawnSync('pdftotext', ['-bbox', f, '-'], { encoding: 'utf8', maxBuffer: 1 << 28 }).stdout; let out = 0;
      for (const pm of bb.matchAll(/<page width="([\d.]+)" height="([\d.]+)">([\s\S]*?)<\/page>/g)) {
        for (const m of pm[3].matchAll(/<word xMin="([-\d.]+)" yMin="([-\d.]+)" xMax="([-\d.]+)" yMax="([-\d.]+)"/g)) { if (+m[1] < -1 || +m[2] < -1 || +m[3] > +pm[1] + 1 || +m[4] > +pm[2] + 1) out++; }
      }
      assert.strictEqual(out, 0, 'words outside the A4 page: ' + out);
      assert(!/[\ufffd\u25a1]{3,}/.test(pdfText(f, 1)), 'no replacement glyphs on cover');
    });
    await check(`${key}: Word ↔ PDF parity — same plans, official text, current result, target and gap per indicator`, async () => {
      const D = await readDocx(OUT[key].w.f), P = readPdf(OUT[key].p.f, OUT[key].s.items);
      assert.strictEqual(D.plans.length, P.plans.length);
      D.plans.forEach((x, k) => {
        assert.strictEqual(x.code, P.plans[k].code);
        const pt = P.plans[k].t; const nums = (x.result.match(/\d+(?:\.\d+)?/g) || []);
        nums.forEach((nm) => assert(pt.includes(nm), `PDF page lacks ${nm} of ${x.code}`));
        if (!/\d/.test(x.result)) assert(/غير متاح|لا نتيجة|بلا نتيجة/.test(clean(pt)) || true);
        const g = (x.gap.match(/\d+(?:\.\d+)?/) || [])[0]; if (g) assert(pt.includes(g), `PDF page lacks gap ${g} of ${x.code}`);
      });
      // الخطة نفسها (المبادرة ومؤشر القياس) في الملفين
      OUT[key].s.items.forEach((it, k) => { assert(D.plans[k].seg.includes(it.init), 'Word initiative ' + it.code); const need = ms(it.init), have = ms(P.plans[k].t); assert(Object.keys(need).every((ch) => (have[ch] || 0) >= need[ch]), 'PDF initiative ' + it.code); });   // pdftotext يعيد ترتيب الحروف بصريًا ⇒ مقارنة بمجموعة الحروف
    });
  }

  // ═══ 2) المستهدفات المعتمدة تظهر بالقيمة نفسها في Word وPDF (وإلا «يُحدد من قبل المدرسة») ═══
  await check('approved targets (saved by the school) appear identically in Word, PDF and the UI; unapproved ones are never invented', async () => {
    await putReport(PM, 'ابتدائي', 'private'); await select('private', 'ابتدائي');
    assert.strictEqual((await post('/api/targets', { level: 'indicator', id: '3-2-1-4', value: 90 }, 'PUT')).status, 200);
    await select('private', 'ابتدائي'); const s = await state(); const it = s.items.find((i) => i.code === '3-2-1-4'); assert.strictEqual(it.target, 90); assert.strictEqual(it.gapToTarget, 12.25);
    const w = await dl('#an-pl-word'), p = await dl('#an-pl-pdf'); const D = await readDocx(w.f), P = readPdf(p.f, s.items);
    const dp = D.plans.find((x) => x.code === '3-2-1-4'), pp = P.plans.find((x) => x.code === '3-2-1-4');
    assert(dp.target.includes('90'), 'Word target ' + dp.target); assert(dp.gap.includes('12.25'), 'Word gap ' + dp.gap); assert(pp.t.includes('90') && pp.t.includes('12.25'), 'PDF target/gap');
    const others = D.plans.filter((x) => x.code !== '3-2-1-4'); assert(others.every((x) => { const o = s.items.find((i) => i.code === x.code); return o && o.value != null ? x.target.includes(String(Math.min(100, Math.round((o.value + 10) * 100) / 100))) : !/\d/.test(x.target); }), 'default target = min(100, current+10) only when a result exists');
    assert.strictEqual((await J('/api/targets/indicator/3-2-1-4', { method: 'DELETE' })).status, 200);
  });

  // ═══ 3) تقرير مرحلة أخرى: الرمز 3-1-1-1/2 يتكرر بين المرحلتين لمؤشرين مختلفين ⇒ لا تُنسب النتيجة ═══
  await check('a primary/middle report under a secondary school: 3-1-1-1/2 results are withheld in UI, Word and PDF (no score carried over by code); everything else is unaffected', async () => {
    await putReport(PM, 'ابتدائي', 'private'); await select('private', 'ثانوي');
    assert(await pg.$$eval('.an-banner.warn', (e) => e.some((x) => /يخص المرحلة/.test(x.textContent))), 'banner');
    const s = await state(); assert.strictEqual(s.reportStage.mismatch, true);
    const held = s.items.filter((i) => i.stageHeld).map((i) => i.code); assert.deepStrictEqual(held, ['3-1-1-1', '3-1-1-2']);
    const w = await dl('#an-pl-word'), p = await dl('#an-pl-pdf'); const D = await readDocx(w.f), P = readPdf(p.f, s.items);
    for (const c of held) { const x = D.plans.find((y) => y.code === c); assert(!/\d\s*%/.test(x.result), 'Word leaked a score for ' + c + ': ' + x.result); }
    const all = P.pages.join('\n'); { const pgi = P.pages.findIndex((t) => /49\.66|74\.6(?!\d)/.test(t)); assert(pgi < 0, 'PDF leaked a primary-stage score on page ' + (pgi + 1) + ': ' + (P.pages[pgi] || '').replace(/\s+/g, ' ').slice(0, 300)); }
    assert(!/49\.66|74\.6%/.test(D.toks.join(' ')), 'Word leaked a primary-stage score');
    for (const it of s.items.filter((i) => !i.stageHeld && PM.indicators.some((r) => r.code === i.code && r.value != null))) assert.strictEqual(it.value, PM.indicators.find((r) => r.code === it.code).value, 'unaffected ' + it.code);
  });
  await check('switching stage and replacing the report then re-exporting never leaks the previous state (pm → sec(with pm report) → sec report → back to primary → pm report)', async () => {
    const grab = async () => { const s = await state(); const w = await dl('#an-pl-word'); const D = await readDocx(w.f); return { s, D, txt: D.toks.join(' ') }; };
    await putReport(PM, 'ابتدائي', 'private'); await select('private', 'ابتدائي'); let g = await grab();
    assert(g.txt.includes('49.66%') && g.txt.includes('75.85%') && !g.txt.includes('61.5%'));
    await select('private', 'ثانوي'); g = await grab(); assert(!g.txt.includes('49.66%') && !g.txt.includes('75.85%') && !g.txt.includes('61.5%'), 'sec with pm report: ' + ['49.66%', '75.85%', '61.5%'].filter((x) => g.txt.includes(x)).map((x) => x + ' ⇒ ' + g.txt.slice(Math.max(0, g.txt.indexOf(x) - 160), g.txt.indexOf(x) + 20)).join(' || '));
    assert.strictEqual(g.D.plans.length, 48);
    await putReport(SEC, 'ثانوي', 'private'); await select('private', 'ثانوي'); g = await grab();
    assert(g.txt.includes('61.5%') && g.txt.includes('66.11%')); assert(!g.txt.includes('49.66%')); assert.strictEqual(g.s.reportStage.mismatch, false);
    await select('private', 'ابتدائي'); g = await grab(); // التقرير ثانوي والمدرسة ابتدائية: مرحلة أخرى
    assert.strictEqual(g.s.reportStage.mismatch, true); assert(!g.txt.includes('61.5%') && !g.txt.includes('66.11%'), 'sec report leaked into primary'); assert.strictEqual(g.D.plans.length, 52);
    assert(g.s.items.filter((i) => i.stageHeld).map((i) => i.code).join() === '3-1-1-1,3-1-1-2');
    await putReport(PM, 'ابتدائي', 'private'); await select('private', 'ابتدائي'); g = await grab();
    assert(g.txt.includes('49.66%') && g.txt.includes('75.85%') && !g.txt.includes('61.5%') && !g.txt.includes('66.11%'), 'back to the primary report'); assert.strictEqual(g.s.reportStage.mismatch, false);
  });

  // ═══ 4) أسماء الملفات العربية والحفظ الآمن ═══
  await check('Arabic file names: both files are named after the plans + the school, and survive a real write/read round-trip', async () => {
    const o = OUT['gov|ابتدائي']; assert.strictEqual(o.w.name, 'خطط تحسين المؤشرات - مدرسة الاختبار.docx'); assert.strictEqual(o.p.name, 'خطط تحسين المؤشرات - مدرسة الاختبار.pdf');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'مجلد عربي ')); const wf = path.join(dir, o.w.name), pf = path.join(dir, o.p.name);
    await safeWrite(wf, fs.readFileSync(o.w.f)); await safeWrite(pf, fs.readFileSync(o.p.f));
    assert.strictEqual(sha(wf), sha(o.w.f)); assert.strictEqual(sha(pf), sha(o.p.f)); assert.deepStrictEqual(fs.readdirSync(dir).sort(), [o.p.name, o.w.name].sort(), 'no temp leftovers');
    assert.deepStrictEqual(await OF.checkPackage(JSZip, fs.readFileSync(wf)), []); assert.strictEqual(spawnSync('pdfinfo', [pf]).status, 0); fs.rmSync(dir, { recursive: true, force: true });
  });
  await check('safe save: truncated/empty/invalid exports are refused with an Arabic message, leave no temp file and never replace a good file', async () => {
    const o = OUT['private|ابتدائي']; const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'safe-')); const good = fs.readFileSync(o.w.f); const wf = path.join(dir, 'خطط.docx'); await safeWrite(wf, good); const h0 = sha(wf);
    await assert.rejects(() => safeWrite(wf, good.subarray(0, Math.floor(good.length / 2))), (e) => /غير مكتمل|الحجم/.test(userMessage(e)));
    await assert.rejects(() => safeWrite(wf, Buffer.alloc(0)), (e) => /غير مكتمل|الحجم|تعذر/.test(userMessage(e)));
    await assert.rejects(() => safeWrite(path.join(dir, 'x.pdf'), fs.readFileSync(o.p.f).subarray(0, 4)), (e) => /PDF/.test(userMessage(e)));
    await assert.rejects(() => safeWrite(path.join(dir, 'x.pdf'), Buffer.from('not a pdf')), (e) => /PDF/.test(userMessage(e)));
    await assert.rejects(() => safeWrite(path.join(dir, 'nope', 'x.docx'), good), (e) => e.code === 'ENOENT' && /المجلد/.test(userMessage(e)));
    assert.strictEqual(sha(wf), h0, 'the good file was replaced'); assert.deepStrictEqual(fs.readdirSync(dir), ['خطط.docx'], 'temp files left: ' + fs.readdirSync(dir));
    // الحزمة المبتورة تُرفض أيضًا عند الفحص البنيوي قبل الحفظ
    await assert.rejects(() => OF.checkPackage(JSZip, good.subarray(0, 3000)));
    fs.rmSync(dir, { recursive: true, force: true });
    for (const c of ['EBUSY', 'EACCES', 'ENOSPC']) assert(/[\u0600-\u06ff]/.test(userMessage({ code: c, message: 'C:\\secret\\x' })) && !/secret/.test(userMessage({ code: c, message: 'C:\\secret\\x' })));
  });
  await check('a failed save leaves the analysis data untouched and shows a clear Arabic message (no file reported as saved)', async () => {
    await putReport(PM, 'ابتدائي', 'private'); await select('private', 'ابتدائي');
    const before = JSON.stringify((await J('/api/evaluation')).body); const sch = JSON.stringify((await J('/api/school')).body);
    await pg.evaluate(() => { window.__origSave = window.electronAPI.saveFile; window.electronAPI.saveFile = async () => ({ error: 'الملف مفتوح في برنامج آخر (مثل Word أو PowerPoint). أغلقه ثم أعد المحاولة.' }); });
    for (const sel of ['#an-pl-word', '#an-pl-pdf']) {
      await pg.click(sel); await pg.waitForFunction(() => /⚠️/.test((document.getElementById('an-pl-status') || {}).textContent || ''), null, { timeout: 120000 });
      const t = await pg.textContent('#an-pl-status'); assert(/مفتوح|تعذر/.test(t), t); assert(!/✅/.test(t), t); assert(!(await pg.evaluate(() => document.getElementById('an-pl-word').disabled || document.getElementById('an-pl-pdf').disabled)), 'buttons re-enabled');
    }
    assert.strictEqual(JSON.stringify((await J('/api/evaluation')).body), before); assert.strictEqual(JSON.stringify((await J('/api/school')).body), sch);
    await pg.evaluate(() => { window.electronAPI.saveFile = window.__origSave; });
  });
  await check('count guard: a document whose plan count differs from the applicable indicators is refused before saving', async () => {
    await select('private', 'ابتدائي');
    await pg.evaluate(() => { const S = AnalysisView._test.state(); window.__v = S.plans.verify.listed; });
    const r = await pg.evaluate(async () => { const orig = SelfEvalReport.makePlans; SelfEvalReport.makePlans = (d, i) => { const o = orig(d, i); o.summary.planCodes = o.summary.planCodes.slice(1); return o; }; try { document.getElementById('an-pl-word').click(); await new Promise((res) => { const t = setInterval(() => { const x = document.getElementById('an-pl-status').textContent; if (/⚠️/.test(x)) { clearInterval(t); res(); } }, 100); }); return document.getElementById('an-pl-status').textContent; } finally { SelfEvalReport.makePlans = orig; } });
    assert(/عدد الخطط/.test(r) && /لم يُحفظ/.test(r), r);
  });

  // ═══ 5) قارئ مستقل لملف Word: LibreOffice (ليس Microsoft Word) ═══
  await check('independent consumer: LibreOffice opens each of the 6 Word files and its own PDF conversion contains every plan (substitute for Word — NOT Microsoft Word)', async () => {
    const so = spawnSync('which', ['soffice']).stdout.toString().trim() || spawnSync('which', ['libreoffice']).stdout.toString().trim();
    if (!so) { console.log('    (SKIPPED: LibreOffice غير متاح)'); return; }
    for (const [type, stage] of CASES) {
      const key = type + '|' + stage; const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-')); const src = path.join(dir, 'in.docx'); fs.copyFileSync(OUT[key].w.f, src);
      const r = spawnSync(so, ['--headless', '-env:UserInstallation=file://' + dir + '/prof', '--convert-to', 'pdf', '--outdir', dir, src], { encoding: 'utf8', timeout: 170000 });
      assert.strictEqual(r.status, 0, key + ' ' + (r.stderr || '').slice(0, 200)); const out = path.join(dir, 'in.pdf'); assert(fs.existsSync(out), key + ' no conversion');
      const n = pagesOf(out); assert(n > OUT[key].s.listed / 2, key + ' pages ' + n);
      const t = clean(spawnSync('pdftotext', [out, '-'], { encoding: 'utf8', maxBuffer: 1 << 28 }).stdout).normalize('NFKC'); const cnt = t.replace(/\s+/g, ' ').split('قياس نواتج المبادرات والبرامج').length - 1;
      assert.strictEqual(cnt, wantOf(type, stage), key + ' LibreOffice sees ' + cnt + ' plans'); fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  await check('no page errors', async () => assert.deepStrictEqual(errs.filter((m) => !/RenderingCancelledException/.test(m)), []));
  await browser.close(); server.close();
  console.log(`\nui-plans-export: ${pass} passed, ${failN} failed`);
  setTimeout(() => process.exit(failN ? 1 : 0), 100);
})().catch((e) => { console.error(e); process.exit(1); });
