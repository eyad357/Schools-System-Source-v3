/* ════════════════════════════════════════════════════════════
   SelfEvalHtml — مُخرِج HTML/PDF لـ«التقرير التحليلي للتقويم الذاتي»
   ────────────────────────────────────────────────────────────
   لا يحتوي هذا الملف على أي محتوى للتقرير. محتوى التقرير (النصوص والأرقام والجداول والأقسام) يُبنى مرة واحدة فقط
   في report-docx.js (SelfEvalReport.make) بواجهة مكتبة docx. هنا نوفّر «مكتبة docx بديلة» تقبل الواجهة نفسها
   (Document / Paragraph / TextRun / Table / ImageRun …) وتُنتج HTML عربيًا RTL مهيأً للطباعة إلى PDF.
   النتيجة: Word وPDF يُبنيان من نفس الشيفرة ونفس النموذج، فلا يمكن أن تختلف الأرقام أو الأقسام بينهما.

   • النص يبقى نصًا (قابل للبحث والتحديد والنسخ) — لا صور للصفحات.
   • الترويسة والتذييل وترقيم الصفحات عبر @page margin boxes (counter(page) / counter(pages)).
   • الأقسام الأفقية عبر الصفحات المسماة (@page land).
   • أي خيار docx لا يدعمه هذا المُخرِج يُسجَّل في unknown ويفحصه الاختبار، حتى لا يتباعد الشكلان بصمت.
   الوحدة بلا اعتماد على DOM (تعمل في المتصفح وNode).
   ════════════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./report-docx.js'));
  else root.SelfEvalHtml = factory(root.SelfEvalReport);
})(typeof self !== 'undefined' ? self : this, function (SelfEvalReport) {
  'use strict';

  const esc = (s) => String(s == null ? '' : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const pt = (twips) => Math.round(twips / 20 * 100) / 100;
  const hex = (c) => (c && /^[0-9A-Fa-f]{6}$/.test(c) ? '#' + c : null);

  function toBase64(bytes) {
    if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
    let s = ''; const CH = 0x8000;
    for (let i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    return btoa(s);
  }

  /** أبعاد صورة PNG/JPEG الأصلية (بكسل) من بايتاتها. */
  function imgDims(b) {
    if (b[0] === 0x89 && b[1] === 0x50) return { type: 'png', w: ((b[16] << 24) | (b[17] << 16) | (b[18] << 8) | b[19]) >>> 0, h: ((b[20] << 24) | (b[21] << 16) | (b[22] << 8) | b[23]) >>> 0 };
    let i = 2;
    while (i < b.length) { if (b[i] !== 0xFF) { i++; continue; } const m = b[i + 1]; if (m >= 0xC0 && m <= 0xC3) return { type: 'jpg', h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8] }; i += 2 + ((b[i + 2] << 8) | b[i + 3]); }
    return { type: 'jpg', w: 793, h: 100 };
  }
  const ALIGN = { START: 'start', CENTER: 'center', END: 'end', LEFT: 'left', RIGHT: 'right', JUSTIFIED: 'justify' };

  /** ينشئ مكتبة بديلة جديدة (حالتها: العناوين المجمّعة، والخيارات غير المدعومة). */
  function createDocx() {
    const unknown = new Set();
    const guard = (ctx, o, allowed) => { Object.keys(o || {}).forEach((k) => { if (!allowed.includes(k)) unknown.add(ctx + '.' + k); }); return o || {}; };
    const PAGE_CUR = { __page: 'page' }, PAGE_TOT = { __page: 'pages' };

    class TextRun {
      constructor(o) {
        this.o = guard('TextRun', o, ['text', 'children', 'font', 'rightToLeft', 'size', 'sizeComplexScript', 'bold', 'boldComplexScript', 'italics', 'italicsComplexScript', 'color', 'language']);
      }
      parts() { return this.o.children ? this.o.children : [this.o.text == null ? '' : this.o.text]; }
      text() { return this.parts().filter((p) => typeof p === 'string').join(''); }
      size() { return this.o.size ? this.o.size / 2 : null; }
      html() {
        const o = this.o, st = [];
        if (o.size) st.push(`font-size:${o.size / 2}pt`);
        if (o.bold) st.push('font-weight:700');
        if (o.italics) st.push('font-style:italic');
        if (hex(o.color)) st.push(`color:${hex(o.color)}`);
        const t = this.parts().map((p) => (typeof p === 'string' ? esc(p) : '')).join('');
        return `<span${st.length ? ` style="${st.join(';')}"` : ''}>${t}</span>`;
      }
    }

    class ImageRun {
      constructor(o) { this.o = guard('ImageRun', o, ['type', 'data', 'transformation', 'altText']); }
      text() { return ''; }
      size() { return null; }
      html() {
        const o = this.o, t = o.transformation || {};
        const mime = o.type === 'png' ? 'image/png' : o.type === 'gif' ? 'image/gif' : 'image/jpeg';
        const alt = o.altText && (o.altText.description || o.altText.title) || '';
        return `<img src="data:${mime};base64,${toBase64(o.data)}" alt="${esc(alt)}" style="width:${t.width}px;height:${t.height}px;max-width:100%">`;
      }
    }

    class Paragraph {
      constructor(o) {
        this.o = guard('Paragraph', o, ['children', 'bidirectional', 'alignment', 'heading', 'keepNext', 'keepLines', 'pageBreakBefore', 'spacing', 'numbering', 'shading', 'border', 'indent']);
        this.kids = this.o.children || [];
      }
      text() { return this.kids.map((k) => k.text()).join(''); }
      html(ctx) {
        const o = this.o, sp = o.spacing || {}, st = [], cls = [];
        const line = sp.line || 300;
        if (sp.lineRule === 'exact') st.push(`line-height:${pt(line)}pt`); else st.push(`line-height:${Math.round(line / 240 * 1000) / 1000}`);
        st.push(`margin:${pt(sp.before || 0)}pt 0 ${pt(sp.after == null ? 0 : sp.after)}pt`);
        if (o.alignment) st.push(`text-align:${Object.values(ALIGN).includes(o.alignment) ? o.alignment : 'start'}`);
        if (o.keepNext) st.push('break-after:avoid');
        if (o.keepLines !== false) st.push('break-inside:avoid');
        if (o.pageBreakBefore) st.push('break-before:page');
        if (o.shading && hex(o.shading.fill)) st.push(`background:${hex(o.shading.fill)}`);
        if (o.numbering) cls.push('bul');
        const sizes = this.kids.map((k) => k.size()).filter(Boolean);
        const empty = !this.kids.length || (this.text().trim() === '' && !this.kids.some((k) => k instanceof ImageRun));
        if (empty && sp.lineRule === 'exact') { st.push('overflow:hidden', 'font-size:1pt', `height:${pt(line)}pt`); }
        else if (sizes.length) st.push(`font-size:${sizes[0]}pt`);
        const inner = this.kids.map((k) => k.html()).join('') + (empty ? '&#8203;' : '');
        let tag = 'p', id = '';
        if (o.heading) {
          tag = o.heading; // 'h1' | 'h2' | 'h3'
          const text = this.text().trim();
          id = ` id="h${ctx.headings.length}"`;
          ctx.headings.push({ level: Number(tag.slice(1)), text, id: 'h' + ctx.headings.length });
        }
        return `<${tag}${id}${cls.length ? ` class="${cls.join(' ')}"` : ''} style="${st.join(';')}">${inner}</${tag}>`;
      }
    }

    class TableCell {
      constructor(o) { this.o = guard('TableCell', o, ['children', 'width', 'columnSpan', 'verticalAlign', 'shading', 'margins', 'borders']); }
      html(ctx, tb) {
        const o = this.o, st = [];
        if (o.verticalAlign) st.push('vertical-align:middle');
        if (o.shading && hex(o.shading.fill)) st.push(`background:${hex(o.shading.fill)}`);
        const m = o.margins; if (m) st.push(`padding:${pt(m.top || 0)}pt ${pt(m.right || 0)}pt ${pt(m.bottom || 0)}pt ${pt(m.left || 0)}pt`);
        const noBorder = o.borders && o.borders.top && o.borders.top.style === 'none';
        if (noBorder || !tb.bordered) st.push('border:none'); else st.push(`border:${tb.bw}pt solid ${tb.bc}`);
        const span = o.columnSpan && o.columnSpan > 1 ? ` colspan="${o.columnSpan}"` : '';
        return `<td${span} style="${st.join(';')}">${o.children.map((k) => k.html(ctx)).join('')}</td>`;
      }
    }
    class TableRow {
      constructor(o) { this.o = guard('TableRow', o, ['children', 'tableHeader', 'cantSplit', 'height']); }
      html(ctx, tb) {
        const o = this.o, st = [];
        if (o.cantSplit) st.push('break-inside:avoid');
        if (!tb.keepAll && o.children.some(cellHasKeep)) st.push('break-after:avoid');   // صف عنوان لا ينفصل عن الصف التالي (كتلة بعنوان)
        if (o.height) st.push(`height:${pt(o.height.value)}pt`);
        return `<tr${st.length ? ` style="${st.join(';')}"` : ''}>${o.children.map((c) => c.html(ctx, tb)).join('')}</tr>`;
      }
    }
    function cellHasKeep(c) { return (c.o.children || []).some((k) => k instanceof Paragraph && k.o.keepNext); }
    class Table {
      constructor(o) {
        this.o = guard('Table', o, ['rows', 'width', 'columnWidths', 'layout', 'visuallyRightToLeft', 'borders']);
        // جدول «بطاقة»: كل فقراته keepNext (يُبقى كاملًا في صفحة واحدة) كما في Word
        this.keep = this.o.rows.length > 0 && this.o.rows.every((r) => r.o.children.some(cellHasKeep));
      }
      html(ctx) {
        const o = this.o, b = o.borders && o.borders.top;
        const tb = { bordered: !!(b && b.style === 'single'), bw: b ? Math.max(0.5, b.size / 8) : 0.5, bc: (b && hex(b.color)) || '#CBD5E1', keepAll: this.keep };
        const total = o.width ? o.width.size : (o.columnWidths || []).reduce((a, c) => a + c, 0);
        const cols = (o.columnWidths || []).map((w) => `<col style="width:${pt(w)}pt">`).join('');
        const head = [], bodyRows = [];
        o.rows.forEach((r) => (r.o.tableHeader ? head : bodyRows).push(r.html(ctx, tb)));
        const st = [`width:${pt(total)}pt`, 'table-layout:fixed', 'border-collapse:collapse'];
        if (this.keep) st.push('break-inside:avoid');
        return `<table style="${st.join(';')}"><colgroup>${cols}</colgroup>${head.length ? `<thead>${head.join('')}</thead>` : ''}<tbody>${bodyRows.join('')}</tbody></table>`;
      }
    }

    const firstImage = (paras) => { for (const p of paras) for (const k of p.kids) if (k instanceof ImageRun) return k.o; return null; };
    class Header { constructor(o) { this.o = guard('Header', o, ['children']); } text() { return this.o.children.map((p) => p.text()).join(' '); } image() { return firstImage(this.o.children); } }
    class Footer {
      constructor(o) { this.o = guard('Footer', o, ['children']); }
      image() { return firstImage(this.o.children); }
      /** أجزاء التذييل: نصوص ورموز الصفحة */
      segments() {
        const out = [];
        this.o.children.forEach((p) => p.kids.forEach((k) => { if (k instanceof TextRun) k.parts().forEach((x) => out.push(x)); }));
        return out;
      }
    }
    class TableOfContents { constructor(title, o) { this.title = title; this.o = guard('TableOfContents', o, ['hyperlink', 'headingStyleRange']); } html(ctx) { ctx.tocAt = true; const m = /-(\d)$/.exec(String(this.o.headingStyleRange || '')); ctx.tocMax = m ? Math.min(3, +m[1]) : 2; return '<!--TOC-->'; } }

    class Document {
      constructor(o) {
        this.o = guard('Document', o, ['creator', 'title', 'subject', 'description', 'features', 'styles', 'numbering', 'sections']);
        this.o.sections.forEach((s) => guard('Section', s, ['properties', 'headers', 'footers', 'children']));
      }
    }

    const shim = {
      Document, Paragraph, TextRun, Table, TableRow, TableCell, ImageRun, Header, Footer, TableOfContents,
      PageNumber: { CURRENT: PAGE_CUR, TOTAL_PAGES: PAGE_TOT },
      WidthType: { DXA: 'dxa' }, AlignmentType: ALIGN, ShadingType: { CLEAR: 'clear' }, BorderStyle: { SINGLE: 'single', NONE: 'none' },
      HeadingLevel: { HEADING_1: 'h1', HEADING_2: 'h2', HEADING_3: 'h3' }, PageOrientation: { LANDSCAPE: 'landscape' },
      VerticalAlign: { CENTER: 'center' }, TableLayoutType: { FIXED: 'fixed' }, LevelFormat: { BULLET: 'bullet' },
      unknown,
    };

    /** يحوّل مستند docx البديل إلى صفحة HTML كاملة. opts.tocPages: أرقام صفحات عناصر الفهرس بالترتيب نفسه (عناوين المستوى 1–2) إن توفرت. */
    shim.render = function render(doc, opts = {}) {
      const ctx = { headings: [], tocAt: false, tocMax: 2 };
      const o = doc.o, secs = o.sections;
      const font = (o.styles && o.styles.default && o.styles.default.document && o.styles.default.document.run && o.styles.default.document.run.font) || { ascii: 'Arial' };
      const fam = `${font.ascii || 'Arial'}, "Segoe UI", Tahoma, "Noto Naskh Arabic", "DejaVu Sans", sans-serif`;
      const hStyle = {}; ((o.styles && o.styles.paragraphStyles) || []).forEach((s) => { hStyle[s.id] = s; });
      const h1b = hStyle.Heading1 && hStyle.Heading1.paragraph && hStyle.Heading1.paragraph.border && hStyle.Heading1.paragraph.border.bottom;
      // الغلاف = القسم الأول بلا ترويسة/تذييل؛ باقي الأقسام تتشارك ترويسة وتذييلًا واحدين
      const isRef = (s) => !!(s.headers && s.headers.default && s.headers.default.image && s.headers.default.image());
      const withHF = secs.find((s) => s.headers && s.headers.default && !isRef(s));
      const refSec = secs.find(isRef);
      const hdrText = withHF ? withHF.headers.default.text() : '';
      const ftrSegs = withHF && withHF.footers && withHF.footers.default ? withHF.footers.default.segments() : [];
      const ftrContent = ftrSegs.map((s) => (typeof s === 'string' ? `"${s.replace(/["\\]/g, '')}"` : s === PAGE_CUR ? 'counter(page)' : 'counter(pages)')).join(' ') || '""';
      const pg0 = (secs.find((s) => !isRef(s)) || secs[0]).properties.page, mg = pg0.margin;
      const st0 = o.styles || {}, hfSz = Object.assign({ head: 9, foot: 9 }, st0.hf || {}), tocSz = Object.assign({ l1: 11, l2: 10, l3: 9 }, st0.toc || {});
      const body = secs.map((s, si) => {
        const hasHF = !!(s.headers && s.headers.default);
        const land = s.properties.page.size && s.properties.page.size.orientation === 'landscape';
        const cls = ['sec', isRef(s) ? 'ref' : hasHF ? (land ? 'land' : 'port') : 'cover'].join(' ');
        const inner = s.children.map((k) => k.html(ctx)).join('');
        return `<section class="${cls}"${si ? ' style="break-before:page"' : ''}>${inner}</section>`;
      }).join('\n');
      let tocHtml = '';
      if (ctx.tocAt) {
        const items = ctx.headings.map((h, idx) => ({ h, idx })).filter((x) => x.h.level <= ctx.tocMax);
        tocHtml = '<nav class="toc">' + items.map((x, k) => {
          const pgn = opts.tocPages && opts.tocPages[k] ? String(opts.tocPages[k]) : ''; // tocPages بترتيب عناصر الفهرس (المستوى 1–2)
          return `<a class="l${x.h.level}" href="#${x.h.id}"><span class="t">${esc(x.h.text)}</span><span class="d"></span><span class="n">${pgn}</span></a>`;
        }).join('') + '</nav>';
      }
      const bodyFinal = body.replace('<!--TOC-->', tocHtml);
      // صفحات القالب الصوري (ترويسة/تذييل صورتان): صفحة مسماة بهوامش جانبية صفرية؛ الصورة تُدرج في صندوقَي الهامش وتُضبط بـ zoom على عرض الصفحة
      let refPage = '', refPad = '', refPre = '';
      if (refSec) {
        const sz = refSec.properties.page.size, rm = refSec.properties.page.margin, wPx = sz.width / 15;
        const box = (img, pos) => {
          if (!img) return '';
          const bytes = img.data instanceof Uint8Array ? img.data : Uint8Array.from(img.data), d = imgDims(bytes), mime = d.type === 'png' ? 'image/png' : 'image/jpeg';
          // الصورة تُغلَّف بـ SVG بحجم الصفحة (CSS px) لأن zoom وwidth لا يُصغّران صورة content في صندوق الهامش؛ البكسلات الأصلية تبقى كاملة الدقة
          const hPx = Math.round(wPx * d.h / d.w * 100) / 100, svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${Math.round(wPx * 100) / 100}" height="${hPx}" viewBox="0 0 ${Math.round(wPx * 100) / 100} ${hPx}"><image width="${Math.round(wPx * 100) / 100}" height="${hPx}" preserveAspectRatio="none" xlink:href="data:${mime};base64,${toBase64(bytes)}"/></svg>`;
          const url = `data:image/svg+xml;base64,${toBase64(new TextEncoder().encode(svg))}`; refPre += `<img src="${url}" alt="" style="position:absolute;left:0;top:0;width:1px;height:1px;opacity:0">`;
          return `@${pos}-center{content:url(${url});padding:0;margin:0;border:none;vertical-align:${pos === 'top' ? 'top' : 'bottom'}}`;
        };
        const hi = refSec.headers.default.image(), fi = refSec.footers && refSec.footers.default && refSec.footers.default.image ? refSec.footers.default.image() : null;
        refPage = `margin:${pt(rm.top)}pt 0 ${pt(rm.bottom)}pt 0;${box(hi, 'top')}${fi ? box(fi, 'bottom') : '@bottom-center{content:none}'}`;
        refPad = `section.ref{padding:0 ${pt(rm.left)}pt}`;
      }
      const txtBoxes = `@top-center{content:${JSON.stringify(hdrText)};font:${hfSz.head}pt ${fam};color:#4A596C;direction:rtl;width:100%;border-bottom:1.5pt solid #0D9488;padding-bottom:3pt;vertical-align:bottom}
 @bottom-center{content:${ftrContent};font:${hfSz.foot}pt ${fam};color:#4A596C;direction:rtl}`;
      const txtMargin = `${pt(mg.top)}pt ${pt(mg.right)}pt ${pt(mg.bottom)}pt ${pt(mg.left)}pt`, pgSize = `${pg0.size.width / 1440 * 2.54 * 10 | 0}mm ${pg0.size.height / 1440 * 2.54 * 10 | 0}mm`;
      // مع القالب الصوري: الصفحة الافتراضية = ترويسة/تذييل صوريان (SVG لا يعمل في صفحة مسماة)، والأقسام النصية (الأفقي) في صفحات مسماة بترويسة نصية
      const css = refSec ? `
@page{size:${pgSize};${refPage}}
@page txt{margin:${txtMargin};${txtBoxes}}
@page cover{margin:${txtMargin};@top-center{content:none;border:none}@bottom-center{content:none}}
@page land{size:A4 landscape;margin:${txtMargin};${txtBoxes}}
${refPad}` : `
@page{size:${pgSize};margin:${txtMargin};
 ${txtBoxes}}
@page cover{@top-center{content:none;border:none}@bottom-center{content:none}}
@page land{size:A4 landscape}`;
      const css2 = `
*{box-sizing:border-box}
html{-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{margin:0;font-family:${fam};font-size:11pt;color:#1B2B3F;direction:rtl;unicode-bidi:isolate}
section.cover{page:cover}section.port{page:${refSec ? 'txt' : 'auto'}}section.land{page:land}
table{direction:rtl}td{overflow-wrap:anywhere;word-break:normal}
thead{display:table-header-group}
p,h1,h2,h3{orphans:2;widows:2}
h1,h2,h3{font-weight:700}
${h1b ? `h1{border-bottom:${h1b.size / 8}pt solid #${h1b.color};padding-bottom:${pt((h1b.space || 0) * 20)}pt}` : ''}
.bul{position:relative;padding-inline-start:18pt}
.bul::before{content:"•";position:absolute;inset-inline-start:4pt}
img{vertical-align:top}
.toc{display:block}
.toc a{display:flex;align-items:baseline;gap:4pt;color:#1B2B3F;text-decoration:none;break-inside:avoid;line-height:1.5}
.toc a.l1{font-weight:700;margin-top:5pt;font-size:${tocSz.l1}pt}
.toc a.l2{padding-inline-start:18pt;font-size:${tocSz.l2}pt;color:#334155}
.toc a.l3{padding-inline-start:36pt;font-size:${tocSz.l3}pt;color:#334155;line-height:1.35}
.toc .t{flex:0 1 auto}
.toc .d{flex:1 1 auto;border-bottom:1px dotted #94A3B8;transform:translateY(-3pt);min-width:10pt}
.toc .n{flex:0 0 22pt;text-align:end;font-variant-numeric:tabular-nums}
`;
      const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>${esc(o.title || '')}</title><meta name="author" content="${esc(o.creator || '')}"><meta name="description" content="${esc(o.description || '')}">
<style>${css}${css2}</style></head><body>${refPre}${bodyFinal}</body></html>`;
      return { html, headings: ctx.headings, tocEntries: ctx.headings.filter((h) => h.level <= ctx.tocMax) };
    };
    return shim;
  }

  /** يبني HTML التقرير من نفس المُدخل الذي يُبنى منه ملف Word. */
  function build(input, opts) {
    const shim = createDocx();
    const make = (opts && opts.maker) || SelfEvalReport.make; // «تحليل نافس» يمرّر مُنشئ محتواه؛ الافتراضي تقرير التقويم الذاتي
    const built = make(shim, input);
    const r = shim.render(built.document, opts || {});
    return { html: r.html, summary: built.summary, headings: r.headings, tocEntries: r.tocEntries, unknown: [...shim.unknown] };
  }

  return { createDocx, build };
});
