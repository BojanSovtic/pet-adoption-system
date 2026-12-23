import type { CountryCode } from '@pet-adoption/models';

import { http } from '../../../lib/api-client';

/** The countries that have visible listings (for the list's country filter). */
export const getPetCountries = async (): Promise<CountryCode[]> => {
  const { data } = await http.get<{ items: CountryCode[] }>('/pets/countries');
  return data.items;
};
