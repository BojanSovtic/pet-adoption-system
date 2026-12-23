import { Types } from 'mongoose';
import request from 'supertest';

import { app } from '../../app';
import { USER_WRITE_LIMITS } from '../../core/middleware/rate-limit';
import {
  createSignedInAgent,
  type SignedInAgent,
} from '../../test/auth-test-helpers';
import { ApplicationModel } from '../applications/application.model';
import { PetModel } from '../pets/pet.model';
import { UserModel } from '../users/user.model';
import { RatingModel } from './rating.model';

const validPet = {
  name: 'Milo',
  species: 'dog',
  location: { country: 'RS', locality: 'Beograd' },
  handover: ['meet'],
  age: 3,
  description: 'A friendly dog.',
};

const missingId = '507f1f77bcf86cd799439011';

type Adoption = {
  owner: SignedInAgent;
  adopter: SignedInAgent;
  petId: string;
  applicationId: string;
};

/** An owner's pet, an application for it and, by default, its acceptance. */
const createAdoption = async ({
  accept = true,
}: { accept?: boolean } = {}): Promise<Adoption> => {
  const owner = await createSignedInAgent('owner@example.com', 'Ana');
  const adopter = await createSignedInAgent('adopter@example.com', 'Marko');
  const pet = await owner.agent.post('/api/pets').send(validPet);
  const application = await adopter.agent
    .post(`/api/pets/${pet.body._id}/applications`)
    .send({ message: 'We have a garden.' });

  if (accept) {
    await owner.agent
      .post(`/api/applications/${application.body._id}/accept`)
      .expect(200);
  }

  return {
    owner,
    adopter,
    petId: pet.body._id,
    applicationId: application.body._id,
  };
};

/** A second adoption between the same two users, through the API. */
const createAnotherAdoption = async ({ owner, adopter }: Adoption) => {
  const pet = await owner.agent
    .post('/api/pets')
    .send({ ...validPet, name: 'Luna' });
  const application = await adopter.agent
    .post(`/api/pets/${pet.body._id}/applications`)
    .send({ message: 'Luna too, please.' });

  await owner.agent
    .post(`/api/applications/${application.body._id}/accept`)
    .expect(200);

  return application.body._id as string;
};

const rate = (
  user: SignedInAgent | ReturnType<typeof request.agent>,
  applicationId: string,
  body: object = { score: 5, comment: 'Kind and well prepared.' },
) =>
  ('agent' in user ? user.agent : user)
    .post(`/api/applications/${applicationId}/rating`)
    .send(body);

/** A user without a password, so no Argon2id hashing is needed. */
const insertUser = async (name: string) =>
  (
    await UserModel.create({
      email: `${name.toLowerCase()}@example.com`,
      name,
      emailVerifiedAt: new Date(),
    })
  )._id;

/** Ratings written directly, for summaries and paging. */
const insertRatings = async (
  rateeId: string,
  scores: number[],
  startAt = Date.UTC(2026, 0, 1),
) => {
  const rater = await insertUser('Rater');

  await RatingModel.insertMany(
    scores.map((score, index) => ({
      application: new Types.ObjectId(),
      pet: new Types.ObjectId(),
      rater,
      ratee: rateeId,
      raterRole: 'owner',
      score,
      comment: `Rating ${index}`,
      createdAt: new Date(startAt + index * 60_000),
    })),
  );
};

