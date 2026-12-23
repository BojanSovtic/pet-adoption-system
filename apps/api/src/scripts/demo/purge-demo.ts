import mongoose, { type ClientSession, type Types } from 'mongoose';

import {
  connectDatabase,
  disconnectDatabase,
  withTransaction,
} from '../../core/config/database';
import {
  readCloudinaryConfig,
  readStorageDriver,
} from '../../core/config/storage-config';
import { createCloudinaryFileStorage } from '../../core/storage/cloudinary-file-storage';
import type { FileStorage } from '../../core/storage/file-storage';
import { createLocalFileStorage } from '../../core/storage/local-file-storage';
import { ApplicationModel } from '../../features/applications/application.model';
import {
  ConversationModel,
  MessageModel,
} from '../../features/conversations/conversation.model';
import { NotificationModel } from '../../features/notifications/notification.model';
import { PetModel } from '../../features/pets/pet.model';
import { RatingModel } from '../../features/ratings/rating.model';
import { ReportModel } from '../../features/reports/report.model';
import { UserModel } from '../../features/users/user.model';
import { describeDatabase } from '../admin/admin-role';
import { USERS } from './demo-data';

/**
 * Removes the demo data so `pnpm prod:seed` (or dev:seed / qa:seed) can
 * create it again from demo-data.ts. The seed never edits or deletes, so a
 * database seeded with an older dataset keeps it until this runs.
 *
 *   pnpm demo:purge                                        # dry run
 *   pnpm demo:purge --yes --confirm-database=<host/db>     # deletes
 *
 * Demo data is what the four demo accounts (USERS, matched by exact email)
 * own: their pets, every application, conversation, message and notification
 * about those pets, the ratings given for those applications, the pets'
 * photo files, and every report filed by or about a demo account or one of
 * its pets, open or closed. A report from someone else about demo data is
 * about the demo, so it is deleted rather than blocking the purge; reports
 * that involve no demo account stay. The accounts themselves stay (accounts
 * can't be deleted, the audit log may name them, and the seed signs back in
 * with DEMO_PASSWORD), and so does everything else: other users and pets,
 * the demo accounts' applications to other users' pets, and the audit log.
 *
 * It refuses, changing nothing, if a demo account is an admin or anyone
 * outside the demo accounts applied for or wrote about a demo pet: that is a
 * real person's data. The records are deleted by id in one transaction,
 * after checking that they are still exactly the ones the check found; the
 * photos are deleted afterwards (as the API does), through STORAGE_DRIVER.
 *
 * Settings come only from the environment, never from apps/api/.env, so a
 * leftover development value can't pick the database: MONGODB_URI, and for
 * the photos STORAGE_DRIVER=cloudinary with the CLOUDINARY_* values, or
 * UPLOADS_DIR for local files. The confirmation must repeat the "Database:"
 * line of the dry run exactly.
 */

export const DEMO_EMAILS: readonly string[] = Object.values(USERS).map(
  (user) => user.email,
);

const USAGE =
  'Usage: pnpm demo:purge [--yes --confirm-database=<host/database>]';
const CONFIRM_DATABASE = '--confirm-database=';

export type PurgeCommand = { apply: boolean; confirmDatabase: string | null };

/** Parses the options; anything partial or unknown is refused. */
export const parsePurgeArgs = (args: readonly string[]): PurgeCommand => {
  const unknown = args.filter(
    (arg) => arg !== '--yes' && !arg.startsWith(CONFIRM_DATABASE),
  );

  if (unknown.length > 0) {
    throw new Error(`Unknown argument ${unknown.join(', ')}. ${USAGE}`);
  }

  const apply = args.includes('--yes');
  const confirmations = args.filter((arg) => arg.startsWith(CONFIRM_DATABASE));

  if (!apply && confirmations.length > 0) {
    throw new Error(`${CONFIRM_DATABASE}… needs --yes too. ${USAGE}`);
  }

  if (apply && confirmations.length !== 1) {
    throw new Error(
      `--yes needs exactly one ${CONFIRM_DATABASE}<host/database>, copied from the dry run's "Database:" line. ${USAGE}`,
    );
  }

  return {
    apply,
    confirmDatabase: apply
      ? confirmations[0].slice(CONFIRM_DATABASE.length)
      : null,
  };
};

/**
 * Where the photos are deleted. Required before a real run, so photos are
 * never left behind by accident.
 */
