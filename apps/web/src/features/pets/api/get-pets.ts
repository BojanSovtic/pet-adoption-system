import type { Paginated, Pet, PetListQuery } from '@pet-adoption/models';

import { http } from '../../../lib/api-client';

// Axios leaves `undefined` params out of the query string. `goodWith` is sent
// as one comma-separated value: Axios would otherwise write `goodWith[]=…`,
// which the API rejects like any repeated parameter.
export const getPets = async ({
  goodWith,
  ...query
}: PetListQuery): Promise<Paginated<Pet>> => {
  const { data } = await http.get<Paginated<Pet>>('/pets', {
    params: { ...query, goodWith: goodWith?.join(',') },
  });
  return data;
};
