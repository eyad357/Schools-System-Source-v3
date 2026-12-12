'use strict';

/**
 * فهرس الشواهد في الذاكرة (المرحلة 2 من تحسين الأداء).
 * ─────────────────────────────────────────────────────────────
 * المشكلة: كل طلب إحصاءات/تقدّم كان يمرّ على كل المؤشرات (stat للمجلد + readdir + stat لكل ملف) ويكرّره الطلب التالي.
 * الحل: نتيجة قراءة كل مجلد مؤشر تُحفظ في الذاكرة فقط، ومصدر الحقيقة يبقى نظام الملفات نفسه (لا ملف فهرس على القرص،
 * فلا يمكن أن «يبقى قديمًا» بعد إغلاق البرنامج: كل تشغيل يبدأ بفهرس فارغ ويُبنى من الواقع).
 *
 * متى يُوثَق بالفهرس؟ فقط عندما تكون مراقبة الملفات جاهزة (setReady(true) من EvidenceWatcher بعد حدث ready).
 * قبل ذلك (أو بعد خطأ مراقبة، أو عند ضبط SCHOOL_APP_EVIDENCE_INDEX=off) يُقرأ نظام الملفات مباشرة كما كان سابقًا.
 *
 * الإبطال (Invalidation):
 *   • تعديلات البرنامج نفسه (رفع/حذف/إعادة تسمية) ⇒ invalidateDir فورًا بعد العملية.
 *   • تغييرات خارجية ⇒ أحداث المراقب (add/change/unlink/addDir/unlinkDir) ⇒ invalidateDir / invalidateTree.
 *   • شبكة أمان: عمر أقصى للفهرس (MAX_AGE_MS) ثم يُفرَّغ كاملًا ويُعاد بناؤه عند أول طلب (يلتقط أي حدث فاته المراقب).
 *   • تعارض سباق: نتيجة قراءة بدأت قبل إبطال المجلد لا تُخزَّن (نسخة المجلد تتغير عند الإبطال).
 *   • قراءة تعذّر فيها ملف (قفل/صلاحية) لا تُخزَّن (cacheable=false) فلا يثبت خطأ عابر.
 * وتُدمج الطلبات المتزامنة على المجلد نفسه في قراءة واحدة، وتُحفظ نتائج التجميع (stats/progress) مرتبطة بعدّاد إبطال عام.
 * التحقق وإعادة البناء: انظر verifyIndex/rebuildIndex في evidenceService (وواجهات /api/index/*).
 */

const path = require('path');

const MAX_AGE_MS = Math.max(1000, Number(process.env.SCHOOL_APP_EVIDENCE_INDEX_MAX_AGE_MS) || 5 * 60 * 1000);

const S = {
  ready: false,
  epochStart: Date.now(),
  anyGen: 0,            // يزداد مع أي إبطال (لنتائج التجميع)
  tainted: 0,           // يزداد عند قراءة غير قابلة للتخزين (ملف تعذّر) — نتائج التجميع المحسوبة أثناءها لا تُخزَّن
  treeGen: 0,           // يزداد مع إبطال شجرة/مسح كامل (لحماية القراءات الجارية)
  dirVer: new Map(),    // key -> رقم نسخة المجلد
  entries: new Map(),   // key -> { value, at }
  inflight: new Map(),  // key -> Promise
  memos: new Map(),     // memoKey -> { value, gen }
  memoInflight: new Map(),
  c: { hits: 0, misses: 0, bypass: 0, dedupe: 0, invalidations: 0, treeInvalidations: 0, clears: 0, memoHits: 0, memoMisses: 0, notCacheable: 0, expiries: 0 },
};

const disabled = () => String(process.env.SCHOOL_APP_EVIDENCE_INDEX || '').toLowerCase() === 'off';
function keyOf(dir) { const k = path.resolve(dir); return process.platform === 'win32' ? k.toLowerCase() : k; }
function verOf(key) { return S.treeGen + ':' + (S.dirVer.get(key) || 0); }
function isTrusted() { return S.ready && !disabled(); }

function maybeExpire() {
  if (Date.now() - S.epochStart > MAX_AGE_MS) { S.c.expiries++; clearAll('expired'); }
}

function setReady(v) {
  const was = S.ready; S.ready = !!v;
  if (was !== S.ready) clearAll(v ? 'watcher-ready' : 'watcher-not-ready');
}
function isReady() { return S.ready; }

function clearAll(reason) {
  S.entries.clear(); S.inflight.clear(); S.memos.clear(); S.memoInflight.clear(); S.dirVer.clear();
  S.treeGen++; S.anyGen++; S.epochStart = Date.now(); S.c.clears++; S.lastClearReason = reason || '';
}

