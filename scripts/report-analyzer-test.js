'use strict';
/**
 * Regression test for app/js/report-analyzer.js.
 *
 *   pdftoppm -r 200 -png sample-report.pdf /tmp/rpt/p
 *   npm i --no-save pngjs
 *   REPORT_PAGES_DIR=/tmp/rpt node scripts/report-analyzer-test.js
 *
 * Without REPORT_PAGES_DIR only the pixel-free checks run (the sample PDF is
 * a real school's report and is intentionally not committed).
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const A = require('../app/js/report-analyzer.js');
const G = require('../app/js/report-glyphs.js');
const truth = require('./fixtures/report-sample-truth.json');

let pass = 0, fail = 0;
function check(name, fn) { try { fn(); pass++; console.log('  ✔', name); } catch (e) { fail++; console.log('  ✘', name, '→', e.message); } }

console.log('report analyzer');
check('status thresholds follow the report legend (90/75/50)', () => {
  const t = [[100, 'excellent'], [90, 'excellent'], [89.99, 'progress'], [75, 'progress'], [74.99, 'launch'], [50, 'launch'], [49.99, 'prep'], [0, 'prep']];
  t.forEach(([v, s]) => assert.strictEqual(A.statusForValue(v), s, v));
  assert.deepStrictEqual(Object.values(A.STATUS).map((s) => s.ar).sort(), ['التقدم', 'التميز', 'التهيئة', 'الانطلاق'].sort());
});
check('a blank / non-report document yields errors, never invented data', () => {
  const pg = [0, 1, 2].map(() => ({ width: 800, height: 1100, data: new Uint8ClampedArray(800 * 1100 * 4).fill(255) }));
  const out = A.analyze(pg, { glyphs: G });
  assert.strictEqual(out.indicators.length, 0); assert(out.issues.some((i) => i.level === 'error'));
});
check('glyph database has every digit and the % sign', () => {
  const have = new Set(G.items.map((i) => i.c));
  '0123456789%'.split('').forEach((c) => assert(have.has(c), 'missing ' + c));
});

const dir = process.env.REPORT_PAGES_DIR;
if (!dir) { console.log('  – pixel regression skipped (set REPORT_PAGES_DIR)'); }
else {
  const { PNG } = require('pngjs');
  const pages = fs.readdirSync(dir).filter((f) => /\.png$/i.test(f)).sort().map((f) => { const p = PNG.sync.read(fs.readFileSync(path.join(dir, f))); return { width: p.width, height: p.height, data: p.data }; });
  const out = A.analyze(pages, { glyphs: G });
  check('overall progress and status', () => { assert.strictEqual(out.overall.value, truth.overall.value); assert.strictEqual(out.overall.colorStatus, truth.overall.status); });
  check('4 domains: value + status', () => out.domains.forEach((d) => { const t = truth.domains[d.id]; assert.strictEqual(d.value, t.value); assert.strictEqual(d.colorStatus, t.status); }));
  check('11 standards', () => { assert.strictEqual(out.standards.length, 11); out.standards.forEach((s) => assert.strictEqual(s.value, truth.standards[s.id], s.id)); });
  check('49 indicators: code + value, no review flags', () => {
    assert.strictEqual(out.indicators.length, truth.indicators.length);
    out.indicators.forEach((r, i) => { assert.strictEqual(r.code, truth.indicators[i][0]); assert.strictEqual(r.value, truth.indicators[i][1], r.code); assert.deepStrictEqual(r.issues, [], r.code); });
  });
  check('every row\'s colour band agrees with its value', () => out.indicators.forEach((r) => assert.strictEqual(A.statusForValue(r.value), r.colorStatus, r.code)));
  check('no structural issues', () => assert.deepStrictEqual(out.issues, []));
  check('crop jobs cover every row (recommendation + cell)', () => {
    const ctx = A.makeContext({ glyphs: G });
    const jobs = pages.flatMap((p, i) => A.cropJobs(A.analyzePage(p, ctx, i)));
    assert(jobs.filter((j) => j.name.startsWith('rec-')).length === 49);
    assert(jobs.some((j) => j.name === 'cycle.jpg') && jobs.some((j) => j.name === 'school-card.jpg'));
  });
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
