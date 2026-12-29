// Generation-only failure contracts. Default read-route headers remain nullable.
export function createStoryRequestError(code) {
  return Object.assign(new Error(code), { code });
}

export async function withStoryTokenTimeout(work, code, timeoutMs = 10000) {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(work),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(createStoryRequestError(code)), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export function storyRequestErrorFromResponse(status, data = {}) {
  const code = String(data.code || data.errorCode || '').toUpperCase();
  const message = String(data.error || data.message || '');
  const rejection = (errorCode) => Object.assign(createStoryRequestError(errorCode), {
    confirmedRejection: status >= 400 && status < 500,
  });
  // Older servers do not return typed codes for Auth / App Check rejection.
  if (/APP_CHECK|APP_INTEGRITY/.test(code) || /app integrity|app check|app verification/i.test(message)) {
    return rejection('STORY_APP_CHECK_FAILED');
  }
  if (status === 401 || /AUTH_REQUIRED|TOKEN_EXPIRED|UNAUTHENTICATED/.test(code)
      || /please log in|sign.in.*expired/i.test(message)) {
    return rejection('STORY_AUTH_REQUIRED');
  }
  // A security 403 is not proof of missing paid access. Match actual eligibility only.
  if ((status === 402 || status === 403) && (data.teddies === 0
      || /^(INSUFFICIENT_CREDITS|NO_STORY_CREDITS|STORY_CREDITS_EXHAUSTED|CREDITS_EXHAUSTED|PAYMENT_REQUIRED)$/.test(code)
      || /tonight.s stories are complete|no (?:paid |story )?credits|insufficient (?:story )?credits/i.test(message))) {
    return rejection('STORY_CREDITS_REQUIRED');
  }
  if (status === 429) {
    return Object.assign(rejection('STORY_RATE_LIMITED'), {
      rateLimited: true, waitMins: Math.ceil((Number(data.retryAfter) || 300) / 60),
    });
  }
  return rejection('STORY_REQUEST_FAILED');
}

export function storyRequestMessageKey(error) {
  if (error?.code === 'STORY_OFFLINE') return 'story_offline_generate';
  if (error?.code === 'STORY_AUTH_REQUIRED' || error?.code === 'STORY_AUTH_FAILED') return 'story_sign_in_retry';
  if (error?.code === 'STORY_APP_CHECK_REQUIRED' || error?.code === 'STORY_APP_CHECK_FAILED') return 'story_integrity_retry';
  if (error?.code === 'STORY_CREDITS_REQUIRED') return 'stories_complete';
  if (error?.rateLimited) return 'story_rate_limit';
  return 'story_request_retry';
}
