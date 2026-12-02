import { Types } from 'mongoose';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { app } from '../../app';
import { env } from '../../core/config/env';
import { EmailDeliveryError, emailDriver, emailSender } from '../../core/email';
import { DAILY_EMAIL_LIMIT } from '../../core/email/daily-capped-email-sender';
import { USER_WRITE_LIMITS } from '../../core/middleware/rate-limit';
import { createUnverifiedAgent } from '../../test/auth-test-helpers';
import { sentEmails } from '../../test/email-capture';
import { captureLogs } from '../../test/log-capture';
import { UserModel } from '../users/user.model';
import { EmailVerificationTokenModel } from './email-verification-token.model';
import {
  generateVerificationToken,
  hashVerificationToken,
  issueVerificationToken,
} from './email-verification.service';

const CONFIRM = '/api/auth/email-verification/confirm';
const RESEND = '/api/auth/email-verification/resend';
const EMAIL = 'milo@example.com';
const HOUR_MS = 60 * 60 * 1000;

const tokenIn = (text: string): string => {
  const token = /#token=([A-Za-z0-9_-]{43})(?![A-Za-z0-9_-])/.exec(text)?.[1];

  if (!token) {
    throw new Error('No verification link in the email');
  }

  return token;
};

/** The token from the most recently sent email. */
const lastToken = (): string => tokenIn(sentEmails().at(-1)?.text ?? '');

const confirm = (token: unknown) => request(app).post(CONFIRM).send({ token });

const storedVerifiedAt = async (userId: string): Promise<unknown> =>
  (await UserModel.collection.findOne({ _id: new Types.ObjectId(userId) }))
    ?.emailVerifiedAt;

const expectRateLimited = (response: request.Response) => {
  expect(response.status).toBe(429);
  expect(response.body).toEqual({ code: 'RATE_LIMITED' });
  expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
};

/** Makes every email fail the way a provider rejection does. */
const failDelivery = () =>
  vi
    .spyOn(emailSender, 'send')
    .mockRejectedValue(
      new EmailDeliveryError('Brevo', 'rejected', 400, 'unauthorized'),
    );

beforeEach(async () => {
  // The indexes are part of what is tested here.
  await EmailVerificationTokenModel.init();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('verification tokens', () => {
  it('are 32 random bytes in base64url, different every time', () => {
    const tokens = Array.from({ length: 50 }, generateVerificationToken);

    for (const token of tokens) {
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    }

    expect(new Set(tokens).size).toBe(tokens.length);
  });

  it('are hashed with SHA-256', () => {
    // The published SHA-256 test vector for "abc".
    expect(hashVerificationToken('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('have unique and TTL indexes', async () => {
    const indexes = await EmailVerificationTokenModel.collection.indexes();

    expect(indexes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: { tokenHash: 1 }, unique: true }),
        expect.objectContaining({ key: { user: 1 }, unique: true }),
        expect.objectContaining({
          key: { expiresAt: 1 },
          expireAfterSeconds: 7 * 24 * 60 * 60,
        }),
      ]),
    );
  });
});

