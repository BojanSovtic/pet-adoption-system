import { Router } from 'express';

import { requireAuth, requireVerifiedEmail } from '../auth/require-auth';
import { asyncHandler } from '../../core/middleware/async-handler';
import { messageSendRateLimit } from '../../core/middleware/rate-limit';
import { validateBody } from '../../core/middleware/validate';
import { sendMessageSchema } from './conversation.schema';
import {
  getConversationController,
  listConversationsController,
  listMessagesController,
  sendMessageAboutPetController,
  sendReplyController,
} from './conversation.controller';

// Mounted at /api. Every route requires a signed-in user; only the two
// participants can see or post in a conversation (checked in the service,
// anyone else gets 404). Sending passes the per-user message rate limit
// (429 RATE_LIMITED, see middleware/rate-limit.ts). Both ways to send need a
// confirmed email address; reading does not.
export const conversationRouter: Router = Router();

conversationRouter.post(
  '/pets/:petId/conversations',
  requireAuth,
  messageSendRateLimit,
  requireVerifiedEmail,
  validateBody(sendMessageSchema),
  asyncHandler(sendMessageAboutPetController),
);

conversationRouter.get(
  '/conversations',
  requireAuth,
  asyncHandler(listConversationsController),
);

conversationRouter.get(
  '/conversations/:id',
  requireAuth,
  asyncHandler(getConversationController),
);

conversationRouter.get(
  '/conversations/:id/messages',
  requireAuth,
  asyncHandler(listMessagesController),
);

conversationRouter.post(
  '/conversations/:id/messages',
  requireAuth,
  messageSendRateLimit,
  requireVerifiedEmail,
  validateBody(sendMessageSchema),
  asyncHandler(sendReplyController),
);
