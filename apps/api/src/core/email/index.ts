import { env } from '../config/env';
import { createEmailSender } from './create-email-sender';
import {
  createDailyCappedEmailSender,
  DAILY_EMAIL_LIMIT,
} from './daily-capped-email-sender';

export {
  EmailDeliveryError,
  type EmailMessage,
  type EmailSender,
} from './email-sender';

// Selected by EMAIL_DRIVER (config/email-config.ts): Brevo in production,
// an outbox directory in development, QA and E2E, memory in the API tests.
// Exported for the tests, which read what the memory driver captured;
// application code uses `emailSender`.
export const emailDriver = createEmailSender(env.email);

export const emailSender = createDailyCappedEmailSender(emailDriver, {
  limit: DAILY_EMAIL_LIMIT,
});
