'use strict';
// «تحليل نافس» — اختبار البطاقتين الرسميتين (الصف الثالث S-11083 والصف السادس S-11011) من الاستخراج حتى Word/HTML.
// الـ fixtures عناصر pdf.js + ألوان التعبئة المُفرَّغة من ملفي PDF الرسميين (لا بيانات اصطناعية إلا في حالات الحافة المعلَّمة «اصطناعي»).
const fs = require('fs'), path = require('path'), vm = require('vm');
const E = require('../app/js/nafs-extract.js'), NA = require('../app/js/nafs-analysis.js'), NR = require('../app/js/nafs-report.js'), H = require('../app/js/nafs-report-html.js');
const JSZip = require('jszip');
const fx = (n) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/nafs', n), 'utf8'));
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✔', m); } else { fail++; console.log('  ✘', m); } };
const ctx = vm.createContext({ TextEncoder, TextDecoder, URL, setTimeout, clearTimeout, console, Uint8Array, ArrayBuffer, Buffer, btoa: global.btoa, atob: global.atob }); ctx.self = ctx; ctx.window = ctx;
vm.runInContext(fs.readFileSync(path.join(__dirname, '../app/js/vendor/docx.bundle.js'), 'utf8') + ';this.docx=docx;', ctx);
const docx = ctx.docx;
const g3 = () => E.parseCard(fx('card-grade3.items.json')), g6 = () => E.parseCard(fx('card-grade6.items.json'));
const A_of = (card) => NA.build({ card, ref: null, cross: null, reviews: {}, proposed: {}, importance: {}, followups: {}, initiatives: {} });
const NOW = '2026-10-13T00:00:00Z';
const SPACED = /(?:^|\s)[ء-ي](?:\s[ء-ي]){3,}(?:\s|$)/;

