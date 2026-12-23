import { mongo, type ClientSession, type Types } from 'mongoose';
import type {
  CreatePetReportInput,
  CreateUserReportInput,
} from '@pet-adoption/models';

import { ConflictError, NotFoundError } from '../../core/errors/app-error';
import { PetModel } from '../pets/pet.model';
import { isAdmin } from '../users/user.service';
import { UserModel } from '../users/user.model';
import { ReportModel, type ReportRecord } from './report.model';

const DUPLICATE_KEY_ERROR = 11000;

/**
 * Inserts the report. No transaction: nothing else is written, and the
 * partial unique indexes decide between two submissions at the same moment
 * (checking first and then inserting could let both through).
 */
const insertReport = async (
  report: Pick<
    ReportRecord,
    'targetType' | 'targetUser' | 'targetPet' | 'reason' | 'comment'
  > & { reporter: string },
): Promise<void> => {
  try {
    await ReportModel.create(report);
  } catch (error) {
    if (
      error instanceof mongo.MongoServerError &&
      error.code === DUPLICATE_KEY_ERROR
    ) {
      throw new ConflictError('ALREADY_REPORTED');
    }

    throw error;
  }
};

/**
 * Reports a member's profile. Any profile a signed-in user can open can be
 * reported, a suspended member's included; not one's own.
 */
export const reportUser = async (
  targetUserId: string,
  reporterId: string,
  { reason, comment }: CreateUserReportInput,
): Promise<void> => {
  const target = await UserModel.exists({ _id: targetUserId });

  if (!target) {
    throw new NotFoundError('USER_NOT_FOUND');
  }

  if (target._id.equals(reporterId)) {
    throw new ConflictError('CANNOT_REPORT_SELF');
  }

  await insertReport({
    targetType: 'user',
    targetUser: target._id,
    reporter: reporterId,
    reason,
    comment,
  });
};

/**
 * Reports a listing, recording its current owner as `targetUser`. A hidden
 * listing gets the same 404 as from `GET /api/pets/:id` for everyone but its
 * owner and admins, so reporting never reveals it; its owner gets
 * CANNOT_REPORT_SELF like for any of their pets.
 */
export const reportPet = async (
  petId: string,
  reporterId: string,
  { reason, comment }: CreatePetReportInput,
): Promise<void> => {
  const pet = await PetModel.findById(petId, 'owner hiddenAt').lean<{
    _id: Types.ObjectId;
    owner: Types.ObjectId;
    hiddenAt?: Date | null;
  }>();
  const isOwner = Boolean(pet?.owner.equals(reporterId));

  if (!pet || (pet.hiddenAt && !isOwner && !(await isAdmin(reporterId)))) {
    throw new NotFoundError('PET_NOT_FOUND');
  }

  if (isOwner) {
    throw new ConflictError('CANNOT_REPORT_SELF');
  }

  await insertReport({
    targetType: 'pet',
    targetUser: pet.owner,
    targetPet: pet._id,
    reporter: reporterId,
    reason,
    comment,
  });
};

/**
 * Part of deleting a pet: its reports go with it, open or closed. Reports
 * about its owner as a member stay. Audit entries of decided reports keep
 * the report's id, which then leads nowhere.
 */
export const deletePetReports = async (
  session: ClientSession,
  pet: Types.ObjectId,
): Promise<void> => {
  await ReportModel.deleteMany({ targetPet: pet }, { session });
};
