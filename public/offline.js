const retryButton = document.getElementById('retry-btn');
if (retryButton) {
  retryButton.addEventListener('click', async () => {
    const { getCurrentLanguage, SUPPORTED_LANGUAGES } = await import('./modules/i18n.js');
    const requested = new URL(window.location.href).searchParams.get('lang');
    const locale = SUPPORTED_LANGUAGES.includes(requested) ? requested : getCurrentLanguage();
    // Fixed same-origin destination: never trust an arbitrary redirect parameter.
    const app = new URL('/', window.location.href);
    app.searchParams.set('lang', locale);
    window.location.assign(app.href);
  });
}
