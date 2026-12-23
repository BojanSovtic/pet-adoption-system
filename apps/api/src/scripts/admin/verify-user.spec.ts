import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';

import { AdminAuditModel } from '../../features/admin/admin-audit.model';
import { verifyAuditChain } from '../../features/admin/admin-audit.service';
import { verifyUserEmail } from '../../features/admin/user-email.service';
import { EmailVerificationTokenModel } from '../../features/auth/email-verification-token.model';
import { UserModel } from '../../features/users/user.model';
import { createUnverifiedAgent } from '../../test/auth-test-helpers';
import { sentEmails } from '../../test/email-capture';
import { parseVerifyUserArgs, runVerifyUser } from './verify-user';

const EMAIL = 'ana@demo.example.com';
const PET = {
  name: 'Milo',
  species: 'dog',
  location: { country: 'RS', locality: 'Beograd' },
  handover: ['meet'],
  age: 3,
  description: 'A friendly dog.',
};

/** The stored documents a run of the command could change. */
const snapshot = async () => ({
  users: await UserModel.collection.find().sort({ _id: 1 }).toArray(),
  tokens: await EmailVerificationTokenModel.collection.find().toArray(),
  audit: await AdminAuditModel.collection.find().toArray(),
});

const setEmailVerifiedAt = (userId: string, update: object) =>
  UserModel.collection.updateOne({ _id: new Types.ObjectId(userId) }, update);

describe('parseVerifyUserArgs', () => {
  it('is a dry run by default and normalizes the address', () => {
    expect(parseVerifyUserArgs([' Ana@Demo.Example.com '])).toEqual({
      email: EMAIL,
      apply: false,
    });
    expect(parseVerifyUserArgs([EMAIL, '--yes'])).toEqual({
      email: EMAIL,
      apply: true,
    });
    expect(parseVerifyUserArgs(['--yes', EMAIL]).apply).toBe(true);
  });

  it.each([[[]], [['--yes']], [[EMAIL, 'marko@demo.example.com', '--yes']]])(
    'rejects %j with the usage: exactly one address',
    (args) => {
      expect(() => parseVerifyUserArgs(args)).toThrow('Usage:');
    },
  );

  it.each(['ana', '*', 'ana@', '@example.com', 'a b@example.com', '{}'])(
    'rejects %j, which is not an address',
    (value) => {
      expect(() => parseVerifyUserArgs([value, '--yes'])).toThrow(
        'is not an email address',
      );
    },
  );

  it.each(['--force', '-y', '--yes=true', '--all'])(
    'rejects the unknown option %s instead of ignoring it',
    (option) => {
      expect(() => parseVerifyUserArgs([EMAIL, option])).toThrow(
        `Unknown option ${option}`,
      );
    },
  );
});

