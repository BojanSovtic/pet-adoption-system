import { Router } from 'express';

import { requireAuth, requireVerifiedEmail } from '../auth/require-auth';
import { asyncHandler } from '../../core/middleware/async-handler';
import { reportSubmitRateLimit } from '../../core/middleware/rate-limit';
import { validateBody } from '../../core/middleware/validate';
import { reportPetController, reportUserController } from './report.controller';
import { createPetReportSchema, createUserReportSchema } from './report.schema';

// Mounted at /api. Reporting contacts the admins about another member, so it
// needs a confirmed email address (after the rate limit, which counts refused
// attempts too). There is deliberately no route that lets a member read,
// change or withdraw a report: only the admin routes read them.
export const reportRouter: Router = Router();

reportRouter.post(
  '/users/:id/reports',
  requireAuth,
  reportSubmitRateLimit,
  requireVerifiedEmail,
  validateBody(createUserReportSchema),
  asyncHandler(reportUserController),
);

reportRouter.post(
  '/pets/:id/reports',
  requireAuth,
  reportSubmitRateLimit,
  requireVerifiedEmail,
  validateBody(createPetReportSchema),
  asyncHandler(reportPetController),
);
