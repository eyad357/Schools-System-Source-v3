'use strict';

const express = require('express');
const evidenceService = require('../services/evidenceService');
const router = express.Router();

router.get('/', async (req, res) => {
  const { evidenceRoot, store } = req.app.locals;
  const data = await evidenceService.stats(evidenceRoot, store.school.school_type);
  // execRecentClearedAt is only consumed by the Executive Dashboard's "آخر
  // التحديثات" card to hide older entries from its own view; data.recentFiles
  // itself is untouched so every other consumer (e.g. the Home page's "آخر
  // الملفات المضافة" list) keeps working exactly as before.
  res.json({ ...data, execRecentClearedAt: store.execRecentClearedAt });
});

// DELETE /api/stats/exec-recent — clear ONLY the "آخر التحديثات" history shown
// on the Executive Dashboard. Never deletes files, evidence, indicators, or
// affects any completion/dashboard calculation.
router.delete('/exec-recent', (req, res) => {
  const clearedAt = req.app.locals.store.clearExecRecent();
  res.json({ success: true, clearedAt });
});

module.exports = router;