export const createPurgeStorage = (
  source: Readonly<Record<string, string | undefined>> = process.env,
): { storage: FileStorage; label: string } => {
  if (readStorageDriver(source) === 'cloudinary') {
    const config = readCloudinaryConfig(source);

    return {
      storage: createCloudinaryFileStorage(config),
      label: `Cloudinary (cloud ${config.cloudName})`,
    };
  }

  const directory = source.UPLOADS_DIR;

  if (!directory) {
    throw new Error(
      'Set STORAGE_DRIVER=cloudinary with the CLOUDINARY_* settings, or UPLOADS_DIR for local photos, so the photos are deleted too.',
    );
  }

  return {
    storage: createLocalFileStorage({
      directory,
      baseUrl: 'http://localhost/unused',
    }),
    label: `local directory ${directory}`,
  };
};

export type PurgePlan = {
  accounts: Array<{ id: Types.ObjectId; email: string }>;
  missingEmails: string[];
  pets: Array<{ id: Types.ObjectId; name: string; imageKeys: string[] }>;
  applicationIds: Types.ObjectId[];
  conversationIds: Types.ObjectId[];
  messageIds: Types.ObjectId[];
  notificationIds: Types.ObjectId[];
  ratingIds: Types.ObjectId[];
  reportIds: Types.ObjectId[];
  /** The demo accounts' applications and conversations about other pets. */
  keptElsewhere: { applications: number; conversations: number };
  problems: string[];
};

const idSet = (ids: readonly Types.ObjectId[]) =>
  new Set(ids.map((id) => id.toString()));

/** Reads what a purge would delete; changes nothing. */
export const planDemoPurge = async (
  session: ClientSession | null = null,
): Promise<PurgePlan> => {
  const users = await UserModel.find(
    { email: { $in: DEMO_EMAILS } },
    'email role',
  )
    .session(session)
    .lean();
  const demoIds = idSet(users.map((user) => user._id));
  const isDemo = (id: Types.ObjectId) => demoIds.has(id.toString());
  const problems: string[] = [];

  for (const user of users) {
    if (user.role === 'admin') {
      problems.push(`${user.email} is an admin; demo accounts must not be.`);
    }
  }

  const ownerIds = users.map((user) => user._id);
  const pets = await PetModel.find({ owner: { $in: ownerIds } }, 'name images')
    .sort({ createdAt: 1, _id: 1 })
    .session(session)
    .lean();
  const petIds = pets.map((pet) => pet._id);

  const applications = await ApplicationModel.find(
    { pet: { $in: petIds } },
    'applicant',
  )
    .session(session)
    .lean();
  const foreignApplications = applications.filter(
    (application) => !isDemo(application.applicant),
  );

  if (foreignApplications.length > 0) {
    problems.push(
      `${foreignApplications.length} application(s) for demo pets come from accounts outside the demo data (ids ${foreignApplications.map((a) => a._id.toString()).join(', ')}).`,
    );
  }

  const conversations = await ConversationModel.find(
    { pet: { $in: petIds } },
    'adopter petOwner',
  )
    .session(session)
    .lean();
  const foreignConversations = conversations.filter(
    (conversation) =>
      !isDemo(conversation.adopter) || !isDemo(conversation.petOwner),
  );

  if (foreignConversations.length > 0) {
    problems.push(
      `${foreignConversations.length} conversation(s) about demo pets involve accounts outside the demo data (ids ${foreignConversations.map((c) => c._id.toString()).join(', ')}).`,
    );
  }

  const conversationIds = conversations.map((conversation) => conversation._id);
  const messages = await MessageModel.find(
    { conversation: { $in: conversationIds } },
    'sender',
  )
    .session(session)
    .lean();
  const foreignMessages = messages.filter((message) => !isDemo(message.sender));

  if (foreignMessages.length > 0) {
    problems.push(
      `${foreignMessages.length} message(s) about demo pets were sent by accounts outside the demo data.`,
    );
  }

  // Only notifications about demo pets: their recipients are demo accounts,
  // or the check above found an outside application or conversation.
  const notifications = await NotificationModel.find(
    { pet: { $in: petIds } },
    '_id',
  )
    .session(session)
    .lean();

  // Ratings belong to an application, so they go with it. Both parties of an
  // application for a demo pet are demo accounts, or the check above found
  // an outside application and nothing is deleted.
  const ratings = await RatingModel.find(
    {
      application: { $in: applications.map((application) => application._id) },
    },
    '_id',
  )
    .session(session)
    .lean();

  // A listing report names the owner as targetUser too; targetPet also
  // catches one whose owner no longer matches.
  const reports = await ReportModel.find(
    {
      $or: [
        { reporter: { $in: ownerIds } },
        { targetUser: { $in: ownerIds } },
        { targetPet: { $in: petIds } },
      ],
    },
    '_id',
  )
    .session(session)
    .lean();

  const [keptApplications, keptConversations] = await Promise.all([
    ApplicationModel.countDocuments({
      applicant: { $in: ownerIds },
      pet: { $nin: petIds },
    }).session(session),
    ConversationModel.countDocuments({
      adopter: { $in: ownerIds },
      pet: { $nin: petIds },
    }).session(session),
  ]);

  const found = new Set(users.map((user) => user.email));

  return {
    accounts: users.map((user) => ({ id: user._id, email: user.email })),
    missingEmails: DEMO_EMAILS.filter((email) => !found.has(email)),
    pets: pets.map((pet) => ({
      id: pet._id,
      name: pet.name,
      imageKeys: (pet.images ?? []).map((image) => image.key),
    })),
    applicationIds: applications.map((application) => application._id),
    conversationIds,
    messageIds: messages.map((message) => message._id),
    notificationIds: notifications.map((notification) => notification._id),
    ratingIds: ratings.map((rating) => rating._id),
    reportIds: reports.map((report) => report._id),
    keptElsewhere: {
      applications: keptApplications,
      conversations: keptConversations,
    },
    problems,
  };
};

