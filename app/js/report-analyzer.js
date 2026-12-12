/* ════════════════════════════════════════════════════════════
   REPORT ANALYZER — «التحليل والتقييم»
   ────────────────────────────────────────────────────────────
   Reads the Authority's "تقرير التقويم المدرسي - الذاتي" PDF after
   it has been rasterised page-by-page (pdf.js → canvas → pixels).

   Why pixels and not text/OCR
   ----------------------------
   The real report is produced by the Authority's web tool through
   jsPDF: every page is ONE embedded JPEG (confirmed with pdfimages:
   13 pages = 13 images, zero text objects). Text extraction therefore
   returns nothing, and a general OCR engine misreads this report's
   bold Arabic-UI digits often enough to be unsafe (measured: ~10% of
   percentages wrong, e.g. 99.25 read as 9.25, 85.25 as 65.25).

   What the report DOES have is a rigid, machine-generated layout:
     • each indicator row owns one solid status-coloured cell
       (green / blue / orange / red) holding the percentage;
     • the indicator number sits in a fixed column;
     • domains / standards are coloured bars with a % label above.
   So this module (1) finds those coloured blocks geometrically,
   (2) reads the digits with a small template (k-NN) classifier trained
   on the report's own font (app/js/report-glyphs.js), and
   (3) cross-checks every number against its colour band, the known
   indicator structure and the standard averages. Anything that does
   not pass is flagged "needs review" — it is never silently guessed.

   Arabic prose (the Authority's per-indicator recommendation) is NOT
   transcribed: its exact pixels are cropped and shown as-is, so it is
   always the Authority's own wording and never an OCR approximation.

   Input pages are plain {width,height,data:RGBA} objects, so this file
   has no DOM dependency and is unit-tested in Node
   (scripts/report-analyzer-test.js).
   ════════════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ReportAnalyzer = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ── Status vocabulary — exactly the report's own legend (page 1):
  //    التميز ≥90 · التقدم 75–<90 · الانطلاق 50–<75 · التهيئة <50
  const STATUS = {
    excellent: { key: 'excellent', ar: 'التميز',   min: 90, rgb: [6, 148, 85] },
    progress:  { key: 'progress',  ar: 'التقدم',   min: 75, rgb: [21, 112, 239] },
    launch:    { key: 'launch',    ar: 'الانطلاق', min: 50, rgb: [220, 104, 3] },
    prep:      { key: 'prep',      ar: 'التهيئة',  min: 0,  rgb: [217, 45, 32] },
  };
  const STATUS_ORDER = ['excellent', 'progress', 'launch', 'prep'];

  function statusForValue(v) {
    if (v >= 90) return 'excellent';
    if (v >= 75) return 'progress';
    if (v >= 50) return 'launch';
    return 'prep';
  }

  function classifyStatusColor(r, g, b) {
    let best = null, bestD = 75; // L1 distance tolerance (JPEG noise)
    for (let i = 0; i < 4; i++) {
      const c = STATUS[STATUS_ORDER[i]].rgb;
      const d = Math.abs(r - c[0]) + Math.abs(g - c[1]) + Math.abs(b - c[2]);
      if (d < bestD) { bestD = d; best = STATUS_ORDER[i]; }
    }
    return best;
  }

  // ── Generic connected components (8-connectivity) on a Uint8Array mask ──
  function components(mask, w, h) {
    const labels = new Int32Array(w * h);
    const comps = [];
    const stack = [];
    let next = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (!mask[i] || labels[i]) continue;
        next++;
        let x0 = x, x1 = x, y0 = y, y1 = y, area = 0;
        stack.length = 0; stack.push(i); labels[i] = next;
        while (stack.length) {
          const p = stack.pop();
          const px = p % w, py = (p / w) | 0;
          area++;
          if (px < x0) x0 = px; if (px > x1) x1 = px;
          if (py < y0) y0 = py; if (py > y1) y1 = py;
          for (let dy = -1; dy <= 1; dy++) {
            const ny = py + dy; if (ny < 0 || ny >= h) continue;
            for (let dx = -1; dx <= 1; dx++) {
              const nx = px + dx; if (nx < 0 || nx >= w) continue;
              const q = ny * w + nx;
              if (mask[q] && !labels[q]) { labels[q] = next; stack.push(q); }
            }
          }
        }
        comps.push({ id: next, x0, y0, x1, y1, area });
      }
    }
    return { comps, labels };
  }

  // ── Region → binary ink mask ──
  // style 'white': white text on a coloured cell; 'dark': dark text on light.
  function inkMask(page, x0, y0, x1, y1, style) {
    x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0));
    x1 = Math.min(page.width, Math.ceil(x1)); y1 = Math.min(page.height, Math.ceil(y1));
    const w = Math.max(0, x1 - x0), h = Math.max(0, y1 - y0);
    const m = new Uint8Array(w * h);
    const d = page.data, W = page.width;
    for (let y = 0; y < h; y++) {
      let o = ((y0 + y) * W + x0) * 4;
      for (let x = 0; x < w; x++, o += 4) {
        const r = d[o], g = d[o + 1], b = d[o + 2];
        if (style === 'white') { if (r > 165 && g > 165 && b > 165) m[y * w + x] = 1; }
        else { if (0.299 * r + 0.587 * g + 0.114 * b < 135) m[y * w + x] = 1; }
      }
    }
    return { w, h, m, ox: x0, oy: y0 };
  }

  // ── Glyph template features ──
  const GW = 12, GH = 18;
  function glyphFeature(region, c) {
    const sw = c.x1 - c.x0 + 1, sh = c.y1 - c.y0 + 1;
    const f = new Float32Array(GW * GH);
    for (let gy = 0; gy < GH; gy++) {
      const sy0 = c.y0 + Math.floor(gy * sh / GH), sy1 = c.y0 + Math.max(Math.floor((gy + 1) * sh / GH), Math.floor(gy * sh / GH) + 1);
      for (let gx = 0; gx < GW; gx++) {
        const sx0 = c.x0 + Math.floor(gx * sw / GW), sx1 = c.x0 + Math.max(Math.floor((gx + 1) * sw / GW), Math.floor(gx * sw / GW) + 1);
        let sum = 0, n = 0;
        for (let yy = sy0; yy < sy1; yy++) for (let xx = sx0; xx < sx1; xx++) { sum += region.m[yy * region.w + xx]; n++; }
        f[gy * GW + gx] = n ? sum / n : 0;
      }
    }
    return { f, aspect: sw / sh };
  }
  function packFeature(ft) {
    let s = '';
    for (let i = 0; i < ft.f.length; i++) s += Math.min(15, Math.round(ft.f[i] * 15)).toString(16);
    return s;
  }
  function unpackFeature(s) {
    const f = new Float32Array(s.length);
    for (let i = 0; i < s.length; i++) f[i] = parseInt(s[i], 16) / 15;
    return f;
  }

  // Splits an ink mask into glyph clusters (x-disjoint, left → right).
  // Components whose x-ranges overlap are one glyph ('%' = 2 circles + slash).
  function segment(region) {
    const { comps } = components(region.m, region.w, region.h);
    let hRef = 0;
    for (const c of comps) if (c.area >= 6) hRef = Math.max(hRef, c.y1 - c.y0 + 1);
    if (!hRef) return { clusters: [], hRef: 0 };
    const keep = comps.filter((c) => c.area >= Math.max(4, 0.012 * hRef * hRef));
    keep.sort((a, b) => a.x0 - b.x0);
    const clusters = [];
    for (const c of keep) {
      const last = clusters[clusters.length - 1];
      if (last && c.x0 <= last.x1) {
        last.x1 = Math.max(last.x1, c.x1); last.y0 = Math.min(last.y0, c.y0); last.y1 = Math.max(last.y1, c.y1);
        last.parts++;
      } else clusters.push({ x0: c.x0, x1: c.x1, y0: c.y0, y1: c.y1, parts: 1 });
    }
    return { clusters, hRef };
  }

  // ── Classifier ──
  function makeClassifier(db) {
    const items = db.items.map((it) => ({ c: it.c, a: it.a, f: unpackFeature(it.f) }));
    const AW = 40; // weight of the aspect-ratio term
    function dist(ft, it) {
      let s = 0;
      for (let i = 0; i < ft.f.length; i++) { const d = ft.f[i] - it.f[i]; s += d * d; }
      const da = ft.aspect - it.a;
      return s + AW * da * da;
    }
    return function classify(ft) {
      let best = null, bestD = Infinity, second = Infinity;
      for (const it of items) {
        const d = dist(ft, it);
        if (d < bestD) { if (best && best.c !== it.c) second = Math.min(second, bestD); best = it; bestD = d; }
        else if (it.c !== (best && best.c) && d < second) second = d;
      }
      // margin: how much closer the winner is than the best *different* class.
      return { ch: best ? best.c : '?', dist: bestD, margin: second === Infinity ? 1 : (second - bestD) / (second + 1e-6) };
    };
  }

  // Reads a short numeric string (digits . - %) from a region.
  // Returns { text, glyphs:[{ch,margin,dist}], minMargin, maxDist }.
  function readString(page, rect, style, classify, opt) {
    opt = opt || {};
    const region = inkMask(page, rect.x0, rect.y0, rect.x1, rect.y1, style);
    const { clusters, hRef } = segment(region);
    const glyphs = [];
    for (const c of clusters) {
      const w = c.x1 - c.x0 + 1, h = c.y1 - c.y0 + 1;
      // Small marks are decided by CONTEXT, not by guessing shapes: a percentage
      // string only ever contains '.', an indicator number only ever '-'.
      if (h < 0.45 * hRef) {
        glyphs.push({ ch: opt.mode === 'code' ? '-' : '.', margin: 1, dist: 0 });
        continue;
      }
      const ft = glyphFeature(region, c);
      const r = classify(ft);
      glyphs.push(r);
    }
    const text = glyphs.map((g) => g.ch).join('');
    let minMargin = 1, maxDist = 0;
    for (const g of glyphs) { minMargin = Math.min(minMargin, g.margin); maxDist = Math.max(maxDist, g.dist); }
    return { text, glyphs, minMargin: glyphs.length ? minMargin : 0, maxDist, hRef };
  }

  // Confidence gate for a classified glyph string. Tuned on leave-one-out
  // runs over the reference report (see scripts/report-analyzer-test.js).
  const MIN_MARGIN = 0.15;
  const MAX_DIST = 90;
  function stringConfident(r) { return r.glyphs.length > 0 && r.minMargin >= MIN_MARGIN && r.maxDist <= MAX_DIST; }

  function parsePercent(text) {
    const m = /^(\d{1,3}(?:\.\d{1,6})?)%$/.exec(text);
    if (!m) return null;
    const v = parseFloat(m[1]);
    return v >= 0 && v <= 100 ? v : null;
  }
  function parseCode(text) {
    return /^\d-\d-\d-\d{1,2}$/.test(text) ? text : null;
  }

  // ── Status-coloured blobs (cells, bars, pill) on a 2× downsampled map ──
  function statusBlobs(page) {
    const W = page.width, H = page.height, S = 2;
    const w = Math.floor(W / S), h = Math.floor(H / S);
    const map = new Uint8Array(w * h);           // 0 none, 1..4 status index+1
    const lab = new Uint8Array(w * h);
    const d = page.data;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = ((y * S) * W + x * S) * 4;
        const r = d[o], g = d[o + 1], b = d[o + 2];
        if (r > 235 && g > 235 && b > 235) continue;
        const k = classifyStatusColor(r, g, b);
        if (k) map[y * w + x] = STATUS_ORDER.indexOf(k) + 1;
      }
    }
    // Component labelling per status value (4-connectivity)
    const blobs = [];
    const seen = new Uint8Array(w * h);
    const stack = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const v = map[i];
        if (!v || seen[i]) continue;
        let x0 = x, x1 = x, y0 = y, y1 = y, area = 0;
        stack.length = 0; stack.push(i); seen[i] = 1;
        while (stack.length) {
          const p = stack.pop();
          const px = p % w, py = (p / w) | 0;
          area++;
          if (px < x0) x0 = px; if (px > x1) x1 = px;
          if (py < y0) y0 = py; if (py > y1) y1 = py;
          if (px > 0 && map[p - 1] === v && !seen[p - 1]) { seen[p - 1] = 1; stack.push(p - 1); }
          if (px < w - 1 && map[p + 1] === v && !seen[p + 1]) { seen[p + 1] = 1; stack.push(p + 1); }
          if (py > 0 && map[p - w] === v && !seen[p - w]) { seen[p - w] = 1; stack.push(p - w); }
          if (py < h - 1 && map[p + w] === v && !seen[p + w]) { seen[p + w] = 1; stack.push(p + w); }
        }
        const bw = (x1 - x0 + 1) * S, bh = (y1 - y0 + 1) * S;
        if (bw < 0.02 * W || bh < 0.012 * W) continue;
        // solid-ness: a status-coloured heading/line is thin; a block is dense.
        const fill = area * S * S / (bw * bh);
        if (fill < 0.55) continue;
        blobs.push({ status: STATUS_ORDER[v - 1], x0: x0 * S, y0: y0 * S, x1: (x1 + 1) * S, y1: (y1 + 1) * S, w: bw, h: bh });
      }
    }
    return blobs;
  }

  function classifyBlobs(page, blobs) {
    const W = page.width, H = page.height;
    const cells = [], bars = [], pills = [];
    for (const b of blobs) {
      const rw = b.w / W, rh = b.h / W;
      if (rw >= 0.09 && rw <= 0.17 && rh >= 0.055 && rh <= 0.12) cells.push(b);
      else if (rw >= 0.03 && rw <= 0.075 && rh >= 0.04 && b.y0 > 0.2 * H) bars.push(b);
      else if (rw >= 0.04 && rw <= 0.10 && rh >= 0.015 && rh <= 0.045 && b.y0 < 0.7 * H) pills.push(b);
    }
    cells.sort((a, c) => a.y0 - c.y0);
    bars.sort((a, c) => a.x0 - c.x0);
    return { cells, bars, pills };
  }

  // Trims the bottom of a recommendation box: scan down from `from` until a
  // blank gap (≥ gapPx all-light rows) — never past `limit`.
  function recommendationBottom(page, from, limit, xA, xB, gapPx) {
    const W = page.width, d = page.data;
    let lastInk = from, blank = 0;
    for (let y = from; y < Math.min(limit, page.height); y++) {
      let ink = false;
      for (let x = xA; x < xB; x += 2) {
        const o = (y * W + x) * 4;
        if (0.299 * d[o] + 0.587 * d[o + 1] + 0.114 * d[o + 2] < 238) { ink = true; break; }
      }
      if (ink) { lastInk = y; blank = 0; } else { blank++; if (blank > gapPx) break; }
    }
    return Math.min(limit, lastInk + 3);
  }

  // ── Per-page pass ───────────────────────────────────────────
  // Pages are analysed ONE AT A TIME so a 13-page report never needs all
  // 13 full-resolution bitmaps in memory at once (the caller renders a page,
  // calls analyzePage(), crops what it needs, then discards the bitmap).
  function makeContext(opts) {
    opts = opts || {};
    const db = opts.glyphs || (typeof ReportGlyphs !== 'undefined' ? ReportGlyphs : null);
    if (!db || !db.items || !db.items.length) throw new Error('GLYPH_DB_MISSING');
    return { classify: makeClassifier(db) };
  }

  function readValue(page, rect, style, ctx) {
    const r = readString(page, rect, style, ctx.classify);
    const value = parsePercent(r.text);
    return { raw: r.text, value, confident: value != null && stringConfident(r) };
  }

  // Returns { kind: 'table'|'summary'|'standards'|'other', ... } for one page.
  function analyzePage(page, ctx, pageIndex) {
    const W = page.width, H = page.height;
    const blobs = classifyBlobs(page, statusBlobs(page));
    const res = { pageIndex, width: W, height: H, kind: 'other', rows: [], bars: [], pill: null };

    if (blobs.cells.length) {
      res.kind = 'table';
      const cells = blobs.cells;
      cells.forEach((cell, ri) => {
        const cellH = cell.y1 - cell.y0;
        // percent: the first text line inside the coloured cell
        const inner = inkMask(page, cell.x0 + 0.006 * W, cell.y0 + 3, cell.x1 - 0.006 * W, cell.y1 - 3, 'white');
        let a = -1, b = -1;
        for (let y = 0; y < inner.h; y++) {
          let sum = 0; for (let x = 0; x < inner.w; x++) sum += inner.m[y * inner.w + x];
          if (sum > 0) { if (a < 0) a = y; b = y; }
          else if (a >= 0 && (y - b) > Math.max(3, 0.03 * cellH)) break;
        }
        const pctRect = a >= 0
          ? { x0: cell.x0 + 0.006 * W, x1: cell.x1 - 0.006 * W, y0: cell.y0 + 3 + a - 2, y1: cell.y0 + 3 + b + 3 }
          : null;
        const pct = pctRect ? readString(page, pctRect, 'white', ctx.classify) : { text: '', glyphs: [], minMargin: 0, maxDist: 0 };

        // code: fixed right-hand column
        const codeRect = { x0: 0.835 * W, x1: 0.945 * W, y0: cell.y0 + 0.2 * cellH, y1: cell.y1 - 0.2 * cellH };
        const code = readString(page, codeRect, 'dark', ctx.classify, { mode: 'code' });

        // recommendation box: from row bottom until the next row / blank gap
        const nextTop = cells[ri + 1] ? cells[ri + 1].y0 : H - 0.06 * H;
        const recBottom = recommendationBottom(page, cell.y1 + 2, nextTop - 6, Math.floor(0.2 * W), Math.floor(0.9 * W), Math.round(0.02 * W));

        const row = {
          page: pageIndex, rowIndex: ri,
          codeRaw: code.text, code: parseCode(code.text),
          valueRaw: pct.text, value: parsePercent(pct.text),
          colorStatus: cell.status, issues: [],
          rec: { page: pageIndex, x: 0.055, y: (cell.y1 + 1) / H, w: 0.89, h: Math.max(0.01, (recBottom - cell.y1) / H) },
          cellRegion: { page: pageIndex, x: cell.x0 / W, y: cell.y0 / H, w: (cell.x1 - cell.x0) / W, h: cellH / H },
          recCrop: `rec-${pageIndex}-${ri}.jpg`, cellCrop: `cell-${pageIndex}-${ri}.jpg`,
        };
        if (!row.code) row.issues.push('CODE_UNREADABLE');
        else if (!stringConfident(code)) row.issues.push('CODE_LOW_CONFIDENCE');
        if (row.value == null) row.issues.push('VALUE_UNREADABLE');
        else {
          if (!stringConfident(pct)) row.issues.push('VALUE_LOW_CONFIDENCE');
          if (statusForValue(row.value) !== row.colorStatus) row.issues.push('BAND_MISMATCH');
        }
        res.rows.push(row);
      });
      return res;
    }

    if (blobs.pills.length && blobs.bars.length >= 3) {
      res.kind = 'summary';
      const pill = blobs.pills[0];
      const v = readValue(page, { x0: pill.x0 + 0.006 * W, x1: pill.x1 - 0.006 * W, y0: pill.y0 + 3, y1: pill.y1 - 3 }, 'white', ctx);
      res.pill = { value: v.value, valueRaw: v.raw, colorStatus: pill.status, issues: [], cropKey: 'overall.jpg',
        labelRegion: { page: pageIndex, x: Math.max(0, (pill.x0 - 0.01 * W) / W), y: (pill.y0 - 0.008 * W) / H, w: (pill.x1 - pill.x0 + 0.02 * W) / W, h: (pill.y1 - pill.y0 + 0.016 * W) / H } };
      if (v.value == null) res.pill.issues.push('VALUE_UNREADABLE');
      else {
        if (!v.confident) res.pill.issues.push('VALUE_LOW_CONFIDENCE');
        if (statusForValue(v.value) !== pill.status) res.pill.issues.push('BAND_MISMATCH');
      }
      res.regions = {
        cycle: { page: pageIndex, x: 0.62, y: 0.083, w: 0.33, h: 0.026 },
        schoolCard: { page: pageIndex, x: 0.055, y: 0.146, w: 0.89, h: 0.12 },
      };
    }
    if (blobs.bars.length >= 3) {
      if (res.kind === 'other') res.kind = blobs.bars.length >= 5 ? 'standards' : 'other';
      blobs.bars.forEach((bar, bi) => {
        const v = readValue(page, { x0: bar.x0 - 0.03 * W, x1: bar.x1 + 0.03 * W, y0: bar.y0 - 0.052 * W, y1: bar.y0 - 0.004 * W }, 'dark', ctx);
        const item = { x0: bar.x0, x1: bar.x1, y1: bar.y1, w: W, colorStatus: bar.status, valueRaw: v.raw, value: v.value, issues: [],
          cropKey: `bar-${pageIndex}-${bi}.jpg`,
          labelRegion: { page: pageIndex, x: Math.max(0, (bar.x0 - 0.03 * W) / W), y: (bar.y0 - 0.056 * W) / H, w: (bar.x1 - bar.x0 + 0.06 * W) / W, h: 0.056 * W / H } };
        if (v.value == null) item.issues.push('VALUE_UNREADABLE');
        else {
          if (!v.confident) item.issues.push('VALUE_LOW_CONFIDENCE');
          if (statusForValue(v.value) !== bar.status) item.issues.push('BAND_MISMATCH');
        }
        res.bars.push(item);
      });
    }
    return res;
  }

  // ── Cross-page assembly ─────────────────────────────────────
  function assemble(pageResults, opts) {
    opts = opts || {};
    const issues = [];
    const addIssue = (level, code, msg, ref) => issues.push({ level, code, msg, ref: ref || null });
    const out = { version: 1, pageCount: pageResults.length, overall: null, domains: [], standards: [], indicators: [], regions: {}, issues };

    const summary = pageResults.find((p) => p.kind === 'summary');
    const standardsPage = pageResults.find((p) => p.kind === 'standards');

    // indicators
    for (const pr of pageResults) if (pr.kind === 'table') for (const r of pr.rows) out.indicators.push(r);
    const seen = new Set();
    for (const r of out.indicators) {
      if (!r.code) continue;
      if (seen.has(r.code)) r.issues.push('CODE_DUPLICATE');
      seen.add(r.code);
      if (opts.expectedCodes && !opts.expectedCodes.has(r.code)) r.issues.push('CODE_NOT_IN_STRUCTURE');
    }
    const cmp = (a, b) => { const x = a.split('-').map(Number), y = b.split('-').map(Number); for (let i = 0; i < 4; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };
    for (let i = 1; i < out.indicators.length; i++) {
      const p = out.indicators[i - 1], c = out.indicators[i];
      if (p.code && c.code && cmp(p.code, c.code) >= 0 && !c.issues.includes('CODE_DUPLICATE')) c.issues.push('CODE_OUT_OF_ORDER');
    }

    // domain / standard ids come from the indicator codes
    const standardIds = {};
    for (const r of out.indicators) {
      if (!r.code) continue;
      const [d, s] = r.code.split('-');
      (standardIds[d] = standardIds[d] || new Set()).add(d + '-' + s);
    }
    const domainIds = Object.keys(standardIds).sort();

    // summary page
    if (summary) {
      out.overall = summary.pill;
      const rtl = summary.bars.slice().sort((a, c) => c.x0 - a.x0); // RTL: right-most = first domain
      rtl.forEach((bar, i) => out.domains.push({ id: domainIds[i] || String(i + 1), value: bar.value, valueRaw: bar.valueRaw, colorStatus: bar.colorStatus, issues: bar.issues, cropKey: bar.cropKey, labelRegion: bar.labelRegion }));
      if (domainIds.length && rtl.length !== domainIds.length) addIssue('warn', 'DOMAIN_COUNT_MISMATCH', `عدد المجالات في الرسم (${rtl.length}) لا يطابق المجالات في جداول المؤشرات (${domainIds.length}).`);
      out.regions = summary.regions || {};
    } else addIssue('error', 'SUMMARY_PAGE_NOT_FOUND', 'لم يُعثر على صفحة الأداء العام (التقدم العام ومجالات التقرير).');

    // standards page: bars → cards (bands sharing a baseline; split side-by-side cards at a large gap)
    if (standardsPage) {
      const W = standardsPage.width;
      const bars = standardsPage.bars.slice().sort((a, c) => a.y1 - c.y1);
      const bands = [];
      for (const b of bars) {
        const band = bands.find((x) => Math.abs(x.y1 - b.y1) < 0.015 * W);
        if (band) band.bars.push(b); else bands.push({ y1: b.y1, bars: [b] });
      }
      bands.sort((a, c) => a.y1 - c.y1);
      const groups = [];
      for (const band of bands) {
        const sorted = band.bars.slice().sort((a, c) => c.x0 - a.x0);
        const gaps = [];
        for (let i = 1; i < sorted.length; i++) gaps.push(sorted[i - 1].x0 - sorted[i].x0);
        const minGap = gaps.length ? Math.min(...gaps) : 0;
        let cur = [sorted[0]];
        for (let i = 1; i < sorted.length; i++) {
          if (gaps[i - 1] > 1.8 * minGap && sorted.length > 2) { groups.push(cur); cur = []; }
          cur.push(sorted[i]);
        }
        groups.push(cur);
      }
      groups.forEach((g, gi) => {
        const did = domainIds[gi];
        const stdList = did ? Array.from(standardIds[did]).sort((a, b) => Number(a.split('-')[1]) - Number(b.split('-')[1])) : [];
        if (did && stdList.length !== g.length) addIssue('warn', 'STANDARD_COUNT_MISMATCH', `عدد معايير المجال ${did} في الرسم (${g.length}) لا يطابق جداول المؤشرات (${stdList.length}).`, did);
        g.forEach((bar, bi) => out.standards.push({ id: stdList[bi] || (did ? did + '-?' : '?'), domainId: did || null, value: bar.value, valueRaw: bar.valueRaw, colorStatus: bar.colorStatus, issues: bar.issues.slice(), cropKey: bar.cropKey, labelRegion: bar.labelRegion }));
      });
    } else addIssue('warn', 'STANDARDS_PAGE_NOT_FOUND', 'لم يُعثر على صفحة أداء المدرسة وفق المعايير.');

    // soft cross-check: a standard score should sit near the mean of its indicators
    for (const st of out.standards) {
      if (st.value == null) continue;
      const inds = out.indicators.filter((r) => r.code && r.value != null && r.code.split('-').slice(0, 2).join('-') === st.id);
      if (!inds.length) continue;
      const mean = inds.reduce((s, r) => s + r.value, 0) / inds.length;
      st.indicatorMean = Math.round(mean * 100) / 100;
      if (Math.abs(mean - st.value) > 6) st.issues.push('STANDARD_INCONSISTENT');
    }

    if (!out.indicators.length) addIssue('error', 'NO_INDICATORS', 'لم يُعثر على أي مؤشرات في التقرير.');
    if (!out.overall) addIssue('error', 'NO_OVERALL', 'تعذّر تحديد التقدم العام للمدرسة.');
    return out;
  }

  // Regions of one analysed page that the UI should crop to JPEG while the
  // page bitmap is still in memory: [{ name, region:{page,x,y,w,h} (fractions) }].
  function cropJobs(pr) {
    const jobs = [];
    for (const r of pr.rows) { jobs.push({ name: r.recCrop, region: r.rec }); jobs.push({ name: r.cellCrop, region: r.cellRegion }); }
    if (pr.pill) jobs.push({ name: pr.pill.cropKey, region: pr.pill.labelRegion });
    for (const b of pr.bars) jobs.push({ name: b.cropKey, region: b.labelRegion });
    if (pr.regions) { jobs.push({ name: 'cycle.jpg', region: pr.regions.cycle }); jobs.push({ name: 'school-card.jpg', region: pr.regions.schoolCard }); }
    return jobs;
  }

  // Convenience for tests / non-streaming callers.
  function analyze(pages, opts) {
    const ctx = makeContext(opts);
    return assemble(pages.map((p, i) => analyzePage(p, ctx, i)), opts);
  }

  return {
    STATUS, STATUS_ORDER, statusForValue, analyze, analyzePage, assemble, makeContext, cropJobs,
    // exposed for the glyph-training script and unit tests
    _internal: { inkMask, segment, glyphFeature, packFeature, unpackFeature, makeClassifier, readString, statusBlobs, classifyBlobs, parsePercent, parseCode, stringConfident, GW, GH },
  };
});
