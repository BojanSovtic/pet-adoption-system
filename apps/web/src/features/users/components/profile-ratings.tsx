import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { Star, TriangleAlert } from 'lucide-react';
import {
  RATING_SCORE_MAX,
  type PublicUserProfile,
  type RatingSummary,
} from '@pet-adoption/models';

import { Pagination } from '@/components/pagination';
import { RatingStars } from '@/components/rating-stars';
import { StateMessage } from '@/components/state-message';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

import { formatDate } from '../../../lib/format-date';
import { getErrorMessage } from '../../../lib/get-error-message';
import { getUserRatings, userQueryKeys } from '../api/users';

/** Independent of the pet list's `page`, so each list pages on its own. */
const RATINGS_PAGE_PARAM = 'ratingsPage';

const SKELETON_COUNT = 2;

const readRatingsPage = (searchParams: URLSearchParams): number => {
  const page = Number(searchParams.get(RATINGS_PAGE_PARAM));

  return Number.isInteger(page) && page > 0 ? page : 1;
};

/** One decimal in the reader's language (4.5, or 4,5 in Serbian). */
const formatAverage = (average: number, language: string): string =>
  new Intl.NumberFormat(language, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(average);

/**
 * The average and the number of ratings, under the member's name. The
 * average is spoken as "4.5 out of 5"; the star is decorative.
 */
const RatingSummaryLine = ({ summary }: { summary: RatingSummary }) => {
  const { t, i18n } = useTranslation('profile');

  if (summary.average === null) {
    return <p className="text-muted-foreground">{t('ratings.none')}</p>;
  }

  const average = formatAverage(summary.average, i18n.language);

  return (
    <p className="flex flex-wrap items-center gap-1.5">
      <Star aria-hidden="true" className="size-4 fill-warning text-warning" />
      <span aria-hidden="true" className="font-semibold tabular-nums">
        {average}
      </span>
      <span className="sr-only">
        {t('ratings.outOf', { score: average, max: RATING_SCORE_MAX })}
      </span>
      <span aria-hidden="true" className="text-muted-foreground">
        ·
      </span>
      <span className="text-muted-foreground">
        {t('ratings.count', { count: summary.count })}
      </span>
    </p>
  );
};

/**
 * The ratings the member received, newest first, paged in the URL. Each shows
 * the rater (linked to their profile) and their side of the adoption, but
 * never which pet it was about.
 */
const ProfileRatings = ({ profile }: { profile: PublicUserProfile }) => {
  const { t, i18n } = useTranslation('profile');
  const [searchParams, setSearchParams] = useSearchParams();
  const page = readRatingsPage(searchParams);
  const query = { page };

  const ratings = useQuery({
    queryKey: userQueryKeys.ratings(profile._id, query),
    queryFn: () => getUserRatings(profile._id, query),
    placeholderData: keepPreviousData,
  });

  const setPage = (next: number) => {
    setSearchParams(
      (current) => {
        const params = new URLSearchParams(current);

        if (next > 1) {
          params.set(RATINGS_PAGE_PARAM, String(next));
        } else {
          params.delete(RATINGS_PAGE_PARAM);
        }

        return params;
      },
      { replace: true },
    );
  };

  return (
    <section aria-labelledby="profile-ratings-title" className="space-y-4">
      <h2 id="profile-ratings-title" className="text-2xl">
        {t('ratings.title')}
      </h2>
      <p className="text-sm text-muted-foreground">{t('ratings.hint')}</p>

      {ratings.isPending ? (
        <div>
          <p role="status" className="sr-only">
            {t('ratings.loading')}
          </p>
          <ul className="space-y-3">
            {Array.from({ length: SKELETON_COUNT }, (_, index) => (
              <li key={index}>
                <Skeleton className="h-24 w-full" />
              </li>
            ))}
          </ul>
        </div>
      ) : ratings.isError ? (
        <StateMessage
          tone="error"
          icon={TriangleAlert}
          title={getErrorMessage(ratings.error, t('ratings.error'))}
          action={
            <Button variant="outline" onClick={() => void ratings.refetch()}>
              {t('common:actions.retry')}
            </Button>
          }
        />
      ) : ratings.data.totalItems === 0 ? (
        <StateMessage
          icon={Star}
          title={t('ratings.empty', { name: profile.name })}
        />
      ) : (
        <div
          className={cn(
            'space-y-4 transition-opacity',
            ratings.isFetching && ratings.isPlaceholderData && 'opacity-60',
          )}
          aria-busy={ratings.isFetching}
        >
          {ratings.data.items.length === 0 ? (
            <StateMessage
              title={t('ratings.pageOutOfRange')}
              action={
                <Button variant="outline" onClick={() => setPage(1)}>
                  {t('firstPage')}
                </Button>
              }
            />
          ) : (
            <ul className="space-y-3">
              {ratings.data.items.map((rating) => (
                <li
                  key={rating._id}
                  className="space-y-2 rounded-lg border bg-card p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <p className="text-sm">
                      <Link
                        to={`/users/${rating.rater._id}`}
                        className="font-medium break-words hover:underline"
                      >
                        {rating.rater.name}
                      </Link>{' '}
                      <span className="text-muted-foreground">
                        {t(`ratings.as.${rating.raterRole}`)}
                      </span>
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {formatDate(rating.createdAt, i18n.language)}
                    </p>
                  </div>
                  <p className="flex items-center gap-2">
                    <RatingStars score={rating.score} />
                    <span className="sr-only">
                      {t('ratings.outOf', {
                        score: rating.score,
                        max: RATING_SCORE_MAX,
                      })}
                    </span>
                  </p>
                  {rating.comment && (
                    <p className="text-sm leading-6 break-words whitespace-pre-line">
                      {rating.comment}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}

          <Pagination
            page={page}
            totalPages={ratings.data.totalPages}
            onPageChange={setPage}
            label={t('ratings.pagination')}
          />
        </div>
      )}
    </section>
  );
};

export { ProfileRatings, RatingSummaryLine };
