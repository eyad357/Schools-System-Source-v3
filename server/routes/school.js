'use strict';

const express = require('express');
const router = express.Router();

router.get('/', (req, res) => {
  res.json(req.app.locals.store.school);
});

router.post('/', async (req, res) => {
  const { store } = req.app.locals;
  const patch = {};
  const allowed = ['name', 'stage', 'admin_name', 'ministry_num', 'school_type', 'setup_done', 'evidence_root'];
  for (const key of allowed) {
    if (Object.prototype.hasOwnProperty.call(req.body, key)) patch[key] = req.body[key];
  }

  // First-time registration safety net: setup_done can only be persisted as
  // truthy once the same required fields the setup wizard already checks
  // (اسم المدرسة / المرحلة الدراسية / إدارة التعليم — see completeSetup() in
  // app/index.html) are actually present. Ordinary Settings/info-card saves
  // never send setup_done, so this does not affect them.
  if (patch.setup_done) {
    const name = Object.prototype.hasOwnProperty.call(patch, 'name') ? patch.name : store.school.name;
    const stage = Object.prototype.hasOwnProperty.call(patch, 'stage') ? patch.stage : store.school.stage;
    const adminName = Object.prototype.hasOwnProperty.call(patch, 'admin_name') ? patch.admin_name : store.school.admin_name;
    if (!String(name || '').trim() || !String(stage || '').trim() || !String(adminName || '').trim()) {
      return res.status(400).json({ error: 'REQUIRED_FIELDS_MISSING', message: 'يرجى ملء الحقول المطلوبة' });
    }
  }

  const rootChanged = Object.prototype.hasOwnProperty.call(patch, 'evidence_root');
  const updated = store.updateSchool(patch);

  if (rootChanged) {
    await req.app.locals.setEvidenceRoot(patch.evidence_root);
    store.addAudit({ action: 'settings_changed', details: `تغيير مجلد الشواهد إلى: ${req.app.locals.evidenceRoot}` });
  } else {
    store.addAudit({ action: 'settings_changed', details: 'تحديث بيانات المدرسة' });
  }

  res.json({ success: true, school: updated });
});

module.exports = router;
