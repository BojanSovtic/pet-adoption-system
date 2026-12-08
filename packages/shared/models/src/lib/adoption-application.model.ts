import type { Pet, PetStatus } from './pet.model.js';
import type { User } from './user.model.js';

export const APPLICATION_MESSAGE_MAX_LENGTH = 2000;
export const APPLICATION_REJECTION_REASON_MAX_LENGTH = 1000;

export const APPLICATION_STATUSES = [
  'pending',
  'accepted',
  'rejected',
  'withdrawn',
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

/**
 * Application state machine. Every status change goes through one of these
 * actions; there is no way to set a status directly. `autoReject` is not an
 * API action: the system applies it to the other pending applications when
 * one is accepted.
 */
export const APPLICATION_TRANSITIONS = {
  accept: { from: 'pending', to: 'accepted', actor: 'owner' },
  reject: { from: 'pending', to: 'rejected', actor: 'owner' },
  withdraw: { from: 'pending', to: 'withdrawn', actor: 'applicant' },
  autoReject: { from: 'pending', to: 'rejected', actor: 'system' },
} as const satisfies Record<
  string,
  {
    from: ApplicationStatus;
    to: ApplicationStatus;
    actor: 'owner' | 'applicant' | 'system';
  }
>;

export type ApplicationTransition = keyof typeof APPLICATION_TRANSITIONS;

/** Actions a user can trigger through the API. */
export type ApplicationAction = Exclude<ApplicationTransition, 'autoReject'>;
export type ApplicationActor = 'owner' | 'applicant';

/** The target status, or `null` if the transition is not allowed from `status`. */
export const getApplicationTransitionTarget = (
  transition: ApplicationTransition,
  status: ApplicationStatus,
): ApplicationStatus | null => {
  const { from, to } = APPLICATION_TRANSITIONS[transition];

  return status === from ? to : null;
};

/** The API actions `actor` may take on an application in `status`. */
export const getAllowedApplicationActions = (
  status: ApplicationStatus,
  actor: ApplicationActor,
): ApplicationAction[] =>
  (['accept', 'reject', 'withdraw'] as const).filter(
    (action) =>
      APPLICATION_TRANSITIONS[action].actor === actor &&
      APPLICATION_TRANSITIONS[action].from === status,
  );

/**
 * Pet state machine. Pet status is never set by a request; it follows from
 * application events:
 * - available → pending: the first pending application arrives.
 * - pending → available: the last pending application is rejected or withdrawn.
 * - pending → adopted: an application is accepted (final).
 */
export const PET_STATUS_TRANSITIONS = {
  available: ['pending'],
  pending: ['available', 'adopted'],
  adopted: [],
} as const satisfies Record<PetStatus, readonly PetStatus[]>;

export const canTransitionPetStatus = (
  from: PetStatus,
  to: PetStatus,
): boolean =>
  (PET_STATUS_TRANSITIONS[from] as readonly PetStatus[]).includes(to);

/** Pet fields included with applications. Never includes owner details. */
export type ApplicationPetSummary = Pick<
  Pet,
  '_id' | 'name' | 'species' | 'status'
>;

/** Applicant details; only visible to the owner of the pet. */
export type ApplicantSummary = Pick<User, '_id' | 'name' | 'email'>;

type ApplicationBase = {
  _id: string;
  message: string;
  status: ApplicationStatus;
  /**
   * The owner's explanation, set when the owner rejects the application.
   * Missing on applications rejected automatically (another application for
   * the pet was accepted) and on those rejected before a reason was required.
   */
  rejectionReason?: string;
  /**
   * Only on accepted applications: whether the signed-in user (applicant or
   * pet owner) has already rated the other party for this adoption.
   */
  ratedByMe?: boolean;
  createdAt: string;
  updatedAt: string;
};

/** An application as its applicant sees it. */
export type MyApplication = ApplicationBase & {
  pet: ApplicationPetSummary;
};

/** An application as the pet's owner sees it. */
export type ReceivedApplication = ApplicationBase & {
  pet: ApplicationPetSummary;
  applicant: ApplicantSummary;
};

export type CreateApplicationInput = {
  message: string;
};

/** Body of `POST /api/applications/:id/reject`: the reason is required. */
export type RejectApplicationInput = {
  reason: string;
};

export const APPLICATION_LIST_DEFAULT_PAGE_SIZE = 10;
export const APPLICATION_LIST_MAX_PAGE_SIZE = 50;

/**
 * Query parameters of `GET /api/applications/received` (and `/mine`).
 * Results are newest first; omitted values use the defaults.
 */
export type ApplicationListQuery = {
  page?: number;
  pageSize?: number;
};

/**
 * `GET /api/applications/received` can also be narrowed to one status; with
 * `pending`, `totalItems` is the number of applications awaiting a decision.
 */
export type ReceivedApplicationListQuery = ApplicationListQuery & {
  status?: ApplicationStatus;
};

/** `GET /api/applications/mine` can also be narrowed to one pet. */
export type MyApplicationListQuery = ApplicationListQuery & {
  pet?: string;
};
