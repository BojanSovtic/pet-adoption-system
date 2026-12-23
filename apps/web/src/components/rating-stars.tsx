import { Star } from 'lucide-react';
import { RATING_SCORE_MAX } from '@pet-adoption/models';

import { cn } from '@/lib/utils';

type RatingStarsProps = {
  /** Whole stars filled, from the left (a score of 1–5). */
  score: number;
  className?: string;
};

/**
 * Five stars, the first `score` filled. Decorative only: pair it with text
 * that says the score (e.g. "4 out of 5"), visible or `sr-only`.
 */
const RatingStars = ({ score, className }: RatingStarsProps) => (
  <span aria-hidden="true" className={cn('inline-flex gap-0.5', className)}>
    {Array.from({ length: RATING_SCORE_MAX }, (_, index) => (
      <Star
        key={index}
        className={cn(
          'size-4',
          index < score
            ? 'fill-warning text-warning'
            : 'fill-none text-muted-foreground',
        )}
      />
    ))}
  </span>
);

export { RatingStars };
