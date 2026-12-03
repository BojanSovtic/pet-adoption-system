import { Router } from 'express';

import { requireAuth } from '../auth/require-auth';
import { asyncHandler } from '../../core/middleware/async-handler';
import { otherWriteRateLimit } from '../../core/middleware/rate-limit';
import {
  listNotificationsController,
  markAllNotificationsReadController,
  markNotificationReadController,
} from './notification.controller';

// Mounted at /api/notifications. Only the signed-in user's own notifications:
// every query is scoped to the recipient from the session. Marking read
// changes nothing another user sees, so it needs no confirmed email address.
export const notificationRouter: Router = Router();

notificationRouter.get(
  '/',
  requireAuth,
  asyncHandler(listNotificationsController),
);

notificationRouter.post(
  '/read-all',
  requireAuth,
  otherWriteRateLimit,
  asyncHandler(markAllNotificationsReadController),
);

notificationRouter.post(
  '/:id/read',
  requireAuth,
  otherWriteRateLimit,
  asyncHandler(markNotificationReadController),
);
