import { Types } from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { REPORT_COMMENT_MAX_LENGTH } from '@pet-adoption/models';

import { app } from '../../app';
import { USER_WRITE_LIMITS } from '../../core/middleware/rate-limit';
import {
  createSignedInAgent,
  createUnverifiedAgent,
  type SignedInAgent,
} from '../../test/auth-test-helpers';
import { NotificationModel } from '../notifications/notification.model';
import { PetModel } from '../pets/pet.model';
import { UserModel } from '../users/user.model';
import { ReportModel } from './report.model';

const validPet = {
  name: 'Milo',
  species: 'dog',
  location: { country: 'RS', locality: 'Beograd' },
  handover: ['meet'],
  age: 3,
  description: 'A friendly dog.',
};

const missingId = '507f1f77bcf86cd799439011';

type Scenario = {
  owner: SignedInAgent;
  reporter: SignedInAgent;
  petId: string;
};

/** Ana with one listed pet, and Marko, who reports. Both verified. */
const setUp = async (): Promise<Scenario> => {
  const owner = await createSignedInAgent('owner@example.com', 'Ana');
  const reporter = await createSignedInAgent('reporter@example.com', 'Marko');
  const pet = await owner.agent.post('/api/pets').send(validPet).expect(201);

  return { owner, reporter, petId: pet.body._id };
};

const reportUser = (
  by: SignedInAgent | ReturnType<typeof request.agent>,
  userId: string,
  body: object = { reason: 'spam' },
) =>
  ('agent' in by ? by.agent : by)
    .post(`/api/users/${userId}/reports`)
    .send(body);

const reportPet = (
  by: SignedInAgent | ReturnType<typeof request.agent>,
  petId: string,
  body: object = { reason: 'spam' },
) =>
  ('agent' in by ? by.agent : by).post(`/api/pets/${petId}/reports`).send(body);

const storedReports = () =>
  ReportModel.find().sort({ createdAt: 1, _id: 1 }).lean();

const hidePet = (petId: string) =>
  PetModel.updateOne({ _id: petId }, { hiddenAt: new Date() });

const closeAllReports = () =>
  ReportModel.updateMany({}, { status: 'resolved', closedAt: new Date() });

