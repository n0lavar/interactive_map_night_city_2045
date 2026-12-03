export type Locale = 'en' | 'ru';
type LocationText = { name?: string; description?: string };
type LocationDictionary = Record<string, Record<string, LocationText>>;
type PluralLabels = Partial<Record<Intl.LDMLPluralRule, string>>;
type EnglishUi = typeof import('../public/locales/en.json')['ui'];
type RussianUi = Partial<Omit<EnglishUi, 'locations'>> & { locations?: PluralLabels };

async function loadLocale<Ui>(locale: Locale): Promise<{
  ui: Ui;
  sources: Record<string, string>;
  locations: LocationDictionary;
}> {
  const response = await fetch(`${import.meta.env.BASE_URL}locales/${locale}.json`);
  if (!response.ok) {
    throw new Error(`Could not load locale ${locale} (${response.status})`);
  }
  return response.json();
}

const [en, ru] = await Promise.all([
  loadLocale<EnglishUi>('en'),
  loadLocale<RussianUi>('ru').catch(() => undefined),
]);

export const messages = { en: en.ui, ru: { ...en.ui, ...ru?.ui } };
const locations = { en: en.locations, ru: ru?.locations };
const sources = { en: en.sources, ru: ru?.sources };

export function locationText(locale: Locale, reference: string) {
  const [publicationId, code] = reference.split(':');
  const translation = locations[locale]?.[publicationId]?.[code];
  const fallback = en.locations[publicationId]?.[code];
  return {
    code,
    publication: sources[locale]?.[publicationId] ?? en.sources[publicationId] ?? publicationId,
    name: translation?.name ?? fallback?.name ?? code,
    description: translation?.description ?? fallback?.description ?? '',
  };
}

export function locationCount(locale: Locale, count: number): string {
  const words: PluralLabels | undefined = locale === 'ru' ? ru?.ui.locations : en.ui.locations;
  const plural = new Intl.PluralRules(locale).select(count);
  const fallback = count === 1 ? en.ui.locations.one : en.ui.locations.other;
  return `${new Intl.NumberFormat(locale).format(count)} ${words?.[plural] ?? fallback}`;
}
