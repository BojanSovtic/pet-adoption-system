import { describe, expect, it } from 'vitest';
import type { User } from '@pet-adoption/models';

import { QA_MONGODB_URI } from '../qa/qa-config';
import {
  assertLocalDevDatabase,
  needsVerification,
  operatorInstructions,
  verifyCommandEnv,
} from './seed-verification';

const DEV_URI = 'mongodb://localhost:27018/pet-adoption?directConnection=true';
const PROD_URI =
  'mongodb+srv://operator:s3cret@cluster.example.net/pet-adoption';

describe('needsVerification', () => {
  it.each([
    [false, true],
    [true, false],
    // An API from before email confirmation.
    [undefined, false],
  ])('emailVerified %s → %s', (emailVerified, expected) => {
    expect(needsVerification({ emailVerified } as User)).toBe(expected);
  });
});

describe('assertLocalDevDatabase', () => {
  it.each([
    DEV_URI,
    'mongodb://127.0.0.1:27017/pet-adoption',
    'mongodb://[::1]:27017/pet-adoption',
  ])('accepts %s', (uri) => {
    expect(() => assertLocalDevDatabase(uri)).not.toThrow();
  });

  it.each([
    PROD_URI,
    'mongodb://cluster.example.net:27017/pet-adoption',
    'mongodb+srv://localhost/pet-adoption',
    // A host that only starts like a local one, or hides in the credentials.
    'mongodb://localhost.example.net/pet-adoption',
    'mongodb://localhost:27018@cluster.example.net/pet-adoption',
    'mongodb://localhost:27018,cluster.example.net:27017/pet-adoption',
    // Other databases on this computer.
    'mongodb://localhost:27019/pet-adoption-qa',
    'mongodb://localhost:27018/',
    'mongodb://localhost:27018',
    'not a uri',
    '',
  ])('refuses %j', (uri) => {
    expect(() => assertLocalDevDatabase(uri)).toThrow(
      "dev:seed doesn't confirm accounts there",
    );
  });

  it('never repeats the URI, which contains a password', () => {
    expect(() => assertLocalDevDatabase(PROD_URI)).not.toThrow(/s3cret/);
    expect(() => assertLocalDevDatabase(PROD_URI)).not.toThrow(/cluster/);
  });
});

describe('verifyCommandEnv', () => {
  it('uses the development database for dev', () => {
    expect(verifyCommandEnv('dev', { MONGODB_URI: DEV_URI, A: 'b' })).toEqual({
      MONGODB_URI: DEV_URI,
      A: 'b',
    });
  });

  it.each([PROD_URI, QA_MONGODB_URI, undefined])(
    'refuses dev with %j',
    (uri) => {
      expect(() => verifyCommandEnv('dev', { MONGODB_URI: uri })).toThrow();
    },
  );

  it('always uses the QA database for qa, without an audit key', () => {
    expect(
      verifyCommandEnv('qa', {
        MONGODB_URI: PROD_URI,
        AUDIT_HMAC_KEY: 'a key from the terminal or apps/api/.env',
      }),
    ).toEqual({ MONGODB_URI: QA_MONGODB_URI, AUDIT_HMAC_KEY: '' });
  });
});

describe('operatorInstructions', () => {
  it('lists one command per account', () => {
    const text = operatorInstructions(['ana@x.org', 'marko@x.org']);

    expect(text).toContain('2 demo account(s)');
    expect(text).toContain('first without --yes');
    expect(text.match(/pnpm users:verify \S+ --yes/g)).toEqual([
      'pnpm users:verify ana@x.org --yes',
      'pnpm users:verify marko@x.org --yes',
    ]);
  });
});
