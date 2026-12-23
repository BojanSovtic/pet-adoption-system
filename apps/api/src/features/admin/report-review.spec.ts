import { Types } from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  MODERATION_REASON_MAX_LENGTH,
  type AdminAuditAction,
} from '@pet-adoption/models';

import { app } from '../../app';
import {
  createSignedInAgent,
  type SignedInAgent,
} from '../../test/auth-test-helpers';
import { PetModel } from '../pets/pet.model';
import { ReportModel } from '../reports/report.model';
import { UserModel } from '../users/user.model';
import { AdminAuditModel } from './admin-audit.model';
import { verifyAuditChain } from './admin-audit.service';

const validPet = {
  name: 'Milo',
  species: 'dog',
  location: { country: 'RS', locality: 'Beograd' },
  handover: ['meet'],
  age: 3,
  description: 'A friendly dog.',
};

const COMMENT = 'Secret detail from the reporter';
const NOTE = 'Private admin note';

const createAdmin = async (email = 'admin@example.com', name = 'Admin') => {
  const admin = await createSignedInAgent(email, name);
  await UserModel.updateOne({ _id: admin.userId }, { role: 'admin' });
  return admin;
};

type Scenario = {
  admin: SignedInAgent;
  owner: SignedInAgent;
  reporter: SignedInAgent;
  petId: string;
};

/**
 * Ana's pet Milo, reported by Marko (a listing report), and Ana reported by
 * Marko (a profile report), both through the API; an admin who is neither.
 */
const setUp = async (): Promise<Scenario> => {
  const admin = await createAdmin();
  const owner = await createSignedInAgent('owner@example.com', 'Ana');
  const reporter = await createSignedInAgent('reporter@example.com', 'Marko');
  const petId: string = (
    await owner.agent.post('/api/pets').send(validPet).expect(201)
  ).body._id;

  await reporter.agent
    .post(`/api/pets/${petId}/reports`)
    .send({ reason: 'animal_welfare', comment: COMMENT })
    .expect(201);
  await reporter.agent
    .post(`/api/users/${owner.userId}/reports`)
    .send({ reason: 'scam' })
    .expect(201);

  return { admin, owner, reporter, petId };
};

const reportIdOf = async (targetType: 'user' | 'pet'): Promise<string> => {
  const report = await ReportModel.findOne({ targetType }).lean();

  if (!report) {
    throw new Error(`No ${targetType} report`);
  }

  return report._id.toString();
};

const close = (
  by: SignedInAgent,
  reportId: string,
  action: 'resolve' | 'dismiss',
  body: object = {},
) => by.agent.post(`/api/admin/reports/${reportId}/${action}`).send(body);

const auditEntries = (action: AdminAuditAction) =>
  AdminAuditModel.find({ action }).sort({ seq: 1 }).lean();

const summary = ({ userId }: SignedInAgent, name: string, email: string) => ({
  _id: userId,
  name,
  email,
});

