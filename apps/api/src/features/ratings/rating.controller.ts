import mongoose from 'mongoose';
import type { Request, Response } from 'express';
import type { CreateRatingInput } from '@pet-adoption/models';

import { getAuthenticatedUserId } from '../auth/require-auth';
import { BadRequestError, NotFoundError } from '../../core/errors/app-error';
import { parseInput } from '../../core/middleware/validate';
import { findPublicProfile } from '../users/user.service';
import { ratingListQuerySchema } from './rating.schema';
import { createRating, listRatingsForUser } from './rating.service';

const getObjectIdParam = (req: Request, code: string): string => {
  const value = req.params.id;

  if (!mongoose.isValidObjectId(value)) {
    throw new BadRequestError(code);
  }

  return value;
};

/** POST /api/applications/:id/rating (body validated by createRatingSchema). */
export const createRatingController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const applicationId = getObjectIdParam(req, 'INVALID_APPLICATION_ID');
  const rating = await createRating(
    applicationId,
    getAuthenticatedUserId(req),
    req.body as CreateRatingInput,
  );

  res.status(201).json(rating);
};

/** GET /api/users/:id/ratings: the ratings the user received, newest first. */
export const listUserRatingsController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const userId = getObjectIdParam(req, 'INVALID_USER_ID');
  const query = parseInput(ratingListQuerySchema, req.query);

  if (!(await findPublicProfile(userId))) {
    throw new NotFoundError('USER_NOT_FOUND');
  }

  res.json(await listRatingsForUser(userId, query));
};
