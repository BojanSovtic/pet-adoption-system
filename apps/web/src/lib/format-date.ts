// Serbian texts use the Latin script; plain "sr" would format in Cyrillic.
const toDateLocale = (language: string) =>
  language === 'sr' ? 'sr-Latn' : language;

/**
 * A date (ISO string from the API) in the interface language, e.g.
 * "26/10/2026". An unreadable date gives "" (not "Invalid Date"), so callers
 * can leave it out.
 */
export const formatDate = (isoDate: string, language: string): string => {
  const date = new Date(isoDate);

  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleDateString(toDateLocale(language));
};

/** A date and time in the interface language, e.g. "26/10/2026, 14:05". */
export const formatDateTime = (isoDate: string, language: string): string =>
  new Date(isoDate).toLocaleString(toDateLocale(language), {
    dateStyle: 'short',
    timeStyle: 'short',
  });
