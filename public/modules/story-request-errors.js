// Generation-only failure contracts. Default read-route headers remain nullable.
const REASON_CODES = Object.freeze([
  'AUTH_MISSING', 'AUTH_REJECTED', 'AUTH_TOKEN_FAILED', 'AUTH_TOKEN_EXPIRED',
  'APP_CHECK_MISSING', 'APP_CHECK_REJECTED', 'APP_CHECK_TOKEN_FAILED',
  'OFFLINE', 'NETWORK_ERROR', 'TIMEOUT', 'CREDITS_REQUIRED',
  'RATE_LIMITED', 'REQUEST_FAILED',
]);
const REASON_CODE_SET = new Set(REASON_CODES);

function safeReasonCode(value) {
  const code = String(value || '').trim().toUpperCase();
  return REASON_CODE_SET.has(code) ? code : null;
}

export function createStoryRequestError(code, reasonCode = null) {
  const error = Object.assign(new Error(code), { code });
  const fixed = safeReasonCode(reasonCode) || reasonForInternalCode(code);
  if (fixed) error.reasonCode = fixed;
  return error;
}

function reasonForInternalCode(code) {
  switch (String(code || '')) {
    case 'STORY_OFFLINE': return 'OFFLINE';
    case 'STORY_AUTH_REQUIRED': return 'AUTH_MISSING';
    case 'STORY_AUTH_TOKEN_FAILED':
    case 'STORY_AUTH_FAILED': return 'AUTH_TOKEN_FAILED';
    case 'STORY_AUTH_EXPIRED': return 'AUTH_TOKEN_EXPIRED';
    case 'STORY_APP_CHECK_REQUIRED': return 'APP_CHECK_MISSING';
    case 'STORY_APP_CHECK_TOKEN_FAILED':
    case 'STORY_APP_CHECK_FAILED': return 'APP_CHECK_TOKEN_FAILED';
    case 'STORY_APP_CHECK_REJECTED': return 'APP_CHECK_REJECTED';
    case 'STORY_CREDITS_REQUIRED': return 'CREDITS_REQUIRED';
    case 'STORY_RATE_LIMITED': return 'RATE_LIMITED';
    case 'STORY_TIMEOUT': return 'TIMEOUT';
    case 'STORY_NETWORK_ERROR': return 'NETWORK_ERROR';
    case 'STORY_REQUEST_FAILED': return 'REQUEST_FAILED';
    case 'STORY_QUALITY_GATE_FAILED': return 'REQUEST_FAILED';
    default: return null;
  }
}

export async function withStoryTokenTimeout(work, code, timeoutMs = 10000) {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(work),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(createStoryRequestError(code, code === 'STORY_AUTH_REQUIRED' ? 'AUTH_TOKEN_FAILED' : undefined)), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export function storyRequestErrorFromResponse(status, data = {}) {
  const explicit = safeReasonCode(data.reasonCode) || safeReasonCode(data.errorCode) || safeReasonCode(data.code);
  const code = String(data.code || data.errorCode || '').toUpperCase();
  const message = String(data.error || data.message || '');
  const rejection = (errorCode, reasonCode) => Object.assign(createStoryRequestError(errorCode, reasonCode), {
    confirmedRejection: status >= 400 && status < 500,
  });

  // Backend may provide a known reason code, but never pass arbitrary server text through.
  if (explicit === 'CREDITS_REQUIRED') return rejection('STORY_CREDITS_REQUIRED', explicit);
  if (explicit?.startsWith('APP_CHECK_')) return rejection(explicit === 'APP_CHECK_MISSING'
    ? 'STORY_APP_CHECK_REQUIRED' : explicit === 'APP_CHECK_REJECTED'
      ? 'STORY_APP_CHECK_REJECTED' : 'STORY_APP_CHECK_FAILED', explicit);
  if (explicit?.startsWith('AUTH_')) return rejection('STORY_AUTH_REQUIRED', explicit);

  // Older servers do not return typed codes for Auth / App Check rejection.
  if ((status === 401 || status === 403) && (/APP_CHECK|APP_INTEGRITY/.test(code) || /app integrity|app check|app verification/i.test(message))) {
    return rejection('STORY_APP_CHECK_REJECTED', 'APP_CHECK_REJECTED');
  }
  if (status === 401 || /AUTH_REQUIRED|TOKEN_EXPIRED|UNAUTHENTICATED/.test(code)
      || /please log in|sign.in.*expired/i.test(message)) {
    return rejection('STORY_AUTH_REQUIRED', /TOKEN_EXPIRED/.test(code) || /sign.in.*expired/i.test(message)
      ? 'AUTH_TOKEN_EXPIRED' : /AUTH_REQUIRED/.test(code) || /please log in/i.test(message)
        ? 'AUTH_MISSING' : 'AUTH_REJECTED');
  }
  // A security 403 is not proof of missing paid access. Match actual eligibility only.
  if ((status === 402 || status === 403) && (data.teddies === 0
      || /^(INSUFFICIENT_CREDITS|NO_STORY_CREDITS|STORY_CREDITS_EXHAUSTED|CREDITS_EXHAUSTED|PAYMENT_REQUIRED)$/.test(code)
      || /tonight.s stories are complete|no (?:paid |story )?credits|insufficient (?:story )?credits/i.test(message))) {
    return rejection('STORY_CREDITS_REQUIRED', 'CREDITS_REQUIRED');
  }
  if (status === 429) {
    return Object.assign(rejection('STORY_RATE_LIMITED', 'RATE_LIMITED'), {
      rateLimited: true, waitMins: Math.ceil((Number(data.retryAfter) || 300) / 60),
    });
  }
  return rejection('STORY_REQUEST_FAILED', 'REQUEST_FAILED');
}

export function storyRequestMessageKey(error) {
  if (error?.code === 'STORY_OFFLINE') return 'story_offline_generate';
  if (error?.code === 'STORY_AUTH_REQUIRED' || error?.code === 'STORY_AUTH_FAILED' || error?.code === 'STORY_AUTH_EXPIRED' || error?.code === 'STORY_AUTH_TOKEN_FAILED') return 'story_sign_in_retry';
  if (error?.code === 'STORY_APP_CHECK_REQUIRED' || error?.code === 'STORY_APP_CHECK_FAILED' || error?.code === 'STORY_APP_CHECK_REJECTED' || error?.code === 'STORY_APP_CHECK_TOKEN_FAILED') return 'story_integrity_retry';
  if (error?.code === 'STORY_CREDITS_REQUIRED') return 'stories_complete';
  if (error?.code === 'STORY_QUALITY_GATE_FAILED' || error?.diagnosticCode === 'QUALITY_GATE_FAILED') return 'story_quality_retry';
  if (error?.rateLimited) return 'story_rate_limit';
  return 'story_request_retry';
}
