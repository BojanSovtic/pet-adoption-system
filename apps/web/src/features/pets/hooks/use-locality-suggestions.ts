import { keepPreviousData, skipToken, useQuery } from '@tanstack/react-query';
import {
  PET_LOCALITY_MIN_LENGTH,
  toLocalityKey,
  type CountryCode,
} from '@pet-adoption/models';

import { SEARCH_DEBOUNCE_MS } from '../../../lib/use-debounced-search-input';
import { useDebouncedValue } from '../../../lib/use-debounced-value';
import { searchLocalities } from '../api/search-localities';
import { petQueryKeys } from '../api/pet-query-keys';

// Suggestions change only when someone lists or removes a pet.
const SUGGESTIONS_STALE_MS = 5 * 60 * 1000;

/**
 * Spellings of localities that already have listings in `country` and match
 * `text`, for a text field's `<datalist>`. They only help: the field takes
 * any typed text, and the list filter matches typed text the same way.
 *
 * Asks after a pause in typing, and only from PET_LOCALITY_MIN_LENGTH
 * characters. The request and its cache key use the locality key, so
 * "Novi Sad", "novi sad" and "Novi-Sad" share one request.
 */
export const useLocalitySuggestions = (
  country: CountryCode | undefined,
  text: string,
): string[] => {
  const q = toLocalityKey(useDebouncedValue(text, SEARCH_DEBOUNCE_MS));
  const query =
    country && q.length >= PET_LOCALITY_MIN_LENGTH ? { country, q } : null;

  const { data } = useQuery({
    queryKey: petQueryKeys.localities(query),
    queryFn: query ? () => searchLocalities(query) : skipToken,
    staleTime: SUGGESTIONS_STALE_MS,
    placeholderData: keepPreviousData,
    // Suggestions are optional: a failure shows none, not an error toast.
    meta: { skipGlobalErrorToast: true },
  });

  return query && data ? data.map(({ label }) => label) : [];
};
