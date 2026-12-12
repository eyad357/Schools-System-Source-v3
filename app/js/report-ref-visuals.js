/* ════════════════════════════════════════════════════════════
   ReportRefVisuals — رسوم ملف «خطة التحسين والتطوير» (القالب المرجعي): ترويسة الصفحة والمخططات العمودية.
   تُرسم بـ Canvas وتُسلَّم صورًا PNG (بايتات) تُدرج في Word وPDF بالمصدر نفسه.
   • المتصفح/Electron: يُستعمل canvas الصفحة. الاختبارات في Node: تُمرَّر createCanvas/loadImage من مكتبة canvas.
   • بلا Canvas (create يعيد null): يرجع المستدعي إلى ترويسة نصية وبلا مخططات صورية — لا شيء يُخترع.
   لا بيانات هنا: كل رقم يأتي من المستدعي (نتائج المدرسة المستخرجة من تقرير الهيئة).
   ════════════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./report-ref-assets.js'));
  else root.ReportRefVisuals = factory(root.ReportRefAssets);
})(typeof self !== 'undefined' ? self : this, function (ASSETS) {
  'use strict';

  const FONT = 'Arial, "Segoe UI", Tahoma, "DejaVu Sans", sans-serif';
  const BAR = { excellent: '#079455', progress: '#1570EF', launch: '#F0964B', prep: '#D92D20' };
  const r2 = (v) => Math.round(v * 100) / 100;
  const statusOf = (v) => (v == null ? null : v >= 90 ? 'excellent' : v >= 75 ? 'progress' : v >= 50 ? 'launch' : 'prep');

  function domCanvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
  function domLoad(src) { return new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; }); }
  function bytesOf(canvas) {
    if (typeof canvas.toBuffer === 'function') return new Uint8Array(canvas.toBuffer('image/png'));
    const b64 = canvas.toDataURL('image/png').split(',')[1], bin = atob(b64), out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r); ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h); ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r); ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
  }
  function wrap(ctx, text, maxW, maxLines) {
    const words = String(text).split(/\s+/).filter(Boolean), lines = []; let cur = '';
    words.forEach((w) => { const t = cur ? cur + ' ' + w : w; if (ctx.measureText(t).width <= maxW || !cur) cur = t; else { lines.push(cur); cur = w; } });
    if (cur) lines.push(cur);
    if (lines.length > maxLines) { const rest = lines.splice(maxLines - 1).join(' '); lines.push(rest); }
    return lines;
  }

  /** opts: { createCanvas(w,h), headerImg } — headerImg صورة الترويسة الثابتة بعد فك ترميزها. */
  function create(opts) {
    const mk = opts && opts.createCanvas; if (!mk) return null;
    const hdrImg = opts.headerImg || null;

    /** ترويسة الصفحة: الشريط والشعار (ثابتان) + «الإدارة العامة للتعليم بمنطقة:» + «مدرسة: <الاسم>» نصًّا حيًّا في الصورة. */
    function header(schoolName, region) {
      if (!hdrImg) return null;
      const W = ASSETS.header.w, H = ASSETS.header.h, c = mk(W, H), g = c.getContext('2d');
      g.drawImage(hdrImg, 0, 0, W, H);
      g.textBaseline = 'middle'; g.direction = 'rtl'; g.textAlign = 'right';
      g.fillStyle = '#FFFFFF'; g.font = 'bold 25px ' + FONT;
      g.fillText('الإدارة العامة للتعليم بمنطقة:' + (region ? ' ' + region : ''), 0.556 * W, 0.50 * H);
      g.fillStyle = '#FFFFFF'; g.font = 'bold 26px ' + FONT; g.fillText('مدرسة:', 0.70 * W, 0.815 * H);
      let size = 27; const name = String(schoolName || '');
      g.font = 'bold ' + size + 'px ' + FONT;
      const maxW = 0.30 * W; while (g.measureText(name).width > maxW && size > 17) { size -= 1; g.font = 'bold ' + size + 'px ' + FONT; }
      g.fillStyle = '#FFC000'; g.fillText(name, 0.64 * W, 0.815 * H);
      return { data: bytesOf(c), w: W, h: H, type: 'png' };
    }

    /** مخطط أعمدة بتصميم القالب: بطاقة بيضاء بحدود ناعمة وخطوط شبكة خفيفة وأعمدة ملوّنة بالمستوى وقيمة فوق كل عمود وتسمية تحتها؛ العنوان بنفسجي أعلى اليمين. */
    function chart(o) {
      const S = 2, W = Math.round((o.widthPx || 880) * S), H = Math.round((o.heightPx || 360) * S), c = mk(W, H), g = c.getContext('2d');
      g.fillStyle = '#FFFFFF'; g.fillRect(0, 0, W, H); g.direction = 'rtl';
      const items = o.items || [], n = Math.max(1, items.length);
      const topPad = (o.title ? 34 : 6) * S, cardX = 4 * S, cardY = topPad, cardW = W - 8 * S, cardH = H - topPad - 4 * S;
      if (o.title) { g.fillStyle = '#7A56A8'; g.font = '500 ' + 13 * S + 'px ' + FONT; g.textAlign = 'right'; g.textBaseline = 'middle'; g.fillText(o.title, W - 8 * S, 15 * S); }
      g.strokeStyle = '#E6E9EE'; g.lineWidth = 1.2 * S; roundRect(g, cardX, cardY, cardW, cardH, 14 * S); g.stroke();
      const padX = 26 * S, plotL = cardX + padX, plotR = cardX + cardW - padX, plotT = cardY + 26 * S, labH = 46 * S, plotB = cardY + cardH - labH;
      g.strokeStyle = '#E9EBEF'; g.lineWidth = S; g.setLineDash([3 * S, 3 * S]);
      for (let k = 0; k <= 5; k++) { const y = plotB - (plotB - plotT) * k / 5; g.beginPath(); g.moveTo(plotL, y); g.lineTo(plotR, y); g.stroke(); }
      g.setLineDash([]);
      const slot = (plotR - plotL) / n, bw = Math.max(20 * S, Math.min(slot * 0.30, 46 * S));
      items.forEach((it, k) => {
        const cx = plotR - slot * (k + 0.5), v = it.value == null ? null : Math.max(0, Math.min(100, it.value));
        if (v != null) {
          const bh = Math.max(2 * S, (plotB - plotT) * v / 100), x = cx - bw / 2, y = plotB - bh;
          g.fillStyle = BAR[it.status || statusOf(v)] || BAR.excellent;
          g.beginPath(); g.moveTo(x, plotB); g.lineTo(x, y + 4 * S); g.quadraticCurveTo(x, y, x + 4 * S, y); g.lineTo(x + bw - 4 * S, y); g.quadraticCurveTo(x + bw, y, x + bw, y + 4 * S); g.lineTo(x + bw, plotB); g.closePath(); g.fill();
          g.fillStyle = '#111111'; g.font = 'bold ' + 11 * S + 'px ' + FONT; g.textAlign = 'center'; g.textBaseline = 'alphabetic'; g.fillText(r2(v) + '%', cx, y - 6 * S);
        } else { g.fillStyle = '#8A94A3'; g.font = 'bold ' + 11 * S + 'px ' + FONT; g.textAlign = 'center'; g.textBaseline = 'alphabetic'; g.fillText('—', cx, plotB - 6 * S); }
        g.fillStyle = '#4B5563'; g.font = (n > 6 ? 9 : 10.5) * S + 'px ' + FONT; g.textAlign = 'center'; g.textBaseline = 'top';
        wrap(g, it.label || '', slot - 8 * S, 3).forEach((ln, j) => g.fillText(ln, cx, plotB + 10 * S + j * 13 * S));
      });
      return { data: bytesOf(c), w: Math.round(W / S), h: Math.round(H / S), type: 'png' };
    }
    return { header, chart };
  }

  /** تجهيز غير متزامن (فك ترميز صورة الترويسة الثابتة): في المتصفح تلقائيًا، وفي Node تُمرَّر createCanvas/loadImage. */
  async function preload(o) {
    o = o || {};
    const canDom = typeof document !== 'undefined' && typeof document.createElement === 'function';
    const createCanvas = o.createCanvas || (canDom ? domCanvas : null); if (!createCanvas) return null;
    const load = o.loadImage || (canDom ? domLoad : null);
    let headerImg = null;
    try { headerImg = load ? await load(ASSETS.header.src) : null; } catch (_) { headerImg = null; }
    return create({ createCanvas, headerImg });
  }
  return { create, preload, BAR };
});
