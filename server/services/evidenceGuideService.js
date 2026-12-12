'use strict';

/**
 * بيانات «دليل ربط المؤشرات بالوثائق والسجلات والشواهد» المرجعية.
 * مستخرجة مرة واحدة من ملفات PDF الأربعة إلى server/data/evidence-guide.json
 * (scripts/tools/build_evidence_guide.py)، فلا يُعاد تحليل أي PDF عند الضغط على زر الدليل.
 * هذه بيانات مرجعية للقراءة فقط: لا تُحفظ في مجلد الشواهد ولا تُحتسب شواهد مرفوعة.
 */

const fs = require('fs');
const path = require('path');

const DATA_FILE = path.join(__dirname, '..', 'data', 'evidence-guide.json');
const PDF_DIR = path.join(__dirname, '..', 'data', 'evidence-guide');

let cache = null;
function load() {
  if (cache) return cache;
  const data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  cache = data;
  return data;
}
function reset() { cache = null; }

const CODE_RE = /^\d-\d-\d-\d$/;

function index() {
  const d = load();
  return {
    version: d.version, generatedAt: d.generatedAt,
    files: Object.fromEntries(Object.entries(d.files).map(([k, v]) => [k, { pages: v.pages, indicatorCount: v.indicatorCount }])),
    indicators: Object.fromEntries(Object.entries(d.indicators).map(([code, e]) => [code, {
      code, domain: e.domain, standard: e.standard, text: e.text,
      counts: { documents: e.documents.length, records: e.records.length, evidences: e.evidences.length },
    }])),
  };
}
function get(code) {
  if (typeof code !== 'string' || !CODE_RE.test(code)) return null;
  const e = load().indicators[code];
  if (!e) return null;
  const { source, ...pub } = e; // موضع المصدر (الملف/الصفحة) لا يُعرض في الواجهة
  void source;
  return pub;
}
/** مسار ملف PDF المرجعي للمجال، أو null. المجال رقم 1–4 فقط؛ لا يُبنى المسار من مدخل المستخدم مباشرة. */
function pdfPath(domainId) {
  const f = load().files[String(domainId)];
  if (!f) return null;
  const p = path.join(PDF_DIR, path.basename(f.file));
  return fs.existsSync(p) ? p : null;
}

module.exports = { index, get, pdfPath, load, reset, CODE_RE };