function invalidateDir(dir) {
  if (!dir) return;
  const k = keyOf(dir);
  S.dirVer.set(k, (S.dirVer.get(k) || 0) + 1);
  S.entries.delete(k); S.inflight.delete(k); S.anyGen++; S.c.invalidations++;
}
// إبطال المجلد وآباءه (حتى `levels` مستوى): ملف داخل مجلد فرعي يغيّر قائمة المؤشر الأعلى (التي تشمل المجلدات الفرعية).
function invalidateUp(dir, levels) {
  if (!dir) return;
  let cur = path.resolve(dir);
  for (let i = 0; i <= (levels || 8); i++) {
    invalidateDir(cur);
    const up = path.dirname(cur);
    if (up === cur) break;
    cur = up;
  }
}
// إبطال كل مجلد تحت المسار (حذف/إنشاء مجلد أو مجلد أب)
function invalidateTree(prefix) {
  if (!prefix) return;
  const k = keyOf(prefix); const sep = path.sep;
  for (const key of [...S.entries.keys()]) if (key === k || key.startsWith(k + sep)) { S.entries.delete(key); S.inflight.delete(key); }
  for (const key of [...S.inflight.keys()]) if (key === k || key.startsWith(k + sep)) S.inflight.delete(key);
  S.treeGen++; S.anyGen++; S.c.treeInvalidations++;
}

/**
 * scan() يُرجع { value, cacheable }. يُرجع الدالة نسخة سطحية آمنة من القيمة {folderExists, files}.
 */
async function getListing(dir, scan) {
  const clone = (v) => ({ folderExists: v.folderExists, files: v.files.slice(), dirs: (v.dirs || []).slice() });
  if (!isTrusted()) { S.c.bypass++; return (await scan()).value; }
  maybeExpire();
  const key = keyOf(dir);
  const e = S.entries.get(key);
  if (e) { S.c.hits++; return clone(e.value); }
  const joined = S.inflight.get(key);
  if (joined) { S.c.dedupe++; return clone(await joined); }
  const ver = verOf(key);
  S.c.misses++;
  const p = (async () => {
    try {
      const r = await scan();
      if (r.cacheable && isTrusted() && verOf(key) === ver) S.entries.set(key, { value: r.value, at: Date.now() });
      else if (!r.cacheable) { S.c.notCacheable++; S.tainted++; }
      return r.value;
    } finally { if (S.inflight.get(key) === p) S.inflight.delete(key); }
  })();
  S.inflight.set(key, p);
  return clone(await p);
}

/** نتيجة تجميع (stats/progress) صالحة ما لم يحدث أي إبطال منذ حسابها. */
async function memo(memoKey, compute) {
  if (!isTrusted()) return compute();
  maybeExpire();
  const m = S.memos.get(memoKey);
  if (m && m.gen === S.anyGen) { S.c.memoHits++; return m.value; }
  const jk = memoKey + '#' + S.anyGen;
  const j = S.memoInflight.get(jk);
  if (j) return j;
  const gen = S.anyGen, taint = S.tainted; S.c.memoMisses++;
  const p = (async () => {
    try {
      const v = await compute();
      if (isTrusted() && S.anyGen === gen && S.tainted === taint) S.memos.set(memoKey, { value: v, gen });
      return v;
    } finally { if (S.memoInflight.get(jk) === p) S.memoInflight.delete(jk); }
  })();
  S.memoInflight.set(jk, p);
  return p;
}

/** للقراءة المتزامنة (indicatorMap): هل المجلد موجود حسب الفهرس؟ undefined إن لم يكن في الفهرس/غير موثوق. */
function peekFolderExists(dir) {
  if (!isTrusted()) return undefined;
  maybeExpire();
  const e = S.entries.get(keyOf(dir));
  return e ? e.value.folderExists : undefined;
}
function peekListing(dir) { const e = S.entries.get(keyOf(dir)); return e ? e.value : undefined; }

function status() {
  return { trusted: isTrusted(), watcherReady: S.ready, disabledByEnv: disabled(), maxAgeMs: MAX_AGE_MS, cachedFolders: S.entries.size, memoizedResults: S.memos.size, ageMs: Date.now() - S.epochStart, lastClearReason: S.lastClearReason || null, counters: { ...S.c } };
}

module.exports = { setReady, isReady, isTrusted, getListing, memo, invalidateDir, invalidateUp, invalidateTree, clearAll, peekFolderExists, peekListing, status, MAX_AGE_MS };
