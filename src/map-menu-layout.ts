export function fitMapMenus(container: HTMLElement) {
  const tags = container.querySelector<HTMLDetailsElement>('#tag-filters');
  const sources = container.querySelector<HTMLDetailsElement>('#source-filters');
  const sourceOptions = container.querySelector<HTMLElement>('#source-options');
  const results = container.querySelector<HTMLElement>('#search-results');
  const filters = tags?.closest('.map-menu');
  const menus = [...container.querySelectorAll<HTMLDetailsElement>(':scope > details')].map((menu) => ({
    menu,
    summary: menu.querySelector('summary')!,
    body: menu.querySelector<HTMLElement>(':scope > .filter-body')!,
  }));

  function fit() {
    const visible = menus.filter(({ menu }) => !menu.hidden);
    const gap = parseFloat(getComputedStyle(container).rowGap);
    let remaining = container.clientHeight - Math.max(0, visible.length - 1) * gap;
    const open = [];

    for (const { menu, summary, body } of visible) {
      const header = summary.getBoundingClientRect().height + 2 * menu.clientTop;
      remaining -= header;
      if (menu.open) {
        const isFilter = menu === filters;
        const style = getComputedStyle(body);
        const minimum = isFilter ? parseFloat(style.minHeight) || 0 : 0;
        let height = body.getBoundingClientRect().height;
        if (minimum) {
          const cap = parseFloat(style.getPropertyValue('--filter-extra-max-height'));
          const resultsHeight = Math.min(cap, results?.hidden ? 0 : results?.scrollHeight ?? 0);
          const sourcesHeight = Math.min(cap, sources?.open ? sourceOptions?.scrollHeight ?? 0 : 0);
          menu.style.setProperty('--search-results-height', `${resultsHeight}px`);
          menu.style.setProperty('--source-options-height', `${sourcesHeight}px`);
          height = tags?.open ? Infinity : minimum + resultsHeight + sourcesHeight;
        }
        open.push({ menu, header, height, minimum });
      }
    }

    // Fit short panels first, then divide any remaining height between the longer panels.
    remaining = Math.max(0, remaining);
    const reserved = Math.min(remaining, open.reduce((total, { minimum }) => total + minimum, 0));
    remaining -= reserved;
    open.sort((a, b) => a.height - b.height);
    for (const [index, { menu, header, height, minimum }] of open.entries()) {
      const share = remaining / (open.length - index);
      const available = Math.min(minimum, reserved) + share;
      const limit = minimum || height > available ? `${header + Math.min(height, available)}px` : '';
      if (menu.style.getPropertyValue('--menu-height') !== limit) {
        menu.style.setProperty('--menu-height', limit);
      }
      remaining -= Math.min(Math.max(0, height - Math.min(minimum, reserved)), share);
    }
  }

  const observer = new ResizeObserver(fit);
  observer.observe(container);
  tags?.addEventListener('toggle', fit);
  sources?.addEventListener('toggle', fit);
  const resultList = results?.querySelector('ul');
  if (resultList) observer.observe(resultList);
  if (results) new MutationObserver(fit).observe(results, { attributeFilter: ['hidden'] });
  for (const { menu, summary, body } of menus) {
    observer.observe(summary);
    observer.observe(body);
    menu.addEventListener('toggle', fit);
  }
}
