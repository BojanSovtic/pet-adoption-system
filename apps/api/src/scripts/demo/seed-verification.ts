import type { User } from '@pet-adoption/models';

import { QA_MONGODB_URI } from '../qa/qa-config';
import type { SeedTargetName } from './demo-config';

/**
 * How seed-demo gets its accounts confirmed, kept apart from the runner so it
 * can be tested. The API refuses pets and applications from unconfirmed
 * users, and the demo addresses receive no mail, so the accounts are
 * confirmed with the operator command (scripts/admin/verify-user.ts):
 *
 * - dev and QA: the seed runs the command itself, on that target's database.
 * - prod: never by the seed, which has no database access there. It stops
 *   and tells the operator what to run.
 */

type Env = Readonly<Record<string, string | undefined>>;

/** An API from before email confirmation sends no `emailVerified`. */
export const needsVerification = (user: User): boolean =>
  user.emailVerified === false;

/** The development database's name (docker-compose.yml, apps/api/.env). */
const DEV_DATABASE = 'pet-adoption';
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * `dev:seed` must never confirm accounts anywhere but on this computer, even
 * if MONGODB_URI in the terminal still points to production (as it does after
 * an admin:grant there). The message leaves out the URI: it has a password.
 */
export const assertLocalDevDatabase = (uri: string): void => {
  let url: URL | undefined;

  try {
    url = new URL(uri);
  } catch {
    // Not a single-host URI, so not the development database.
  }

  if (
    url?.protocol !== 'mongodb:' ||
    !LOCAL_HOSTS.has(url.hostname) ||
    url.pathname !== `/${DEV_DATABASE}`
  ) {
    throw new Error(
      `MONGODB_URI is not the "${DEV_DATABASE}" database on this computer, so dev:seed doesn't confirm accounts there. ` +
        'Unset MONGODB_URI in this terminal, or check apps/api/.env.',
    );
  }
};

/**
 * The environment for the operator command. QA: always the QA stack's
 * published database, never the terminal's or apps/api/.env's. Its API has
 * no audit key, so the command must not use the development one either.
 */
export const verifyCommandEnv = (
  target: Exclude<SeedTargetName, 'prod'>,
  env: Env,
): Record<string, string | undefined> => {
  if (target === 'qa') {
    return { ...env, MONGODB_URI: QA_MONGODB_URI, AUDIT_HMAC_KEY: '' };
  }

  const uri = env.MONGODB_URI ?? '';
  assertLocalDevDatabase(uri);

  return { ...env, MONGODB_URI: uri };
};

/** What the operator has to do before a production seed can go on. */
export const operatorInstructions = (emails: readonly string[]): string =>
  `${emails.length} demo account(s) have an unconfirmed email address, so the API would refuse their pets and applications. ` +
  'The seed never confirms accounts in production. As an operator, with the production MONGODB_URI (and AUDIT_HMAC_KEY), ' +
  'run each command first without --yes and check the database it names, then seed again:\n' +
  emails.map((email) => `    pnpm users:verify ${email} --yes`).join('\n');
