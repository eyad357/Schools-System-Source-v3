'use strict';
/** أداة اختبار: يبني العرض القيادي من نموذج ثابت (أو متغير منه) ثم يحوله PDF/PNG بـ LibreOffice للفحص البصري.
 *   node scripts/tools/render-lead-deck.js <outDir> [base|allhigh|low|gov|missing] [png] */
const fs = require('fs'), path = require('path'), { spawnSync } = require('child_process');
const PptxGenJS = require('pptxgenjs'); const X = require('../../app/js/analysis-export.js');
const clone = (x) => JSON.parse(JSON.stringify(x));
function variantFx(v) {
  const fx = clone(require('../fixtures/model-full.json')); const M = fx.model;
  const set = (i, val) => { i.value = val; i.status = val == null ? null : val >= 90 ? 'excellent' : val >= 75 ? 'progress' : val >= 50 ? 'launch' : 'prep'; };
  if (v === 'allhigh') M.inds.forEach((i) => set(i, 100));
  if (v === 'low') M.inds.forEach((i, k) => set(i, 20 + (k % 5) * 10));
  if (v === 'missing') M.inds.forEach((i, k) => { if (k % 7 === 0) set(i, null); });
  if (v === 'gov') { M.schoolType = 'gov'; fx.resp.currentSchoolType = 'gov'; M.inds = M.inds.filter((i) => !i.priv); }
  return fx;
}
(async () => {
  const out = process.argv[2], v = process.argv[3] || 'base'; fs.mkdirSync(out, { recursive: true });
  const fx = variantFx(v);
  const pptx = X.make(PptxGenJS, { model: fx.model, resp: fx.resp, school: fx.school, schoolName: fx.schoolName, images: {}, targets: null });
  const file = path.join(out, 'deck.pptx'); fs.writeFileSync(file, await pptx.write({ outputType: 'nodebuffer' }));
  const r = spawnSync('soffice', ['--headless', '--convert-to', 'pdf', '--outdir', out, file], { encoding: 'utf8', timeout: 170000 });
  const info = spawnSync('pdfinfo', [path.join(out, 'deck.pdf')], { encoding: 'utf8' }).stdout;
  if (process.argv[4] === 'png') spawnSync('pdftoppm', ['-r', '45', '-png', path.join(out, 'deck.pdf'), path.join(out, 's')]);
  console.log(JSON.stringify({ variant: v, pages: +(/Pages:\s+(\d+)/.exec(info) || [])[1], status: r.status }));
})().catch((e) => { console.error(e); process.exit(1); });
