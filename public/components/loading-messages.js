import { t } from '../modules/i18n.js';

// Stable keys only: there is no separate English fallback in the animation.
export const LOADING_MESSAGES = Array.from({ length: 10 }, (_, i) => ({ key: `dt_load_msg_${i + 1}` }));
export function resolveLoadingMessage(entry) { return entry ? t(entry.key) : ''; }
export default LOADING_MESSAGES;
