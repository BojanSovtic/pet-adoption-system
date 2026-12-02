import type { Request, Response } from 'express';
import type { ConfirmEmailInput } from '@pet-adoption/models';

import {
  confirmEmail,
  sendVerificationEmail,
} from './email-verification.service';
import { getAuthenticatedUserId } from './require-auth';

/**
 * POST /api/auth/email-verification/confirm. Needs no session: the link may
 * be opened in another browser. It starts none either.
 */
export const confirmEmailController = async (
  req: Request<unknown, unknown, ConfirmEmailInput>,
  res: Response,
): Promise<void> => {
  await confirmEmail(req.body.token);

  res.status(204).end();
};

/** POST /api/auth/email-verification/resend. Only to the user's own address. */
export const resendVerificationEmailController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  await sendVerificationEmail(getAuthenticatedUserId(req));

  res.status(204).end();
};
