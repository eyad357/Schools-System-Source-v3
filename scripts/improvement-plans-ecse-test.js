'use strict';
/**
 * اختبار وحدة (بلا متصفح) لخطط الطفولة المبكرة - رياض الأطفال والتربية الخاصة:
 * القوائم الرسمية (52 + 52) مطابقة لـEC_DOMAINS/SE_DOMAINS في app/index.html وللـmanifests، الربط بالنص المطبَّع لا بالرقم، إعادة استعمال الخطط القائمة
 * عند التطابق النصي فقط، خطة جديدة لكل نص مختلف، اكتمال حقول كل خطة جديدة، عدم تأثر قوائم الحكومي/الأهلي (49/52/45/48)، وعدم اختلاق درجات أو مستهدفات.
 *   node scripts/improvement-plans-ecse-test.js
 */
const fs = require('fs'), path = require('path'), assert = require('assert');
const ROOT = path.join(__dirname, '..');
const IP = require('../app/js/improvement-plans.js'), ES = require('../app/js/improvement-plans-ecse-data.js'), DATA = require('../app/js/improvement-plans-data.js');
let pass = 0, fail = 0;
const check = (n, f) => { try { f(); pass++; console.log('  ✔', n); } catch (e) { fail++; console.log('  ✘', n, '→', (e.message || '').split('\n').slice(0, 4).join(' | ')); } };
const html = fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8');
function grab(name) { const i = html.indexOf('const ' + name + ' = ['); let d = 0, j = html.indexOf('[', i), k = j; for (; k < html.length; k++) { if (html[k] === '[') d++; else if (html[k] === ']') { d--; if (!d) break; } } return (new Function('return ' + html.slice(j, k + 1)))(); }
const flat = (D) => D.flatMap((d) => d.standards.flatMap((s) => s.indicators.map((i) => ({ code: i.code, text: i.txt, stdId: s.id, stdName: s.name, domainId: String(d.id) }))));
const LIVE = { ec: flat(grab('EC_DOMAINS')), se: flat(grab('SE_DOMAINS')) };
const MAN = { ec: JSON.parse(fs.readFileSync(path.join(ROOT, 'server/data/ec-manifest.json'), 'utf8')), se: JSON.parse(fs.readFileSync(path.join(ROOT, 'server/data/se-manifest.json'), 'utf8')) };

