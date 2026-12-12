'use strict';

/**
 * /api/targets — المستهدفات التي تحددها المدرسة (مجال / معيار / مؤشر).
 *
 *   GET    /                         { family, targets: { 'indicator:1-1-1-1': { value, updatedAt }, … } }
 *   PUT    /                         { level, id, value }  — يحفظ مستهدفًا (0–100)
 *   DELETE /:level/:id               يمسح المستهدف
 *
 * المستهدف مستقل عن نتيجة الهيئة: لا يقرأ هذا المسار أي نتيجة ولا يعدّلها.
 * التخزين في store.json (آلية حفظ بيانات المدرسة القائمة) فيُنسخ احتياطيًا ويُستعاد مع بقية البيانات.
 * لا توجد صلاحيات مستخدمين في التطبيق (مستخدم واحد مرخّص)، لذا لا يوجد ما يلزم تجاوزه أو احترامه هنا.
 */

const express = require('express');
const router = express.Router();
const Store = require('../store/store');
const evidenceService = require('../services/evidenceService');

const LEVELS = ['domain', 'standard', 'indicator'];
const LEVEL_LABEL = { domain: 'المجال', standard: 'المعيار', indicator: 'المؤشر' };

function knownIds(schoolType) {
  const codes = evidenceService.codesFor(schoolType);
  const domains = new Set(), standards = new Set(), inds = new Set();
  for (const c of codes) {
    const p = c.split('-');
    if (p.length !== 4) continue;
    domains.add(p[0]); standards.add(p[0] + '-' + p[1]); inds.add(c);
  }
  return { domain: domains, standard: standards, indicator: inds };
}

/** يقبل رقمًا أو نصًا رقميًا (0–100، حتى منزلتين عشريتين). يعيد الرقم أو null إن لم يصح. */
function parseTargetValue(v) {
  let n;
  if (typeof v === 'number') n = v;
  else if (typeof v === 'string') {
    const t = v.trim().replace(',', '.').replace('٫', '.');
    if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) return null;
    n = Number(t);
  } else return null;
  if (!Number.isFinite(n) || n < 0 || n > 100) return null;
  return Math.round(n * 100) / 100;
}

function resolveKey(req, level, id) {
  if (!LEVELS.includes(level)) return { error: 'مستوى غير صحيح.', reason: 'BAD_LEVEL' };
  const schoolType = req.app.locals.store.school.school_type;
  if (typeof id !== 'string' || !knownIds(schoolType)[level].has(id)) {
    return { error: `${LEVEL_LABEL[level]} غير معروف في هيكل المعايير الحالي.`, reason: 'UNKNOWN_ID' };
  }
  return { key: `${level}:${id}`, family: Store.targetFamily(schoolType) };
}

router.get('/', (req, res) => {
  const { store } = req.app.locals;
  const family = Store.targetFamily(store.school.school_type);
  res.json({ family, targets: store.getTargets(family) });
});

router.put('/', (req, res) => {
  const { store } = req.app.locals;
  const { level, id, value } = req.body || {};
  const k = resolveKey(req, level, id);
  if (k.error) return res.status(400).json({ error: k.error, reason: k.reason });
  const n = parseTargetValue(value);
  if (n == null) return res.status(400).json({ error: 'المستهدف يجب أن يكون نسبة بين 0 و100.', reason: 'BAD_VALUE' });
  const entry = store.setTarget(k.family, k.key, n);
  store.addAudit({ action: 'target_changed', target: LEVEL_LABEL[level], indicator: level === 'indicator' ? id : null, details: `${LEVEL_LABEL[level]} ${id}: المستهدف ${n}%` });
  res.json({ success: true, key: k.key, ...entry });
});

router.delete('/:level/:id', (req, res) => {
  const { store } = req.app.locals;
  const k = resolveKey(req, req.params.level, req.params.id);
  if (k.error) return res.status(400).json({ error: k.error, reason: k.reason });
  const removed = store.clearTarget(k.family, k.key);
  if (removed) store.addAudit({ action: 'target_changed', target: LEVEL_LABEL[req.params.level], indicator: req.params.level === 'indicator' ? req.params.id : null, details: `${LEVEL_LABEL[req.params.level]} ${req.params.id}: حُذف المستهدف` });
  res.json({ success: true, removed });
});

module.exports = router;
module.exports.parseTargetValue = parseTargetValue;
