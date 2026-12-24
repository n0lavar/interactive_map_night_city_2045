const quotedSuffix = /\s+(?:(?:aka|concept:)\s+)?("[^"]+"|“[^”]+”|«[^»]+»|„[^“]+“)$/iu;

function words(name: string): string[] {
  return name.normalize('NFC').toLowerCase().split(/[\p{P}\s]+/u)
    .filter(word => word && word !== 'the');
}

function parseName(name: string, exceptions: string[][]) {
  const suffix = quotedSuffix.exec(name.trimEnd());
  const base = words(name.slice(0, suffix?.index));
  const qualifier = suffix ? words(suffix[1]).join('') : '';
  const group = exceptions.find(names => names.includes(name));
  return { name, base, qualifier, group, key: Array.from(base.join('')) };
}

function withinOneEdit(left: string[], right: string[]): boolean {
  if (Math.abs(left.length - right.length) > 1) return false;

  // At the first mismatch, skip one insertion, deletion or substitution.
  let index = 0;
  while (index < left.length && left[index] === right[index]) index++;
  let other = index;
  if (left.length >= right.length) index++;
  if (right.length >= left.length) other++;
  while (index < left.length) {
    if (left[index++] !== right[other++]) return false;
  }
  return true;
}

function includesWords(longer: string[], shorter: string[]): boolean {
  if (!shorter.length || longer.at(-1) !== shorter.at(-1)) return false;
  let next = 0;
  for (const word of longer) {
    if (word === shorter[next]) next++;
  }
  return next === shorter.length;
}

type LabelName = ReturnType<typeof parseName>;

function matches(left: LabelName, right: LabelName, separate: string[][]): boolean {
  if (left.name === right.name) return true;
  if (separate.some(group => group.includes(left.name) && group.includes(right.name))) return false;
  if (left.group && right.group) return left.group === right.group;
  if (left.qualifier && right.qualifier && left.qualifier !== right.qualifier) return false;
  if (withinOneEdit(left.key, right.key)) return true;
  return left.base.length > right.base.length
    ? includesWords(left.base, right.base)
    : includesWords(right.base, left.base);
}

type LabelExceptions = { merge: string[][]; separate: string[][] };

export function markerLabel(names: string[], exceptions: LabelExceptions = { merge: [], separate: [] }): string {
  if (names.length < 2) return names[0] ?? '';
  const labels: LabelName[] = [];
  for (const name of names) {
    const candidate = parseName(name, exceptions.merge);
    const index = labels.findIndex(label => matches(label, candidate, exceptions.separate));
    if (index === -1) {
      labels.push(candidate);
    } else if (name.length > labels[index].name.length) {
      labels[index] = candidate;
    }
  }
  return labels.map(label => label.name).join('\n');
}
