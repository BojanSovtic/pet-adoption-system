import { z } from 'zod';
import {
  PET_REPORT_REASONS,
  REPORT_COMMENT_MAX_LENGTH,
  USER_REPORT_REASONS,
  type CreatePetReportInput,
  type CreateUserReportInput,
} from '@pet-adoption/models';

// Only the reason and the comment come from the client: the reporter comes
// from the session and the target from the URL, and unknown fields (such as a
// forged `reporter` or `targetUser`) are stripped. The comment is trimmed
// before the length check, and an empty or spaces-only one counts as none.
const comment = z
  .string()
  .trim()
  .max(REPORT_COMMENT_MAX_LENGTH)
  .optional()
  .transform((value) => value || undefined);

/** `other` says nothing by itself, so it needs a comment. */
const requireCommentForOther = (
  input: { reason: string; comment?: string },
  ctx: z.RefinementCtx,
) => {
  if (input.reason === 'other' && !input.comment) {
    ctx.addIssue({
      code: 'too_small',
      origin: 'string',
      minimum: 1,
      inclusive: true,
      path: ['comment'],
      input: input.comment,
    });
  }
};

export const createUserReportSchema = z
  .object({ reason: z.enum(USER_REPORT_REASONS), comment })
  .superRefine(
    requireCommentForOther,
  ) satisfies z.ZodType<CreateUserReportInput>;

export const createPetReportSchema = z
  .object({ reason: z.enum(PET_REPORT_REASONS), comment })
  .superRefine(
    requireCommentForOther,
  ) satisfies z.ZodType<CreatePetReportInput>;
