import type { ClientSession, Types } from 'mongoose';

import { markEmailVerified } from '../users/user.service';
import { EmailVerificationTokenModel } from './email-verification-token.model';

/**
 * The end of every confirmation, inside its transaction: the address counts
 * as confirmed and no link for it works any more. Apart from
 * email-verification.service.ts because the operator command
 * (`users:verify`) uses it without the web server's settings (config/env.ts).
 */
export const completeEmailVerification = async (
  session: ClientSession,
  userId: Types.ObjectId,
  verifiedAt: Date,
): Promise<void> => {
  await markEmailVerified(session, userId, verifiedAt);
  await EmailVerificationTokenModel.deleteMany({ user: userId }, { session });
};