const sameIds = (
  a: readonly Types.ObjectId[],
  b: readonly Types.ObjectId[],
) => {
  const left = idSet(a);
  const right = idSet(b);

  return left.size === right.size && [...left].every((id) => right.has(id));
};

/** Whether two plans would delete exactly the same records. */
export const samePurgeTargets = (a: PurgePlan, b: PurgePlan): boolean =>
  sameIds(
    a.accounts.map((account) => account.id),
    b.accounts.map((account) => account.id),
  ) &&
  sameIds(
    a.pets.map((pet) => pet.id),
    b.pets.map((pet) => pet.id),
  ) &&
  sameIds(a.applicationIds, b.applicationIds) &&
  sameIds(a.conversationIds, b.conversationIds) &&
  sameIds(a.messageIds, b.messageIds) &&
  sameIds(a.notificationIds, b.notificationIds) &&
  sameIds(a.ratingIds, b.ratingIds) &&
  sameIds(a.reportIds, b.reportIds);

export type PurgeResult = {
  deleted: {
    pets: number;
    applications: number;
    conversations: number;
    messages: number;
    notifications: number;
    ratings: number;
    reports: number;
  };
  imageKeys: string[];
};

/**
 * Deletes exactly the records of `checked` in one transaction, after reading
 * them again inside it: if anything differs (or a problem appeared), nothing
 * is deleted. Returns the photo keys to delete after the commit.
 */
export const applyDemoPurge = (checked: PurgePlan): Promise<PurgeResult> =>
  withTransaction(async (session) => {
    const plan = await planDemoPurge(session);

    if (plan.problems.length > 0) {
      throw new Error(`Nothing was deleted:\n  ${plan.problems.join('\n  ')}`);
    }

    if (!samePurgeTargets(plan, checked)) {
      throw new Error(
        'The demo data changed since the check, so nothing was deleted. Run the dry run again.',
      );
    }

    const notifications = await NotificationModel.deleteMany(
      { _id: { $in: plan.notificationIds } },
      { session },
    );
    const ratings = await RatingModel.deleteMany(
      { _id: { $in: plan.ratingIds } },
      { session },
    );
    const reports = await ReportModel.deleteMany(
      { _id: { $in: plan.reportIds } },
      { session },
    );
    const messages = await MessageModel.deleteMany(
      { _id: { $in: plan.messageIds } },
      { session },
    );
    const conversations = await ConversationModel.deleteMany(
      { _id: { $in: plan.conversationIds } },
      { session },
    );
    const applications = await ApplicationModel.deleteMany(
      { _id: { $in: plan.applicationIds } },
      { session },
    );
    const pets = await PetModel.deleteMany(
      { _id: { $in: plan.pets.map((pet) => pet.id) } },
      { session },
    );

    return {
      deleted: {
        pets: pets.deletedCount,
        applications: applications.deletedCount,
        conversations: conversations.deletedCount,
        messages: messages.deletedCount,
        notifications: notifications.deletedCount,
        ratings: ratings.deletedCount,
        reports: reports.deletedCount,
      },
      imageKeys: plan.pets.flatMap((pet) => pet.imageKeys),
    };
  });

