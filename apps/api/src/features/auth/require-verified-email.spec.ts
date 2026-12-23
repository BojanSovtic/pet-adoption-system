import type { Request, Response, Router } from 'express';
import { Types } from 'mongoose';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

import { app } from '../../app';
import { USER_WRITE_LIMITS } from '../../core/middleware/rate-limit';
import {
  createSignedInAgent,
  createUnverifiedAgent,
  type SignedInAgent,
} from '../../test/auth-test-helpers';
import { sentEmails } from '../../test/email-capture';
import { createTestImage } from '../../test/image-fixtures';
import { adminRouter } from '../admin/admin.routes';
import { ApplicationModel } from '../applications/application.model';
import { applicationRouter } from '../applications/application.routes';
import {
  ConversationModel,
  MessageModel,
} from '../conversations/conversation.model';
import { conversationRouter } from '../conversations/conversation.routes';
import { notificationRouter } from '../notifications/notification.routes';
import { PetModel } from '../pets/pet.model';
import { petRouter } from '../pets/pet.routes';
import { ratingRouter } from '../ratings/rating.routes';
import { ReportModel } from '../reports/report.model';
import { reportRouter } from '../reports/report.routes';
import { UserModel } from '../users/user.model';
import { authRouter } from './auth.routes';
import { userRouter } from '../users/user.routes';
import { requireAuth, requireVerifiedEmail } from './require-auth';

const PET = {
  name: 'Milo',
  species: 'dog',
  location: { country: 'RS', locality: 'Beograd', localityKey: 'beograd' },
  handover: ['meet'],
  age: 3,
  description: 'A friendly dog.',
} as const;
const NOT_VERIFIED = { code: 'EMAIL_NOT_VERIFIED' };

/** Writes past Mongoose; `legacy` is an account from before the field existed. */
const setEmail = (
  { userId }: SignedInAgent,
  state: 'unverified' | 'verified' | 'legacy',
) =>
  UserModel.collection.updateOne(
    { _id: new Types.ObjectId(userId) },
    state === 'legacy'
      ? { $unset: { emailVerifiedAt: '' } }
      : {
          $set: { emailVerifiedAt: state === 'verified' ? new Date() : null },
        },
  );

/**
 * An owner with one pet, and an adopter who has already applied for it and
 * written to the owner. Both are verified at first.
 */
const setUp = async () => {
  const owner = await createSignedInAgent('owner@example.com', 'Ana');
  const adopter = await createSignedInAgent('adopter@example.com', 'Marko');
  const pet = await owner.agent.post('/api/pets').send(PET);
  const petId: string = pet.body._id;
  const application = await adopter.agent
    .post(`/api/pets/${petId}/applications`)
    .send({ message: 'We have a garden.' });
  const conversation = await adopter.agent
    .post(`/api/pets/${petId}/conversations`)
    .send({ body: 'Is Milo still available?' });
  const { _id: conversationId } = (
    await adopter.agent.get('/api/conversations')
  ).body.items[0];

  expect([pet.status, application.status, conversation.status]).toEqual([
    201, 201, 201,
  ]);

  return {
    owner,
    adopter,
    petId,
    applicationId: application.body._id as string,
    conversationId: conversationId as string,
  };
};

type Scenario = Awaited<ReturnType<typeof setUp>>;

/** A second pet of the owner, which the adopter has no contact about yet. */
const insertOtherPet = async (owner: SignedInAgent): Promise<string> =>
  (
    await PetModel.create({
      ...PET,
      handover: [...PET.handover],
      name: 'Luna',
      owner: owner.userId,
    })
  )._id.toString();

const counts = () =>
  Promise.all([
    PetModel.countDocuments(),
    ApplicationModel.countDocuments(),
    ConversationModel.countDocuments(),
    MessageModel.countDocuments(),
    ReportModel.countDocuments(),
  ]);

type Action = {
  label: string;
  /** Sends the request as `by`; `otherPetId` belongs to the scenario's owner. */
  send: (
    by: SignedInAgent['agent'],
    scenario: Scenario,
    otherPetId: string,
  ) => request.Test;
};

