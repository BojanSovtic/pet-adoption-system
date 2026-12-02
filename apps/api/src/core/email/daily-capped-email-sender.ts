import { EmailDeliveryError, type EmailSender } from './email-sender';

/** Below Brevo's advertised 300 a day on the free plan. */
export const DAILY_EMAIL_LIMIT = 250;

export type DailyCapOptions = {
  limit: number;
  /** Milliseconds since the epoch; replaceable in tests. */
  now?: () => number;
};

/**
 * Refuses to send more than `limit` emails per UTC day, so a bug or an abuse
 * run can't use up the provider's whole quota. Every attempt counts, because
 * a failed or timed-out request may have used quota too.
 *
 * A soft safeguard only: the count is in this process's memory, so a restart
 * resets it and several instances would each have their own. The provider's
 * own quota is the real limit, and its day may start at another time.
 */
export const createDailyCappedEmailSender = (
  sender: EmailSender,
  // Looked up per call, so a test can fake the clock.
  { limit, now = () => Date.now() }: DailyCapOptions,
): EmailSender => {
  let day = '';
  let count = 0;

  return {
    send: async (message) => {
      const today = new Date(now()).toISOString().slice(0, 10);

      if (today !== day) {
        day = today;
        count = 0;
      }

      if (count >= limit) {
        throw new EmailDeliveryError('The daily email cap', 'daily-cap');
      }

      // Counted before the first await, so concurrent sends can't pass it.
      count += 1;

      return sender.send(message);
    },
  };
};
