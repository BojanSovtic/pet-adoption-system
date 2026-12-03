import { useEffect, useRef, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useLocation, useSearchParams } from 'react-router-dom';
import {
  PawPrint,
  Pencil,
  Plus,
  Search,
  SearchX,
  TriangleAlert,
} from 'lucide-react';
import {
  isPetEditable,
  MY_PETS_SORT_OPTIONS,
  PET_STATUSES,
  type MyPetsSort,
  type Pet,
  type PetStatus,
} from '@pet-adoption/models';

import { PageHeader } from '@/components/page-header';
import { Pagination } from '@/components/pagination';
import { StateMessage } from '@/components/state-message';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { cn } from '@/lib/utils';

import { getErrorMessage } from '../../../lib/get-error-message';
import { useDebouncedValue } from '../../../lib/use-debounced-value';
import { useCurrentUser } from '../../auth/hooks/use-current-user';
import { getMyPets } from '../api/get-my-pets';
import { petQueryKeys } from '../api/pet-query-keys';
import { DeletePetButton } from '../components/delete-pet-button';
import { PetCard, PetCardSkeleton } from '../components/pet-card';
import { ActiveFilterList } from '../components/pet-list-filters';
import {
  getMyPetsActiveFilters,
  parseMyPetsParams,
  toMyPetsQuery,
  toMyPetsSearchParams,
  type MyPetsParams,
} from '../utils/my-pets-params';
import type { ActiveFilter } from '../utils/pet-list-params';

const gridClassName = 'grid gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4';
const SKELETON_COUNT = 4;
const SEARCH_DEBOUNCE_MS = 300;

const AddPetButton = () => {
  const { t } = useTranslation('pets');

  return (
    <Button asChild>
      <Link to="/pets/new">
        <Plus aria-hidden="true" />
        {t('form.title')}
      </Link>
    </Button>
  );
};

/**
 * One owned pet: the shared card (status badge, link to the details page)
 * plus Edit and Delete. Pending and adopted pets have open or accepted
 * applications, which the API refuses to delete, and adopted pets are
 * read-only (`isPetEditable`), so those buttons are disabled with the reason.
 * The API still decides (it answers 409 if the status changed meanwhile).
 */
