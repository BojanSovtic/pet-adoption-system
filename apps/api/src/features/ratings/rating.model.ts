import { Schema, model, type Types } from 'mongoose';
import {
  RATER_ROLES,
  RATING_COMMENT_MAX_LENGTH,
  RATING_SCORE_MAX,
  RATING_SCORE_MIN,
  type RaterRole,
} from '@pet-adoption/models';

/**
 * One party's rating of the other after an accepted application. Written
 * once by `createRating` and never changed: there is no edit or delete route.
 */
export type RatingRecord = {
  application: Types.ObjectId;
  /**
   * Copy of the application's pet, for cleanup by pet (demo purge, manual
   * account deletion). Never sent to clients: a profile must not reveal
   * which pet someone adopted.
   */
  pet: Types.ObjectId;
  /** From the session, never from the request. */
  rater: Types.ObjectId;
  /** The application's other party, worked out by the server. */
  ratee: Types.ObjectId;
  raterRole: RaterRole;
  score: number;
  comment?: string;
  createdAt: Date;
};

const ratingSchema = new Schema<RatingRecord>({
  application: {
    type: Schema.Types.ObjectId,
    ref: 'AdoptionApplication',
    required: true,
  },
  pet: { type: Schema.Types.ObjectId, ref: 'Pet', required: true },
  rater: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  ratee: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  raterRole: { type: String, enum: [...RATER_ROLES], required: true },
  score: {
    type: Number,
    required: true,
    min: RATING_SCORE_MIN,
    max: RATING_SCORE_MAX,
    validate: Number.isInteger,
  },
  comment: { type: String, trim: true, maxlength: RATING_COMMENT_MAX_LENGTH },
  createdAt: { type: Date, required: true, default: () => new Date() },
});

// One rating per person and accepted application. The final guarantee,
// also against two submissions at the same moment: checking first and then
// inserting could let both through.
ratingSchema.index({ application: 1, rater: 1 }, { unique: true });

// The rated user's profile: the list (newest first, `_id` keeps the order
// stable across pages) and the summary.
ratingSchema.index({ ratee: 1, createdAt: -1, _id: -1 });

export const RatingModel = model<RatingRecord>('Rating', ratingSchema);
