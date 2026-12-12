'use strict';
/** يولّد عيّنات حقيقية من كل مُخرِج Office في البرنامج (DOCX تقرير ذاتي، DOCX نافس، PPTX عرض قيادي) في مجلد مؤقت. أداة اختبار فقط.
 *   node scripts/tools/gen-export-samples.js <outDir> */
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..', '..');
const out = process.argv[2]; fs.mkdirSync(out, { recursive: true });
const ctx = { console, TextEncoder, TextDecoder, setTimeout, clearTimeout, URL, Buffer, atob, btoa }; ctx.self = ctx; ctx.window = ctx; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'app/js/vendor/docx.bundle.js'), 'utf8') + ';this.docx=docx;', ctx);
const docx = ctx.docx; const PptxGenJS = require('pptxgenjs'); const JSZip = require('jszip'); const DF = require('../../app/js/office-finalize.js'); const FIN = process.env.NO_FINALIZE ? null : DF;
const SER = require('../../app/js/report-docx.js'), AX = require('../../app/js/analysis-export.js');
const E = require('../../app/js/nafs-extract.js'), NA = require('../../app/js/nafs-analysis.js');
const FX = (n) => JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/fixtures', n + '.json'), 'utf8'));
// PNG صغير صالح (لاختبار تضمين الصور)
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFklEQVR4nGP8z8Dwn4EIwDiqkL4KAcT9GO0U4BxoAAAAAElFTkSuQmCC', 'base64');
(async () => {
  const fx = FX('model-full');
  const input = { model: fx.model, resp: fx.resp, school: fx.school, schoolName: fx.schoolName, images: {}, guide: {}, targets: null, now: '2026-10-10T10:00:00Z' };
  const wr = async (n, doc) => { let b = await docx.Packer.toBuffer(doc); if (FIN) b = Buffer.from(await FIN.finalize(JSZip, b)); fs.writeFileSync(path.join(out, n), b); };
  await wr('self-report.docx', SER.make(docx, input).document);
  const NR = require('../../app/js/nafs-report.js');
  const A = NA.build({ card: E.parseCard(JSON.parse(JSON.stringify(require('../fixtures/nafs/card.items.json')))), ref: null, cross: null, reviews: {}, proposed: {}, importance: {}, followups: {}, initiatives: {} });
  const ci = [{ title: 'رسم تجريبي', data: vm.runInContext('Uint8Array', ctx).from(PNG), width: 400, height: 240 }];
  await wr('nafs-report.docx', NR.make(docx, { A, now: '2026-10-13T00:00:00Z', chartImages: ci }).document);
  const buf = await AX.make(PptxGenJS, input).write({ outputType: 'nodebuffer' }); fs.writeFileSync(path.join(out, 'lead-deck.pptx'), FIN ? Buffer.from(await FIN.finalizePptx(JSZip, buf)) : buf);
  console.log('OK', fs.readdirSync(out).join(' '));
})().catch((e) => { console.error(e); process.exit(1); });
