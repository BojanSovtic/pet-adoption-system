import { mongo, Types, type QueryFilter } from 'mongoose';
import {
  APPLICATION_TRANSITIONS,
  getApplicationTransitionTarget,
  type AdminApplication,
  type ApplicantSummary,
  type ApplicationAction,
  type ApplicationPetSummary,
  type ApplicationStatus,
  type CreateApplicationInput,
  type MyApplication,
  type Paginated,
  type ReceivedApplication,
} from '@pet-adoption/models';

import { withTransaction } from '../../core/config/database';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../core/errors/app-error';
import { notifyApplicationEvents } from '../notifications/notification.service';
import { PetModel, type PetRecord } from '../pets/pet.model';
import { UserModel } from '../users/user.model';
import { lockPet, transitionPetStatus } from '../pets/pet.service';
import { findRatedApplicationIds } from '../ratings/rating.service';
import { ApplicationModel, type ApplicationRecord } from './application.model';
import type {
  ParsedMyApplicationListQuery,
  ParsedReceivedApplicationListQuery,
} from './application.schema';

const DUPLICATE_KEY_ERROR = 11000;

const isDuplicateKeyError = (error: unknown): boolean =>
  error instanceof mongo.MongoServerError && error.code === DUPLICATE_KEY_ERROR;

type StoredApplication = ApplicationRecord & { _id: Types.ObjectId };
type PopulatedPet = Pick<PetRecord, 'name' | 'species' | 'status'> & {
  _id: Types.ObjectId;
};
type PopulatedApplicant = { _id: Types.ObjectId; name: string; email: string };

const PET_SUMMARY_FIELDS = 'name species status';
// Only the pet's owner ever receives these.
const APPLICANT_SUMMARY_FIELDS = 'name email';

const toPetSummary = (pet: PopulatedPet): ApplicationPetSummary => ({
  _id: pet._id.toString(),
  name: pet.name,
  species: pet.species,
  status: pet.status,
});

const toApplicantSummary = (
  applicant: PopulatedApplicant,
): ApplicantSummary => ({
  _id: applicant._id.toString(),
  name: applicant.name,
  email: applicant.email,
});

const toBaseView = (
  application: Pick<
    ApplicationRecord,
    'message' | 'status' | 'rejectionReason' | 'createdAt' | 'updatedAt'
  > & { _id: Types.ObjectId },
) => ({
  _id: application._id.toString(),
  message: application.message,
  status: application.status,
  // Both views are scoped to the applicant or the pet's owner, the only two
  // people who may read the owner's explanation.
  ...(application.rejectionReason
    ? { rejectionReason: application.rejectionReason }
    : {}),
  createdAt: application.createdAt.toISOString(),
  updatedAt: application.updatedAt.toISOString(),
});

// Newest first; `_id` breaks ties so every application lands on exactly one
// page. Both list indexes match this order.
const NEWEST_FIRST = { createdAt: -1, _id: -1 } as const;

type Paging = { page: number; pageSize: number };

/**
 * `ratedByMe` for the accepted applications of one page (the only ones that
 * can be rated), looked up with one query for the whole page.
 */
const withRatedByMe = async <T extends { _id: string; status: string }>(
  userId: string,
  views: T[],
): Promise<T[]> => {
  const accepted = views.filter(({ status }) => status === 'accepted');
  const rated = await findRatedApplicationIds(
    userId,
    accepted.map(({ _id }) => new Types.ObjectId(_id)),
  );

  return views.map((view) =>
    view.status === 'accepted'
      ? { ...view, ratedByMe: rated.has(view._id) }
      : view,
  );
};

/**
 * Applicant view: the application with a pet summary (no owner details).
 * Always scoped to `applicantId`.
 */
