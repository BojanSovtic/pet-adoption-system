import { PET_SHORTLIST_MAX } from '../stores/pet-shortlist-store';

// Pet ids are MongoDB ObjectIds. Anything else can't be a pet, so it is
// dropped here instead of costing a request that can only answer 404.
const PET_ID_PATTERN = /^[a-f\d]{24}$/i;

/**
 * The pets on the comparison page, from `?ids=a,b,c`: valid ids only, without
 * duplicates, in URL order, at most `PET_SHORTLIST_MAX`. The URL (not the
 * shortlist store) decides what the page shows, so a shared or reloaded link
 * still works.
 */
export const parseCompareIds = (value: string | null): string[] => {
  const ids = (value ?? '')
    .split(',')
    .map((id) => id.trim().toLowerCase())
    .filter((id) => PET_ID_PATTERN.test(id));

  return [...new Set(ids)].slice(0, PET_SHORTLIST_MAX);
};

/** `?ids=a,b` with readable commas (URLSearchParams would write `%2C`). */
export const toCompareSearch = (petIds: readonly string[]): string =>
  petIds.length > 0 ? `?ids=${petIds.map(encodeURIComponent).join(',')}` : '';
