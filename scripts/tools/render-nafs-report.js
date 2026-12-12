'use strict';
/**
 * يولّد تقرير نافس (HTML → PDF بطباعة Chromium بالخيارات نفسها المستخدمة في Electron) ويحوّل الصفحات إلى PNG للفحص البصري.
 *   node scripts/tools/render-nafs-report.js <outDir> [variant]   (variant: base | cut | long | none)
 * أداة تطوير/اختبار فقط؛ لا تكتب داخل المشروع.
 */
const path = require('path');
const fs = require('fs');
const { spawnSync } = require('child_process');
const E = require('../../app/js/nafs-extract.js'), NA = require('../../app/js/nafs-analysis.js');
const H = require(process.env.NAFS_HTML || '../../app/js/nafs-report-html.js');
const { PRINT_OPTIONS } = require('../../electron/utils/pdfOptions');
const card = require('../fixtures/nafs/card.items.json');
const clone = (x) => JSON.parse(JSON.stringify(x));
const mk = (res) => NA.build({ card: res, ref: null, cross: null, reviews: {}, proposed: {}, importance: {}, followups: {}, initiatives: {} });
function variantRes(v) {
  const res = E.parseCard(clone(card));
  if (v === 'long') { // أسماء عربية طويلة للمجالات الفرعية
    Object.values(res.subjects || {}).forEach((s) => { if (s && s.subs) { const n = {}; Object.keys(s.subs).forEach((k) => { n[k + ' ومهارات التفكير التحليلي والاستنتاج من النصوص المتنوعة والمقارنة بين المصادر'] = s.subs[k]; }); s.subs = n; } });
  }
  return res;
}
(async () => {
  const out = process.argv[2], variant = process.argv[3] || 'base'; fs.mkdirSync(out, { recursive: true });
  const A = mk(variantRes(variant));
  const b = H.build({ A, now: '2026-10-13T00:00:00Z' });
  fs.writeFileSync(path.join(out, 'report.html'), b.html);
  let pw = null; for (const c of ['playwright', '/opt/npm-tools/node_modules/playwright']) { try { pw = require(c); break; } catch (_) { /* next */ } }
  const br = await pw.chromium.launch(); const pg = await br.newPage(); await pg.setContent(b.html, { waitUntil: 'load' }); await pg.evaluate(() => document.fonts && document.fonts.ready);
  const buf = await pg.pdf({ preferCSSPageSize: PRINT_OPTIONS.preferCSSPageSize, printBackground: PRINT_OPTIONS.printBackground, tagged: PRINT_OPTIONS.generateTaggedPDF }); await br.close();
  fs.writeFileSync(path.join(out, 'report.pdf'), buf);
  const r = spawnSync('pdftoppm', ['-r', '70', '-png', path.join(out, 'report.pdf'), path.join(out, 'pg')], { encoding: 'utf8' });
  console.log('OK', out, 'pages:', fs.readdirSync(out).filter((f) => /^pg.*png$/.test(f)).length, r.status === 0 ? '' : r.stderr);
})().catch((e) => { console.error(e); process.exit(1); });
