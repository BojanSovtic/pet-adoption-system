import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { COUNTRY_CODES, type CountryCode } from '@pet-adoption/models';

import { formatCountry } from '../../../lib/format-country';

export type CountryOption = { value: CountryCode; label: string };

/**
 * Countries as select options, alphabetical by their name in the current
 * language ("Germany" sorts under G in English, "Nemačka" under N in
 * Serbian). Every country by default; the list filter passes only the
 * countries that have listings.
 */
export const useCountryOptions = (
  codes: readonly CountryCode[] = COUNTRY_CODES,
): CountryOption[] => {
  const { i18n } = useTranslation();
  const { language } = i18n;

  return useMemo(() => {
    const collator = new Intl.Collator(
      language === 'sr' ? 'sr-Latn' : language,
    );

    return codes
      .map((value) => ({ value, label: formatCountry(value, language) }))
      .sort((a, b) => collator.compare(a.label, b.label));
  }, [codes, language]);
};
