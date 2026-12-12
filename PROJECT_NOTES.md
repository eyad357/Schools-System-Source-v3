# Release Notes — Production Cleanup Pass

This pass did **not** rewrite, redesign, or change any working behavior. It removed
verified-dead duplicate files, restored one missing packaging asset, and fixed one
incomplete file migration. Every change below was checked against the full
require()/reference graph and confirmed with the project's own verification suite.

## What changed

**Removed — verified dead duplicates of an older pre-migration layout** (none of these
were referenced by `electron/`, `server/`, `app/`, or `package.json`):
root-level `css/`, `js/`, `ipc/`, `main/`, `preload/`, `security/`, `services/`,
`store/`, `utils/`, `config/`, `routes/`, `data/`, `app.js`, `index.html`, root-level
`icon.ico`/`icon.png`/`icon-256.png`, root-level `installer.nsh`, and duplicate copies
of test scripts that already live in `scripts/` (the ones `package.json`'s `verify:*`
scripts actually run).

**Removed — internal development artifacts, not part of the shipped product:**
phase/migration/report `*.md` files, `POST-EXTRACT-CLEANUP.sh` (a one-time helper for
a tar.gz delivery step that's no longer needed), and the old
`PROJECT_PHASE6A_PPTX_HIGH_FIDELITY_FINAL.tar.gz` archive.

**Removed — unrelated dev-test files found inside the committed evidence folder**
(compiler-course PDFs, a robotics-sensor CSV, an unrelated training-acknowledgment
PDF, and a generic client-handling Word doc) that had nothing to do with school
evidence and were not referenced by any test.

**Kept, deliberately, after a test caught my initial mistake:** `scripts/viewer-lifecycle-test.js`
has a regression check that reads a real `.ppsx` file from
`معايير التقويم والاعتماد المدرسي/مجال الإدارة المدرسية/معيار التخطيط/مؤشر (1-1-1-1).../`.
That file (and its `.pptx` twin) is intentionally committed sample evidence, not demo
debris — it stays.

**Fixed — one incomplete migration:** `services/standardsService.js` was stranded at
the project root; its own `require('../../electron/utils/paths')` only resolves
correctly one level deeper. Moved to `server/services/standardsService.js` (no code
changes), along with the two dev scripts that depend on it
(`generate-standards-baseline.js`, `standards-contract-test.js`), which were
similarly stranded at the root, into `scripts/`.

**Added — a genuinely missing, documented piece:** `resources/evidence-template/`.
`package.json`'s `extraResources`, `build/installer.nsh`, and the README all reference
this folder (an empty copy of the official 52-indicator structure, "ships with zero
real files" per `installer.nsh`'s own comment) — it simply wasn't present in the
delivered project. Rebuilt it directly from the official structure ZIP you provided,
folders only, no files, matching `server/data/evidence-manifest.json` exactly.

## Known pre-existing item (not touched, not caused by this pass)

`npm run verify:viewer` (`scripts/viewer-integration-test.js`) reads sample fixture
files from an absolute path, `/home/claude/testfiles/`, that is specific to the
original developer's machine and was never included in any delivered version of this
project. This dependency pre-dates this cleanup and is unrelated to it — flagging it
here since it means that one verification script can't run standalone by itself
elsewhere.

## V2 — two production fixes (post real-world testing)

**Fix 1 — School Stage dropdown.** The first-launch setup form's `#sw-stage`
select had 5 options; restricted to exactly `ابتدائي` / `متوسط` / `ثانوي`, as a
closed dropdown (no free text). The two other places Stage appears — the
school-info panel (`#sstage`) and settings (`#set-stage`) — previously used a
different, inconsistent spelling (`ابتدائية`/`متوسطة`/`ثانوية`); aligned them
to the same 3 values so a value saved at setup round-trips correctly when
viewed/edited later. Confirmed via `server/routes/school.js` that `stage` is
stored as a free-form string (no server-side whitelist to update), and via
the test suite (`scripts/*-test.js`) that the backend/tests already used
`stage: 'ثانوي'` — the old dropdown text was actually the inconsistent one.

**Fix 2 — official evidence folder must exist right after install, not just
after first launch.** `build/installer.nsh`'s `customInstall` macro (already
present, unchanged in logic) copies `resources/evidence-template` into the
live `معايير التقويم والاعتماد المدرسي\` folder at install time. That part was
already correct. The real bug: `resources/evidence-template` contained only
*empty* directories, and electron-builder's file-based `extraResources` /
`files` copying only materializes directories that contain at least one
matched file — so the folder was never actually staged into the built app,
and there was nothing for the installer to copy. Verified this directly by
building the real installer and inspecting the staged `win-unpacked`
output — `resources/evidence-template` was present in source but absent from
the built package.

Fixed by adding one placeholder file (`_placeholder.txt`) to each of the 52
leaf (indicator) folders in `resources/evidence-template`, and updating
`customInstall` to delete every `_placeholder.txt` from the *live* folder
right after copying (via `cmd.exe /c del /s /q`, bundled `nsExec` plugin),
so the live tree a school actually uses ends up with zero real files, same
as documented — `evidenceService.listFiles()` does not filter dotfiles or
otherwise distinguish placeholders from real evidence, so leaving one behind
would have shown up as a phantom file. (First attempt used a dot-prefixed
name, `.gitkeep`; that turned out to be silently excluded by
electron-builder's glob matcher, which doesn't match dotfiles by default —
switching to a non-dot name fixed it. Confirmed by re-inspecting the staged
build output: 52/52 indicator folders present.)

Verified end-to-end at the build level: rebuilt the real Windows installer
in this environment (electron-builder + Wine + wine32, from a completely
clean state) — `npm run build` succeeds, and the staged package
(`release/win-unpacked/resources/evidence-template`) now contains the full
52-indicator structure. Also confirmed, by reading electron-builder's own
bundled NSIS template (`node_modules/app-builder-lib/templates/nsis/installSection.nsh`),
that `customInstall` is inserted strictly *after* `installApplicationFiles`
(which is what stages `resources\evidence-template` into `$INSTDIR`) and
strictly *before* the installer ever launches the app — so the live evidence
folder is guaranteed to exist before the app's own `ensureAllFolders()`
safety net would even need to run.

One thing I could not verify by actually clicking through a live install:
running the built `Setup.exe` end-to-end under Wine hits a real Wine
limitation — electron-builder's NSIS template checks for a currently-running
instance via a `powershell.exe` call, and Wine's `powershell.exe` is only an
unimplemented stub, so that check never resolves and the installer aborts
before doing anything. That's a Wine/environment limitation, not something
in this project, and it means a literal `Setup.exe` double-click test isn't
possible in this sandbox — real Windows will run the real PowerShell and
won't hit this.

## V3 — Windows uninstall/reinstall: separate school data from license persistence

**Bug:** after uninstalling on Windows, school info/settings/audit log
survived and reinstalling did not start fresh.

**Root cause (confirmed by reading electron-builder's actual bundled NSIS
uninstaller, `node_modules/app-builder-lib/templates/nsis/uninstaller.nsh`,
not just the symptom):** with `deleteAppDataOnUninstall: true`, the
generated uninstaller deletes `$APPDATA\${APP_FILENAME}` (derived from
`build.productName`) and `$APPDATA\${APP_PACKAGE_NAME}` (derived from the
top-level package.json `"name"`). Electron's own `app.getPath('userData')`
at runtime, however, uses the top-level package.json `"productName"` field
if present — which was `"school systme"`, matching neither of the folders
the uninstaller actually deletes. So uninstall was deleting folders nothing
had ever written to, and the real per-user data folder was left behind
untouched.

**Fix — 2 files:**
- `package.json`: top-level `"productName"` changed from `"school systme"`
  to `"نظام التقويم والاعتماد المدرسي"` so it matches `build.productName`
  exactly. Electron's userData folder and the uninstaller's delete target
  are now the same folder.
- `electron/license/config.js`: `getLicenseDir()` now returns a **sibling**
  of userData (`<userData>-license`) instead of a subfolder inside it, so
  the encrypted license cache and device id survive the uninstaller's
  `RMDir /r` on userData. `store.js` and `deviceId.js` needed no changes —
  both already take `licenseDir` as a parameter rather than computing a
  path themselves.

**What gets deleted on uninstall:** `store.json` (school info, settings,
license-object leftover from the old local store schema — unused by the
real license flow), `logs/`, `backups/`, `tmp/` — i.e. everything under
userData — plus the entire install directory (`$INSTDIR`, via the
uninstaller's unconditional `RMDir /r $INSTDIR`), which is where the live
evidence folder (`معايير التقويم والاعتماد المدرسي\`) actually lives, next
to the .exe.

**What survives uninstall:** the encrypted `state.dat` (activation status,
license key, activation ref) and `device-id.json` in the new sibling
`<userData>-license` folder. Nothing about the encryption, the server-first
validation, or the deviceId mechanism changed — only where the two files
are written.

**What happens on reinstall (same machine/user):** userData is recreated
empty, so school data starts fresh; the sibling license folder is untouched
by the fresh install, so the app recognizes the existing activation and
does not prompt for a license key again. No server-side call happens
during uninstall or reinstall — the server-side device binding is
untouched either way.

**Legacy note (deliberately not handled):** installs already in the field
using the old mismatched `"school systme"` folder name have their state
under `$APPDATA\school systme\license\` (old nested layout). This fix does
not migrate or delete that folder — per the task's explicit
no-destructive-migration constraint, a first run of the fixed build after
upgrade will not find a license cache there and will show the activation
screen once; reactivating recreates state at the new location going
forward. Flagging this for the rollout/support runbook, not code.

**Verified:**
- `node scripts/license-service-test.js` — 22/22 passed.
- `node scripts/license-shutdown-test.js` — 62/62 passed.
- `node scripts/license-periodic-validation-test.js` — 19/20 passed; the one
  failure is the pre-existing stale assertion expecting `OFFLINE_GRACE`
  after a network failure, left unchanged per the task's own instruction —
  the app correctly stays `ACTIVE`, does not open the activation window,
  and does not call `app.quit()` on network failure.
- A standalone simulation (install → activate → simulate the uninstaller's
  `RMDir /r` on the userData folder only → simulate reinstall) confirmed:
  license status/key/deviceId all survive unchanged, while school name,
  `setup_done`, and audit log all reset to empty on the "reinstalled" app.
- `node --check` clean on both changed files; `package.json` still valid
  JSON.
- Did not rebuild a real Windows installer in this pass (no Windows/Wine
  environment available here) — the V2 entry above already verified this
  environment's build pipeline and NSIS `customInstall` ordering
  end-to-end; this fix only changes two path/name values feeding that same
  pipeline, not the pipeline itself.

## Verified after cleanup

`npm install` succeeds; every relative `require()` in application code resolves;
`verify:server`, `verify:completion`, `verify:file-support-policy`, `verify:part2`,
`verify:pdf-render-order`, `verify:evidence-intake`, `verify:part2-remaining`, and
`verify:viewer-lifecycle` all pass in full. Evidence upload, deletion, rename,
manual-filesystem detection, the 6-files-=-100% completion rule, backup, and the
unified viewer are all unchanged.

## V4 — «📈 التحليل والتقييم» (new section, additive)

Independent from «لوحة المتابعة الشاملة» (untouched). Upload the Authority's
self-evaluation PDF → it is analysed locally → saved → joined to the program's
indicators by code.

- **Reading the PDF.** The real report is image-only (jsPDF: one JPEG per page,
  no text objects), and general OCR misread ~10% of its percentages in testing.
  `app/js/report-analyzer.js` therefore finds the status-coloured blocks
  geometrically and reads digits with a template classifier trained on the
  report's own font (`app/js/report-glyphs.js`, generated by
  `scripts/build-report-glyphs.js`). Every value is cross-checked (colour band,
  indicator order/structure, standard averages); doubtful values are flagged
  "needs review" and confirmed by the user — never guessed. The Authority's
  Arabic recommendation text is shown as the exact cropped pixels, not OCR.
- **Storage.** `<evidence root>/تقرير التقويم المدرسي/` (PDF + `analysis/`),
  so the existing backup covers it. Code: `server/services/evaluationService.js`,
  `server/routes/evaluation.js` (`/api/evaluation`). The folder is also
  registered in `sections.js` so the unchanged Viewer opens the PDF.
- **Tests.** `npm run verify:evaluation`, `npm run verify:report-analyzer`
  (pixel regression needs `REPORT_PAGES_DIR`, see the script header).
- **Pre-existing, unchanged failures:** `verify:viewer-lifecycle` 27/28 (needs
  the sample evidence folder that isn't shipped) and `verify:license-periodic`
  19/20 (documented stale assertion above).

## V5 — تصدير «عرض قيادي» PowerPoint (صفحة التحليل)
- زر «📥 تحميل العرض القيادي PowerPoint» في نهاية صفحة «التحليل والتقييم» فقط (`analysis-view.js` → `exportPptx`).
- المكتبة: pptxgenjs 3.12.0 (حزمة المتصفح في `app/js/vendor/pptxgen.bundle.js`، وهي devDependency في package.json).
- منطق بناء الشرائح: `app/js/analysis-export.js` (لا بيانات ثابتة؛ كل شيء من التحليل المحفوظ حاليًا؛ تُحذف شرائح المسارات/المبادرات/اللوحة عند عدم وجود فجوات).
- الحفظ: IPC `dialog:saveFile` (حوار حفظ نظامي، المسار يختاره المستخدم) + بديل تنزيل في المتصفح.
- التحقق من التقرير الحالي: يُعاد التحميل قبل البناء ويُقارن ختم الحفظ بعده (خطأ STALE عند التغيّر).
- ترتيب الشريط الجانبي: «من نحن؟» و«سجل التقويم» تحت «الرئيسية».
- الاختبار: `npm run verify:analysis-export` (لقطات نموذج لمدرستين في scripts/fixtures للاختبار فقط).
- حدود: لم يُفتح الملف في PowerPoint الفعلي ولا حوار Electron الفعلي؛ الفحص البصري عبر LibreOffice (خطوط بديلة).

## V6 — المستهدفات وشريط الأداء ودليل الشاهد
- **المستهدفات**: `store.json` ← `targets:{gen,ec,se}`؛ المفتاح `level:id` (domain/standard/indicator) والقيمة `{value,updatedAt}`. العائلة من `school_type`. API: `/api/targets` (GET/PUT/DELETE) مع تحقق 0–100 وتدقيق `target_changed`. تدخل ضمن النسخ الاحتياطي لأن store.json مشمول أصلًا.
- **شريط الأداء**: `app/js/perf-targets.js` يقرأ النتائج من `/api/evaluation` (+ التصحيحات) فقط؛ لا متوسطات ولا قيم مختلقة؛ بلا نتيجة ← «لم يتم التقييم/لا توجد نتيجة متاحة». المستهدف مستقل ولا يُصنَّف.
- **دليل الشاهد**: بيانات مستخرجة مرة واحدة من 4 ملفات PDF (`scripts/tools/build_evidence_guide.py`، يحتاج pdfplumber للتطوير فقط) ← `server/data/evidence-guide.json` + نسخ PDF في `server/data/evidence-guide/` (منفصلة عن شواهد المدرسة). الربط: الرمز + مطابقة النص (`app/js/evidence-guide-match.js`)؛ مؤكَّد فقط عند التطابق، وإلا «يحتاج مراجعة/غير متاح». في الطفولة المبكرة/الثانوية يُؤكَّد التطابق التام فقط.
- **قيود**: الدليل يغطي التعليم العام (49 مؤشرًا)، والملحق التفصيلي غير موجود في الملفات؛ المؤشرات الخاصة 1-4-1-1..3 بلا دليل. اختبار الواجهة اختياري (`npm run verify:ui-targets-guide`، يحتاج playwright).

### V6.1 — مطابقة دليل الشاهد (الرمز مفتاح + سياق) وتدقيق التغطية
- `matchIndicator(appText, entry, {peers})`: عند تمرير كل مؤشرات الدليل، يُؤكَّد الربط إذا تطابق الرمز وكان نص صاحب الرمز أقرب نص بين الـ49 (≥60% ولا يوجد مؤشر آخر بنسبة مساوية/أعلى). اختلاف الصياغة المحدود (مثل «مكتملة العناصر» ↔ «شاملة») لا يمنع الربط؛ أما التشابه مع مؤشر آخر فيمنعه («يحتاج مراجعة»).
- تدقيق مستقل: `scripts/tools/audit_evidence_guide.py` (علامات ◈ في الـPDF = العناصر المستخرجة؛ لا حرف مختلَق؛ الرمز في صفحة مصدره). اختبار التغطية: `npm run verify:guide-coverage` ويولّد `docs/evidence-guide-coverage.md` (حالة كل مؤشر في الهياكل الثلاثة وسببها).
- الملحق التفصيلي غير موجود في الملفات الأربعة؛ يُعرض قسم «الملحق التفصيلي» برسالة صريحة بذلك.

### V6.2 — «عرض قيادي»: إعادة التسمية والتصميم
- الاسم في الواجهة: «عرض قيادي»؛ الزر «تحميل العرض القيادي PowerPoint»؛ اسم الملف «عرض قيادي - المدرسة - التاريخ.pptx». المسارات والمعرّفات الداخلية (`exportpptx`, `analysis-export.js`) لم تتغير.
- أُزيلت الوسوم العلوية («منقول من التقرير»، «محسوب»… ) من مصدر التوليد (`slide()` في analysis-export.js) فلا تظهر في أي شريحة؛ مصدر المعلومة يبقى مذكورًا داخل النص.
- الخلفيات: 11 خلفية JPEG في `app/js/analysis-export-bg.js` (مولَّدة بـ`scripts/tools/build_deck_backgrounds.py`، تحتاج Pillow+numpy عند إعادة التوليد فقط)، تُعرَّف كماستر لكل نمط شريحة وتُخزَّن مرة واحدة في الملف. المحتوى كله (نصوص/جداول/مخططات) عناصر أصلية قابلة للتعديل. إن غاب ملف الخلفيات يُستعمل لون ثابت دون فشل.

### V6.3 — تصنيف المستهدف، «دليل المؤشر»، وتصميم العرض القيادي
- شريط المستهدف: حُذفت عبارة «يلزم X نقطة». يظهر بجوار المستهدف «يقابل: <التصنيف>» (شارة بحدود متقطعة) = مستوى النسبة المستهدفة وفق حدود مفتاح تقرير الهيئة نفسه (التميز ≥90 · التقدم 75–<90 · الانطلاق 50–<75 · التهيئة <50؛ المصدر `ReportAnalyzer.STATUS`). قيمة غير صالحة ← «التصنيف غير محدد». نافذة تحرير المستهدف تعرض التصنيف حيًّا أثناء الكتابة. الأداء الفعلي (شارة معبأة) لا يتأثر.
- نص الزر أصبح «📖 دليل المؤشر» (الوظيفة وربط البيانات دون تغيير).
- العرض القيادي: شريط عنوان داكن متدرج بلون يتغير بنوع الشريحة (مدمج في الخلفية)، وجسم فاتح بأشكال خافتة؛ العنوان أبيض على الشريط.

## V6.4 — إصلاح فشل إعادة تحليل تقرير الهيئة («تعذر حفظ نتيجة التحليل»)
- **التتبّع:** نوع المدرسة لا يؤثر على مسار الحفظ؛ التحليل الأول والثاني يمرّان بنفس الكود. الفرق الوحيد أن إعادة التحليل تُجري **استبدال مجلد صور التحليل الحالي** (`analysis/crops`: حذف ثم إعادة تسمية). على ويندوز تُبقي مراقبة chokidar (التي كانت تشمل هذا المجلد) مقابض مفتوحة فيفشل الحذف/النقل بـ EPERM/EBUSY ← استثناء في `evaluationService.save` ← 500 «تعذر حفظ نتيجة التحليل.». لم يمكن إعادة إنتاجه على لينكس بالتقرير الفعلي (نجح في كل الأنواع)؛ الفشل محاكى باختبار يحقن EPERM.
- **الإصلاح:** (1) صور كل تحليل في مجلد جديد `crops-<id>` يُحدَّد في analysis.json (`cropsFolder`) ولا يُحذف/يُنقل المجلد الحي قبل الاعتماد؛ التنظيف بعد النجاح فقط ولا يُفشل الحفظ؛ يدعم التخطيط القديم `crops/`. (2) كتابة analysis.json مع إعادة محاولة وبديل الكتابة المباشرة. (3) المراقب `evidenceWatcher` يتجاهل `تقرير التقويم المدرسي/analysis`. (4) عند فشل الحفظ يبقى التحليل السابق وصوره وPDF كما هي ويُحذف PDF المرفوع للمحاولة الفاشلة، والرسالة توضح السبب ("لم يتغير التحليل السابق"). (5) الواجهة: تثبيت نوع المدرسة الحالي على الخادم قبل التحليل، ولا تُعلن النجاح إلا بعد استرجاع النتيجة المحفوظة والتحقق أنها للتقرير نفسه.
- **الاختبارات:** `evaluation-api-test` (25)، و`ui-reanalysis-e2e` (11، يحتاج `REPORT_PDF` وplaywright) بالتقرير الحقيقي في كل الأنواع والاتجاهين وفشل الحفظ.

## V6.5 — إزالة معلومات المرجع من «دليل المؤشر»
- حُذف من النافذة سطر «المرجع: …»، ورابط «فتح صفحة المرجع الأصلية»، وقسم «عن هذا المرجع» (الجهة/المؤلف/النطاق/المصادر)، وعبارة نطاق الدليل في حالة «غير متاح». أزرار «المؤشر التالي/السابق» في تذييل النافذة وبقيت.
- عولج مصدر العرض: `/api/evidence-guide` لم يعد يرسل `meta` المرجع ولا `source` (ملف/صفحة) ولا يقدّم ملفات PDF (حُذف مسار `/pdf/:domain` و`Viewer.openGuide` وفرع `guide:` في المعاين). ملفات PDF الأربعة وملف البيانات `evidence-guide.json` بكامله باقية (يعتمد عليها الاستخراج والتحقق).
- محتوى الشواهد والوثائق والسجلات والملحق لم يتغير. اختبارات: targets-guide (29)، ui-targets-guide-e2e (36، تفحص كل مؤشرات الأنواع الأربعة).

## V7 — «تقرير التقويم المدرسي الذاتي وخطة التحسين» (Word)
- زر «📄 تقرير التقويم الذاتي وخطة التحسين» في نهاية «التحليل والتقييم» (بعد بطاقة «عرض قيادي») ← نافذة معاينة بيانات ← تنزيل DOCX. دون نتيجة تحليل صالحة لا يُنشأ شيء (البطاقة غير ظاهرة، وإن انتفت النتيجة تظهر رسالة).
- المصدر: نفس نموذج التحليل (`AnalysisView.buildModel` من `/api/evaluation`) + `AnalysisExport._derive/_diagnosis` (مشتركان مع العرض القيادي — لا مصدر موازٍ) + مستهدفات المدرسة `/api/targets` + صور مقتطعة محفوظة (بطاقة المدرسة، دورة التقويم، نص الهيئة للمؤشرات ذات الأولوية) + شعارات المدرسة + شواهد الدليل المرجعي للمؤشرات المطابقة بالرمز فقط (`EvidenceGuide.lookup`).
- `app/js/report-docx.js` (`SelfEvalReport.make(docx, input)`)، ومكتبة `docx 9.5.1` (MIT) مضمَّنة محليًا `app/js/vendor/docx.bundle.js`. Word فقط؛ PDF غير مدعوم داخل البرنامج (لا مسار موثوق لتوليد PDF عربي RTL دون اعتمادية خارجية)، ويُعرَض خيار PDF معطلًا بسبب واضح.
- قواعد: وسوم [من التقرير] [محسوب] [تحليل] [مقترح] [غير متاح]؛ لا مسؤولين/تواريخ/إنجاز/حالة تنفيذ مخترعة («يُحدد من قبل المدرسة»)؛ مصفوفة الأولويات بمحور أثر فارغ للتعبئة؛ الخطة التفصيلية: كل مؤشر دون 75% (تُستكمل حتى 5، حد أقصى 15)؛ إن لم توجد فجوات لا تُنشأ أقسام التحسين.
- الفهرس حقل Word يُحدَّث عند الفتح (updateFields) أو بـ F9.
- اختبارات: `verify:self-report` (20)، `verify:ui-self-report` (10؛ ويقبل REPORT_PDF للتقرير الحقيقي).


## V7.1 — زرّا «تحميل التقرير بصيغة Word / PDF» (PDF حقيقي داخل البرنامج)
- **الواجهة**: بطاقة التقرير في صفحة «التحليل والتقييم» فيها زران متساويان `#an-rep-word` و`#an-rep-pdf` (وزر «معاينة بيانات التقرير» `#an-rep-btn` يفتح المعاينة وفيها الزران أيضًا). حُذفت رسالة «PDF غير مدعوم».
- **محتوى واحد**: كل محتوى التقرير يُبنى مرة واحدة في `app/js/report-docx.js` (`SelfEvalReport.make`) بواجهة مكتبة docx. `app/js/report-html.js` يوفّر «مكتبة docx بديلة» بالواجهة نفسها تُنتج HTML عربيًا RTL (صفحات A4 عمودية/أفقية مسماة، ترويسة/تذييل بـ @page margin boxes، `counter(page)/counter(pages)`، رؤوس جداول مكررة، منع انقسام الصفوف/البطاقات). أي خيار docx غير مدعوم يُسجَّل في `unknown` ويفحصه الاختبار فلا يتباعد الشكلان بصمت.
- **الطباعة إلى PDF**: `electron/ipc/pdfHandlers.js` (قناة `report:printToPdf`، مكشوفة في preload باسم `electronAPI.printReportToPdf`) تفتح نافذة مخفية معزولة (sandbox، بلا JavaScript/Node، شبكة محجوبة إلا file:/data:) وتستدعي `webContents.printToPDF` بخيارات مشتركة في `electron/utils/pdfOptions.js`، وتتحقق من %PDF/%%EOF وتحذف الملف المؤقت. لا Word ولا برنامج خارجي.
- **`app/js/report-pdf.js`**: يطبع، يقرأ صفحات عناوين الفهرس من روابط PDF الداخلية بـ pdf.js، ثم يعيد الطباعة بأرقام صفحات الفهرس حتى يستقر الترقيم (حد 3 مرات)، ثم يتحقق من الملف (ترويسة/نهاية/فتح بـ pdf.js/عدد الصفحات/نص قابل للاستخراج). فشل أي خطوة ⇒ رسالة واضحة مع بقاء Word متاحًا.
- **ملاحظات**: `generateDocumentOutline` معطَّل عمدًا (Chromium يعكس ترتيب كلمات عناوين الإشارات المرجعية العربية)؛ الفهرس بروابط داخلية. النص العربي في PDF نص حقيقي (غير مصوَّر) لكن Chromium يخزّنه بأشكال الحروف بترتيب بصري، فنسخه/البحث فيه يتوقفان على القارئ.
- **اختبارات**: `verify:self-report-html` (8) · `verify:pdf-handler` (5، electron مُحاكى) · `verify:ui-self-report-pdf` (22 مع `REPORT_PDF` للتقرير الحقيقي؛ يحاكي قناة printToPDF بـ Chromium عبر Playwright بالخيارات نفسها) · `verify:ui-self-report` (9).

### V7.2 — إصلاح رفض PDF سليم («ملف PDF لا يحتوي نصًا مقروءًا»)
- **السبب**: `report-pdf.js` كان يرفض الملف إن لم يجد «التقويم/تقرير» في نص صفحة الغلاف المستخرج بـ pdf.js؛ واستخراج الحروف العربية من مخرجات Chromium يتغير بالخط (Arial على Windows) وبتخزين ToUnicode، فيُرفض ملف سليم.
- **الإصلاح**: التحقق صار مستقلًا عن استخراج العربية: حجم + `%PDF`/`%%EOF` + فتح بـ pdf.js + عدد الصفحات + عدّ أوامر رسم النص (showText) + رسم عيّنة صفحات والتأكد من وجود حبر. استخراج النص معلومة تشخيصية فقط. يُرفض الملف الفارغ/ذو الصفحات البيضاء/المصوَّر فقط.
- **تشخيص**: كل خطأ يحمل `stage` و`diag` (يُسجَّل في console ويُحفظ في `AnalysisView._test.state().lastReportError`) ويظهر للمستخدم رمز قصير مثل `PDF-CONTENT-BLANK`.
- **الحفظ**: `dialog:saveFile` يتحقق بعد الكتابة من تطابق الحجم ومن ترويسة `%PDF-` لملفات pdf.
- **اختبارات**: ui-self-report-pdf (24) تشمل PDF بلا ToUnicode (يُقبل) وPDF بصفحات بيضاء (يُرفض)؛ pdf-handler (6).

## V7.3 — تحديث المسميات وحذف «الملحق التفصيلي»
- اسم الميزة صار «التقرير التحليلي للتقويم الذاتي» (بطاقة الصفحة، نافذة المعاينة، عناوين نوافذ الحفظ، اسم ملفي Word/PDF، غلاف الوثيقة وترويستها وخصائصها). المعرّفات البرمجية (`an-rep-*`, `SelfEvalReport`…) لم تتغير.
- نص رفع التقرير: «ارفع تقرير التقويم المدرسي الصادر عن هيئة تقويم التعليم …».
- حُذف قسم «📎 الملحق التفصيلي» ورسالته من المصدر المشترك: بطاقته في `evidence-guide.js`، وحقل `meta.appendixNote` من `evidence-guide.json` ومن الخدمة (`index()` لم يعد يُرجع `meta`) ومن `scripts/tools/build_evidence_guide.py`. اختبار التسرّب (LEAK) يفحص غياب النص في المؤشرات لأنواع المدارس الأربعة.
- «دليل السجلات» (قسم مستقل): بانتظار الملف المرجعي من المستخدم؛ لم يُنفَّذ بعد.

## V7.4 — «الاستبانات» + «دليل السجلات» + تسميات
- «الاستبانات»: قسم رئيسي مستقل في الشريط الجانبي مباشرةً أسفل «سجل التقويم» (صفحة `section-view-surveys`). يستخدم نفس مسارات `/api/sections/:sectionId` ونفس `sectionFilesService` ونفس `buildSectionFileManager` (id = `surveys`)، ويُخزَّن في مجلد شقيق `الاستبانات` داخل مجلد المعايير (مع ترحيل تلقائي من `سجل التقويم/الاستبانات` إن وُجد من النسخة السابقة).
- «دليل السجلات»: آخر عنصر في «أقسام أخرى»؛ صفحة مستقلة للقراءة فقط **بلا مصدر محتوى حاليًا** (حالة «لم يُربط…»). أُزيل بالكامل الاعتماد على الرابط الخارجي السابق وآلية تحليله (ملف الدليل المشتق وأداة البناء ومسار الخادم وفرع العارض). عند تحديد مصدر جديد يُربط في `showRecordsGuide()` في `app/index.html`.
- التسميات المرئية: «التحليل وخطة التحسين» و«تقارير الهيئة (ذاتي ـ خارجي)». اختبار: `npm run verify:ui-sections`.

## V7.6
- «دليل السجلات»: يُعرض من `server/data/records-guide/records-guide.json` (مولَّد دون اتصال من «ربط المؤشرات بالسجلات.pdf» بالأداة `scripts/tools/build_records_guide.py` + `records_guide_overrides.json`)؛ المسار القرائي `/api/records-guide`. يبدأ من «خطة المدرسة التشغيلية»: 19 وثيقة، 77 سجلًا، 480 نقطة. اختبار: `node scripts/records-guide-test.js` (يحتاج pymupdf وpdftotext وإلا يُتخطى).
- «الاستبانات»: قسم رئيس تحت «سجل التقويم»؛ مجلد فعلي `<evidenceRoot>/الاستبانات` (مع ترحيل المجلد القديم) عبر `/api/sections/surveys`. اختبار: `npm run verify:ui-sections`.
- «العرض القيادي» (`app/js/analysis-export.js`): أُضيفت شرائح تحليل المجال×المستوى، نتائج المعايير، مؤشرات الأولوية، مصفوفة الأولويات، سلسلة التحسين، شريحة لكل مبادرة، لوحة KPI، الجدول الزمني، قائمة المراقبة، وحدود البيانات؛ كلها من النموذج المحفوظ دون قيم ثابتة. اختبار: `analysis-export-test` و`ui-lead-deck-e2e`.

## V7.7 — «📊 تحليل نافس» (قسم مستقل) + تنظيف «دليل السجلات»
- «دليل السجلات»: حُذفت أسطر النسب الثلاثة (الفوتر فارغ ولا يُعرض). «رفع تقرير التقويم (ذاتي ـ خارجي)» أُعيدت تسميته فقط.
- قسم «📊 تحليل نافس» في الشريط الجانبي مباشرة تحت «التحليل وخطة التحسين»، بصفحة وحالة ومسار عمل مستقلة.
- الملفات: `app/js/nafs-extract.js` (استخراج+تحقق)، `nafs-analysis.js` (الحسابات والأولويات والخطط)، `nafs-tabs.js` (13 تبويبًا)، `nafs-view.js` (الرفع/الحفظ/التصدير)، `nafs-report.js` (محتوى Word/PDF)، `app/css/nafs.css`، `server/services/nafsService.js`، `server/routes/nafs.js`.
- التخزين: `<evidenceRoot>/تحليل نافس/{pdfs, analysis/state.json}`؛ مراجعة (revision) وحماية 409 STALE وكشف تغيّر الملف بـ sha256.
- المشاركة = المختبرون ÷ المسجلون × 100. القيمة المفقودة ≠ 0. التعارض يُعلَّم ولا يُحسم بصمت. لا OCR.
- `SelfEvalHtml/SelfEvalPdf` يقبلان الآن `maker` لإعادة استخدام نفس خط الإنتاج.
- الاختبارات: `verify:nafs-extract|nafs-analysis|nafs-api|ui-nafs`.
- لم يُشغَّل Electron ولا المثبّت في بيئة التطوير؛ يلزم تحقق على Windows.

## V7.8 — تنظيف صفحة «التحليل وخطة التحسين» + معاينة المستند الفعلي
- `app/js/analysis-view.js`: حُذفت صفوف البيانات الوصفية من الترويسة (عرضًا فقط؛ البيانات المخزنة وواجهات API كما هي) وأُضيف زر «🔄 تحديث» (`refreshSaved`: GET للحالة المحفوظة فقط، حالة تحميل، منع النقر المزدوج، إشعار نجاح/خطأ، لا تحليل ولا كتابة).
- بطاقتا «📥 عرض قيادي» و«📄 التقرير التحليلي للتقويم الذاتي» انتقلتا تحت الترويسة مباشرة جنبًا إلى جنب، دون فقرتيهما الوصفيتين، بالأزرار نفسها ومعرّفاتها.
- «👁 معاينة بيانات التقرير» تفتح الآن المستند نفسه داخل التطبيق (`#an-prev`): مع محرك الطباعة يُنشأ PDF حقيقي من التحليل المحفوظ وتُرسم صفحاته بـ pdf.js (تنقل/تكبير/إغلاق)؛ بدونه يُعرض HTML المستند نفسه في iframe معزول مع تنبيه صريح. لا جدول ملخص.
- اختبار: `verify:ui-analysis-top` (19). عُدّلت `ui-self-report-e2e` و`ui-self-report-pdf-e2e` لتناسب إزالة نافذة الملخص القديمة.

## V7.9 — تبسيط واجهة المستهدفات
- `app/js/perf-targets.js` (المكوّن المشترك للمجال/المعيار/المؤشر): حُذفت رسالة «بلغ المستهدف» و«يقابل:» (يُعرض اسم التصنيف فقط) وجملتا الحدود والملاحظة؛ المحرّر: العنوان ← الأداء الحالي ← حقل النسبة ← تصنيف المستهدف ← حفظ/إلغاء/مسح. الحدود تبقى في `sKey` فقط.
- اختبار: `ui-targets-guide-e2e` (يغطي كل المجالات والمعايير والمؤشرات).

## V8.0 — تطوير «📊 تحليل نافس»: تقرير تحليلي احترافي من بطاقة نافس وحدها
- **ملف واحد فقط**: حُذفت خانة «التقرير المرجعي (B)» وكل نصوصها (واجهة، تبويبات، Word) ومسار التنفيذ يعمل من البطاقة وحدها (`ref:null`). بيانات قديمة محفوظة لا تُستخدم ولا تُحذف.
- **الواجهة** (`nafs-view.js`): عنوان ووصف + منطقة رفع واحدة؛ أثناء التحليل حالة تحميل بلا نجاح مبكر؛ بعد النجاح: «🔍 عرض التقرير التحليلي» (معاينة كاملة داخل التطبيق، iframe معزول) و«📥 تحميل التقرير التحليلي PDF» واستبدال/عرض/حذف الملف. حُذفت بطاقات المعلومات التقنية ورسالة «حُذف الملف وبياناته المستخرجة». التبويبات القديمة (المراجعة والتعديل) صارت داخل «التحليل التفصيلي (اختياري)» المطوي.
- **الاستخراج من البطاقة وحدها** (`nafs-extract.js`): إصلاح النص العربي (روابط لم/لح/لج/لخ المقلوبة، المسافات داخل الكلمة، مفردات مغلقة للجنس/المرحلة/الصف/المنطقة/الإدارة) + `essentialProblem` (لا تقرير عند غياب نتائج المواد الأساسية) + `upgradeIdentity` للنتائج المحفوظة.
- **التقرير**: `nafs-report-html.js` (HTML طباعة A4 RTL بفصول: غلاف، فهرس، ملخص تنفيذي، نتائج عامة، 3 مواد، أسباب محتملة، أولويات بمعايير معلنة، توصيات، خطة تحسين بجداول عريضة، متابعة وقياس أثر، خاتمة وقرارات) برسوم SVG (أعمدة/تكديس/خطوط) بعناوين ومحاور وقيم وأنماط تعبئة. `nafs-report-fonts.js` (تجوال مضمّن base64 للـ PDF فقط؛ المعاينة بلا خط data: بسبب CSP). `nafs-pdf.js` (طباعة + ترقيم فهرس بتمريرات + تحقق: بنية/صفحات/نص في كل صفحة/حبر).
- وسوم المصدر: من البطاقة / محسوب / تحليل / مقترح / غير متاح. المستهدفات الرسمية المقصوصة تُوسم «تحتاج إلى مراجعة»؛ المقترح لا يُعرض كرسمي؛ المفقود ≠ 0.
- اختبارات: `verify:nafs-report` (32، وحدات: فصول/رسوم/تسرّب مدارس/مفقود/غياب مادة/بيانات أساسية) و`verify:ui-nafs` (22، واجهة + PDF حقيقي عبر محاكاة طباعة Chromium). Word ما زال متاحًا من تبويب «تصدير».
- **لم يُشغَّل Electron ولا المثبّت** في بيئة التطوير: طباعة PDF الفعلية على Windows تحتاج تحققًا يدويًا (القناة `report:printToPdf` لم تتغير).

## تحسين الأداء — المرحلة 1 (منخفضة المخاطر)
- **تحميل نافس عند الحاجة:** `app/js/nafs-loader.js` (NafsLoader) يحمّل مكوّنات نافس السبعة بترتيب الاعتماديات عند أول فتح للقسم (`showNafs`) مرة واحدة؛ وملف الخطوط `nafs-report-fonts.js` عند أول تصدير PDF فقط (`NafsLoader.ensureFonts()` قبل `NafsPdf.generate`). المدخل الوحيد من بقية البرنامج هو `NafsView.show()`. أي اختبار واجهة يحتاج `NafsView` يجب أن يفتح القسم أولًا (`showNafs()`).
- **دمج التحديثات:** `makeCoalescedRunner` في `index.html`؛ `loadStats()` و`loadFiles(code)` أصبحتا تدمجان الطلبات المتقاربة (فوري إن لم يكن هناك تحديث جارٍ، وتحديث لاحق واحد إن طُلب أثناء الجاري). لا تغيير في الخادم ولا في سجل التدقيق (حدث «رُفع» وحدث «اكتُشف» يبقيان).
- **ذاكرة المصغرات:** LRU في `thumbnails.js` (300 عنصر / 6MB) + منع التوليد المتوازي للمصغّر نفسه؛ `Thumbnails._test` للاختبارات فقط.
- اختبار: `npm run verify:ui-phase1`.

## إصلاح الوسائط في عارض PowerPoint (صور/فيديو)
- **السببان المثبتان (بإعادة إنتاج حقيقية بملف العرض نفسه):** (1) سياسة CSP في `server/config/index.js` لا تحوي `media-src` فكانت عناصر `<video>`/`<audio>` ذات `blob:` تُحجب (`Refused to load media from 'blob:…'`) ⇒ `error.code=4` في كل الفيديوهات؛ (2) صور **TIFF** داخل العرض لا يفك ترميزها Chromium/Electron فتظهر أيقونة مكسورة (1–2 في 5 شرائح من 16).
- **الإصلاح:** `media-src 'self' blob: http://localhost:* http://127.0.0.1:*` (إضافة فقط)؛ وفي `app/js/viewers/pptx-viewer.js` «حارس وسائط» (`installMediaGuard`) بلا تعديل للمكتبة المضمّنة: يلتقط Blob URLs التي تنشئها المكتبة، يحوّل TIFF→PNG محليًا (خام/PackBits/Deflate، رمادي/RGB/RGBA/لوحة، 8/16 بت)، ويستبدل أي صورة تفشل بمربع عربي «تعذّر عرض الصورة»، ويعرض رسالة عربية + رابط حفظ الملف الأصلي عند فشل فيديو/صوت، مع **شريط وسائط** أسفل الشريحة (▶ مشغّل منبثق، ⬇ حفظ) لأن أيقونات الوسائط في العروض غالبًا صغيرة جدًا.
- **التنظيف:** `onCleanup` في غلاف العارض يحمل دالة واحدة فقط ⇒ سُجّلت دالة واحدة تجمع تفكيك الحارس و`viewer.destroy()`؛ تُحرَّر كل Blob URLs التي أنشأناها وتُستعاد `URL.createObjectURL`.
- **القيود:** TIFF بضغط LZW/JPEG/CMYK غير مدعوم (يظهر البديل العربي). H.264/AAC لم يُجرَّب تشغيله فعليًا (متصفح بيئة الاختبار بلا H.264)؛ يلزم اختباره يدويًا داخل Electron على Windows.
- **الاختبار:** `npm run verify:ui-pptx-media` (12 فحصًا؛ يولّد ملفات PPTX صغيرة في مجلد مؤقت بـ `scripts/tools/make_pptx_media_fixtures.py` ولا يكتب داخل المشروع).

## تحسين الأداء — المرحلة 2 (فهرسة الشواهد والإحصاءات والتقدّم)
- **المشكلة المثبتة:** كل طلب `/api/stats` أو `/api/progress` كان يمرّ على كل المؤشرات (49–52): `stat` للمجلد + `readdir` + `stat` لكل ملف، والطلبان يكرّران العمل نفسه، و`/api/structure` يفحص وجود كل مجلد (`existsSync`). المراقب (chokidar) كان يُستخدم لإشعارات الواجهة فقط.
- **التصميم:** `server/services/evidenceIndex.js` — فهرس **في الذاكرة فقط** لقائمة ملفات كل مجلد مؤشر + حفظ نتيجتي `stats` و`progress`. نظام الملفات يبقى مصدر الحقيقة؛ لا ملف فهرس على القرص ولا تغيير في `store.json` أو طريقة التخزين، فكل تشغيل يبدأ بفهرس فارغ يُبنى من الواقع (يشمل ما تغيّر أثناء توقف البرنامج).
- **متى يُوثَق به:** فقط بعد جاهزية المراقب (`ready`). قبلها، أو بعد خطأ مراقبة، أو مع `SCHOOL_APP_EVIDENCE_INDEX=off` ⇒ قراءة مباشرة كالسابق (مفتاح تراجع دون تعديل كود).
- **الإبطال:** رفع/حذف/إعادة تسمية من البرنامج ⇒ فورًا؛ تغييرات خارجية ⇒ أحداث المراقب (add/change/unlink/addDir/unlinkDir، بما فيها الملفات المخفية وThumbs.db لأنها تُعدّ ضمن ملفات المجلد حاليًا)؛ شبكة أمان: عمر أقصى 5 دقائق ثم تفريغ كامل وإعادة بناء عند أول طلب (`SCHOOL_APP_EVIDENCE_INDEX_MAX_AGE_MS` لتغييره). قراءة بدأت قبل إبطال المجلد لا تُخزَّن؛ قراءة تعذّر فيها ملف لا تُخزَّن ولا تُخزَّن نتائج التجميع المحسوبة أثناءها. الطلبات المتزامنة على المجلد نفسه تُدمج في قراءة واحدة.
- **التحقق وإعادة البناء:** `GET /api/index/status` و`GET /api/index/verify` (مقارنة بقراءة مباشرة مستقلة، لا يغيّر شيئًا) و`POST /api/index/rebuild` (تفريغ وإعادة قراءة، لا يلمس ملفات الشواهد).
- **تعديل صغير مرتبط في المراقب:** `stop()` كان يمسح مرجع المراقب الجديد عند الاستدعاء من `start()` دون await؛ صُحّح بالتقاط المرجع قبل الانتظار.
- **لم يتغير:** منطق العدّ والنسب، سجل التدقيق (نفس الإجراءات والتكرار)، إشعارات SSE (نفس الأحداث؛ المخفي/Thumbs.db لا يُرسل للواجهة كما كان)، الرفع/الحذف/المعاينة، الترخيص، البيانات.
- **القياس والاختبار:** `npm run bench:phase2` (عدّ عمليات fs وأزمنة اصطناعية) و`npm run verify:evidence-index` (16 فحصًا، مراقب حقيقي، مقارنة دائمة بفحص مباشر مستقل). الأزمنة اصطناعية من بيئة الاختبار وليست قياسًا على Windows.
- **القيود المعروفة:** على Windows قد يتأخر وصول حدث المراقب بعد التغيير الخارجي (تأخر `awaitWriteFinish` ≈ 400ms+)؛ وفي حال فقد المراقب حدثًا بلا خطأ فأقصى ما يتأخر ظهوره هو العمر الأقصى للفهرس (5 دقائق) أو إعادة البناء اليدوية.

## تحسين الأداء — المرحلة 3 (عرض المستندات: PDF/صور/مصغرات)
- `app/js/viewer.js`: (1) حماية من النتائج المتأخرة: كل عملية غير متزامنة (PDF/Word/Excel/نص/صورة/PPTX) تلتقط `state` وتتوقف إن فُتح ملف آخر أو أُغلق العارض (`state.closed`). (2) رمز جيل `pdfGen` + تتبّع مهام pdf.js وإلغاؤها (`runTask/cancelTasks`) فلا صفحات مكررة عند التكبير السريع ولا `RenderingCancelledException` عند الإغلاق. (3) المصغرات الجانبية تُرسم كسولًا عند ظهورها فقط (IntersectionObserver) بدل رسم كل الصفحات فورًا. (4) `releaseContent()` عند الإغلاق: تصفير/إزالة canvas وإفراغ الصور كي لا تبقى شجرة DOM محتجزة عبر صفحات pdf.js.
- `app/js/viewers/pptx-viewer.js`: يحترم `ctx.isStale()` بعد كل انتظار (لا يعرض/يُبقي عارضًا لملف أُغلق).
- لم يُنفَّذ Web Worker: القياس أظهر أن تحليل نافس/التقارير/توليد العروض لا تُجمّد الواجهة بما يستدعي ذلك.
- الاختبارات: `npm run verify:ui-phase3` ، القياس: `npm run bench:phase3`. الأدوات: `scripts/tools/make_perf_fixtures.py`.
- التراجع: استعادة الملفين من `_backup_before_phase3\` (لا يمس بيانات المستخدم).

## تحسين الأداء — المرحلة 4 (تشخيص متقدم لعارض المستندات)
التقرير الكامل: `docs/PHASE4_DIAGNOSIS.md`. التعديلات في `app/js/viewer.js` فقط:
- **PDF**: جدولة رسم الصفحات (الأقرب أولًا، توازٍ 2، إلغاء ما غادر المنطقة، تأجيل أثناء التمرير الأسرع من 2500px/ث)، تحرير canvas الصفحات البعيدة عند تجاوز ميزانية 160MB (تُعاد عند العودة؛ الطباعة تقفل التحرير عبر `state.pdfLock`)، دمج نقرات التكبير (أولى فورًا + أخيرة بعد 250ms)، ومهام المصغرات لا تُلغى مع إعادة الرسم.
- **Excel**: قراءة أسماء الأوراق فقط ثم تحليل الورقة المعروضة عند الحاجة (xlsx/xlsm متعدد الأوراق؛ غير ذلك المسار القديم)، رسم الصفوف على دفعات، والبحث يكمل الجدول أولًا (`state.flushRows`).
- **Word/نص**: لا تغيير (القياس لم يُظهر فائدة من دمج النقرات؛ بطء التكبير سببه إعادة التخطيط نفسها). **إغلاق**: تصفير `searchTarget` (كان يُبقي جدولًا مغلقًا ≈20MB). **فيديو/صوت**: حارس لحدث `error` بعد الإغلاق.
- لم يُضف Web Worker ولا مكتبات. الاختبار: `npm run verify:ui-phase4`، القياس: `npm run bench:phase4` (ملفات ثابتة من `scripts/tools/make_phase4_fixtures.py`).
- متغير اختباري: `window.__PDF_LIVE_BUDGET_MB` (يتجاوز الميزانية في الاختبارات فقط).
- التراجع: استعادة `app/js/viewer.js` من `_backup_before_phase4\` (لا يمس بيانات المستخدم).

## تقرير تحليل نافس — تطوير بصري (الرسوم ولوحة الملخص التنفيذي)
- **الملف الوحيد المعدّل في التطبيق:** `app/js/nafs-report-html.js` (طبقة الرسوم والتنسيق وبناء الملخص التنفيذي). لا تغيير في `nafs-analysis.js` ولا الاستخراج ولا الفجوات والنسب ولا نصوص التحليل والتوصيات والخطة، ولا في `nafs-pdf.js`/`nafs-view.js` ولا مسار الطباعة؛ المعاينة وتنزيل PDF كما هما.
- **الهوية:** خلفية بيضاء؛ عناوين كحلية؛ تركواز للنتيجة الفعلية؛ عنبر هادئ للفجوات والتنبيهات؛ بنفسجي ثابت للمستهدفات (2026 فاتح، 2030 داكن). تعبئة صلبة فقط: لا أنماط (hatch/dots/cross) ولا شفافية ولا تدرجات داخل الرسوم. التمييز لا يعتمد اللون وحده: قيم مكتوبة بجانب كل عمود، وشارات نصية للحالة (متحقق / دون المستهدف / تحتاج تدخلًا) مع رمز شكلي (دائرة/مثلث/سهم).
- **الملخص التنفيذي:** 4 بطاقات مؤشرات (الإتقان العام مع التغير، المشاركة، عدد المواد دون المستهدف، أعلى مجال أولوية) + لوحة المشاركة (مسجلون/مختبرون/غير مختبرين/نسبة) + لوحة التغير عن العام السابق + لوحة «الفعلي مقابل المستهدف الرسمي» لكل مادة مجمّعة (تحتاج تدخلًا / حققت / مستهدفها غير متاح) مع الفجوتين 2026 و2030.
- **الرسوم:** A مقارنة مدرسة/إدارة/مملكة (أفقي من الصفر) · B الحالي مقابل مستهدفي 2026 و2030 مع الفجوة بالنقاط («تحتاج مراجعة» بعلامة * ونص؛ المستهدف الغائب «غير متاح» ولا يُخترع) · C خطوط عبر الأعوام (الأقدم ← الأحدث من اليسار إلى اليمين، قيم بجانب النقاط، مع بقاء تنبيه اختلاف الأفواج) · D المشاركة بالأعداد والنسبة · E الأولويات مرتبة تنازليًا بلون وشدة مكتوبة · F المجالات الفرعية + رسم جديد لفرق المدرسة عن المرجع الأعلى (أقوى/أضعف).
- **مصدر وحيد:** كل رقم من `NafsAnalysis.build`؛ كل رسم يحمل `data-chart` وكل عمود/نقطة `data-v` بالقيمة الخام، والمكتوب مقرّب بـ `fmt` نفسها المستخدمة في الجداول. الفجوة عن 2030 = المستهدف − الحالي (فرق بسيط للعرض فقط؛ فجوة 2026 هي `targetGap.gapPp` نفسها).
- **الاختبار:** `npm run verify:nafs-visual` (مطابقة الأرقام للمصدر للرسوم A–F واللوحة، حالات حد: أسماء طويلة/مستهدف غائب/لا مستهدفات/أرقام بكسور أخرى، لا أنماط ولا شفافية، فحص هندسي بـ Chromium: لا نص خارج الرسم ولا تداخل نصوص). `NAFS_BEFORE=<مسار نسخة المولّد السابقة>` يضيف مقارنة أن كل أرقام التقرير السابق باقية.
- **أداة فحص بصري:** `node scripts/tools/render-nafs-report.js <مجلد> [base|long]` تولّد HTML وPDF (طباعة Chromium بخيارات Electron نفسها) وصفحات PNG (لا تكتب داخل المشروع).
- **القيود:** PDF الاختبار من Chromium/Linux لا Electron/Windows؛ يُنصح بتوليد تقرير حقيقي داخل البرنامج ومعاينته على Windows. التراجع: استعادة `app/js/nafs-report-html.js` وpackage.json وPROJECT_NOTES.md من `_backup_before_nafs_visual\`.

## خطط التحسين لكل مؤشر (التحليل + التقرير + العرض القيادي)
- المصدر الواحد: `app/js/improvement-plans-data.js` (مُولَّد) + `app/js/improvement-plans.js` (المنطق). الربط بالنص الرسمي المطبَّع فقط (`norm`) أو بأسماء بديلة مراجَعة؛ لا ربط بالرقم ولا تقريبي. `suggest` للتقرير فقط.
- العدد: 49 للحكومية، 52 للأهلية؛ المؤشرات الخاصة بالأهلية: 1-4-1-1 و1-4-1-2 و1-4-1-3. أنواع ec/se غير مدعومة (تنبيه، بلا خطط).
- نوع الخطة من العتبات القائمة 90/75/50: استدامة / تطوير / علاجية. المستهدف والفجوة لا يظهران كرسميين إلا من `/api/targets`، وإلا «يُحدد من قبل المدرسة».
- إعادة التوليد: `node scripts/tools/build-improvement-plans-data.js` من `scripts/fixtures/improvement-plans-template.jsonl`.
- الاختبارات: `npm run verify:plans` و`npm run verify:ui-plans`. أدوات المعاينة: `scripts/tools/render-self-report.js`, `render-lead-deck.js`.
- التراجع: استرجع الملفات من `_backup_before_plans` (انظر README-ROLLBACK.txt) واحذف سكربتَي improvement-plans من index.html.

### قسم «📋 خطط تحسين المؤشرات» (ملف PDF مستقل)
- بطاقة ثالثة في منطقة التقارير (بعد العرض القيادي والتقرير التحليلي) بزر «📥 تحميل خطط التحسين PDF» (`exportPlansPdf` في analysis-view.js).
- المحتوى: `SelfEvalReport.makePlans` = `make` بوضع `plansOnly` (غلاف + فهرس حتى المستوى 3 + نظرة عامة + جدول شامل + مجال ← معيار ← مؤشر، صفحة لكل مؤشر). يُبنى حيًّا من `ImprovementPlans.build` (49 حكومية / 52 أهلية) ويمر بنفس مسار PDF (`SelfEvalPdf.generate` مع `maker`) دون تغيير تصدير التقارير الأخرى.
- يتحقق الزر من تطابق عدد الخطط مع المؤشرات المنطبقة ومن عدم التكرار قبل الحفظ. الاختبار: `npm run verify:ui-plans-pdf`.
- التراجع: أزل البطاقة وزر plans-pdf ودالة exportPlansPdf، وطبّق النسخة الاحتياطية.

### مراجعة الربط حسب النوع والمرحلة (نتيجة)
- قائمة المؤشرات المعتمدة (server/data/evidence-manifest.json) بنص واحد لكل رمز ولا تتفرع بالمرحلة؛ المرحلة بيانات وصفية للمدرسة فقط. لذلك الحالات الست = 49 (حكومي) و52 (أهلي) بنفس النصوص والخطط. الاختبار: `npm run verify:ui-plans-stage`.
- نموذج الخطط يحوي مؤشرين خاصين بالثانوية (الاختبارات التحصيلية، اختبارات القدرات العامة) ليسا في قائمة البرنامج؛ خطتاهما محفوظتان في `templateOnly` ولا تُربطان. لإظهارهما لمدارس الثانوي يلزم اعتماد قائمة نصوص رسمية للثانوي (رموز ونصوص) من المصدر المرجعي.

### صقل التصدير والواجهة: الخطوط الباهتة، المساحة الفارغة، تقرير نافس Word
- **الخطوط الباهتة (السبب الجذري):** كل مُخرِج كان يعرّف رماده الثانوي بنفسه (5D6B7E ≈ 5.4:1) ويطبّق ألوان الحالات الوسطى على نصوص صغيرة، مع خط Tajawal Regular الرفيع المضمّن في PDF نافس. الحل المشترك: `app/js/report-style.js` (`ReportStyle`: INK/SECOND/MUTE بتباين ≥ 7:1، و`legible()` تُغمّق الألوان المتوسطة فقط وتترك الفاتح/الداكن). تستخدمه `report-docx.js` و`nafs-report.js` و`analysis-export.js`؛ وصفحات HTML تستخدم الرموز نفسها. الوجه العادي المضمّن في `nafs-report-fonts.js` صار Tajawal-Medium (إعادة التوليد: `node scripts/tools/build-nafs-fonts.js`). لا تعميم للخط العريض ولا تغيير في المحتوى. الاختبار: `npm run verify:report-style`.
- **المساحة الفارغة:** سببها `.wrap{max-width:1260px}` المتمركز في `index.html`؛ صار سائلًا (حتى 2400px) بحشوات وعرض قائمة جانبية بـ clamp. في العارض: `contentBox()` يقيس المساحة الفعلية، الوضع الافتراضي «ملاءمة العرض» لـ PDF و«ملاءمة الصفحة» للصور (`state.autoFit`)، ومستمع resize واحد مؤجَّل يعيد الملاءمة ما لم يكبّر المستخدم يدويًا؛ حدّ التصغير الأدنى للصور خُفّض (0.02 للملاءمة) كي تتسع الصور الكبيرة جدًا. Word/Excel/PowerPoint أوسع (viewer.css). الاختبار: `npm run verify:ui-layout-viewer`.
- **تقرير نافس Word:** زر «📄 تحميل التقرير التحليلي Word» بجوار PDF، ملف `تقرير_تحليل_نافس.docx` (PDF: `تقرير_تحليل_نافس.pdf`). المُخرِجان يبنيان من نموذج التحليل نفسه (`NafsAnalysis.build`) لكن بمُصيِّرَين مختلفين (HTML ← Chromium لـ PDF، وdocx API لـ Word)؛ Word مجموعة شاملة (فيه عمود «الفجوة عن 2030» وملحق الرسوم). رسوم PDF (SVG) تُحوَّل صورًا PNG بدقة 3× في `nafs-view.js:chartImages` وتُضمَّن في «ملحق: الرسوم البيانية». الاختبار: `npm run verify:ui-nafs`.
- **التراجع:** استرجع الملفات من `_backup_before_nafs_polish` (README-ROLLBACK.txt) وأزل سكربت report-style.js من index.html.

### ضبط التوازن البصري للمساحات (تصحيح لتعديل المساحات السابق)
- التعديل السابق أفرط في تقليل الهوامش. المعدَّل فقط: `.wrap` في `index.html` (حشوة `clamp(18px,2.4vw,44px)` أفقيًا، فجوة القائمة `clamp(18px,1.8vw,30px)`، عرض القائمة `clamp(236px,15.5vw,290px)`)، و`viewer.css`: `.dv-content` حشوة `clamp(14px,2vw,32px)`، `.dv-office-doc` حشوة `clamp(26px,3.4vw,52px) clamp(24px,4vw,64px)`، `.dv-slide-stage` `clamp(14px,1.8vw,26px)`. الحد الأقصى للعرض وسلوك الملاءمة والتكبير اليدوي دون تغيير. الاختبار يتحقق الآن من هوامش بين حدين (14–60px للواجهة، 12–34px للعارض) لا من حد أعلى فقط.
- التراجع: `_backup_before_spacing` (README-ROLLBACK.txt).

### سلامة ملفات Office المُصدَّرة وتوافق الشاشات (مرحلة التوافق)
- **رسالة Word «حقول قد تشير إلى ملفات أخرى» — السبب المُثبَت بفحص الملف:** حقل الفهرس TOC يُكتب فارغًا بعلامة `w:dirty="true"` مع `<w:updateFields>` في settings.xml (طلبها `features.updateFields` في report-docx/nafs-report). لا علاقات خارجية ولا مسارات محلية في أي DOCX. الحل: `app/js/office-finalize.js` (`finalizeDocx`) يملأ حقل TOC نفسه بنتيجة مخزّنة (روابط داخلية لعلامات مرجعية على العناوين) ويزيل العلامتين؛ «تحديث الحقل» اليدوي يضيف أرقام الصفحات. حقول PAGE/NUMPAGES باقية. يُستدعى في analysis-view.js وnafs-view.js، وفشله يوقف التصدير برسالة (لا يُسلَّم ملف غير معالَج).
- **PPTX:** عيبان بنيويان في مخرجات pptxgenjs: (1) معرّفات أشكال مكررة في الشرائح التي فيها جدول (3 شرائح)، (2) تسجيلات Content-Types لـ slideMaster غير موجودة (90). `finalizePptx` يعيد ترقيم التكرار فقط ويحذف التسجيلات الزائدة ثم يفحص الحزمة (`checkPackage`: XML، علاقات خارجية/معلّقة، rId، Content-Types، مسارات محلية). المحتوى والتصميم والوسائط والرسوم بلا تغيير (مقارنة بايت بعد تطبيع المعرّفات في الاختبار).
- **الحفظ على القرص:** `electron/utils/safeSave.js` (مؤقت ← تحقق حجم/ترويسة PDF/خاتمة ZIP ← إعادة تسمية) يُستعمل في `dialog:saveFile`؛ لا يُستبدل ملف سليم بناقص، رسائل عربية لـ EBUSY/ENOSPC/EACCES/ENAMETOOLONG/ENOENT، وتسجيل تشخيصي بلا بيانات حساسة. النسخ الاحتياطي ZIP (`backupService`): كتابة إلى `.part` ثم إعادة تسمية، ومعالجة خطأ الكتابة (كان يتعلّق الوعد ويرمي استثناءً غير ملتقط عند امتلاء القرص — مُثبَت بتجربة على النسخة القديمة).
- **الشاشات:** `electron/main/windowSizing.js`: الأحجام الافتراضية والحدود الدنيا من مساحة الشاشة بعد تكبير Windows (كان الحد الأدنى 1024×640 والافتراضي 1280×800 يتجاوزان شاشة 1366×768 بتكبير 125/150%). في index.html: على الارتفاع ≤ 620px لا تبقى الترويسة مثبّتة.
- **الاختبارات:** `npm run verify:office-safety` و`npm run verify:ui-compat`. مولّد العيّنات: `node scripts/tools/gen-export-samples.js <dir>`. اختبار `saveFile` القديم في pdf-handler-test كان يعتمد حزمة «PK…abc» مزيفة تُعدّ نجاحًا؛ استُبدلت بـZIP حقيقي وأُضيفت حالة رفض الحزمة المبتورة.
- **حدود:** لم تُفتح الملفات في Microsoft Word/PowerPoint ولا في Electron/ويندوز (فُحصت بنيويًا وبـLibreOffice وpython-docx/pptx)؛ أرقام الصفحات في فهرس Word تظهر بعد «تحديث الحقل» اليدوي.
- **التراجع:** `_backup_before_compat` (README-ROLLBACK.txt).


---

# دمج ملفات خطط التحسين المرجعية (4 DOCX + 4 PDF) وربطها بالمشروع

لم يُعَد بناء المشروع ولا تغيير تقنيته، ولم يُمسّ التفعيل/الترخيص ولا `store.json` ولا الشواهد ولا مجلد المعايير ولا منطق التقييم والأوزان ومستويات الأداء. الإصدار باقٍ 1.0.0 دون مثبّت.

## كيف يعمل الربط الآن
- **المصدر**: `app/js/improvement-plans-data.js` (مُولَّد) من الملفات المرجعية الثمانية عبر `scripts/tools/extract-reference-plans.py` ثم `scripts/tools/build-improvement-plans-data.js`. المستخرَجات الخام في `scripts/fixtures/improvement-plans-ref/` (نصوص الخطط فقط — **لا درجات ولا نسب أداء**).
- **الربط بالنص الرسمي المطبَّع** (NFKC، حذف التشكيل والتطويل، توحيد الألف والياء والتاء المربوطة، حذف الترقيم) — لا بالرمز. الرمز للعرض والتحقق فقط. لا تطابق تقريبي صامت؛ ولا خطة بديلة: المؤشر غير المطابق يظهر «لا توجد خطة مرجعية مطابقة لهذا المؤشر» ويُسجَّل في تقرير التحقق.
- **المرحلة**: ابتدائي/متوسط (pm) ← 49 حكومي / 52 أهلي · ثانوي (sec) ← 45 / 48. الرمزان 3-1-1-1 و3-1-1-2 يتكرران بين المرحلتين لنصّين وخطتين مختلفتين، وتُستبدل ستة مؤشرات تحصيل (3-1-1-1..6) في الابتدائي/المتوسط بمؤشرين في الثانوي. `ImprovementPlans.applyStage` يطبّق هذا على طبقة التحليل فقط (لا يمس هيكل الشواهد).
- **الدرجات والمستهدفات**: من تقرير الهيئة المرفوع ومستهدفات المدرسة المحفوظة فقط. لا درجات ثابتة؛ الغائب يظهر «غير متاح». لا يُستنتج مؤشر من درجة معيار/مجال، ولا تُنقل نتيجة أو مستهدف بين المرحلتين بتشابه الرمز.
- **تقرير مرحلة أخرى**: يُحفظ ختم `schoolStageAtAnalysis` مع التحليل (حقل إضافي فقط؛ التحاليل القديمة بلا ختم تبقى تعمل). عند تعارض مرحلة التقرير مع مرحلة المدرسة الحالية تُحجب نتائج 3-1-1-1/2 ويظهر تنبيه يطلب رفع تقرير المرحلة الحالية. وجود 3-1-1-3..6 في التقرير دليل قاطع على أنه ابتدائي/متوسط.
- **التحديث بلا إعادة تشغيل**: تغيير نوع المدرسة أو المرحلة أو استبدال التقرير ينعكس عند فتح «التحليل وخطة التحسين» وعند كل تصدير (يُعاد التحميل من المحفوظ ويُفحص ختم `savedAt|sha256|النوع|المرحلة` قبل الحفظ).

## التصدير
- «خطط تحسين المؤشرات»: زر PDF (قائم) + زر Word جديد بالمحتوى نفسه (`SelfEvalReport.makePlans`). فحص عدد الخطط قبل الحفظ؛ Word يمر بـ `OfficeFinalize.finalize` (فهرس مخزّن بروابط داخلية، بلا `updateFields`/`dirty`، بلا علاقات خارجية)؛ التسليم عبر `safeWrite` (مؤقت ← تحقق ← نقل).

## الاختبارات المضافة/المحدّثة
`scripts/improvement-plans-reference-test.js` (`verify:plans-reference`) · `scripts/ui-plans-export-e2e.js` (`verify:ui-plans-export`) · تحديث `improvement-plans-test.js` و`ui-plans-stage-e2e.js` و`ui-plans-pdf-e2e.js`.
هذه اختبارات آلية بنيوية (Chromium/Playwright وpoppler وLibreOffice كقارئ مستقل). **لا تُغني عن فتح الملفات في Microsoft Word وعارض PDF على Windows ولا عن تشغيل Electron الحقيقي.**

## حدود معروفة
- خطط 3-1-1-4..6 في الابتدائي/المتوسط غير موجودة في ملفيهما الخاصين بل في ملف الثانوي الحكومي؛ استُعملت كما هي بنصّها الرسمي وسُجّل ذلك في `meta.coverage`.
- أسماء الملفات المرجعية الأصلية تالفة الترميز؛ نُسبت الملفات إلى الحالات بالمحتوى (وليس بالاسم).
- شاشات المستهدفات/الشواهد ما زالت بصياغة المشروع القديمة ولا تدعم مستهدفات مؤشري الثانوي 3-1-1-1/2.
- عند تعارض المرحلة تبقى جداول لوحة التحليل تعرض قيم التقرير الخام مع نص مؤشرات المرحلة الحالية؛ التنبيه الظاهر يوضح ذلك، ولا تُنسب النتيجة إلى الخطط.

## خطط التحسين للطفولة المبكرة والتربية الخاصة (المرحلة C)
- القوائم الرسمية: 52 مؤشرًا لكل من ec وse (`lists.ec`/`lists.se` في `improvement-plans-ecse-data.js`، مطابقة لـ `EC_DOMAINS`/`SE_DOMAINS` والـ manifests).
- المطابقة بالنص الرسمي المطبَّع فقط (لا بالرقم ولا بالترتيب): إعادة استخدام خطة قائمة عند التطابق التام (ec: 5، se: 14، منها 4 عبر aliases موثّقة)، وإلا خطة جديدة `ES-001..073` موسومة `origin:'new'` ومعروضة كـ«معدّة حديثًا — ليست نصًّا رسميًّا».
- لا فصل حكومي/أهلي لـ ec/se في البرنامج؛ ملاحظات الهوامش الرسمية تُسجَّل ملاحظاتٍ ولا تُستخدم للتصفية.
- الدرجات والمستهدفات والفجوات من تقرير الهيئة بالآلية القائمة؛ لا قيم بديلة.
- الاختبارات: `verify:plans-ecse` و`verify:ui-plans-ecse`. الخطط الجديدة محتوى مُعدّ يحتاج مراجعة بشرية.


## V4 — License validation policy v3 (24 h + push) and data-safe upgrade/uninstall

- **Validation:** full server check once per 24 h (`LICENSE_VALIDATION_INTERVAL_SECONDS`, default 86400),
  schedule persisted (`lastServerAnswerAt`, `lastValidationAttemptAt` in the license state) so restarts do not
  re-validate. One self-re-arming `setTimeout`; no `setInterval`. Failures never change status (retry 15 min -> 6 h).
  `license:getStatus` (panel) is a local read; `license:revalidate` is the explicit "check now" (10 s spam limit).
- **Push:** `electron/license/push.js` (SSE over POST). Event = hint only; verdict always from `/licenses/validate`.
  Self-disables when the server has no endpoint. Server work needed: `docs/LICENSE_PUSH_SERVER_REQUIREMENTS.md`.
- **Resilience:** atomic `state.dat` write + `.bak` (ACTIVE only; removed on deactivate/revoke), `device-id.json.bak`.
- **Upgrade:** `electron/license/migration.js` copies (never moves/deletes/overwrites) license state + deviceId from
  old folders (`school systme`, `school systme-license`, `school-accreditation-system`) and `store.json`.
- **Uninstall (CHANGED from V3 above):** `deleteAppDataOnUninstall: false` and `customRemoveFiles` in
  `build/installer.nsh` keep settings, license and the evidence folder. Previously uninstall wiped school data
  by design; the owner asked for the opposite. NOT verified on a real Windows uninstaller (Wine cannot run it).
- Tests: `verify:license-policy`, `verify:license-push`, `verify:license-upgrade` (+ updated shutdown/periodic tests).


## V5 — دمج إصلاحات نافس ودعم تقارير الهيئة الخارجية (من نسخة schools-after-add-visual إلى v3)

- **نافس:** `nafs-extract/analysis/report/report-html/tabs/view.js` — دعم بطاقات الصفين الثالث والسادس (لا يُفترض وجود
  ثلاثة مجالات أو ثلاث سنوات: يُستخرج ما في البطاقة فعلًا؛ `A.overall.label`)، إصلاح تباعد الحروف العربية في أسماء المدارس/الإدارات،
  وإصلاح تصدير Word (`fit()` على مصفوفة فارغة وجدول بلا نسب كانا يُنتجان NaN فيُسقطان التقرير كله). اختبار: `verify:nafs-cards`
  (+ fixtures `card-grade3/6.items.json`).
- **تقارير الهيئة (ذاتي + خارجي) من منطقة رفع واحدة** في «📈 التحليل وخطة التحسين»:
  - `app/js/report-text-analyzer.js` (جديد): التقرير الخارجي ملف PDF بطبقة نص، فيُقرأ بنصوص pdf.js ومستطيلات التعبئة (الألوان = الحالة)؛
    التقرير الذاتي المصوَّر يبقى على مسار البكسلات الأصلي (`report-analyzer.js`) دون تغيير. رقم المؤشر المطبوع معكوس (1-1-2-1 = 1-2-1-1).
  - ربط مؤشرات التقرير بمؤشرات البرنامج (الأدلة/الخطط) **بالنص** لا بالرقم (`matchProgram`): نفس المجال، تشابه وزني ≥ 0.45
    (أو ≥ 0.30 مع نفس الرقم)، هامش ≥ 0.10، واحد-لواحد. ما لا يُطابق بثقة يبقى بنتيجته دون ربط بدليل/خطة (وتنبيه).
    لا قواعد تجميع/احتساب جديدة؛ القيم كما في المصدر. على التقرير المجرَّب: 4 من 47 مؤشرًا بلا ربط.
  - نصوص الواجهة بلا «ذاتي»؛ نوع التقرير يظهر في شارة منفصلة وفي عناوين التصدير (الخارجي/الذاتي).
  - اختبارات: `verify:report-text-analyzer` (fixture `external-report.pages.json`)، `verify:ui-external-report` (يتطلب `EXTERNAL_PDF=<ملف التقرير>`).
  - حدود: لم يُجرَّب إلا تقرير خارجي واحد (ابتدائي أهلي)؛ لا تقرير ذاتي حقيقي للمسار البكسلي؛ لم يُختبر في Word/PowerPoint/Electron حقيقيين.
