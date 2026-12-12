'use strict';

/**
 * اختبار واجهة حقيقي (Chromium عبر Playwright) لزرّي «تحميل التقرير بصيغة Word / PDF» (تنزيل DOCX وPDF فعليين ومقارنتهما). قناة Electron printToPDF تُحاكى بـ Chromium عبر Playwright بنفس الخيارات
 * على خادم التطبيق الفعلي. اختياري: يحتاج مكتبة playwright ومتصفحها (غير مضمَّنة في التطبيق).
 *   npm i -D playwright   ثم   npm run verify:ui-self-report
 *   وضع التقرير الحقيقي (اختياري): REPORT_PDF=/path/report.pdf
 * إن لم تتوفر المكتبة يُتخطّى الاختبار برسالة واضحة (لا يُعدّ نجاحًا).
 */

const path = require('path');
const os = require('os');
const fs = require('fs');
const Module = require('module');
const http = require('http');
const assert = require('assert');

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


const { spawnSync } = require('child_process');
const { PRINT_OPTIONS } = require('../electron/utils/pdfOptions');

function py(code, file) { const r = spawnSync('python3', ['-I', '-c', code, file], { encoding: 'utf8', maxBuffer: 1 << 26 }); if (r.status !== 0) throw new Error(r.stderr); return r.stdout; }
const OUTLINE = `import sys,json,pypdf
r=pypdf.PdfReader(sys.argv[1])
sizes=[[round(float(p.mediabox.width)),round(float(p.mediabox.height))] for p in r.pages]
fonts=set()
for p in r.pages:
    f=p['/Resources'].get('/Font',{}) if p.get('/Resources') else {}
    for k in f: fonts.add(str(f[k].get_object().get('/BaseFont')))
print(json.dumps({'sizes':sizes,'n':len(r.pages),'fonts':sorted(fonts),'meta':{k:str(v) for k,v in (r.metadata or {}).items()}},ensure_ascii=False))`;