const RESTRICTED: Action[] = [
  {
    label: 'create a listing',
    send: (by) => by.post('/api/pets').send(PET),
  },
  {
    label: 'apply for a pet',
    send: (by, scenario, otherPetId) =>
      by.post(`/api/pets/${otherPetId}/applications`).send({ message: 'Hi' }),
  },
  {
    label: 'start a conversation',
    send: (by, scenario, otherPetId) =>
      by.post(`/api/pets/${otherPetId}/conversations`).send({ body: 'Hi' }),
  },
  {
    label: 'continue a conversation through the pet',
    send: (by, { petId }) =>
      by.post(`/api/pets/${petId}/conversations`).send({ body: 'Hi again' }),
  },
  {
    label: 'reply in a conversation',
    send: (by, { conversationId }) =>
      by
        .post(`/api/conversations/${conversationId}/messages`)
        .send({ body: 'Hi again' }),
  },
  {
    label: 'report a listing',
    send: (by, scenario, otherPetId) =>
      by.post(`/api/pets/${otherPetId}/reports`).send({ reason: 'spam' }),
  },
  {
    label: 'report a member',
    send: (by, { owner }) =>
      by.post(`/api/users/${owner.userId}/reports`).send({ reason: 'spam' }),
  },
];

describe.each(RESTRICTED)('trying to $label', ({ send }) => {
  it('is refused for an unverified user and changes nothing', async () => {
    const scenario = await setUp();
    const otherPetId = await insertOtherPet(scenario.owner);
    await setEmail(scenario.adopter, 'unverified');
    const before = await counts();

    const response = await send(scenario.adopter.agent, scenario, otherPetId);

    expect(response.status).toBe(403);
    expect(response.body).toEqual(NOT_VERIFIED);
    expect(await counts()).toEqual(before);
    // Refused, not signed out (unlike a suspension).
    expect((await scenario.adopter.agent.get('/api/auth/me')).status).toBe(200);
  });

  it.each(['verified', 'legacy'] as const)(
    'works for a %s user',
    async (state) => {
      const scenario = await setUp();
      const otherPetId = await insertOtherPet(scenario.owner);
      await setEmail(scenario.adopter, state);

      const response = await send(scenario.adopter.agent, scenario, otherPetId);

      expect([200, 201]).toContain(response.status);
    },
  );

  it('works on the first request after confirming, with the same session', async () => {
    const scenario = await setUp();
    const otherPetId = await insertOtherPet(scenario.owner);
    await setEmail(scenario.adopter, 'unverified');
    const refused = await send(scenario.adopter.agent, scenario, otherPetId);
    await setEmail(scenario.adopter, 'verified');

    const response = await send(scenario.adopter.agent, scenario, otherPetId);

    expect(refused.status).toBe(403);
    expect([200, 201]).toContain(response.status);
  });

  it('still needs a signed-in user first', async () => {
    const scenario = await setUp();
    const otherPetId = await insertOtherPet(scenario.owner);

    const response = await send(request.agent(app), scenario, otherPetId);

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ code: 'UNAUTHENTICATED' });
  });

  it('reports a suspension, not the missing confirmation', async () => {
    const scenario = await setUp();
    const otherPetId = await insertOtherPet(scenario.owner);
    await setEmail(scenario.adopter, 'unverified');
    await UserModel.updateOne(
      { _id: scenario.adopter.userId },
      { suspendedAt: new Date() },
    );

    const response = await send(scenario.adopter.agent, scenario, otherPetId);

    expect(response.status).toBe(403);
    expect(response.body).toEqual({ code: 'ACCOUNT_SUSPENDED' });
    // The suspension ended the session, as before.
    expect((await scenario.adopter.agent.get('/api/auth/me')).status).toBe(401);
  });

  it('has no exemption for admins', async () => {
    const scenario = await setUp();
    const otherPetId = await insertOtherPet(scenario.owner);
    await setEmail(scenario.adopter, 'unverified');
    await UserModel.updateOne(
      { _id: scenario.adopter.userId },
      { role: 'admin' },
    );

    const response = await send(scenario.adopter.agent, scenario, otherPetId);

    expect(response.body).toEqual(NOT_VERIFIED);
  });
});