const findApplicantViews = async (
  applicantId: string,
  filter: QueryFilter<ApplicationRecord>,
  { page, pageSize }: Paging,
): Promise<MyApplication[]> => {
  const applications = await ApplicationModel.find({
    ...filter,
    applicant: applicantId,
  })
    .sort(NEWEST_FIRST)
    .skip((page - 1) * pageSize)
    .limit(pageSize)
    .populate<{ pet: PopulatedPet }>('pet', PET_SUMMARY_FIELDS)
    .lean();

  return withRatedByMe(
    applicantId,
    applications.map((application) => ({
      ...toBaseView(application),
      pet: toPetSummary(application.pet),
    })),
  );
};

/**
 * Owner view: also includes the applicant's name and email. Always scoped to
 * `petOwner`, so it only ever returns applications for the owner's pets.
 */
const findOwnerViews = async (
  ownerId: string,
  filter: QueryFilter<ApplicationRecord>,
  { page, pageSize }: Paging,
): Promise<ReceivedApplication[]> => {
  const applications = await ApplicationModel.find({
    ...filter,
    petOwner: ownerId,
  })
    .sort(NEWEST_FIRST)
    .skip((page - 1) * pageSize)
    .limit(pageSize)
    .populate<{ pet: PopulatedPet }>('pet', PET_SUMMARY_FIELDS)
    .populate<{ applicant: PopulatedApplicant }>(
      'applicant',
      APPLICANT_SUMMARY_FIELDS,
    )
    .lean();

  return withRatedByMe(
    ownerId,
    applications.map((application) => ({
      ...toBaseView(application),
      pet: toPetSummary(application.pet),
      applicant: toApplicantSummary(application.applicant),
    })),
  );
};

const toPage = <T>(
  items: T[],
  totalItems: number,
  { page, pageSize }: Paging,
): Paginated<T> => ({
  items,
  page,
  pageSize,
  totalItems,
  totalPages: Math.ceil(totalItems / pageSize),
});

/** One page of the applications the user submitted, newest first. */
export const listMyApplications = async (
  applicantId: string,
  { pet, ...paging }: ParsedMyApplicationListQuery,
): Promise<Paginated<MyApplication>> => {
  const filter: QueryFilter<ApplicationRecord> = { applicant: applicantId };

  if (pet) {
    filter.pet = pet;
  }

  const [items, totalItems] = await Promise.all([
    findApplicantViews(applicantId, filter, paging),
    ApplicationModel.countDocuments(filter),
  ]);

  return toPage(items, totalItems, paging);
};

/**
 * One page of the applications for pets the user owns, newest first,
 * optionally of one status. With `pending`, `totalItems` is the owner's
 * pending count: always derived from the applications, never stored.
 */
export const listReceivedApplications = async (
  ownerId: string,
  { status, ...paging }: ParsedReceivedApplicationListQuery,
): Promise<Paginated<ReceivedApplication>> => {
  const filter: QueryFilter<ApplicationRecord> = status ? { status } : {};

  const [items, totalItems] = await Promise.all([
    findOwnerViews(ownerId, filter, paging),
    ApplicationModel.countDocuments({ ...filter, petOwner: ownerId }),
  ]);

  return toPage(items, totalItems, paging);
};

/**
 * Admin oversight: applications across the platform, newest first, with the
 * pet, applicant and owner. Read-only; leaves out the message (not needed).
 */
export const listAllApplications = async ({
  status,
  ...paging
}: Paging & { status?: ApplicationStatus }): Promise<
  Paginated<AdminApplication>
> => {
  const filter: QueryFilter<ApplicationRecord> = status ? { status } : {};

  const [applications, totalItems] = await Promise.all([
    ApplicationModel.find(filter)
      .sort(NEWEST_FIRST)
      .skip((paging.page - 1) * paging.pageSize)
      .limit(paging.pageSize)
      .populate<{ pet: PopulatedPet }>('pet', PET_SUMMARY_FIELDS)
      .populate<{ applicant: PopulatedApplicant }>(
        'applicant',
        APPLICANT_SUMMARY_FIELDS,
      )
      .populate<{ petOwner: PopulatedApplicant }>(
        'petOwner',
        APPLICANT_SUMMARY_FIELDS,
      )
      .lean(),
    ApplicationModel.countDocuments(filter),
  ]);

  const items = applications.map((application) => ({
    _id: application._id.toString(),
    status: application.status,
    pet: toPetSummary(application.pet),
    applicant: toApplicantSummary(application.applicant),
    owner: toApplicantSummary(application.petOwner),
    createdAt: application.createdAt.toISOString(),
    updatedAt: application.updatedAt.toISOString(),
  }));

  return toPage(items, totalItems, paging);
};

