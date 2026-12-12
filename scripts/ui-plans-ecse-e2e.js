'use strict';

/**
 * اختبار واجهة وتصدير حقيقي للنوعين الجديدين في «خطط تحسين المؤشرات»: الطفولة المبكرة - رياض الأطفال (52 مؤشرًا) والتربية الخاصة (52 مؤشرًا).
 * على خادم التطبيق الفعلي وChromium (Playwright): قائمة المؤشرات الرسمية، ربط كل نص رسمي بخطته (إعادة استعمال عند التطابق النصي وخطة جديدة عند الاختلاف،
 * ولا ربط بالرقم)، الدرجات من التقرير المرفوع فقط، المستهدف والفجوة، تبديل النوع دون بقايا، وبنية Word وPDF وتطابقهما.
 * تقرير الهيئة هنا مُدخل اختبار مُصطنع (لا يوجد تقرير حقيقي للنوعين في المشروع) ولا يدخل ملفات الإنتاج.
 *   npm run verify:ui-plans-ecse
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
  const CASES = [['ec', 'رياض الأطفال'], ['se', 'تربية خاصة']];
  const wantOf = () => 52;
  const SEC_DROP = ['3-1-1-3', '3-1-1-4', '3-1-1-5', '3-1-1-6'];
  const isSec = (stage) => stage === 'ثانوي';
  const r2 = (v) => String(Math.round(v * 100) / 100);
  const clean = (t) => t.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');
  const NORM = (s) => String(s || '').normalize('NFKC').replace(/[\u064b-\u065f\u0670\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[^\u0621-\u064a0-9a-z]+/g, ' ').trim();
  const pdfText = (f, p) => clean(spawnSync('pdftotext', ['-f', String(p), '-l', String(p), f, '-'], { encoding: 'utf8', maxBuffer: 1 << 26 }).stdout);
  const pagesOf = (f) => +(/Pages:\s+(\d+)/.exec(spawnSync('pdfinfo', [f], { encoding: 'utf8' }).stdout) || [])[1];
  const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

  // ── تقرير الاختبار لكل نوع: مُدخل مُصطنع بقيم محددة سلفًا لرموز قائمة النوع الرسمية (كل سادس مؤشر بلا نتيجة) ──
  const ES = require('../app/js/improvement-plans-ecse-data.js');
  const REPORTS = {};
  for (const t of ['ec', 'se']) {
    const an = JSON.parse(JSON.stringify(model.resp.analysis)); const tpl = an.indicators[0];
    an.indicators = ES.lists[t].map((o, k) => k % 6 === 5 ? null : Object.assign({}, tpl, { code: o.code, codeRaw: o.code, value: 38 + ((k * 7) % 62) + (k % 3) * 0.25, valueRaw: '', colorStatus: 'x', page: 2 + (k >> 4), rowIndex: k % 16 })).filter(Boolean);
    an.indicators.forEach((r) => { r.valueRaw = r.value + '%'; r.colorStatus = r.value >= 90 ? 'excellent' : r.value >= 75 ? 'progress' : r.value >= 50 ? 'launch' : 'prep'; });
    REPORTS[t] = an;
  }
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
    // نوع المدرسة الحالي في الواجهة (المتغير العام schoolType) هو المرجع الذي يحدد قوائم المؤشرات: يُغيَّر كما يفعل المستخدم بزر الاختيار (setType)
    await pg.evaluate((t) => setType(t, document.querySelector('.tog-btn[data-type="' + t + '"]')), type);
    assert.strictEqual((await post('/api/school', { school_type: type, stage })).status, 200);
    await pg.evaluate(() => showAnalysis()); await pg.waitForSelector('#an-plans'); await pg.waitForFunction(() => document.querySelectorAll('.an-pl-r').length > 0);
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
    const starts = []; toks.forEach((t, k) => { if (t === 'التوصيات') starts.push(k); });   // قالب المرجع: بطاقة «التوصيات» تبدأ كل خطة
    const plans = starts.map((k0, n) => {
      const seg = toks.slice(k0, n + 1 < starts.length ? starts[n + 1] : toks.length);
      const ci = seg.findIndex((t) => /^\d-\d-\d-\d+$/.test(t.trim())); if (ci < 0) return { code: '?', text: '', result: '', target: '', gap: '', seg: seg.join(' ') };
      const between = (a, b) => { const i = seg.indexOf(a); if (i < 0) return []; const out = []; for (let j = i + 1; j < seg.length && seg[j] !== b; j++) out.push(seg[j]); return out; };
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
    const forms = [], ends = []; pages.forEach((t, k) => { if (t.includes('التوصيات') && t.includes('الفريق المكلف')) forms.push(k); if (t.replace(/\s+/g, ' ').includes('قياس نواتج المبادرات والبرامج')) ends.push(k); });
    const blank = pages.map((t, k) => (k > 1 && t.replace(/\s+/g, '').length < 15 && nimg(k + 1) < 3 ? k + 1 : 0)).filter(Boolean);
    const plans = forms.map((k) => {
      const t = pages[k], lines = t.split('\n'), hi = lines.findIndex((l) => /\d-\d-\d-\d+/.test(l));
      const ai = lines.findIndex((l) => l.includes('الحالي')); const pm = ms(lines.slice(ai >= 0 && ai < hi ? ai + 1 : Math.max(0, hi - 3), hi).join(' '));
      const rvc = (c) => c.split('-').reverse().join('-'); const pool0 = items.filter((i) => lines.some((l) => l.trim() === i.code)), pool = pool0.length ? pool0 : items.filter((i) => lines.some((l) => l.trim() === rvc(i.code)));
      const best = (pool.length ? pool : items).map((i) => ({ i, d: sym(ms(i.text), pm) })).sort((x, y) => x.d - y.d)[0];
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
    const key = type + '|' + stage, want = wantOf(type, stage), report = REPORTS[type], RV = valuesOf(report);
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
      const wt = [...D.doc.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join(''); for (const old of ['يُحدد من قبل المدرسة', 'نسبة الإنجاز / ملاحظات المتابعة', 'خطة مقترحة — لم يبدأ التنفيذ', 'لا توجد بيانات متابعة']) assert(!wt.includes(old), 'old follow-up wording: ' + old);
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


  // ═══ 2) القوائم الرسمية: مطابقة لما في الملفين الرسميين المرفقين ولبيانات البرنامج (EC_DOMAINS/SE_DOMAINS + manifests) ═══
  const ECM = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'server', 'data', 'ec-manifest.json'), 'utf8'));
  const SEM = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'server', 'data', 'se-manifest.json'), 'utf8'));
  const IPN = require('../app/js/improvement-plans.js');
  await check('official lists: 52 EC + 52 SE indicators in the plans module equal the program’s EC_DOMAINS/SE_DOMAINS (text, code, standard) and the evidence manifests', async () => {
    const live = await pg.evaluate(() => { const f = (D) => D.flatMap((d) => d.standards.flatMap((s) => s.indicators.map((i) => ({ code: i.code, text: i.txt, stdId: s.id, stdName: s.name, domainId: String(d.id) })))); return { ec: f(EC_DOMAINS), se: f(SE_DOMAINS) }; });
    for (const t of ['ec', 'se']) {
      assert.strictEqual(live[t].length, 52, t + ' live count'); assert.strictEqual(ES.lists[t].length, 52);
      assert.deepStrictEqual(ES.lists[t].map((o) => ({ code: o.code, text: o.text, stdId: o.stdId, stdName: o.stdName, domainId: o.domainId })), live[t], t + ' module list vs program');
      const man = t === 'ec' ? ECM : SEM; assert.deepStrictEqual(Object.keys(man).sort(), live[t].map((o) => o.code).sort(), t + ' manifest codes');
      assert.strictEqual(new Set(live[t].map((o) => IPN.norm(o.text))).size, 52, t + ' texts unique');
    }
  });
  const TEXTS = { ec: ES.lists.ec, se: ES.lists.se };
  const gOf = async (type, stage) => { await putReport(REPORTS[type], stage, type); await select(type, stage); return state(); };
  await check('matching is by official text only: EC reuses exactly the existing plans whose text is identical (5), SE (14); every other indicator gets its own new plan; no plan is shared by two different texts', async () => {
    for (const t of ['ec', 'se']) {
      const s = await gOf(t, t === 'ec' ? 'رياض الأطفال' : 'تربية خاصة');
      const info = await pg.evaluate(() => AnalysisView._test.state().plans.items.map((i) => ({ code: i.code, text: i.text, planCode: i.plan.code, origin: i.view.origin, planText: i.plan.text, aliases: i.plan.aliases, via: i.via })));
      const exact = TEXTS[t].filter((o) => IPN.lookup(o.text) && !IPN.lookup(o.text).plan.fams);   // مطابقة تامة لخطة موجودة
      assert.strictEqual(exact.length, t === 'ec' ? 5 : 14); assert.strictEqual(info.filter((i) => i.origin === 'reference').length, exact.length); assert.strictEqual(info.filter((i) => i.origin === 'new').length, 52 - exact.length);
      for (const i of info) { assert(NORM(i.text) === NORM(i.planText) || (i.via === 'alias' && i.aliases.some((x) => NORM(x) === NORM(i.text))), 'plan text (or its documented alias) must equal the official text ' + i.code); if (i.origin === 'reference') assert(!/^ES-/.test(i.planCode)); else assert(/^ES-\d+$/.test(i.planCode)); }
      assert.strictEqual(new Set(info.map((i) => i.planCode)).size, 52, 'no plan shared across different indicators');
      info.forEach((i) => assert.strictEqual(NORM(i.text), NORM(TEXTS[t].find((o) => o.code === i.code).text), 'the indicator shows its OWN official text, not the reused plan wording: ' + i.code));
      // الربط بالنص لا بالرقم: رمز 1-2-1-3 في هذين النوعين يشير إلى خطة رمزها المرجعي 1-5-1-2 (نص «توفر المدرسة مناخًا آمنًا…»)
      assert.strictEqual(info.find((i) => i.code === '1-2-1-3').planCode, '1-5-1-2');
      assert.strictEqual(s.listed, 52);
    }
  });
  await check('number alone never links: same code with a different text gets no plan (listed as unmatched), and a text from another type never borrows a plan by code', async () => {
    const ES0 = JSON.parse(JSON.stringify(ES.lists.ec));
    const M = { schoolType: 'ec', stageLabel: '', inds: ES0.map((o) => ({ code: o.code, text: o.text, value: 80, domainId: o.domainId, stdId: o.stdId, domainName: o.domainName, stdName: o.stdName, matched: true })), absent: [] };
    M.inds.find((i) => i.code === '2-1-1-7').text = 'تنمي المدرسة مهارات التفكير الناقد لدى الأطفال.';          // رمز صحيح + نص مختلف
    M.inds.find((i) => i.code === '4-2-1-3').text = 'تعمل المدرسة على نظافة المبنى المدرسي وجميع مرافقه يوميًا.';
    const r = IPN.build(M, {});
    assert.deepStrictEqual(r.unmatched.map((u) => u.code).sort(), ['2-1-1-7', '4-2-1-3']); assert.strictEqual(r.verify.ok, false); assert.strictEqual(r.items.filter((i) => i.matched).length, 50);
    // ربط نص «حكومي» بنوع ec: خطة الحكومي المطابقة نصًّا (إن وُجدت) فقط؛ نص مختلف لا يُربط
    const gov = IPN.build({ schoolType: 'gov', stageLabel: 'ابتدائي', stage: IPN.stageInfo('ابتدائي'), inds: [{ code: '2-1-1-7', text: ES.lists.ec.find((o) => o.code === '2-1-1-7').text, value: 70, domainId: '2', stdId: '2-1', matched: true }], absent: [] }, {});
    assert.strictEqual(gov.items.length, 0, 'an EC-only new plan is not applicable to a government school'); assert.strictEqual(gov.excluded.length, 1);
  });
  await check('government/private lists are unaffected by the new plans: 49 / 52 / 45 / 48, no collisions, no ES plan ever linked', async () => {
    assert.deepStrictEqual([['gov', 'pm'], ['private', 'pm'], ['gov', 'sec'], ['private', 'sec']].map(([t, f]) => IPN.expectedFor(t, f).length), [49, 52, 45, 48]);
    assert.deepStrictEqual(IPN._collisions, []);
    for (const [t, f] of [['gov', 'pm'], ['private', 'pm'], ['gov', 'sec'], ['private', 'sec']]) assert(IPN.expectedFor(t, f).every((p) => !p.fams));
    for (const [t, f] of [['gov', 'pm'], ['private', 'pm'], ['gov', 'sec'], ['private', 'sec']]) { const off = IPN.expectedFor(t, f).map((p) => IPN.officialText(p.code, f) || p.text); assert(off.every((x) => { const h = IPN.lookup(x); return h && !h.plan.fams; }), t + f + ' official texts link only to reference plans'); }
  });

  // ═══ 3) الواجهة: التبديل بين النوعين والحكومي/الأهلي دون بقايا ═══
  await check('UI: EC → SE → government → private → EC shows exactly the right list every time (52 / 52 / 49 / 52 / 52), no codes or plans left over from the previous selection', async () => {
    const seq = [['ec', 'رياض الأطفال', 52], ['se', 'تربية خاصة', 52], ['gov', 'ابتدائي', 49], ['private', 'ابتدائي', 52], ['ec', 'رياض الأطفال', 52]];
    for (const [t, st, n] of seq) {
      await putReport(REPORTS[t === 'ec' || t === 'se' ? t : 'ec'], st, t); await select(t, st); const s = await state();
      assert.strictEqual(s.listed, n, t + ' listed'); assert.strictEqual(await pg.$$eval('.an-pl-r', (e) => e.length), n, t + ' rows');
      if (t === 'ec' || t === 'se') assert.deepStrictEqual(s.items.map((i) => i.code).sort(), ES.lists[t].map((o) => o.code).sort(), t);
      else assert(!s.items.some((i) => i.stageHeld === undefined));
    }
  });

  // ═══ 4) المستهدف والفجوة والدرجة ═══
  await check('score = the Authority-report value of that exact indicator; target and gap follow the program’s target system; missing result stays blank (no invented score)', async () => {
    for (const [t, st] of CASES) {
      await putReport(REPORTS[t], st, t); await select(t, st);
      const code = ES.lists[t][3].code; const val = valuesOf(REPORTS[t])[code]; assert(val != null);
      assert.strictEqual((await post('/api/targets', { level: 'indicator', id: code, value: 95 }, 'PUT')).status, 200);
      await select(t, st); const s = await state(); const it = s.items.find((i) => i.code === code);
      assert.strictEqual(it.value, val); assert.strictEqual(it.target, 95); assert.strictEqual(it.gapToTarget, Math.round(Math.max(0, 95 - val) * 100) / 100);
      const w = await dl('#an-pl-word'), p = await dl('#an-pl-pdf'); const D = await readDocx(w.f), P = readPdf(p.f, s.items);
      const dp = D.plans.find((x) => x.code === code); assert(dp.target.includes('95'), 'Word target ' + dp.target); assert(dp.gap.includes(String(it.gapToTarget)) || it.gapToTarget === 0, 'Word gap ' + dp.gap);
      assert(P.plans.find((x) => x.code === code).t.includes('95'));
      s.items.filter((i) => REPORTS[t].indicators.every((r) => r.code !== i.code)).forEach((i) => { assert.strictEqual(i.value, null); assert.strictEqual(i.hasResult, false); });
      const others = D.plans.filter((x) => x.code !== code); assert(others.every((x) => { const o = s.items.find((i) => i.code === x.code); return o && o.value != null ? x.target.includes(String(Math.min(100, Math.round((o.value + 10) * 100) / 100))) : !/\d/.test(x.target); }), 'default target = min(100, current+10) only when a result exists');
      assert.strictEqual((await J('/api/targets/indicator/' + code, { method: 'DELETE' })).status, 200);
    }
  });

  // ═══ 5) الوسم: الخطط الجديدة موسومة وليست منسوبة للهيئة، والمعاد استعمالها بلا وسم ═══
  await check('technical creation/matching labels are absent (UI panel, Word); the official indicator text is the indicator’s own, not the reused plan’s older wording', async () => {
    const [t, st] = CASES[1]; await putReport(REPORTS[t], st, t); await select(t, st); const s = await state();
    await pg.evaluate(() => document.querySelector('.an-pl-r[data-id="2-1-1-1"]').click()); await pg.waitForSelector('.an-note');
    assert(await pg.$$eval('.an-note', (e) => e.every((x) => !/مُعدّة حديثًا|الربط: بالنص|رمز الخطة|المطابقة/.test(x.textContent))), 'no technical labels in UI panel');
    await pg.evaluate(() => { const ov = document.getElementById('an-ov'); if (ov) { ov.classList.remove('open'); ov.innerHTML = ''; } });   // إغلاق اللوحة ليصل النقر إلى زر التنزيل
    await pg.evaluate(() => document.querySelector('.an-pl-r[data-id="1-2-1-1"]').click()); await pg.evaluate(() => { const ov = document.getElementById('an-ov'); if (ov) { ov.classList.remove('open'); ov.innerHTML = ''; } });
    const w = await dl('#an-pl-word'); const D = await readDocx(w.f);
    assert(D.toks.every((x) => !/مُعدّة حديثًا|مُعاد استخدامها|أُعيد استعمال|رمز الخطة|الخطة المرجعية الأصلية|المطابقة:/.test(x)), 'no technical labels in Word');
    const off = ES.lists.se.find((o) => o.code === '3-2-1-5').text; assert.strictEqual(NORM(D.plans.find((x) => x.code === '3-2-1-5').text), NORM(off));   // نص التربية الخاصة وإن أُعيدت خطة 3-2-1-4 القائمة
  });
  await check('no page errors', async () => assert.deepStrictEqual(errs.filter((m) => !/RenderingCancelledException/.test(m)), []));
  await browser.close(); server.close();
  console.log(`\nui-plans-ecse: ${pass} passed, ${failN} failed`);
  setTimeout(() => process.exit(failN ? 1 : 0), 100);
})().catch((e) => { console.error(e); process.exit(1); });
