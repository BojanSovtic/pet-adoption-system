import {
  COUNTRY_CODES,
  PET_AGE_MAX,
  PET_ALONE_TIMES,
  PET_COMPATIBILITY_TARGETS,
  PET_LIST_DEFAULT_PAGE_SIZE,
  PET_LOCALITY_MAX_LENGTH,
  PET_SEX_FILTERS,
  PET_SORT_OPTIONS,
  PET_SPECIES,
  PET_STATUSES,
  type CountryCode,
  type PetAloneTimeKnown,
  type PetCompatibilityTarget,
  type PetListQuery,
  type PetSexFilter,
  type PetSort,
  type PetSpecies,
  type PetStatus,
  toLocalityKey,
} from '@pet-adoption/models';

/**
 * The list state kept in the URL. The parameter names and values match
 * `GET /api/pets` (see PetListQuery). To add a filter: add it here, in
 * `parsePetListParams`, `toPetListSearchParams`, `toPetListQuery` and
 * `getActiveFilters`, and give it a control on the page.
 */
export type PetListParams = {
  search: string;
  species?: PetSpecies;
  status?: PetStatus;
  country?: CountryCode;
  /**
   * The text typed in the locality filter ('' for none), sent as it is: the
   * API matches it by its locality key, so it needn't be a suggestion. Only
   * with a country.
   */
  locality: string;
  sex?: PetSexFilter;
  /** In PET_COMPATIBILITY_TARGETS order, without duplicates. */
  goodWith: PetCompatibilityTarget[];
  ageMin?: number;
  ageMax?: number;
  aloneTime?: PetAloneTimeKnown;
  sort: PetSort;
  page: number;
};

/** The state with nothing chosen: what "Clear all" goes back to. */
export const DEFAULT_PET_LIST_FILTERS: Omit<PetListParams, 'sort' | 'page'> = {
  search: '',
  species: undefined,
  status: undefined,
  country: undefined,
  locality: '',
  sex: undefined,
  goodWith: [],
  ageMin: undefined,
  ageMax: undefined,
  aloneTime: undefined,
};

const pick = <T extends string>(
  value: string | null,
  allowed: readonly T[],
): T | undefined => (allowed.includes(value as T) ? (value as T) : undefined);

// The API refuses a locality longer than a pet can have, or one with no letters
// or digits ("-", "..."), whose key would be empty.
const parseLocality = (value: string | null): string => {
  const locality = (value?.trim() ?? '').slice(0, PET_LOCALITY_MAX_LENGTH);
  return toLocalityKey(locality) ? locality : '';
};

const parseAge = (value: string | null): number | undefined => {
  if (value === null || value === '') {
    return undefined;
  }

  const age = Number(value);

  return Number.isInteger(age) && age >= 0 && age <= PET_AGE_MAX
    ? age
    : undefined;
};

/** Known targets only, in a fixed order, so equal choices give equal URLs. */
export const normalizeGoodWith = (
  targets: readonly string[],
): PetCompatibilityTarget[] =>
  PET_COMPATIBILITY_TARGETS.filter((target) => targets.includes(target));

/**
 * Reads the list state from the URL. Anything invalid (e.g. a hand-edited
 * "?page=abc") falls back to the default instead of producing an API error.
 */
export const parsePetListParams = (
  searchParams: URLSearchParams,
): PetListParams => {
  const page = Number(searchParams.get('page'));
  const ageMin = parseAge(searchParams.get('ageMin'));
  const ageMax = parseAge(searchParams.get('ageMax'));
  const country = pick(searchParams.get('country'), COUNTRY_CODES);

  return {
    search: searchParams.get('search')?.trim() ?? '',
    species: pick(searchParams.get('species'), PET_SPECIES),
    status: pick(searchParams.get('status'), PET_STATUSES),
    country,
    // The API refuses a locality without a country; an old "?location=" link
    // is ignored like any unknown one.
    locality: country ? parseLocality(searchParams.get('locality')) : '',
    sex: pick(searchParams.get('sex'), PET_SEX_FILTERS),
    goodWith: normalizeGoodWith(searchParams.get('goodWith')?.split(',') ?? []),
    ageMin,
    // An inverted range would match nothing; keep the lower bound.
    ageMax:
      ageMin !== undefined && ageMax !== undefined && ageMax < ageMin
        ? undefined
        : ageMax,
    aloneTime: pick(searchParams.get('aloneTime'), PET_ALONE_TIMES),
    sort: pick(searchParams.get('sort'), PET_SORT_OPTIONS) ?? 'newest',
    page: Number.isInteger(page) && page > 0 ? page : 1,
  };
};

/** Writes the list state to the URL, leaving out defaults to keep it short. */
export const toPetListSearchParams = ({
  search,
  species,
  status,
  country,
  locality,
  sex,
  goodWith,
  ageMin,
  ageMax,
  aloneTime,
  sort,
  page,
}: PetListParams): URLSearchParams => {
  const entries: Array<[string, string | undefined]> = [
    ['search', search || undefined],
    ['species', species],
    ['status', status],
    ['country', country],
    ['locality', country ? locality || undefined : undefined],
    ['sex', sex],
    ['goodWith', goodWith.length > 0 ? goodWith.join(',') : undefined],
    ['ageMin', ageMin?.toString()],
    ['ageMax', ageMax?.toString()],
    ['aloneTime', aloneTime],
    ['sort', sort === 'newest' ? undefined : sort],
    ['page', page > 1 ? String(page) : undefined],
  ];

  return new URLSearchParams(
    entries.filter((entry): entry is [string, string] => Boolean(entry[1])),
  );
};

