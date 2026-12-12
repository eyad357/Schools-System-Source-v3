'use strict';

const chokidar = require('chokidar');
const path = require('path');
const log = require('../../electron/utils/logger');
const evidenceService = require('./evidenceService');
const evidenceIndex = require('./evidenceIndex');
const { EVALUATION_FOLDER_NAME, NAFS_FOLDER_NAME, GAT_FOLDER_NAME } = require('../../electron/utils/paths');

function isEvaluationData(p) {
  const seg = p.split(/[\\/]/);
  // «تقرير التقويم المدرسي/analysis» و«تحليل نافس/analysis» و«تحليل القدرات والتحصيلي/analysis»: بيانات تحليل لا مجلدات مؤشرات.
  return [EVALUATION_FOLDER_NAME, NAFS_FOLDER_NAME, GAT_FOLDER_NAME].some((name) => { const i = seg.indexOf(name); return i >= 0 && seg[i + 1] === 'analysis'; });
}

/**
 * Watches the evidence root recursively and calls onEvent({event, code, file})
 * whenever a file is added, removed, or changed inside a known indicator folder.
 * This is what makes manual Explorer edits (add/remove/rename files) show up
 * in the UI immediately via SSE, with zero configuration from the user.
 */
class EvidenceWatcher {
  constructor() {
    this.watcher = null;
    this.root = null;
    this.ready = false;
    this._rearm = null;
  }

  /** جاهزية المراقبة (بعد الفحص الأولي). الفهرس لا يُوثَق به قبلها. */
  isReady() { return this.ready; }

  start(evidenceRoot, onEvent) {
    this.stop();
    this.root = evidenceRoot;
    this.onEvent = onEvent;
    this.ready = false;
    evidenceIndex.setReady(false); // حتى تكتمل المراقبة: قراءة مباشرة من نظام الملفات (السلوك السابق)
    if (this._rearm) { clearTimeout(this._rearm); this._rearm = null; }

    this.watcher = chokidar.watch(evidenceRoot, {
      ignoreInitial: true,
      persistent: true,
      depth: 14,
      awaitWriteFinish: { stabilityThreshold: 400, pollInterval: 100 },
      // «تقرير التقويم المدرسي/analysis» (بيانات التحليل والصور المقتطعة) ليست مجلد مؤشر: لا حاجة لمراقبتها، وعلى ويندوز
      // تُبقي المراقبة مقابض مفتوحة داخلها فتمنع استبدال نتائج التحليل عند إعادة التحليل (EPERM/EBUSY).
      // الملفات المخفية وThumbs.db لم تعد مستبعدة من المراقبة (يعدّها العدّ الحالي ضمن ملفات المجلد فلا بد أن تُبطل الفهرس)،
      // لكنها تُستبعد من إشعارات الواجهة/التدقيق في _emit تمامًا كما كان.
      ignored: (p) => isEvaluationData(p),
    });

    this.watcher
      .on('add', (filePath) => this._emit('add', filePath))
      .on('unlink', (filePath) => this._emit('remove', filePath))
      .on('change', (filePath) => this._emit('change', filePath))
      // أحداث المجلدات: تؤثر على وجود المجلد/المحتوى في الفهرس فقط (لا إشعارات واجهة)
      .on('addDir', (dirPath) => { evidenceIndex.invalidateTree(dirPath); evidenceIndex.invalidateUp(path.dirname(dirPath), 12); })
      .on('unlinkDir', (dirPath) => { evidenceIndex.invalidateTree(dirPath); evidenceIndex.invalidateUp(path.dirname(dirPath), 12); })
      .on('ready', () => { this.ready = true; evidenceIndex.setReady(true); })
      .on('error', (err) => {
        log.error('Evidence watcher error:', err.message);
        // لا نثق بالفهرس بعد خطأ مراقبة (قد يكون فات حدث): قراءة مباشرة، ثم إعادة تشغيل المراقبة بعد مهلة
        this.ready = false; evidenceIndex.setReady(false);
        if (!this._rearm && this.onEvent) {
          this._rearm = setTimeout(() => { this._rearm = null; try { this.start(this.root, this.onEvent); } catch (e) { log.error('Evidence watcher re-arm failed:', e.message); } }, 30000);
          if (this._rearm.unref) this._rearm.unref();
        }
      });

    log.info('Evidence watcher started at', evidenceRoot);
  }

  _emit(event, filePath) {
    // الفهرس أولًا (قبل أي تصفية): أي ملف في المجلد — حتى المخفي/Thumbs.db — يغيّر ما يعدّه البرنامج.
    evidenceIndex.invalidateUp(path.dirname(filePath), 12);
    const base = path.basename(filePath);
    if (base.startsWith('.') || base === 'Thumbs.db') return; // لا إشعارات واجهة/تدقيق لها (كما كان)
    const code = evidenceService.codeFromPath(this.root, filePath);
    if (!code) return; // change outside any known indicator folder — ignore
    try {
      this.onEvent({ event, code, file: path.basename(filePath) });
    } catch (err) {
      log.error('Evidence watcher onEvent handler failed:', err.message);
    }
  }

  async restart(newRoot, onEvent) {
    this.start(newRoot, onEvent || this.onEvent);
  }

  async stop() {
    this.ready = false;
    evidenceIndex.setReady(false);
    if (this._rearm) { clearTimeout(this._rearm); this._rearm = null; }
    if (this.watcher) {
      // نلتقط المراقب القديم ونفرّغ المرجع قبل الانتظار: start() يستدعي stop() دون await، وإلا فإن السطر اللاحق
      // للانتظار كان يمسح مرجع المراقب الجديد الذي أنشأه start() للتو (فلا يمكن إيقافه لاحقًا).
      const old = this.watcher;
      this.watcher = null;
      await old.close();
    }
  }
}

module.exports = new EvidenceWatcher();
