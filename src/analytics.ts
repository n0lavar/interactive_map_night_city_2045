type GoatCounter = {
  count(options: { path: string; title: string; event: boolean; no_session: boolean }): void;
};

let ready: Promise<GoatCounter | undefined> | undefined;

export async function track(name: string) {
  if (!ready) return;
  const counter = await ready;
  counter?.count({ path: name, title: name, event: true, no_session: true });
}

export function setupAnalytics(donate: HTMLDetailsElement) {
  const code = import.meta.env.VITE_GOATCOUNTER_CODE?.trim().toLowerCase();
  if (!import.meta.env.PROD || location.hostname !== 'n0lavar.github.io') return;
  if (!code || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(code)) return;

  // The script counts the page view. Wait for it before sending early clicks.
  ready = new Promise<GoatCounter | undefined>(resolve => {
    const script = document.createElement('script');
    script.async = true;
    script.src = 'https://gc.zgo.at/count.js';
    script.dataset.goatcounter = `https://${code}.goatcounter.com/count`;
    script.dataset.goatcounterSettings = JSON.stringify({ path: location.pathname, no_events: true });
    script.onload = () => resolve((window as Window & { goatcounter?: GoatCounter }).goatcounter);
    script.onerror = () => resolve(undefined);
    document.head.append(script);
  });

  donate.addEventListener('toggle', () => {
    if (donate.open) void track('donate_open');
  });
  document.addEventListener('click', event => {
    if (!(event.target instanceof Element)) return;
    const name = event.target.closest<HTMLElement>('[data-analytics]')?.dataset.analytics;
    if (name) void track(name);
  });
}
