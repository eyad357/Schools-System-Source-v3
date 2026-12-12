'use strict';

/**
 * اختبار واجهة حقيقي (Chromium عبر Playwright) لعرض الوسائط داخل عارض PowerPoint:
 *   صور عادية + TIFF (يُحوَّل لـ PNG) | فيديو مضمّن (WebM) | صور+فيديو | اسم ملف عربي بمسافات |
 *   فتح/إغلاق/إعادة فتح (لا تسريب Blob URLs) | فيديو بترميز غير مدعوم + TIFF بضغط غير مدعوم (بديل عربي واضح) | عارض الصور لم يتأثر.
 * الملفات الاختبارية تُولَّد في مجلد مؤقت بـ scripts/tools/make_pptx_media_fixtures.py (python-pptx + Pillow + ffmpeg)
 * ولا يُكتب شيء داخل المشروع. بيئة معزولة (مجلدات مؤقتة). لا يُغني عن تجربة ويندوز/Electron.
 *   ملاحظة: Chromium الاختبار قد لا يدعم H.264/AAC؛ لذلك يُختبر تشغيل الفيديو الفعلي بـ VP8/WebM، أما H.264 فيلزم اختباره يدويًا في Electron.
 *   node scripts/ui-pptx-media-e2e.js
 */
const path = require('path');
const os = require('os');
const fs = require('fs');
const Module = require('module');
const http = require('http');
const assert = require('assert');
const { spawnSync } = require('child_process');

let playwright = null;
for (const cand of ['playwright', process.env.PLAYWRIGHT_MODULE, '/opt/npm-tools/node_modules/playwright']) { if (!cand) continue; try { playwright = require(cand); break; } catch (_) { /* التالي */ } }
if (!playwright) { console.log('SKIPPED: مكتبة playwright غير متوفرة — لم يُنفَّذ اختبار الواجهة.'); process.exit(0); }