describe('a newly registered user', () => {
  it('is restricted until they use the emailed link', async () => {
    const { agent } = await createUnverifiedAgent('new@example.com');
    const create = () => agent.post('/api/pets').send(PET);

    expect((await create()).body).toEqual(NOT_VERIFIED);

    const token = /#token=([\w-]+)/.exec(sentEmails()[0].text)?.[1];
    // From another browser: without the session.
    await request(app)
      .post('/api/auth/email-verification/confirm')
      .send({ token })
      .expect(204);

    expect((await create()).status).toBe(201);
  });

  it("can't claim to be verified in the request", async () => {
    const { agent } = await createUnverifiedAgent('new@example.com');

    const response = await agent
      .post('/api/pets?emailVerified=true')
      .set('X-Email-Verified', 'true')
      .send({ ...PET, emailVerified: true, emailVerifiedAt: new Date() });

    expect(response.body).toEqual(NOT_VERIFIED);
  });

  it('gets the same answer whatever the body or the pet', async () => {
    const { agent } = await createUnverifiedAgent('new@example.com');
    const missing = new Types.ObjectId();

    for (const response of [
      await agent.post('/api/pets').send({}),
      await agent.post('/api/pets/').send(PET),
      await agent.post('/API/Pets').send(PET),
      await agent.post(`/api/pets/${missing}/applications`).send({}),
      await agent.post('/api/pets/not-an-id/conversations').send({}),
      await agent.post(`/api/conversations/${missing}/messages`).send({}),
    ]) {
      expect(response.status).toBe(403);
      expect(response.body).toEqual(NOT_VERIFIED);
    }
  });

  it('uses up the rate limit with refused attempts', async () => {
    const { agent } = await createUnverifiedAgent('new@example.com');

    for (let i = 0; i < USER_WRITE_LIMITS.petCreate.burst.limit; i += 1) {
      expect((await agent.post('/api/pets').send(PET)).status).toBe(403);
    }

    expect((await agent.post('/api/pets').send(PET)).status).toBe(429);
  });
});

describe('what an unverified user can still do', () => {
  it('browse, sign out and sign in', async () => {
    const { petId } = await setUp();
    const { agent } = await createUnverifiedAgent('new@example.com');

    expect((await agent.get('/api/pets')).body.items).toHaveLength(1);
    expect((await agent.get(`/api/pets/${petId}`)).status).toBe(200);
    expect((await agent.post('/api/auth/logout')).status).toBe(204);

    const signIn = await agent.post('/api/auth/login').send({
      email: 'new@example.com',
      password: 'correct horse battery',
    });

    expect(signIn.status).toBe(200);
    expect((await agent.get('/api/auth/me')).body.emailVerified).toBe(false);
  });

  it('view profiles, and ask for another email', async () => {
    const { owner } = await setUp();
    const { agent, userId } = await createUnverifiedAgent('new@example.com');

    for (const path of [
      `/api/users/${userId}`,
      `/api/users/${owner.userId}`,
      `/api/users/${owner.userId}/pets`,
      `/api/users/${owner.userId}/ratings`,
      '/api/pets/mine',
    ]) {
      expect((await agent.get(path)).status).toBe(200);
    }

    const resend = await agent.post('/api/auth/email-verification/resend');

    expect(resend.status).toBe(204);
  });

  it('view their applications and conversations, as either side', async () => {
    const { owner, adopter, conversationId } = await setUp();
    await setEmail(owner, 'unverified');
    await setEmail(adopter, 'unverified');

    const mine = await adopter.agent.get('/api/applications/mine');
    const received = await owner.agent.get('/api/applications/received');

    expect(mine.body.items).toHaveLength(1);
    expect(received.body.items).toHaveLength(1);

    for (const { agent } of [owner, adopter]) {
      const list = await agent.get('/api/conversations');
      const messages = await agent.get(
        `/api/conversations/${conversationId}/messages`,
      );

      expect(list.body.items).toHaveLength(1);
      expect(messages.status).toBe(200);
      expect(
        (await agent.get(`/api/conversations/${conversationId}`)).status,
      ).toBe(200);
    }
  });

  it('withdraw an application', async () => {
    const { adopter, applicationId } = await setUp();
    await setEmail(adopter, 'unverified');

    const response = await adopter.agent.post(
      `/api/applications/${applicationId}/withdraw`,
    );

    expect(response.status).toBe(200);
  });

  it.each([
    ['accept', {}],
    ['reject', { reason: 'Another family was faster.' }],
  ])('%s an application for their pet', async (action, body) => {
    const { owner, applicationId } = await setUp();
    await setEmail(owner, 'unverified');

    const response = await owner.agent
      .post(`/api/applications/${applicationId}/${action}`)
      .send(body);

    expect(response.status).toBe(200);
  });

  it('manage the listings they already have, photos included', async () => {
    const owner = await createSignedInAgent('owner@example.com');
    const pet = await owner.agent.post('/api/pets').send(PET);
    const url = `/api/pets/${pet.body._id}`;
    await setEmail(owner, 'unverified');

    const updated = await owner.agent.put(url).send({ ...PET, age: 4 });
    const image = await createTestImage('jpeg');
    const photos = await owner.agent
      .post(`${url}/images`)
      .attach('images', image, 'a.jpg')
      .attach('images', image, 'b.jpg');
    const [, second] = photos.body.images;

    expect(updated.status).toBe(200);
    expect(photos.body.images).toHaveLength(2);
    expect(
      (await owner.agent.post(`${url}/images/${second._id}/main`)).status,
    ).toBe(200);
    expect(
      (await owner.agent.delete(`${url}/images/${second._id}`)).status,
    ).toBe(200);
    expect((await owner.agent.delete(url)).status).toBe(204);
  });

  it('use the admin area, if they are an admin', async () => {
    const admin = await createUnverifiedAgent('admin@example.com');
    await UserModel.updateOne({ _id: admin.userId }, { role: 'admin' });

    expect((await admin.agent.get('/api/admin/stats')).status).toBe(200);
  });
});

