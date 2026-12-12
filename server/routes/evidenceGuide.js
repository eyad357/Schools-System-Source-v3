'use strict';

/**
 * /api/evidence-guide — دليل الشواهد المرجعي (قراءة فقط).
 *
 *   GET /                  فهرس: لكل مؤشر (النص، الأعداد)
 *   GET /:code             التفاصيل الكاملة لمؤشر واحد (الوثائق، السجلات، الشواهد)
 *
 * منفصل تمامًا عن /api/files وعن مجلد الشواهد: لا كتابة ولا رفع ولا حذف هنا.
 */

const express = require('express');
const router = express.Router();
const guide = require('../services/evidenceGuideService');
const log = require('../../electron/utils/logger');

router.get('/', (req, res) => {
  try { res.json(guide.index()); }
  catch (err) { log.error('[evidence-guide] index failed:', err); res.status(500).json({ error: 'تعذر تحميل بيانات الدليل المرجعي.', reason: 'GUIDE_UNAVAILABLE' }); }
});

router.get('/:code', (req, res) => {
  try {
    const e = guide.get(req.params.code);
    if (!e) return res.status(404).json({ error: 'لا يوجد دليل لهذا المؤشر في الملفات المرجعية.', reason: 'NOT_IN_GUIDE' });
    res.json(e);
  } catch (err) {
    log.error('[evidence-guide] get failed:', err);
    res.status(500).json({ error: 'تعذر تحميل بيانات الدليل المرجعي.', reason: 'GUIDE_UNAVAILABLE' });
  }
});

module.exports = router;