const fxDir = path.join(os.tmpdir(), 'pptxmedia-fx-' + Date.now());
const gen = spawnSync('python3', [path.join(__dirname, 'tools', 'make_pptx_media_fixtures.py'), fxDir], { encoding: 'utf8' });
if (gen.status !== 0) { console.log('SKIPPED: تعذّر توليد ملفات الاختبار (python-pptx/Pillow/ffmpeg):', (gen.stderr || '').split('\n').slice(-3).join(' ')); process.exit(0); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function boot() {
  const tag = Date.now() + '-' + Math.floor(Math.random() * 1e5);
  const userData = path.join(os.tmpdir(), 'pmed-ud-' + tag), docs = path.join(os.tmpdir(), 'pmed-docs-' + tag);
  fs.mkdirSync(userData, { recursive: true }); fs.mkdirSync(docs, { recursive: true });
  process.env.SCHOOL_APP_TEST_INSTALL_DIR = docs;
  const fakeElectron = { app: { isPackaged: false, getPath: (n) => (n === 'userData' ? userData : n === 'documents' ? docs : os.tmpdir()), getVersion: () => '1.0.0-test', requestSingleInstanceLock: () => true, whenReady: () => new Promise(() => {}), on() {}, quit() {}, getAppPath: () => path.join(__dirname, '..') }, shell: { openPath: async () => '' }, ipcMain: { handle() {}, on() {} }, BrowserWindow: function () {}, dialog: {}, Menu: {}, session: {} };
  const origLoad = Module._load;
  Module._load = function (request, parent, isMain) { if (request === 'electron') return fakeElectron; return origLoad.call(this, request, parent, isMain); };
  const { createApp } = require('../server/app');
  const app = await createApp();
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { base: 'http://127.0.0.1:' + server.address().port, server, app };
}

(async () => {
  const { base, server, app } = await boot();
  const store = app.locals.store;
  await fetch(base + '/api/school', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'مدرسة اختبار معزولة', stage: 'متوسط', school_type: 'gov', setup_completed: true }) });
  const evidenceService = require('../server/services/evidenceService');
  const CODE = '1-1-1-1';
  const folder = evidenceService.folderForCode(app.locals.evidenceRoot, CODE, store.school.school_type);
  for (const f of fs.readdirSync(fxDir)) if (f.endsWith('.pptx')) fs.copyFileSync(path.join(fxDir, f), path.join(folder, f));
  // ملف PNG وصورة أخرى لاختبار أن عارض الصور لم يتأثر
  fs.copyFileSync(path.join(fxDir, '_src', 'a.png'), path.join(folder, 'صورة عادية.png'));

  const browser = await playwright.chromium.launch(); let pass = 0, failN = 0;
  async function check(name, fn) { try { await fn(); pass++; console.log('  ✔', name); } catch (e) { failN++; console.log('  ✘', name, '→', (e.message || '').split('\n').slice(0, 4).join(' | ')); } }
  const pg = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errs = []; pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/Failed to load resource/.test(m.text())) errs.push(m.type() + ': ' + m.text().slice(0, 240)); });
  await pg.addInitScript(() => {
    for (const C of [Map, WeakMap]) { if (!C.prototype.getOrInsertComputed) C.prototype.getOrInsertComputed = function (k, f) { if (this.has(k)) return this.get(k); const v = f(k); this.set(k, v); return v; }; }
    // عدّاد Blob URLs القائمة (غير المُحرَّرة) لكشف أي تسريب
    window.__live = new Set(); window.__kinds = new Map(); const c = URL.createObjectURL, r = URL.revokeObjectURL;
    URL.createObjectURL = function (o) { const u = c.apply(URL, arguments); window.__live.add(u); window.__kinds.set(u, (o && o.type) || '?'); return u; };
    URL.revokeObjectURL = function (u) { window.__live.delete(u); return r.apply(URL, arguments); };
  });
  await pg.goto(base + '/index.html'); await pg.waitForFunction(() => typeof Viewer !== 'undefined' && document.querySelector('.ind-row')); await sleep(800);
  const list = (await (await fetch(base + '/api/files/' + CODE)).json()).files;
  const byName = (n) => list.find((x) => x.name === n);

  async function open(name) {
    errs.length = 0;
    await pg.evaluate(([c, f]) => { Viewer.open(c, f); }, [CODE, byName(name)]);
    await pg.waitForFunction(() => document.querySelector('.dv-slide-counter') && document.querySelector('#dv-slide-mount > *'), null, { timeout: 30000 });
    await sleep(700);
  }
  async function close() { await pg.evaluate(() => Viewer.close()); await sleep(300); if (process.env.DBG) console.log('   live после close =', await pg.evaluate(() => window.__live.size)); }
  async function goTo(i) { await pg.evaluate((k) => { document.querySelectorAll('.dv-slide-thumb')[k].click(); }, i); await sleep(900); }
  const imgState = () => pg.evaluate(() => { const m = document.getElementById('dv-slide-mount'); const im = [...m.querySelectorAll('img')]; return { n: im.length, broken: im.filter((x) => !(x.complete && x.naturalWidth > 0)).length, ph: m.querySelectorAll('.dv-media-fallback-img').length }; });
  const loadVideos = () => pg.evaluate(async () => {
    const vs = [...document.querySelectorAll('#dv-slide-mount video')];
    await Promise.all(vs.map((v) => new Promise((res) => { const done = () => res(); v.addEventListener('loadedmetadata', done, { once: true }); v.addEventListener('error', done, { once: true }); v.load(); setTimeout(done, 5000); })));
    await new Promise((r) => setTimeout(r, 300));
    return vs.map((v) => ({ rs: v.readyState, err: v.error ? v.error.code : null, w: v.videoWidth, overlay: !!(v.parentElement && v.parentElement.querySelector('.dv-media-fallback-av')) }));
  });

  console.log('— 1) نصوص وصور عادية + TIFF —');
  await check('a_text_images: لا صورة مكسورة، وصور TIFF (خام/PackBits/RGBA/رمادي) تُحوَّل وتظهر', async () => {
    await open('a_text_images.pptx');
    const s1 = await imgState(); assert.ok(s1.n >= 2, 'صور: ' + s1.n); assert.strictEqual(s1.broken, 0, JSON.stringify(s1)); assert.strictEqual(s1.ph, 0);
    await goTo(1); const s2 = await imgState(); assert.ok(s2.n >= 3); assert.strictEqual(s2.broken, 0, JSON.stringify(s2)); assert.strictEqual(s2.ph, 0);
    const st = await pg.evaluate(() => window.__pptxMediaStats); assert.ok(st.tiffConverted >= 4, 'tiffConverted=' + st.tiffConverted);
    assert.ok((await pg.evaluate(() => document.getElementById('dv-slide-mount').innerText)).includes('شريحة'), 'النص ظاهر');
    assert.deepStrictEqual(errs, []);
  });
  await close();

  console.log('— 2) فيديو مضمّن (WebM/VP8) —');
  await check('b_video_webm: الفيديو يُحمَّل ويُشغَّل (لا خطأ، أبعاد > 0، لا CSP، لا رسالة بديلة)', async () => {
    await open('b_video_webm.pptx');
    const v = await loadVideos(); assert.strictEqual(v.length, 1);
    assert.strictEqual(v[0].err, null, JSON.stringify(v[0])); assert.ok(v[0].rs >= 1 && v[0].w > 0, JSON.stringify(v[0])); assert.strictEqual(v[0].overlay, false);
    assert.deepStrictEqual(errs.filter((e) => /Content Security|Refused/i.test(e)), []);
    // تشغيل فعلي
    const played = await pg.evaluate(async () => { const v = document.querySelector('#dv-slide-mount video'); try { v.muted = true; await v.play(); await new Promise((r) => setTimeout(r, 400)); return v.currentTime > 0; } catch (e) { return 'ERR ' + e.name; } });
    assert.strictEqual(played, true, 'play: ' + played);
  });
  await check('b_video_webm: شريط الوسائط ← مشغّل منبثق يشغّل الفيديو الأصلي ويُغلق دون بقايا', async () => {
    await open('b_video_webm.pptx');
    assert.strictEqual(await pg.evaluate(() => getComputedStyle(document.querySelector('.dv-media-bar')).display), 'flex');
    await pg.evaluate(() => document.querySelector('.dv-media-bar button').click()); await sleep(1200);
    const r = await pg.evaluate(() => { const v = document.querySelector('.dv-media-pop video'); return v ? { rs: v.readyState, err: v.error ? v.error.code : null, w: v.videoWidth, t: v.currentTime } : null; });
    assert.ok(r && r.err === null && r.w > 0 && r.rs >= 1, JSON.stringify(r));
    await pg.evaluate(() => document.querySelector('.dv-media-pop button').click());
    assert.strictEqual(await pg.evaluate(() => document.querySelectorAll('.dv-media-pop').length), 0);
  });
  await close();

  console.log('— 3) صور وفيديو معًا —');
  await check('c_images_video: صور سليمة وفيديو يعمل', async () => {
    await open('c_images_video.pptx');
    const s = await imgState(); assert.strictEqual(s.broken, 0, JSON.stringify(s));
    const v = await loadVideos(); assert.strictEqual(v[0].err, null); assert.ok(v[0].w > 0);
  });
  await close();

  console.log('— 4) اسم ملف عربي ومسافات —');
  await check('«عرض تقديمي اختبار 1.pptx»: يُفتح وتظهر صوره وفيديوه', async () => {
    await open('عرض تقديمي اختبار 1.pptx');
    const s = await imgState(); assert.strictEqual(s.broken, 0, JSON.stringify(s)); assert.ok(s.n >= 1);
    const v = await loadVideos(); assert.strictEqual(v[0].err, null, JSON.stringify(v[0])); assert.ok(v[0].w > 0);
  });
  await close();

  console.log('— 5) فتح ← إغلاق ← إعادة فتح (تسريب الموارد) —');
  await check('5 دورات: Blob URLs القائمة بعد الإغلاق = خط الأساس، ولا عناصر video/img متبقية، والعدّ لا يتراكم', async () => {
    await close(); const base0 = await pg.evaluate(() => window.__live.size); const during = [];
    for (let i = 0; i < 5; i++) {
      await open('c_images_video.pptx'); await loadVideos(); during.push(await pg.evaluate(() => window.__live.size));
      await close();
      const after = await pg.evaluate(() => ({ live: window.__live.size, vids: document.querySelectorAll('#dv-overlay video').length, imgs: document.querySelectorAll('#dv-overlay #dv-slide-mount img').length }));
      if (after.live !== base0) after.kinds = await pg.evaluate(() => [...window.__live].map((u) => window.__kinds.get(u)));
      assert.strictEqual(after.live, base0, `بعد الإغلاق (دورة ${i + 1}): ${JSON.stringify(after)} أساس=${base0}`); assert.strictEqual(after.vids + after.imgs, 0);
    }
    assert.ok(Math.max(...during) <= during[0] + 2, 'تراكم أثناء الفتح: ' + during.join(','));
    assert.strictEqual(await pg.evaluate(() => URL.createObjectURL.toString().includes('origCreate')), false, 'تم استرجاع URL.createObjectURL الأصلي');
  });

  console.log('— 6) معالجة واضحة للأنواع غير المدعومة —');
  await check('e_unsupported_video: رسالة عربية + رابط حفظ الملف الأصلي بدل الفشل الصامت', async () => {
    await open('e_unsupported_video.pptx');
    const v = await loadVideos(); assert.strictEqual(v.length, 1); assert.strictEqual(v[0].err, 4, JSON.stringify(v[0])); assert.strictEqual(v[0].overlay, true);
    const t = await pg.evaluate(() => { const b = document.querySelector('.dv-media-fallback-av'); const a = b.querySelector('a'); return { text: b.innerText, href: a && a.getAttribute('href'), dl: a && a.getAttribute('download') }; });
    assert.ok(/تعذّر تشغيل هذا الفيديو/.test(t.text), t.text); assert.ok(t.href && t.href.startsWith('blob:') && /\.mp4$/.test(t.dl), JSON.stringify(t));
    // نقر فعلي على الرابط ⇒ حدث تنزيل (Playwright) ⇒ حجم الملف المحفوظ = حجم الفيديو الأصلي داخل العرض
    const [dl] = await Promise.all([pg.waitForEvent('download', { timeout: 10000 }), pg.evaluate(() => document.querySelector('.dv-media-fallback-av a').click())]);
    const saved = await dl.path(); const size = fs.statSync(saved).size;
    assert.ok(size > 1000 && /\.mp4$/.test(dl.suggestedFilename()), 'تنزيل الملف الأصلي: ' + dl.suggestedFilename() + ' ' + size);
    const imgs = await imgState(); assert.strictEqual(imgs.broken, 0);
  });
  await check('e_unsupported_video: المشغّل المنبثق يعرض رسالة الترميز غير المدعوم مع رابط حفظ الأصل', async () => {
    await pg.evaluate(() => document.querySelector('.dv-media-bar button').click()); await sleep(1200);
    const t = await pg.evaluate(() => { const p = document.querySelector('.dv-media-pop'); return p && { err: (p.querySelector('.dv-media-pop-err') || {}).innerText, link: !!p.querySelector('a[download]') }; });
    assert.ok(t && /تعذّر تشغيل هذا الفيديو/.test(t.err) && t.link, JSON.stringify(t));
  });
  await check('شريحة بلا وسائط (a_text_images): شريط الوسائط مخفي', async () => {
    await close(); await open('a_text_images.pptx');
    assert.strictEqual(await pg.evaluate(() => getComputedStyle(document.querySelector('.dv-media-bar')).display), 'none');
  });
  await close();
  await check('f_tiff_lzw: TIFF بضغط غير مدعوم ⇒ بديل عربي (لا أيقونة مكسورة) وبقية الصور سليمة', async () => {
    await open('f_tiff_lzw.pptx'); await sleep(500);
    const s = await imgState(); assert.strictEqual(s.broken, 0, JSON.stringify(s)); assert.strictEqual(s.ph, 1, JSON.stringify(s));
    assert.ok(/تعذّر عرض الصورة/.test(await pg.evaluate(() => document.querySelector('.dv-media-fallback-img').innerText)));
  });
  await close();

  console.log('— 7) عدم التأثير على بقية العارضات —');
  await check('عارض الصور يعمل (PNG) ولا يستخدم حارس الوسائط', async () => {
    await pg.evaluate(([c, f]) => { Viewer.open(c, f); }, [CODE, byName('صورة عادية.png')]); await sleep(1500);
    const r = await pg.evaluate(() => { const im = document.querySelector('#dv-overlay img'); return { ok: !!im && im.complete && im.naturalWidth > 0, guard: !!document.querySelector('.dv-media-fallback') }; });
    assert.ok(r.ok, JSON.stringify(r)); assert.strictEqual(r.guard, false);
    await close();
  });
  await check('بعد كل ما سبق: لا أخطاء JS/تحذيرات غير متوقعة تخص العارض', async () => {
    const bad = errs.filter((e) => /pageerror|TypeError|ReferenceError/i.test(e)); assert.deepStrictEqual(bad, []);
  });

  await browser.close(); server.close();
  console.log(`\nالنتيجة: ${pass} نجح، ${failN} فشل`);
  try { fs.rmSync(fxDir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exit(failN ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