describe('runVerifyUser', () => {
  it('only explains the change in a dry run', async () => {
    await createUnverifiedAgent(EMAIL, 'Ana Petrović');
    const before = await snapshot();

    const output = await runVerifyUser({ email: EMAIL, apply: false });

    expect(output).toContain(`The address of ${EMAIL} is not confirmed`);
    expect(output).toContain('Run again with --yes');
    expect(await snapshot()).toEqual(before);
  });

  it('confirms the account, which may act on its next request', async () => {
    const { agent, userId } = await createUnverifiedAgent(EMAIL);
    expect((await agent.post('/api/pets').send(PET)).status).toBe(403);

    const output = await runVerifyUser({ email: EMAIL, apply: true });

    expect(output).toContain(`Done: the address of ${EMAIL} is confirmed`);
    expect(
      (await UserModel.findById(userId).lean())?.emailVerifiedAt,
    ).toBeInstanceOf(Date);
    expect((await agent.get('/api/auth/me')).body.emailVerified).toBe(true);
    expect((await agent.post('/api/pets').send(PET)).status).toBe(201);
  });

  it('records the change in the audit log, without personal data', async () => {
    const { userId } = await createUnverifiedAgent(EMAIL, 'Ana Petrović');

    await runVerifyUser({ email: EMAIL, apply: true });

    const entries = await AdminAuditModel.find().lean();

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      action: 'user.email.verified',
      outcome: 'succeeded',
      source: 'cli',
      metadata: {},
    });
    expect(entries[0].targetUser?.toString()).toBe(userId);
    expect(entries[0].actor).toBeUndefined();
    expect(JSON.stringify(entries)).not.toMatch(/ana@|Petrović/);
    expect(await verifyAuditChain()).toMatchObject({ ok: true, entries: 1 });
  });

  it('invalidates the emailed link', async () => {
    const { agent } = await createUnverifiedAgent(EMAIL);
    const token = /#token=([\w-]+)/.exec(sentEmails()[0].text)?.[1];

    await runVerifyUser({ email: EMAIL, apply: true });

    expect(await EmailVerificationTokenModel.countDocuments()).toBe(0);
    expect(
      (await agent.post('/api/auth/email-verification/confirm').send({ token }))
        .body,
    ).toEqual({ code: 'VERIFICATION_TOKEN_INVALID' });
  });

  it('changes only the named account, and nothing but its confirmation', async () => {
    const { userId } = await createUnverifiedAgent(EMAIL);
    // Addresses a careless pattern match would also hit.
    await createUnverifiedAgent('xana@demo.example.com');
    await createUnverifiedAgent('ana@demo.example.com.org');
    const before = await snapshot();

    await runVerifyUser({ email: EMAIL, apply: true });

    const after = await snapshot();
    const others = ({ users }: typeof before) =>
      users.filter(({ _id }) => _id.toString() !== userId);
    const target = ({ users }: typeof before) => {
      const { emailVerifiedAt, updatedAt, ...rest } = users.filter(
        ({ _id }) => _id.toString() === userId,
      )[0];

      expect(updatedAt).toBeInstanceOf(Date);

      return { rest, confirmed: emailVerifiedAt !== null };
    };

    expect(others(after)).toEqual(others(before));
    expect(target(after).rest).toEqual(target(before).rest);
    expect([target(before).confirmed, target(after).confirmed]).toEqual([
      false,
      true,
    ]);
    expect(after.tokens).toHaveLength(2);
  });

  it.each([true, false])(
    'refuses an address nobody registered (apply: %s)',
    async (apply) => {
      await createUnverifiedAgent('marko@demo.example.com');
      const before = await snapshot();

      await expect(runVerifyUser({ email: EMAIL, apply })).rejects.toThrow(
        `No user with the email ${EMAIL}`,
      );
      expect(await snapshot()).toEqual(before);
    },
  );

  it.each([
    ['confirmed', { $set: { emailVerifiedAt: new Date('2026-01-01') } }],
    ['from before verification', { $unset: { emailVerifiedAt: '' } }],
  ])('does nothing to an account that is %s', async (_label, update) => {
    const { userId } = await createUnverifiedAgent(EMAIL);
    await setEmailVerifiedAt(userId, update);
    const before = await snapshot();

    const output = await runVerifyUser({ email: EMAIL, apply: true });

    expect(output).toContain('Nothing to do');
    expect(await snapshot()).toEqual(before);
  });

  it('prints nothing about the account but the typed address', async () => {
    const { userId } = await createUnverifiedAgent(EMAIL, 'Ana Petrović');
    const outputs = [
      await runVerifyUser({ email: EMAIL, apply: false }),
      await runVerifyUser({ email: EMAIL, apply: true }),
      await runVerifyUser({ email: EMAIL, apply: true }),
    ];

    for (const output of outputs) {
      expect(output).not.toContain('Petrović');
      expect(output).not.toContain(userId);
      expect(output).not.toMatch(/argon2|token=/);
    }
  });
});

describe('verifyUserEmail', () => {
  it('records one change when run twice at the same time', async () => {
    const { userId } = await createUnverifiedAgent(EMAIL);

    const results = await Promise.all([
      verifyUserEmail({ targetId: userId, source: 'cli' }),
      verifyUserEmail({ targetId: userId, source: 'cli' }),
    ]);

    expect(results.sort()).toEqual([false, true]);
    expect(await AdminAuditModel.countDocuments()).toBe(1);
  });

  it('refuses an account that no longer exists', async () => {
    await expect(
      verifyUserEmail({
        targetId: new Types.ObjectId().toString(),
        source: 'cli',
      }),
    ).rejects.toThrow('USER_NOT_FOUND');
  });
});