const MyPetItem = ({ pet }: { pet: Pet }) => {
  const { t } = useTranslation('pets');
  const canEdit = isPetEditable(pet);
  const canDelete = pet.status === 'available';
  const hintId = `actions-hint-${pet._id}`;
  const hint = !canEdit
    ? t('myPets.adoptedReadOnly')
    : !canDelete
      ? t('myPets.cannotDelete.pending')
      : undefined;

  return (
    <div className="flex h-full flex-col gap-3">
      <PetCard pet={pet} />

      {pet.hidden && (
        <p
          role="note"
          className="rounded-md border border-destructive/30 bg-destructive-subtle px-3 py-2 text-sm text-destructive"
        >
          {t('myPets.hidden')}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {canEdit ? (
          <Button asChild variant="outline" size="sm">
            <Link to={`/pets/${pet._id}/edit`}>
              <Pencil aria-hidden="true" />
              {t('myPets.edit')}
              <span className="sr-only">: {pet.name}</span>
            </Link>
          </Button>
        ) : (
          <Button
            variant="outline"
            size="sm"
            disabled
            aria-describedby={hintId}
          >
            <Pencil aria-hidden="true" />
            {t('myPets.edit')}
            <span className="sr-only">: {pet.name}</span>
          </Button>
        )}
        {canDelete ? (
          <DeletePetButton pet={pet} redirectTo={null} size="sm" />
        ) : (
          <Button
            variant="destructive"
            size="sm"
            disabled
            aria-describedby={hintId}
          >
            {t('delete.button')}
          </Button>
        )}
      </div>

      {hint && (
        <p id={hintId} className="text-sm text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
};

/**
 * "My pets": every pet the signed-in user owns (adopted and hidden ones too),
 * with a name search, a status filter and a sort, kept in the URL like the
 * public list. The API selects the pets by the session user, never by an id
 * from the browser.
 */
const MyPetsPage = () => {
  const { t } = useTranslation('pets');
  const location = useLocation();
  const { data: currentUser, isPending: isUserPending } = useCurrentUser();
  const [searchParams, setSearchParams] = useSearchParams();
  const params = parseMyPetsParams(searchParams);
  const query = toMyPetsQuery(params);

  const updateParams = (changes: Partial<MyPetsParams>) => {
    // Any change other than the page itself starts again at page 1.
    const next = { ...params, page: 1, ...changes };
    setSearchParams(toMyPetsSearchParams(next), { replace: true });
  };

  // The input updates on every keystroke; the URL (and the request) only
  // after the user pauses typing.
  const [searchInput, setSearchInput] = useState(params.search);
  const debouncedSearch = useDebouncedValue(
    searchInput.trim(),
    SEARCH_DEBOUNCE_MS,
  );

  useEffect(() => {
    if (debouncedSearch !== params.search) {
      updateParams({ search: debouncedSearch });
    }
    // Only react to the debounced text, not to every URL change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedSearch]);

  const {
    data,
    isPending,
    isError,
    error,
    refetch,
    isFetching,
    isPlaceholderData,
  } = useQuery({
    queryKey: petQueryKeys.minePage(query),
    queryFn: () => getMyPets(query),
    enabled: Boolean(currentUser),
    placeholderData: keepPreviousData,
  });

  const activeFilters = getMyPetsActiveFilters(params);
  const filtersActive = activeFilters.length > 0;

  // Clearing keeps the sort order: it isn't a filter.
  const clearFilters = () => {
    setSearchInput('');
    updateParams({ search: '', status: undefined });
  };

  const removeFilter = ({ id, remove }: ActiveFilter<MyPetsParams>) => {
    if (id === 'search') {
      setSearchInput('');
    }
    updateParams(remove);
  };

  // As on the public list: a new page starts at the top of the results, and
  // focus moves there for keyboard and screen-reader users.
  const resultsTopRef = useRef<HTMLParagraphElement>(null);
  const changePage = (page: number) => {
    updateParams({ page });
    resultsTopRef.current?.scrollIntoView({
      block: 'start',
      behavior: 'instant',
    });
    resultsTopRef.current?.focus({ preventScroll: true });
  };

  if (isUserPending) {
    return (
      <p role="status" className="sr-only">
        {t('myPets.loading')}
      </p>
    );
  }

  if (!currentUser) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }

  // Someone without any pets has nothing to search: only the invitation to
  // add one is shown.
  const hasNoPetsAtAll = !filtersActive && data?.totalItems === 0;

  return (
    <section className="space-y-8">
      <PageHeader
        title={t('myPets.title')}
        description={t('myPets.subtitle')}
        actions={<AddPetButton />}
      />

      {!hasNoPetsAtAll && (
        <>
          <div
            role="search"
            className="grid grid-cols-2 gap-3 rounded-lg border bg-card p-3 shadow-card md:grid-cols-[minmax(0,1fr)_repeat(2,minmax(9rem,auto))]"
          >
            <div className="relative col-span-2 md:col-span-1">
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
              value={params.sort}
              onChange={(event) =>
                updateParams({ sort: event.target.value as MyPetsSort })
              }
              aria-label={t('sortBy')}
            >
              {MY_PETS_SORT_OPTIONS.map((value) => (
                <option key={value} value={value}>
                  {t(`sort.${value}`)}
                </option>
              ))}
            </NativeSelect>
          </div>

          <ActiveFilterList
            filters={activeFilters}
            onRemove={removeFilter}
            onClearAll={clearFilters}
          />
        </>
      )}

      {isPending ? (
        <div>
          <p role="status" className="sr-only">
            {t('myPets.loading')}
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
          title={getErrorMessage(error, t('myPets.error'))}
          action={
            <Button variant="outline" onClick={() => void refetch()}>
              {t('common:actions.retry')}
            </Button>
          }
        />
      ) : data.totalItems === 0 ? (
        filtersActive ? (
          <StateMessage
            icon={SearchX}
            title={t('myPets.noMatches')}
            description={t('myPets.noMatchesHint')}
            action={
              <Button variant="outline" onClick={clearFilters}>
                {t('clearFilters')}
              </Button>
            }
          />
        ) : (
          <StateMessage
            icon={PawPrint}
            title={t('myPets.empty')}
            description={t('myPets.emptyHint')}
            action={<AddPetButton />}
          />
        )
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
            {t('myPets.count', { count: data.totalItems })}
          </p>

          {data.items.length === 0 ? (
            // A page past the end, e.g. after deleting the last pet on it.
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
              {data.items.map((pet) => (
                <li key={pet._id}>
                  <MyPetItem pet={pet} />
                </li>
              ))}
            </ul>
          )}

          <Pagination
            page={params.page}
            totalPages={data.totalPages}
            onPageChange={changePage}
            label={t('myPets.pagination')}
          />
        </div>
      )}
    </section>
  );
};

export { MyPetsPage };
