// This local module runs even when the external auth SDK cannot load.
import './static-localization.js';
import { i18n } from './i18n.js';
window.setAppLanguage = i18n.setLang;

// A worker can outlive the screen and cannot read window.localStorage.
function syncNotificationLocale() {
  const workers = navigator.serviceWorker;
  if (!workers) return;
  const post = worker => worker?.postMessage({ type: 'LOCALE_COPY', lang: i18n.getLang(), body: i18n.t('notification_default') });
  post(workers.controller);
  workers.ready.then(reg => post(reg.active)).catch(() => {});
}
window.addEventListener('sas:languagechange', syncNotificationLocale);
syncNotificationLocale();
