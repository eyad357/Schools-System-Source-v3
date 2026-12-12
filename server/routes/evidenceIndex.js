'use strict';

const express = require('express');
const evidenceService = require('../services/evidenceService');
const evidenceIndex = require('../services/evidenceIndex');
const router = express.Router();

// GET /api/index/status — حالة فهرس الشواهد (في الذاكرة): موثوق؟ عدد المجلدات المفهرسة، عدّادات الإصابات/الإبطال.
router.get('/status', (req, res) => res.json(evidenceIndex.status()));

// GET /api/index/verify — مقارنة الفهرس بقراءة مباشرة مستقلة لنظام الملفات (لا يغيّر شيئًا).
router.get('/verify', async (req, res) => {
  const { evidenceRoot, store } = req.app.locals;
  try { res.json(await evidenceService.verifyIndex(evidenceRoot, store.school.school_type)); } catch (err) { res.status(500).json({ error: err.message }); }
});

// POST /api/index/rebuild — تفريغ الفهرس وإعادة بنائه من نظام الملفات (لا يلمس أي ملف شواهد).
router.post('/rebuild', async (req, res) => {
  const { evidenceRoot, store } = req.app.locals;
  try { res.json(await evidenceService.rebuildIndex(evidenceRoot, store.school.school_type)); } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
