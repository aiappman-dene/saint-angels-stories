// Compatibility facade: older callers and the app use one language and catalogue.
import { t, getCurrentLanguage, setCurrentLanguage } from './modules/i18n.js';
export const i18n = { t, setLang: setCurrentLanguage, getLang: getCurrentLanguage };
if (typeof window !== 'undefined') window.i18n = i18n;