describe('the other rules stay in place', () => {
  it('for verified users: ownership, participants and workflow', async () => {
    const { owner, adopter, petId, applicationId, conversationId } =
      await setUp();
    const stranger = await createSignedInAgent('stranger@example.com');
    const code = async (test: request.Test) => {
      const { status, body } = await test;

      return [status, body.code];
    };

    expect(
      await code(
        owner.agent.post(`/api/pets/${petId}/applications`).send({
          message: 'Hi',
        }),
      ),
    ).toEqual([403, 'CANNOT_APPLY_TO_OWN_PET']);
    expect(
      await code(
        owner.agent.post(`/api/pets/${petId}/conversations`).send({
          body: 'Hi',
        }),
      ),
    ).toEqual([403, 'CANNOT_MESSAGE_OWN_PET']);
    expect(
      await code(
        adopter.agent.post(`/api/pets/${petId}/applications`).send({
          message: 'Hi',
        }),
      ),
    ).toEqual([409, 'ALREADY_APPLIED']);
    expect(
      await code(
        stranger.agent
          .post(`/api/conversations/${conversationId}/messages`)
          .send({ body: 'Hi' }),
      ),
    ).toEqual([404, 'CONVERSATION_NOT_FOUND']);
    expect(
      await code(stranger.agent.put(`/api/pets/${petId}`).send(PET)),
    ).toEqual([403, 'NOT_PET_OWNER']);
    expect(
      (await stranger.agent.post(`/api/applications/${applicationId}/accept`))
        .status,
    ).toBe(404);
    expect((await stranger.agent.get('/api/admin/stats')).body).toEqual({
      code: 'ADMIN_REQUIRED',
    });
  });

  it("for unverified users: the open actions don't reach other users' data", async () => {
    const { petId, applicationId, conversationId } = await setUp();
    const { agent } = await createUnverifiedAgent('new@example.com');

    for (const response of [
      await agent.put(`/api/pets/${petId}`).send(PET),
      await agent.delete(`/api/pets/${petId}`),
      await agent.post(`/api/applications/${applicationId}/accept`),
      await agent.post(`/api/applications/${applicationId}/withdraw`),
      await agent.get(`/api/conversations/${conversationId}`),
      await agent.get('/api/admin/stats'),
    ]) {
      expect([403, 404]).toContain(response.status);
      expect(response.body.code).not.toBe('EMAIL_NOT_VERIFIED');
    }
  });
});