// Several users are registered per test (Argon2id hashing).
describe('user ratings', { timeout: 30_000 }, () => {
  describe('POST /api/applications/:id/rating', () => {
    it('lets the owner rate the adopter and the adopter rate the owner', async () => {
      const { owner, adopter, petId, applicationId } = await createAdoption();

      const byOwner = await rate(owner, applicationId, {
        score: 4,
        comment: '  Asked all the right questions.  ',
      });
      const byAdopter = await rate(adopter, applicationId, { score: 5 });

      expect(byOwner.status).toBe(201);
      expect(byOwner.body).toEqual({
        _id: expect.any(String),
        score: 4,
        comment: 'Asked all the right questions.',
        raterRole: 'owner',
        rater: { _id: owner.userId, name: 'Ana' },
        createdAt: expect.any(String),
      });
      expect(byAdopter.status).toBe(201);
      expect(byAdopter.body).toMatchObject({
        score: 5,
        raterRole: 'adopter',
        rater: { _id: adopter.userId, name: 'Marko' },
      });
      expect(byAdopter.body).not.toHaveProperty('comment');

      const stored = await RatingModel.find().sort({ score: 1 }).lean();
      expect(
        stored.map(({ rater, ratee, pet, application }) => [
          rater.toString(),
          ratee.toString(),
          pet.toString(),
          application.toString(),
        ]),
      ).toEqual([
        [owner.userId, adopter.userId, petId, applicationId],
        [adopter.userId, owner.userId, petId, applicationId],
      ]);
    });

    it('requires a signed-in user with a confirmed email address', async () => {
      const { adopter, applicationId } = await createAdoption();

      const signedOut = await rate(request.agent(app), applicationId);
      await UserModel.updateOne(
        { _id: adopter.userId },
        { emailVerifiedAt: null },
      );
      const unverified = await rate(adopter, applicationId);

      expect(signedOut.status).toBe(401);
      expect(signedOut.body).toEqual({ code: 'UNAUTHENTICATED' });
      expect(unverified.status).toBe(403);
      expect(unverified.body).toEqual({ code: 'EMAIL_NOT_VERIFIED' });
      expect(await RatingModel.countDocuments()).toBe(0);
    });

    it("answers 404 to anyone but the application's two parties", async () => {
      const { applicationId } = await createAdoption();
      const stranger = await createSignedInAgent('stranger@example.com');

      const response = await rate(stranger, applicationId);
      const missing = await rate(stranger, missingId);
      const invalid = await rate(stranger, 'not-an-id');

      expect(response.status).toBe(404);
      expect(response.body).toEqual({ code: 'APPLICATION_NOT_FOUND' });
      expect(missing.body).toEqual({ code: 'APPLICATION_NOT_FOUND' });
      expect(invalid.status).toBe(400);
      expect(invalid.body).toEqual({ code: 'INVALID_APPLICATION_ID' });
      expect(await RatingModel.countDocuments()).toBe(0);
    });

    it.each(['pending', 'rejected', 'withdrawn'] as const)(
      'refuses a %s application for both parties',
      async (status) => {
        const { owner, adopter, applicationId } = await createAdoption({
          accept: false,
        });

        if (status === 'rejected') {
          await owner.agent
            .post(`/api/applications/${applicationId}/reject`)
            .send({ reason: 'Another family suits Milo better.' })
            .expect(200);
        } else if (status === 'withdrawn') {
          await adopter.agent
            .post(`/api/applications/${applicationId}/withdraw`)
            .expect(200);
        }

        for (const user of [owner, adopter]) {
          const response = await rate(user, applicationId);

          expect(response.status).toBe(409);
          expect(response.body).toEqual({ code: 'RATING_NOT_ALLOWED' });
        }
        expect(await RatingModel.countDocuments()).toBe(0);
      },
    );

    it('allows one rating per person and application', async () => {
      const { owner, applicationId } = await createAdoption();

      expect((await rate(owner, applicationId)).status).toBe(201);
      const again = await rate(owner, applicationId, { score: 1 });

      expect(again.status).toBe(409);
      expect(again.body).toEqual({ code: 'ALREADY_RATED' });
      expect(await RatingModel.find().lean()).toMatchObject([{ score: 5 }]);
    });

    it('accepts exactly one of two simultaneous submissions', async () => {
      const { owner, applicationId } = await createAdoption();

      const responses = await Promise.all([
        rate(owner, applicationId, { score: 4 }),
        rate(owner, applicationId, { score: 2 }),
      ]);

      expect(responses.map(({ status }) => status).sort()).toEqual([201, 409]);
      expect(responses.find(({ status }) => status === 409)?.body).toEqual({
        code: 'ALREADY_RATED',
      });
      expect(await RatingModel.countDocuments()).toBe(1);
    });

    it('rates each accepted application separately, even between the same users', async () => {
      const adoption = await createAdoption();
      const secondId = await createAnotherAdoption(adoption);

      expect(
        (await rate(adoption.adopter, adoption.applicationId)).status,
      ).toBe(201);
      expect((await rate(adoption.adopter, secondId)).status).toBe(201);
      expect(
        await RatingModel.countDocuments({ ratee: adoption.owner.userId }),
      ).toBe(2);
    });

    it.each([
      ['a score of 0', { score: 0 }],
      ['a score of 6', { score: 6 }],
      ['a fractional score', { score: 3.5 }],
      ['a score sent as text', { score: '4' }],
      ['no score', { comment: 'Lovely.' }],
      ['a null score', { score: null }],
      ['a comment over 500 characters', { score: 4, comment: 'a'.repeat(501) }],
      ['a comment that is not text', { score: 4, comment: 42 }],
    ])('refuses %s', async (_label, body) => {
      const { owner, applicationId } = await createAdoption();

      const response = await rate(owner, applicationId, body);

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('VALIDATION_FAILED');
      expect(await RatingModel.countDocuments()).toBe(0);
    });

    it('stores no comment for an empty or spaces-only one, and accepts 500 characters', async () => {
      const { owner, adopter, applicationId } = await createAdoption();

      const blank = await rate(owner, applicationId, {
        score: 3,
        comment: '   \n  ',
      });
      const longest = await rate(adopter, applicationId, {
        score: 4,
        comment: ` ${'b'.repeat(500)} `,
      });

      expect(blank.status).toBe(201);
      expect(blank.body).not.toHaveProperty('comment');
      expect(longest.status).toBe(201);
      expect(longest.body.comment).toHaveLength(500);

      const stored = await RatingModel.findById(blank.body._id).lean();
      expect(stored).not.toHaveProperty('comment');
    });

    it('ignores a rater, ratee, role or application sent in the body', async () => {
      const { owner, adopter, applicationId } = await createAdoption();
      const stranger = await createSignedInAgent('stranger@example.com');

      const response = await rate(owner, applicationId, {
        score: 5,
        rater: stranger.userId,
        ratee: stranger.userId,
        raterRole: 'adopter',
        application: missingId,
        pet: missingId,
        createdAt: '2020-01-01T00:00:00.000Z',
      });

      expect(response.status).toBe(201);
      const stored = await RatingModel.findById(response.body._id).lean();
      expect(stored?.rater.toString()).toBe(owner.userId);
      expect(stored?.ratee.toString()).toBe(adopter.userId);
      expect(stored?.raterRole).toBe('owner');
      expect(stored?.application.toString()).toBe(applicationId);
      expect(stored?.createdAt.getUTCFullYear()).not.toBe(2020);
    });

    it('still lets the other party rate a suspended user', async () => {
      const { owner, adopter, applicationId } = await createAdoption();
      await UserModel.updateOne(
        { _id: adopter.userId },
        { suspendedAt: new Date() },
      );

      expect((await rate(owner, applicationId)).status).toBe(201);
    });

    it('counts towards the shared limit for other changes, refused attempts included', async () => {
      const { owner, applicationId } = await createAdoption();
      // Accepting used one request of the owner's budget.
      const remaining = USER_WRITE_LIMITS.otherWrite.burst.limit - 1;

      for (let index = 0; index < remaining; index += 1) {
        const response = await rate(owner, applicationId);

        expect(response.status).toBe(index === 0 ? 201 : 409);
      }

      const limited = await rate(owner, applicationId);

      expect(limited.status).toBe(429);
      expect(limited.body).toEqual({ code: 'RATE_LIMITED' });
    });
  });

  describe('ratedByMe on the application lists', () => {
    it('is false until the user rated, and unaffected by the other party', async () => {
      const { owner, adopter, applicationId } = await createAdoption();
      const ratedByMe = async () => [
        (await owner.agent.get('/api/applications/received')).body.items[0]
          .ratedByMe,
        (await adopter.agent.get('/api/applications/mine')).body.items[0]
          .ratedByMe,
      ];

      expect(await ratedByMe()).toEqual([false, false]);

      await rate(adopter, applicationId).expect(201);
      expect(await ratedByMe()).toEqual([false, true]);

      await rate(owner, applicationId).expect(201);
      expect(await ratedByMe()).toEqual([true, true]);
    });

    it('is left out of applications that are not accepted', async () => {
      const { owner, adopter } = await createAdoption({ accept: false });

      const received = await owner.agent.get('/api/applications/received');
      const mine = await adopter.agent.get('/api/applications/mine');

      expect(received.body.items[0]).not.toHaveProperty('ratedByMe');
      expect(mine.body.items[0]).not.toHaveProperty('ratedByMe');
    });

    it('is part of the response to accepting', async () => {
      const { owner, applicationId } = await createAdoption({ accept: false });

      const accepted = await owner.agent.post(
        `/api/applications/${applicationId}/accept`,
      );

      expect(accepted.body).toMatchObject({
        status: 'accepted',
        ratedByMe: false,
      });
    });
  });

  describe('GET /api/users/:id (rating summary)', () => {
    it('has no average and a count of 0 without ratings', async () => {
      const { owner, adopter } = await createAdoption();

      const response = await owner.agent.get(`/api/users/${adopter.userId}`);

      expect(response.body.ratingSummary).toEqual({ average: null, count: 0 });
    });

    it.each([
      [[4, 5], 4.5],
      [[4, 4, 5], 4.3],
      [[5, 5, 4], 4.7],
      [[1], 1],
    ])('averages %j to %s', async (scores, average) => {
      const viewer = await createSignedInAgent('viewer@example.com');
      const ratee = await insertUser('Jelena');
      await insertRatings(ratee.toString(), scores);

      const response = await viewer.agent.get(`/api/users/${ratee}`);

      expect(response.body.ratingSummary).toEqual({
        average,
        count: scores.length,
      });
    });

    it('counts only the ratings the user received', async () => {
      const { owner, adopter, applicationId } = await createAdoption();
      await rate(owner, applicationId, { score: 2 }).expect(201);

      const ownerProfile = await adopter.agent.get(
        `/api/users/${owner.userId}`,
      );
      const adopterProfile = await owner.agent.get(
        `/api/users/${adopter.userId}`,
      );

      expect(ownerProfile.body.ratingSummary).toEqual({
        average: null,
        count: 0,
      });
      expect(adopterProfile.body.ratingSummary).toEqual({
        average: 2,
        count: 1,
      });
    });
  });

  describe('GET /api/users/:id/ratings', () => {
    it('lists the ratings newest first with names only, never emails or the pet', async () => {
      const { owner, adopter, applicationId } = await createAdoption();
      await rate(adopter, applicationId, {
        score: 5,
        comment: 'Answered every question.',
      }).expect(201);
      const viewer = await createSignedInAgent('viewer@example.com', 'Ivana');

      const response = await viewer.agent.get(
        `/api/users/${owner.userId}/ratings`,
      );

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        items: [
          {
            _id: expect.any(String),
            score: 5,
            comment: 'Answered every question.',
            raterRole: 'adopter',
            rater: { _id: adopter.userId, name: 'Marko' },
            createdAt: expect.any(String),
          },
        ],
        page: 1,
        pageSize: 10,
        totalItems: 1,
        totalPages: 1,
      });

      const raw = JSON.stringify(response.body);
      expect(raw).not.toContain('@example.com');
      expect(raw).not.toContain('Milo');
    });

    it('pages the ratings, newest first', async () => {
      const viewer = await createSignedInAgent('viewer@example.com');
      const ratee = (await insertUser('Jelena')).toString();
      await insertRatings(
        ratee,
        Array.from({ length: 12 }, () => 4),
      );

      const first = await viewer.agent.get(`/api/users/${ratee}/ratings`);
      const second = await viewer.agent.get(
        `/api/users/${ratee}/ratings?page=2`,
      );
      const small = await viewer.agent.get(
        `/api/users/${ratee}/ratings?pageSize=5&page=3`,
      );

      expect(first.body).toMatchObject({ totalItems: 12, totalPages: 2 });
      expect(first.body.items).toHaveLength(10);
      expect(first.body.items[0].comment).toBe('Rating 11');
      expect(
        second.body.items.map(({ comment }: { comment: string }) => comment),
      ).toEqual(['Rating 1', 'Rating 0']);
      expect(small.body).toMatchObject({ page: 3, pageSize: 5, totalPages: 3 });
      expect(small.body.items).toHaveLength(2);
    });

    it('returns an empty page for a user without ratings', async () => {
      const viewer = await createSignedInAgent('viewer@example.com');

      const response = await viewer.agent.get(
        `/api/users/${viewer.userId}/ratings`,
      );

      expect(response.body).toMatchObject({ items: [], totalItems: 0 });
    });

    it('requires sign-in and answers 404, 400 for unknown users and bad input', async () => {
      const viewer = await createSignedInAgent('viewer@example.com');

      const signedOut = await request(app).get(
        `/api/users/${viewer.userId}/ratings`,
      );
      const missing = await viewer.agent.get(`/api/users/${missingId}/ratings`);
      const invalid = await viewer.agent.get('/api/users/not-an-id/ratings');
      const badPage = await viewer.agent.get(
        `/api/users/${viewer.userId}/ratings?page=0`,
      );

      expect(signedOut.status).toBe(401);
      expect(missing.status).toBe(404);
      expect(missing.body).toEqual({ code: 'USER_NOT_FOUND' });
      expect(invalid.status).toBe(400);
      expect(invalid.body).toEqual({ code: 'INVALID_USER_ID' });
      expect(badPage.status).toBe(400);
      expect(badPage.body.code).toBe('VALIDATION_FAILED');
    });
  });

  describe('changing ratings', () => {
    it.each(['put', 'patch', 'delete'] as const)(
      'has no %s route',
      async (method) => {
        const { owner, applicationId } = await createAdoption();
        await rate(owner, applicationId, { score: 5 }).expect(201);

        const response = await owner.agent[method](
          `/api/applications/${applicationId}/rating`,
        ).send({ score: 1 });

        expect(response.status).toBe(404);
        expect(await RatingModel.find().lean()).toMatchObject([{ score: 5 }]);
      },
    );
  });

  it('keeps the pet with its ratings: an adopted pet still cannot be deleted', async () => {
    const { owner, petId, applicationId } = await createAdoption();
    await rate(owner, applicationId).expect(201);

    const response = await owner.agent.delete(`/api/pets/${petId}`);

    expect(response.status).toBe(409);
    expect(await PetModel.exists({ _id: petId })).not.toBeNull();
    expect(
      await ApplicationModel.exists({ _id: applicationId }),
    ).not.toBeNull();
  });
});
