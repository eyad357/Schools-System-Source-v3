'use strict';

const msgEl = document.getElementById('msg');
const keyEl = document.getElementById('key');
const activateBtn = document.getElementById('activate-btn');
const retryBtn = document.getElementById('retry-btn');

const STATUS_MESSAGES = {
  NOT_ACTIVATED: null,
  ACTIVATING: 'جارٍ التحقق من الترخيص...',
  ACTIVE: '✅ تم تفعيل الترخيص بنجاح!',
  OFFLINE_GRACE: '✅ الترخيص ساري (وضع عدم الاتصال المؤقت).',
  EXPIRED: 'انتهت صلاحية الترخيص.',
  REVOKED: 'تم إلغاء هذا الترخيص.',
  INVALID: 'مفتاح الترخيص غير صالح.',
  SERVER_UNAVAILABLE: 'تعذر الاتصال بخادم التراخيص. تحقق من اتصالك بالإنترنت.',
};

function setMsg(text, kind) {
  msgEl.textContent = text || '';
  msgEl.className = kind || '';
}

function setBusy(busy) {
  activateBtn.disabled = busy;
  keyEl.disabled = busy;
}

async function doActivate() {
  const key = keyEl.value.trim();
  if (!key) { setMsg('يرجى إدخال مفتاح الترخيص.', 'err'); return; }

  setBusy(true);
  setMsg('جارٍ التحقق من الترخيص...', 'info');
  retryBtn.style.display = 'none';

  try {
    const result = await window.electronAPI.license.activate(key);
    if (result.status === 'ACTIVE' || result.status === 'OFFLINE_GRACE') {
      setMsg(STATUS_MESSAGES[result.status] || '✅ تم التفعيل.', 'ok');
      // The main process closes this window and opens the app once it
      // observes the ACTIVE/OFFLINE_GRACE status — nothing further here.
    } else {
      setMsg(result.error || STATUS_MESSAGES[result.status] || 'تعذر تفعيل الترخيص.', 'err');
      if (result.status === 'SERVER_UNAVAILABLE') retryBtn.style.display = 'block';
      setBusy(false);
    }
  } catch (err) {
    setMsg('حدث خطأ غير متوقع: ' + err.message, 'err');
    setBusy(false);
  }
}

activateBtn.addEventListener('click', doActivate);
retryBtn.addEventListener('click', doActivate);
keyEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') doActivate(); });

window.electronAPI.license.onStatusChanged((status) => {
  if (status.status === 'ACTIVE' || status.status === 'OFFLINE_GRACE') {
    setMsg(STATUS_MESSAGES[status.status], 'ok');
  }
});
