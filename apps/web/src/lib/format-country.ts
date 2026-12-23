// Serbian texts use the Latin script; plain "sr" would name countries in
// Cyrillic (see lib/format-date.ts).
const toRegionLocale = (language: string) =>
  language === 'sr' ? 'sr-Latn' : language;

const displayNames = new Map<string, Intl.DisplayNames>();

const getDisplayNames = (language: string): Intl.DisplayNames => {
  const locale = toRegionLocale(language);
  let names = displayNames.get(locale);

  if (!names) {
    names = new Intl.DisplayNames([locale], {
      type: 'region',
      fallback: 'code',
    });
    displayNames.set(locale, names);
  }

  return names;
};

/**
 * A country's name in the interface language, from its ISO 3166-1 alpha-2
 * code (plus XK, Kosovo, which the browsers name though it isn't in ISO), so
 * no country list needs translating. A code the browser can't name, or can't
 * read at all, is shown as it is.
 */
export const formatCountry = (code: string, language: string): string => {
  try {
    return getDisplayNames(language).of(code) ?? code;
  } catch {
    return code;
  }
};
