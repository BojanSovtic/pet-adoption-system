import type { ConfirmEmailInput } from '@pet-adoption/models';

import { http } from '../../../lib/api-client';

/** Uses up the emailed token; needs no session. */
export const confirmEmail = async (input: ConfirmEmailInput): Promise<void> => {
  await http.post('/auth/email-verification/confirm', input);
};

/** Sends the signed-in user a new link; the previous one stops working. */
export const resendVerificationEmail = async (): Promise<void> => {
  await http.post('/auth/email-verification/resend');
};
