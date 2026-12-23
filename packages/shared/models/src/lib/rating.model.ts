export const RATING_SCORE_MIN = 1;
export const RATING_SCORE_MAX = 5;
export const RATING_COMMENT_MAX_LENGTH = 500;

export const RATING_LIST_DEFAULT_PAGE_SIZE = 10;
export const RATING_LIST_MAX_PAGE_SIZE = 50;

/**
 * The rater's side of the accepted application: the pet's owner rates the
 * adopter (`owner`), the adopter rates the owner (`adopter`).
 */
export const RATER_ROLES = ['owner', 'adopter'] as const;
export type RaterRole = (typeof RATER_ROLES)[number];

/**
 * Body of `POST /api/applications/:id/rating`. Who rates whom comes from the
 * session and the application, never from the request.
 */
export type CreateRatingInput = {
  /** A whole number from `RATING_SCORE_MIN` to `RATING_SCORE_MAX`. */
  score: number;
  /** Plain text; trimmed, and an empty comment counts as none. */
  comment?: string;
};

/**
 * A rating as other signed-in users see it on the rated user's profile. Names
 * only; never an email address or which pet the adoption was about.
 */
export type Rating = {
  _id: string;
  score: number;
  comment?: string;
  raterRole: RaterRole;
  rater: { _id: string; name: string };
  createdAt: string;
};

/**
 * Calculated from the ratings on every read, never stored. `average` is
 * rounded to one decimal and `null` (not 0) while there are no ratings.
 */
export type RatingSummary = {
  average: number | null;
  count: number;
};

/** Query parameters of `GET /api/users/:id/ratings` (newest first). */
export type RatingListQuery = {
  page?: number;
  pageSize?: number;
};
