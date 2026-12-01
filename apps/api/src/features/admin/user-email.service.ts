import type { AdminAuditSource } from '@pet-adoption/models';

import { NotFoundError } from '../../core/errors/app-error';
import { completeEmailVerification } from '../auth/complete-email-verification';
import { UserModel } from '../users/user.model';
import { lockUnverifiedUser } from '../users/user.service';
import { runAudited } from './admin-audit.service';

/**
 * Confirms a user's email address without the emailed link, for accounts that
 * can't receive one (demo accounts). Only for the operator command: no HTTP
 * route offers it. Like a normal confirmation, it invalidates any outstanding
 * link. Resolves to `false` if the address was already confirmed (nothing is
 * written or recorded).
 */
export const verifyUserEmail = async ({
  targetId,
  source,
}: {
  targetId: string;
  source: AdminAuditSource;
}): Promise<boolean> =>
  runAudited(
    { action: 'user.email.verified', targetUserId: targetId, source },
    async (session) => {
      const user = await lockUnverifiedUser(session, targetId);

      if (!user) {
        if (!(await UserModel.exists({ _id: targetId }).session(session))) {
          throw new NotFoundError('USER_NOT_FOUND');
        }

        return { result: false, metadata: null };
      }

      await completeEmailVerification(session, user._id, new Date());

      return { result: true, metadata: {} };
    },
  );
