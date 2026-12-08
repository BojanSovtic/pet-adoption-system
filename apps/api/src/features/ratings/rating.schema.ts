import { z } from 'zod';
import {
  RATING_COMMENT_MAX_LENGTH,
  RATING_LIST_DEFAULT_PAGE_SIZE,
  RATING_LIST_MAX_PAGE_SIZE,
  RATING_SCORE_MAX,
  RATING_SCORE_MIN,
  type CreateRatingInput,
  type RatingListQuery,
} from '@pet-adoption/models';

import { emptyToUndefined } from '../../core/middleware/validate';

// Only the score and the comment come from the client; the application,
// rater, ratee and role are set by the server, and unknown fields (such as a
// forged `ratee`) are stripped. The comment is trimmed before the length
// check, and an empty or spaces-only comment counts as none.
export const createRatingSchema = z.object({
  score: z.number().int().min(RATING_SCORE_MIN).max(RATING_SCORE_MAX),
  comment: z
    .string()
    .trim()
    .max(RATING_COMMENT_MAX_LENGTH)
    .optional()
    .transform((comment) => comment || undefined),
}) satisfies z.ZodType<CreateRatingInput>;

/** Caps how deep offset pagination can skip (keeps `skip` cheap). */
const MAX_PAGE = 10_000;

export const ratingListQuerySchema = z.object({
  page: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1).max(MAX_PAGE).default(1),
  ),
  pageSize: z.preprocess(
    emptyToUndefined,
    z.coerce
      .number()
      .int()
      .min(1)
      .max(RATING_LIST_MAX_PAGE_SIZE)
      .default(RATING_LIST_DEFAULT_PAGE_SIZE),
  ),
}) satisfies z.ZodType<RatingListQuery>;

export type ParsedRatingListQuery = z.output<typeof ratingListQuerySchema>;