describe('POST /api/auth/register', () => {
  it('stores a hashed token for 24 hours and never the token itself', async () => {
    const before = Date.now();
    const { userId } = await createUnverifiedAgent(EMAIL);
    const after = Date.now();

    const token = lastToken();
    const stored = await EmailVerificationTokenModel.collection
      .find()
      .toArray();

    expect(stored).toHaveLength(1);
    expect(Object.keys(stored[0]).sort()).toEqual([
      '__v',
      '_id',
      'createdAt',
      'expiresAt',
      'tokenHash',
      'user',
    ]);
    expect(stored[0].user.toString()).toBe(userId);
    expect(stored[0].tokenHash).toBe(hashVerificationToken(token));
    expect(JSON.stringify(stored)).not.toContain(token);
    expect(stored[0].expiresAt.getTime()).toBeGreaterThanOrEqual(
      before + 24 * HOUR_MS,
    );
    expect(stored[0].expiresAt.getTime()).toBeLessThanOrEqual(
      after + 24 * HOUR_MS,
    );
  });

  it('emails a link with the token in the fragment and no user content', async () => {
    const name = 'Visit http://scam.example';
    await createUnverifiedAgent(EMAIL, name);

    expect(sentEmails()).toHaveLength(1);

    const [email] = sentEmails();
    const link = `${env.corsOrigin}/verify-email#token=${lastToken()}`;

    expect(email.to).toBe(EMAIL);
    expect(email.text).toContain(link);
    expect(email.html).toContain(`href="${link}"`);

    for (const part of [email.subject, email.text, email.html]) {
      expect(part).not.toContain('scam.example');
      expect(part).not.toContain(EMAIL);
      expect(part).not.toContain('?token');
    }

    expect(email.text).toContain('24 hours');
    expect(email.text).toContain('24 sata');
  });

  it('never puts the token in the response', async () => {
    const response = await request(app)
      .post('/api/auth/register')
      .send({ email: EMAIL, name: 'Milo', password: 'correct horse battery' });

    expect(JSON.stringify(response.body)).not.toContain(lastToken());
  });

  it.each([
    [
      'a provider rejection',
      new EmailDeliveryError('Brevo', 'rejected', 400, 'unauthorized'),
    ],
    ['an unexpected error', new Error(`smtp: ${EMAIL} #token=abc`)],
  ])('succeeds and signs in despite %s', async (_label, error) => {
    vi.spyOn(emailSender, 'send').mockRejectedValue(error);
    const logs = captureLogs();
    let signedIn;

    try {
      // Throws unless the registration answers 201.
      signedIn = await createUnverifiedAgent(EMAIL);
    } finally {
      logs.restore();
    }

    const me = await signedIn.agent.get('/api/auth/me');

    expect(me.status).toBe(200);
    expect(me.body.emailVerified).toBe(false);
    expect(logs.entries).toContainEqual(
      expect.objectContaining({
        level: 'error',
        msg: 'verification email not sent',
        userId: signedIn.userId,
      }),
    );
    expect(logs.text()).not.toContain(EMAIL);
    expect(logs.text()).not.toContain('token=');

    // Another email can be requested once delivery works again.
    vi.restoreAllMocks();
    expect((await signedIn.agent.post(RESEND)).status).toBe(204);
    expect((await confirm(lastToken())).status).toBe(204);
  });

  it('succeeds and signs in when the token cannot be stored', async () => {
    vi.spyOn(EmailVerificationTokenModel, 'create').mockRejectedValue(
      new Error('database trouble'),
    );
    const logs = captureLogs();
    let signedIn;

    try {
      signedIn = await createUnverifiedAgent(EMAIL);
    } finally {
      logs.restore();
    }

    expect((await signedIn.agent.get('/api/auth/me')).status).toBe(200);
    expect(sentEmails()).toEqual([]);
    expect(logs.entries).toContainEqual(
      expect.objectContaining({ msg: 'verification token not created' }),
    );
  });

  it('sends nothing when the registration is refused', async () => {
    await createUnverifiedAgent(EMAIL);

    const response = await request(app)
      .post('/api/auth/register')
      .send({ email: EMAIL, name: 'Milo', password: 'correct horse battery' });

    expect(response.status).toBe(409);
    expect(sentEmails()).toHaveLength(1);
  });
});

