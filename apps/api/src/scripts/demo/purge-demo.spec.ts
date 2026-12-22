import { mkdtemp, readdir, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Types } from 'mongoose';
import { afterEach, describe, expect, it } from 'vitest';

import { AdminAuditModel } from '../../features/admin/admin-audit.model';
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
import {
  applyDemoPurge,
  createPurgeStorage,
  deletePhotos,
  DEMO_EMAILS,
  parsePurgeArgs,
  planDemoPurge,
} from './purge-demo';

const at = (minute: number) => new Date(Date.UTC(2026, 10, 25, 10, minute));

/** Raw documents: the purge only reads ids and references. */
const insertUser = async (email: string, role = 'user') => {
  const _id = new Types.ObjectId();
  await UserModel.collection.insertOne({
    _id,
    email,
    name: email,
    role,
    passwordHash: 'x',
  });
  return _id;
};

const insertPet = async (
  owner: Types.ObjectId,
  name: string,
  keys: string[] = [],
  minute = 0,
) => {
  const _id = new Types.ObjectId();
  await PetModel.collection.insertOne({
    _id,
    owner,
    name,
    species: 'dog',
    location: { country: 'RS', locality: 'Beograd', localityKey: 'beograd' },
    status: 'available',
    images: keys.map((key) => ({ _id: new Types.ObjectId(), key })),
    createdAt: at(minute),
  });
  return _id;
};

const insertApplication = async (
  pet: Types.ObjectId,
  petOwner: Types.ObjectId,
  applicant: Types.ObjectId,
  status = 'pending',
) => {
  const _id = new Types.ObjectId();
  await ApplicationModel.collection.insertOne({
    _id,
    pet,
    petOwner,
    applicant,
    status,
  });
  return _id;
};

const insertConversation = async (
  pet: Types.ObjectId,
  petOwner: Types.ObjectId,
  adopter: Types.ObjectId,
  senders: Types.ObjectId[],
) => {
  const _id = new Types.ObjectId();
  await ConversationModel.collection.insertOne({ _id, pet, petOwner, adopter });
  for (const sender of senders) {
    await MessageModel.collection.insertOne({
      conversation: _id,
      sender,
      body: 'Hello',
      createdAt: new Date(),
    });
  }
  return _id;
};

const insertNotification = async (
  recipient: Types.ObjectId,
  pet: Types.ObjectId,
  actor: Types.ObjectId,
) => {
  const _id = new Types.ObjectId();
  await NotificationModel.collection.insertOne({
    _id,
    recipient,
    pet,
    actor,
    type: 'applicationReceived',
    read: false,
    createdAt: new Date(),
  });
  return _id;
};

const insertRating = async (
  application: Types.ObjectId,
  pet: Types.ObjectId,
  rater: Types.ObjectId,
  ratee: Types.ObjectId,
) => {
  const _id = new Types.ObjectId();
  await RatingModel.collection.insertOne({
    _id,
    application,
    pet,
    rater,
    ratee,
    raterRole: 'owner',
    score: 5,
    createdAt: new Date(),
  });
  return _id;
};

const insertReport = async (
  reporter: Types.ObjectId,
  targetUser: Types.ObjectId,
  targetPet?: Types.ObjectId,
  status = 'open',
) => {
  const _id = new Types.ObjectId();
  await ReportModel.collection.insertOne({
    _id,
    targetType: targetPet ? 'pet' : 'user',
    targetUser,
    ...(targetPet ? { targetPet } : {}),
    reporter,
    reason: 'spam',
    status,
    createdAt: new Date(),
  });
  return _id;
};

const counts = async () => ({
  users: await UserModel.countDocuments(),
  pets: await PetModel.countDocuments(),
  applications: await ApplicationModel.countDocuments(),
  conversations: await ConversationModel.countDocuments(),
  messages: await MessageModel.countDocuments(),
  notifications: await NotificationModel.countDocuments(),
  ratings: await RatingModel.countDocuments(),
  reports: await ReportModel.countDocuments(),
});

/**
 * Production-like data: four demo accounts with pets, applications and a
 * conversation; an admin; and a smoke-test owner whose pet was adopted by a
 * demo account (that application belongs to the smoke-test pet, so it stays).
 */
