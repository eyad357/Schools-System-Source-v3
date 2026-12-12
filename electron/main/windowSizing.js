'use strict';
/**
 * أحجام نافذة البرنامج بالنسبة للمساحة الفعلية للشاشة (بوحدات DIP، أي بعد تكبير Windows):
 * شاشة 1366×768 بتكبير 125% مساحتها ≈ 1093×574، وبتكبير 150% ≈ 910×480 — لذا لا تصحّ حدود ثابتة (1280×800 / أدنى 1024×640).
 * دالة صرفة بلا electron لتسهيل الاختبار.
 */
function computeSizing(workArea) {
  const wa = { width: Math.max(0, Math.floor(workArea && workArea.width || 1280)), height: Math.max(0, Math.floor(workArea && workArea.height || 800)) };
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  return {
    defaultWidth: clamp(Math.floor(wa.width * 0.96), 640, 1280),
    defaultHeight: clamp(Math.floor(wa.height * 0.94), 440, 800),
    minWidth: Math.min(1024, wa.width),                 // الواجهة تتحول لعمود واحد تحت 900px، فلا حاجة لفرض 1024 على شاشة أضيق
    minHeight: Math.min(560, wa.height),
    maxWidth: wa.width, maxHeight: wa.height,
  };
}
/** يقصّ حالة نافذة محفوظة (قد تعود من شاشة أكبر) لتناسب المساحة الحالية. */
function fitToWorkArea(bounds, workArea) {
  const w = Math.min(bounds.width, workArea.width), h = Math.min(bounds.height, workArea.height);
  return { width: w, height: h };
}
module.exports = { computeSizing, fitToWorkArea };
