import { Router } from 'express';

import { requireAuth, requireVerifiedEmail } from '../auth/require-auth';
import { asyncHandler } from '../../core/middleware/async-handler';
import {
  applicationSubmitRateLimit,
  otherWriteRateLimit,
} from '../../core/middleware/rate-limit';
import { validateBody } from '../../core/middleware/validate';
import {
  createApplicationSchema,
  rejectApplicationSchema,
} from './application.schema';
import {
  applicationActionController,
  listMyApplicationsController,
  listReceivedApplicationsController,
  submitApplicationController,
} from './application.controller';

// Mounted at /api. Every route requires a signed-in user; who may do what is
// checked in the service (applicant vs. pet owner). Changes pass the per-user
// rate limits after sign-in (429 RATE_LIMITED, see middleware/rate-limit.ts).
// Applying needs a confirmed email address; deciding or withdrawing does not.
export const applicationRouter: Router = Router();

applicationRouter.post(
  '/pets/:petId/applications',
  requireAuth,
  applicationSubmitRateLimit,
  requireVerifiedEmail,
  validateBody(createApplicationSchema),
  asyncHandler(submitApplicationController),
);

applicationRouter.get(
  '/applications/mine',
  requireAuth,
  asyncHandler(listMyApplicationsController),
);

applicationRouter.get(
  '/applications/received',
  requireAuth,
  asyncHandler(listReceivedApplicationsController),
);

// Explicit actions instead of "PATCH status": each maps to one state-machine
// transition with one allowed actor. Only rejecting takes a body (the
// owner's required reason).
for (const action of ['accept', 'withdraw'] as const) {
  applicationRouter.post(
    `/applications/:id/${action}`,
    requireAuth,
    otherWriteRateLimit,
    asyncHandler(applicationActionController(action)),
  );
}

applicationRouter.post(
  '/applications/:id/reject',
  requireAuth,
  otherWriteRateLimit,
  validateBody(rejectApplicationSchema),
  asyncHandler(applicationActionController('reject')),
);
