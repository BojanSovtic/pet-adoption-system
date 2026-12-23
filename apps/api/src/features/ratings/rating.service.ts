import { mongo, Types, type QueryFilter } from 'mongoose';
import type {
  CreateRatingInput,
  Paginated,
  Rating,
  RaterRole,
  RatingSummary,
} from '@pet-adoption/models';

import { ConflictError, NotFoundError } from '../../core/errors/app-error';
import { ApplicationModel } from '../applications/application.model';
import { RatingModel, type RatingRecord } from './rating.model';
import type { ParsedRatingListQuery } from './rating.schema';

const DUPLICATE_KEY_ERROR = 11000;

type PopulatedRater = { _id: Types.ObjectId; name: string };
type PopulatedRating = Omit<RatingRecord, 'rater'> & {
  _id: Types.ObjectId;
  rater: PopulatedRater;
};

// Only the rater's name is shown: never their email or other account data.
const RATER_FIELDS = 'name';
// Newest first; `_id` breaks ties so every rating lands on exactly one page.
const NEWEST_FIRST = { createdAt: -1, _id: -1 } as const;

const toRatingView = (rating: PopulatedRating): Rating => ({
  _id: rating._id.toString(),
  score: rating.score,
  ...(rating.comment ? { comment: rating.comment } : {}),
  raterRole: rating.raterRole,
  rater: { _id: rating.rater._id.toString(), name: rating.rater.name },
  createdAt: rating.createdAt.toISOString(),
});

const findRatingViews = async (
  filter: QueryFilter<RatingRecord>,
  skip: number,
  limit: number,
): Promise<Rating[]> => {
  const ratings = await RatingModel.find(filter)
    .sort(NEWEST_FIRST)
    .skip(skip)
    .limit(limit)
    .populate<{ rater: PopulatedRater }>('rater', RATER_FIELDS)
    .lean<PopulatedRating[]>();

  return ratings.map(toRatingView);
};

/**
 * Rates the other party of an accepted application, once. The rater is the
 * signed-in user; the ratee and the role follow from the application.
 *
 * No transaction or pet lock: an accepted application is final, so nothing
 * checked here can change before the insert, and the unique index on
 * `{ application, rater }` decides between concurrent submissions.
 */
export const createRating = async (
  applicationId: string,
  raterId: string,
  { score, comment }: CreateRatingInput,
): Promise<Rating> => {
  const application = await ApplicationModel.findById(
    applicationId,
    'pet petOwner applicant status',
  ).lean();

  const raterRole: RaterRole | null = !application
    ? null
    : application.petOwner.equals(raterId)
      ? 'owner'
      : application.applicant.equals(raterId)
        ? 'adopter'
        : null;

  // Anyone but the two parties gets 404, so the API never confirms that
  // someone else's application exists.
  if (!application || !raterRole) {
    throw new NotFoundError('APPLICATION_NOT_FOUND');
  }

  // Only an accepted application is an adoption; pending, rejected and
  // withdrawn ones (including a rejected applicant's) can't be rated.
  if (application.status !== 'accepted') {
    throw new ConflictError('RATING_NOT_ALLOWED');
  }

  const ratee =
    raterRole === 'owner' ? application.applicant : application.petOwner;

  // Can't happen (nobody can apply for their own pet); refused anyway, so a
  // bad record can never become a self-rating.
  if (ratee.equals(raterId)) {
    throw new ConflictError('RATING_NOT_ALLOWED');
  }

  let ratingId: Types.ObjectId;

  try {
    ({ _id: ratingId } = await RatingModel.create({
      application: application._id,
      pet: application.pet,
      rater: raterId,
      ratee,
      raterRole,
      score,
      comment,
    }));
  } catch (error) {
    if (
      error instanceof mongo.MongoServerError &&
      error.code === DUPLICATE_KEY_ERROR
    ) {
      throw new ConflictError('ALREADY_RATED');
    }

    throw error;
  }

  const [view] = await findRatingViews({ _id: ratingId }, 0, 1);

  return view;
};

/** One page of the ratings a user received, newest first. */
export const listRatingsForUser = async (
  rateeId: string,
  { page, pageSize }: ParsedRatingListQuery,
): Promise<Paginated<Rating>> => {
  const filter = { ratee: rateeId };
  const [items, totalItems] = await Promise.all([
    findRatingViews(filter, (page - 1) * pageSize, pageSize),
    RatingModel.countDocuments(filter),
  ]);

  return {
    items,
    page,
    pageSize,
    totalItems,
    totalPages: Math.ceil(totalItems / pageSize),
  };
};

/**
 * The average (one decimal) and the number of ratings a user received,
 * calculated from the ratings on every read rather than stored, so it can't
 * drift from them. No ratings: `{ average: null, count: 0 }`.
 */
export const getRatingSummary = async (
  rateeId: string,
): Promise<RatingSummary> => {
  const [result] = await RatingModel.aggregate<{
    average: number;
    count: number;
  }>([
    { $match: { ratee: new Types.ObjectId(rateeId) } },
    { $group: { _id: null, average: { $avg: '$score' }, count: { $sum: 1 } } },
  ]);

  return result
    ? { average: Math.round(result.average * 10) / 10, count: result.count }
    : { average: null, count: 0 };
};

/**
 * Which of these applications the user has already rated: one query for a
 * whole page of applications (no query per row).
 */
export const findRatedApplicationIds = async (
  raterId: string,
  applicationIds: Types.ObjectId[],
): Promise<Set<string>> => {
  if (applicationIds.length === 0) {
    return new Set();
  }

  const ratings = await RatingModel.find(
    { application: { $in: applicationIds }, rater: raterId },
    'application',
  ).lean();

  return new Set(ratings.map(({ application }) => application.toString()));
};
