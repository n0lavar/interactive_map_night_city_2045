export type Locale = 'en' | 'ru';
type LocationText = { name?: string; description?: string; notes?: string };
type LocationDictionary = Record<string, Record<string, LocationText>>;
type DistrictDictionary = Record<string, LocationText>;
type PluralLabels = Partial<Record<Intl.LDMLPluralRule, string>>;
type EnglishUi = typeof import('../public/locales/en.json')['ui'];
type RussianUi = Partial<Omit<EnglishUi, 'locations'>> & { locations?: PluralLabels };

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

const english = loadDictionary<EnglishUi>('en');
let russian: Promise<Dictionary<RussianUi> | undefined> | undefined;

export type Localization = Awaited<ReturnType<typeof loadLocale>>;

export async function loadLocale(locale: Locale) {
  if (locale === 'ru') {
    russian ??= loadDictionary<RussianUi>('ru').catch(() => {
      russian = undefined;
      return undefined;
    });
  }
  const [en, translation] = await Promise.all([
    english,
    locale === 'ru' ? russian : undefined,
  ]);
  const numberFormat = new Intl.NumberFormat(locale);
  const hoursFormat = new Intl.NumberFormat(locale, { style: 'unit', unit: 'hour', unitDisplay: 'short' });
  const minutesFormat = new Intl.NumberFormat(locale, { style: 'unit', unit: 'minute', unitDisplay: 'short' });
  const pluralRules = new Intl.PluralRules(locale);
  const words: PluralLabels = translation?.ui.locations ?? en.ui.locations;
  const publicationTitle = (id: string) => translation?.sources[id] ?? en.sources[id] ?? id;
  return {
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
