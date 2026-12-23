import { Router } from 'express';

import { requireAuth, requireVerifiedEmail } from '../auth/require-auth';
import { asyncHandler } from '../../core/middleware/async-handler';
import { otherWriteRateLimit } from '../../core/middleware/rate-limit';
import { validateBody } from '../../core/middleware/validate';
import {
  createRatingController,
  listUserRatingsController,
} from './rating.controller';
import { createRatingSchema } from './rating.schema';

// Mounted at /api. Signed-in users only, like profiles. Rating publishes text
// about another member, so it needs a confirmed email address (after the
// rate limit, which counts refused attempts too). Ratings can't be changed
// or deleted: there is deliberately no route for it.
export const ratingRouter: Router = Router();

ratingRouter.post(
  '/applications/:id/rating',
  requireAuth,
  otherWriteRateLimit,
  requireVerifiedEmail,
  validateBody(createRatingSchema),
  asyncHandler(createRatingController),
);

ratingRouter.get(
  '/users/:id/ratings',
  requireAuth,
  asyncHandler(listUserRatingsController),
);
