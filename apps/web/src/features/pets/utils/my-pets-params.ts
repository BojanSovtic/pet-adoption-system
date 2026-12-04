import {
  MY_PETS_SORT_OPTIONS,
  PET_LIST_DEFAULT_PAGE_SIZE,
  PET_STATUSES,
  type MyPetsQuery,
  type MyPetsSort,
  type PetStatus,
} from '@pet-adoption/models';

import type { ActiveFilter } from './pet-list-params';

/**
 * The "My pets" state kept in the URL, with the same parameter names and
 * values as `GET /api/pets/mine` (and the public list).
 */
export type MyPetsParams = {
  search: string;
  status?: PetStatus;
  sort: MyPetsSort;
  page: number;
};

const pick = <T extends string>(
  value: string | null,
  allowed: readonly T[],
): T | undefined => (allowed.includes(value as T) ? (value as T) : undefined);

/** Anything invalid in a hand-edited URL falls back to the default. */
export const parseMyPetsParams = (
  searchParams: URLSearchParams,
): MyPetsParams => {
  const page = Number(searchParams.get('page'));

  return {
    search: searchParams.get('search')?.trim() ?? '',
    status: pick(searchParams.get('status'), PET_STATUSES),
    sort: pick(searchParams.get('sort'), MY_PETS_SORT_OPTIONS) ?? 'newest',
    page: Number.isInteger(page) && page > 0 ? page : 1,
  };
};

/** Writes the state to the URL, leaving out defaults to keep it short. */
export const toMyPetsSearchParams = ({
  search,
  status,
  sort,
  page,
}: MyPetsParams): URLSearchParams => {
  const entries: Array<[string, string | undefined]> = [
    ['search', search || undefined],
    ['status', status],
    ['sort', sort === 'newest' ? undefined : sort],
    ['page', page > 1 ? String(page) : undefined],
  ];

  return new URLSearchParams(
    entries.filter((entry): entry is [string, string] => Boolean(entry[1])),
  );
};

/** The API query for this state; also used in the TanStack Query key. */
export const toMyPetsQuery = ({
  search,
  status,
  sort,
  page,
}: MyPetsParams): MyPetsQuery => ({
  search: search || undefined,
  status,
  sort,
  page,
  pageSize: PET_LIST_DEFAULT_PAGE_SIZE,
});

/** The search and status as removable chips (sort is not a filter). */
export const getMyPetsActiveFilters = ({
  search,
  status,
}: MyPetsParams): ActiveFilter<MyPetsParams>[] => [
  ...(search
    ? [
        {
          id: 'search',
          label: { key: 'filters.searchChip', options: { search } },
          remove: { search: '' },
        },
      ]
    : []),
  ...(status
    ? [
        {
          id: 'status',
          label: { key: `status.${status}` },
          remove: { status: undefined },
        },
      ]
    : []),
];
