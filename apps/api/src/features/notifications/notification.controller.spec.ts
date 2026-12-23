import request from 'supertest';
import { Types } from 'mongoose';
import { NOTIFICATION_LIST_SIZE } from '@pet-adoption/models';

import { app } from '../../app';
import {
  createSignedInAgent,
  type SignedInAgent,
} from '../../test/auth-test-helpers';
import { NotificationModel } from './notification.model';

const createPet = async ({ agent }: SignedInAgent, name = 'Milo') =>
  (
    await agent.post('/api/pets').send({
      name,
      species: 'dog',
      location: { country: 'RS', locality: 'Beograd' },
      handover: ['meet'],
      age: 3,
      description: 'A friendly dog.',
    })
  ).body._id as string;

const notificationsOf = async ({ agent }: SignedInAgent) =>
  (await agent.get('/api/notifications')).body;

const apply = ({ agent }: SignedInAgent, petId: string) =>
  agent
    .post(`/api/pets/${petId}/applications`)
    .send({ message: 'We have a garden.' });

const setUp = async () => {
  const owner = await createSignedInAgent('owner@example.com', 'Ana');
  const adopter = await createSignedInAgent('adopter@example.com', 'Marko');
  const petId = await createPet(owner);

  return { owner, adopter, petId };
};