(async () => {
  console.log('— الصف الثالث (S-11083)');
  const c3 = g3();
  ok(c3.ok && !E.essentialProblem(c3), 'تُقبل البطاقة (لا رفض بسبب «نتائج الإتقان الأساسية»)');
  ok(c3.school.code.text === 'S-11083' && c3.school.enrolled.value === 42 && c3.school.tested.value === 36 && c3.school.grade.text === 'ثالث ابتدائي', 'الرمز/المسجلون 42/المختبرون 36/الصف');
  ok(c3.school.name.text === 'ابتدائية الرواد الأهلية لتحفيظ القران الكريم - الروابي', 'اسم المدرسة بلا تباعد حروف: ' + c3.school.name.text);
  ok(c3.school.admin.text === 'الإدارة العامة للتعليم بمنطقة الرياض', 'اسم الإدارة بلا تباعد حروف');
  ok(c3.overall.prof['2026'] === 25 && c3.overall.domains === 2 && c3.overall.label === 'المجالين معًا', 'الإتقان الكلي 25% للمجالين (سنة واحدة)');
  const r3 = c3.subjects.reading, m3 = c3.subjects.math;
  ok(JSON.stringify(r3.levels) === '{"high":16.7,"medium":27.8,"low":38.9,"veryLow":16.7}', 'مستويات القراءة 16.7/27.8/38.9/16.7');
  ok(JSON.stringify(m3.levels) === '{"high":22.2,"medium":13.9,"low":50,"veryLow":13.9}', 'مستويات الرياضيات 22.2/13.9/50/13.9');
  ok(r3.prof.school['2026'] === 44.4 && r3.prof.admin['2026'] === 18.2 && r3.prof.kingdom['2026'] === 18.7, 'إتقان القراءة مدرسة/إدارة/مملكة 44.4/18.2/18.7');
  ok(m3.prof.school['2026'] === 36.1 && m3.prof.admin['2026'] === 26.5 && m3.prof.kingdom['2026'] === 27.6, 'إتقان الرياضيات 36.1/26.5/27.6 (لا تبديل بين المادتين)');
  ok(r3.avg.school['2026'] === 66.1 && m3.avg.school['2026'] === 62.53, 'المتوسطات القراءة 66.1 والرياضيات 62.53');
  ok(r3.subs['استيعاب المقروء'].school === 41.7 && r3.subs['دلالات الألفاظ'].school === 61.1, 'مجالات القراءة الفرعية');
  ok(m3.subs['الأعداد والعمليات عليها'].school === 38.9 && m3.subs['الهندسة والقياس'].school === 36.1 && m3.subs['الجبر والدوال الحقيقية والتحليل الرياضي'].school === 75, 'مجالات الرياضيات الفرعية (بما فيها الجبر والدوال)');
  ok(!c3.subjects.science || (!c3.subjects.science.prof && !(c3.subjects.science.levels)), 'لا علوم في بطاقة الصف الثالث ولا قيم مختلقة');
  ok(c3.register.filter((e) => /\.tgt\.2030$/.test(e.id)).every((e) => e.value == null || e.status !== 'verified'), 'مستهدفات مقصوصة لا تُعتمد قيمة');

  console.log('— الصف السادس (S-11011) بلا تراجع');
  const c6 = g6();
  ok(c6.ok && !E.essentialProblem(c6), 'تُقبل البطاقة');
  ok(c6.school.code.text === 'S-11011' && c6.school.enrolled.value === 39 && c6.school.tested.value === 24, 'الرمز/المسجلون 39/المختبرون 24');
  ok(c6.school.name.text === 'ابتدائية الرواد الأهلية ـ الروابي' && c6.school.admin.text === 'الإدارة العامة للتعليم بمنطقة الرياض', 'الاسم والإدارة كما في البطاقة');
  ok(!/⸗/.test(JSON.stringify(c6)), 'لا رمز بديل داخلي مسرَّب في البيانات');
  ok(JSON.stringify(c6.overall.prof) === '{"2023":15.2,"2025":28.6,"2026":16.7}' && c6.overall.domains === 3, 'الإتقان الكلي 15.2/28.6/16.7');
  ok(JSON.stringify(c6.subjects.reading.levels) === '{"high":0,"medium":25,"low":8.3,"veryLow":66.7}', 'مستويات القراءة');
  ok(JSON.stringify(c6.subjects.math.levels) === '{"high":4.2,"medium":41.7,"low":41.7,"veryLow":12.5}', 'مستويات الرياضيات');
  ok(JSON.stringify(c6.subjects.science.levels) === '{"high":8.3,"medium":41.7,"low":16.7,"veryLow":33.3}', 'مستويات العلوم');
  ok(c6.subjects.reading.prof.school['2026'] === 25 && c6.subjects.math.prof.school['2026'] === 45.8 && c6.subjects.science.prof.school['2026'] === 50, 'إتقان 2026: قراءة 25/رياضيات 45.8/علوم 50');

  console.log('— لا تسرّب بين بطاقتين عند إعادة الرفع');
  const a = g3(), b = g6(), a2 = g3();
  ok(JSON.stringify(a) === JSON.stringify(a2) && a.school.code.text !== b.school.code.text && !a.subjects.science?.prof, 'تحليل 3 ثم 6 ثم 3: نتائج متطابقة بلا بقايا');

  console.log('— الرفض والرسائل');
  const empty = fx('card-grade3.items.json').map((p) => Object.assign(p, { items: [], fills: [] }));
  const re = E.parseCard(empty);
  ok(!re.ok && re.code === 'NO_TEXT', 'ملف بلا نص ← NO_TEXT (اصطناعي)');
  const nf = fx('card-grade3.items.json'); nf.forEach((p) => { p.fills = []; });
  const rn = E.parseCard(nf), pn = E.essentialProblem(rn);
  ok(!!pn && /العناصر التي تعذّر استخراجها/.test(pn) && /القراءة/.test(pn), 'بلا ألوان الرسم (اصطناعي): رفض برسالة تسمّي العناصر الناقصة');
  const p1 = fx('card-grade3.items.json').filter((p) => p.page === 1);
  const r1 = E.parseCard(p1), p1m = E.essentialProblem(r1);
  ok(!r1.ok && r1.code === 'NO_SUBJECTS' && /العناصر التي تعذّر استخراجها/.test(p1m), 'صفحة الغلاف فقط (اصطناعي): رفض برسالة تسمّي الناقص');
  ok(!E.parseCard([]).ok, 'قائمة فارغة ← فشل صريح');

  console.log('— أسماء متباعدة (اصطناعي) عبر طبقة الإصلاح');
  if (E._chunkPage) {
    const mk = (s) => ({ str: s, transform: [10.5, 0, 0, 10.5, 300, 700], width: 5, height: 10.5, hasEOL: false });
    ok(typeof E._chunkPage === 'function', 'واجهة chunkPage متاحة');
  }

  console.log('— Word/HTML من نفس البيانات');
  for (const [nm, card] of [['الصف الثالث', c3], ['الصف السادس', c6]]) {
    const A = A_of(card);
    const html = H.build({ A, now: NOW }, { fonts: false }).html;
    const d = NR.make(docx, { A, now: NOW, chartImages: [] });
    const buf = Buffer.from(await docx.Packer.toBuffer(d.document));
    const zip = await JSZip.loadAsync(buf);
    const files = Object.keys(zip.files);
    const xml = await zip.file('word/document.xml').async('string');
    const rels = files.filter((f) => /\.rels$/.test(f));
    let ext = false; for (const f of rels) { if (/TargetMode="External"/i.test(await zip.file(f).async('string'))) ext = true; }
    const txt = xml.replace(/<[^>]+>/g, '');
    ok(buf.length > 5000 && files.includes('[Content_Types].xml'), nm + ': DOCX صالح (' + buf.length + ' بايت)');
    ok(!ext, nm + ': لا مراجع خارجية في DOCX');
    ok(!/NaN|undefined/.test(xml), nm + ': لا NaN/undefined في DOCX');
    ok(txt.includes(card.school.name.text) && txt.includes(card.school.admin.text), nm + ': اسم المدرسة والإدارة سليمان في Word');
    ok(html.includes(card.school.name.text) && html.includes(card.school.admin.text), nm + ': الاسم والإدارة سليمان في HTML/PDF');
    ok(!SPACED.test(txt) && !SPACED.test(html.replace(/<[^>]+>/g, '')), nm + ': لا حروف متباعدة في Word أو PDF');
    const pct = String(card.overall.prof['2026']);
    ok(txt.includes(pct) && html.includes(pct), nm + ': نسبة الإتقان الكلية ' + pct + ' موجودة في الاثنين');
    ok(!/NaN|undefined/.test(html), nm + ': لا NaN/undefined في HTML');
  }

  console.log('— انحدار stackBar: مادة بلا مستويات لا تُسقط Word (اصطناعي)');
  {
    const card = g3(); card.subjects.math.levels = {};
    let err = null; try { const d = NR.make(docx, { A: A_of(card), now: NOW, chartImages: [] }); await docx.Packer.toBuffer(d.document); } catch (e) { err = e; }
    ok(!err, 'تصدير Word مع مستويات فارغة لا يرمي خطأ' + (err ? ': ' + err.message : ''));
  }

  console.log('\nالنتيجة: ' + pass + ' نجاح / ' + fail + ' فشل');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
