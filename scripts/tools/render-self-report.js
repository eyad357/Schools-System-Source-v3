'use strict';
/**
 * يولّد «التقرير التحليلي» PDF فعليًا (HTML → طباعة Chromium بخيارات Electron نفسها) ويحلل صفحاته:
 *   node scripts/tools/render-self-report.js <outDir> [variant] [png]   (variant: base | allhigh | low | gov | missing)
 * يطبع JSON: عدد الصفحات، وصفحة كل خطة مؤشر، والمؤشرات التي امتدت خطتها على أكثر من صفحة. أداة اختبار فقط.
 */
const path = require('path'), fs = require('fs'), { spawnSync } = require('child_process');
const HTML = require('../../app/js/report-html.js');
const { PRINT_OPTIONS } = require('../../electron/utils/pdfOptions');
const clone = (x) => JSON.parse(JSON.stringify(x));
function variantFx(v) {
  const fx = clone(require('../fixtures/model-full.json'));
  const M = fx.model;
  const set = (i, val) => { i.value = val; i.status = val == null ? null : val >= 90 ? 'excellent' : val >= 75 ? 'progress' : val >= 50 ? 'launch' : 'prep'; };
  if (v === 'allhigh') M.inds.forEach((i) => set(i, 100));
  if (v === 'low') M.inds.forEach((i, k) => set(i, 20 + (k % 5) * 10));
  if (v === 'missing') M.inds.forEach((i, k) => { if (k % 7 === 0) set(i, null); });
  if (v === 'gov') { M.schoolType = 'gov'; fx.resp.currentSchoolType = 'gov'; M.inds = M.inds.filter((i) => !i.priv); }
  return fx;
}
(async () => {
  const out = process.argv[2], variant = process.argv[3] || 'base'; fs.mkdirSync(out, { recursive: true });
  const fx = variantFx(variant);
  const SR = require('../../app/js/report-docx.js');
  const plansMode = process.env.PLANS === '1';
  const b = HTML.build({ model: fx.model, resp: fx.resp, school: fx.school, schoolName: fx.schoolName, images: {}, guide: {}, targets: null, now: '2026-10-13T00:00:00Z' }, plansMode ? { maker: SR.makePlans } : undefined);
  fs.writeFileSync(path.join(out, 'report.html'), b.html);
  let pw = null; for (const c of ['playwright', '/opt/npm-tools/node_modules/playwright']) { try { pw = require(c); break; } catch (_) { /* next */ } }
  const br = await pw.chromium.launch(); const pg = await br.newPage(); await pg.setContent(b.html, { waitUntil: 'load' }); await pg.evaluate(() => document.fonts && document.fonts.ready);
  const buf = await pg.pdf({ preferCSSPageSize: PRINT_OPTIONS.preferCSSPageSize, printBackground: PRINT_OPTIONS.printBackground, tagged: PRINT_OPTIONS.generateTaggedPDF }); await br.close();
  const pdf = path.join(out, 'report.pdf'); fs.writeFileSync(pdf, buf);
  const info = spawnSync('pdfinfo', [pdf], { encoding: 'utf8' }).stdout; const pages = +(/Pages:\s+(\d+)/.exec(info) || [])[1];
  const planPages = {}, formPages = [], blank = [], overflow = [];
  for (let p = 1; p <= pages; p++) {
    const t = spawnSync('pdftotext', ['-f', String(p), '-l', String(p), pdf, '-'], { encoding: 'utf8' }).stdout.replace(/[\u200e\u200f\u202a-\u202e]/g, '');
    if (t.replace(/\s+/g, '').length < 140) blank.push(p);
    if (t.includes('قياس نتائج المبادرات والبرامج')) formPages.push(p);
    [...t.matchAll(/المؤشر\s*:\s*(\d-\d-\d-\d)/g)].forEach((x) => { const c = x[1].split('-').reverse().join('-'); (planPages[c] = planPages[c] || []).push(p); });
  }
  // صفحة خطة تتجاوز صفحة واحدة: صفحة بعد صفحة النموذج لا تحمل ترويسة خطة جديدة ولا عنوان قسم (تُعدّ فائضًا)
  const consecutive = formPages.every((p, k) => k === 0 || p - formPages[k - 1] === 1);
  if (process.argv[4] === 'png') spawnSync('pdftoppm', ['-r', '60', '-png', pdf, path.join(out, 'pg')]);
  fs.writeFileSync(path.join(out, 'summary.json'), JSON.stringify({ variant, pages, unknown: b.unknown, planPages, formPages, blank }, null, 1));
  console.log(JSON.stringify({ variant, pages, unknown: b.unknown, planForms: formPages.length, firstPlanPage: formPages[0], lastPlanPage: formPages[formPages.length - 1], consecutive, blankPages: blank }));
})().catch((e) => { console.error(e); process.exit(1); });
