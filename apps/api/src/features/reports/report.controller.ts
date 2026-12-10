import mongoose from 'mongoose';
import type { Request, Response } from 'express';
import type {
  CreatePetReportInput,
  CreateUserReportInput,
} from '@pet-adoption/models';

import { getAuthenticatedUserId } from '../auth/require-auth';
import { BadRequestError } from '../../core/errors/app-error';
import { reportPet, reportUser } from './report.service';

const getObjectIdParam = (req: Request, code: string): string => {
  const value = req.params.id;

  if (!mongoose.isValidObjectId(value)) {
    throw new BadRequestError(code);
  }

  return value;
};

// Both answer 201 with an empty body: the report itself is for admins only.

/** POST /api/users/:id/reports (body validated by createUserReportSchema). */
export const reportUserController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const userId = getObjectIdParam(req, 'INVALID_USER_ID');

  await reportUser(
    userId,
    getAuthenticatedUserId(req),
    req.body as CreateUserReportInput,
  );

  res.status(201).end();
};

/** POST /api/pets/:id/reports (body validated by createPetReportSchema). */
export const reportPetController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const petId = getObjectIdParam(req, 'INVALID_PET_ID');

  await reportPet(
    petId,
    getAuthenticatedUserId(req),
    req.body as CreatePetReportInput,
  );

  res.status(201).end();
};
