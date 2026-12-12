/* ════════════════════════════════════════════════════════════
   OfficeFinalize — خطوة أخيرة على ملفات Word وPowerPoint المُصدَّرة (حزم OOXML) لإزالة سبب رسالة Word:
   «يحتوي هذا المستند على حقول قد تشير إلى ملفات أخرى. هل تريد تحديث الحقول؟»
   ────────────────────────────────────────────────────────────
   السبب الجذري (مُثبَت بفحص الملف الناتج، لا افتراضًا): مكتبة docx تكتب حقل الفهرس TOC فارغًا بعلامة w:dirty="true"،
   وكان التقرير يطلب features.updateFields فيكتب <w:updateFields> في settings.xml؛ فيسأل Word المستخدم عند كل فتح
   (الرسالة عامة لأي تحديث حقول وليست دليلًا على روابط خارجية؛ ولا توجد علاقات خارجية في الملفات).
   الإصلاح بلا حذف للفهرس: يُملأ حقل الفهرس نفسه بنتيجة مخزّنة (عناوين المستند كروابط داخلية لعلامات مرجعية)،
   وتُزال العلامتان (dirty/updateFields). يبقى الحقل حقيقيًا: «تحديث الحقل» اليدوي يضيف أرقام الصفحات متى شاء المستخدم.
   حقول ترقيم الصفحات في التذييل (PAGE/NUMPAGES) تبقى كما هي (لا تُطلق الرسالة).
   بلا DOM: يعمل على نص XML، ويستقبل JSZip من المستدعي (المتصفح: JSZip العام، الاختبارات: require('jszip')).
   ════════════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.OfficeFinalize = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const PARA = /<w:p>(?:(?!<\/w:p>)[\s\S])*<\/w:p>|<w:p [^>]*>(?:(?!<\/w:p>)[\s\S])*<\/w:p>/g;
  const textOf = (p) => [...p.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join('').trim();

  /** يعيد XML المستند بعد ملء الفهرس وإضافة العلامات المرجعية؛ ويعيد {xml, entries, tocs}. */
  /** opts.tocSizes: أحجام مداخل الفهرس بنصف النقطة [المستوى 1، المستوى 2، المستوى 3]؛ الافتراضي [22, 20, 20] (التقرير التحليلي). */
  function fillToc(xml, opts) {
    const TS = (opts && opts.tocSizes) || [22, 20, 20];
    let nextId = 9000, entries = 0, tocs = 0;
    const heads = []; // {level, name, text}
    // 1) علامات مرجعية حول كل عنوان (مستوى 1–3)
    xml = xml.replace(PARA, (p) => {
      const m = /<w:pStyle w:val="Heading([1-9])"\/>/.exec(p); if (!m) return p;
      const text = textOf(p); if (!text) return p;
      const id = nextId++, name = '_Toc' + (900000000 + id);
      heads.push({ level: +m[1], name, text });
      return p.replace(/(<\/w:pPr>)/, `$1<w:bookmarkStart w:id="${id}" w:name="${name}"/>`).replace(/<\/w:p>$/, `<w:bookmarkEnd w:id="${id}"/></w:p>`)
        .replace(/^(<w:p(?: [^>]*)?>)(?!<w:pPr>)/, `$1<w:bookmarkStart w:id="${id}" w:name="${name}"/>`).replace(/^(<w:p(?: [^>]*)?><w:bookmarkStart[^>]*\/>)<w:bookmarkStart[^>]*\/>/, '$1');
    });
    // 2) كل حقل TOC: يُملأ بنتيجة مخزّنة ويُزال dirty
    xml = xml.replace(/<w:sdt>(?:(?!<\/w:sdt>)[\s\S])*?<\/w:sdt>/g, (sdt) => {
      const ins = /<w:instrText[^>]*>\s*TOC\b([^<]*)<\/w:instrText>/.exec(sdt); if (!ins) return sdt;
      const range = /\\o\s+&quot;(\d)-(\d)&quot;/.exec(ins[1]); const lo = range ? +range[1] : 1, hi = range ? +range[2] : 3;
      const rows = heads.filter((h) => h.level >= lo && h.level <= hi);
      const body = rows.map((h) => `<w:p><w:pPr><w:bidi/><w:spacing w:before="${h.level === 1 ? 100 : 20}" w:after="20"/><w:ind w:start="${(h.level - 1) * 360}"/></w:pPr>`
        + `<w:hyperlink w:anchor="${h.name}" w:history="1"><w:r><w:rPr>${h.level === 1 ? '<w:b/><w:bCs/>' : ''}<w:sz w:val="${TS[Math.min(h.level, 3) - 1]}"/><w:szCs w:val="${TS[Math.min(h.level, 3) - 1]}"/><w:rtl/><w:lang w:val="ar-SA" w:bidi="ar-SA"/></w:rPr><w:t xml:space="preserve">${h.text}</w:t></w:r></w:hyperlink></w:p>`).join('');
      entries += rows.length; tocs++;
      let out = sdt.replace(/ w:dirty="true"/g, '');
      // النتيجة المخزّنة تدخل بين فقرة «separate» وفقرة «end»
      out = out.replace(/(<w:fldChar w:fldCharType="separate"\/><\/w:r><\/w:p>)(<w:p><w:r><w:fldChar w:fldCharType="end"\/>)/, `$1${body}$2`);
      return out;
    });
    return { xml, entries, tocs, headings: heads.length };
  }

  /** يعالج حزمة DOCX كاملة (Uint8Array/ArrayBuffer) ويعيد Uint8Array جديدًا. يرمي عند أي خلل (لا يُسلَّم ملف غير معالَج). */
  async function finalize(JSZip, data, opts) {
    if (!JSZip) throw new Error('OfficeFinalize: JSZip غير متاح');
    const zip = await JSZip.loadAsync(data);
    const docF = zip.file('word/document.xml'), setF = zip.file('word/settings.xml');
    if (!docF) throw new Error('OfficeFinalize: word/document.xml مفقود');
    const r = fillToc(await docF.async('string'), opts);
    if (/ w:dirty="true"/.test(r.xml)) throw new Error('OfficeFinalize: بقي حقل بعلامة dirty');
    zip.file('word/document.xml', r.xml);
    if (setF) { const s = (await setF.async('string')).replace(/<w:updateFields\b[^>]*\/>/g, ''); zip.file('word/settings.xml', s); }
    // قراءة تحقق: الحزمة المعاد كتابتها سليمة
    const out = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 }, mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
    const probs = await checkPackage(JSZip, out); if (probs.length) throw new Error('OfficeFinalize: حزمة DOCX غير سليمة: ' + probs.slice(0, 3).join(' | '));
    return out;
  }

  // ═══ فحص سلامة حزمة OOXML (يُشغَّل على كل ملف Office قبل تسليمه) ═══
  const dirOf = (p) => p.slice(0, p.lastIndexOf('/') + 1);
  const resolve = (base, target) => { if (target[0] === '/') return target.slice(1); const parts = (base + target).split('/'), out = []; parts.forEach((x) => { if (x === '..') out.pop(); else if (x && x !== '.') out.push(x); }); return out.join('/'); };
  /** يعيد قائمة مشكلات (فارغة = سليمة): XML غير صالح، علاقات خارجية/معلّقة، rId مستعمل غير معرَّف، تسجيلات Content-Types ناقصة أو زائدة، مسارات محلية. */
  async function checkPackage(JSZip, data) {
    const probs = []; const zip = await JSZip.loadAsync(data); const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
    const set = new Set(names);
    const ctF = zip.file('[Content_Types].xml'); if (!ctF) return ['[Content_Types].xml مفقود'];
    const ct = await ctF.async('string');
    const defaults = new Set([...ct.matchAll(/<Default\b[^>]*\bExtension="([^"]+)"/g)].map((m) => m[1].toLowerCase()));
    const overrides = new Set([...ct.matchAll(/<Override\b[^>]*\bPartName="([^"]+)"/g)].map((m) => m[1].slice(1)));
    overrides.forEach((o) => { if (!set.has(o)) probs.push('تسجيل Content-Types لجزء غير موجود: ' + o); });
    const hasDOM = typeof DOMParser !== 'undefined';
    for (const n of names) {
      if (n !== '[Content_Types].xml' && !overrides.has(n) && !defaults.has((n.split('.').pop() || '').toLowerCase())) probs.push('جزء بلا نوع محتوى: ' + n);
      if (!/\.(xml|rels)$/.test(n)) continue;
      const s = await zip.file(n).async('string');
      if (hasDOM) { const d = new DOMParser().parseFromString(s, 'application/xml'); if (d.getElementsByTagName('parsererror').length) probs.push('XML غير صالح: ' + n); }
      if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(s)) probs.push('محارف تحكم في ' + n);
      if (/(?:[A-Za-z]:\\|file:\/\/\/|\/home\/|\/Users\/)/.test(s)) probs.push('مسار محلي في ' + n);
      if (/^ppt\/slides\/slide\d+\.xml$/.test(n)) { const ids = [...s.matchAll(/<p:cNvPr\b[^>]*\bid="(\d+)"/g)].map((m) => m[1]); if (new Set(ids).size !== ids.length) probs.push('معرّفات أشكال مكررة في ' + n); }
      if (n.endsWith('.rels')) {
        const owner = n.replace('_rels/', '').replace(/\.rels$/, ''); const base = dirOf(owner);
        const ids = [...s.matchAll(/<Relationship\b[^>]*>/g)].map((m) => m[0]);
        const idList = ids.map((t) => (/\bId="([^"]+)"/.exec(t) || [])[1]);
        ids.forEach((t) => {
          const tg = (/\bTarget="([^"]*)"/.exec(t) || [])[1] || '';
          if (/TargetMode="External"/.test(t)) { probs.push('علاقة خارجية في ' + n + ': ' + tg.slice(0, 80)); return; }
          if (!set.has(resolve(base, tg))) probs.push('علاقة معلّقة في ' + n + ' → ' + tg);
        });
        const ownerF = zip.file(owner);
        if (ownerF && owner.endsWith('.xml')) {
          const os = await ownerF.async('string'); const used = new Set([...os.matchAll(/\br:(?:id|embed|link|pict)="([^"]+)"/g)].map((m) => m[1]));
          used.forEach((u) => { if (!idList.includes(u)) probs.push(owner + ' يستعمل rId غير معرَّف: ' + u); });
        }
      }
    }
    return probs;
  }

  /** يعيد ترتيب كل <a:p>: pPr واحد في المقدمة، وendParaRPr (إن وُجد) في النهاية. لا يغيّر النص ولا التنسيق. */
  function fixParagraphOrder(xml) {
    return xml.replace(/<a:p>([\s\S]*?)<\/a:p>/g, (m, body) => {
      const pprs = body.match(/<a:pPr\b(?:[^>]*\/>|[^>]*>[\s\S]*?<\/a:pPr>)/g) || [];
      const ends = body.match(/<a:endParaRPr\b(?:[^>]*\/>|[^>]*>[\s\S]*?<\/a:endParaRPr>)/g) || [];
      const okStart = pprs.length === 0 || (pprs.length === 1 && body.startsWith(pprs[0]));
      const okEnd = ends.length === 0 || (ends.length === 1 && body.endsWith(ends[0]));
      if (okStart && okEnd) return m;
      let rest = body;
      for (const x of pprs) rest = rest.replace(x, '');
      for (const x of ends) rest = rest.replace(x, '');
      return '<a:p>' + (pprs[0] || '') + rest + (ends.length ? ends[ends.length - 1] : '') + '</a:p>';
    });
  }


  /** يقسم محتوى عنصر XML إلى أبنائه المباشرين (نص كل ابن كاملًا) بعدّ العمق؛ يُرجع null إن لم يكن المحتوى متوازنًا. */
  function splitChildren(inner) {
    const out = []; const re = /<[^>]+>/g; let depth = 0, start = -1, m;
    while ((m = re.exec(inner))) {
      const t = m[0];
      if (/^<\?|^<!/.test(t)) continue;
      const closing = t.startsWith('</'), selfClosing = t.endsWith('/>');
      if (!closing && depth === 0) start = m.index;
      if (closing) depth--; else if (!selfClosing) depth++;
      if (depth < 0) return null;
      if (depth === 0 && start >= 0) { out.push(inner.slice(start, m.index + t.length)); start = -1; }
    }
    return depth === 0 ? out : null;
  }
  const localName = (x) => { const m = /^<(?:[\w.-]+:)?([\w.-]+)/.exec(x); return m ? m[1] : ''; };

  // ترتيب أبناء <c:ser> بحسب مخطط ISO/IEC 29500 (CT_BarSer / CT_LineSer / CT_RadarSer / CT_PieSer / CT_AreaSer / CT_ScatterSer)
  const SER_ORDER = {
    barChart: ['idx', 'order', 'tx', 'spPr', 'invertIfNegative', 'pictureOptions', 'dPt', 'dLbls', 'trendline', 'errBars', 'cat', 'val', 'shape', 'extLst'],
    bar3DChart: ['idx', 'order', 'tx', 'spPr', 'invertIfNegative', 'pictureOptions', 'dPt', 'dLbls', 'trendline', 'errBars', 'cat', 'val', 'shape', 'extLst'],
    lineChart: ['idx', 'order', 'tx', 'spPr', 'marker', 'dPt', 'dLbls', 'trendline', 'errBars', 'cat', 'val', 'smooth', 'extLst'],
    radarChart: ['idx', 'order', 'tx', 'spPr', 'marker', 'dPt', 'dLbls', 'cat', 'val', 'extLst'],
    pieChart: ['idx', 'order', 'tx', 'spPr', 'explosion', 'dPt', 'dLbls', 'cat', 'val', 'extLst'],
    doughnutChart: ['idx', 'order', 'tx', 'spPr', 'explosion', 'dPt', 'dLbls', 'cat', 'val', 'extLst'],
    areaChart: ['idx', 'order', 'tx', 'spPr', 'pictureOptions', 'dPt', 'dLbls', 'trendline', 'errBars', 'cat', 'val', 'extLst'],
    scatterChart: ['idx', 'order', 'tx', 'spPr', 'marker', 'dPt', 'dLbls', 'trendline', 'errBars', 'xVal', 'yVal', 'smooth', 'extLst'],
  };
  const AXES = ['catAx', 'valAx', 'dateAx', 'serAx'];

  /** PowerPoint يرفض الرسم البياني المخالف للمخطط («وجد مشكلة في المحتوى ... وحذفه»). pptxgenjs يكتب:
   *  (1) عناصر <c:ser> بترتيب غير مطابق (dLbls قبل dPt)، (2) invertIfNegative داخل سلسلة غير عمودية (رادار)،
   *  (3) ثلاثة axId في مخطط له محوران فقط (المعرّف الثالث لمحور سلاسل غير موجود).
   *  الإصلاح بنيوي فقط: لا يمس القيم ولا النصوص ولا الألوان. يعيد النص نفسه إن لم يجد ما يُصلح. */
  function fixChartXml(xml) {
    const ids = new Set([...xml.matchAll(/<c:(?:catAx|valAx|dateAx|serAx)>\s*<c:axId val="(\d+)"/g)].map((m) => m[1]));
    return xml.replace(/<c:(barChart|bar3DChart|lineChart|radarChart|pieChart|doughnutChart|areaChart|scatterChart)>([\s\S]*?)<\/c:\1>/g, (whole, type, inner) => {
      const kids = splitChildren(inner); if (!kids) return whole;
      const order = SER_ORDER[type];
      let changed = false;
      const fixedKids = kids.map((k) => {
        const ln = localName(k);
        if (ln === 'axId' && ids.size) { const id = (/val="(\d+)"/.exec(k) || [])[1]; if (!ids.has(id)) { changed = true; return ''; } return k; }
        if (ln !== 'ser') return k;
        const open = /^<c:ser>/.exec(k); if (!open) return k;
        const body = k.slice(open[0].length, k.length - '</c:ser>'.length); const sk = splitChildren(body); if (!sk) return k;
        const keep = sk.filter((x) => { const n = localName(x); if (n === 'invertIfNegative' && !/^bar/.test(type)) { changed = true; return false; } return true; });
        const rank = (x) => { const i = order.indexOf(localName(x)); return i < 0 ? order.length : i; };
        const sorted = keep.map((x, i) => [x, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map((a) => a[0]);
        if (sorted.some((x, i) => x !== keep[i])) changed = true;
        return '<c:ser>' + sorted.join('') + '</c:ser>';
      });
      if (!changed) return whole;
      return `<c:${type}>${fixedKids.join('')}</c:${type}>`;
    });
  }

  /** PowerPoint: يحذف تسجيلات Content-Types لأجزاء غير موجودة (مكتبة pptxgenjs تكتب تسجيلًا لـ slideMaster لكل شريحة رغم وجود ماستر واحد)،
   *  ثم يتحقق من الحزمة. لا يمس الشرائح ولا الوسائط. يرمي عند بقاء أي مشكلة. */
  async function finalizePptx(JSZip, data) {
    if (!JSZip) throw new Error('OfficeFinalize: JSZip غير متاح');
    const zip = await JSZip.loadAsync(data); const ctF = zip.file('[Content_Types].xml'); if (!ctF) throw new Error('OfficeFinalize: [Content_Types].xml مفقود');
    const have = new Set(Object.keys(zip.files)); let ct = await ctF.async('string'); let removed = 0;
    ct = ct.replace(/<Override\b[^>]*\bPartName="([^"]+)"[^>]*\/>/g, (m, part) => { if (have.has(part.slice(1))) return m; removed++; return ''; });
    if (removed) zip.file('[Content_Types].xml', ct);
    // معرّفات الأشكال المكررة داخل الشريحة (pptxgenjs يعطي الجدول معرّفًا يتصادم مع نص آخر): يُعاد ترقيم التكرار فقط (يبقى الأول كما هو)
    let renumbered = 0;
    for (const n of Object.keys(zip.files).filter((x) => /^ppt\/slides\/slide\d+\.xml$/.test(x))) {
      const xml = await zip.file(n).async('string'); const seen = new Set(), all = [...xml.matchAll(/<p:cNvPr\b[^>]*\bid="(\d+)"/g)].map((m) => +m[1]);
      if (new Set(all).size === all.length) continue;
      let next = Math.max(...all) + 1;
      const fixed = xml.replace(/(<p:cNvPr\b[^>]*\bid=")(\d+)(")/g, (m, a, id, c) => { if (!seen.has(id)) { seen.add(id); return m; } renumbered++; return a + (next++) + c; });
      zip.file(n, fixed);
    }
    // ترتيب عناصر الفقرة: a:pPr يجب أن يكون أول عنصر وحيدًا في a:p. مكتبة pptxgenjs تكتب a:pPr قبل كل مقطع نصي (فيقع بعد a:r)،
    // وPowerPoint يرفض ذلك برسالة «وجد مشكلة في المحتوى / إصلاح». يُبقى أول pPr ويُنقل لمقدمة الفقرة وتُحذف البقية.
    for (const n of Object.keys(zip.files).filter((x) => /^ppt\/(slides|slideLayouts|slideMasters|notesSlides)\/[^/]+\.xml$/.test(x))) {
      const xml = await zip.file(n).async('string');
      const fixed = fixParagraphOrder(xml);
      if (fixed !== xml) zip.file(n, fixed);
    }
    // الرسوم البيانية: مطابقة المخطط (ترتيب عناصر السلسلة، محاور زائدة، invertIfNegative في الرادار)
    for (const n of Object.keys(zip.files).filter((x) => /^ppt\/charts\/chart\d+\.xml$/.test(x))) {
      const xml = await zip.file(n).async('string'); const fixed = fixChartXml(xml);
      if (fixed !== xml) zip.file(n, fixed);
    }
    // الملاحظات: (1) creationId فريد لكل ملاحظة (pptxgenjs يكرر نفس القيمة) (2) ثيم مستقل لـ notesMaster (PowerPoint يرفض ثيمًا مشتركًا بين ماسترين)
    {
      let k = 0;
      for (const n of Object.keys(zip.files).filter((x) => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(x))) {
        const xml = await zip.file(n).async('string');
        const fixed = xml.replace(/(<p14:creationId\b[^>]*\bval=")\d+(")/, (m, a, b) => a + (1024086991 + (++k) * 7919) + b);
        if (fixed !== xml) zip.file(n, fixed);
      }
      const nmRel = zip.file('ppt/notesMasters/_rels/notesMaster1.xml.rels');
      if (nmRel) {
        const r = await nmRel.async('string'); const m = r.match(/Target="\.\.\/theme\/(theme\d+\.xml)"/);
        let shared = false;
        if (m) {
          for (const f of Object.keys(zip.files).filter((x) => /^ppt\/slideMasters\/_rels\/.+\.rels$/.test(x))) {
            if ((await zip.file(f).async('string')).includes('/theme/' + m[1] + '"')) shared = true;
          }
        }
        if (shared) {
          let i = 2; while (zip.file('ppt/theme/theme' + i + '.xml')) i++;
          const nn = 'theme' + i + '.xml';
          zip.file('ppt/theme/' + nn, await zip.file('ppt/theme/' + m[1]).async('string'));
          zip.file('ppt/notesMasters/_rels/notesMaster1.xml.rels', r.replace('/theme/' + m[1] + '"', '/theme/' + nn + '"'));
          const ctF = zip.file('[Content_Types].xml'); let ct = await ctF.async('string');
          if (!ct.includes('/ppt/theme/' + nn)) ct = ct.replace('</Types>', '<Override PartName="/ppt/theme/' + nn + '" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/></Types>');
          zip.file('[Content_Types].xml', ct);
        }
      }
    }
    // ترتيب presentation.xml: sldMasterIdLst ثم notesMasterIdLst ثم sldIdLst (pptxgenjs يضع notesMasterIdLst بعد sldIdLst)
    const presF = zip.file('ppt/presentation.xml');
    if (presF) {
      const px = await presF.async('string'); const nm = px.match(/<p:notesMasterIdLst>[\s\S]*?<\/p:notesMasterIdLst>/);
      if (nm && px.indexOf(nm[0]) > px.indexOf('<p:sldIdLst')) {
        const moved = px.replace(nm[0], '').replace(/<\/p:sldMasterIdLst>/, '</p:sldMasterIdLst>' + nm[0]);
        zip.file('ppt/presentation.xml', moved);
      }
    }
    const out = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 }, mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' });
    const probs = await checkPackage(JSZip, out); if (probs.length) throw new Error('OfficeFinalize: حزمة PPTX غير سليمة: ' + probs.slice(0, 3).join(' | '));
    return out;
  }
  return { finalize, finalizeDocx: finalize, finalizePptx, fillToc, checkPackage, fixParagraphOrder, fixChartXml };
});
