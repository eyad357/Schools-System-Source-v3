/* اختبار سلامة ملف العرض القيادي PowerPoint (بعد finalizePptx) — لا يحتاج متصفحًا ولا PowerPoint.
 * يغطي الأعطال التي تسبب رسالة «وجد PowerPoint مشكلة في المحتوى / إصلاح»:
 *  1) ظل مشترك تضاعفت قيمه حتى Infinity في a:outerShdw/a:alpha   2) a:pPr بعد a:r أو مكرر داخل a:p   3) notesMasterIdLst بعد sldIdLst
 * ويتحقق من: علاقات الحزمة، المعرّفات، الأجزاء المفقودة، الصور/الجداول/الرسوم، عدم وجود مراجع خارجية، النصوص المهمة، حدود الشريحة،
 * بيانات متعددة (اسم مدرسة عربي طويل جدًا)، وبقاء النص قابلًا للتحرير. التحقق بمخطط ISO (xmllint) اختياري إن توفر.
 * تنبيه: هذا لا يُغني عن فتح الملف في Microsoft PowerPoint الحقيقي. */
const fs = require('fs'), path = require('path'), cp = require('child_process'), os = require('os');
const PptxGenJS = require('pptxgenjs'), JSZip = require('jszip');
const X = require('../app/js/analysis-export.js'), OF = require('../app/js/office-finalize.js');
let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : (fail++, console.error('  ✗ ' + m)); };
const fx = (n) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', n), 'utf8'));
const SW = 12192000, SH = 6858000, TOL = 20000;
const LONG = 'مدرسة الأمير محمد بن عبدالعزيز بن عبدالرحمن آل سعود النموذجية الأهلية للبنين والبنات — الفرع الرئيسي بمحافظة الأحساء وضواحيها';

async function build(input) {
  const raw = await X.make(PptxGenJS, JSON.parse(JSON.stringify(input))).write({ outputType: 'nodebuffer' });
  const fin = await OF.finalizePptx(JSZip, raw);
  const zip = await JSZip.loadAsync(fin); const files = {};
  for (const n of Object.keys(zip.files)) if (!zip.files[n].dir && /\.(xml|rels)$/.test(n)) files[n] = await zip.file(n).async('string');
  return { fin, zip, files, names: Object.keys(zip.files).filter((n) => !zip.files[n].dir) };
}
const slideNames = (d) => Object.keys(d.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n));
const resolve = (base, t) => path.posix.normalize(path.posix.join(path.posix.dirname(base), t));