describe('requireVerifiedEmail', () => {
  const run = (auth: unknown) => {
    const next = vi.fn();
    requireVerifiedEmail(
      {} as Request,
      { locals: { auth } } as unknown as Response,
      next,
    );

    return next.mock.calls[0][0];
  };

  it('fails as a server error without requireAuth, never open', () => {
    const error = run(undefined);

    expect(error).toBeInstanceOf(Error);
    expect(error).not.toHaveProperty('statusCode');
  });

  it('refuses anything but a confirmed address', () => {
    expect(run({ emailVerified: true })).toBeUndefined();
    expect(run({ emailVerified: false }).code).toBe('EMAIL_NOT_VERIFIED');
    expect(run({}).code).toBe('EMAIL_NOT_VERIFIED');
  });

  it('adds no database read', async () => {
    const { agent } = await createUnverifiedAgent('new@example.com');
    const findById = vi.spyOn(UserModel, 'findById');

    try {
      await agent.post('/api/pets').send(PET).expect(403);

      expect(findById).toHaveBeenCalledTimes(1);
    } finally {
      findById.mockRestore();
    }
  });
});

describe('route inventory', () => {
  const routers: Array<[string, Router]> = [
    ['/pets', petRouter],
    ['', applicationRouter],
    ['', conversationRouter],
    ['/users', userRouter],
    ['/admin', adminRouter],
    ['/notifications', notificationRouter],
    ['', ratingRouter],
    ['', reportRouter],
  ];

  /** Every route that isn't a GET, with its middleware in order. */
  const writeRoutes = routers.flatMap(([prefix, router]) =>
    router.stack.flatMap(({ route }) =>
      (route?.stack ?? []).length === 0 || !route
        ? []
        : [...new Set(route.stack.map(({ method }) => method))]
            .filter((method) => method !== 'get')
            .map((method) => ({
              name: `${method.toUpperCase()} ${prefix}${route.path}`,
              handlers: route.stack.map(({ handle }) => handle),
            })),
    ),
  );

  // A new write route must be added to one of these two lists: decide
  // whether it publishes a listing or contacts another user.
  const restricted = [
    'POST /applications/:id/rating',
    'POST /conversations/:id/messages',
    'POST /pets/',
    'POST /pets/:id/reports',
    'POST /pets/:petId/applications',
    'POST /pets/:petId/conversations',
    'POST /users/:id/reports',
  ];
  const open = [
    'DELETE /pets/:id',
    'DELETE /pets/:id/image',
    'DELETE /pets/:id/images/:imageId',
    'POST /admin/pets/:id/hide',
    'POST /admin/pets/:id/restore',
    'POST /admin/reports/:id/dismiss',
    'POST /admin/reports/:id/resolve',
    'POST /admin/users/:id/reinstate',
    'POST /admin/users/:id/suspend',
    'POST /applications/:id/accept',
    'POST /applications/:id/reject',
    'POST /applications/:id/withdraw',
    'POST /notifications/:id/read',
    'POST /notifications/read-all',
    'POST /pets/:id/images',
    'POST /pets/:id/images/:imageId/main',
    'PUT /admin/users/:id/role',
    'PUT /pets/:id',
    'PUT /pets/:id/image',
  ];

  it('covers every router the app mounts', () => {
    const mounted = (
      app as unknown as {
        _router: { stack: { name: string; handle: Router }[] };
      }
    )._router.stack
      .filter(({ name }) => name === 'router')
      .map(({ handle }) => handle);

    // Signing in and confirming an address are open by definition.
    expect(new Set(mounted)).toEqual(
      new Set([authRouter, ...routers.map(([, router]) => router)]),
    );
    expect(mounted).toHaveLength(routers.length + 1);
  });

  it('restricts exactly the listed routes', () => {
    const isRestricted = ({ handlers }: (typeof writeRoutes)[number]) =>
      handlers.includes(requireVerifiedEmail as (typeof handlers)[number]);
    const names = (routes: typeof writeRoutes) =>
      routes.map(({ name }) => name).sort();

    expect(names(writeRoutes.filter(isRestricted))).toEqual(restricted);
    expect(names(writeRoutes.filter((route) => !isRestricted(route)))).toEqual(
      open,
    );
  });

  it('checks the session before the confirmation', () => {
    for (const { name, handlers } of writeRoutes) {
      if (restricted.includes(name)) {
        expect(handlers[0]).toBe(requireAuth);
        expect(
          handlers.indexOf(requireVerifiedEmail as (typeof handlers)[number]),
        ).toBeGreaterThan(0);
      }
    }
  });
});
