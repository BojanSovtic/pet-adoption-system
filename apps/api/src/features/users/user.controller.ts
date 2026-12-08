import mongoose from 'mongoose';
import type { Request, Response } from 'express';
import type { PublicUserProfile } from '@pet-adoption/models';

import { BadRequestError, NotFoundError } from '../../core/errors/app-error';
import { parseInput } from '../../core/middleware/validate';
import { ownerPetsQuerySchema } from '../pets/pet.schema';
import { listPetsByOwner } from '../pets/pet.service';
import { toPetView } from '../pets/pet-view';
import { getRatingSummary } from '../ratings/rating.service';
import { findPublicProfile } from './user.service';

const getUserId = (req: Request): string => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    throw new BadRequestError('INVALID_USER_ID');
  }

  return req.params.id;
};

/**
 * GET /api/users/:id: the public profile (name, member-since date and the
 * summary of the ratings the user received).
 */
export const getUserProfileController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const userId = getUserId(req);
  const profile = await findPublicProfile(userId);

  if (!profile) {
    throw new NotFoundError('USER_NOT_FOUND');
  }

  const response: PublicUserProfile = {
    ...profile,
    ratingSummary: await getRatingSummary(userId),
  };

  res.json(response);
};

/** GET /api/users/:id/pets: the user's listed pets (not hidden, not adopted). */
export const getUserPetsController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const userId = getUserId(req);
  const query = parseInput(ownerPetsQuerySchema, req.query);

  if (!(await findPublicProfile(userId))) {
    throw new NotFoundError('USER_NOT_FOUND');
  }

  const page = await listPetsByOwner(userId, query, 'listed');

  res.json({ ...page, items: page.items.map(toPetView) });
};