/**
 * Deletes the photos one by one. A failure doesn't stop the rest: the
 * database no longer points to these files, so a leftover is only an orphan.
 * Returns the keys that couldn't be deleted.
 */
export const deletePhotos = async (
  storage: FileStorage,
  keys: readonly string[],
): Promise<string[]> => {
  const failed: string[] = [];

  for (const key of keys) {
    try {
      await storage.delete(key);
    } catch {
      failed.push(key);
    }
  }

  return failed;
};

const describePlan = (plan: PurgePlan): string => {
  const photos = plan.pets.reduce((sum, pet) => sum + pet.imageKeys.length, 0);

  return [
    `Demo accounts found: ${plan.accounts.length} of ${DEMO_EMAILS.length}` +
      (plan.missingEmails.length > 0
        ? ` (not registered: ${plan.missingEmails.join(', ')})`
        : '') +
      '. They are kept.',
    `Demo data: ${plan.pets.length} pet(s)` +
      (plan.pets.length > 0
        ? ` (${plan.pets.map((pet) => pet.name).join(', ')})`
        : '') +
      `, ${plan.applicationIds.length} application(s), ${plan.conversationIds.length} conversation(s), ` +
      `${plan.messageIds.length} message(s), ${plan.notificationIds.length} notification(s), ` +
      `${plan.ratingIds.length} rating(s), ${plan.reportIds.length} report(s), ${photos} photo file(s).`,
    `Kept: ${plan.keptElsewhere.applications} application(s) and ${plan.keptElsewhere.conversations} conversation(s) ` +
      "of demo accounts about other users' pets, and all other data.",
    `Problems (${plan.problems.length}):` +
      (plan.problems.length > 0
        ? `\n  ${plan.problems.join('\n  ')}`
        : ' none'),
  ].join('\n');
};

const main = async () => {
  const command = parsePurgeArgs(process.argv.slice(2));

  if (!process.env.MONGODB_URI) {
    throw new Error(
      'Set MONGODB_URI in this terminal; this command never reads apps/api/.env.',
    );
  }

  const mongodbUri = process.env.MONGODB_URI;
  const database = describeDatabase(mongodbUri);
  // Checked before connecting, so a missing setting fails before anything.
  const photoStore = command.apply ? createPurgeStorage() : null;

  if (command.apply && command.confirmDatabase !== database) {
    throw new Error(
      `${CONFIRM_DATABASE} doesn't name the connected database exactly, so nothing was changed.`,
    );
  }

  // A dry run must not write anything, not even collections or indexes.
  mongoose.set('autoCreate', false);
  mongoose.set('autoIndex', false);
  await connectDatabase(mongodbUri);

  try {
    console.log(`Database: ${database}`);
    const plan = await planDemoPurge();
    console.log(describePlan(plan));

    if (plan.problems.length > 0) {
      process.exitCode = 1;
      console.log('\nNothing was changed. Resolve the problems first.');
      return;
    }

    if (!photoStore) {
      console.log(
        `\nDry run: nothing was changed. To delete the demo data, run again with --yes ${CONFIRM_DATABASE}${database}`,
      );
      return;
    }

    console.log(`Photos: ${photoStore.label}`);
    const result = await applyDemoPurge(plan);
    console.log(
      `\nDeleted ${result.deleted.pets} pet(s), ${result.deleted.applications} application(s), ` +
        `${result.deleted.conversations} conversation(s), ${result.deleted.messages} message(s), ` +
        `${result.deleted.notifications} notification(s), ${result.deleted.ratings} rating(s) ` +
        `and ${result.deleted.reports} report(s).`,
    );

    const failed = await deletePhotos(photoStore.storage, result.imageKeys);
    console.log(
      `Photos deleted: ${result.imageKeys.length - failed.length} of ${result.imageKeys.length}.` +
        (failed.length > 0
          ? ` Not deleted (orphaned, remove by hand): ${failed.join(', ')}`
          : ''),
    );

    if (failed.length > 0) {
      process.exitCode = 1;
    }
  } finally {
    await disconnectDatabase();
  }
};

// Run only when executed directly (tests import the functions above).
if (process.argv[1]?.includes('purge-demo')) {
  main().catch((error: unknown) => {
    console.error(
      `[ purge ] ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  });
}
