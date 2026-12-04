export function fitMapMenus(container: HTMLElement) {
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
      if (menu.open) open.push({ menu, header, height: body.getBoundingClientRect().height });
    }

    // Fit short panels first, then divide any remaining height between the longer panels.
    open.sort((a, b) => a.height - b.height);
    for (const [index, { menu, header, height }] of open.entries()) {
      const share = Math.max(0, remaining) / (open.length - index);
      const limit = height > share ? `${header + share}px` : '';
      if (menu.style.getPropertyValue('--menu-height') !== limit) {
        menu.style.setProperty('--menu-height', limit);
      }
      remaining -= Math.min(height, share);
    }
  }

  const observer = new ResizeObserver(fit);
  observer.observe(container);
  for (const { menu, summary, body } of menus) {
    observer.observe(summary);
    observer.observe(body);
    menu.addEventListener('toggle', fit);
  }
}