describe('reports', { timeout: 30_000 }, () => {
  describe('POST /api/users/:id/reports', () => {
    it('stores an open report about the member, from the session user', async () => {
      const { owner, reporter } = await setUp();

      const response = await reportUser(reporter, owner.userId, {
        reason: 'scam',
        comment: '  Asked me to pay a deposit.  ',
      });

      // Nothing about the report goes back, not even its id.
      expect(response.status).toBe(201);
      expect(response.body).toEqual({});

      const [report] = await storedReports();

      expect(report).toMatchObject({
        targetType: 'user',
        reason: 'scam',
        comment: 'Asked me to pay a deposit.',
        status: 'open',
      });
      expect(report.targetUser.toString()).toBe(owner.userId);
      expect(report.reporter.toString()).toBe(reporter.userId);
      expect(report.targetPet).toBeUndefined();
      expect(report.closedBy).toBeUndefined();
      expect(report.adminNote).toBeUndefined();
    });

    it('lets a suspended member be reported', async () => {
      const { owner, reporter } = await setUp();
      await UserModel.updateOne(
        { _id: owner.userId },
        { suspendedAt: new Date() },
      );

      expect((await reportUser(reporter, owner.userId)).status).toBe(201);
    });

    it('refuses a report about oneself', async () => {
      const { reporter } = await setUp();

      const response = await reportUser(reporter, reporter.userId);

      expect(response.status).toBe(409);
      expect(response.body).toEqual({ code: 'CANNOT_REPORT_SELF' });
      expect(await ReportModel.countDocuments()).toBe(0);
    });

    it('answers 404 for an unknown member and 400 for a malformed id', async () => {
      const { reporter } = await setUp();

      const missing = await reportUser(reporter, missingId);
      const malformed = await reportUser(reporter, 'not-an-id');

      expect(missing.status).toBe(404);
      expect(missing.body).toEqual({ code: 'USER_NOT_FOUND' });
      expect(malformed.status).toBe(400);
      expect(malformed.body).toEqual({ code: 'INVALID_USER_ID' });
    });

    it('does not accept the listing-only reason animal_welfare', async () => {
      const { owner, reporter } = await setUp();

      const response = await reportUser(reporter, owner.userId, {
        reason: 'animal_welfare',
        comment: 'Keeps animals badly.',
      });

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('VALIDATION_FAILED');
      expect(response.body.details).toEqual([
        expect.objectContaining({ field: 'reason' }),
      ]);
    });
  });

  describe('POST /api/pets/:id/reports', () => {
    it('stores an open report about the listing, with its owner as target user', async () => {
      const { owner, reporter, petId } = await setUp();

      const response = await reportPet(reporter, petId, {
        reason: 'animal_welfare',
        comment: 'The photos show a very thin dog.',
      });

      expect(response.status).toBe(201);
      expect(response.body).toEqual({});

      const [report] = await storedReports();

      expect(report).toMatchObject({
        targetType: 'pet',
        reason: 'animal_welfare',
        comment: 'The photos show a very thin dog.',
        status: 'open',
      });
      expect(report.targetPet?.toString()).toBe(petId);
      expect(report.targetUser.toString()).toBe(owner.userId);
      expect(report.reporter.toString()).toBe(reporter.userId);
    });

    it('refuses a report about one of your own listings, hidden or not', async () => {
      const { owner, petId } = await setUp();

      const visible = await reportPet(owner, petId);
      await hidePet(petId);
      const hidden = await reportPet(owner, petId);

      for (const response of [visible, hidden]) {
        expect(response.status).toBe(409);
        expect(response.body).toEqual({ code: 'CANNOT_REPORT_SELF' });
      }

      expect(await ReportModel.countDocuments()).toBe(0);
    });

    it('answers 404 for a hidden listing, as browsing does, except to admins', async () => {
      const { reporter, petId } = await setUp();
      const admin = await createSignedInAgent('admin@example.com', 'Admin');
      await UserModel.updateOne({ _id: admin.userId }, { role: 'admin' });
      await hidePet(petId);

      const byMember = await reportPet(reporter, petId);

      expect(byMember.status).toBe(404);
      expect(byMember.body).toEqual({ code: 'PET_NOT_FOUND' });
      // The same answer as for the listing itself.
      expect((await reporter.agent.get(`/api/pets/${petId}`)).status).toBe(404);
      expect((await reportPet(admin, petId)).status).toBe(201);
      expect(await ReportModel.countDocuments()).toBe(1);
    });

    it('answers 404 for an unknown listing and 400 for a malformed id', async () => {
      const { reporter } = await setUp();

      const missing = await reportPet(reporter, missingId);
      const malformed = await reportPet(reporter, 'not-an-id');

      expect(missing.status).toBe(404);
      expect(missing.body).toEqual({ code: 'PET_NOT_FOUND' });
      expect(malformed.status).toBe(400);
      expect(malformed.body).toEqual({ code: 'INVALID_PET_ID' });
    });

    it('accepts an adopted listing, which stays visible', async () => {
      const { reporter, petId } = await setUp();
      await PetModel.updateOne({ _id: petId }, { status: 'adopted' });

      expect((await reportPet(reporter, petId)).status).toBe(201);
    });
  });

  describe('validation (both routes)', () => {
    const routes = [
      ['a member', reportUser, ({ owner }: Scenario) => owner.userId],
      ['a listing', reportPet, ({ petId }: Scenario) => petId],
    ] as const;

    describe.each(routes)('reporting %s', (_, send, targetOf) => {
      it.each([
        ['no reason', {}, 'reason'],
        ['an unknown reason', { reason: 'rude' }, 'reason'],
        ['a reason that is not a string', { reason: 1 }, 'reason'],
        ['other without a comment', { reason: 'other' }, 'comment'],
        [
          'other with a spaces-only comment',
          { reason: 'other', comment: '   ' },
          'comment',
        ],
        [
          'a comment over the limit',
          {
            reason: 'spam',
            comment: 'a'.repeat(REPORT_COMMENT_MAX_LENGTH + 1),
          },
          'comment',
        ],
        [
          'a comment that is not a string',
          { reason: 'spam', comment: 5 },
          'comment',
        ],
      ])('refuses %s', async (__, body, field) => {
        const scenario = await setUp();

        const response = await send(
          scenario.reporter,
          targetOf(scenario),
          body,
        );

        expect(response.status).toBe(400);
        expect(response.body.code).toBe('VALIDATION_FAILED');
        expect(response.body.details).toEqual([
          expect.objectContaining({ field }),
        ]);
        expect(await ReportModel.countDocuments()).toBe(0);
      });

      it('requires the comment for other only after trimming, and counts 500 characters as allowed', async () => {
        const scenario = await setUp();
        const target = targetOf(scenario);
        const longest = 'a'.repeat(REPORT_COMMENT_MAX_LENGTH);

        const other = await send(scenario.reporter, target, {
          reason: 'other',
          comment: `  ${longest}  `,
        });

        expect(other.status).toBe(201);
        expect((await storedReports())[0].comment).toBe(longest);
      });

      it('stores no comment for an empty or spaces-only one', async () => {
        const scenario = await setUp();

        const response = await send(scenario.reporter, targetOf(scenario), {
          reason: 'misleading',
          comment: '   ',
        });

        expect(response.status).toBe(201);
        expect((await storedReports())[0]).not.toHaveProperty('comment');
      });

      it('ignores a reporter, target, status or admin fields sent in the body', async () => {
        const scenario = await setUp();
        const stranger = new Types.ObjectId().toString();

        const response = await send(scenario.reporter, targetOf(scenario), {
          reason: 'inappropriate',
          reporter: stranger,
          targetUser: stranger,
          targetPet: stranger,
          targetType: 'user',
          status: 'resolved',
          closedBy: stranger,
          closedAt: new Date().toISOString(),
          adminNote: 'Forged',
        });

        expect(response.status).toBe(201);

        const [report] = await storedReports();

        expect(report.reporter.toString()).toBe(scenario.reporter.userId);
        expect(report.targetUser.toString()).toBe(scenario.owner.userId);
        expect(report.status).toBe('open');
        expect(report.closedBy).toBeUndefined();
        expect(report.closedAt).toBeUndefined();
        expect(report.adminNote).toBeUndefined();
      });
    });
  });

  describe('one open report per reporter and target', () => {
    it('refuses a second open report of the same member or listing', async () => {
      const { owner, reporter, petId } = await setUp();
      await reportUser(reporter, owner.userId).expect(201);
      await reportPet(reporter, petId).expect(201);

      const againUser = await reportUser(reporter, owner.userId, {
        reason: 'scam',
      });
      const againPet = await reportPet(reporter, petId, { reason: 'scam' });

      for (const response of [againUser, againPet]) {
        expect(response.status).toBe(409);
        expect(response.body).toEqual({ code: 'ALREADY_REPORTED' });
      }

      // The member and their listing are separate targets.
      expect(await ReportModel.countDocuments()).toBe(2);
    });

    it('counts each reporter and each listing separately', async () => {
      const { owner, reporter, petId } = await setUp();
      const other = await createSignedInAgent('other@example.com', 'Jelena');
      const secondPet = await owner.agent
        .post('/api/pets')
        .send({ ...validPet, name: 'Luna' })
        .expect(201);

      await reportPet(reporter, petId).expect(201);
      await reportPet(other, petId).expect(201);
      await reportPet(reporter, secondPet.body._id).expect(201);
      await reportUser(reporter, owner.userId).expect(201);
      await reportUser(other, owner.userId).expect(201);

      expect(await ReportModel.countDocuments()).toBe(5);
    });

    it('allows reporting the same target again once the report is closed', async () => {
      const { owner, reporter, petId } = await setUp();
      await reportUser(reporter, owner.userId).expect(201);
      await reportPet(reporter, petId).expect(201);
      await closeAllReports();

      expect((await reportUser(reporter, owner.userId)).status).toBe(201);
      expect((await reportPet(reporter, petId)).status).toBe(201);
      expect(await ReportModel.countDocuments({ status: 'open' })).toBe(2);
      expect(await ReportModel.countDocuments()).toBe(4);
    });

    it.each([
      ['member', reportUser, ({ owner }: Scenario) => owner.userId],
      ['listing', reportPet, ({ petId }: Scenario) => petId],
    ] as const)(
      'accepts exactly one of two simultaneous reports of a %s',
      async (_, send, targetOf) => {
        const scenario = await setUp();
        const target = targetOf(scenario);

        const responses = await Promise.all([
          send(scenario.reporter, target),
          send(scenario.reporter, target, { reason: 'scam' }),
        ]);

        expect(responses.map(({ status }) => status).sort()).toEqual([
          201, 409,
        ]);
        expect(responses.find(({ status }) => status === 409)?.body).toEqual({
          code: 'ALREADY_REPORTED',
        });
        expect(await ReportModel.countDocuments()).toBe(1);
      },
    );
  });

  describe('access', () => {
    it.each([
      ['member', reportUser, ({ owner }: Scenario) => owner.userId],
      ['listing', reportPet, ({ petId }: Scenario) => petId],
    ] as const)(
      'needs a signed-in user with a confirmed email to report a %s',
      async (_, send, targetOf) => {
        const scenario = await setUp();
        const unverified = await createUnverifiedAgent(
          'new@example.com',
          'New',
        );

        const anonymous = await send(request.agent(app), targetOf(scenario));
        const notConfirmed = await send(unverified, targetOf(scenario));

        expect(anonymous.status).toBe(401);
        expect(anonymous.body).toEqual({ code: 'UNAUTHENTICATED' });
        expect(notConfirmed.status).toBe(403);
        expect(notConfirmed.body).toEqual({ code: 'EMAIL_NOT_VERIFIED' });
        expect(await ReportModel.countDocuments()).toBe(0);
      },
    );

    it('offers members no way to read reports, and shows nothing of them on profiles or listings', async () => {
      const { owner, reporter, petId } = await setUp();
      const profileBefore = (
        await reporter.agent.get(`/api/users/${owner.userId}`)
      ).body;
      const petBefore = (await owner.agent.get(`/api/pets/${petId}`)).body;

      await reportUser(reporter, owner.userId).expect(201);
      await reportPet(reporter, petId).expect(201);

      // Neither the reported member nor the reporter can list or read them.
      for (const { agent } of [owner, reporter]) {
        for (const path of [
          `/api/users/${owner.userId}/reports`,
          `/api/pets/${petId}/reports`,
          '/api/reports',
        ]) {
          const response = await agent.get(path);

          expect(response.status).toBe(404);
          expect(response.body).toEqual({ code: 'ROUTE_NOT_FOUND' });
        }

        const adminList = await agent.get('/api/admin/reports');

        expect(adminList.status).toBe(403);
        expect(adminList.body).toEqual({ code: 'ADMIN_REQUIRED' });
      }

      expect(
        (await reporter.agent.get(`/api/users/${owner.userId}`)).body,
      ).toEqual(profileBefore);
      expect((await owner.agent.get(`/api/pets/${petId}`)).body).toEqual(
        petBefore,
      );
    });

    it('changes nothing about the reported member or listing, and notifies nobody', async () => {
      const { owner, reporter, petId } = await setUp();
      const userBefore = await UserModel.findById(owner.userId).lean();
      const petBefore = await PetModel.findById(petId).lean();
      const notificationsBefore = await NotificationModel.countDocuments();

      await reportUser(reporter, owner.userId, { reason: 'scam' }).expect(201);
      await reportPet(reporter, petId, { reason: 'animal_welfare' }).expect(
        201,
      );

      expect(await UserModel.findById(owner.userId).lean()).toEqual(userBefore);
      expect(await PetModel.findById(petId).lean()).toEqual(petBefore);
      expect(await NotificationModel.countDocuments()).toBe(
        notificationsBefore,
      );
      // The owner can still sign in and use the account.
      expect((await owner.agent.get('/api/auth/me')).status).toBe(200);
    });

    it('limits reports per user, across both routes, refused attempts included', async () => {
      const { owner, reporter, petId } = await setUp();
      const { limit } = USER_WRITE_LIMITS.reportSubmit.burst;

      await reportUser(reporter, owner.userId).expect(201);
      await reportPet(reporter, petId).expect(201);

      for (let i = 2; i < limit; i += 1) {
        // Duplicates are refused but still count.
        await reportPet(reporter, petId).expect(409);
      }

      const limited = await reportUser(reporter, owner.userId);

      expect(limited.status).toBe(429);
      expect(limited.body).toEqual({ code: 'RATE_LIMITED' });

      // Another member has their own budget.
      const other = await createSignedInAgent('other@example.com', 'Jelena');

      expect((await reportPet(other, petId)).status).toBe(201);
    });
  });

  describe('when the listing is deleted', () => {
    /** Milo (reported) and Bella (not), both Ana's; Jelena reports too. */
    const setUpListings = async () => {
      const scenario = await setUp();
      const other = await createSignedInAgent('jelena@example.com', 'Jelena');
      const bella = await scenario.owner.agent
        .post('/api/pets')
        .send({ ...validPet, name: 'Bella' })
        .expect(201);

      return { ...scenario, other, bellaId: bella.body._id as string };
    };

    const remainingReports = async () =>
      (await storedReports()).map((report) => ({
        type: report.targetType,
        pet: report.targetPet?.toString() ?? null,
        reporter: report.reporter.toString(),
      }));

    it('deletes its reports, open and closed, and keeps every other report', async () => {
      const { owner, reporter, other, petId, bellaId } = await setUpListings();
      await reportPet(reporter, petId).expect(201);
      await closeAllReports();
      await reportPet(reporter, petId).expect(201);
      await reportPet(other, petId).expect(201);
      await reportPet(reporter, bellaId).expect(201);
      await reportUser(other, owner.userId).expect(201);
      // A report Ana filed herself stays too.
      await reportUser(owner, reporter.userId).expect(201);

      expect((await owner.agent.delete(`/api/pets/${petId}`)).status).toBe(204);

      expect(await ReportModel.countDocuments({ targetPet: petId })).toBe(0);
      expect(await remainingReports()).toEqual([
        { type: 'pet', pet: bellaId, reporter: reporter.userId },
        { type: 'user', pet: null, reporter: other.userId },
        { type: 'user', pet: null, reporter: owner.userId },
      ]);
    });

    it('deletes a listing without reports and leaves the others alone', async () => {
      const { owner, reporter, petId, bellaId } = await setUpListings();
      await reportPet(reporter, petId).expect(201);

      expect((await owner.agent.delete(`/api/pets/${bellaId}`)).status).toBe(
        204,
      );

      expect(await remainingReports()).toEqual([
        { type: 'pet', pet: petId, reporter: reporter.userId },
      ]);
    });

    it('keeps the reports when the deletion is refused', async () => {
      const { owner, reporter, other, petId } = await setUpListings();
      await reportPet(reporter, petId).expect(201);
      await other.agent
        .post(`/api/pets/${petId}/applications`)
        .send({ message: 'We have a garden.' })
        .expect(201);

      const response = await owner.agent.delete(`/api/pets/${petId}`);

      expect(response.status).toBe(409);
      expect(response.body).toEqual({ code: 'PET_HAS_ACTIVE_APPLICATIONS' });
      expect(await ReportModel.countDocuments({ targetPet: petId })).toBe(1);
    });
  });
});
