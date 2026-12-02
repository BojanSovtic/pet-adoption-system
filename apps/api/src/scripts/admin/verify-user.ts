/**
 * Confirms the email address of one account from the command line:
 *
 *   pnpm users:verify <email>          # shows what would change (dry run)
 *   pnpm users:verify <email> --yes    # applies it
 *
 * For accounts that can't use the emailed link, such as the demo accounts
 * (their addresses receive no mail). Not a replacement for it: an operator
 * who runs this vouches for the address.
 *
 * The account must already exist (registration through the app). The change
 * and its entry in the admin audit log (source "cli") are written in one
 * transaction; a dry run writes nothing.
 *
 * Settings: as for admin:grant (admin-role.ts), only MONGODB_URI, plus
 * AUDIT_HMAC_KEY if the API uses one. They come from the environment or
 * apps/api/.env (run from the repository root). Check the "Database:" line
 * of the dry run before adding --yes.
 */
import mongoose from 'mongoose';
import { z } from 'zod';

import {
  connectDatabase,
  disconnectDatabase,
} from '../../core/config/database';
import {
  loadEnvFile,
  readAuditKey,
  readMongodbUri,
} from '../../core/config/env-file';
import { verifyUserEmail } from '../../features/admin/user-email.service';
import { UserModel } from '../../features/users/user.model';
import { isEmailVerified } from '../../features/users/user.service';
import { describeDatabase } from './admin-role';

type Command = { email: string; apply: boolean };

const USAGE = 'Usage: pnpm users:verify <email> [--yes]';

/** Parses `<email> [--yes]`. Exported for tests. */
export const parseVerifyUserArgs = (args: readonly string[]): Command => {
  const emails = args.filter((arg) => !arg.startsWith('-'));
  const unknownFlags = args.filter(
    (arg) => arg.startsWith('-') && arg !== '--yes',
  );

  if (unknownFlags.length > 0) {
    throw new Error(`Unknown option ${unknownFlags.join(', ')}. ${USAGE}`);
  }

  // Exactly one: a list typed by mistake must not confirm several accounts.
  if (emails.length !== 1) {
    throw new Error(USAGE);
  }

  const email = emails[0].trim().toLowerCase();

  if (!z.email().safeParse(email).success) {
    throw new Error(`"${emails[0]}" is not an email address. ${USAGE}`);
  }

  return { email, apply: args.includes('--yes') };
};

/**
 * Runs the command on the connected database and returns what to print:
 * only the address the operator typed and whether it is confirmed, nothing
 * else about the account. Exported for tests.
 */
export const runVerifyUser = async ({
  email,
  apply,
}: Command): Promise<string> => {
  // All of the field's states: without it an account counts as confirmed.
  const user = await UserModel.findOne({ email }, 'emailVerifiedAt').lean();

  if (!user) {
    throw new Error(
      `No user with the email ${email}. They must register in the app first.`,
    );
  }

  if (isEmailVerified(user)) {
    return `Nothing to do: the address of ${email} is already confirmed.`;
  }

  if (!apply) {
    return (
      `The address of ${email} is not confirmed. Would confirm it, invalidate any emailed link ` +
      'and record this in the admin audit log. Run again with --yes to apply.'
    );
  }

  return (await verifyUserEmail({
    targetId: user._id.toString(),
    source: 'cli',
  }))
    ? `Done: the address of ${email} is confirmed. It applies to the user's next request.`
    : `Nothing to do: the address of ${email} is already confirmed.`;
};

const main = async () => {
  const command = parseVerifyUserArgs(process.argv.slice(2));

  loadEnvFile();
  const mongodbUri = readMongodbUri();
  // Fail before connecting if a configured audit key is invalid.
  readAuditKey();

  // Otherwise connecting alone would create collections and indexes, and a
  // dry run must not write anything. The API creates them at startup.
  mongoose.set('autoCreate', false);
  mongoose.set('autoIndex', false);
  await connectDatabase(mongodbUri);

  try {
    console.log(`Database: ${describeDatabase(mongodbUri)}`);
    console.log(await runVerifyUser(command));
  } finally {
    await disconnectDatabase();
  }
};

// Run only when executed directly (tests import the functions above).
if (process.argv[1]?.includes('verify-user')) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(
      `[ users ] ${message === 'USER_NOT_FOUND' ? 'The account no longer exists.' : message}`,
    );
    process.exit(1);
  });
}