describe('POST /api/auth/email-verification/confirm', () => {
  it('confirms the address without a session, and starts none', async () => {
    const { agent, userId } = await createUnverifiedAgent(EMAIL);

    const response = await confirm(lastToken());

    expect(response.status).toBe(204);
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(await storedVerifiedAt(userId)).toBeInstanceOf(Date);
    expect(await EmailVerificationTokenModel.countDocuments()).toBe(0);
    // Visible to the user's own session on its next request.
    expect((await agent.get('/api/auth/me')).body.emailVerified).toBe(true);
  });

  it("changes only the token owner's account", async () => {
    const other = await createUnverifiedAgent('luna@example.com');
    const milo = await createUnverifiedAgent(EMAIL);

    await confirm(lastToken());

    expect(await storedVerifiedAt(milo.userId)).toBeInstanceOf(Date);
    expect(await storedVerifiedAt(other.userId)).toBeNull();
    expect(
      await EmailVerificationTokenModel.countDocuments({ user: other.userId }),
    ).toBe(1);
  });

  it('refuses a token that was already used', async () => {
    const { userId } = await createUnverifiedAgent(EMAIL);
    const token = lastToken();
    await confirm(token);
    const verifiedAt = await storedVerifiedAt(userId);

    const response = await confirm(token);

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ code: 'VERIFICATION_TOKEN_INVALID' });
    expect(await storedVerifiedAt(userId)).toEqual(verifiedAt);
  });

  it.each([
    ['unknown', 'A'.repeat(43)],
    ['empty', ''],
    ['too short', 'A'.repeat(42)],
    ['too long', 'A'.repeat(44)],
    ['not base64url', `${'A'.repeat(42)}+`],
    ['followed by a line break', `${'A'.repeat(43)}\n`],
    ['a stored hash', hashVerificationToken('abc')],
  ])('refuses a token that is %s', async (_label, token) => {
    const { userId } = await createUnverifiedAgent(EMAIL);

    const response = await confirm(token);

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ code: 'VERIFICATION_TOKEN_INVALID' });
    expect(await storedVerifiedAt(userId)).toBeNull();
  });

  it.each([undefined, null, 5, ['a'], { $gt: '' }])(
    'refuses a body whose token is %j',
    async (token) => {
      const response = await confirm(token);

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('VALIDATION_FAILED');
    },
  );

  it('refuses an expired token that cleanup has not removed yet', async () => {
    const { userId } = await createUnverifiedAgent(EMAIL);
    await EmailVerificationTokenModel.updateOne(
      { user: userId },
      { expiresAt: new Date(Date.now() - 1) },
    );

    const response = await confirm(lastToken());

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ code: 'VERIFICATION_TOKEN_EXPIRED' });
    expect(await storedVerifiedAt(userId)).toBeNull();
  });

  it('accepts a token until 24 hours have passed', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date() });
    const start = Date.now();
    await createUnverifiedAgent(EMAIL);
    const first = lastToken();
    await createUnverifiedAgent('luna@example.com');
    const second = lastToken();

    vi.setSystemTime(start + 24 * HOUR_MS - 1000);
    expect((await confirm(first)).status).toBe(204);

    vi.setSystemTime(start + 24 * HOUR_MS + 60_000);
    expect((await confirm(second)).body).toEqual({
      code: 'VERIFICATION_TOKEN_EXPIRED',
    });
  });

  it('lets exactly one of several simultaneous requests succeed', async () => {
    const { userId } = await createUnverifiedAgent(EMAIL);
    const token = lastToken();

    const responses = await Promise.all(
      Array.from({ length: 8 }, () => confirm(token)),
    );

    expect(responses.map(({ status }) => status).sort()).toEqual([
      204,
      ...Array<number>(7).fill(400),
    ]);
    expect(
      responses
        .filter(({ status }) => status === 400)
        .every(({ body }) => body.code === 'VERIFICATION_TOKEN_INVALID'),
    ).toBe(true);
    expect(await storedVerifiedAt(userId)).toBeInstanceOf(Date);
  });

  it('keeps the token usable when the confirmation fails halfway', async () => {
    const { userId } = await createUnverifiedAgent(EMAIL);
    const token = lastToken();
    vi.spyOn(UserModel, 'updateOne').mockImplementationOnce(() => {
      throw new Error('database trouble');
    });

    expect((await confirm(token)).status).toBe(500);
    expect(await storedVerifiedAt(userId)).toBeNull();

    // The deletion was rolled back with the rest of the transaction.
    expect((await confirm(token)).status).toBe(204);
  });

  it('keeps the date of an address that is already confirmed', async () => {
    const { userId } = await createUnverifiedAgent(EMAIL);
    const verifiedAt = new Date('2026-01-01T00:00:00.000Z');
    await UserModel.updateOne({ _id: userId }, { emailVerifiedAt: verifiedAt });

    expect((await confirm(lastToken())).status).toBe(204);
    expect(await storedVerifiedAt(userId)).toEqual(verifiedAt);
  });

  it('never adds the field to an account from before verification', async () => {
    const { userId } = await createUnverifiedAgent(EMAIL);
    await UserModel.collection.updateOne(
      { _id: new Types.ObjectId(userId) },
      { $unset: { emailVerifiedAt: '' } },
    );

    expect((await confirm(lastToken())).status).toBe(204);

    const stored = await UserModel.collection.findOne({
      _id: new Types.ObjectId(userId),
    });

    expect(stored).not.toHaveProperty('emailVerifiedAt');
  });

  it('refuses requests from another site', async () => {
    const response = await request(app)
      .post(CONFIRM)
      .set('Origin', 'https://evil.example')
      .send({ token: 'A'.repeat(43) });

    expect(response.status).toBe(403);
  });
});

