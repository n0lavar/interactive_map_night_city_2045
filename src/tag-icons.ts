export function resolveTagIcons(tags: Iterable<string>, icons: ReadonlyMap<string, string>): string[] {
  const resolved = new Set<string>();
  for (const tag of tags) {
    let path = tag;
    while (path) {
      const icon = icons.get(path);
      if (icon) {
        resolved.add(icon);
        break;
      }
      const separator = path.lastIndexOf('.');
      if (separator < 0) break;
      path = path.slice(0, separator);
    }
  }
  return [...resolved];
}
