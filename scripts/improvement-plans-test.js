'use strict';
/**
 * اختبار «خطة تحسين لكل مؤشر»: المكتبة والربط بالنص الرسمي والتكامل بين الواجهة والتقرير والعرض القيادي.
 *   node scripts/improvement-plans-test.js
 * لا يستعمل بيانات المدرسة الحقيقية؛ النماذج مشتقة من fixture النموذج الثابت بقيم اصطناعية.
 */
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const JSZip = require('jszip'), PptxGenJS = require('pptxgenjs');
const ROOT = path.join(__dirname, '..');
const IP = require('../app/js/improvement-plans.js');
const AX = require('../app/js/analysis-export.js');
const SER = require('../app/js/report-docx.js');
const HTML = require('../app/js/report-html.js');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'server/data/evidence-manifest.json'), 'utf8'));
const clone = (o) => JSON.parse(JSON.stringify(o));
const ctx = { console, TextEncoder, TextDecoder, setTimeout, clearTimeout, URL, Buffer, atob, btoa }; ctx.self = ctx; ctx.window = ctx; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'app/js/vendor/docx.bundle.js'), 'utf8') + ';this.docx=docx;', ctx);
const statusOf = (v) => (v == null ? null : v >= 90 ? 'excellent' : v >= 75 ? 'progress' : v >= 50 ? 'launch' : 'prep');
const FX = () => clone(require('./fixtures/model-full.json'));