check('official lists: 52 EC + 52 SE, identical to EC_DOMAINS/SE_DOMAINS (code/text/standard) and to the evidence manifests', () => {
  for (const t of ['ec', 'se']) {
    assert.strictEqual(LIVE[t].length, 52); assert.deepStrictEqual(ES.lists[t].map((o) => ({ code: o.code, text: o.text, stdId: o.stdId, stdName: o.stdName, domainId: o.domainId })), LIVE[t]);
    assert.deepStrictEqual(Object.keys(MAN[t]).sort(), LIVE[t].map((o) => o.code).sort());
    assert.strictEqual(new Set(LIVE[t].map((o) => IP.norm(o.text))).size, 52, t + ' texts unique');
  }
});
check('ec: 5 indicators reuse existing plans (identical text), 47 get new plans; se: 14 reuse, 38 new — never by number', () => {
  for (const [t, reuse] of [['ec', 5], ['se', 14]]) {
    const hits = ES.lists[t].map((o) => IP.lookup(o.text)); assert(hits.every(Boolean), t + ' every indicator links to a plan');
    assert.strictEqual(hits.filter((h) => !h.plan.fams).length, reuse); assert.strictEqual(hits.filter((h) => h.plan.fams).length, 52 - reuse);
    assert(hits.filter((h) => h.plan.fams).every((h) => h.plan.fams.includes(t)));
    assert.strictEqual(new Set(hits.map((h) => h.plan.code)).size, 52);
  }
  // الرمز المتشابه والنص المختلف لا يُربط: 1-1-1-1 (EC) ≠ 1-1-1-1 (الحكومي)
  const g11 = DATA.plans.find((p) => p.code === '1-1-1-1'); const e11 = IP.lookup(ES.lists.ec[0].text).plan; assert.notStrictEqual(g11.code, e11.code); assert.notStrictEqual(IP.norm(g11.text), IP.norm(e11.text));
  assert.strictEqual(IP.lookup(ES.lists.ec.find((o) => o.code === '1-2-1-3').text).plan.code, '1-5-1-2');   // رمز مختلف، نص مطابق ⇒ الخطة نفسها
});
check('new plans: complete fields (initiative, recommendation, 5 programs, ≥3 evidence items, team, period, KPI), unique, text from the official list, none copies an existing plan', () => {
  assert.strictEqual(ES.plans.length, 73); const texts = new Set(), codes = new Set();
  for (const p of ES.plans) {
    for (const k of ['code', 'text', 'tplStd', 'init', 'rec', 'ftm', 'per', 'kpi']) assert(typeof p[k] === 'string' && p[k].length > 3, p.code + ' ' + k);
    assert.strictEqual(p.prog.length, 5, p.code); assert(p.evid.length >= 3, p.code); assert(p.team.length >= 1); assert(p.fams.length >= 1 && p.fams.every((f) => f === 'ec' || f === 'se'));
    assert(p.src && p.src.origin === 'new'); assert(/^ES-\d{3}$/.test(p.code)); assert(!codes.has(p.code)); codes.add(p.code);
    const k = IP.norm(p.text); assert(!texts.has(k), 'dup text ' + p.code); texts.add(k);
    assert(p.fams.every((f) => ES.lists[f].some((o) => IP.norm(o.text) === k)), p.code + ' text not in its official list(s)');
    assert(DATA.plans.every((q) => IP.norm(q.text) !== k && !q.aliases.some((a) => IP.norm(a) === k)), p.code + ' duplicates an existing plan text');
    const body = JSON.stringify([p.rec, p.prog, p.evid, p.kpi]); assert(!/[A-Za-z]{3,}/.test(body), p.code + ' latin text');
    assert.strictEqual(new Set(p.prog).size, p.prog.length, p.code + ' repeated programs');
  }
  const planBodies = ES.plans.map((p) => p.rec + '|' + p.prog.join('|')); assert.strictEqual(new Set(planBodies).size, planBodies.length, 'no two new plans share content');
});
check('government/private unaffected: 49/52/45/48 expected, no collisions, no new plan applicable to them, official texts of those lists link only to reference plans', () => {
  assert.deepStrictEqual([['gov', 'pm'], ['private', 'pm'], ['gov', 'sec'], ['private', 'sec']].map(([t, f]) => IP.expectedFor(t, f).length), [49, 52, 45, 48]);
  assert.deepStrictEqual(IP._collisions, []);
  for (const [t, f] of [['gov', 'pm'], ['private', 'pm'], ['gov', 'sec'], ['private', 'sec']]) for (const p of IP.expectedFor(t, f)) { assert(!p.fams); const h = IP.lookup(IP.officialText(p.code, f) || p.text); assert(h && !h.plan.fams && h.plan.code === p.code, t + f + p.code); }
  assert.strictEqual(DATA.plans.length, 54);
});
check('build(): EC/SE give 52 linked items, no unmatched/duplicates, scores only from the report, no target unless approved, no stage/hold logic, notes carry the official applicability remarks', () => {
  for (const t of ['ec', 'se']) {
    const inds = ES.lists[t].map((o, k) => ({ code: o.code, text: o.text, value: k % 4 === 3 ? null : 55 + k, domainId: o.domainId, stdId: o.stdId, domainName: o.domainName, stdName: o.stdName, matched: true }));
    // مرحلة تقرير مختلفة لا تحجب شيئًا في النوعين الجديدين
    const r = IP.build({ schoolType: t, stageLabel: 'ثانوي', inds, absent: [], reportStage: { family: 'pm', mismatch: true } }, {});
    assert(r.supported && r.verify.ok); assert.strictEqual(r.items.length, 52); assert.strictEqual(r.unmatched.length, 0); assert.strictEqual(r.duplicates.length, 0); assert.strictEqual(r.verify.stageHeld, 0);
    r.items.forEach((i, k) => { const src = inds.find((x) => x.code === i.code); assert.strictEqual(i.value, src.value); assert.strictEqual(i.hasResult, src.value != null); assert.strictEqual(i.view.target, src.value != null ? Math.min(100, src.value + 10) : null); assert.strictEqual(i.view.targetDefault, src.value != null); assert.strictEqual(i.view.gapToTarget, src.value != null ? Math.round(Math.max(0, i.view.target - src.value) * 100) / 100 : null); if (src.value == null) assert.strictEqual(i.mode, 'unknown'); });
    const T = IP.build({ schoolType: t, stageLabel: '', inds, absent: [] }, { targets: { targets: { ['indicator:' + inds[0].code]: { value: 90 } } } });
    assert.strictEqual(T.items.find((i) => i.code === inds[0].code).view.target, 90); assert(T.items.filter((i) => i.view.target != null && !i.view.targetDefault).length === 1);
    assert(r.notes.some((n) => /ملاحظة انطباق/.test(n)), 'applicability notes'); assert(r.notes.some((n) => /مستقلة عن قوائم/.test(n)));
    assert.strictEqual(IP.applyStage([{ id: 1, standards: [{ id: '1-1', indicators: [{ code: '3-1-1-1', txt: 'نص النوع' }] }] }], t, 'sec')[0].standards[0].indicators[0].txt, 'نص النوع', 'applyStage must not overwrite EC/SE texts');
  }
});
check('PL for a text found in no list: unmatched, never an alternative plan (EC/SE)', () => {
  const r = IP.build({ schoolType: 'ec', stageLabel: '', inds: [{ code: '9-9-9-9', text: 'مؤشر غير موجود في أي قائمة رسمية', value: 80, domainId: '9', stdId: '9-9', matched: true }], absent: [] }, {});
  assert.strictEqual(r.unmatched.length, 1); assert.strictEqual(r.items[0].plan, null); assert.strictEqual(r.verify.ok, false);
});
console.log(`\nimprovement-plans-ecse: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