const SINGLE: Paging = { page: 1, pageSize: 1 };

export const getApplicationView = async (
  applicationId: string,
  userId: string,
  role: ApplicationRole,
): Promise<MyApplication | ReceivedApplication | undefined> => {
  const [view] =
    role === 'owner'
      ? await findOwnerViews(userId, { _id: applicationId }, SINGLE)
      : await findApplicantViews(userId, { _id: applicationId }, SINGLE);

  return view;
};

/**
 * Submits an application. In one transaction: the pet is locked and checked,
 * the application is created as `pending`, and an `available` pet becomes
 * `pending`.
 */
export const submitApplication = async (
  petId: string,
  applicantId: string,
  { message }: CreateApplicationInput,
): Promise<string> => {
  try {
    return await withTransaction(async (session) => {
      const pet = await lockPet(session, petId);

      // A listing hidden by an admin takes no new applications. Checked
      // after the lock, so it can't race with hiding.
      if (!pet || pet.hiddenAt) {
        throw new NotFoundError('PET_NOT_FOUND');
      }

      if (pet.owner?.equals(applicantId)) {
        throw new ForbiddenError('CANNOT_APPLY_TO_OWN_PET');
      }

      // Pets created before ownership existed have no owner to review them.
      if (!pet.owner || pet.status === 'adopted') {
        throw new ConflictError('PET_NOT_AVAILABLE');
      }

      const [application] = await ApplicationModel.create(
        [
          {
            pet: pet._id,
            petOwner: pet.owner,
            applicant: applicantId,
            message,
            status: 'pending',
          },
        ],
        { session },
      );

      if (pet.status === 'available') {
        await transitionPetStatus(session, pet, 'pending');
      }

      await notifyApplicationEvents(session, [
        {
          type: 'applicationReceived',
          recipient: pet.owner,
          actor: applicantId,
          pet: pet._id,
          application: application._id,
        },
      ]);

      return application._id.toString();
    });
  } catch (error) {
    // The unique index: a non-withdrawn application already exists.
    if (isDuplicateKeyError(error)) {
      throw new ConflictError('ALREADY_APPLIED');
    }

    throw error;
  }
};

export type ApplicationRole = 'owner' | 'applicant';

/**
 * Who the user is for this application. Anyone else gets 404, so the API never
 * confirms that someone else's application exists.
 */
const getRole = async (
  applicationId: string,
  userId: string,
): Promise<{ application: StoredApplication; role: ApplicationRole }> => {
  const application =
    await ApplicationModel.findById(applicationId).lean<StoredApplication>();

  if (application) {
    if (application.applicant.equals(userId)) {
      return { application, role: 'applicant' };
    }

    const pet = await PetModel.findById(application.pet).select('owner').lean();

    if (pet?.owner?.equals(userId)) {
      return { application, role: 'owner' };
    }
  }

  throw new NotFoundError('APPLICATION_NOT_FOUND');
};

/** An API action with its input: rejecting needs the owner's reason. */
export type ApplicationDecision =
  | { action: Exclude<ApplicationAction, 'reject'> }
  | { action: 'reject'; reason: string };

/**
 * Runs an application state-machine action (accept, reject, withdraw) and the
 * resulting pet transition in one transaction. Returns the user's role, so the
 * caller can return the right view.
 */
