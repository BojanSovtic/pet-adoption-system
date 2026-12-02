import { Schema, model, type Types } from 'mongoose';

export type EmailVerificationTokenRecord = {
  user: Types.ObjectId;
  /** SHA-256 of the token (hex). The token itself is only in the email. */
  tokenHash: string;
  expiresAt: Date;
  createdAt: Date;
};

// How long an expired token is kept. Without it MongoDB would delete expired
// tokens within about a minute, and an old link could never be reported as
// expired instead of invalid.
const EXPIRED_TOKEN_RETENTION_SECONDS = 7 * 24 * 60 * 60;

const emailVerificationTokenSchema = new Schema<EmailVerificationTokenRecord>(
  {
    user: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      // At most one token per user, whatever the application code does.
      unique: true,
    },
    tokenHash: { type: String, required: true, unique: true },
    expiresAt: { type: Date, required: true },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
  },
);

// Cleanup only, at an unspecified time after this: whether a token is still
// valid is always decided by comparing `expiresAt` with the current time.
emailVerificationTokenSchema.index(
  { expiresAt: 1 },
  { expireAfterSeconds: EXPIRED_TOKEN_RETENTION_SECONDS },
);

export const EmailVerificationTokenModel = model<EmailVerificationTokenRecord>(
  'EmailVerificationToken',
  emailVerificationTokenSchema,
);
