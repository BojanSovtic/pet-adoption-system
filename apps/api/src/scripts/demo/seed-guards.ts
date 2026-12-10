import type {
  AppNotification,
  ConversationMessage,
  Pet,
  ReceivedApplication,
} from '@pet-adoption/models';

/**
 * Safety rules of seed-demo, kept apart from the runner so they can be tested.
 *
 * Seed-managed data is whatever a demo account (USERS in demo-data.ts) owns
 * or sent. The seed acts only with those accounts' sessions, so the API's own
 * authorization keeps it away from everyone else's data; these rules cover
 * the cases where that alone isn't enough.
 */

const ID = '[0-9a-f]{24}';

/**
 * Every request the seed may send. Anything else (deleting, editing, admin
 * routes) is refused before it leaves the script, so a bug in the seed can't
 * remove or change data.
 */
const ALLOWED_REQUESTS: ReadonlyArray<{
  method: 'GET' | 'POST';
  path: RegExp;
}> = [
  { method: 'GET', path: /^\/auth\/me$/ },
  { method: 'GET', path: /^\/pets\/mine$/ },
  { method: 'GET', path: /^\/applications\/(mine|received)$/ },
  { method: 'GET', path: /^\/conversations$/ },
  { method: 'GET', path: new RegExp(`^/conversations/${ID}/messages$`) },
  { method: 'GET', path: /^\/notifications$/ },
  { method: 'POST', path: /^\/auth\/(login|register)$/ },
  { method: 'POST', path: /^\/pets$/ },
  {
    method: 'POST',
    path: new RegExp(
      `^/pets/${ID}/(images|applications|conversations|reports)$`,
    ),
  },
  { method: 'POST', path: new RegExp(`^/users/${ID}/reports$`) },
  {
    method: 'POST',
    path: new RegExp(`^/applications/${ID}/(accept|reject|withdraw|rating)$`),
  },
  { method: 'POST', path: new RegExp(`^/conversations/${ID}/messages$`) },
  // Only to mark the demo accounts' own application notifications read.
  { method: 'POST', path: new RegExp(`^/notifications/${ID}/read$`) },
];

/** Whether the seed may send this request (`apiPath` may have a query). */
export const isAllowedSeedRequest = (
  method: string,
  apiPath: string,
): boolean => {
  const pathOnly = apiPath.split('?')[0];

  return ALLOWED_REQUESTS.some(
    (allowed) => allowed.method === method && allowed.path.test(pathOnly),
  );
};

/**
 * Requests that change no data, so sending one twice does no harm: reads,
 * and signing in (it only starts a session). These are the only requests a
 * dry run sends, and the only ones retried after a lost response.
 */
export const isRepeatSafeRequest = (method: string, apiPath: string): boolean =>
  method === 'GET' ||
  (method === 'POST' && apiPath.split('?')[0] === '/auth/login');

/**
 * The owner's existing pet for a demo pet, from the owner's own pets
 * (`GET /pets/mine`, which includes hidden ones). Matching by exact name and
 * owner id; two matches mean the seed can't tell which one it manages, so it
 * stops instead of guessing.
 */
export const findSeedPet = (
  ownPets: readonly Pet[],
  name: string,
  ownerId: string,
): Pet | undefined => {
  const matches = ownPets.filter(
    (pet) => pet.name === name && pet.owner === ownerId,
  );

  if (matches.length > 1) {
    throw new Error(
      `The owner has ${matches.length} pets named ${name}, so the seed can't tell which one is the demo pet. ` +
        'Rename or delete the extra one as that owner, then seed again.',
    );
  }

  return matches[0];
};

/**
 * Accepting an application auto-rejects every other pending application for
 * the pet. These are the ones that don't come from a demo account: if there
 * are any, the seed must not accept, because it would decide a real person's
 * application.
 */
export const pendingApplicationsOutsideSeed = (
  received: readonly ReceivedApplication[],
  petId: string,
  acceptedId: string,
  seedUserIds: ReadonlySet<string>,
): ReceivedApplication[] =>
  received.filter(
    (application) =>
      application.pet._id === petId &&
      application._id !== acceptedId &&
      application.status === 'pending' &&
      !seedUserIds.has(application.applicant._id),
  );

export type DemoMessage = { from: 'adopter' | 'owner'; body: string };

/**
 * The dataset's messages that a conversation still lacks, so a rerun sends
 * each one once. `existing` is the conversation as its adopter sees it
 * (`fromMe`: the adopter wrote it). `null` if it isn't the start of the
 * dataset's conversation (someone wrote in it by hand): the seed then leaves
 * it alone rather than add messages that wouldn't make sense.
 */
export const missingDemoMessages = (
  existing: ReadonlyArray<Pick<ConversationMessage, 'body' | 'fromMe'>>,
  wanted: readonly DemoMessage[],
): DemoMessage[] | null => {
  const matches = existing.every(
    (message, index) =>
      index < wanted.length &&
      message.body === wanted[index].body &&
      message.fromMe === (wanted[index].from === 'adopter'),
  );

  return matches ? wanted.slice(existing.length) : null;
};

/**
 * Seeding applications through the API notifies their owners; a dozen
 * unread "new application" notifications would bury the rest of the demo.
 * These are the ones the seed marks read: unread application notifications
 * caused by a demo account. Messages and decisions stay unread, and so does
 * anything caused by an account outside the demo data.
 */
export const demoNotificationsToMarkRead = (
  notifications: readonly AppNotification[],
  seedUserIds: ReadonlySet<string>,
): AppNotification[] =>
  notifications.filter(
    (notification) =>
      notification.type === 'applicationReceived' &&
      !notification.read &&
      seedUserIds.has(notification.actor._id),
  );

export type ReportSubmission = 'created' | 'alreadyOpen' | 'unsupported';

/**
 * What the API's answer to a demo report means. Members can't read reports,
 * so the seed can't look first: it sends the report, and "already reported"
 * (the reporter's report about that target is still open) means it is
 * there. Once an admin decides it, the next run files a new open one.
 * `null`: anything else, which the seed treats as a failure.
 */
export const reportSubmission = (
  status: number,
  body: unknown,
): ReportSubmission | null => {
  const code =
    typeof body === 'object' && body !== null && 'code' in body
      ? body.code
      : undefined;

  if (status === 201) {
    return 'created';
  }

  if (status === 409 && code === 'ALREADY_REPORTED') {
    return 'alreadyOpen';
  }

  // An API without the report routes: a missing pet or member has its own code.
  if (status === 404 && code === 'ROUTE_NOT_FOUND') {
    return 'unsupported';
  }

  return null;
};
