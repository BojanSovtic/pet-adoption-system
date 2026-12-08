import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { PawPrint, Scale, TriangleAlert, X } from 'lucide-react';
import { PET_COMPATIBILITY_TARGETS, type Pet } from '@pet-adoption/models';

import { PageHeader } from '@/components/page-header';
import { StateMessage } from '@/components/state-message';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';

import { ApiError } from '../../../lib/api-client';
import { PetStatusBadge } from '../components/pet-status-badge';
import { usePetsById } from '../hooks/use-pets-by-id';
import {
  PET_SHORTLIST_MAX,
  usePetShortlistStore,
} from '../stores/pet-shortlist-store';
import { parseCompareIds, toCompareSearch } from '../utils/compare-params';

type ComparisonRow = { label: string; value: (pet: Pet) => ReactNode };

/**
 * Up to three pets side by side. The URL's `ids` decide which pets are shown,
 * so a shared or reloaded link works with an empty shortlist. Removing a pet
 * here updates both the URL and the shortlist.
 */
const ComparePetsPage = () => {
  const { t } = useTranslation('pets');
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const removeFromShortlist = usePetShortlistStore((state) => state.remove);

  const ids = parseCompareIds(searchParams.get('ids'));
  const results = usePetsById(ids);

  const removePets = (removed: readonly string[]) => {
    removed.forEach(removeFromShortlist);
    // Replace, not push: Back would bring a removed pet back into the page
    // but not into the shortlist.
    navigate(
      { search: toCompareSearch(ids.filter((id) => !removed.includes(id))) },
      { replace: true },
    );
  };

  const header = (
    <PageHeader
      title={t('compare.title')}
      description={t('compare.subtitle', { max: PET_SHORTLIST_MAX })}
      actions={
        <Button asChild variant="outline">
          <Link to="/pets">{t('browsePets')}</Link>
        </Button>
      }
    />
  );

  if (ids.length === 0) {
    return (
      <section className="space-y-8">
        {header}
        <StateMessage
          icon={Scale}
          title={t('compare.empty')}
          description={t('compare.emptyHint', { max: PET_SHORTLIST_MAX })}
        />
      </section>
    );
  }

  if (results.some((result) => result.isPending)) {
    return (
      <section className="space-y-8">
        {header}
        <p role="status" className="sr-only">
          {t('compare.loadingPets')}
        </p>
        <Skeleton className="h-96 rounded-lg" />
      </section>
    );
  }

  // The API answers 404 for deleted pets and for hidden ones the viewer may
  // not see, so nothing about them is shown beyond "no longer available".
  const isNotFound = (error: Error | null) =>
    error instanceof ApiError && error.code === 'PET_NOT_FOUND';
  const unavailableIds = ids.filter((_, index) =>
    isNotFound(results[index].error),
  );
  const failed = results.filter(
    (result) => result.isError && !isNotFound(result.error),
  );
  // A refetch that answers 404 keeps the old data in the cache; don't show it.
  const pets = results.flatMap((result) =>
    result.data && !isNotFound(result.error) ? [result.data] : [],
  );

  const rows: ComparisonRow[] = [
    {
      label: t('compare.status'),
      value: (pet) => <PetStatusBadge status={pet.status} />,
    },
    { label: t('facts.species'), value: (pet) => t(`species.${pet.species}`) },
    { label: t('facts.age'), value: (pet) => t('age', { count: pet.age }) },
    { label: t('facts.sex'), value: (pet) => t(`sex.${pet.sex}`) },
    ...PET_COMPATIBILITY_TARGETS.map((target) => ({
      label: t(`lifestyle.${target}`),
      value: (pet: Pet) => t(`compatibilityValue.${pet.compatibility[target]}`),
    })),
    {
      label: t('lifestyle.aloneTime'),
      value: (pet) => t(`aloneTime.${pet.aloneTime}`),
    },
  ];

  return (
    <section className="space-y-8">
      {header}

      {failed.length > 0 && (
        <StateMessage
          tone="error"
          icon={TriangleAlert}
          title={t('compare.error')}
          action={
            <Button
              variant="outline"
              onClick={() => failed.forEach((result) => void result.refetch())}
            >
              {t('common:actions.retry')}
            </Button>
          }
        />
      )}

      {unavailableIds.length > 0 && (
        <div
          role="note"
          className="flex flex-wrap items-center justify-between gap-3 rounded-md border bg-muted p-3 text-sm"
        >
          <p>{t('compare.unavailableNotice')}</p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => removePets(unavailableIds)}
          >
            {t('compare.removeUnavailable')}
          </Button>
        </div>
      )}

      {pets.length > 0 && (
        // Scrolls sideways on narrow screens instead of squeezing the columns.
        <div className="overflow-x-auto rounded-lg border bg-card shadow-card">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">{t('compare.title')}</caption>
            <thead>
              <tr className="border-b">
                <td className="w-32 p-4" />
                {pets.map((pet) => (
                  <th
                    key={pet._id}
                    scope="col"
                    className="min-w-44 p-4 align-bottom"
                  >
                    <Link
                      to={`/pets/${pet._id}`}
                      className="text-lg font-semibold hover:text-primary"
                    >
                      {pet.name}
                    </Link>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              <tr>
                <th
                  scope="row"
                  className="p-4 align-top font-medium text-muted-foreground"
                >
                  {t('compare.photo')}
                </th>
                {pets.map((pet) => (
                  <td key={pet._id} className="space-y-2 p-4 align-top">
                    {pet.imageUrl ? (
                      // Decorative: the column header names the pet.
                      <img
                        src={pet.imageUrl}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        className="aspect-[4/3] w-full rounded-md object-cover"
                      />
                    ) : (
                      <div className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-1 rounded-md bg-muted text-muted-foreground">
                        <PawPrint aria-hidden="true" className="size-6" />
                        <span className="text-xs">{t('noImage')}</span>
                      </div>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      className="-ml-3"
                      aria-label={t('compare.removeNamed', { name: pet.name })}
                      onClick={() => removePets([pet._id])}
                    >
                      <X aria-hidden="true" />
                      {t('compare.remove')}
                    </Button>
                  </td>
                ))}
              </tr>
              {rows.map((row) => (
                <tr key={row.label}>
                  <th
                    scope="row"
                    className="p-4 align-top font-medium text-muted-foreground"
                  >
                    {row.label}
                  </th>
                  {pets.map((pet) => (
                    <td key={pet._id} className="p-4 align-top">
                      {row.value(pet)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};

export { ComparePetsPage };
