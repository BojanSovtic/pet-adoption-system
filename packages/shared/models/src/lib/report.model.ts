import type { UserSummary } from './admin.model.js';

// Reports: a signed-in member asks the admins to look at another member's
// profile or at a pet listing. Only admins ever read reports; the reported
// member is not told.

export const REPORT_TARGET_TYPES = ['user', 'pet'] as const;
export type ReportTargetType = (typeof REPORT_TARGET_TYPES)[number];

/** Reasons for reporting a member's profile. */
export const USER_REPORT_REASONS = [
  'spam',
  'scam',
  'inappropriate',
  'misleading',
  'other',
] as const;
export type UserReportReason = (typeof USER_REPORT_REASONS)[number];

/** Reasons for reporting a listing: the profile reasons plus animal welfare. */
export const PET_REPORT_REASONS = [
  'spam',
  'scam',
  'inappropriate',
  'misleading',
  'animal_welfare',
  'other',
] as const;
export type PetReportReason = (typeof PET_REPORT_REASONS)[number];

/** Every reason a stored report can have. */
export const REPORT_REASONS = PET_REPORT_REASONS;
export type ReportReason = PetReportReason;

/**
 * `open` until an admin closes it as `resolved` (acted on or accepted) or
 * `dismissed` (nothing to do). Both closed statuses are final.
 */
export const REPORT_STATUSES = ['open', 'resolved', 'dismissed'] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

/** The reporter's comment; required for the reason `other`. */
export const REPORT_COMMENT_MAX_LENGTH = 500;

/**
 * Body of `POST /api/users/:id/reports`. The reporter comes from the
 * session and the target from the URL, never from the body.
 */
export type CreateUserReportInput = {
  reason: UserReportReason;
  /** Plain text; trimmed, and an empty comment counts as none. */
  comment?: string;
};

/** Body of `POST /api/pets/:id/reports`; see `CreateUserReportInput`. */
export type CreatePetReportInput = {
  reason: PetReportReason;
  comment?: string;
};

/**
 * A report in the admin queue (`GET /api/admin/reports`, admins only). A
 * person or pet that no longer exists is `null`.
 */
export type AdminReport = {
  _id: string;
  targetType: ReportTargetType;
  /** The reported member, or the listing's owner. */
  targetUser: UserSummary | null;
  /** Always `null` for profile reports. */
  targetPet: { _id: string; name: string } | null;
  reporter: UserSummary | null;
  reason: ReportReason;
  comment?: string;
  status: ReportStatus;
  createdAt: string;
  /** Set once an admin resolved or dismissed it. */
  closedBy: UserSummary | null;
  closedAt: string | null;
  /** The closing admin's private note. */
  adminNote?: string;
};

/** `GET /api/admin/reports`: open reports unless `status` says otherwise. */
export type AdminReportListQuery = {
  status?: ReportStatus;
  targetType?: ReportTargetType;
  page?: number;
  pageSize?: number;
};

/**
 * Body of `POST /api/admin/reports/:id/resolve` and `…/dismiss`: an optional
 * private note, stored on the report (not in the audit log).
 */
export type CloseReportInput = {
  note?: string;
};
