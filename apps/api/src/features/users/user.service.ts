import { mongo, type ClientSession, type Types } from 'mongoose';
import type { PublicUserProfile, User, UserRole } from '@pet-adoption/models';

import { ConflictError } from '../../core/errors/app-error';
import { UserModel, type UserRecord } from './user.model';

type StoredUser = UserRecord & { _id: Types.ObjectId };

// No `role`: every new account is an ordinary user. Roles change only
// through changeUserRole (admin area or the admin:grant command).
type CreateUserInput = Pick<UserRecord, 'email' | 'name' | 'passwordHash'>;

const DUPLICATE_KEY_ERROR = 11000;

export const createUser = async (
  input: CreateUserInput,
): Promise<StoredUser> => {
  try {
    const { email, name, passwordHash } = input;
    // An explicit `null` (not a missing field) marks the account as
    // unconfirmed; see `isEmailVerified`.
    const user = await UserModel.create({
      email,
      name,
      passwordHash,
      emailVerifiedAt: null,
    });

    return user.toObject();
  } catch (error) {
    // The unique index makes this race-safe, unlike checking before inserting.
    if (
      error instanceof mongo.MongoServerError &&
      error.code === DUPLICATE_KEY_ERROR
    ) {
      throw new ConflictError('EMAIL_ALREADY_REGISTERED');
    }

    throw error;
  }
};

/**
 * The one place that decides whether an email address counts as confirmed:
 * only an explicit `null` means "not yet". A missing field is an account from
 * before verification existed and counts as confirmed. So every query that
 * feeds this must load `emailVerifiedAt`: a projection that leaves it out
 * would make an unconfirmed user look confirmed.
 */
export const isEmailVerified = (
  user: Pick<UserRecord, 'emailVerifiedAt'>,
): boolean => user.emailVerifiedAt !== null;

export const findUserById = async (id: string): Promise<StoredUser | null> => {
  return UserModel.findById(id).lean();
};

/**
 * Read from the database on every call, never from the session, so a role
 * change applies to the user's very next request.
 */
export const isAdmin = async (id: string): Promise<boolean> => {
  return (await UserModel.exists({ _id: id, role: 'admin' })) !== null;
};

/**
 * What authorization needs about a signed-in user, read on every request so
 * role changes, suspensions and email confirmation apply at once. `null` if
 * the user is gone. A missing role counts as `user`.
 */
export const findAuthState = async (
  id: string,
): Promise<{
  role: UserRole;
  suspended: boolean;
  emailVerified: boolean;
} | null> => {
  const user = await UserModel.findById(
    id,
    'role suspendedAt emailVerifiedAt',
  ).lean();

  return user
    ? {
        role: user.role ?? 'user',
        suspended: Boolean(user.suspendedAt),
        emailVerified: isEmailVerified(user),
      }
    : null;
};

/**
 * Writes to the user as the first step of a transaction and returns it, if
 * its email address isn't confirmed (`null` otherwise). Like `lockPet`:
 * concurrent transactions on the same user conflict and run one after
 * another. `$type`: a plain `null` would also match accounts without the
 * field, which count as confirmed.
 */
export const lockUnverifiedUser = async (
  session: ClientSession,
  id: string,
): Promise<StoredUser | null> => {
  return UserModel.findOneAndUpdate(
    { _id: id, emailVerifiedAt: { $type: 'null' } },
    { $currentDate: { updatedAt: true } },
    { session, timestamps: false, returnDocument: 'after' },
  ).lean<StoredUser>();
};

/**
 * Writes to the user inside a transaction so that concurrent transactions
 * that check something across all of the user's data (e.g. their unanswered
 * messages) conflict and run one after another, each seeing the other's
 * result.
 */
export const lockUser = async (
  session: ClientSession,
  id: string | Types.ObjectId,
): Promise<void> => {
  await UserModel.updateOne(
    { _id: id },
    { $currentDate: { updatedAt: true } },
    { session, timestamps: false },
  );
};

/** Does nothing if the address is already confirmed, so the date is kept. */
export const markEmailVerified = async (
  session: ClientSession,
  id: Types.ObjectId,
  verifiedAt: Date,
): Promise<void> => {
  await UserModel.updateOne(
    { _id: id, emailVerifiedAt: { $type: 'null' } },
    { emailVerifiedAt: verifiedAt },
    { session },
  );
};

/** The only query that loads the password hash; use it for sign-in only. */
export const findUserByEmailWithPasswordHash = async (
  email: string,
): Promise<StoredUser | null> => {
  return UserModel.findOne({ email }).select('+passwordHash').lean();
};

/** Maps a stored user to the public API shape, dropping credentials. */
export const toPublicUser = (user: StoredUser): User => ({
  _id: user._id.toString(),
  email: user.email,
  name: user.name,
  role: user.role ?? 'user',
  emailVerified: isEmailVerified(user),
  createdAt: user.createdAt.toISOString(),
  updatedAt: user.updatedAt.toISOString(),
});

/**
 * What other signed-in users may see about a user: the name and when the
 * account was created. Only these fields are read from the database, so
 * nothing private can leak into the response by accident.
 */
export const findPublicProfile = async (
  id: string,
): Promise<Omit<PublicUserProfile, 'ratingSummary'> | null> => {
  const user = await UserModel.findById(id, 'name createdAt').lean();

  return user
    ? {
        _id: user._id.toString(),
        name: user.name,
        memberSince: user.createdAt.toISOString(),
      }
    : null;
};
