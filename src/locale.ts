type Locale = 'en' | 'ru';
type LocationText = { name?: string; description?: string; notes?: string };
type LocationDictionary = Record<string, Record<string, LocationText>>;
type DistrictDictionary = Record<string, LocationText>;
type PluralLabels = Partial<Record<Intl.LDMLPluralRule, string>>;
type EnglishUi = typeof import('../public/locales/en.json')['ui'];
type TranslatedUi = Partial<Omit<EnglishUi, 'locations'>> & { locations?: PluralLabels };

type Dictionary<Ui> = {
  ui: Ui;
  sources: Record<string, string>;
  locations: LocationDictionary;
  districts?: DistrictDictionary;
  streets?: Record<string, string>;
  tags: Record<string, { label: string }>;
};

async function loadDictionary<Ui>(locale: Locale): Promise<Dictionary<Ui>> {
  const response = await fetch(`${import.meta.env.BASE_URL}locales/${locale}.json`);
  if (!response.ok) {
    throw new Error(`Could not load locale ${locale} (${response.status})`);
  }
  return response.json();
}

function exceptionGroups(value: unknown): string[][] {
  if (!Array.isArray(value)) return [];
  return value.filter(group => Array.isArray(group) && group.every(name => typeof name === 'string'));
}

async function loadLabelExceptions(locale: string) {
  const language = new Intl.Locale(locale).language;
  const response = await fetch(`${import.meta.env.BASE_URL}marker-label-exceptions/${language}.json`);
  if (!response.ok) return;
  const rules: unknown = await response.json();
  if (Array.isArray(rules)) return { merge: exceptionGroups(rules), separate: [] };
  if (!record(rules)) return;
  return { merge: exceptionGroups(rules.merge), separate: exceptionGroups(rules.separate) };
}

const english = loadDictionary<EnglishUi>('en');
let russian: Promise<Dictionary<TranslatedUi> | undefined> | undefined;

export type CustomLocale = { name: string; locale: string; dictionary: Dictionary<TranslatedUi> };

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function validStrings(value: unknown, depth: number): boolean {
  if (!depth) return typeof value === 'string';
  return record(value) && Object.values(value).every(item => validStrings(item, depth - 1));
}

export function parseCustomLocale(value: unknown): CustomLocale | undefined {
  if (!record(value) || typeof value.name !== 'string' || !value.name || !record(value.dictionary)) return;
  const { name, dictionary } = value;
  const { ui = {}, sources = {}, tags = {}, locations = {}, streets = {}, districts = {} } = dictionary;
  if (!record(ui) || !Object.entries(ui).every(([key, item]) => validStrings(item, key === 'locations' ? 1 : 0))
      || !validStrings(sources, 1) || !validStrings(tags, 2) || !validStrings(locations, 3)
      || !validStrings(streets, 1) || !validStrings(districts, 2)) return;
  if (![ui, sources, tags, locations, streets, districts].some(section => record(section) && Object.keys(section).length)) return;

  let locale = 'en';
  try {
    locale = Intl.NumberFormat.supportedLocalesOf(name.replaceAll('_', '-'))[0] ?? locale;
  } catch {
    // A descriptive filename need not be a language tag.
  }
  return { name, locale, dictionary: { ui, sources, tags, locations, streets, districts } as Dictionary<TranslatedUi> };
}

export type Localization = Awaited<ReturnType<typeof loadLocale>>;

export async function loadLocale(selection: Locale | CustomLocale) {
  const locale = typeof selection === 'string' ? selection : selection.locale;
  if (selection === 'ru') {
    russian ??= loadDictionary<TranslatedUi>('ru').catch(() => {
      russian = undefined;
      return undefined;
    });
  }
  const [en, translation, labelExceptions] = await Promise.all([
    english,
    selection === 'ru' ? russian : selection === 'en' ? undefined : selection.dictionary,
    loadLabelExceptions(locale).catch(() => undefined),
  ]);
  const numberFormat = new Intl.NumberFormat(locale);
  const hoursFormat = new Intl.NumberFormat(locale, { style: 'unit', unit: 'hour', unitDisplay: 'short' });
  const minutesFormat = new Intl.NumberFormat(locale, { style: 'unit', unit: 'minute', unitDisplay: 'short' });
  const pluralRules = new Intl.PluralRules(locale);
  const words: PluralLabels = translation?.ui.locations ?? en.ui.locations;
  const publicationTitle = (id: string) => translation?.sources[id] ?? en.sources[id] ?? id;
  return {
    locale,
    labelExceptions,
    messages: { ...en.ui, ...translation?.ui },
    publicationTitle,
    formatNumber: numberFormat.format,
    formatDuration(value: number) {
      const total = Math.ceil(value);
      if (total < 60) return minutesFormat.format(total);
      const hours = hoursFormat.format(Math.floor(total / 60));
      const minutes = total % 60;
      return minutes ? `${hours} ${minutesFormat.format(minutes)}` : hours;
    },
    streetName(id: string) {
      return translation?.streets?.[id] ?? en.streets?.[id] ?? '';
    },
    districtText(id: string) {
      const localized = translation?.districts?.[id];
      const fallback = en.districts?.[id];
      return {
        name: localized?.name ?? fallback?.name ?? id,
        description: localized?.description ?? fallback?.description ?? '',
        notes: localized?.notes ?? fallback?.notes,
      };
    },
    activeFilterCount(count: number) {
      return (translation?.ui.activeFilters ?? en.ui.activeFilters)
        .replace('{count}', () => numberFormat.format(count));
    },
    tagLabel(id: string) {
      return translation?.tags[id]?.label ?? en.tags[id]?.label ?? id;
    },
    locationText(reference: string) {
      const [publicationId, code] = reference.split(':');
      const localized = translation?.locations[publicationId]?.[code];
      const fallback = en.locations[publicationId]?.[code];
      return {
        code,
        publication: publicationTitle(publicationId),
        name: localized?.name ?? fallback?.name ?? code,
        description: localized?.description ?? fallback?.description ?? '',
        notes: localized?.notes ?? fallback?.notes,
      };
    },
    locationCount(count: number) {
      const fallback = count === 1 ? en.ui.locations.one : en.ui.locations.other;
      return `${numberFormat.format(count)} ${words[pluralRules.select(count)] ?? fallback}`;
    },
  };
}
