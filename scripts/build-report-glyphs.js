'use strict';
/**
 * Builds app/js/report-glyphs.js (the digit template database used by
 * app/js/report-analyzer.js) from a reference report that has been
 * rasterised at 200 dpi, plus its hand-checked ground truth.
 *
 *   pdftoppm -r 200 -png sample-report.pdf /tmp/rpt/p
 *   npm i --no-save pngjs                       # dev-only, not a project dependency
 *   node scripts/build-report-glyphs.js /tmp/rpt
 *
 * Every glyph is labelled by pairing the cluster order with the truth string
 * (same left→right order the report prints), and the run aborts if a string
 * segments into a different number of glyphs than expected — so a bad
 * template can never be generated silently.
 */
const fs = require('fs');
const path = require('path');
const { PNG } = require('pngjs');
const A = require('../app/js/report-analyzer.js');
const I = A._internal;
const truth = require('./fixtures/report-sample-truth.json');

function loadPages(dir) {
  const files = fs.readdirSync(dir).filter((f) => /\.png$/i.test(f)).sort();
  return files.map((f) => { const p = PNG.sync.read(fs.readFileSync(path.join(dir, f))); return { width: p.width, height: p.height, data: p.data }; });
}
const fmt = (v) => String(v) + '%';

function main() {
  const dir = process.argv[2];
  if (!dir) { console.error('usage: node scripts/build-report-glyphs.js <dir-with-page-pngs>'); process.exit(1); }
  const pages = loadPages(dir);
  const samples = []; // {c, ft, style}
  const problems = [];

  function take(page, rect, style, expected, label) {
    const region = I.inkMask(page, rect.x0, rect.y0, rect.x1, rect.y1, style);
    const { clusters, hRef } = I.segment(region);
    const chars = expected.split('');
    // '.' and '-' are recognised by shape in the analyzer, never templated
    const learnable = [];
    clusters.forEach((c, i) => {
      const ch = chars[i];
      const w = c.x1 - c.x0 + 1, h = c.y1 - c.y0 + 1;
      if (ch === '.' || ch === '-') return;
      learnable.push({ c, ch });
    });
    if (clusters.length !== chars.length) { problems.push(`${label}: expected ${chars.length} glyphs, found ${clusters.length}`); return; }
    for (const { c, ch } of learnable) samples.push({ ch, ft: I.glyphFeature(region, c), style, label });
  }

  // Locate the same blocks the analyzer locates, then label them from truth.
  const blobs = pages.map((p) => I.classifyBlobs(p, I.statusBlobs(p)));
  const tablePages = pages.map((_, i) => i).filter((i) => blobs[i].cells.length);
  let n = 0;
  for (const pi of tablePages) {
    const page = pages[pi], W = page.width;
    for (const cell of blobs[pi].cells) {
      const [code, val] = truth.indicators[n++];
      const inner = I.inkMask(page, cell.x0 + 0.006 * W, cell.y0 + 3, cell.x1 - 0.006 * W, cell.y1 - 3, 'white');
      let a = -1, b = -1;
      for (let y = 0; y < inner.h; y++) { let s = 0; for (let x = 0; x < inner.w; x++) s += inner.m[y * inner.w + x]; if (s) { if (a < 0) a = y; b = y; } else if (a >= 0 && y - b > Math.max(3, 0.03 * (cell.y1 - cell.y0))) break; }
      take(page, { x0: cell.x0 + 0.006 * W, x1: cell.x1 - 0.006 * W, y0: cell.y0 + 3 + a - 2, y1: cell.y0 + 3 + b + 3 }, 'white', fmt(val), `cell ${code}`);
      const cellH = cell.y1 - cell.y0;
      take(page, { x0: 0.835 * W, x1: 0.945 * W, y0: cell.y0 + 0.2 * cellH, y1: cell.y1 - 0.2 * cellH }, 'dark', code, `code ${code}`);
    }
  }
  if (n !== truth.indicators.length) problems.push(`indicator rows found ${n}, truth has ${truth.indicators.length}`);

  const sumIdx = pages.findIndex((_, i) => blobs[i].pills.length && blobs[i].bars.length >= 3 && !blobs[i].cells.length);
  const stdIdx = pages.findIndex((_, i) => i !== sumIdx && blobs[i].bars.length >= 5 && !blobs[i].cells.length);
  if (sumIdx >= 0) {
    const page = pages[sumIdx], W = page.width, pill = blobs[sumIdx].pills[0];
    take(page, { x0: pill.x0 + 0.006 * W, x1: pill.x1 - 0.006 * W, y0: pill.y0 + 3, y1: pill.y1 - 3 }, 'white', fmt(truth.overall.value), 'overall');
    const rtl = blobs[sumIdx].bars.slice().sort((a, c) => c.x0 - a.x0);
    rtl.forEach((bar, i) => take(page, { x0: bar.x0 - 0.03 * W, x1: bar.x1 + 0.03 * W, y0: bar.y0 - 0.052 * W, y1: bar.y0 - 0.004 * W }, 'dark', fmt(truth.domains[i + 1].value), `domain ${i + 1}`));
  } else problems.push('summary page not found');
  if (stdIdx >= 0) {
    const page = pages[stdIdx], W = page.width;
    // reading order: domain1 (5), domain2 (2, right card), domain3 (2, left card), domain4 (2)
    const all = blobs[stdIdx].bars.slice().sort((a, c) => a.y1 - c.y1 || c.x0 - a.x0);
    const order = ['1-1', '1-2', '1-3', '1-4', '1-5', '2-1', '2-2', '3-1', '3-2', '4-1', '4-2'];
    // band 1 right→left, band 2 right card then left card (each right→left), band 3 right→left
    const b1 = all.filter((b) => Math.abs(b.y1 - all[0].y1) < 0.015 * W).sort((a, c) => c.x0 - a.x0);
    const rest = all.filter((b) => !b1.includes(b));
    const b2y = rest[0].y1;
    const b2 = rest.filter((b) => Math.abs(b.y1 - b2y) < 0.015 * W).sort((a, c) => c.x0 - a.x0);
    const b3 = rest.filter((b) => !b2.includes(b)).sort((a, c) => c.x0 - a.x0);
    const seq = [...b1, ...b2, ...b3];
    if (seq.length !== order.length) problems.push(`standards bars ${seq.length} != ${order.length}`);
    seq.forEach((bar, i) => take(page, { x0: bar.x0 - 0.03 * W, x1: bar.x1 + 0.03 * W, y0: bar.y0 - 0.052 * W, y1: bar.y0 - 0.004 * W }, 'dark', fmt(truth.standards[order[i]]), `standard ${order[i]}`));
  } else problems.push('standards page not found');

  if (problems.length) { console.error('PROBLEMS:\n' + problems.join('\n')); process.exit(2); }

  // De-duplicate near-identical exemplars per class; keep up to 14 per class.
  const byClass = {};
  for (const s of samples) (byClass[s.ch] = byClass[s.ch] || []).push(s);
  const items = [];
  const dist = (a, b) => { let d = 0; for (let i = 0; i < a.f.length; i++) { const x = a.f[i] - b.f[i]; d += x * x; } return d; };
  for (const ch of Object.keys(byClass).sort()) {
    const kept = [];
    for (const s of byClass[ch]) {
      if (kept.every((k) => dist(k.ft, s.ft) > 0.6)) kept.push(s);
      if (kept.length >= 14) break;
    }
    kept.forEach((s) => items.push({ c: ch, a: Math.round(s.ft.aspect * 1000) / 1000, f: I.packFeature(s.ft) }));
  }
  const counts = {}; items.forEach((i) => { counts[i.c] = (counts[i.c] || 0) + 1; });
  console.log('samples:', samples.length, 'kept:', items.length, JSON.stringify(counts));

  const out = `/* GENERATED by scripts/build-report-glyphs.js — do not edit by hand.
   Digit/percent template database for app/js/report-analyzer.js, learned from
   the Authority's report typeface (white-on-colour cells, dark bar labels and
   dark indicator numbers). ${items.length} exemplars, ${I.GW}x${I.GH} grid, 4-bit levels. */
(function (root) {
  var db = { w: ${I.GW}, h: ${I.GH}, items: ${JSON.stringify(items)} };
  if (typeof module === 'object' && module.exports) module.exports = db; else root.ReportGlyphs = db;
})(typeof self !== 'undefined' ? self : this);
`;
  fs.writeFileSync(path.join(__dirname, '..', 'app', 'js', 'report-glyphs.js'), out);
  console.log('wrote app/js/report-glyphs.js', (out.length / 1024).toFixed(1) + ' KB');
}
main();
