'use strict';

const fs = require('fs');
const path = require('path');
const log = require('../../electron/utils/logger');

const DEFAULTS = {
  school: {
    name: '', stage: '', admin_name: '', ministry_num: '',
    school_type: 'gov', setup_done: 0,
    logo_right: '', logo_left: '',
    evidence_root: '', // '' means "use default location"
  },
  settings: {
    auto_backup_interval: 'none', // none | daily | weekly
    backup_on_exit: 'false',
  },
  license: {
    key: '', checksum: '', expiresAt: '', activated: false,
  },
  audit: [], // { id, timestamp, action, target, indicator, details }
  backups: [], // { filename, created_at, type }
  _auditSeq: 0,
  // ISO timestamp of the last time the "آخر التحديثات" card on the Executive
  // Dashboard (لوحة المتابعة الشاملة) was cleared, or null if never cleared.
  // This never deletes files — GET /api/stats keeps returning every file's
  // real recentFiles entry; only that one card filters out anything at or
  // before this timestamp when it renders. See server/routes/stats.js.
  execRecentClearedAt: null,
  // المستهدفات التي تحددها المدرسة لكل مجال/معيار/مؤشر، مفصولة حسب «عائلة» هيكل
  // المعايير (gen = حكومية/أهلية، ec = الطفولة المبكرة، se = التربية الخاصة) لأن الرمز
  // نفسه قد يدل على مؤشر مختلف بين العائلات. الشكل: { gen: { 'indicator:1-1-1-1': { value, updatedAt } } }.
  // مستقلة تمامًا عن نتائج الهيئة: لا تُعدّل أي درجة ولا تصنيف أداء. تُحفظ في store.json
  // نفسه فتدخل في النسخ الاحتياطي والاستعادة تلقائيًا.
  targets: { gen: {}, ec: {}, se: {} },
  // ترتيب الملفات الذي يحدده المستخدم يدويًا داخل كل مؤشر (سحب الملف بالضغط المطوّل). الشكل:
  // { gen: { '1-1-1-1': ['a.pdf', 'b.jpg'] } } — مفصول حسب عائلة الهيكل مثل targets. أسماء فقط؛
  // لا يلمس الملفات نفسها، ويُحفظ في store.json فيدخل في النسخ الاحتياطي والاستعادة.
  fileOrder: { gen: {}, ec: {}, se: {} },
  // ترتيب الملفات اليدوي داخل الأقسام المستقلة («من نحن؟» / «سجل التقويم» /
  // «الاستبانات») — نفس آلية ترتيب المؤشرات تمامًا، بمفتاح الـsectionId.
  // الشكل: { about: ['a.pdf', 'مجلد/b.pdf'], ... }.
  sectionFileOrder: {},
};

class Store {
  constructor(filePath) {
    this.filePath = filePath;
    this.data = this._load();
  }

