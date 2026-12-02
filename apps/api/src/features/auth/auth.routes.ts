import { Router } from 'express';

import { validateBody } from '../../core/middleware/validate';
import { asyncHandler } from '../../core/middleware/async-handler';
import {
  authIpRateLimit,
  confirmEmailRateLimit,
  loginRateLimit,
  registrationDailyRateLimit,
  verificationResendRateLimit,
} from '../../core/middleware/rate-limit';
import { confirmEmailSchema, loginSchema, registerSchema } from './auth.schema';
import {
  getCurrentUserController,
  loginController,
  logoutController,
  registerController,
} from './auth.controller';
import {
  confirmEmailController,
  resendVerificationEmailController,
} from './email-verification.controller';
import { requireAuth } from './require-auth';

export const authRouter: Router = Router();

// Rate limits run before validation so malformed floods are counted too.
authRouter.post(
  '/register',
  authIpRateLimit,
  registrationDailyRateLimit,
  validateBody(registerSchema),
  asyncHandler(registerController),
);

authRouter.post(
  '/login',
  authIpRateLimit,
  loginRateLimit,
  validateBody(loginSchema),
  asyncHandler(loginController),
);

authRouter.post('/logout', asyncHandler(logoutController));

authRouter.post(
  '/email-verification/confirm',
  confirmEmailRateLimit,
  validateBody(confirmEmailSchema),
  asyncHandler(confirmEmailController),
);

authRouter.post(
  '/email-verification/resend',
  requireAuth,
  verificationResendRateLimit,
  asyncHandler(resendVerificationEmailController),
);

authRouter.get('/me', asyncHandler(getCurrentUserController));
