'use strict';

/**
 * اختبار واجهة حقيقي (Chromium عبر Playwright) لشريط الأداء/المستهدف ونافذة «عرض دليل الشاهد»
 * على خادم التطبيق الفعلي. اختياري: يحتاج مكتبة playwright ومتصفحها (غير مضمَّنة في التطبيق).
 *   npm i -D playwright   ثم   npm run verify:ui-targets-guide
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

(async () => {
  const { base, server } = await boot();
  const J = async (u, o) => { const r = await fetch(base + u, o); return { status: r.status, body: await r.json().catch(() => null) }; };
  const post = (u, b, m = 'POST') => J(u, { method: m, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  const model = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'model-full.json'), 'utf8'));
  const A = model.resp.analysis;
  const val = (code) => A.indicators.find((i) => i.code === code).value;
  const stdVal = (id) => A.standards.find((s) => s.id === id).value;
  const domVal = (id) => A.domains.find((d) => String(d.id) === id).value;

  const browser = await playwright.chromium.launch();
  let pass = 0, failN = 0;
  async function check(name, fn) { try { await fn(); pass++; console.log('  ✔', name); } catch (e) { failN++; console.log('  ✘', name, '→', (e.message || '').split('\n').slice(0, 5).join(' | ')); } }
  const newPage = async (w = 1440, h = 900) => {
    const pg = await browser.newPage({ viewport: { width: w, height: h } });
    // يُضاف فقط لأن Chromium في بيئة الاختبار أقدم من الذي تحتاجه pdf.js المضمَّنة (Map.getOrInsertComputed)؛ Electron 43 يوفرها أصلًا.
    await pg.addInitScript(() => { for (const C of [Map, WeakMap]) { if (!C.prototype.getOrInsertComputed) C.prototype.getOrInsertComputed = function (k, f) { if (this.has(k)) return this.get(k); const v = f(k); this.set(k, v); return v; }; if (!C.prototype.getOrInsert) C.prototype.getOrInsert = function (k, v) { if (this.has(k)) return this.get(k); this.set(k, v); return v; }; } });
    await pg.addInitScript(() => { window.__os = (id) => { const p = document.getElementById('std-panel-' + id); if (p && !p.classList.contains('open')) toggleStd(id); }; window.__oi = (c) => { const r = document.getElementById('ind-row-' + c); if (r && !r.classList.contains('open')) toggleIndicator(c); }; });
    pg.errs = []; pg.on('pageerror', (e) => pg.errs.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error') pg.errs.push('console: ' + m.text()); });
    return pg;
  };
  const load = async (pg) => { await pg.goto(base + '/index.html'); await pg.waitForFunction(() => typeof PerfTargets !== 'undefined' && PerfTargets._state.loaded && document.querySelector('.ind-row')); await pg.waitForTimeout(300); };
  const txt = async (pg, sel) => (await pg.textContent(sel)).replace(/\s+/g, ' ').trim();
  const LEAK = /الملحق التفصيلي|أمثلة مختصرة|المرجع:|عن هذا المرجع|فتح صفحة المرجع|الأحساء|فاطمة|الحسين|أداة تحليل الوثائق|الدليل الإجرائي|الفريق التنفيذي|إدارة أداء التعليم|ملف مجال|الصفحتان|الصفحة \d|ربط مؤشرات التقويم المدرسي بالوثائق|فكرة وإعداد|سبتمبر 2023|1448/;
  const num = (v) => String(Math.round(v * 100) / 100);

  await post('/api/school', { name: 'مدرسة الاختبار', stage: 'ابتدائي', admin_name: 'إدارة', setup_done: 1, school_type: 'gov' });
  console.log('UI — no report yet');
  {
    const pg = await newPage(); await load(pg);
    await check('without a report every level says «لم يتم التقييم» (no zero / no fake value)', async () => {
      await pg.evaluate(() => showDomain(1));
      for (const sel of ['.domain-view.active .domain-view-banner .pt', '#std-hdr-1-1 .pt', '#ind-row-1-1-1-1 .pt']) { const t = await txt(pg, sel); assert(t.includes('لم يتم التقييم'), sel + ': ' + t); assert(!/\d+(\.\d+)?%\s*[^\sالمستهدف]/.test(t.replace(/المستهدف.*/, '')), t); }
    });
    await check('a target can be saved with no result; comparison shows «المقارنة غير متاحة»', async () => {
      await pg.evaluate(() => __os('1-1')); await pg.click('#ind-row-1-1-1-1 [data-pt-edit]'); await pg.fill('#pt-inp', '85'); await pg.keyboard.press('Enter'); await pg.waitForTimeout(300);
      const t = await txt(pg, '#ind-row-1-1-1-1 .pt'); assert(t.includes('85%') && t.includes('المقارنة غير متاحة') && t.includes('لم يتم التقييم'), t);
    });
    await pg.close();
  }

  // تقرير محفوظ
  await post('/api/school', { school_type: 'private' });
  const pdf = Buffer.from('%PDF-1.4\n% report\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
  await fetch(base + '/api/evaluation/report', { method: 'POST', headers: { 'Content-Type': 'application/pdf', 'x-filename': encodeURIComponent('report.pdf') }, body: pdf });
  assert.strictEqual((await post('/api/evaluation', { report: { filename: 'report.pdf', originalName: 'report.pdf', size: pdf.length, pageCount: 13 }, analysis: Object.assign({}, A, { indicators: A.indicators.filter((i) => i.code !== '1-4-1-1') }), crops: {} }, 'PUT')).status, 200);

  console.log('UI — performance strips');
  const pg = await newPage(); await load(pg);
  await pg.evaluate(() => { showDomain(1); __os('1-3'); }); await pg.waitForTimeout(400);
  await check('domain / standard / indicator show the REPORTED value + classification (no recomputation)', async () => {
    const d = await txt(pg, '.domain-view.active .domain-view-banner .pt'), s = await txt(pg, '#std-hdr-1-3 .pt'), i = await txt(pg, '#ind-row-1-3-1-1 .pt');
    assert(d.includes(num(domVal('1')) + '%'), d); assert(s.includes(num(stdVal('1-3')) + '%'), s); assert(i.includes(num(val('1-3-1-1')) + '%'), i);
    assert(s.includes('التقدم') && d.includes('التميز'), s + ' | ' + d);
  });
  await check('an indicator absent from the report says «لا توجد نتيجة متاحة» (not 0%)', async () => {
    await pg.evaluate(() => { showDomain(1); __os('1-4'); }); const t = await txt(pg, '#ind-row-1-4-1-1 .pt'); assert(t.includes('لا توجد نتيجة متاحة') && !/\b0%/.test(t), t);
  });
  await check('target editor validates input and rejects bad values inline', async () => {
    await pg.evaluate(() => __os('1-3')); await pg.click('#std-hdr-1-3 [data-pt-edit]');
    for (const [v, re] of [['abc', /غير صحيحة/], ['150', /بين 0 و100/], ['', /أدخل نسبة/], ['85.123', /غير صحيحة/]]) { await pg.fill('#pt-inp', v); await pg.keyboard.press('Enter'); await pg.waitForTimeout(80); assert(re.test(await pg.textContent('.pt-pop-err')), v); }
    assert(await pg.$('.pt-pop')); await pg.keyboard.press('Escape'); assert(!(await pg.$('.pt-pop')));
    assert(await pg.evaluate(() => document.getElementById('std-panel-1-3').classList.contains('open')), 'Esc/click on the editor must not collapse the standard');
  });
  await check('saving a target updates the strip at once: «يلزم … نقطة» is gone; target classification shown; actual result/classification unchanged', async () => {
    await pg.evaluate(() => __os('1-3')); const before = await txt(pg, '#std-hdr-1-3 .pt'); const beforeVal = before.match(/[\d.]+%/)[0];
    await pg.click('#std-hdr-1-3 [data-pt-edit]'); await pg.fill('#pt-inp', '٩٥'); await pg.keyboard.press('Enter'); await pg.waitForTimeout(350);
    const t = await txt(pg, '#std-hdr-1-3 .pt'); const T = t.replace(/\s/g, '');
    assert(T.includes('المستهدف95%') && !/يلزم/.test(t) && !/نقطة/.test(t), t);
    assert(!t.includes('يقابل') && (await pg.$eval('#std-hdr-1-3 .pt-tchip', (e) => e.textContent.trim())) === 'التميز', t);
    assert(t.includes('التقدم') && t.includes(beforeVal), 'actual classification/value must stay: ' + t);   // الأداء الفعلي (88.5% التقدم) كما هو
  });
  await check('target classification follows the report legend exactly (90/75/50 boundaries) and never alters the actual result', async () => {
    const cases = [['100', 'التميز'], ['90', 'التميز'], ['89.99', 'التقدم'], ['85', 'التقدم'], ['75', 'التقدم'], ['74.99', 'الانطلاق'], ['60', 'الانطلاق'], ['50', 'الانطلاق'], ['49.99', 'التهيئة'], ['0', 'التهيئة']];
    for (const [v, cls] of cases) {
      await pg.evaluate(() => __os('1-3')); await pg.click('#std-hdr-1-3 [data-pt-edit]');
      await pg.fill('#pt-inp', v); await pg.waitForTimeout(60);
      assert((await txt(pg, '.pt-pop-cls')).includes('تصنيف المستهدف: ' + cls), v + ' preview ' + (await txt(pg, '.pt-pop-cls')));   // معاينة حيّة أثناء الكتابة
      await pg.keyboard.press('Enter'); await pg.waitForTimeout(250);
      const t = await txt(pg, '#std-hdr-1-3 .pt'); assert(!t.includes('يقابل') && (await pg.$eval('#std-hdr-1-3 .pt-tchip', (e) => e.textContent.trim())) === cls, v + ' → ' + t); assert(t.includes('التقدم') && t.includes(num(stdVal('1-3')) + '%'), 'actual changed! ' + t);
    }
    const sv = (await J('/api/evaluation')).body; assert.strictEqual(JSON.stringify(sv.analysis.standards.find((x) => x.id === '1-3')), JSON.stringify(A.standards.find((x) => x.id === '1-3')), 'saved Authority data must be untouched');
    // مسح
    await pg.evaluate(() => __os('1-3')); await pg.click('#std-hdr-1-3 [data-pt-edit]'); await pg.click('.pt-pop [data-a=clear]'); await pg.waitForTimeout(250);
    assert(!(await txt(pg, '#std-hdr-1-3 .pt')).includes('يقابل'));
  });
  await check('invalid input shows «التصنيف غير محدد» in the editor (no misleading class)', async () => {
    await pg.evaluate(() => __os('1-3')); await pg.click('#std-hdr-1-3 [data-pt-edit]');
    for (const v of ['abc', '150']) { await pg.fill('#pt-inp', v); await pg.waitForTimeout(60); const c = await txt(pg, '.pt-pop-cls'); assert(c.includes('التصنيف غير محدد') && !/التميز|التقدم|الانطلاق|التهيئة\b/.test(c.replace(/حدود.*$/, '')), c); }
    await pg.keyboard.press('Escape');
  });
  await check('same classification on domain, standard and indicator levels', async () => {
    await pg.evaluate(() => { showDomain(1); __os('1-3'); });
    for (const [sel, v, cls] of [['.domain-view.active .domain-view-banner', '92', 'التميز'], ['#std-hdr-1-3', '80', 'التقدم'], ['#ind-row-1-3-1-1', '55', 'الانطلاق']]) {
      await pg.click(sel + ' [data-pt-edit]'); await pg.fill('#pt-inp', v); await pg.keyboard.press('Enter'); await pg.waitForTimeout(300);
      assert(!(await txt(pg, sel + ' .pt')).includes('يقابل') && (await pg.$eval(sel + ' .pt-tchip', (e) => e.textContent.trim())) === cls, sel + ' ' + (await txt(pg, sel + ' .pt')));
    }
  });
  await check('«بلغ المستهدف» never appears (reached, exceeded or not reached)', async () => {
    await pg.evaluate(() => __os('1-3')); await pg.click('#std-hdr-1-3 [data-pt-edit]'); await pg.fill('#pt-inp', '95'); await pg.keyboard.press('Enter'); await pg.waitForTimeout(250);
    await pg.evaluate(() => __os('1-3')); await pg.click('#ind-row-1-3-1-1 [data-pt-edit]'); await pg.fill('#pt-inp', '80'); await pg.keyboard.press('Enter'); await pg.waitForTimeout(300);
    assert(!(await txt(pg, '#ind-row-1-3-1-1 .pt')).includes('بلغ المستهدف')); await pg.evaluate(() => __os('1-3')); await pg.click('#ind-row-1-3-1-1 [data-pt-edit]'); await pg.fill('#pt-inp', '100'); await pg.keyboard.press('Enter'); await pg.waitForTimeout(300); assert(!(await pg.textContent('body')).includes('بلغ المستهدف')); await pg.evaluate(() => __os('1-3')); await pg.click('#ind-row-1-3-1-1 [data-pt-edit]'); await pg.fill('#pt-inp', '80'); await pg.keyboard.press('Enter'); await pg.waitForTimeout(300);
  });
  await check('editor contains ONLY the required elements — every domain, every standard, every indicator', async () => {
    const tree = await pg.evaluate(() => activeDomains().map((d) => ({ id: d.id, stds: d.standards.map((s) => ({ id: s.id, inds: s.indicators.map((i) => i.code) })) })));
    const FORBID = ['حدود تقرير الهيئة', 'فأكثر', 'ولا يغيّر نتيجة الهيئة', 'يقابل', 'بلغ المستهدف', 'أقل من 50%'];
    let opened = 0;
    const inspect = async (sel, label) => {
      await pg.click(sel + ' [data-pt-edit]'); await pg.waitForSelector('.pt-pop');
      const r = await pg.evaluate(() => { const p = document.querySelector('.pt-pop'); const kids = [...p.children].map((c) => c.className.replace(/\s+/g, ' ').trim()); return { kids, text: p.innerText.replace(/\s+/g, ' ').trim(), head: p.querySelector('.pt-pop-h').textContent.replace(/\s+/g, ' ').trim(), cur: p.querySelector('.pt-pop-cur').textContent.replace(/\s+/g, ' ').trim(), curInputs: p.querySelectorAll('.pt-pop-cur input').length, btns: [...p.querySelectorAll('button')].map((b) => b.textContent.trim()), hasSub: !!p.querySelector('.pt-pop-sub,.pt-pop-hint'), small: p.querySelectorAll('small').length, dir: p.dir }; });
      assert.deepStrictEqual(r.kids.slice(0, 5), ['pt-pop-h', 'pt-pop-cur', 'pt-pop-l', 'pt-pop-row', 'pt-pop-cls'], label + ' ' + r.kids.join(',')); assert(!r.hasSub && !r.small, label);
      for (const w of FORBID) assert(!r.text.includes(w), label + ' contains «' + w + '»');
      assert(r.curInputs === 0 && r.dir === 'rtl', label); assert(r.text.includes('المستهدف (نسبة مئوية من 0 إلى 100)') && r.text.includes('%'), label);
      assert(/^مستهدف (المجال|المعيار|المؤشر): \S/.test(r.head), label + ' ' + r.head); assert(/^الأداء الحالي \(من تقرير الهيئة\): (\d+(\.\d+)?% \((التميز|التقدم|الانطلاق|التهيئة)\)|لا توجد نتيجة متاحة)$/.test(r.cur), label + ' ' + r.cur);
      assert(r.btns.includes('حفظ') && r.btns.includes('إلغاء')); opened++;
      await pg.keyboard.press('Escape'); return r;
    };
    for (const d of tree) {
      await pg.evaluate((id) => showDomain(id), d.id); await pg.waitForTimeout(80);
      const rd = await inspect('.domain-view.active .domain-view-banner', 'domain ' + d.id); assert(rd.head.startsWith('مستهدف المجال: '));
      for (const st of d.stds) {
        await pg.evaluate((id) => __os(id), st.id);
        const rs = await inspect('#std-hdr-' + st.id, 'standard ' + st.id); assert(rs.head.startsWith('مستهدف المعيار: '));
        for (const code of st.inds) { const ri = await inspect('#ind-row-' + code.replace(/\./g, '-'), 'indicator ' + code); assert(ri.head.startsWith('مستهدف المؤشر: ') && !ri.head.includes('مستهدف المؤشر: ' + code + ':'), ri.head); }
      }
    }
    assert(opened >= 40, 'opened ' + opened);
  });
  await check('editor: current result read-only & exact; classification live; cancel discards; clear keeps official result', async () => {
    await pg.evaluate(() => { showDomain(1); __os('1-3'); });
    const want = num(stdVal('1-3')); await pg.click('#std-hdr-1-3 [data-pt-edit]');
    assert((await txt(pg, '.pt-pop-cur')).includes('الأداء الحالي (من تقرير الهيئة): ' + want + '%'), await txt(pg, '.pt-pop-cur'));
    for (const [v, c] of [['95', 'التميز'], ['89.99', 'التقدم'], ['60', 'الانطلاق'], ['40', 'التهيئة']]) { await pg.fill('#pt-inp', v); assert.strictEqual(await txt(pg, '.pt-pop-cls'), 'تصنيف المستهدف: ' + c); }
    await pg.fill('#pt-inp', '31'); await pg.click('.pt-pop [data-a=cancel]');
    await pg.click('#std-hdr-1-3 [data-pt-edit]'); assert.strictEqual(await pg.inputValue('#pt-inp'), '95'); await pg.keyboard.press('Escape');
    const before = JSON.stringify((await J('/api/evaluation')).body.analysis);
    await pg.click('#std-hdr-1-3 [data-pt-edit]'); await pg.click('.pt-pop [data-a=clear]'); await pg.waitForTimeout(250);
    assert.strictEqual(JSON.stringify((await J('/api/evaluation')).body.analysis), before); assert((await txt(pg, '#std-hdr-1-3 .pt')).includes(want + '%')); assert.strictEqual((await J('/api/targets')).body.targets['standard:1-3'], undefined);
    await pg.click('#std-hdr-1-3 [data-pt-edit]'); await pg.fill('#pt-inp', '95'); await pg.keyboard.press('Enter'); await pg.waitForTimeout(250);
  });
  await check('targets survive a full page reload (restored from storage)', async () => {
    await pg.reload(); await pg.waitForFunction(() => PerfTargets._state.loaded && document.querySelector('.ind-row')); await pg.waitForTimeout(300);
    await pg.evaluate(() => { showDomain(1); __os('1-3'); }); await pg.waitForTimeout(300);
    assert((await txt(pg, '#std-hdr-1-3 .pt')).replace(/\s/g, '').includes('المستهدف95%')); assert((await txt(pg, '#ind-row-1-3-1-1 .pt')).replace(/\s/g, '').includes('المستهدف80%'));
  });
  await check('clearing a target restores «حدّد مستهدفًا» and keeps the result', async () => {
    await pg.evaluate(() => __os('1-3')); await pg.click('#std-hdr-1-3 [data-pt-edit]'); await pg.click('.pt-pop [data-a=clear]'); await pg.waitForTimeout(300);
    const t = await txt(pg, '#std-hdr-1-3 .pt'); assert(t.includes('حدّد مستهدفًا') && t.includes(num(stdVal('1-3')) + '%'), t);
  });
  await check('user-confirmed corrections are shown (value + classification re-derived from 90/75/50)', async () => {
    await post('/api/evaluation/corrections', { indicators: { '1-3-1-1': 60 } }, 'PATCH');
    await pg.evaluate(() => showDomain(1)); await pg.waitForTimeout(500);
    const t = await txt(pg, '#ind-row-1-3-1-1 .pt'); assert(t.includes('60%') && t.includes('الانطلاق'), t);
    await post('/api/evaluation/corrections', { indicators: {} }, 'PATCH'); // يعيد القيم
  });
  for (const w of [1440, 1100, 820]) {
    await check(`no overlap between the strip and the name/text at ${w}px`, async () => {
      await pg.setViewportSize({ width: w, height: 900 }); await pg.evaluate(() => { showDomain(1); __os('1-3'); }); await pg.waitForTimeout(400);
      const bad = await pg.evaluate(() => {
        const out = []; const R = (e) => e.getBoundingClientRect();
        const inter = (a, b) => a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
        document.querySelectorAll('.domain-view.active .pt').forEach((pt) => {
          const host = pt.closest('.std-card-hdr, .ind-top, .domain-view-banner'); if (!host) return;
          host.querySelectorAll('.std-card-name,.std-badge,.ind-text,.ind-code,.domain-view-title,.domain-view-desc,.std-ind-count').forEach((n) => { if (n.offsetParent && inter(R(pt), R(n))) out.push(pt.dataset.ptLevel + ':' + pt.dataset.ptId + ' x ' + n.className); });
          if (R(pt).right > innerWidth + 1 || R(pt).left < -1) out.push('offscreen ' + pt.dataset.ptId);
        });
        if (document.documentElement.scrollWidth > innerWidth + 1) out.push('horizontal scroll');
        return out;
      });
      assert.deepStrictEqual(bad, []);
    });
  }
  await pg.setViewportSize({ width: 1440, height: 900 });

  console.log('UI — «عرض دليل الشاهد»');
  await pg.evaluate(() => { showDomain(1); __os('1-2'); __oi('1-2-1-3'); }); await pg.waitForTimeout(400);
  await pg.evaluate(() => document.getElementById('ind-row-1-2-1-3').scrollIntoView());
  await check('the guide button reads «📖 دليل المؤشر» everywhere (old wording gone)', async () => {
    const t = await pg.$$eval('.ev-btn-guide', (b) => b.map((x) => x.textContent.trim())); assert(t.length === 52 && t.every((x) => x === '📖 دليل المؤشر'), [...new Set(t)].join('|')); assert(!(await pg.content()).includes('عرض دليل الشاهد'));
  });
  await check('every indicator has the button; availability colouring comes from the matcher', async () => {
    assert.strictEqual(await pg.$$eval('.ev-btn-guide', (b) => b.length), 52);
    assert.strictEqual(await pg.getAttribute('#ind-row-1-2-1-3 .ev-btn-guide', 'data-egs'), 'confirmed');
    assert.strictEqual(await pg.$$eval('.ev-btn-guide[data-egs="confirmed"]', (b) => b.length), 49);
  });
  await check('opens an in-app dialog with the matching indicator: code, text, documents, records, 7 evidences', async () => {
    await pg.click('#ind-row-1-2-1-3 .ev-btn-guide'); await pg.waitForSelector('.eg-ol li');
    const t = await txt(pg, '#eg-title'); assert(t.includes('إجراءات محددة؛ لدعم الانضباط المدرسي'), t);
    assert((await txt(pg, '.eg-code')) === '1-2-1-3');
    assert.strictEqual(await pg.$$eval('.eg-ol li', (l) => l.length), 7);
    assert.deepStrictEqual(await pg.$$eval('.eg-list', (l) => l.map((x) => x.children.length)), [2, 5]);
    assert((await txt(pg, '.eg-ol')).includes('نسبة التزام المتعلمين بالحضور: 75% فأعلى'));
    assert.strictEqual(await pg.$('.eg-src, .eg-credit, .eg-link'), null, 'reference section must not exist');
    assert(await pg.$eval('.eg-overlay', (e) => !e.hidden) && (await txt(pg, '.eg-note')).includes('مرجعية للاسترشاد'));
  });
  await check('opening/closing leaves the indicator open and the upload controls untouched', async () => {
    assert(await pg.evaluate(() => document.getElementById('ind-row-1-2-1-3').classList.contains('open')));
    assert(await pg.$('#ind-row-1-2-1-3 .ev-btn-upload') && await pg.$('#ind-row-1-2-1-3 .evidence-drop-zone'));
  });
  await check('next/previous navigation shows the right other indicator without overlapping data', async () => {
    await pg.click('[data-eg=go]:has-text("التالي")'); await pg.waitForFunction(() => (document.getElementById('eg-title')||{textContent:''}).textContent.includes('أنشطة تربوية داعمة'));
    assert.strictEqual((await txt(pg, '.eg-code')), '1-2-1-4'); assert.strictEqual(await pg.$$eval('.eg-ol li', (l) => l.length), 7);
    assert((await txt(pg, '.eg-ol')).includes('توافر خطة لتعزيز السلوك الإيجابي'));
    await pg.click('[data-eg=go]:has-text("السابق")'); await pg.waitForFunction(() => (document.querySelector('.eg-code') || {}).textContent === '1-2-1-3');
  });
  await check('Escape closes it and returns focus to the same button', async () => {
    await pg.keyboard.press('Escape'); await pg.waitForTimeout(150);
    assert(await pg.$eval('#eg-overlay', (e) => e.hidden)); assert(await pg.evaluate(() => document.activeElement.dataset.code === '1-2-1-3'));
    assert.strictEqual(await pg.evaluate(() => document.body.style.overflow), '');
  });
  await check('the close button and backdrop click close it; page state is unchanged', async () => {
    await pg.click('#ind-row-1-2-1-3 .ev-btn-guide'); await pg.waitForSelector('.eg-ol li'); await pg.click('.eg-foot [data-eg=close]'); assert(await pg.$eval('#eg-overlay', (e) => e.hidden));
    await pg.click('#ind-row-1-2-1-3 .ev-btn-guide'); await pg.waitForSelector('.eg-ol li'); await pg.mouse.click(5, 5); assert(await pg.$eval('#eg-overlay', (e) => e.hidden));
    assert(await pg.evaluate(() => document.getElementById('ind-row-1-2-1-3').classList.contains('open')));
  });
  await check('opening one guide after another never mixes data (rapid sequence)', async () => {
    await pg.evaluate(() => { EvidenceGuide.open('1-2-1-3'); EvidenceGuide.open('1-3-1-1'); EvidenceGuide.open('1-2-1-2'); });
    await pg.waitForFunction(() => document.querySelector('.eg-code') && document.querySelector('.eg-code').textContent === '1-2-1-2'); await pg.waitForTimeout(400);
    assert.strictEqual(await txt(pg, '.eg-code'), '1-2-1-2'); assert((await txt(pg, '#eg-title')).includes('تطبق المدرسة قيم مهنة التعليم'));
    await pg.keyboard.press('Escape');
  });
  await check('no reference section: no source title, no «فتح صفحة المرجع الأصلية» link, no «عن هذا المرجع», no producer/author/scope/sources; the viewer is not reachable from the dialog', async () => {
    await pg.click('#ind-row-1-2-1-3 .ev-btn-guide'); await pg.waitForSelector('.eg-ol li');
    const all = await pg.$eval('#eg-overlay', (e) => e.innerText + ' ' + e.innerHTML);
    assert(!LEAK.test(all), 'leak: ' + (all.match(LEAK) || [])[0]);
    assert.strictEqual(await pg.$('[data-eg=pdf], .eg-src, .eg-credit, .eg-link, details'), null);
    assert((await txt(pg, '.eg-foot')).includes('المؤشر التالي') && (await txt(pg, '.eg-foot')).includes('المؤشر السابق'), 'navigation must stay');
    assert(!(await pg.evaluate(() => typeof Viewer.openGuide)).includes('function'));
    // no empty gap where the section was: the last card is followed directly by the footer
    const gap = await pg.evaluate(() => { const b = document.querySelector('.eg-body'), l = b.lastElementChild; return b.getBoundingClientRect().bottom - l.getBoundingClientRect().bottom; });
    assert(gap < 40, 'gap=' + gap);
    await pg.keyboard.press('Escape');
  });
  await check('an indicator the guide does not cover (private-only 1-4-1-1) → clear «غير متاح» message, no data', async () => {
    await pg.evaluate(() => { showDomain(1); __os('1-4'); __oi('1-4-1-1'); });
    assert.strictEqual(await pg.getAttribute('#ind-row-1-4-1-1 .ev-btn-guide', 'data-egs'), 'none');
    await pg.click('#ind-row-1-4-1-1 .ev-btn-guide'); await pg.waitForSelector('.eg-state h3');
    assert((await txt(pg, '.eg-state h3')).includes('غير متاح')); assert(!(await pg.$('.eg-ol'))); await pg.keyboard.press('Escape');
  });
  await check('if the guide API fails, a friendly message with retry appears (no raw error, no blank window)', async () => {
    await pg.route('**/api/evidence-guide/1-2-1-1', (r) => r.abort());
    await pg.evaluate(() => { showDomain(1); __os('1-2'); __oi('1-2-1-1'); }); await pg.click('#ind-row-1-2-1-1 .ev-btn-guide'); await pg.waitForSelector('.eg-state h3');
    assert((await txt(pg, '.eg-state')).includes('تعذر تحميل بيانات الدليل')); assert(await pg.$('[data-eg=retry]'));
    await pg.unroute('**/api/evidence-guide/1-2-1-1'); await pg.click('[data-eg=retry]'); await pg.waitForSelector('.eg-ol li'); await pg.keyboard.press('Escape');
  });
  await check('uploaded evidence: upload via the real control → listed → preview opens → delete; guide untouched', async () => {
    await pg.evaluate(() => { showDomain(1); __os('1-1'); __oi('1-1-1-1'); }); await pg.waitForTimeout(400);
    await pg.setInputFiles('#ind-row-1-1-1-1 .ev-btn-upload input[type=file]', { name: 'شاهد.txt', mimeType: 'text/plain', buffer: Buffer.from('محتوى الشاهد') });
    await pg.waitForSelector('#ev-body-1-1-1-1 .file-card, #ev-body-1-1-1-1 [class*=file]'); await pg.waitForTimeout(600);
    assert((await pg.textContent('#ev-body-1-1-1-1')).includes('شاهد.txt'));
    assert(!(await pg.textContent('#ev-body-1-1-1-1')).includes('guide'));
    assert.strictEqual((await J('/api/files/1-1-1-1')).body.files.length, 1);
  });
  await check('EVERY guide indicator (all 49): the dialog shows exactly the extracted evidences / documents / records, in order, with source page', async () => {
    const G = (await J('/api/evidence-guide')).body.indicators; const bad = [];
    for (const code of Object.keys(G)) {
      const full = (await J('/api/evidence-guide/' + code)).body;
      await pg.evaluate((c) => EvidenceGuide.open(c), code);
      await pg.waitForFunction((c) => { const e = document.querySelector('.eg-code'); return e && e.textContent === c && document.querySelector('.eg-ol li'); }, code, { timeout: 15000 });
      const got = await pg.evaluate(() => ({ ev: [...document.querySelectorAll('.eg-ol li')].map((l) => l.textContent.trim()), cards: [...document.querySelectorAll('.eg-cols .eg-card')].map((c) => [...c.querySelectorAll('li')].map((l) => l.textContent.trim())), all: document.getElementById('eg-overlay').innerText + ' ' + document.getElementById('eg-overlay').innerHTML }));
      const ok = JSON.stringify(got.ev) === JSON.stringify(full.evidences.map((e) => e.text)) && JSON.stringify(got.cards[0]) === JSON.stringify(full.documents) && JSON.stringify(got.cards[1]) === JSON.stringify(full.records) && !LEAK.test(got.all) && !/غير متاح|يحتاج/.test(await pg.textContent('#eg-title'));
      if (!ok) bad.push(code);
    }
    await pg.keyboard.press('Escape');
    assert.deepStrictEqual(bad, [], 'indicators whose dialog differs from the extracted data');
  });

  await check('no uncaught page errors / console errors during the whole run', async () => { /* إلغاء رسم pdf.js عند إغلاق العارض أثناء الرسم سلوك معروف من المكتبة وليس من ميزات هذه المهمة */ assert.deepStrictEqual(pg.errs.filter((m) => !/RenderingCancelledException|net::ERR_FAILED|\[EvidenceGuide\] failed TypeError: Failed to fetch/.test(m)), []); });
  await pg.close();

  console.log('UI — structure families');
  await post('/api/school', { school_type: 'ec' });
  const pe = await newPage(); await load(pe);
  await check('early-childhood: 1-1-1-1 («مكتملة العناصر») is linked and shows all 7 evidences; every button status is valid; no result when the report was analysed for another family', async () => {
    const st = await pe.$$eval('.ev-btn-guide', (b) => b.map((x) => x.dataset.egs));
    assert(st.every((s) => ['confirmed', 'review', 'mismatch', 'none'].includes(s))); assert(st.filter((s) => s === 'confirmed').length >= 25, 'confirmed=' + st.filter((s) => s === 'confirmed').length);
    assert.strictEqual(await pe.getAttribute('#ind-row-1-1-1-1 .ev-btn-guide', 'data-egs'), 'confirmed');
    await pe.evaluate(() => { showDomain(1); __os('1-1'); __oi('1-1-1-1'); }); await pe.click('#ind-row-1-1-1-1 .ev-btn-guide'); await pe.waitForSelector('.eg-ol li');
    assert.strictEqual(await pe.$$eval('.eg-ol li', (l) => l.length), 7); assert((await txt(pe, '#eg-title')).includes('مكتملة العناصر')); assert((await txt(pe, '.eg-same')).includes('شاملة')); assert(!(await txt(pe, '.eg-panel')).includes('يحتاج إلى مراجعة'));
    await pe.keyboard.press('Escape');
    await pe.evaluate(() => { showDomain(1); }); const t = await txt(pe, '.domain-view.active .domain-view-banner .pt'); assert(t.includes('لا توجد نتيجة متاحة'), t);
  });
  await check('early-childhood: a colliding code is NOT linked (shows the review/unavailable message)', async () => {
    await pe.evaluate(() => { showDomain(3); }); const code = '3-1-1-4';
    await pe.evaluate((c) => { const std = document.querySelector('#ind-row-' + c).closest('.std-card').id.replace('std-card-', ''); __os(std); __oi(c); }, code);
    await pe.click(`#ind-row-${code} .ev-btn-guide`); await pe.waitForSelector('.eg-state h3'); assert(!(await pe.$('.eg-ol'))); assert((await txt(pe, '.eg-state h3')).match(/يحتاج إلى مراجعة|غير متاح/));
    await pe.keyboard.press('Escape');
  });
  await pe.close();
  // كل المؤشرات في كل أنواع المدارس (حكومي/أهلي/طفولة مبكرة/تربية خاصة): أي حالة (مؤكد/مراجعة/غير متاح) لا تكشف المرجع
  for (const t of ['gov', 'private', 'ec', 'se']) {
    await check('no reference info in ANY indicator dialog for school type «' + t + '» (confirmed / review / unavailable states)', async () => {
      await post('/api/school', { school_type: t });
      const pl = await newPage(); await load(pl);
      const codes = await pl.$$eval('.ev-btn-guide', (b) => b.map((x) => x.dataset.code)); assert(codes.length >= 49, t + ' buttons=' + codes.length);
      const seenStates = new Set(); const leaks = [];
      for (const code of codes) {
        await pl.evaluate((c) => EvidenceGuide.open(c), code);
        await pl.waitForFunction((c) => { const code = document.querySelector('.eg-code'); return (code && code.textContent === c) || document.querySelector('.eg-state h3'); }, code, { timeout: 15000 });
        await pl.waitForTimeout(20);
        const r = await pl.evaluate(() => { const o = document.getElementById('eg-overlay'); return { all: o.innerText + ' ' + o.innerHTML, full: !!o.querySelector('.eg-code'), pdf: !!o.querySelector('[data-eg=pdf], .eg-src, .eg-credit, .eg-link'), nav: o.querySelector('.eg-foot') && o.querySelector('.eg-nav') ? true : null }; });
        seenStates.add(r.full ? 'full' : 'state');
        if (LEAK.test(r.all) || r.pdf) leaks.push(code + ':' + ((r.all.match(LEAK) || ['element'])[0]));
        if (r.full) assert(r.nav, code + ' navigation missing');
      }
      await pl.keyboard.press('Escape'); await pl.close();
      assert.deepStrictEqual(leaks, [], 'leaks'); assert(seenStates.has('full'), 'no confirmed dialog was exercised for ' + t);
    });
  }
  await post('/api/school', { school_type: 'gov' });

  await browser.close(); server.close();
  console.log(`\nui-targets-guide: ${pass} passed, ${failN} failed`);
  setTimeout(() => process.exit(failN ? 1 : 0), 100);
})().catch((e) => { console.error(e); process.exit(1); });
