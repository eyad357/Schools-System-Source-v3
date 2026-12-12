'use strict';
// Upgrade from an older ACTIVATED install (old folder names) with school data and
// evidence present, plus reinstall. Uses synthetic data only - no real keys/customers.
process.env.LICENSE_PUSH_ENABLED = 'false';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const H = require('./_license-harness');
const { check, done } = H.makeCounter();

const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const write = (p, c) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, c); };
let reqs = [];
global.fetch = async (url, o) => {
  reqs.push({ p: String(url).split('/api/v1')[1], body: JSON.parse(o.body) });
  return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ status: 'active', activationRef: 'legacy-ref', expiresAt: null }) };
};

function legacyState(over = {}) {
  return JSON.stringify({ status: 'ACTIVE', licenseKey: 'SYNTH-LEGACY-KEY', productId: 'school-accreditation', deviceId: 'LEGACY-DEVICE-ID-1111', activationRef: 'legacy-ref', expiresAt: null, lastValidatedAt: new Date().toISOString(), updatedAt: '2026-01-01T00:00:00.000Z', ...over });
}

(async () => {
  // ── Scenario 1: old nested layout  %APPDATA%\school systme\license\ ──
  let sb = H.install();
  const legacyUD = path.join(sb.appData, 'school systme');
  write(path.join(legacyUD, 'license', 'state.dat'), legacyState());
  write(path.join(legacyUD, 'license', 'device-id.json'), JSON.stringify({ deviceId: 'LEGACY-DEVICE-ID-1111' }));
  write(path.join(legacyUD, 'store.json'), JSON.stringify({ settings: { school_name: 'مدرسة تجريبية' }, setup_done: true }));
  const evidence = path.join(process.env.SCHOOL_APP_TEST_INSTALL_DIR, 'معايير التقويم والاعتماد المدرسي', 'المعيار 1');
  write(path.join(evidence, 'شاهد.txt'), 'evidence-content');
  const srcHashes = ['license/state.dat', 'license/device-id.json', 'store.json'].map((f) => sha(path.join(legacyUD, f)));
  const evHash = sha(path.join(evidence, 'شاهد.txt'));

  let M = H.freshModules();
  const mig = require('../electron/license/migration');
  const licenseDir = M.config.getLicenseDir(sb.userData);
  check('before upgrade: new location has no license', !fs.existsSync(path.join(licenseDir, 'state.dat')));
  const rep = mig.migrate({ userDataDir: sb.userData, appDataDir: sb.appData, licenseDir });
  check('migration found and copied the legacy activation', !!rep.license && rep.errors.length === 0, JSON.stringify(rep));
  check('school settings (store.json) were copied', fs.existsSync(path.join(sb.userData, 'store.json')) && JSON.parse(fs.readFileSync(path.join(sb.userData, 'store.json'), 'utf8')).settings.school_name === 'مدرسة تجريبية');
  check('legacy source files are untouched (hash-identical, nothing deleted)', ['license/state.dat', 'license/device-id.json', 'store.json'].every((f, i) => sha(path.join(legacyUD, f)) === srcHashes[i]));
  check('evidence files are untouched', sha(path.join(evidence, 'شاهد.txt')) === evHash);

  M = H.freshModules(); reqs = [];
  const st = M.service.getStatus();
  check('upgraded app starts ACTIVE - customer is NOT asked for the key again', st.status === 'ACTIVE' && st.deviceId === 'LEGACY-DEVICE-ID-1111', JSON.stringify(st));
  check('deviceId is IDENTICAL to the pre-upgrade deviceId', st.deviceId === 'LEGACY-DEVICE-ID-1111');
  await M.service.validateIfDue();
  check('upgrade by itself sent no /activate (no extra license slot consumed)', reqs.filter((r) => /activate$/.test(r.p)).length === 0);
  // force a due validation and inspect what the server would see
  const cur = M.store.load(licenseDir); const old = new Date(Date.now() - 48 * 3600e3).toISOString();
  M.store.save(licenseDir, { ...cur, lastValidatedAt: old, lastServerAnswerAt: old, lastValidationAttemptAt: old });
  M = H.freshModules(); reqs = [];
  await M.service.validateIfDue();
  const vr = reqs.filter((r) => /validate$/.test(r.p));
  check('first due validation after upgrade is /validate with the OLD deviceId and key', vr.length === 1 && vr[0].body.deviceId === 'LEGACY-DEVICE-ID-1111' && vr[0].body.licenseKey === 'SYNTH-LEGACY-KEY', JSON.stringify(vr.map((r) => r.body)));
  check('still no /activate anywhere during upgrade + validation', reqs.every((r) => !/activate$/.test(r.p)));

  // idempotent + never overwrites newer data
  const newerStore = JSON.stringify({ settings: { school_name: 'بيانات أحدث' }, setup_done: true });
  write(path.join(sb.userData, 'store.json'), newerStore);
  const beforeState = sha(path.join(licenseDir, 'state.dat'));
  mig.migrate({ userDataDir: sb.userData, appDataDir: sb.appData, licenseDir });
  check('second migration run does not overwrite newer store.json', fs.readFileSync(path.join(sb.userData, 'store.json'), 'utf8') === newerStore);
  check('second migration run does not overwrite the current activated license', sha(path.join(licenseDir, 'state.dat')) === beforeState);

  // ── Scenario 2: sibling layout, unactivated fresh deviceId already minted at destination ──
  sb = H.install();
  write(path.join(sb.appData, 'school systme-license', 'state.dat'), legacyState({ deviceId: 'SIBLING-DEV-2222' }));
  write(path.join(sb.appData, 'school systme-license', 'device-id.json'), JSON.stringify({ deviceId: 'SIBLING-DEV-2222' }));
  M = H.freshModules();
  const ld2 = M.config.getLicenseDir(sb.userData);
  write(path.join(ld2, 'device-id.json'), JSON.stringify({ deviceId: 'FRESH-UNUSED-ID' })); // minted by a first v2 launch, never activated
  mig.migrate({ userDataDir: sb.userData, appDataDir: sb.appData, licenseDir: ld2 });
  M = H.freshModules();
  check('sibling-layout legacy license migrated and its deviceId wins over an unused fresh one', M.service.getStatus().deviceId === 'SIBLING-DEV-2222' && M.service.getStatus().status === 'ACTIVE');
  check('the unused fresh deviceId was kept aside, not destroyed', fs.readFileSync(path.join(ld2, 'device-id.json.pre-migration'), 'utf8').includes('FRESH-UNUSED-ID'));

  // ── Scenario 3: most recent ACTIVE legacy copy wins; corrupt legacy ignored ──
  sb = H.install();
  write(path.join(sb.appData, 'school systme', 'license', 'state.dat'), legacyState({ licenseKey: 'OLDER', deviceId: 'D-OLD', updatedAt: '2025-01-01T00:00:00.000Z' }));
  write(path.join(sb.appData, 'school systme', 'license', 'device-id.json'), JSON.stringify({ deviceId: 'D-OLD' }));
  write(path.join(sb.appData, 'school systme-license', 'state.dat'), legacyState({ licenseKey: 'NEWER', deviceId: 'D-NEW', updatedAt: '2026-06-01T00:00:00.000Z' }));
  write(path.join(sb.appData, 'school systme-license', 'device-id.json'), JSON.stringify({ deviceId: 'D-NEW' }));
  write(path.join(sb.appData, 'school-accreditation-system', 'license', 'state.dat'), 'corrupt-garbage');
  M = H.freshModules(); const ld3 = M.config.getLicenseDir(sb.userData);
  mig.migrate({ userDataDir: sb.userData, appDataDir: sb.appData, licenseDir: ld3 });
  M = H.freshModules();
  check('with several legacy copies the newest ACTIVE one is used; corrupt one ignored', M.store.load(ld3).licenseKey === 'NEWER' && M.service.getStatus().deviceId === 'D-NEW');

  // ── Scenario 4: fresh machine / nothing to migrate is a harmless no-op ──
  sb = H.install(); M = H.freshModules();
  const r4 = mig.migrate({ userDataDir: sb.userData, appDataDir: sb.appData, licenseDir: M.config.getLicenseDir(sb.userData) });
  check('nothing to migrate: no-op, no files created, status NOT_ACTIVATED', !r4.license && !r4.storeJson && M.service.getStatus().status === 'NOT_ACTIVATED');

  // ── Scenario 5: REINSTALL keeps activation and data ──
  sb = H.install(); M = H.freshModules();
  global.fetch = async (url, o) => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => ({ status: 'active', activationRef: 'r', expiresAt: null }) });
  await M.service.activate('SYNTH-REINSTALL-KEY');
  const idBefore = M.service.getStatus().deviceId;
  const ld5 = M.config.getLicenseDir(sb.userData);
  write(path.join(sb.userData, 'store.json'), JSON.stringify({ settings: { school_name: 'تبقى' } }));
  const ev5 = path.join(process.env.SCHOOL_APP_TEST_INSTALL_DIR, 'معايير التقويم والاعتماد المدرسي', 'م', 'ملف.pdf'); write(ev5, 'pdf-bytes');
  // (a) v3 uninstall: userData untouched (deleteAppDataOnUninstall=false) and evidence kept by customRemoveFiles
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  const nsh = fs.readFileSync(path.join(__dirname, '..', 'build', 'installer.nsh'), 'utf8');
  check('installer config: deleteAppDataOnUninstall is false (settings survive uninstall)', pkg.build.nsis.deleteAppDataOnUninstall === false);
  check('installer script: customRemoveFiles keeps the evidence folder and never calls RMDir /r on $INSTDIR', /!macro customRemoveFiles/.test(nsh) && /StrCmp \$R1 "معايير التقويم والاعتماد المدرسي"/.test(nsh) && !/RMDir \/r "?\$INSTDIR"?\s*$/m.test(nsh.split('!macro customRemoveFiles')[1] || ''));
  // (b) even if an OLD uninstaller wiped userData, the license (sibling dir) and deviceId survive
  fs.rmSync(sb.userData, { recursive: true, force: true });
  M = H.freshModules(); reqs = [];
  check('after reinstall (userData wiped by an old uninstaller) activation survives via the sibling license folder', M.service.getStatus().status === 'ACTIVE' && fs.existsSync(path.join(ld5, 'state.dat')));
  check('reinstall keeps the same deviceId (no new slot)', M.service.getStatus().deviceId === idBefore);
  check('evidence files survive the reinstall', fs.readFileSync(ev5, 'utf8') === 'pdf-bytes');
  check('reinstall + start sent no /activate', reqs.length === 0);

  done('license-upgrade');
})().catch((e) => { console.error(e); process.exit(1); });
