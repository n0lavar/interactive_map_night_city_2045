export function readPreference(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writePreference(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    // The controls still work when browser storage is unavailable.
    return false;
  }
}

export function readJsonPreference(key: string): unknown {
  try {
    return JSON.parse(readPreference(key) ?? 'null');
  } catch {
    return null;
  }
}

export function writeJsonPreference(key: string, value: unknown) {
  writePreference(key, JSON.stringify(value));
}

// Dynamic selects only have valid options once their data has loaded.
export function savedOption<T extends string>(control: HTMLSelectElement, options: T[]) {
  const saved = readPreference(controlKey(control));
  return options.find((option) => option === saved);
}

const searchControl = 'input[type="search"][id]';
const controls = `:is(details[id], select[id], input[type="checkbox"][id], input[type="radio"][id][name], ${searchControl}):not([data-no-preference])`;
type Control = HTMLDetailsElement | HTMLSelectElement | HTMLInputElement;

function controlKey(control: Control) {
  if (control instanceof HTMLInputElement && control.type === 'radio') {
    return `night-city-control:radio:${control.name}`;
  }
  return control.dataset.preferenceKey ?? `night-city-control:${control.id}`;
}

export function saveControlPreference(control: Control) {
  if (control instanceof HTMLInputElement && control.type === 'radio' && !control.checked) return;

  const value = control instanceof HTMLDetailsElement ? String(control.open)
    : control instanceof HTMLInputElement && control.type === 'checkbox' ? String(control.checked)
    : control instanceof HTMLInputElement && control.type === 'radio' ? control.id
    : control.value;
  writePreference(controlKey(control), value);
}

export function rememberControls(container: HTMLElement) {
  // Use stable IDs for new controls and a stable shared name for each radio group.
  for (const control of container.querySelectorAll<Control>(controls)) {
    if (control.hasAttribute('data-deferred')) continue;
    const value = readPreference(controlKey(control));
    if (value === null) continue;

    if (control instanceof HTMLDetailsElement) control.open = value === 'true';
    else if (control instanceof HTMLSelectElement) {
      if (Array.from(control.options).some((option) => option.value === value)) control.value = value;
    } else if (control.type === 'checkbox') control.checked = value === 'true';
    else if (control.type === 'radio') {
      if (control.id === value) control.checked = true;
    } else control.value = value;
  }

  const save = ({ target }: Event) => {
    if (target instanceof HTMLElement && target.matches(controls)) saveControlPreference(target as Control);
  };
  container.addEventListener('change', save);
  container.addEventListener('input', (event) => {
    if (event.target instanceof HTMLInputElement && event.target.matches(searchControl)) save(event);
  });
  container.addEventListener('toggle', save, true);
  // A reload can precede the queued toggle event.
  window.addEventListener('pagehide', () => {
    for (const control of container.querySelectorAll<HTMLDetailsElement>('details[id]:not([data-no-preference])')) {
      saveControlPreference(control);
    }
  });
}