(async () => {
  const { base, server } = await boot();
  const JSZip = require('jszip');
  const J = async (u, o) => { const r = await fetch(base + u, o); return { status: r.status, body: await r.json().catch(() => null) }; };
  const post = (u, b, m = 'POST') => J(u, { method: m, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  const model = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'model-full.json'), 'utf8'));
  await post('/api/school', { name: 'مدرسة الاختبار', stage: 'ابتدائي', admin_name: 'إدارة التعليم', setup_done: 1, school_type: 'private' });
  const browser = await playwright.chromium.launch(); let pass = 0, failN = 0;
  async function check(name, fn) { try { await fn(); pass++; console.log('  ✔', name); } catch (e) { failN++; console.log('  ✘', name, '→', (e.message || '').split('\n').slice(0, 4).join(' | ')); } }
  const pg = await browser.newPage({ acceptDownloads: true, viewport: { width: 1440, height: 900 } }); const errs = []; pg.on('pageerror', (e) => errs.push(e.message));
  if (process.env.DBG) pg.on("console", (m) => console.log("[console]", m.text().slice(0, 300)));
  // محاكاة قناة Electron printToPDF بنفس خيارات الطباعة (محرك Chromium نفسه). لا Microsoft Word في أي مكان.
  let printCalls = 0, wordLaunched = 0, printMode = null;
  await pg.exposeFunction('__printPdf', async (html) => {
    printCalls++;
    const p = await browser.newPage(); await p.setContent(html);
    const buf = await p.pdf({ preferCSSPageSize: PRINT_OPTIONS.preferCSSPageSize, printBackground: PRINT_OPTIONS.printBackground, tagged: PRINT_OPTIONS.generateTaggedPDF, outline: PRINT_OPTIONS.generateDocumentOutline });
    await p.close();
    if (!printMode) return buf.toString('base64');
    const f = path.join(os.tmpdir(), 'mut-' + Date.now() + '.pdf'); fs.writeFileSync(f, buf);
    const code = printMode === 'nounicode'
      ? "import sys,pypdf\nfrom pypdf.generic import NameObject\nr=pypdf.PdfReader(sys.argv[1]);w=pypdf.PdfWriter(clone_from=r)\nn=0\nfor pg in w.pages:\n  res=pg['/Resources']\n  for k,v in res.get('/Font',{}).items():\n    o=v.get_object()\n    if '/ToUnicode' in o: del o['/ToUnicode']; n+=1\n    for d in o.get('/DescendantFonts',[]):\n      pass\nw.write(sys.argv[1]);print(n)"
      : "import sys,pypdf\nw=pypdf.PdfWriter()\nfor i in range(4): w.add_blank_page(595,842)\nw.add_metadata({'/Title':'x','/Pad':'A'*40000})\nw.write(sys.argv[1])";
    const r = spawnSync('python3', ['-I', '-c', code, f], { encoding: 'utf8' }); if (r.status !== 0) throw new Error(r.stderr);
    const out = fs.readFileSync(f).toString('base64'); fs.unlinkSync(f); return out;
  });
  await pg.addInitScript(() => {
    for (const C of [Map, WeakMap]) { if (!C.prototype.getOrInsertComputed) C.prototype.getOrInsertComputed = function (k, f) { if (this.has(k)) return this.get(k); const v = f(k); this.set(k, v); return v; }; if (!C.prototype.getOrInsert) C.prototype.getOrInsert = function (k, v) { if (this.has(k)) return this.get(k); this.set(k, v); return v; }; }
    window.electronAPI = { printReportToPdf: async (h) => { if (window.__failPdf) return { error: window.__failPdf }; const b = await window.__printPdf(h); return { data: Uint8Array.from(atob(b), (c) => c.charCodeAt(0)) }; } };
  });
  await pg.goto(base + '/index.html'); await pg.waitForFunction(() => typeof AnalysisView !== 'undefined' && document.querySelector('.ind-row'));
  const dl = async (sel, ext) => { const [d] = await Promise.all([pg.waitForEvent('download', { timeout: 150000 }), pg.click(sel)]); const f = path.join(os.tmpdir(), 'selfrep-' + Date.now() + '-' + Math.floor(Math.random() * 1e4) + '.' + ext); await d.saveAs(f); return { f, suggested: d.suggestedFilename() }; };
  const docInfo = async (file) => { const zip = await JSZip.loadAsync(fs.readFileSync(file)); const xml = await zip.file('word/document.xml').async('string'); const paras = [...xml.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)].map((m) => m[0]); const txt = (x) => [...x.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join(' '); const heads = paras.filter((p) => /<w:pStyle w:val="Heading[12]"/.test(p)).map(txt); return { xml, text: txt(xml), heads }; };
  const pctSet = (t) => (t.match(/%\s*\d+(?:\.\d+)?|\d+(?:\.\d+)?\s*%/g) || []).map((x) => x.replace(/[^\d.]/g, '')).sort();

  async function suite(label) {
    let word, pdf, pinfo, dinfo;
    await check(label + ': two separate buttons in the same card, same size/visual weight', async () => {
      const r = await pg.evaluate(() => ['an-rep-word', 'an-rep-pdf'].map((i) => { const e = document.getElementById(i); const c = getComputedStyle(e); const b = e.getBoundingClientRect(); return [e.textContent.trim(), e.className, Math.round(b.width), Math.round(b.height), c.backgroundColor, c.fontSize, e.closest('#an-rep-card') ? 1 : 0]; }));
      assert.strictEqual(r[0][0], '📄 تحميل التقرير بصيغة Word'); assert.strictEqual(r[1][0], '📑 تحميل التقرير بصيغة PDF');
      assert.deepStrictEqual(r[0].slice(1), r[1].slice(1)); assert.strictEqual(await pg.$('input[value=pdf][disabled]'), null);
    });
    await check(label + ': the Word button downloads a real DOCX', async () => { word = await dl('#an-rep-word', 'docx'); assert.strictEqual(fs.readFileSync(word.f).subarray(0, 2).toString(), 'PK'); dinfo = await docInfo(word.f); });
    const before = printCalls;
    await check(label + ': the PDF button downloads a real, valid PDF (no Word involved, not a renamed DOCX)', async () => {
      pdf = await dl('#an-rep-pdf', 'pdf'); const b = fs.readFileSync(pdf.f);
      assert.strictEqual(b.subarray(0, 5).toString('latin1'), '%PDF-'); assert(b.subarray(b.length - 1100).toString('latin1').includes('%%EOF')); assert(!b.subarray(0, 4).equals(Buffer.from('PK\x03\x04', 'latin1')));
      assert(printCalls > before, 'printer used');
      pinfo = JSON.parse(py(OUTLINE, pdf.f)); assert(pinfo.n >= 20, 'pages ' + pinfo.n);
      const st = await pg.textContent('#an-rep-status'); assert(/\.pdf/.test(st) && !/غير مدعوم/.test(st), st);
      const info = spawnSync('pdfinfo', [pdf.f], { encoding: 'utf8' }).stdout; assert(/Pages:\s+\d+/.test(info) && /Tagged:\s+yes/i.test(info), info);
    });
    await check(label + ': PDF layout — A4 portrait + landscape sections, embedded Arabic-capable fonts, header/footer/page numbers, searchable text', async () => {
      const portrait = pinfo.sizes.filter((s) => s[0] < s[1]).length, land = pinfo.sizes.filter((s) => s[0] > s[1]).length;
      assert(portrait >= 15 && land >= 2, `portrait=${portrait} land=${land}`); assert(pinfo.sizes.every((s) => [595, 596, 842, 841].includes(s[0]) && [595, 596, 842, 841].includes(s[1])));
      assert(pinfo.fonts.length >= 1);
      const raw = spawnSync('pdftotext', ['-layout', pdf.f, '-'], { encoding: 'utf8', maxBuffer: 1 << 27 }).stdout; const pages = raw.split('\f');
      assert(!/صفحة\s*\S*\s*1\s*من/.test(pages[0]) && pages[0].replace(/\s/g, '').length > 20, 'cover has no footer');
      const footer = (p) => { const l = p.split('\n').map((x) => x.trim()).filter(Boolean); return l[l.length - 1] || ''; };
      for (let i = 2; i <= pinfo.n; i++) { const f = footer(pages[i - 1]).replace(/[\u202a-\u202e\u2066-\u2069\u200e\u200f]/g, ''); const n = f.match(/\d+/g) || []; assert(n.length === 2 && Number(n[0]) === i && Number(n[1]) === pinfo.n, 'footer page ' + i + ': ' + f); }
      pinfo.raw = raw;
    });
    await check(label + ': Arabic is real selectable text, not images (pdf.js extraction finds the exact Arabic phrases after NFKC)', async () => {
      const b64 = fs.readFileSync(pdf.f).toString('base64');
      const t = await pg.evaluate(async (b) => { const d = await PDFEngine.openDocument({ data: Uint8Array.from(atob(b), (c) => c.charCodeAt(0)).buffer }); let all = ''; for (let i = 1; i <= d.numPages; i++) { const c = await (await d.getPage(i)).getTextContent(); all += c.items.map((x) => x.str).join(' ') + '\n'; } return all; }, b64);
      const raw0 = t.replace(/\s+/g, ''), flat = raw0.normalize('NFKC'), rv = Array.from(raw0).reverse().join('').normalize('NFKC');
      const sees = (w) => { const k = w.replace(/\s+/g, '').normalize('NFKC'); return flat.includes(k) || rv.includes(k); };
      for (const w of ['الملخص التنفيذي', 'خطة التحسين الشاملة', 'غير متاح', 'التحليل وخطة التحسين']) assert(sees(w), w);
      assert(!/undefined|NaN|\[object/.test(t));
    });
    let pageTxt;
    const pageTexts = async () => { if (pageTxt) return pageTxt; const b64 = fs.readFileSync(pdf.f).toString('base64');
      pageTxt = await pg.evaluate(async (b) => { const d = await PDFEngine.openDocument({ data: Uint8Array.from(atob(b), (c) => c.charCodeAt(0)).buffer }); const pages = [], toc = [], h1s = [], h2s = []; for (let i = 1; i <= d.numPages; i++) { const c = await (await d.getPage(i)).getTextContent(); pages.push(c.items.map((x) => x.str).join('')); const sz = (lo, hi) => c.items.filter((x) => x.height >= lo && x.height <= hi).map((x) => x.str).join(''); h1s.push(sz(16.2, 17.8)); h2s.push(sz(13.2, 14.8)); if (i === 2) c.items.filter((x) => /^\d+$/.test(x.str.trim()) && x.transform[4] < 110 && x.transform[5] > 100 && x.transform[5] < 760).sort((a, b) => b.transform[5] - a.transform[5]).forEach((x) => toc.push(Number(x.str.trim()))); } return { pages, toc, h1s, h2s }; }, b64); return pageTxt; };
    const letters = (t) => (t.normalize('NFKC').match(/[ء-ي]/g) || []).join('');
    // العنوان يُعرف بحجم خطه في الصفحة (H1=17pt، H2=14pt) ثم تُطابَق مجموعة حروفه (الترتيب غير مهم لأن pdf.js قد يبدّل ترتيب بعض الحروف)؛
    // البحث متسلسل: كل عنوان في صفحة ≥ صفحة العنوان السابق.
    const ms = (t) => { const m = {}; for (const ch of t) m[ch] = (m[ch] || 0) + 1; return m; };
    const subset = (a, b) => Object.keys(a).every((k) => (b[k] || 0) >= a[k]);
    const headingPages = async () => { const { h1s, h2s } = await pageTexts(); let from = 2; const out = [];
      for (const h of dinfo.heads) { const lvl1 = /^\d+\.\s|^ملحق/.test(h.trim()) && !/^المجال \d/.test(h.trim()); const src = lvl1 ? h1s : h2s; const k = ms(letters(h)); let found = -1;
        for (let i = from; i < src.length && found < 0; i++) if (subset(k, ms(letters(src[i])))) found = i;
        assert(found >= 0, 'heading not found in PDF at its heading size: ' + h); out.push(found + 1); from = found; } return out; };
    await check(label + ': table of contents has real page numbers equal to the actual pages of the headings (found independently in the PDF text)', async () => {
      const want = await headingPages(); const toc = spawnSync('pdftotext', ['-layout', '-f', '2', '-l', '3', pdf.f, '-'], { encoding: 'utf8' }).stdout.split('\n').map((l) => l.replace(/[\u202a-\u202e\u2066-\u2069\u200e\u200f]/g, '')).map((l) => (l.match(/^\s*(\d+)\s/) || [])[1]).filter(Boolean).map(Number);
      assert(want.length >= 15 && want.every((n, i) => i === 0 || n >= want[i - 1]), 'monotonic ' + want.join(','));
      assert.deepStrictEqual(toc.slice(0, want.length), want, 'toc numbers ' + toc.join(',') + ' vs actual ' + want.join(','));
    });
    await check(label + ': Word and PDF carry the SAME report — every Word heading is in the PDF (same order), same indicator codes, same percentages', async () => {
      const hp = await headingPages(); assert.strictEqual(hp.length, dinfo.heads.length);
      for (const i of model.resp.analysis.indicators) assert(pinfo.raw.includes(i.code) && dinfo.text.includes(i.code), i.code);
      // كل الأرقام (صحيحة وعشرية) في كامل المستند: Word مقابل PDF — دون صفحة الفهرس (أرقامها صفحات) وسطر التذييل (رقم الصفحة)
      const nums = (t) => (t.match(/\d+(?:\.\d+)?/g) || []);
      const wordTxt = dinfo.text.replace(/إن ظهر الفهرس[^]*?الصفحات\./, '').replace(/فهرس المحتويات[^]*?\(أو Ctrl\+A ثم F9\)\./, '') /* الفهرس المخزَّن في Word (أرقام الأقسام) ليس محتوى التقرير */;
      const pgs = pinfo.raw.split('\f').slice(0, pinfo.n).map((p, i) => { if (i >= 1 && i < hp[0] - 1) return '';   // صفحات الفهرس (قد يمتد إلى أكثر من صفحة) أرقامها صفحات
      if (false) return ''; const l = p.split('\n'); let k = l.length - 1; while (k >= 0 && !l[k].trim()) k--; if (i > 0 && k >= 0) l.splice(k, 1); return l.join('\n'); });
      const a = nums(wordTxt).sort(), b = nums(pgs.join('\n')).sort();
      const cnt = (arr) => arr.reduce((m, x) => (m[x] = (m[x] || 0) + 1, m), {}); const ca = cnt(a), cb = cnt(b);
      // لا رقم ناقص في PDF. الزيادة الوحيدة المقبولة: رأس جدول «الفجوة عن 90%» المكرر تلقائيًا في كل صفحة يمتد إليها الجدول الأفقي الطويل.
      const keys = [...new Set([...Object.keys(ca), ...Object.keys(cb)])];
      const missing = keys.filter((k) => (cb[k] || 0) < (ca[k] || 0)).map((k) => `${k}: word ${ca[k] || 0} pdf ${cb[k] || 0}`);
      const extra = keys.filter((k) => (cb[k] || 0) > (ca[k] || 0));
      assert.strictEqual(missing.join(' ; '), '', 'numbers missing from the PDF');
      assert(extra.every((k) => k === '90') && extra.reduce((n, k) => n + cb[k] - (ca[k] || 0), 0) <= 6, 'unexpected extra numbers in PDF: ' + extra.map((k) => `${k}: ${ca[k] || 0}/${cb[k]}`).join(' ; '));
      const pa = (dinfo.text.match(/\d+(?:\.\d+)?\s*%/g) || []).length; assert(pa > 100, 'word has many percentages ' + pa);
      assert(!/undefined|NaN|\[object/.test(pinfo.raw));
    });
    await check(label + ': PDF metadata (title/author) + document unchanged by export', async () => { assert(/التحليلي/.test(pinfo.meta['/Title'] || ''), pinfo.meta['/Title']); const a = (await J('/api/evaluation')).body; assert.deepStrictEqual(a.analysis, model.resp.analysis); });
    return { word, pdf, pinfo, dinfo };
  }

  const pdf0 = Buffer.from('%PDF-1.4\n% report\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
  await fetch(base + '/api/evaluation/report', { method: 'POST', headers: { 'Content-Type': 'application/pdf', 'x-filename': encodeURIComponent('report.pdf') }, body: pdf0 });
  assert.strictEqual((await post('/api/evaluation', { report: { filename: 'report.pdf', originalName: 'report.pdf', size: pdf0.length, pageCount: 13, pdfTitle: model.resp.report.pdfTitle, pdfCreationDate: model.resp.report.pdfCreationDate }, analysis: model.resp.analysis, crops: {} }, 'PUT')).status, 200);
  await pg.evaluate(() => showAnalysis()); await pg.waitForSelector('#an-rep-pdf', { timeout: 20000 });
  console.log('saved analysis (fixture)');
  const r1 = await suite('fixture');
  if (process.env.SELF_PDF_OUT) fs.copyFileSync(r1.pdf.f, process.env.SELF_PDF_OUT);

  await check('PDF failure: clear reason shown, Word stays available and works, no file produced', async () => {
    await pg.evaluate(() => { window.__failPdf = 'تعذر إنشاء PDF من محرك الطباعة (اختبار).'; });
    await pg.click('#an-rep-pdf'); await pg.waitForFunction(() => /⚠️/.test(document.getElementById('an-rep-status').textContent), null, { timeout: 60000 });
    const st = await pg.textContent('#an-rep-status'); assert(st.includes('تعذر إنشاء PDF من محرك الطباعة') && st.includes('Word'), st);
    assert(!(await pg.$eval('#an-rep-word', (b) => b.disabled)) && !(await pg.$eval('#an-rep-pdf', (b) => b.disabled)));
    await pg.evaluate(() => { window.__failPdf = null; }); const w = await dl('#an-rep-word', 'docx'); assert.strictEqual(fs.readFileSync(w.f).subarray(0, 2).toString(), 'PK');
  });
  await check('valid PDF whose Arabic text cannot be extracted (no ToUnicode, like some fonts/engines) is STILL accepted — verification does not depend on Arabic extraction', async () => {
    printMode = 'nounicode';
    const x = await dl('#an-rep-pdf', 'pdf'); printMode = null; const b = fs.readFileSync(x.f);
    assert.strictEqual(b.subarray(0, 5).toString('latin1'), '%PDF-'); assert(!/⚠️/.test(await pg.textContent('#an-rep-status')), await pg.textContent('#an-rep-status'));
    const ex = await pg.evaluate(async (bb) => { const d = await PDFEngine.openDocument({ data: Uint8Array.from(atob(bb), (c) => c.charCodeAt(0)).buffer }); const c = await (await d.getPage(1)).getTextContent(); const t = c.items.map((i) => i.str).join('').normalize('NFKC'); return /تقرير|التقويم/.test(t) || /ريرقت|ميوقتلا/.test(t); }, b.toString('base64'));
    assert.strictEqual(ex, false, 'extraction really is broken in this variant (otherwise the test proves nothing)');
  });
  await check('structurally valid PDF with blank pages is rejected with a stage code (no false success, no file)', async () => {
    printMode = 'blank'; await pg.click('#an-rep-pdf'); await pg.waitForFunction(() => /⚠️/.test(document.getElementById('an-rep-status').textContent), null, { timeout: 120000 }); printMode = null;
    const st = await pg.textContent('#an-rep-status'); assert(/فارغة|CONTENT-BLANK/i.test(st) && /PDF-CONTENT-BLANK/.test(st), st);
    const le = await pg.evaluate(() => AnalysisView._test.state().lastReportError); assert(le && le.stage === 'content-blank' && le.diag && le.diag.samples.length >= 2, JSON.stringify(le));
  });
  await check('invalid printer output (not a PDF) is rejected, never saved as a success', async () => {
    await pg.evaluate(() => { const o = window.electronAPI.printReportToPdf; window.__o = o; window.electronAPI.printReportToPdf = async () => ({ data: new TextEncoder().encode('PK not a pdf '.repeat(200)) }); });
    await pg.click('#an-rep-pdf'); await pg.waitForFunction(() => /⚠️/.test(document.getElementById('an-rep-status').textContent), null, { timeout: 60000 });
    assert(/غير سليم|تعذر/.test(await pg.textContent('#an-rep-status')));
    await pg.evaluate(() => { window.electronAPI.printReportToPdf = window.__o; });
  });
  await check('without the desktop print engine (plain browser) → clear message and Word still works', async () => {
    await pg.evaluate(() => { window.__o = window.electronAPI.printReportToPdf; window.electronAPI.printReportToPdf = undefined; });
    await pg.click('#an-rep-pdf'); await pg.waitForFunction(() => /⚠️/.test(document.getElementById('an-rep-status').textContent), null, { timeout: 60000 });
    const st = await pg.textContent('#an-rep-status'); assert(st.includes('Word') && !st.includes('غير مدعوم داخل البرنامج'), st);
    await pg.evaluate(() => { window.electronAPI.printReportToPdf = window.__o; });
  });
  await check('the PowerPoint button is unaffected and the PDF button still works after it', async () => {
    const [d] = await Promise.all([pg.waitForEvent('download', { timeout: 60000 }), pg.click('#an-exp-btn')]);
    const f = path.join(os.tmpdir(), 'lead-' + Date.now() + '.pptx'); await d.saveAs(f); const zip = await JSZip.loadAsync(fs.readFileSync(f)); assert(Object.keys(zip.files).filter((x) => /^ppt\/slides\/slide\d+\.xml$/.test(x)).length >= 12);
    await pg.click('#an-rep-pdf');
    await pg.waitForFunction(() => /✅.*\.pdf/.test(document.getElementById('an-rep-status').textContent), null, { timeout: 150000 });
  });

  if (process.env.REPORT_PDF && fs.existsSync(process.env.REPORT_PDF)) {
    console.log('real Authority report (uploaded and analysed through the UI, with real images)');
    await post('/api/school', { school_type: 'gov' });
    await pg.goto(base + '/index.html'); await pg.waitForFunction(() => typeof AnalysisView !== 'undefined' && document.querySelector('.ind-row'));
    await pg.evaluate(() => showAnalysis()); await pg.waitForFunction(() => !/جارٍ تحميل/.test(document.getElementById('analysis-view').textContent));
    await pg.setInputFiles('#an-file', process.env.REPORT_PDF);
    await pg.waitForFunction(() => { const s = AnalysisView._test.state(); return s.phase === 'ready' || s.phase === 'error'; }, null, { timeout: 150000 });
    assert.strictEqual(await pg.evaluate(() => AnalysisView._test.state().phase), 'ready');
    const saved = (await J('/api/evaluation')).body; model.resp.analysis = saved.analysis;
    const r2 = await suite('real');
    await check('real report: the PDF embeds the Authority images (school card, cycle, excerpts) and Word embeds the same count', async () => {
      const imgs = Number(py("import sys,pypdf\nr=pypdf.PdfReader(sys.argv[1])\nprint(sum(len(p.images) for p in r.pages))", r2.pdf.f)); const dr = (r2.dinfo.xml.match(/<w:drawing>/g) || []).length;
      assert(imgs >= 2 && dr >= 2, `pdf images=${imgs} word drawings=${dr}`); assert(imgs === dr || Math.abs(imgs - dr) <= 1, `pdf=${imgs} word=${dr}`);
    });
    if (process.env.SELF_REAL_PDF_OUT) fs.copyFileSync(r2.pdf.f, process.env.SELF_REAL_PDF_OUT);
    if (process.env.SELF_REAL_DOCX_OUT) fs.copyFileSync(r2.word.f, process.env.SELF_REAL_DOCX_OUT);
  }
  await check('no page errors', async () => assert.deepStrictEqual(errs.filter((m) => !/RenderingCancelledException/.test(m)), []));
  await browser.close(); server.close();
  console.log(`\nui-self-report-pdf: ${pass} passed, ${failN} failed`);
  setTimeout(() => process.exit(failN ? 1 : 0), 100);
})().catch((e) => { console.error(e); process.exit(1); });