describe('POST /api/auth/email-verification/resend', () => {
  it('requires a signed-in user', async () => {
    const response = await request(app).post(RESEND);

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ code: 'UNAUTHENTICATED' });
    expect(sentEmails()).toEqual([]);
  });

  it('refuses a suspended user', async () => {
    const { agent, userId } = await createUnverifiedAgent(EMAIL);
    await UserModel.updateOne({ _id: userId }, { suspendedAt: new Date() });

    expect((await agent.post(RESEND)).status).toBe(403);
    expect(sentEmails()).toHaveLength(1);
  });

  it('sends a new link and invalidates the previous one', async () => {
    const { agent, userId } = await createUnverifiedAgent(EMAIL);
    const oldToken = lastToken();

    const response = await agent.post(RESEND);
    const newToken = lastToken();

    expect(response.status).toBe(204);
    expect(sentEmails()).toHaveLength(2);
    expect(newToken).not.toBe(oldToken);
    expect((await confirm(oldToken)).body).toEqual({
      code: 'VERIFICATION_TOKEN_INVALID',
    });
    expect(await storedVerifiedAt(userId)).toBeNull();
    expect((await confirm(newToken)).status).toBe(204);
  });

  it("sends only to the signed-in user's own address", async () => {
    const { agent } = await createUnverifiedAgent(EMAIL);

    await agent
      .post(RESEND)
      .send({ email: 'victim@example.com', userId: 'someone' });

    expect(sentEmails().map(({ to }) => to)).toEqual([EMAIL, EMAIL]);
  });

  it.each([
    ['confirmed', { $set: { emailVerifiedAt: new Date() } }],
    ['from before verification', { $unset: { emailVerifiedAt: '' } }],
  ])('sends nothing to an account that is %s', async (_label, update) => {
    const { agent, userId } = await createUnverifiedAgent(EMAIL);
    await UserModel.collection.updateOne(
      { _id: new Types.ObjectId(userId) },
      update as object,
    );

    const response = await agent.post(RESEND);

    expect(response.status).toBe(409);
    expect(response.body).toEqual({ code: 'EMAIL_ALREADY_VERIFIED' });
    expect(sentEmails()).toHaveLength(1);
    expect((await agent.get('/api/auth/me')).body.emailVerified).toBe(true);
  });

  it('reports a delivery failure safely and allows a retry', async () => {
    const { agent, userId } = await createUnverifiedAgent(EMAIL);
    failDelivery();
    const logs = captureLogs();
    let response;

    try {
      response = await agent.post(RESEND);
    } finally {
      logs.restore();
    }

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ code: 'EMAIL_DELIVERY_FAILED' });
    expect(logs.entries).toContainEqual(
      expect.objectContaining({
        msg: 'verification email not sent',
        userId,
        failure: 'rejected',
        providerStatus: 400,
        providerCode: 'unauthorized',
      }),
    );
    expect(logs.text()).not.toContain(EMAIL);

    vi.restoreAllMocks();
    expect((await agent.post(RESEND)).status).toBe(204);
    expect((await confirm(lastToken())).status).toBe(204);
  });

  it('emails only after the token is committed', async () => {
    const { agent, userId } = await createUnverifiedAgent(EMAIL);
    let hashWhenSent: string | undefined;
    let tokenWhenSent = '';
    vi.spyOn(emailSender, 'send').mockImplementation(async ({ text }) => {
      tokenWhenSent = tokenIn(text);
      // Outside any transaction, so it only sees committed data.
      hashWhenSent = (
        await EmailVerificationTokenModel.findOne({ user: userId }).lean()
      )?.tokenHash;

      return { id: 'id' };
    });

    await agent.post(RESEND);

    expect(hashWhenSent).toBe(hashVerificationToken(tokenWhenSent));
  });

  it('leaves one valid token after simultaneous requests', async () => {
    const { agent, userId } = await createUnverifiedAgent(EMAIL);

    const responses = await Promise.all([
      agent.post(RESEND),
      agent.post(RESEND),
      agent.post(RESEND),
    ]);

    expect(responses.map(({ status }) => status)).toEqual([204, 204, 204]);
    expect(await EmailVerificationTokenModel.countDocuments()).toBe(1);

    const results = [];

    for (const { text } of sentEmails()) {
      results.push((await confirm(tokenIn(text))).status);
    }

    expect(results.sort()).toEqual([204, 400, 400, 400]);
    expect(await storedVerifiedAt(userId)).toBeInstanceOf(Date);
  });

  // Without a token to delete, the transactions share no token document: only
  // the user lock and the unique index keep them apart.
  it.each([
    ['replacing a token', false],
    ['without an earlier token', true],
  ])(
    'leaves one token when many are issued at once, %s',
    async (_label, clear) => {
      const { userId } = await createUnverifiedAgent(EMAIL);

      if (clear) {
        await EmailVerificationTokenModel.deleteMany({});
      }

      const issued = await Promise.all(
        Array.from({ length: 10 }, () => issueVerificationToken(userId)),
      );
      const stored = await EmailVerificationTokenModel.find().lean();

      expect(stored).toHaveLength(1);
      expect(
        issued.filter(
          (result) =>
            result &&
            hashVerificationToken(result.token) === stored[0].tokenHash,
        ),
      ).toHaveLength(1);
    },
  );

  it('never leaves a token for a user who confirms at the same time', async () => {
    const { agent, userId } = await createUnverifiedAgent(EMAIL);

    const [confirmed, resent] = await Promise.all([
      confirm(lastToken()),
      agent.post(RESEND),
    ]);

    // Either order is fine; a mix isn't.
    if (confirmed.status === 204) {
      expect(resent.status).toBe(409);
      expect(await storedVerifiedAt(userId)).toBeInstanceOf(Date);
      expect(await EmailVerificationTokenModel.countDocuments()).toBe(0);
    } else {
      expect(confirmed.body).toEqual({ code: 'VERIFICATION_TOKEN_INVALID' });
      expect(resent.status).toBe(204);
      expect(await storedVerifiedAt(userId)).toBeNull();
      expect(await EmailVerificationTokenModel.countDocuments()).toBe(1);
    }
  });
});