/** The API query for this state; also used as the TanStack Query key. */
export const toPetListQuery = (params: PetListParams): PetListQuery => ({
  search: params.search || undefined,
  species: params.species,
  status: params.status,
  country: params.country,
  locality: (params.country && params.locality) || undefined,
  sex: params.sex,
  goodWith: params.goodWith.length > 0 ? params.goodWith : undefined,
  ageMin: params.ageMin,
  ageMax: params.ageMax,
  aloneTime: params.aloneTime,
  sort: params.sort,
  page: params.page,
  pageSize: PET_LIST_DEFAULT_PAGE_SIZE,
});

/** A translation key and its options; translated on render. */
type Label = { key: string; options?: Record<string, unknown> };

/** One active filter as a removable chip. */
export type ActiveFilter<Params = PetListParams> = {
  id: string;
  label: Label;
  /** The change that removes this filter. */
  remove: Partial<Params>;
};

const ageLabel = (ageMin?: number, ageMax?: number): Label => {
  // Age 0 means "not a year old yet".
  if (ageMax === 0) {
    return { key: 'filters.underOneYear' };
  }

  if (ageMin !== undefined && ageMax !== undefined) {
    return ageMin === ageMax
      ? { key: 'filters.ageChip.exactly', options: { count: ageMin } }
      : { key: 'filters.ageChip.range', options: { min: ageMin, max: ageMax } };
  }

  return ageMin !== undefined
    ? { key: 'filters.ageChip.atLeast', options: { count: ageMin } }
    : { key: 'filters.ageChip.upTo', options: { count: ageMax } };
};

/**
 * Every filter that narrows the list, in the order of the controls. Sort and
 * page are not filters, so "Clear all" keeps the sort.
 *
 * Country names don't come from translations, so the country chip carries the
 * name from `formatCountryName`; the page passes one for the current language
 * and renders again when it changes.
 */
export const getActiveFilters = (
  params: PetListParams,
  formatCountryName: (code: CountryCode) => string = (code) => code,
): ActiveFilter[] => {
  const {
    search,
    species,
    status,
    country,
    locality,
    sex,
    goodWith,
    ageMin,
    ageMax,
    aloneTime,
  } = params;
  const filters: ActiveFilter[] = [];

  if (search) {
    filters.push({
      id: 'search',
      label: { key: 'filters.searchChip', options: { search } },
      remove: { search: '' },
    });
  }

  if (species) {
    filters.push({
      id: 'species',
      label: { key: `species.${species}` },
      remove: { species: undefined },
    });
  }

  if (status) {
    filters.push({
      id: 'status',
      label: { key: `status.${status}` },
      remove: { status: undefined },
    });
  }

  if (country) {
    filters.push({
      id: 'country',
      label: {
        key: 'filters.countryChip',
        options: { country: formatCountryName(country) },
      },
      // A locality means nothing without its country.
      remove: { country: undefined, locality: '' },
    });
  }

  if (country && locality) {
    filters.push({
      id: 'locality',
      label: { key: 'filters.localityChip', options: { locality } },
      remove: { locality: '' },
    });
  }

  if (sex) {
    filters.push({
      id: 'sex',
      label: { key: `sex.${sex}` },
      remove: { sex: undefined },
    });
  }

  for (const target of goodWith) {
    filters.push({
      id: `goodWith.${target}`,
      label: { key: `goodWith.${target}` },
      remove: { goodWith: goodWith.filter((other) => other !== target) },
    });
  }

  if (ageMin !== undefined || ageMax !== undefined) {
    filters.push({
      id: 'age',
      label: ageLabel(ageMin, ageMax),
      remove: { ageMin: undefined, ageMax: undefined },
    });
  }

  if (aloneTime) {
    filters.push({
      id: 'aloneTime',
      label: { key: `filters.aloneTimeChip.${aloneTime}` },
      remove: { aloneTime: undefined },
    });
  }

  return filters;
};

export const hasActiveFilters = (params: PetListParams): boolean =>
  getActiveFilters(params).length > 0;

/** How many of the filter groups behind "More filters" are set. */
export const countMoreFilters = ({
  sex,
  goodWith,
  ageMin,
  ageMax,
  aloneTime,
}: PetListParams): number =>
  [
    sex !== undefined,
    goodWith.length > 0,
    ageMin !== undefined || ageMax !== undefined,
    aloneTime !== undefined,
  ].filter(Boolean).length;

/**
 * Router state a pet link carries so "Back to pets" returns to the same list
 * page, search and filters. Kept in history state, not the details URL, so
 * shared details links stay clean.
 */
export type PetListReturnState = { petListSearch: string };

export const toPetListReturnState = (search: string): PetListReturnState => ({
  petListSearch: search,
});

/**
 * Where "Back to pets" leads. Without state (a direct or shared link, or a
 * link from another page) it is the first list page. The saved query goes
 * through the normal parser, so only known, valid params are kept.
 */
export const getPetListReturnPath = (state: unknown): string => {
  const search =
    typeof state === 'object' && state !== null && 'petListSearch' in state
      ? state.petListSearch
      : undefined;

  if (typeof search !== 'string') {
    return '/pets';
  }

  const query = toPetListSearchParams(
    parsePetListParams(new URLSearchParams(search)),
  ).toString();

  return query ? `/pets?${query}` : '/pets';
};