describe('admin reports', { timeout: 30_000 }, () => {
  describe('GET /api/admin/reports', () => {
    it('lists open reports newest first with the people involved, names and emails only', async () => {
      const { admin, owner, reporter, petId } = await setUp();

      const response = await admin.agent.get('/api/admin/reports');

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        page: 1,
        pageSize: 20,
        totalItems: 2,
        totalPages: 1,
      });

      const [userReport, petReport] = response.body.items;
      const ana = summary(owner, 'Ana', 'owner@example.com');
      const marko = summary(reporter, 'Marko', 'reporter@example.com');

      expect(userReport).toEqual({
        _id: await reportIdOf('user'),
        targetType: 'user',
        targetUser: ana,
        targetPet: null,
        reporter: marko,
        reason: 'scam',
        status: 'open',
        createdAt: expect.any(String),
        closedBy: null,
        closedAt: null,
      });
      expect(petReport).toEqual({
        _id: await reportIdOf('pet'),
        targetType: 'pet',
        targetUser: ana,
        targetPet: { _id: petId, name: 'Milo' },
        reporter: marko,
        reason: 'animal_welfare',
        comment: COMMENT,
        status: 'open',
        createdAt: expect.any(String),
        closedBy: null,
        closedAt: null,
      });
      expect(JSON.stringify(response.body)).not.toMatch(
        /passwordHash|emailVerifiedAt|suspendedAt|role/,
      );
    });

    it('filters by status (open by default) and target type', async () => {
      const { admin } = await setUp();
      await close(admin, await reportIdOf('user'), 'resolve').expect(200);

      const list = async (query: string) =>
        (await admin.agent.get(`/api/admin/reports${query}`).expect(200)).body
          .items as Array<{ targetType: string; status: string }>;

      expect(await list('')).toEqual([
        expect.objectContaining({ targetType: 'pet', status: 'open' }),
      ]);
      expect(await list('?status=')).toHaveLength(1);
      expect(await list('?status=resolved')).toEqual([
        expect.objectContaining({ targetType: 'user', status: 'resolved' }),
      ]);
      expect(await list('?status=dismissed')).toEqual([]);
      expect(await list('?targetType=user')).toEqual([]);
      expect(await list('?targetType=pet')).toHaveLength(1);
      expect(await list('?status=resolved&targetType=user')).toHaveLength(1);
    });

    it.each([
      ['?status=closed'],
      ['?targetType=listing'],
      ['?status=open&status=resolved'],
      ['?page=0'],
      ['?pageSize=51'],
    ])('rejects %s', async (query) => {
      const { admin } = await setUp();

      const response = await admin.agent.get(`/api/admin/reports${query}`);

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('VALIDATION_FAILED');
    });

    it('pages through reports in a stable order, newest first', async () => {
      const { admin, owner } = await setUp();
      await ReportModel.deleteMany({});
      const sameTime = new Date('2026-12-01T10:00:00Z');
      const ids = Array.from({ length: 5 }, () => new Types.ObjectId());

      // All created at the same moment: `_id` decides the order. Each from
      // another reporter (one open report per reporter and target).
      await ReportModel.collection.insertMany(
        ids.map((_id) => ({
          _id,
          targetType: 'user',
          targetUser: new Types.ObjectId(owner.userId),
          reporter: new Types.ObjectId(),
          reason: 'spam',
          status: 'open',
          createdAt: sameTime,
          updatedAt: sameTime,
        })),
      );
      await ReportModel.collection.insertOne({
        targetType: 'user',
        targetUser: new Types.ObjectId(owner.userId),
        reporter: new Types.ObjectId(),
        reason: 'spam',
        status: 'open',
        createdAt: new Date('2026-12-02T10:00:00Z'),
        updatedAt: new Date('2026-12-02T10:00:00Z'),
      });

      const pages = await Promise.all(
        [1, 2, 3].map(
          async (page) =>
            (
              await admin.agent
                .get(`/api/admin/reports?page=${page}&pageSize=2`)
                .expect(200)
            ).body,
        ),
      );

      expect(pages[0]).toMatchObject({ totalItems: 6, totalPages: 3 });

      const listed = pages.flatMap((page) =>
        page.items.map(({ _id }: { _id: string }) => _id),
      );
      const newestFirst = ids.map(String).sort().reverse();

      expect(listed).toHaveLength(6);
      expect(listed.slice(1)).toEqual(newestFirst);
      expect(new Set(listed).size).toBe(6);
    });

    it('shows a deleted member, listing or reporter as null instead of failing', async () => {
      const { admin, owner, reporter, petId } = await setUp();
      await PetModel.deleteOne({ _id: petId });
      await UserModel.deleteMany({
        _id: { $in: [owner.userId, reporter.userId] },
      });

      const response = await admin.agent.get('/api/admin/reports');

      expect(response.status).toBe(200);
      expect(response.body.items).toEqual([
        expect.objectContaining({
          targetType: 'user',
          targetUser: null,
          targetPet: null,
          reporter: null,
        }),
        expect.objectContaining({
          targetType: 'pet',
          targetUser: null,
          targetPet: null,
          reporter: null,
        }),
      ]);
    });

    it('is refused to members, including the reporter and the reported member', async () => {
      const { owner, reporter } = await setUp();

      for (const { agent } of [owner, reporter]) {
        const response = await agent.get('/api/admin/reports');

        expect(response.status).toBe(403);
        expect(response.body).toEqual({ code: 'ADMIN_REQUIRED' });
      }

      expect((await request(app).get('/api/admin/reports')).status).toBe(401);
    });

    it('records the view without the rows, comments or emails', async () => {
      const { admin } = await setUp();

      await admin.agent.get('/api/admin/reports?targetType=pet').expect(200);

      const [entry] = await auditEntries('reports.viewed');

      expect(entry).toMatchObject({
        outcome: 'succeeded',
        source: 'admin-ui',
        metadata: {
          page: 1,
          search: false,
          filters: ['status', 'targetType'],
          resultCount: 1,
        },
      });
      expect(entry.actor?.toString()).toBe(admin.userId);
      expect(JSON.stringify(entry)).not.toMatch(/Secret|@example\.com/);
    });
  });

  describe('POST /api/admin/reports/:id/resolve and /dismiss', () => {
    it.each([
      ['resolve', 'resolved'],
      ['dismiss', 'dismissed'],
    ] as const)(
      '%s closes an open report with a trimmed note, and audits it',
      async (action, status) => {
        const { admin, owner, petId } = await setUp();
        const reportId = await reportIdOf('pet');

        const response = await close(admin, reportId, action, {
          note: `  ${NOTE}  `,
        });

        expect(response.status).toBe(200);
        expect(response.body).toMatchObject({
          _id: reportId,
          status,
          closedBy: summary(admin, 'Admin', 'admin@example.com'),
          closedAt: expect.any(String),
          adminNote: NOTE,
          comment: COMMENT,
        });

        const stored = await ReportModel.findById(reportId).lean();

        expect(stored).toMatchObject({ status, adminNote: NOTE });
        expect(stored?.closedBy?.toString()).toBe(admin.userId);

        const [entry] = await auditEntries(`report.${status}`);

        expect(entry).toMatchObject({
          outcome: 'succeeded',
          source: 'admin-ui',
          metadata: { reportId, reportTargetType: 'pet' },
        });
        expect(entry.actor?.toString()).toBe(admin.userId);
        expect(entry.targetUser?.toString()).toBe(owner.userId);
        expect(entry.targetPet?.toString()).toBe(petId);
        // Neither the reporter's comment nor the admin's note is in the log.
        expect(JSON.stringify(await AdminAuditModel.find().lean())).not.toMatch(
          /Secret|Private/,
        );
        expect(await verifyAuditChain()).toMatchObject({ ok: true });
      },
    );

    it('audits a profile report with the member as target and no pet', async () => {
      const { admin, owner } = await setUp();
      const reportId = await reportIdOf('user');

      await close(admin, reportId, 'dismiss').expect(200);

      const [entry] = await auditEntries('report.dismissed');

      expect(entry.metadata).toEqual({ reportId, reportTargetType: 'user' });
      expect(entry.targetUser?.toString()).toBe(owner.userId);
      expect(entry.targetPet).toBeUndefined();
    });

    it('stores no note for none or a spaces-only one, and refuses one over the limit', async () => {
      const { admin } = await setUp();
      const petReport = await reportIdOf('pet');
      const userReport = await reportIdOf('user');

      const tooLong = await close(admin, petReport, 'resolve', {
        note: 'a'.repeat(MODERATION_REASON_MAX_LENGTH + 1),
      });

      expect(tooLong.status).toBe(400);
      expect(tooLong.body.code).toBe('VALIDATION_FAILED');
      expect((await ReportModel.findById(petReport).lean())?.status).toBe(
        'open',
      );

      const spaces = await close(admin, petReport, 'resolve', { note: '   ' });
      const none = await close(admin, userReport, 'dismiss');

      expect(spaces.body).not.toHaveProperty('adminNote');
      expect(none.body).not.toHaveProperty('adminNote');
      expect(
        await ReportModel.countDocuments({ adminNote: { $exists: true } }),
      ).toBe(0);
    });

    it('ignores a status, closer or target sent in the body', async () => {
      const { admin, reporter } = await setUp();
      const reportId = await reportIdOf('pet');

      const response = await close(admin, reportId, 'dismiss', {
        status: 'resolved',
        closedBy: reporter.userId,
        targetUser: admin.userId,
      });

      expect(response.status).toBe(200);
      expect(response.body.status).toBe('dismissed');
      expect(response.body.closedBy._id).toBe(admin.userId);
    });

    it('answers 404 for an unknown report and 400 for a malformed id, recording the refusal', async () => {
      const { admin } = await setUp();
      const missing = new Types.ObjectId().toString();

      const unknown = await close(admin, missing, 'resolve');
      const malformed = await close(admin, 'not-an-id', 'resolve');

      expect(unknown.status).toBe(404);
      expect(unknown.body).toEqual({ code: 'REPORT_NOT_FOUND' });
      expect(malformed.status).toBe(400);
      expect(malformed.body).toEqual({ code: 'INVALID_REPORT_ID' });

      const [entry] = await auditEntries('report.resolved');

      expect(entry).toMatchObject({
        outcome: 'denied',
        metadata: { reportId: missing, code: 'REPORT_NOT_FOUND' },
      });
    });

    it('is final: a closed report cannot be closed again, and keeps its decision', async () => {
      const { admin } = await setUp();
      const other = await createAdmin('other-admin@example.com', 'Other');
      const reportId = await reportIdOf('pet');
      await close(admin, reportId, 'resolve', { note: NOTE }).expect(200);
      const before = await ReportModel.findById(reportId).lean();

      for (const [by, action] of [
        [admin, 'resolve'],
        [other, 'dismiss'],
      ] as const) {
        const response = await close(by, reportId, action, { note: 'Again' });

        expect(response.status).toBe(409);
        expect(response.body).toEqual({ code: 'REPORT_ALREADY_CLOSED' });
      }

      expect(await ReportModel.findById(reportId).lean()).toEqual(before);
      expect(
        (await auditEntries('report.dismissed')).map(
          ({ outcome, metadata }) => [outcome, metadata.code],
        ),
      ).toEqual([['denied', 'REPORT_ALREADY_CLOSED']]);
      // No route reopens a report.
      expect(
        (await admin.agent.post(`/api/admin/reports/${reportId}/reopen`))
          .status,
      ).toBe(404);
    });

    it('lets exactly one of two admins deciding at the same moment succeed', async () => {
      const { admin } = await setUp();
      const other = await createAdmin('other-admin@example.com', 'Other');
      const reportId = await reportIdOf('pet');

      const [first, second] = await Promise.all([
        close(admin, reportId, 'resolve', { note: 'First' }),
        close(other, reportId, 'dismiss', { note: 'Second' }),
      ]);

      expect([first.status, second.status].sort()).toEqual([200, 409]);

      const winner = first.status === 200 ? first : second;
      const stored = await ReportModel.findById(reportId).lean();

      // The stored decision is entirely the winner's: nothing was mixed.
      expect(stored).toMatchObject({
        status: winner.body.status,
        adminNote: winner.body.adminNote,
      });
      expect(stored?.closedBy?.toString()).toBe(winner.body.closedBy._id);
      expect(
        await AdminAuditModel.countDocuments({ outcome: 'succeeded' }),
      ).toBe(1);
      expect(await verifyAuditChain()).toMatchObject({ ok: true });
    });

    describe('an admin concerned by the report', () => {
      it.each(['resolve', 'dismiss'] as const)(
        'cannot %s a report about their own listing or account, but sees it',
        async (action) => {
          const { admin, reporter } = await setUp();
          const ownPet = (
            await admin.agent.post('/api/pets').send(validPet).expect(201)
          ).body._id;
          await reporter.agent
            .post(`/api/pets/${ownPet}/reports`)
            .send({ reason: 'spam' })
            .expect(201);
          await reporter.agent
            .post(`/api/users/${admin.userId}/reports`)
            .send({ reason: 'spam' })
            .expect(201);
          const aboutAdmin = await ReportModel.find({
            targetUser: admin.userId,
          }).lean();

          expect(aboutAdmin).toHaveLength(2);

          for (const report of aboutAdmin) {
            const response = await close(admin, report._id.toString(), action);

            expect(response.status).toBe(403);
            expect(response.body).toEqual({ code: 'CANNOT_REVIEW_OWN_REPORT' });
          }

          expect(
            await ReportModel.countDocuments({
              targetUser: admin.userId,
              status: 'open',
            }),
          ).toBe(2);

          const queue = await admin.agent.get('/api/admin/reports').expect(200);

          expect(queue.body.totalItems).toBe(4);

          const status = action === 'resolve' ? 'resolved' : 'dismissed';

          expect(
            (await auditEntries(`report.${status}`)).map(
              ({ outcome, metadata }) => [outcome, metadata.code],
            ),
          ).toEqual([
            ['denied', 'CANNOT_REVIEW_OWN_REPORT'],
            ['denied', 'CANNOT_REVIEW_OWN_REPORT'],
          ]);
        },
      );

      it('leaves the decision to another admin', async () => {
        const { admin, reporter } = await setUp();
        const other = await createAdmin('other-admin@example.com', 'Other');
        await reporter.agent
          .post(`/api/users/${admin.userId}/reports`)
          .send({ reason: 'spam' })
          .expect(201);
        const report = await ReportModel.findOne({
          targetUser: admin.userId,
        }).lean();
        if (!report) {
          throw new Error('No report about the admin');
        }

        const response = await close(other, report._id.toString(), 'resolve');

        expect(response.status).toBe(200);
      });
    });

    it('records only the decision: the member and the listing stay as they were', async () => {
      const { admin, owner, petId } = await setUp();
      const userBefore = await UserModel.findById(owner.userId).lean();
      const petBefore = await PetModel.findById(petId).lean();

      await close(admin, await reportIdOf('pet'), 'resolve').expect(200);
      await close(admin, await reportIdOf('user'), 'resolve').expect(200);

      expect(await UserModel.findById(owner.userId).lean()).toEqual(userBefore);
      expect(await PetModel.findById(petId).lean()).toEqual(petBefore);
      expect((await owner.agent.get(`/api/pets/${petId}`)).status).toBe(200);
    });

    it('is refused to members and to a demoted admin', async () => {
      const { admin, owner, reporter } = await setUp();
      const reportId = await reportIdOf('pet');

      for (const member of [owner, reporter]) {
        const response = await close(member, reportId, 'resolve');

        expect(response.status).toBe(403);
        expect(response.body).toEqual({ code: 'ADMIN_REQUIRED' });
      }

      await UserModel.updateOne({ _id: admin.userId }, { role: 'user' });

      expect((await close(admin, reportId, 'dismiss')).status).toBe(403);
      expect((await ReportModel.findById(reportId).lean())?.status).toBe(
        'open',
      );
    });
  });

  describe('GET /api/admin/stats', () => {
    it('counts open reports only, next to the existing counts', async () => {
      const admin = await createAdmin();

      const empty = await admin.agent.get('/api/admin/stats').expect(200);

      expect(empty.body.reports).toEqual({ open: 0 });

      const owner = await createSignedInAgent('owner@example.com', 'Ana');
      const reporters = await Promise.all(
        ['a', 'b', 'c', 'd'].map((name) =>
          createSignedInAgent(`${name}@example.com`, name),
        ),
      );

      for (const reporter of reporters) {
        await reporter.agent
          .post(`/api/users/${owner.userId}/reports`)
          .send({ reason: 'spam' })
          .expect(201);
      }

      const ids = (await ReportModel.find().lean()).map(({ _id }) =>
        _id.toString(),
      );
      await close(admin, ids[0], 'resolve').expect(200);
      await close(admin, ids[1], 'dismiss').expect(200);

      const response = await admin.agent.get('/api/admin/stats').expect(200);

      expect(response.body.reports).toEqual({ open: 2 });
      expect(response.body).toMatchObject({
        users: { total: 6, admins: 1, suspended: 0 },
        pets: { total: 0, hidden: 0 },
        applications: { total: 0 },
      });
      // Closing reports is an admin change, so it shows as recent activity.
      expect(
        response.body.recentActivity.map(
          ({ action }: { action: string }) => action,
        ),
      ).toEqual(['report.dismissed', 'report.resolved']);
    });
  });
});
