import type { CountryCode } from '@pet-adoption/models';

import { http } from '../../../lib/api-client';

export type LocalitySearchQuery = {
  country: CountryCode;
  /** A locality key (`toLocalityKey`); the API normalizes it the same way. */
  q: string;
};

export type LocalitySuggestion = { key: string; label: string };

/** Localities of visible listings in a country that match the typed text. */
export const searchLocalities = async (
  query: LocalitySearchQuery,
): Promise<LocalitySuggestion[]> => {
  const { data } = await http.get<{ items: LocalitySuggestion[] }>(
    '/pets/localities',
    { params: query },
  );
  return data.items;
};
