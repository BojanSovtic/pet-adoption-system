import { useQueries } from '@tanstack/react-query';

import { getPet } from '../api/get-pet';
import { petQueryKeys } from '../api/pet-query-keys';

/**
 * One detail query per id, in the same order. These are the pet page's cache
 * entries, so a pet that was just viewed shows at once and an edit or status
 * change refreshes it here too.
 */
export const usePetsById = (petIds: readonly string[]) =>
  useQueries({
    queries: petIds.map((id) => ({
      queryKey: petQueryKeys.detail(id),
      queryFn: () => getPet(id),
    })),
  });