  _load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        const parsed = JSON.parse(raw);
        return { ...structuredClone(DEFAULTS), ...parsed };
      }
    } catch (err) {
      log.error('Failed to read store.json, starting fresh:', err.message);
    }
    return structuredClone(DEFAULTS);
  }

  /** Atomic write: write to a temp file then rename, so a crash mid-write never corrupts the store. */
  save() {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
      fs.renameSync(tmp, this.filePath);
    } catch (err) {
      log.error('Failed to save store.json:', err.message);
    }
  }

  get school() { return this.data.school; }
  updateSchool(patch) {
    Object.assign(this.data.school, patch);
    this.save();
    return this.data.school;
  }

  get settings() { return this.data.settings; }
  updateSettings(patch) {
    Object.assign(this.data.settings, patch);
    this.save();
    return this.data.settings;
  }

  get license() { return this.data.license; }
  updateLicense(patch) {
    Object.assign(this.data.license, patch);
    this.save();
    return this.data.license;
  }

  addAudit({ action, target = null, indicator = null, details = '' }) {
    this.data._auditSeq += 1;
    const entry = {
      id: this.data._auditSeq,
      timestamp: new Date().toISOString(),
      action, target, indicator, details,
    };
    this.data.audit.unshift(entry);
    // Cap history so the file never grows unbounded.
    if (this.data.audit.length > 5000) this.data.audit.length = 5000;
    this.save();
    return entry;
  }

  getAuditPage(page = 1, limit = 30) {
    const total = this.data.audit.length;
    const pages = Math.max(1, Math.ceil(total / limit));
    const start = (page - 1) * limit;
    return { logs: this.data.audit.slice(start, start + limit), total, pages };
  }

  clearAudit() {
    this.data.audit = [];
    this.save();
  }

  addBackupRecord(record) {
    this.data.backups.unshift(record);
    this.save();
  }

  removeBackupRecord(filename) {
    this.data.backups = this.data.backups.filter((b) => b.filename !== filename);
    this.save();
  }

  get backups() { return this.data.backups; }

  /** عائلة هيكل المعايير لنوع المدرسة الحالي. */
  static targetFamily(schoolType) { return schoolType === 'ec' ? 'ec' : schoolType === 'se' ? 'se' : 'gen'; }
  getTargets(family) {
    const t = this.data.targets;
    return (t && typeof t === 'object' && t[family] && typeof t[family] === 'object') ? t[family] : {};
  }
  setTarget(family, key, value) {
    if (!this.data.targets || typeof this.data.targets !== 'object') this.data.targets = { gen: {}, ec: {}, se: {} };
    if (!this.data.targets[family]) this.data.targets[family] = {};
    const entry = { value, updatedAt: new Date().toISOString() };
    this.data.targets[family][key] = entry;
    this.save();
    return entry;
  }
  /** @returns {boolean} هل كان هناك مستهدف محذوف. */
  clearTarget(family, key) {
    const bucket = this.getTargets(family);
    if (!Object.prototype.hasOwnProperty.call(bucket, key)) return false;
    delete bucket[key];
    this.save();
    return true;
  }

  /** @returns {string[]} أسماء الملفات بترتيب المستخدم (قد تحوي أسماء لم تعد موجودة؛ يتجاهلها العارض). */
  getFileOrder(family, code) {
    const b = this.data.fileOrder && this.data.fileOrder[family];
    const a = b && Array.isArray(b[code]) ? b[code] : [];
    return a.slice();
  }
  setFileOrder(family, code, names) {
    if (!this.data.fileOrder || typeof this.data.fileOrder !== 'object') this.data.fileOrder = { gen: {}, ec: {}, se: {} };
    if (!this.data.fileOrder[family]) this.data.fileOrder[family] = {};
    if (names && names.length) this.data.fileOrder[family][code] = names; else delete this.data.fileOrder[family][code];
    this.save();
  }
  /** يعدّل اسمًا داخل ترتيب مؤشر (إعادة تسمية) أو يحذفه (newName=null). */
  renameInFileOrder(family, code, oldName, newName) {
    const cur = this.getFileOrder(family, code); if (!cur.includes(oldName)) return;
    const next = newName ? cur.map((n) => (n === oldName ? newName : n)) : cur.filter((n) => n !== oldName);
    this.setFileOrder(family, code, next);
  }

  /** يزيل مجلدًا (ومحتوياته) من ترتيب مؤشر بعد حذفه. */
  removeFromFileOrderTree(family, code, rel) {
    const cur = this.getFileOrder(family, code);
    const next = cur.filter((n) => n !== rel && !n.startsWith(rel + '/'));
    if (next.length !== cur.length) this.setFileOrder(family, code, next);
  }

  // ── ترتيب الأقسام المستقلة (sectionFileOrder) — نفس عقد fileOrder أعلاه
  // لكن بمفتاح الـsectionId بدل رمز المؤشر، وبدون عائلات هيكل. ──
  getSectionFileOrder(sectionId) {
    const b = this.data.sectionFileOrder;
    const a = b && Array.isArray(b[sectionId]) ? b[sectionId] : [];
    return a.slice();
  }
  setSectionFileOrder(sectionId, names) {
    if (!this.data.sectionFileOrder || typeof this.data.sectionFileOrder !== 'object') this.data.sectionFileOrder = {};
    if (names && names.length) this.data.sectionFileOrder[sectionId] = names; else delete this.data.sectionFileOrder[sectionId];
    this.save();
  }
  renameInSectionFileOrder(sectionId, oldName, newName) {
    const cur = this.getSectionFileOrder(sectionId); if (!cur.includes(oldName)) return;
    const next = newName ? cur.map((n) => (n === oldName ? newName : n)) : cur.filter((n) => n !== oldName);
    this.setSectionFileOrder(sectionId, next);
  }
  removeFromSectionFileOrderTree(sectionId, rel) {
    const cur = this.getSectionFileOrder(sectionId);
    const next = cur.filter((n) => n !== rel && !n.startsWith(rel + '/'));
    if (next.length !== cur.length) this.setSectionFileOrder(sectionId, next);
  }

  get execRecentClearedAt() { return this.data.execRecentClearedAt; }
  /** Records "now" as the clear point for the Executive Dashboard's "آخر التحديثات" card. Files are untouched. */
  clearExecRecent() {
    this.data.execRecentClearedAt = new Date().toISOString();
    this.save();
    return this.data.execRecentClearedAt;
  }
}

module.exports = Store;