describe('rate limits', { timeout: 30_000 }, () => {
  const { burst, sustained } = USER_WRITE_LIMITS.verificationResend;

  it('allows 3 resends in 15 minutes and 10 a day per user', async () => {
    expect([burst, sustained]).toEqual([
      { limit: 3, windowMs: 15 * 60 * 1000 },
      { limit: 10, windowMs: 24 * HOUR_MS },
    ]);

    vi.useFakeTimers({ toFake: ['Date'], now: new Date() });
    const { agent } = await createUnverifiedAgent(EMAIL);
    const other = await createUnverifiedAgent('luna@example.com');

    for (let sent = 0; sent < sustained.limit; sent += 1) {
      if (sent > 0 && sent % burst.limit === 0) {
        expectRateLimited(await agent.post(RESEND));
        vi.setSystemTime(Date.now() + burst.windowMs + 1000);
      }

      // Refused requests count for the burst only: they never reach the
      // daily limiter.
      expect((await agent.post(RESEND)).status).toBe(204);
    }

    vi.setSystemTime(Date.now() + burst.windowMs + 1000);
    expectRateLimited(await agent.post(RESEND));
    // Per user, not per address.
    expect((await other.agent.post(RESEND)).status).toBe(204);

    vi.setSystemTime(Date.now() + sustained.windowMs);
    expect((await agent.post(RESEND)).status).toBe(204);
  });

  it('allows 20 confirmations in 15 minutes, apart from sign-in', async () => {
    await createUnverifiedAgent(EMAIL);
    const token = lastToken();

    for (let attempt = 0; attempt < 20; attempt += 1) {
      expect((await confirm('A'.repeat(43))).status).toBe(400);
    }

    expectRateLimited(await confirm(token));

    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: EMAIL, password: 'correct horse battery' });

    expect(login.status).toBe(200);
  });

  it('allows 20 new accounts a day per address, without limiting sign-in', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date() });
    const start = Date.now();
    const register = (index: number, password = 'correct horse battery') =>
      request(app)
        .post('/api/auth/register')
        .send({ email: `user-${index}@example.com`, name: 'User', password });
    const nextWindow = () => vi.setSystemTime(Date.now() + 16 * 60 * 1000);

    for (let index = 0; index < 10; index += 1) {
      expect((await register(index)).status).toBe(201);
    }

    nextWindow();

    // Refused registrations create no account and don't count.
    for (let index = 0; index < 10; index += 1) {
      expect((await register(index, 'short')).status).toBe(400);
    }

    for (let index = 10; index < 20; index += 1) {
      expect((await register(index)).status).toBe(201);
    }

    nextWindow();
    expectRateLimited(await register(20));
    expect(sentEmails()).toHaveLength(20);

    const login = await request(app).post('/api/auth/login').send({
      email: 'user-0@example.com',
      password: 'correct horse battery',
    });

    expect(login.status).toBe(200);

    vi.setSystemTime(start + 24 * HOUR_MS + 1000);
    expect((await register(20)).status).toBe(201);
  });

  it('stops sending at the daily cap, without failing registration', async () => {
    // A day no other test uses, so the count starts and stays apart.
    vi.useFakeTimers({
      toFake: ['Date'],
      now: new Date('2030-01-01T00:00:00Z'),
    });
    const driverSend = vi
      .spyOn(emailDriver, 'send')
      .mockResolvedValue({ id: 'id' });

    for (let sent = 0; sent < DAILY_EMAIL_LIMIT; sent += 1) {
      await emailSender.send({ to: EMAIL, subject: '', text: '', html: '' });
    }

    expect(DAILY_EMAIL_LIMIT).toBe(250);

    const { agent } = await createUnverifiedAgent(EMAIL);
    const response = await agent.post(RESEND);

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ code: 'EMAIL_DELIVERY_FAILED' });
    expect(driverSend).toHaveBeenCalledTimes(DAILY_EMAIL_LIMIT);

    vi.setSystemTime(new Date('2030-01-02T00:00:00Z'));
    expect((await agent.post(RESEND)).status).toBe(204);
  });
});

describe('logs', () => {
  it('contain no tokens, hashes, links, addresses or email contents', async () => {
    const logs = captureLogs();
    const tokens: string[] = [];

    try {
      const { agent } = await createUnverifiedAgent(EMAIL, 'Milo Secretname');
      tokens.push(lastToken());
      await agent.post(RESEND);
      tokens.push(lastToken());
      await confirm(tokens[0]);
      await confirm(`${tokens[1]}x`);
      await confirm(tokens[1]);
      await confirm(tokens[1]);
      await agent.post(RESEND);
      // Invalid JSON, which the body parser reports with part of the input.
      await request(app)
        .post(CONFIRM)
        .set('Content-Type', 'application/json')
        .send(`{"token":"${tokens[1]}`);
    } finally {
      logs.restore();
    }

    expect(
      logs.entries.filter(({ msg }) => msg === 'verification email sent'),
    ).toHaveLength(2);

    for (const secret of [
      ...tokens,
      ...tokens.map(hashVerificationToken),
      EMAIL,
      'Secretname',
      '/verify-email',
      'Confirm your email address',
    ]) {
      expect(logs.text()).not.toContain(secret);
    }
  });
});