const seedLikeProduction = async () => {
  const [ana, marko, jelena, luka] = await Promise.all(
    DEMO_EMAILS.map((email) => insertUser(email)),
  );
  const admin = await insertUser('admin@example.com', 'admin');
  const smoke = await insertUser('smoke@example.com');

  const smokeRex = await insertPet(smoke, 'Rex', ['pets/smoke-rex.jpg'], 0);
  const max = await insertPet(
    ana,
    'Max',
    ['pets/max-1.jpg', 'pets/max-2.jpg'],
    1,
  );
  const rex = await insertPet(ana, 'Rex', ['pets/rex-1.jpg'], 2);
  const bello = await insertPet(marko, 'Bello', [], 3);

  const maxAdoption = await insertApplication(max, ana, jelena, 'accepted');
  await insertApplication(max, ana, luka, 'rejected');
  await insertApplication(rex, ana, marko, 'pending');
  await insertApplication(bello, marko, jelena, 'withdrawn');
  const keptApplication = await insertApplication(
    smokeRex,
    smoke,
    jelena,
    'accepted',
  );
  await insertConversation(max, ana, jelena, [jelena, ana]);
  const keptConversation = await insertConversation(smokeRex, smoke, luka, [
    luka,
  ]);
  await insertNotification(ana, max, jelena);
  await insertNotification(jelena, max, ana);
  // A demo account applied for the smoke-test pet: its owner's notification stays.
  const keptNotification = await insertNotification(smoke, smokeRex, jelena);
  // Both sides of the demo adoption rated each other; the demo account's
  // rating of the smoke-test owner belongs to that adoption, so it stays.
  await insertRating(maxAdoption, max, ana, jelena);
  await insertRating(maxAdoption, max, jelena, ana);
  const keptRating = await insertRating(
    keptApplication,
    smokeRex,
    jelena,
    smoke,
  );
  // Reports go when a demo account filed them or is their target (as the
  // member, or as the owner of the listing), open or closed, whoever filed
  // them. Reports between other accounts stay.
  await insertReport(jelena, ana, max);
  await insertReport(marko, ana);
  await insertReport(luka, marko, bello, 'resolved');
  await insertReport(smoke, ana, rex);
  await insertReport(jelena, smoke);
  const keptReports = [
    await insertReport(admin, smoke),
    await insertReport(admin, smoke, smokeRex, 'dismissed'),
  ];

  return {
    ids: { ana, marko, jelena, luka, admin, smoke },
    pets: { smokeRex, max, rex, bello },
    keptApplication,
    keptConversation,
    keptNotification,
    keptRating,
    keptReports,
  };
};

describe('parsePurgeArgs', () => {
  it('is a dry run by default', () => {
    expect(parsePurgeArgs([])).toEqual({ apply: false, confirmDatabase: null });
  });

  it('applies only with --yes and one database confirmation', () => {
    expect(
      parsePurgeArgs(['--yes', '--confirm-database=host.example/pet-adoption']),
    ).toEqual({ apply: true, confirmDatabase: 'host.example/pet-adoption' });
  });

  it.each([
    [['--yes']],
    [['--confirm-database=host/db']],
    [['--yes', '--confirm-database=a/b', '--confirm-database=c/d']],
    [['--force']],
    [['-y']],
    [['ana@demo.example.com']],
  ])('refuses %j', (args) => {
    expect(() => parsePurgeArgs(args)).toThrow('Usage:');
  });
});

describe('createPurgeStorage', () => {
  it('needs a place to delete photos from', () => {
    expect(() => createPurgeStorage({})).toThrow('UPLOADS_DIR');
  });

  it('checks the Cloudinary settings', () => {
    expect(() => createPurgeStorage({ STORAGE_DRIVER: 'cloudinary' })).toThrow(
      'CLOUDINARY_CLOUD_NAME is required',
    );
  });
});

