import { createHash, randomBytes } from 'node:crypto';

import { withTransaction } from '../../core/config/database';
import { env } from '../../core/config/env';
import { EmailDeliveryError, emailSender } from '../../core/email';
import {
  AppError,
  BadRequestError,
  ConflictError,
  ServiceUnavailableError,
} from '../../core/errors/app-error';
import {
  logger,
  serializeError,
  type LogFields,
} from '../../core/logging/logger';
import { lockUnverifiedUser, markEmailVerified } from '../users/user.service';
import { EmailVerificationTokenModel } from './email-verification-token.model';
import { createVerificationEmail } from './verification-email';

const TOKEN_BYTES = 32;
const TOKEN_LIFETIME_HOURS = 24;
const HOUR_MS = 60 * 60 * 1000;
// 32 bytes in base64url, without padding.
const TOKEN_FORMAT = /^[A-Za-z0-9_-]{43}$/;

export const generateVerificationToken = (): string =>
  randomBytes(TOKEN_BYTES).toString('base64url');

/**
 * A fast hash is enough here, unlike for passwords: a token is 256 random
 * bits, so nobody can find it by trying likely values.
 */
export const hashVerificationToken = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

/**
 * Replaces the user's token with a new one. `null` if the email address is
 * already confirmed. The user is locked first, so concurrent calls run one
 * after another and the last one's token is the only one left.
 */
export const issueVerificationToken = async (
  userId: string,
): Promise<{ email: string; token: string } | null> => {
  const token = generateVerificationToken();

  return withTransaction(async (session) => {
    const user = await lockUnverifiedUser(session, userId);

    if (!user) {
      return null;
    }

    await EmailVerificationTokenModel.deleteMany(
      { user: user._id },
      { session },
    );
    await EmailVerificationTokenModel.create(
      [
        {
          user: user._id,
          tokenHash: hashVerificationToken(token),
          expiresAt: new Date(Date.now() + TOKEN_LIFETIME_HOURS * HOUR_MS),
        },
      ],
      { session },
    );

    return { email: user.email, token };
  });
};

// Not `serializeError`: a driver's unexpected error (e.g. from the file
// system) could carry the address or the link in its message.
const deliveryFailureFields = (error: unknown): LogFields =>
  error instanceof EmailDeliveryError
    ? {
        failure: error.failure,
        providerStatus: error.status,
        providerCode: error.providerCode,
      }
    : { failure: error instanceof Error ? error.name : 'unknown' };

/**
 * Issues a new token and emails it, after the token is committed (a
 * transaction may be retried, and an email can't be taken back). If the email
 * can't be sent, the user can ask for another one.
 */
export const sendVerificationEmail = async (userId: string): Promise<void> => {
  const issued = await issueVerificationToken(userId);

  if (!issued) {
    throw new ConflictError('EMAIL_ALREADY_VERIFIED');
  }

  try {
    const { id } = await emailSender.send(
      createVerificationEmail({
        to: issued.email,
        token: issued.token,
        // The only origin the API accepts browsers from: the web app's.
        webOrigin: env.corsOrigin,
        expiresInHours: TOKEN_LIFETIME_HOURS,
      }),
    );

    logger.info('verification email sent', { userId, emailId: id });
  } catch (error) {
    logger.error('verification email not sent', {
      userId,
      ...deliveryFailureFields(error),
    });

    throw new ServiceUnavailableError('EMAIL_DELIVERY_FAILED');
  }
};

/**
 * For registration: never fails, because the account already exists and the
 * user can ask for another email.
 */
export const sendRegistrationVerificationEmail = async (
  userId: string,
): Promise<void> => {
  try {
    await sendVerificationEmail(userId);
  } catch (error) {
    // Delivery failures (AppError) were logged where they happened.
    if (!(error instanceof AppError)) {
      logger.error('verification token not created', {
        userId,
        err: serializeError(error),
      });
    }
  }
};

/**
 * Confirms the email address a token was sent to. Deleting the token is what
 * makes it single-use: of two simultaneous requests only one can delete it,
 * the other is retried and finds nothing.
 */
export const confirmEmail = async (token: string): Promise<void> => {
  if (!TOKEN_FORMAT.test(token)) {
    throw new BadRequestError('VERIFICATION_TOKEN_INVALID');
  }

  const tokenHash = hashVerificationToken(token);

  await withTransaction(async (session) => {
    const now = new Date();
    const stored = await EmailVerificationTokenModel.findOneAndDelete(
      { tokenHash, expiresAt: { $gt: now } },
      { session },
    ).lean();

    if (!stored) {
      const expired = await EmailVerificationTokenModel.exists({
        tokenHash,
      }).session(session);

      throw new BadRequestError(
        expired ? 'VERIFICATION_TOKEN_EXPIRED' : 'VERIFICATION_TOKEN_INVALID',
      );
    }

    await markEmailVerified(session, stored.user, now);
    await EmailVerificationTokenModel.deleteMany(
      { user: stored.user },
      { session },
    );
  });
};
