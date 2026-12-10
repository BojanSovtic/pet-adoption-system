import { z } from 'zod';
import {
  ADMIN_LIST_DEFAULT_PAGE_SIZE,
  ADMIN_LIST_MAX_PAGE_SIZE,
  ADMIN_AUDIT_ACTIONS,
  ADMIN_PET_VISIBILITIES,
  ADMIN_SEARCH_MAX_LENGTH,
  ADMIN_USER_STATUSES,
  APPLICATION_STATUSES,
  MODERATION_REASON_MAX_LENGTH,
  REPORT_STATUSES,
  REPORT_TARGET_TYPES,
  USER_ROLES,
  type AdminApplicationListQuery,
  type AdminAuditListQuery,
  type AdminReportListQuery,
  type AdminUserListQuery,
  type CloseReportInput,
  type ModerationInput,
  type UpdateUserRoleInput,
} from '@pet-adoption/models';

import { emptyToUndefined } from '../../core/middleware/validate';
import { petListQuerySchema } from '../pets/pet.schema';

/** Caps how deep offset pagination can skip (keeps `skip` cheap). */
const MAX_PAGE = 10_000;

// Repeated parameters arrive as arrays and are rejected; unknown ones are ignored.
const paging = {
  page: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1).max(MAX_PAGE).default(1),
  ),
  pageSize: z.preprocess(
    emptyToUndefined,
    z.coerce
      .number()
      .int()
      .min(1)
      .max(ADMIN_LIST_MAX_PAGE_SIZE)
      .default(ADMIN_LIST_DEFAULT_PAGE_SIZE),
  ),
};

export const adminUserListQuerySchema = z.object({
  search: z.preprocess(
    emptyToUndefined,
    z.string().trim().max(ADMIN_SEARCH_MAX_LENGTH).optional(),
  ),
  role: z.preprocess(emptyToUndefined, z.enum(USER_ROLES).optional()),
  status: z.preprocess(
    emptyToUndefined,
    z.enum(ADMIN_USER_STATUSES).optional(),
  ),
  ...paging,
}) satisfies z.ZodType<AdminUserListQuery>;

export type ParsedAdminUserListQuery = z.output<
  typeof adminUserListQuerySchema
>;

export const adminApplicationListQuerySchema = z.object({
  status: z.preprocess(
    emptyToUndefined,
    z.enum(APPLICATION_STATUSES).optional(),
  ),
  ...paging,
}) satisfies z.ZodType<AdminApplicationListQuery>;

// Only the role; unknown fields (e.g. an id) are stripped, so the target user
// always comes from the URL and the actor from the session.
export const updateUserRoleSchema = z.object({
  role: z.enum(USER_ROLES),
}) satisfies z.ZodType<UpdateUserRoleInput>;

/**
 * The public pet list parameters plus `visibility` (default: all pets) and
 * `owner`, a user id for one owner's pets. `owner` exists only here: the
 * public schema strips it. An id of nobody simply matches no pets.
 */
export const adminPetListQuerySchema = petListQuerySchema.extend({
  visibility: z.preprocess(
    emptyToUndefined,
    z.enum(ADMIN_PET_VISIBILITIES).optional(),
  ),
  owner: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .regex(/^[0-9a-f]{24}$/i)
      .optional(),
  ),
});

export type ParsedAdminPetListQuery = z.output<typeof adminPetListQuerySchema>;

export const adminAuditListQuerySchema = z.object({
  action: z.preprocess(
    emptyToUndefined,
    z.enum(ADMIN_AUDIT_ACTIONS).optional(),
  ),
  ...paging,
}) satisfies z.ZodType<AdminAuditListQuery>;

// Suspend and hide: an optional note, kept in the audit log. The check for an
// empty note runs after trimming, so a note of only spaces also counts as none
// (the same rule as the admin form).
export const moderationSchema = z.object({
  reason: z
    .string()
    .trim()
    .max(MODERATION_REASON_MAX_LENGTH)
    .optional()
    .transform((reason) => (reason === '' ? undefined : reason)),
}) satisfies z.ZodType<ModerationInput>;

// The report queue opens on what still needs a decision.
export const adminReportListQuerySchema = z.object({
  status: z.preprocess(
    emptyToUndefined,
    z.enum(REPORT_STATUSES).default('open'),
  ),
  targetType: z.preprocess(
    emptyToUndefined,
    z.enum(REPORT_TARGET_TYPES).optional(),
  ),
  ...paging,
}) satisfies z.ZodType<AdminReportListQuery>;

export type ParsedAdminReportListQuery = z.output<
  typeof adminReportListQuerySchema
>;

// Resolve and dismiss: an optional private note, stored on the report and
// never in the audit log. Trimmed; a note of only spaces counts as none.
export const closeReportSchema = z.object({
  note: z
    .string()
    .trim()
    .max(MODERATION_REASON_MAX_LENGTH)
    .optional()
    .transform((note) => note || undefined),
}) satisfies z.ZodType<CloseReportInput>;
