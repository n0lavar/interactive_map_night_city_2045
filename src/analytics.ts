export function setupAnalytics(donate: HTMLDetailsElement) {
  const id = import.meta.env.VITE_GA_MEASUREMENT_ID?.trim();
  if (!import.meta.env.PROD || location.hostname !== 'n0lavar.github.io' || !id || !/^G-[A-Z0-9]+$/.test(id)) return;

  const target = window as Window & { dataLayer?: IArguments[] };
  const queue = target.dataLayer ??= [];
  function gtag(..._args: unknown[]) {
    queue.push(arguments);
  }
  gtag('consent', 'default', {
    analytics_storage: 'denied', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied',
  });
  gtag('js', new Date());
  // GA4 sends the initial page_view with config.
  gtag('config', id, {
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
    page_location: location.origin + location.pathname,
  });
  const script = document.createElement('script');
  script.async = true;
  script.src = 'https://www.googletagmanager.com/gtag/js?id=' + id;
  document.head.append(script);

  donate.addEventListener('toggle', () => {
    if (donate.open) gtag('event', 'donate_open');
  });
  document.addEventListener('click', event => {
    if (!(event.target instanceof Element)) return;
    const name = event.target.closest<HTMLElement>('[data-analytics]')?.dataset.analytics;
    if (name) gtag('event', name);
  });
}
