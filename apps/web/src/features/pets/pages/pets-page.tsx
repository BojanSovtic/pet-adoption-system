import { useId, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import {
  isCountryCode,
  PET_LOCALITY_MAX_LENGTH,
  PET_SORT_OPTIONS,
  PET_SPECIES,
  PET_STATUSES,
  type PetSort,
  type PetSpecies,
  type PetStatus,
} from '@pet-adoption/models';

import {
  ChevronDown,
  PawPrint,
  Plus,
  Search,
  SearchX,
  SlidersHorizontal,
  TriangleAlert,
} from 'lucide-react';

import { PageHeader } from '@/components/page-header';
import { Pagination } from '@/components/pagination';
import { StateMessage } from '@/components/state-message';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { cn } from '@/lib/utils';

import { formatCountry } from '../../../lib/format-country';
import { getErrorMessage } from '../../../lib/get-error-message';
import { useDebouncedSearchInput } from '../../../lib/use-debounced-search-input';
import { useCurrentUser } from '../../auth/hooks/use-current-user';
import { getPetCountries } from '../api/get-pet-countries';
import { getPets } from '../api/get-pets';
import { petQueryKeys } from '../api/pet-query-keys';
import { useCountryOptions } from '../hooks/use-country-options';
import { useLocalitySuggestions } from '../hooks/use-locality-suggestions';
import { PetCard, PetCardSkeleton } from '../components/pet-card';
import {
  ActiveFilterList,
  PetMoreFilters,
} from '../components/pet-list-filters';
import { isPetOwner } from '../utils/is-pet-owner';
import {
  countMoreFilters,
  DEFAULT_PET_LIST_FILTERS,
  getActiveFilters,
  parsePetListParams,
  toPetListQuery,
  toPetListSearchParams,
  type ActiveFilter,
  type PetListParams,
} from '../utils/pet-list-params';

const SKELETON_COUNT = 8;

// The countries with listings change only when someone lists or removes a pet.
const COUNTRIES_STALE_MS = 5 * 60 * 1000;

// 1 column on phones, up to 4 on wide screens (12 per page divides evenly by 2, 3 and 4).
const gridClassName = 'grid gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4';

const PetsPage = () => {
  const { t, i18n } = useTranslation('pets');
  const localityListId = useId();
  // One cached query for the whole list; undefined while loading, so no
  // card is marked as yours until the session is known.
  const { data: currentUser } = useCurrentUser();

  // The URL holds the list state, so back/forward and shared links restore
  // the same search, filters and page.
  const [searchParams, setSearchParams] = useSearchParams();
  const params = parsePetListParams(searchParams);

  const updateParams = (changes: Partial<PetListParams>) => {
    // Any change other than the page itself starts again at page 1.
    const next = { ...params, page: 1, ...changes };
    setSearchParams(toPetListSearchParams(next), { replace: true });
  };

  // The input updates on every keystroke; the URL (and the request) only
  // after the user pauses typing.
  const [searchInput, setSearchInput] = useDebouncedSearchInput(
    params.search,
    (search) => updateParams({ search }),
  );

  // A separate box like the name search: the URL (and the request) follow
  // after a pause, and any typed text filters, not only a suggestion.
  const [localityInput, setLocalityInput] = useDebouncedSearchInput(
    params.locality,
    (locality) => updateParams({ locality }),
  );
  const localitySuggestions = useLocalitySuggestions(
    params.country,
    localityInput,
  );

  // Only countries with listings are offered, but a country from a link
  // stays selected (and named) even when it has none.
  const { data: listedCountries } = useQuery({
    queryKey: petQueryKeys.countries(),
    queryFn: getPetCountries,
    staleTime: COUNTRIES_STALE_MS,
  });
  const countryCodes = useMemo(() => {
    const codes = listedCountries ?? [];

    return params.country && !codes.includes(params.country)
      ? [...codes, params.country]
      : codes;
  }, [listedCountries, params.country]);
  const countryOptions = useCountryOptions(countryCodes);

  const query = toPetListQuery(params);

  const {
    data,
    isPending,
    isError,
    error,
    isFetching,
    isPlaceholderData,
    refetch,
  } = useQuery({
    queryKey: petQueryKeys.list(query),
    queryFn: () => getPets(query),
    placeholderData: keepPreviousData,
  });

  // Clearing keeps the sort order: it isn't a filter.
  const clearFilters = () => {
    setSearchInput('');
    setLocalityInput('');
    setSearchParams(
      toPetListSearchParams({
        ...DEFAULT_PET_LIST_FILTERS,
        sort: params.sort,
        page: 1,
      }),
      { replace: true },
    );
  };

  const removeFilter = ({ id, remove }: ActiveFilter) => {
    if (id === 'search') {
      setSearchInput('');
    }
    if (id === 'country' || id === 'locality') {
      setLocalityInput('');
    }
    updateParams(remove);
  };

  const activeFilters = getActiveFilters(params, (code) =>
    formatCountry(code, i18n.language),
  );
  const filtersActive = activeFilters.length > 0;
  const moreFilterCount = countMoreFilters(params);
  // Open when a shared link already uses these filters; closed otherwise.
  const [moreFiltersOpen, setMoreFiltersOpen] = useState(
    () => moreFilterCount > 0,
  );
  const moreFiltersId = useId();

  // A new page starts at the top of the results, not where "Next" was
  // (on a phone that is the bottom of a long list). Focus goes there too,
  // so keyboard and screen-reader users continue from the first result.
  const resultsTopRef = useRef<HTMLParagraphElement>(null);
  const changePage = (page: number) => {
    updateParams({ page });
    resultsTopRef.current?.scrollIntoView({
      block: 'start',
      behavior: 'instant',
    });
    resultsTopRef.current?.focus({ preventScroll: true });
  };

  return (
    <section className="space-y-8">
      <PageHeader
        title={t('title')}
        description={t('subtitle')}
        // Shown only to signed-in users (display only: the form route and
        // the API still enforce sign-in). Hidden while the session loads.
        actions={
          currentUser ? (
            <Button asChild>
              <Link to="/pets/new">
                <Plus aria-hidden="true" />
                {t('form.title')}
              </Link>
            </Button>
          ) : undefined
        }
      />

      <div
        role="search"
        className="grid grid-cols-2 gap-3 rounded-lg border bg-card p-3 shadow-card md:grid-cols-3 lg:grid-cols-[minmax(0,1fr)_repeat(5,minmax(8rem,auto))]"
      >
        <div className="relative col-span-2 md:col-span-3 lg:col-span-1">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            type="search"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder={t('searchPlaceholder')}
            aria-label={t('searchPlaceholder')}
            className="pl-9"
          />
        </div>

        <NativeSelect
          value={params.species ?? ''}
          onChange={(event) =>
            updateParams({
              species: (event.target.value || undefined) as
                PetSpecies | undefined,
            })
          }
          aria-label={t('filterBySpecies')}
        >
          <option value="">{t('speciesFilter.all')}</option>
          {PET_SPECIES.map((value) => (
            <option key={value} value={value}>
              {t(`species.${value}`)}
            </option>
          ))}
        </NativeSelect>

        <NativeSelect
          value={params.status ?? ''}
          onChange={(event) =>
            updateParams({
              status: (event.target.value || undefined) as
                PetStatus | undefined,
            })
          }
          aria-label={t('filterByStatus')}
        >
          <option value="">{t('statusFilter.all')}</option>
          {PET_STATUSES.map((value) => (
            <option key={value} value={value}>
              {t(`status.${value}`)}
            </option>
          ))}
        </NativeSelect>

        <NativeSelect
          value={params.country ?? ''}
          onChange={(event) => {
            const { value } = event.target;
            // Another country's locality would match nothing.
            setLocalityInput('');
            updateParams({
              country: isCountryCode(value) ? value : undefined,
              locality: '',
            });
          }}
          aria-label={t('filters.country')}
        >
          <option value="">{t('filters.allCountries')}</option>
          {countryOptions.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </NativeSelect>

        <Input
          value={localityInput}
          onChange={(event) => setLocalityInput(event.target.value)}
          disabled={!params.country}
          list={localityListId}
          autoComplete="off"
          maxLength={PET_LOCALITY_MAX_LENGTH}
          placeholder={
            params.country
              ? t('filters.localityPlaceholder')
              : t('filters.localityNeedsCountry')
          }
          aria-label={t('filters.locality')}
        />
        <datalist id={localityListId}>
          {localitySuggestions.map((label) => (
            <option key={label} value={label} />
          ))}
        </datalist>

        <NativeSelect
          value={params.sort}
          onChange={(event) =>
            updateParams({ sort: event.target.value as PetSort })
          }
          aria-label={t('sortBy')}
        >
          {PET_SORT_OPTIONS.map((value) => (
            <option key={value} value={value}>
              {t(`sort.${value}`)}
            </option>
          ))}
        </NativeSelect>

        <div className="col-span-2 md:col-span-3 lg:col-span-6">
          <Button
            variant="ghost"
            size="sm"
            className="-ml-1"
            aria-expanded={moreFiltersOpen}
            aria-controls={moreFiltersId}
            onClick={() => setMoreFiltersOpen((open) => !open)}
          >
            <SlidersHorizontal aria-hidden="true" />
            {moreFilterCount > 0
              ? t('filters.moreWithCount', { number: moreFilterCount })
              : t('filters.more')}
            <ChevronDown
              aria-hidden="true"
              className={cn(
                'transition-transform',
                moreFiltersOpen && 'rotate-180',
              )}
            />
          </Button>
        </div>

        {moreFiltersOpen && (
          <div
            id={moreFiltersId}
            className="col-span-2 border-t pt-4 md:col-span-3 lg:col-span-6"
          >
            <PetMoreFilters params={params} onChange={updateParams} />
          </div>
        )}
      </div>

      <ActiveFilterList
        filters={activeFilters}
        onRemove={removeFilter}
        onClearAll={clearFilters}
      />

      {isPending ? (
        <div>
          <p role="status" className="sr-only">
            {t('loading')}
          </p>
          <ul className={gridClassName}>
            {Array.from({ length: SKELETON_COUNT }, (_, index) => (
              <li key={index}>
                <PetCardSkeleton />
              </li>
            ))}
          </ul>
        </div>
      ) : isError ? (
        <StateMessage
          tone="error"
          icon={TriangleAlert}
          title={getErrorMessage(error, t('error'))}
          action={
            <Button variant="outline" onClick={() => void refetch()}>
              {t('common:actions.retry')}
            </Button>
          }
        />
      ) : data.totalItems === 0 ? (
        <StateMessage
          icon={filtersActive ? SearchX : PawPrint}
          title={filtersActive ? t('noMatchingPets') : t('empty')}
          description={filtersActive ? t('noMatchingPetsHint') : t('emptyHint')}
          action={
            filtersActive && (
              <Button variant="outline" onClick={clearFilters}>
                {t('clearFilters')}
              </Button>
            )
          }
        />
      ) : (
        <div
          className={cn(
            'space-y-6 transition-opacity',
            isFetching && isPlaceholderData && 'opacity-60',
          )}
          aria-busy={isFetching}
        >
          <p
            ref={resultsTopRef}
            tabIndex={-1}
            className="text-sm font-medium text-muted-foreground"
            aria-live="polite"
          >
            {t('resultCount', { count: data.totalItems })}
          </p>

          {data.items.length === 0 ? (
            // A page number past the end, e.g. from an old link.
            <StateMessage
              title={t('pageOutOfRange')}
              action={
                <Button
                  variant="outline"
                  onClick={() => updateParams({ page: 1 })}
                >
                  {t('firstPage')}
                </Button>
              }
            />
          ) : (
            <ul className={gridClassName}>
              {data.items.map((pet) => {
                const isOwn = isPetOwner(pet, currentUser);

                return (
                  <li key={pet._id}>
                    <PetCard pet={pet} isOwn={isOwn} canCompare={!isOwn} />
                  </li>
                );
              })}
            </ul>
          )}

          <Pagination
            page={params.page}
            totalPages={data.totalPages}
            onPageChange={changePage}
          />
        </div>
      )}
    </section>
  );
};

export { PetsPage };