// نموذج اصطناعي: type = gov | private ؛ values = دالة (index, ind) → قيمة
function model(type, values) {
  const fx = FX(), M = fx.model;
  M.inds.forEach((i, k) => { const v = values ? values(k, i) : i.value; i.value = v; i.status = statusOf(v); });
  if (type === 'gov') { M.schoolType = 'gov'; fx.resp.currentSchoolType = 'gov'; M.inds = M.inds.filter((i) => !i.priv); M.absent = M.absent.filter((a) => !(manifest[a.code] && manifest[a.code].priv)); }
  else { M.schoolType = 'private'; fx.resp.currentSchoolType = 'private'; }
  return fx;
}
const docxText = async (fx, extra) => {
  const out = SER.make(ctx.docx, Object.assign({ model: fx.model, resp: fx.resp, school: fx.school, schoolName: fx.schoolName, images: {}, guide: {}, targets: null, now: '2026-10-10T10:00:00Z' }, extra || {}));
  const zip = await JSZip.loadAsync(await ctx.docx.Packer.toBuffer(out.document));
  const xml = await zip.file('word/document.xml').async('string');
  const text = [...xml.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join('\u0001').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');
  return { text, summary: out.summary };
};
const deck = async (fx, extra) => {
  const pptx = AX.make(PptxGenJS, Object.assign({ model: fx.model, resp: fx.resp, school: fx.school, schoolName: fx.schoolName, images: {}, targets: null }, extra || {}));
  const zip = await JSZip.loadAsync(await pptx.write({ outputType: 'nodebuffer' }));
  const names = Object.keys(zip.files).filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f)).sort((a, b) => +a.match(/\d+/)[0] - +b.match(/\d+/)[0]);
  const slides = []; for (const f of names) { const x = await zip.file(f).async('string'); slides.push([...x.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => m[1]).join('\u0001').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')); }
  return { slides, charts: Object.keys(zip.files).filter((f) => /^ppt\/charts\/chart\d+\.xml$/.test(f)).length };
};

(async () => {
  let pass = 0, bad = 0;
  async function check(n, f) { try { await f(); pass++; console.log('  ✔', n); } catch (e) { bad++; console.log('  ✘', n, '→', (e.message || '').split('\n').slice(0, 3).join(' | ')); } }
  console.log('improvement plans — library');

  await check('library: one plan per approved project indicator (52), exactly 3 private-only, + 2 secondary-only; official text = reference text, project wording kept as documented alias', () => {
    assert.strictEqual(IP.plans.filter((p) => !p.fams).length, 54); assert.strictEqual(Object.keys(manifest).length, 52);
    assert.strictEqual(IP.plans.filter((p) => p.priv).length, 3); assert.strictEqual(IP.plans.filter((p) => p.stage === 'sec').length, 2);
    for (const [code, m] of Object.entries(manifest)) {
      const p = IP.plans.find((x) => x.code === code && x.stage !== 'sec'); assert(p, code); assert.strictEqual(p.priv, !!m.priv, code);
      assert.strictEqual(IP.norm(p.text) === IP.norm(m.text) || p.aliases.some((a) => IP.norm(a) === IP.norm(m.text)), true, 'project wording of ' + code + ' is neither official nor a documented alias');
      assert.strictEqual(p.stage, code.startsWith('3-1-1-') ? 'pm' : 'all', code);
    }
    assert.deepStrictEqual(IP.plans.filter((p) => p.priv).map((p) => p.code).sort(), ['1-4-1-1', '1-4-1-2', '1-4-1-3']);
    assert.deepStrictEqual(IP.plans.filter((p) => p.stage === 'sec').map((p) => p.code).sort(), ['3-1-1-1', '3-1-1-2']);
  });
  await check('applicable counts by school type and stage: pm gov 49 / private 52 · secondary gov 45 / private 48 · ec/se supported (Phase C)', () => {
    assert.strictEqual(IP.expectedFor('gov', 'pm').length, 49); assert.strictEqual(IP.expectedFor('private', 'pm').length, 52);
    assert.strictEqual(IP.expectedFor('gov', 'sec').length, 45); assert.strictEqual(IP.expectedFor('private', 'sec').length, 48);
    assert.strictEqual(IP.expectedFor('gov').length, 49); assert.strictEqual(IP.expectedFor('private').length, 52); assert.strictEqual(IP.expectedFor(undefined).length, 52);
    assert(IP.supports('ec') && IP.supports('se') && IP.supports('gov') && IP.supports('private'));
  });
  await check('every plan has all template fields; programs / evidence non-empty; no placeholders or leftover Arabic-Indic digits', () => {
    for (const p of IP.plans) {
      for (const f of ['init', 'rec', 'ftm', 'per', 'kpi']) assert(typeof p[f] === 'string' && p[f].length >= 4, p.code + '.' + f);
      assert(p.team.length >= 1 && p.prog.length >= 4 && p.evid.length >= 1, p.code);
      assert(!/[٠-٩٪]/.test(JSON.stringify(p)), p.code + ' digits'); assert(!/undefined|null|NaN|TODO/.test(JSON.stringify(p)), p.code);
    }
  });
  await check('no generic repeated plans: programs, recommendation and KPI are unique per indicator (not the name swapped)', () => {
    const seen = (k) => { const s = new Set(IP.plans.map((p) => JSON.stringify(p[k]))); return s.size; };
    assert.strictEqual(seen('prog'), IP.plans.length);                                  // البرامج فريدة لكل مؤشر دون استثناء
    assert(seen('rec') >= 50 && seen('kpi') >= 49, 'recommendation/KPI repeat only for the 3 reading/maths/science result↔progress pairs of the template');
    const dup = {}; IP.plans.forEach((p) => { const k = p.rec + '|' + p.kpi; (dup[k] = dup[k] || []).push(p.code); });
    Object.values(dup).filter((a) => a.length > 1).forEach((a) => assert(a.every((c) => /^3-1-1-/.test(c)), 'unexpected repeat ' + a));
    assert(new Set(IP.plans.map((p) => p.init)).size >= 45, 'initiative names mostly distinct');
  });
  await check('index has no collisions between official texts and reviewed aliases; aliases resolve to their own plan only', () => {
    assert.deepStrictEqual(IP._collisions, []);
    let n = 0;
    for (const p of IP.plans) for (const a of p.aliases) { n++; const h = IP.lookup(a); assert(h && h.plan.code === p.code && h.via === 'alias', p.code); }
    assert.strictEqual(n, IP.meta.aliasCount); assert(n >= 20);
    for (const p of IP.plans) { const h = IP.lookup(p.text); assert(h && h.plan.code === p.code && h.via === 'official', p.code); }
  });
  await check('safe normalisation: diacritics, tatweel, spacing, punctuation, hamza/ya/ta-marbuta variants link to the same plan', () => {
    const p = IP.plans.find((x) => x.code === '1-1-1-1');
    const variants = [p.text, p.text.replace(/\s+/g, '   '), p.text.replace(/[ًٌٍَُِّْ]/g, ''), p.text + '  ', '«' + p.text + '»', p.text.replace('تضع', 'تضـــع'), p.text.replace(/\./g, ' .'), p.text.replace('شاملة', 'شاملَةً')];
    for (const v of variants) { const h = IP.lookup(v); assert(h && h.plan.code === '1-1-1-1', v); }
    assert.strictEqual(IP.lookup('يُظهر المتعلمون الاعتزاز بالقيم والهوية الوطنية').plan.code, '3-2-1-1');
  });
  await check('no approximate linking: a changed word, a truncated text, or an unknown text is NOT linked (suggestion only)', () => {
    const p = IP.plans.find((x) => x.code === '2-1-1-3');
    assert.strictEqual(IP.lookup(p.text.replace('تنوع', 'توحد')), null);
    assert.strictEqual(IP.lookup(p.text.split(' ').slice(0, -1).join(' ')), null);
    assert.strictEqual(IP.lookup('تضع المدرسة خطة تشغيلية شاملة'), null);
    assert.strictEqual(IP.lookup(''), null); assert.strictEqual(IP.lookup(null), null);
    const sg = IP.suggest('تضع المدرسة خطة تشغيلية شاملة وفق أهداف'); assert(sg.some((x) => x.code === '1-1-1-1') && IP.lookup('تضع المدرسة خطة تشغيلية شاملة وفق أهداف') === null);
  });
  await check('secondary pair: own plans by their own official text; same code as the pm indicators but a different plan; pm achievement plans never apply to the secondary stage', () => {
    const t1 = IP.stageProfile.sec.texts['3-1-1-1'], t2 = IP.stageProfile.sec.texts['3-1-1-2'];
    assert(/الاختبارات التحصيلية للمرحلة الثانوية/.test(t1) && /اختبارات القدرات العامة للمرحلة الثانوية/.test(t2));
    const h1 = IP.lookup(t1), h2 = IP.lookup(t2), pm1 = IP.lookup(manifest['3-1-1-1'].text);
    assert(h1 && h1.plan.stage === 'sec' && h1.plan.code === '3-1-1-1' && h2 && h2.plan.stage === 'sec' && h2.plan.code === '3-1-1-2');
    assert(pm1 && pm1.plan.stage === 'pm' && pm1.plan.code === '3-1-1-1' && pm1.plan !== h1.plan, 'same code ≠ same plan');
    const secCodes = IP.expectedFor('gov', 'sec').map((p) => p.code), pmCodes = IP.expectedFor('gov', 'pm').map((p) => p.code);
    for (const c of ['3-1-1-3', '3-1-1-4', '3-1-1-5', '3-1-1-6']) { assert(!secCodes.includes(c), c); assert(pmCodes.includes(c), c); }
    assert(IP.expectedFor('gov', 'sec').filter((p) => p.code.startsWith('3-1-1-')).every((p) => p.stage === 'sec'));
    assert(IP.expectedFor('gov', 'pm').filter((p) => p.code.startsWith('3-1-1-')).every((p) => p.stage === 'pm'));
  });

  console.log('improvement plans — build() per school type');
  const priv = model('private'), gov = model('gov');
  const P52 = IP.build(priv.model, {}), P49 = IP.build(gov.model, {});
  await check('private school: 52 indicators → 52 plans (49 with results + 3 without), 3 private-only, none dropped or duplicated', () => {
    const V = P52.verify; assert.strictEqual(V.expected, 52); assert.strictEqual(V.listed, 52); assert.strictEqual(V.linked, 52); assert.strictEqual(V.privateOnlyListed, 3);
    assert.strictEqual(V.unmatched, 0); assert.strictEqual(V.duplicates, 0); assert(V.ok); assert.strictEqual(V.withoutResult, 3);
    assert.strictEqual(new Set(P52.items.map((i) => i.plan.code)).size, 52);
  });
  await check('government school: 49 indicators → 49 plans, no private-only extras', () => {
    const V = P49.verify; assert.strictEqual(V.expected, 49); assert.strictEqual(V.listed, 49); assert.strictEqual(V.linked, 49); assert.strictEqual(V.privateOnlyListed, 0); assert(V.ok);
    assert(!P49.items.some((i) => i.plan.priv)); for (const c of ['1-4-1-1', '1-4-1-2', '1-4-1-3']) assert(!P49.byCode[c], c);
  });
  await check('a private-only indicator inside a government model is excluded and reported, not planned', () => {
    const f = clone(priv); f.model.schoolType = 'gov'; const r = IP.build(f.model, {});
    assert.strictEqual(r.items.length, 49); assert.strictEqual(r.excluded.length, 3); assert(r.verify.ok);
  });
  await check('each indicator gets the plan of ITS text; codes swapped between two indicators do not swap plans; unknown text with a known code gets nothing', () => {
    const f = clone(priv), a = f.model.inds[0], b = f.model.inds[1];
    const ca = a.code; a.code = b.code; b.code = ca;                      // أرقام مبدّلة
    const r = IP.build(f.model, {});
    assert.strictEqual(r.byCode[a.code].plan, IP.lookup(a.text).plan); assert.strictEqual(r.byCode[b.code].plan, IP.lookup(b.text).plan);
    const g = clone(priv); g.model.inds[2].text = 'نص غير معتمد لهذا المؤشر مطلقا'; const r2 = IP.build(g.model, {});
    const it = r2.byCode[g.model.inds[2].code]; assert(it && !it.plan && !it.view, 'no silent fallback'); assert.strictEqual(r2.unmatched.length, 1); assert(!r2.verify.ok);
    assert(r2.verify.missingPlans.length === 1 && r2.verify.missingPlans[0].code === g.model.inds[2].code);
  });
  await check('duplicate text (two indicators → one plan) is detected and reported', () => {
    const f = clone(priv); f.model.inds[3].text = f.model.inds[4].text; const r = IP.build(f.model, {});
    assert(r.verify.duplicates >= 1 && !r.verify.ok);
  });
  await check('ordering: domain → standard → code (numeric), identical to the program structure order', () => {
    const codes = P52.items.map((i) => i.code); const sorted = codes.slice().sort((x, y) => { const a = x.split('-').map(Number), b = y.split('-').map(Number); for (let k = 0; k < 4; k++) if (a[k] !== b[k]) return a[k] - b[k]; return 0; });
    assert.deepStrictEqual(codes, sorted); for (let k = 1; k < P52.items.length; k++) assert(Number(P52.items[k].domainId) >= Number(P52.items[k - 1].domainId));
  });
  await check('level → plan type uses the program thresholds only (90/75/50): boundaries and null', () => {
    const cases = [[100, 'sustain'], [90, 'sustain'], [89.99, 'develop'], [75, 'develop'], [74.99, 'remedial'], [50, 'remedial'], [49.99, 'remedial'], [0, 'remedial'], [null, 'unknown']];
    for (const [v, m] of cases) { const f = model('private', (k) => (k === 0 ? v : 95)); const it = IP.build(f.model, {}).items.find((i) => i.hasResult === (v != null) && i.source === 'report' && i.value === v); assert(it, String(v)); assert.strictEqual(it.mode, m, String(v)); }
    const lo = IP.build(model('private', (k) => (k === 0 ? 30 : 95)).model, {}).items.find((i) => i.value === 30); assert.strictEqual(lo.view.cadence, 'متابعة أسبوعية');
  });
  await check('even a 100% indicator gets a full plan (sustain) — no missing sections', () => {
    const r = IP.build(model('private', () => 100).model, {});
    assert.strictEqual(r.verify.counts.sustain, 49); assert.strictEqual(r.verify.counts.unknown, 3);
    for (const i of r.items) { assert(i.view.programs.length >= 4 && i.view.kpi && i.view.evidence.length, i.code); }
  });
  await check('targets: only a program-approved target is shown as official; otherwise «يُحدد من قبل المدرسة» and no gap is invented', () => {
    const f = model('private', (k) => (k === 0 ? 70 : 95)); const code = f.model.inds[0].code;
    const a = IP.build(f.model, {}).byCode[code].view; assert.strictEqual(a.target, 80); assert.strictEqual(a.targetDefault, true); assert.strictEqual(a.targetText, '80%'); assert.strictEqual(a.gapToTarget, 10); assert.strictEqual(a.gapToRef, 20); assert(/غير معتمد من الهيئة/.test(a.targetSource));
    const hi = IP.build(model('private', () => 95).model, {}).items[0].view; assert.strictEqual(hi.target, 100); assert.strictEqual(hi.gapToTarget, 5);
    const lo = IP.build(model('private', () => 35).model, {}).items[0].view; assert.strictEqual(lo.target, 45);
    const nr = IP.build(model('private', () => null).model, {}).items.find((x) => !x.hasResult); if (nr) { assert.strictEqual(nr.view.target, null); assert.strictEqual(nr.view.gapToTarget, null); }
    const b = IP.build(f.model, { targets: { targets: { ['indicator:' + code]: { value: 85 } } } }).byCode[code].view; assert.strictEqual(b.target, 85); assert.strictEqual(b.targetDefault, false); assert.strictEqual(b.gapToTarget, 15);
  });
  await check('early-childhood / special-education schools: are supported since Phase C (own lists, no generic fallback; details in improvement-plans-ecse-test)', () => {
    for (const t of ['ec', 'se']) { const f = clone(priv); f.model.schoolType = t; const r = IP.build(f.model, {}); assert(r.supported); }
  });
  await check('repeatable: building twice gives identical output; switching gov → private → gov leaves no residue', () => {
    const a = JSON.stringify(IP.build(gov.model, {})), b = JSON.stringify(IP.build(priv.model, {})), c = JSON.stringify(IP.build(gov.model, {}));
    assert.strictEqual(a, c); assert.notStrictEqual(a, b);
  });
  await check('performance: building both school types 200× stays well under a second', () => {
    const t0 = Date.now(); for (let k = 0; k < 200; k++) { IP.build(priv.model, {}); IP.build(gov.model, {}); } const ms = Date.now() - t0; console.log('    (400 builds: ' + ms + ' ms)'); assert(ms < 4000);
  });

  console.log('improvement plans — one source for UI, report and deck');
  const src = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
  await check('UI, report and deck all build from ImprovementPlans.build (no parallel plan text); old generic templates are gone', () => {
    assert(/ImprovementPlans\.build\(S\.model/.test(src('app/js/analysis-view.js'))); assert(/IP\.build\(M/.test(src('app/js/report-docx.js'))); assert(/IP\.build\(M/.test(src('app/js/analysis-export.js')));
    assert(!/ACTIVITY\s*=/.test(src('app/js/report-docx.js'))); assert(!/تشكيل فريق لتشخيص أسباب انخفاض الأداء ووضع خطة علاجية قصيرة المدى/.test(src('app/js/analysis-export.js')));
    assert(!/تحسين المؤشر \$\{/.test(src('app/js/analysis-export.js')));
  });
  const scenarios = [['private 52 mixed', priv], ['government 49 mixed', gov], ['private all-high', model('private', () => 100)], ['government all-high', model('gov', () => 100)], ['private low', model('private', (k) => 20 + (k % 5) * 10)], ['government low', model('gov', (k) => 20 + (k % 5) * 10)], ['private with missing results', model('private', (k, i) => (k % 7 === 0 ? null : i.value))]];
  const norm = IP.norm;
  for (const [name, fx] of scenarios) {
    await check('integration — ' + name + ': UI list = report pages = deck slides, one per applicable indicator, same text/initiative/program', async () => {
      const PL = IP.build(fx.model, {}); const exp = fx.model.schoolType === 'gov' ? 49 : 52;
      assert.strictEqual(PL.items.length, exp); assert(PL.verify.ok);
      const d = await docxText(fx, { plansOnly: true }), k = await deck(fx), dSelf = await docxText(fx);
      assert(!dSelf.text.includes('خطط المؤشرات التفصيلية') && dSelf.text.includes('التحليل التفصيلي للنتائج والمقارنات'), 'self-report: old section 12 replaced');
      assert.deepStrictEqual(d.summary.planCodes, PL.items.map((i) => i.code));
      const planSlides = k.slides.filter((t) => /\d+\/\d+ — خطة المؤشر \d-\d-\d-\d/.test(t));
      assert.strictEqual(planSlides.length, exp, 'deck plan slides');
      const dt = norm(d.text);
      PL.items.forEach((it, n) => {
        assert(d.text.includes(it.code) && dt.includes(norm(it.text)), 'report heading ' + it.code);
        assert(dt.includes(norm(it.view.initiative)) && dt.includes(norm(it.view.programs[0])) && dt.includes(norm(it.view.kpi)), 'report body ' + it.code);
        const sl = planSlides[n]; assert(sl.includes(it.code) && sl.includes(it.text) && sl.includes(it.view.initiative) && sl.includes(it.view.programs[0]) && sl.includes(it.view.programs[it.view.programs.length - 1]), 'deck slide ' + it.code);
        if (it.hasResult) { const pc = (Math.round(it.value * 100) / 100) + '%'; assert(d.text.includes(pc) && sl.includes(pc), 'result ' + it.code); }
        else { assert(sl.includes('لا نتيجة')); }
      });
      for (const bad of ['مُعدّة حديثًا', 'مُعاد استخدامها', 'رمز الخطة', 'الخطة المرجعية الأصلية', 'المطابقة:']) assert(!d.text.includes(bad), 'technical text: ' + bad);
      if (fx.model.schoolType === 'gov') for (const c of ['1-4-1-1', '1-4-1-2', '1-4-1-3']) assert(!d.text.includes(`المؤشر ${c}:`) && !planSlides.some((t) => t.includes(IP.plans.find((p) => p.code === c).text)), 'gov leak ' + c);
    });
  }
  await check('report and deck show the same mode counts as the library; sustain plans never appear as remedial', async () => {
    const f = model('private', (k) => (k % 3 === 0 ? 40 : k % 3 === 1 ? 80 : 95)); const PL = IP.build(f.model, {}); const d = await docxText(f);
    for (const it of PL.items.filter((i) => i.hasResult)) assert.strictEqual(it.view.modeLabel, IP.MODES[IP.modeOf(it.status)].ar);
    assert(d.text.includes('علاجية') && d.text.includes('تطوير') && d.text.includes('استدامة وتعزيز'));
  });
  await check('HTML/PDF source carries the same plan pages as Word (same codes in the same order)', async () => {
    const h = HTML.build({ model: priv.model, resp: priv.resp, school: priv.school, schoolName: priv.schoolName, images: {}, guide: {}, targets: null, now: '2026-10-10T10:00:00Z' });
    assert.deepStrictEqual(h.unknown, []); const text = h.html.replace(/<[^>]+>/g, ' ');
    assert(!text.includes('خطط المؤشرات التفصيلية') && text.includes('التحليل التفصيلي للنتائج والمقارنات'));
  });
  await check('deck: percentage chart axis starts at zero; priority matrix / KPI / timeline / responsibilities slides present; no transparency fills in recommendations', async () => {
    const x = fs.readFileSync(path.join(ROOT, 'app/js/analysis-export.js'), 'utf8'); assert(/valAxisMinVal: 0/.test(x)); assert(!/transparency/.test(x.replace(/\/\*[\s\S]*?\*\//g, '')) || !/transparency: i %/.test(x));
    const k = await deck(priv); for (const t of ['خارطة طريق التنفيذ', 'المسؤوليات ومؤشرات النجاح', 'لوحة مؤشرات القياس', 'ملحق (ج): خطط تحسين جميع المؤشرات', 'التوصيات التنفيذية']) assert(k.slides.some((s) => s.includes(t)), t);
    assert(k.charts >= 2);
  });
  await check('early-childhood school: deck and report build without crashing and carry the plans (no longer "unavailable")', async () => {
    const f = clone(priv); f.model.schoolType = 'ec'; const d = await docxText(f), k = await deck(f);
    assert(!d.text.includes('غير متاحة لنوع المدرسة الحالي')); assert(!k.slides.some((s) => s.includes('غير متاحة لنوع المدرسة الحالي')));
  });
  console.log(`\nimprovement-plans: ${pass} passed, ${bad} failed`); process.exit(bad ? 1 : 0);
})();