// Several users are registered per test (Argon2id hashing).
describe('notifications', { timeout: 30_000 }, () => {
  describe('new messages', () => {
    it('notify the recipient, never the sender', async () => {
      const { owner, adopter, petId } = await setUp();

      const sent = await adopter.agent
        .post(`/api/pets/${petId}/conversations`)
        .send({ body: 'Is Milo still available?' });

      expect(await notificationsOf(owner)).toEqual({
        items: [
          {
            _id: expect.any(String),
            type: 'message',
            pet: { _id: petId, name: 'Milo' },
            actor: { _id: adopter.userId, name: 'Marko' },
            conversationId: sent.body._id,
            read: false,
            createdAt: expect.any(String),
          },
        ],
        unreadCount: 1,
      });
      expect(await notificationsOf(adopter)).toEqual({
        items: [],
        unreadCount: 0,
      });
    });

    it('keep one unread notification per conversation', async () => {
      const { owner, adopter, petId } = await setUp();
      const first = await adopter.agent
        .post(`/api/pets/${petId}/conversations`)
        .send({ body: 'Hello' });
      const before = (await notificationsOf(owner)).items[0];

      await adopter.agent
        .post(`/api/conversations/${first.body._id}/messages`)
        .send({ body: 'Are you there?' });

      const after = await notificationsOf(owner);
      expect(after.unreadCount).toBe(1);
      expect(after.items).toHaveLength(1);
      expect(after.items[0]._id).toBe(before._id);
      expect(after.items[0].createdAt > before.createdAt).toBe(true);
    });

    it('are read once the recipient replies, and notify the other side', async () => {
      const { owner, adopter, petId } = await setUp();
      const first = await adopter.agent
        .post(`/api/pets/${petId}/conversations`)
        .send({ body: 'Hello' });

      await owner.agent
        .post(`/api/conversations/${first.body._id}/messages`)
        .send({ body: 'Hi!' });

      const ownerList = await notificationsOf(owner);
      expect(ownerList.unreadCount).toBe(0);
      expect(ownerList.items[0].read).toBe(true);
      const adopterList = await notificationsOf(adopter);
      expect(adopterList.unreadCount).toBe(1);
      expect(adopterList.items[0]).toMatchObject({
        type: 'message',
        actor: { _id: owner.userId, name: 'Ana' },
        conversationId: first.body._id,
      });

      // A message after the owner read it is news again.
      await adopter.agent
        .post(`/api/conversations/${first.body._id}/messages`)
        .send({ body: 'Great, when can I visit?' });
      expect((await notificationsOf(owner)).unreadCount).toBe(1);
      expect((await notificationsOf(owner)).items).toHaveLength(2);
    });

    it('are not created for refused messages', async () => {
      const { owner, petId } = await setUp();

      const own = await owner.agent
        .post(`/api/pets/${petId}/conversations`)
        .send({ body: 'Hello' });

      expect(own.status).toBe(403);
      expect(await NotificationModel.countDocuments()).toBe(0);
    });
  });

  describe('applications', () => {
    it('notify the owner of a new application, once', async () => {
      const { owner, adopter, petId } = await setUp();

      const submitted = await apply(adopter, petId);
      const again = await apply(adopter, petId);

      expect(again.status).toBe(409);
      expect(await notificationsOf(owner)).toEqual({
        items: [
          expect.objectContaining({
            type: 'applicationReceived',
            pet: { _id: petId, name: 'Milo' },
            actor: { _id: adopter.userId, name: 'Marko' },
            applicationId: submitted.body._id,
            read: false,
          }),
        ],
        unreadCount: 1,
      });
      expect((await notificationsOf(adopter)).items).toEqual([]);
    });

    it('notify the applicant of acceptance, and the others of rejection', async () => {
      const { owner, adopter, petId } = await setUp();
      const other = await createSignedInAgent('other@example.com', 'Luka');
      const accepted = await apply(adopter, petId);
      const autoRejected = await apply(other, petId);

      // Refused attempts first: neither creates a notification.
      expect(
        (
          await adopter.agent.post(
            `/api/applications/${accepted.body._id}/accept`,
          )
        ).status,
      ).toBe(403);
      expect(
        await NotificationModel.countDocuments({
          type: { $ne: 'applicationReceived' },
        }),
      ).toBe(0);

      await owner.agent.post(`/api/applications/${accepted.body._id}/accept`);

      expect((await notificationsOf(adopter)).items).toEqual([
        expect.objectContaining({
          type: 'applicationAccepted',
          actor: { _id: owner.userId, name: 'Ana' },
          pet: { _id: petId, name: 'Milo' },
          applicationId: accepted.body._id,
        }),
      ]);
      expect((await notificationsOf(other)).items).toEqual([
        expect.objectContaining({
          type: 'applicationRejected',
          applicationId: autoRejected.body._id,
        }),
      ]);
    });

    it('notify the applicant of a rejection, but not the owner of a withdrawal', async () => {
      const { owner, adopter, petId } = await setUp();
      const other = await createSignedInAgent('other@example.com', 'Luka');
      const rejected = await apply(adopter, petId);
      const withdrawn = await apply(other, petId);

      await owner.agent
        .post(`/api/applications/${rejected.body._id}/reject`)
        .send({ reason: 'We found a home nearer to us.' });
      await other.agent.post(
        `/api/applications/${withdrawn.body._id}/withdraw`,
      );

      expect((await notificationsOf(adopter)).items).toEqual([
        expect.objectContaining({
          type: 'applicationRejected',
          applicationId: rejected.body._id,
        }),
      ]);
      expect(
        (await notificationsOf(owner)).items.map(
          (item: { type: string }) => item.type,
        ),
      ).toEqual(['applicationReceived', 'applicationReceived']);
      expect((await notificationsOf(other)).items).toEqual([]);
    });

    it('are deleted with the pet', async () => {
      const { owner, adopter, petId } = await setUp();
      const submitted = await apply(adopter, petId);
      await adopter.agent.post(
        `/api/applications/${submitted.body._id}/withdraw`,
      );

      expect((await owner.agent.delete(`/api/pets/${petId}`)).status).toBe(204);

      expect(await NotificationModel.countDocuments()).toBe(0);
    });
  });

  describe('reading and marking read', () => {
    it('requires authentication', async () => {
      expect((await request(app).get('/api/notifications')).status).toBe(401);
      expect(
        (await request(app).post('/api/notifications/read-all')).status,
      ).toBe(401);
    });

    it('marks only the chosen notification read', async () => {
      const { owner, adopter, petId } = await setUp();
      await apply(adopter, petId);
      await adopter.agent
        .post(`/api/pets/${petId}/conversations`)
        .send({ body: 'Hello' });
      const [message, application] = (await notificationsOf(owner)).items;

      const marked = await owner.agent.post(
        `/api/notifications/${message._id}/read`,
      );

      expect(marked.status).toBe(204);
      const list = await notificationsOf(owner);
      expect(list.unreadCount).toBe(1);
      expect(list.items).toEqual([
        expect.objectContaining({ _id: message._id, read: true }),
        expect.objectContaining({ _id: application._id, read: false }),
      ]);
    });

    it('marks all read', async () => {
      const { owner, adopter, petId } = await setUp();
      await apply(adopter, petId);
      await adopter.agent
        .post(`/api/pets/${petId}/conversations`)
        .send({ body: 'Hello' });

      expect(
        (await owner.agent.post('/api/notifications/read-all')).status,
      ).toBe(204);

      const list = await notificationsOf(owner);
      expect(list.unreadCount).toBe(0);
      expect(list.items.every((item: { read: boolean }) => item.read)).toBe(
        true,
      );
    });

    it("never shows or changes another user's notifications", async () => {
      const { owner, adopter, petId } = await setUp();
      await apply(adopter, petId);
      const [notification] = (await notificationsOf(owner)).items;

      const markOther = await adopter.agent.post(
        `/api/notifications/${notification._id}/read`,
      );
      await adopter.agent.post('/api/notifications/read-all');

      expect(markOther.status).toBe(404);
      expect(markOther.body).toEqual({ code: 'NOTIFICATION_NOT_FOUND' });
      expect((await notificationsOf(adopter)).items).toEqual([]);
      expect((await notificationsOf(owner)).unreadCount).toBe(1);
    });

    it('refuses an invalid id', async () => {
      const { owner } = await setUp();

      const response = await owner.agent.post(
        '/api/notifications/not-an-id/read',
      );

      expect(response.status).toBe(400);
      expect(response.body).toEqual({ code: 'INVALID_NOTIFICATION_ID' });
    });

    it('lists the newest ones and counts every unread one', async () => {
      const { owner, adopter, petId } = await setUp();
      const total = NOTIFICATION_LIST_SIZE + 3;
      await NotificationModel.insertMany(
        Array.from({ length: total }, (_, index) => ({
          recipient: owner.userId,
          type: 'applicationReceived',
          pet: petId,
          actor: adopter.userId,
          application: new Types.ObjectId(),
          read: false,
          createdAt: new Date(Date.UTC(2026, 0, 1, 0, index)),
        })),
      );

      const list = await notificationsOf(owner);

      expect(list.unreadCount).toBe(total);
      expect(list.items).toHaveLength(NOTIFICATION_LIST_SIZE);
      expect(list.items[0].createdAt).toBe(
        new Date(Date.UTC(2026, 0, 1, 0, total - 1)).toISOString(),
      );
    });

    it('leaves out notifications whose pet no longer exists', async () => {
      const { owner, adopter } = await setUp();
      await NotificationModel.create({
        recipient: owner.userId,
        type: 'applicationReceived',
        pet: new Types.ObjectId(),
        actor: adopter.userId,
        application: new Types.ObjectId(),
        read: false,
        createdAt: new Date(),
      });

      expect((await notificationsOf(owner)).items).toEqual([]);
    });
  });
});
