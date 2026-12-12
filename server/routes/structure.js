'use strict';

const express = require('express');
const evidenceService = require('../services/evidenceService');
const router = express.Router();

router.get('/', (req, res) => {
  const { evidenceRoot, store } = req.app.locals;
  const { map, total } = evidenceService.indicatorMap(evidenceRoot, store.school.school_type);
  res.json({ indicatorMap: map, total, evidenceRoot });
});

module.exports = router;