export const transitionApplication = async (
  applicationId: string,
  userId: string,
  decision: ApplicationDecision,
): Promise<ApplicationRole> => {
  const { action } = decision;
  const { application, role } = await getRole(applicationId, userId);
  const transition = APPLICATION_TRANSITIONS[action];

  // Permission: each action has exactly one allowed actor.
  if (transition.actor !== role) {
    throw new ForbiddenError(
      transition.actor === 'owner' ? 'NOT_PET_OWNER' : 'NOT_APPLICANT',
    );
  }

  try {
    await withTransaction(async (session) => {
      // Lock first, then read: everything below sees committed, current data.
      const pet = await lockPet(session, application.pet);

      if (!pet) {
        throw new NotFoundError('APPLICATION_NOT_FOUND');
      }

      if (action === 'accept' && pet.status !== 'pending') {
        throw new ConflictError('PET_NOT_AVAILABLE');
      }

      const current = await ApplicationModel.findById(application._id)
        .session(session)
        .lean<StoredApplication>();
      const target = current
        ? getApplicationTransitionTarget(action, current.status)
        : null;

      if (!target) {
        throw new ConflictError('INVALID_STATUS_TRANSITION');
      }

      // A suspended applicant's applications stay pending (nothing is
      // deleted or decided for them); the owner may reject but not accept.
      if (
        action === 'accept' &&
        (await UserModel.exists({
          _id: current?.applicant,
          suspendedAt: { $ne: null },
        }).session(session))
      ) {
        throw new ConflictError('APPLICANT_SUSPENDED');
      }

      // Conditional update: only changes an application still in `from`. The
      // reason is written in the same update, so it is set exactly once, by
      // the owner, and nothing can change it afterwards (rejected is final).
      const updated = await ApplicationModel.updateOne(
        { _id: application._id, status: transition.from },
        decision.action === 'reject'
          ? { status: target, rejectionReason: decision.reason }
          : { status: target },
        { session, runValidators: true },
      );

      if (updated.matchedCount === 0) {
        throw new ConflictError('INVALID_STATUS_TRANSITION');
      }

      // The applicant learns the owner's decision; withdrawing is their own.
      const decided = (
        type: 'applicationAccepted' | 'applicationRejected',
        applicant: Types.ObjectId,
        applicationId: Types.ObjectId,
      ) => ({
        type,
        recipient: applicant,
        actor: userId,
        pet: pet._id,
        application: applicationId,
      });

      if (action === 'accept') {
        // The pet is adopted; every other pending application is rejected.
        // The pet is locked, so this finds exactly the ones updateMany changes.
        const autoRejectFilter = {
          pet: pet._id,
          status: APPLICATION_TRANSITIONS.autoReject.from,
          _id: { $ne: application._id },
        };
        const autoRejected = await ApplicationModel.find(
          autoRejectFilter,
          'applicant',
        )
          .session(session)
          .lean();

        await ApplicationModel.updateMany(
          autoRejectFilter,
          { status: APPLICATION_TRANSITIONS.autoReject.to },
          { session },
        );
        await transitionPetStatus(session, pet, 'adopted');
        await notifyApplicationEvents(session, [
          decided(
            'applicationAccepted',
            application.applicant,
            application._id,
          ),
          ...autoRejected.map((other) =>
            decided('applicationRejected', other.applicant, other._id),
          ),
        ]);
        return;
      }

      if (action === 'reject') {
        await notifyApplicationEvents(session, [
          decided(
            'applicationRejected',
            application.applicant,
            application._id,
          ),
        ]);
      }

      // Reject/withdraw: the pet becomes available once nothing is pending.
      const stillPending = await ApplicationModel.exists({
        pet: pet._id,
        status: 'pending',
      }).session(session);

      if (!stillPending && pet.status === 'pending') {
        await transitionPetStatus(session, pet, 'available');
      }
    });
  } catch (error) {
    // The "one accepted application per pet" index: never expected once the
    // pet is locked, but it is the final guarantee.
    if (isDuplicateKeyError(error)) {
      throw new ConflictError('PET_NOT_AVAILABLE');
    }

    throw error;
  }

  return role;
};