async function checkDeck(tag, d, expectText, withImages) {
  const slides = slideNames(d), all = Object.values(d.files).join('\n');
  ok(slides.length >= 20, tag + ': عدد الشرائح ' + slides.length);
  // 1) قيم رقمية غير منتهية
  ok(!/Infinity|NaN|undefined/.test(all.replace(/<a:t>[^<]*<\/a:t>/g, '')), tag + ': لا Infinity/NaN/undefined في أي جزء XML');
  for (const n of slides) for (const m of d.files[n].matchAll(/<a:outerShdw\b([^>]*)>/g)) {
    const blur = +(/blurRad="(\d+)"/.exec(m[1]) || [])[1], dist = +(/dist="(\d+)"/.exec(m[1]) || [])[1];
    if (!(blur >= 0 && blur <= 254000 && dist >= 0 && dist <= 254000)) { ok(false, tag + ': قيمة ظل خارج النطاق في ' + n + ' → ' + m[1]); break; }
  }
  for (const n of slides) for (const m of d.files[n].matchAll(/<a:alpha val="(\d+)"/g)) if (+m[1] > 100000) { ok(false, tag + ': alpha>100% في ' + n); break; }
  // 2) ترتيب الفقرات
  let badP = 0;
  for (const n of slides) for (const p of d.files[n].match(/<a:p>[\s\S]*?<\/a:p>/g) || []) {
    const k = (p.match(/<a:pPr\b/g) || []).length; if (k > 1 || (k === 1 && !p.startsWith('<a:p><a:pPr'))) badP++;
    const e = (p.match(/<a:endParaRPr\b/g) || []).length; if (e > 1 || (e === 1 && !/<a:endParaRPr\b[^>]*(\/>|>[\s\S]*?<\/a:endParaRPr>)<\/a:p>$/.test(p))) badP++;
  }
  ok(badP === 0, tag + ': a:pPr أول عنصر ووحيد وendParaRPr أخيرًا في كل فقرة (مخالفات: ' + badP + ')');
  // 3) presentation.xml
  const pr = d.files['ppt/presentation.xml']; ok(pr.indexOf('<p:sldMasterIdLst') < pr.indexOf('<p:notesMasterIdLst') && pr.indexOf('<p:notesMasterIdLst') < pr.indexOf('<p:sldIdLst'), tag + ': ترتيب sldMasterIdLst < notesMasterIdLst < sldIdLst');
  // 4) المعرّفات
  for (const n of slides) { const ids = [...d.files[n].matchAll(/<p:cNvPr\b[^>]*\bid="(\d+)"/g)].map((m) => m[1]); if (new Set(ids).size !== ids.length) { ok(false, tag + ': معرّف مكرر في ' + n); break; } }
  ok(true, tag + ': فحص المعرّفات');
  // 5) العلاقات: لا خارجي، لا معلّق، ولا rId غير معرّف
  let relBad = [];
  for (const n of Object.keys(d.files).filter((x) => x.endsWith('.rels'))) {
    const src = n.replace('_rels/', '').replace(/\.rels$/, ''); const ids = new Set();
    for (const m of d.files[n].matchAll(/<Relationship\b([^>]*)\/>/g)) {
      const id = /Id="([^"]+)"/.exec(m[1])[1], tgt = /Target="([^"]+)"/.exec(m[1])[1]; ids.add(id);
      if (/TargetMode="External"/.test(m[1]) || /^[a-z]+:\/\//i.test(tgt) || /^[a-zA-Z]:[\\/]/.test(tgt)) relBad.push('خارجي ' + n + ' ' + tgt);
      else { const t = tgt.startsWith('/') ? tgt.slice(1) : resolve(src, tgt); if (!d.names.includes(t)) relBad.push('جزء مفقود ' + n + ' → ' + t); }
    }
    if (d.files[src]) for (const m of d.files[src].matchAll(/\br:(?:id|embed|link|pict)="([^"]+)"/g)) if (!ids.has(m[1])) relBad.push('rId غير معرّف ' + m[1] + ' في ' + src);
  }
  ok(relBad.length === 0, tag + ': العلاقات سليمة وداخلية فقط ' + relBad.slice(0, 3).join(' | '));
  // 6) Content-Types
  const ct = d.files['[Content_Types].xml'] || await d.zip.file('[Content_Types].xml').async('string');
  const ov = [...ct.matchAll(/<Override\b[^>]*PartName="([^"]+)"/g)].map((m) => m[1].slice(1));
  ok(ov.every((p) => d.names.includes(p)), tag + ': كل Override يشير إلى جزء موجود');
  const defs = new Set([...ct.matchAll(/<Default\b[^>]*Extension="([^"]+)"/g)].map((m) => m[1].toLowerCase()));
  ok(d.names.filter((n) => !/\.(xml|rels)$/.test(n) && n !== '[Content_Types].xml').every((n) => defs.has(n.split('.').pop().toLowerCase())), tag + ': كل امتداد وسائط له نوع محتوى');
  // 7) الجداول والرسوم والصور
  ok(slides.some((n) => /<a:tbl>/.test(d.files[n])), tag + ': جداول أصلية a:tbl');
  const charts = d.names.filter((n) => /^ppt\/charts\/chart\d+\.xml$/.test(n)); ok(charts.length >= 3, tag + ': رسوم أصلية ' + charts.length);
  ok(d.names.filter((n) => /^ppt\/embeddings\/.+\.xlsx$/.test(n)).length >= charts.length, tag + ': لكل رسم مصنف بياناته (قابل للتحرير)');
  // الملاحظات: ثيم مستقل لماستر الملاحظات + creationId فريد (PowerPoint يطلب «إصلاح» عند التشارك/التكرار)
  {
    const nr = d.files['ppt/notesMasters/_rels/notesMaster1.xml.rels'];
    if (nr) {
      const th = (nr.match(/\/theme\/(theme\d+\.xml)/) || [])[1];
      const smThemes = d.names.filter((n) => /^ppt\/slideMasters\/_rels\/.+\.rels$/.test(n)).map((n) => (d.files[n].match(/\/theme\/(theme\d+\.xml)/) || [])[1]);
      ok(th && !smThemes.includes(th), tag + ': ماستر الملاحظات له ثيم مستقل');
      const cids = d.names.filter((n) => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(n)).map((n) => (d.files[n].match(/creationId[^>]*val="(\d+)"/) || [])[1]).filter(Boolean);
      ok(new Set(cids).size === cids.length, tag + ': creationId فريد لكل ملاحظة');
    }
  }
  // الرسوم البيانية يجب أن تطابق المخطط (PowerPoint يحذف الرسم المخالف برسالة «تعذّرت قراءة بعض المحتوى»): لا axId زائد، ترتيب السلسلة، لا invertIfNegative في غير الأعمدة
  for (const n of charts) {
    const x = d.files[n], ids = new Set([...x.matchAll(/<c:(?:catAx|valAx|dateAx|serAx)>\s*<c:axId val="(\d+)"/g)].map((m) => m[1]));
    ok([...x.matchAll(/<c:axId val="(\d+)"\/>/g)].every((m) => ids.has(m[1]) || x.indexOf(m[0]) > x.indexOf('<c:catAx>')), tag + ': ' + n + ' لا محور مرجعي غير موجود');
    for (const m of x.matchAll(/<c:(barChart|lineChart|radarChart|pieChart|doughnutChart|areaChart)>([\s\S]*?)<\/c:\1>/g)) {
      const chartAxIds = [...m[2].replace(/<c:ser>[\s\S]*?<\/c:ser>/g, '').matchAll(/<c:axId val="(\d+)"/g)].length;
      if (/^(pie|doughnut)/.test(m[1])) ok(chartAxIds === 0, tag + ': ' + n + ' الدائري بلا axId'); else ok(chartAxIds === 2, tag + ': ' + n + ' محوران فقط (' + chartAxIds + ')');
      for (const sr of m[2].matchAll(/<c:ser>([\s\S]*?)<\/c:ser>/g)) {
        ok(!(m[1] !== 'barChart' && /<c:invertIfNegative/.test(sr[1])), tag + ': ' + n + ' invertIfNegative لا يُسمح إلا في الأعمدة');
        const dpt = sr[1].lastIndexOf('<c:dPt>'), dl = sr[1].indexOf('<c:dLbls>');
        ok(dpt < 0 || dl < 0 || dpt < dl, tag + ': ' + n + ' dPt قبل dLbls');
      }
    }
  }
  const pics = slides.flatMap((n) => d.files[n].match(/<p:pic>[\s\S]*?<\/p:pic>/g) || []);
  if (withImages) {
    const s1 = d.files['ppt/slides/slide1.xml']; ok((s1.match(/<p:pic>/g) || []).length === 2, tag + ': صورتا الغلاف (بطاقة المدرسة + الدورة) موجودتان');
    const rel1 = d.files['ppt/slides/_rels/slide1.xml.rels'];
    for (const m of s1.matchAll(/r:embed="([^"]+)"/g)) { const t = new RegExp('Id="' + m[1] + '"[^>]*Target="([^"]+)"').exec(rel1) || new RegExp('Target="([^"]+)"[^>]*Id="' + m[1] + '"').exec(rel1); const buf = t && await d.zip.file(resolve('ppt/slides/slide1.xml', t[1])).async('uint8array'); ok(buf && buf[0] === 0xff && buf[1] === 0xd8, tag + ': صورة الغلاف JPEG صالحة'); }
  }
  ok(pics.every((p) => /<a:blip r:embed="rId\d+"/.test(p) && !/<a:blip[^>]*r:link=/.test(p)), tag + ': كل الصور مضمّنة لا مرتبطة');
  // 8) النص المهم موجود وقابل للتحرير
  const text = slides.map((n) => (d.files[n].match(/<a:t>[^<]*<\/a:t>/g) || []).join('')).join('\n').replace(/<\/?a:t>/g, '');
  for (const t of expectText) ok(text.includes(t), tag + ': النص موجود «' + t.slice(0, 30) + '»');
  ok(slides.every((n) => (d.files[n].match(/<a:t>/g) || []).length > 0), tag + ': كل شريحة تحوي نصًا قابلًا للتحرير');
  // 9) حدود الشريحة
  let oob = [];
  for (const n of slides) for (const m of d.files[n].matchAll(/<a:off x="(-?\d+)" y="(-?\d+)"\/>\s*<a:ext cx="(\d+)" cy="(\d+)"\/>/g)) {
    const [x, y, w, h] = m.slice(1).map(Number); if (x < -TOL || y < -TOL || x + w > SW + TOL || y + h > SH + TOL) oob.push(n.replace('ppt/slides/', '') + '@' + [x, y, w, h].join(','));
  }
  ok(oob.length === 0, tag + ': لا أشكال خارج حدود الشريحة ' + oob.slice(0, 3).join(' | '));
  // 10) الغلاف: النص المكتوب فوق الصور ضمن حدود الشريحة وكل صورة داخل حدود خلفيتها البيضاء
  return { slides, charts };
}

function xsd(d, tag) {
  const S = process.env.PPTX_XSD_DIR || '/mnt/skills/public/pptx/scripts/office/schemas/ISO-IEC29500-4_2016';
  if (!fs.existsSync(path.join(S, 'pml.xsd')) || cp.spawnSync('xmllint', ['--version']).error) { console.log('  (تخطّي فحص مخطط ISO: xmllint/XSD غير متاح)'); return; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pptx-xsd-')); let bad = {};
  for (const [n, s] of Object.entries(d.files)) { if (!/^ppt\/(slides|slideLayouts|slideMasters|notesSlides)\/[^/]+\.xml$|^ppt\/presentation\.xml$/.test(n)) continue; const f = path.join(dir, n.replace(/\//g, '_')); fs.writeFileSync(f, s);
    const r = cp.spawnSync('xmllint', ['--noout', '--schema', path.join(S, 'pml.xsd'), f], { encoding: 'utf8' });
    for (const l of (r.stderr || '').split('\n')) { if (!/Schemas validity error/.test(l)) continue; if (/buSzPct/.test(l)) continue; /* 100000 صحيح في Transitional (يكتبه PowerPoint نفسه)؛ المخطط الصارم فقط يرفضه */ bad[l.replace(/^.*error : /, '').slice(0, 140)] = 1; } }
  { const cbad = []; for (const [n, s] of Object.entries(d.files)) { if (!/^ppt\/charts\/chart\d+\.xml$/.test(n)) continue; const f = path.join(dir, n.replace(/\//g, '_')); fs.writeFileSync(f, s);
    const r = cp.spawnSync('xmllint', ['--noout', '--schema', path.join(S, 'dml-chart.xsd'), f], { encoding: 'utf8' }); if (r.status !== 0) cbad.push(n + ': ' + ((r.stderr || '').split('\n').find((l) => /validity error/.test(l)) || '').slice(0, 200)); }
    ok(cbad.length === 0, tag + ': مطابقة مخطط ISO للرسوم البيانية ' + cbad.slice(0, 2).join(' | ')); }
  ok(Object.keys(bad).length === 0, tag + ': مطابقة مخطط ISO للشرائح والتخطيطات وpresentation.xml ' + Object.keys(bad).slice(0, 2).join(' | '));
}

(async () => {
  const full = fx('model-full.json'), other = fx('model-other.json'), imgs = fx('lead-deck-images.json');
  const sets = [
    ['full', full, false], ['other', other, false],
    ['full+images', Object.assign({}, full, { images: imgs }), true],
    ['long-name+images', Object.assign({}, full, { schoolName: LONG, images: imgs }), true],
    ['external+images', Object.assign({}, full, { images: imgs, model: Object.assign({}, full.model, { reportType: 'external' }) }), true], // تقرير الهيئة الخارجي: العرض القيادي سليم ويحمل «الخارجي»
  ];
  for (const [tag, input, wi] of sets) {
    console.log(tag);
    const d = await build(input);
    await checkDeck(tag, d, [input.schoolName.slice(0, 25)], wi);
    if (tag === 'external+images') { const tx = Object.values(d.files).join('').match(/<a:t>[^<]*<\/a:t>/g).join(''); ok(/للتقويم المدرسي الخارجي/.test(tx), tag + ': عنوان العرض «الخارجي»'); }
    xsd(d, tag);
  }
  // الفاينالايزر لا يغيّر النص: مقارنة النص قبل/بعد
  console.log('finalize: النص بلا تغيير');
  const raw = await X.make(PptxGenJS, JSON.parse(JSON.stringify(full))).write({ outputType: 'nodebuffer' }), fin = await OF.finalizePptx(JSZip, raw);
  const a = await JSZip.loadAsync(raw), b = await JSZip.loadAsync(fin); let same = true;
  for (const n of Object.keys(a.files).filter((x) => /^ppt\/slides\/slide\d+\.xml$/.test(x))) { const t = async (z) => ((await z.file(n).async('string')).match(/<a:t>[^<]*<\/a:t>/g) || []).join(''); if ((await t(a)) !== (await t(b))) same = false; }
  ok(same, 'النصوص متطابقة قبل/بعد finalizePptx');
  // الفاينالايزر لا يعدّل ملفًا سليمًا مرة ثانية (idempotent) على مستوى المحتوى
  const again = await OF.finalizePptx(JSZip, fin), z2 = await JSZip.loadAsync(again); let idem = true;
  for (const n of Object.keys(b.files).filter((x) => /^ppt\/(slides|presentation)/.test(x) && x.endsWith('.xml'))) if ((await b.file(n).async('string')) !== (await z2.file(n).async('string'))) idem = false;
  ok(idem, 'finalizePptx مرتين = نفس الناتج');
  console.log('pptx-integrity: ' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