describe('planDemoPurge and applyDemoPurge', () => {
  it('finds only the demo accounts’ pets and what belongs to them', async () => {
    await seedLikeProduction();
    const before = await counts();

    const plan = await planDemoPurge();

    expect(plan.problems).toEqual([]);
    expect(plan.accounts).toHaveLength(4);
    expect(plan.missingEmails).toEqual([]);
    expect(plan.pets.map((pet) => pet.name)).toEqual(['Max', 'Rex', 'Bello']);
    expect(plan.applicationIds).toHaveLength(4);
    expect(plan.conversationIds).toHaveLength(1);
    expect(plan.messageIds).toHaveLength(2);
    expect(plan.notificationIds).toHaveLength(2);
    expect(plan.ratingIds).toHaveLength(2);
    expect(plan.reportIds).toHaveLength(5);
    expect(plan.keptElsewhere).toEqual({ applications: 1, conversations: 1 });
    // A dry run changes nothing.
    expect(await counts()).toEqual(before);
  });

  it('deletes exactly that and keeps everything else', async () => {
    const {
      ids,
      pets,
      keptApplication,
      keptConversation,
      keptNotification,
      keptRating,
      keptReports,
    } = await seedLikeProduction();
    await AdminAuditModel.collection.insertOne({
      seq: 1,
      targetPet: pets.max,
      action: 'pet.hide',
    });

    const result = await applyDemoPurge(await planDemoPurge());

    expect(result.deleted).toEqual({
      pets: 3,
      applications: 4,
      conversations: 1,
      messages: 2,
      notifications: 2,
      ratings: 2,
      reports: 5,
    });
    expect(result.imageKeys.sort()).toEqual(
      ['pets/max-1.jpg', 'pets/max-2.jpg', 'pets/rex-1.jpg'].sort(),
    );
    // All six accounts stay, including the demo ones.
    expect(await UserModel.countDocuments()).toBe(6);
    expect(
      await UserModel.exists({ _id: ids.admin, role: 'admin' }),
    ).toBeTruthy();
    // The smoke-test pet, its adoption and its conversation stay.
    expect((await PetModel.find().lean()).map((pet) => pet._id)).toEqual([
      pets.smokeRex,
    ]);
    expect(
      (await ApplicationModel.find().lean()).map((a) => a._id.toString()),
    ).toEqual([keptApplication.toString()]);
    expect(
      (await ConversationModel.find().lean()).map((c) => c._id.toString()),
    ).toEqual([keptConversation.toString()]);
    expect(await MessageModel.countDocuments()).toBe(1);
    expect(
      (await NotificationModel.find().lean()).map((n) => n._id.toString()),
    ).toEqual([keptNotification.toString()]);
    expect(
      (await RatingModel.find().lean()).map((r) => r._id.toString()),
    ).toEqual([keptRating.toString()]);
    expect(
      (await ReportModel.find().sort({ _id: 1 }).lean()).map((r) =>
        r._id.toString(),
      ),
    ).toEqual(keptReports.map((id) => id.toString()));
    // The audit log is history: it keeps its entries.
    expect(await AdminAuditModel.countDocuments()).toBe(1);
  });

  it('refuses, deleting nothing, when someone else applied for a demo pet', async () => {
    const { ids, pets } = await seedLikeProduction();
    await insertApplication(pets.rex, ids.ana, ids.smoke);
    const before = await counts();

    const plan = await planDemoPurge();

    expect(plan.problems).toEqual([
      expect.stringContaining(
        '1 application(s) for demo pets come from accounts outside',
      ),
    ]);
    await expect(applyDemoPurge(plan)).rejects.toThrow('Nothing was deleted');
    expect(await counts()).toEqual(before);
  });

  it('refuses when someone else wrote about a demo pet', async () => {
    const { ids, pets } = await seedLikeProduction();
    await insertConversation(pets.bello, ids.marko, ids.admin, [ids.admin]);

    const plan = await planDemoPurge();

    expect(plan.problems).toEqual([
      expect.stringContaining('1 conversation(s) about demo pets'),
      expect.stringContaining('1 message(s) about demo pets'),
    ]);
  });

  it('refuses when a demo account is an admin', async () => {
    const { ids } = await seedLikeProduction();
    await UserModel.updateOne({ _id: ids.luka }, { role: 'admin' });

    expect((await planDemoPurge()).problems).toEqual([
      'luka@demo.example.com is an admin; demo accounts must not be.',
    ]);
  });

  it('deletes nothing if the data changed after the check', async () => {
    const { ids, pets } = await seedLikeProduction();
    const plan = await planDemoPurge();
    await insertApplication(pets.max, ids.ana, ids.marko, 'withdrawn');
    const before = await counts();

    await expect(applyDemoPurge(plan)).rejects.toThrow(
      'changed since the check',
    );
    expect(await counts()).toEqual(before);
  });

  it('deletes nothing if the ratings changed after the check', async () => {
    const { ids } = await seedLikeProduction();
    const plan = await planDemoPurge();
    await RatingModel.deleteOne({ rater: ids.ana });
    const before = await counts();

    await expect(applyDemoPurge(plan)).rejects.toThrow(
      'changed since the check',
    );
    expect(await counts()).toEqual(before);
  });

  it('deletes nothing if the reports changed after the check', async () => {
    const { ids } = await seedLikeProduction();
    const plan = await planDemoPurge();
    await insertReport(ids.luka, ids.jelena);
    const before = await counts();

    await expect(applyDemoPurge(plan)).rejects.toThrow(
      'changed since the check',
    );
    expect(await counts()).toEqual(before);
  });

  it('purges demo data without reports, keeping the reports of others', async () => {
    const { keptReports } = await seedLikeProduction();
    await ReportModel.deleteMany({ _id: { $nin: keptReports } });

    const plan = await planDemoPurge();
    const result = await applyDemoPurge(plan);

    expect(plan.reportIds).toEqual([]);
    expect(result.deleted).toMatchObject({ pets: 3, reports: 0 });
    expect(await ReportModel.countDocuments()).toBe(2);
  });

  it('has nothing to do without demo accounts', async () => {
    await insertUser('someone@example.com');

    const plan = await planDemoPurge();

    expect(plan.accounts).toEqual([]);
    expect(plan.missingEmails).toEqual(DEMO_EMAILS);
    expect(plan.pets).toEqual([]);
    expect(plan.reportIds).toEqual([]);
  });
});

describe('deletePhotos', () => {
  let directory: string | undefined;

  afterEach(async () => {
    if (directory) {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('deletes the files, treats missing ones as done and reports failures', async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'purge-demo-'));
    await mkdir(path.join(directory, 'pets'));
    await writeFile(path.join(directory, 'pets', 'max-1.jpg'), 'x');
    await writeFile(path.join(directory, 'pets', 'keep.jpg'), 'x');
    const { storage } = createPurgeStorage({ UPLOADS_DIR: directory });

    const failed = await deletePhotos(storage, [
      'pets/max-1.jpg',
      'pets/already-gone.jpg',
      '../outside.jpg',
    ]);

    expect(failed).toEqual(['../outside.jpg']);
    expect(await readdir(path.join(directory, 'pets'))).toEqual(['keep.jpg']);
  });
});
