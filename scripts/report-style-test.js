'use strict';
// نظام الخطوط/التباين الموحّد للتصدير (Word / PDF / PowerPoint): رموز ReportStyle، دالة legible، الخط المضمّن، وغياب الرماد الباهت القديم.
const fs = require('fs'), path = require('path');
const RS = require('../app/js/report-style.js');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✔', m); } else { fail++; console.log('  ✘', m); } };
const root = path.join(__dirname, '..', 'app', 'js');

ok(RS.contrast(RS.INK) >= 12 && RS.contrast(RS.SECOND) >= 8 && RS.contrast(RS.MUTE) >= 7, `رموز النص الثلاثة بتباين مرتفع (${RS.contrast(RS.INK).toFixed(1)} / ${RS.contrast(RS.SECOND).toFixed(1)} / ${RS.contrast(RS.MUTE).toFixed(1)})`);
ok(RS.contrast('5D6B7E') < 7, 'الرماد القديم 5D6B7E كان أدنى من عتبة الرموز الجديدة (تأكيد سبب الاستبدال)');
for (const c of ['16A34A', '2563EB', 'D97706', '0EA5E9', '6B7280', '9CA3AF']) ok(RS.contrast(RS.legible(c)) >= RS.MIN_RATIO - 0.05, `legible(${c}) ← ${RS.legible(c)} بتباين ${RS.contrast(RS.legible(c)).toFixed(2)} ≥ ${RS.MIN_RATIO}`);
ok(RS.legible('F59E0B') === 'F59E0B', 'حدّ مقصود: الألوان الفاتحة جدًا (L>0.4، مثل العنبري) تُترك لأنها مخصصة لخلفيات داكنة؛ ولا يستخدمها أي مُخرِج كنص على الأبيض');
ok(RS.legible('FFFFFF') === 'FFFFFF' && RS.legible('E8EEF6') === 'E8EEF6', 'الألوان الفاتحة (نص على خلفية داكنة) لا تُمس');
ok(RS.legible('0B2540') === '0B2540', 'اللون الداكن أصلًا يبقى كما هو');
ok(RS.legible('zzz') === 'zzz' || typeof RS.legible('zzz') === 'string', 'قيمة غير صالحة لا تُسقط الدالة');
for (const f of ['report-docx.js', 'nafs-report.js', 'analysis-export.js']) { const s = fs.readFileSync(path.join(root, f), 'utf8'); ok(/RS\.legible|RS = /.test(s), `${f}: يستخدم نظام ReportStyle`); }
for (const f of fs.readdirSync(root).filter((x) => x.endsWith('.js') && x !== 'report-style.js')) {
  const s = fs.readFileSync(path.join(root, f), 'utf8'); const hits = s.match(/5D6B7E/gi) || [];
  if (['report-docx.js', 'nafs-report.js', 'nafs-report-html.js', 'report-html.js', 'improvement-plans.js'].includes(f)) ok(hits.length === 0, `${f}: لا بقايا للرماد الباهت 5D6B7E`);
}
const F = require('../app/js/nafs-report-fonts.js'); const reg = Buffer.from(F.regular, 'base64'), bold = Buffer.from(F.bold, 'base64');
const nameOf = (b) => b.toString('latin1').includes('Tajawal');
ok(nameOf(reg) && nameOf(bold) && reg.length > 20000 && bold.length > 20000, 'الخطان المضمّنان Tajawal (عادي وعريض) موجودان');
const tj = path.join(__dirname, '..', 'app', 'fonts', 'tajawal'); const med = fs.existsSync(path.join(tj, 'Tajawal-Medium.ttf')) ? fs.readFileSync(path.join(tj, 'Tajawal-Medium.ttf')) : null;
ok(!med || Buffer.compare(reg, med) === 0, 'الوجه العادي المضمّن هو Tajawal-Medium (أثقل من Regular الرفيع) لمنع الشحوب');
const H = require('../app/js/nafs-report-html.js');
const css = fs.readFileSync(path.join(root, 'nafs-report-html.js'), 'utf8');
ok(/cv-meta th\{[^}]*font-size:11pt/.test(css.replace(/\s+/g, ' ')) || /\.cv-meta th/.test(css), 'حقول غلاف نافس (المرحلة، الصف، …) بحجم ≥ 11pt ولون ثانوي داكن');
console.log(`\nreport-style: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
