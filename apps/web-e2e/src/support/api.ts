import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, type APIRequestContext } from '@playwright/test';

import { E2E_API_URL, E2E_OUTBOX_DIR } from './config';

// There is no seed data: each test creates its own users and pets through
// the real API, with unique names, so tests are independent of each other
// and of the order they run in.

export type TestUser = { name: string; email: string; password: string };

export type TestPet = { _id: string; name: string };

export const uniqueId = (): string => randomUUID().slice(0, 8);

export const makeUser = (label: string): TestUser => {
  const id = uniqueId();

  return {
    name: `${label} ${id}`,
    email: `${label.toLowerCase()}-${id}@example.com`,
    password: 'correct horse battery',
  };
};

/** The token from the newest confirmation email the API wrote for `email`. */
const readVerificationToken = async (email: string): Promise<string> => {
  // File names start with the time. Files still being written end in .tmp.
  const files = (await readdir(E2E_OUTBOX_DIR))
    .filter((name) => name.endsWith('.json'))
    .sort()
    .reverse();

  for (const file of files) {
    const message: { to: string; text: string } = JSON.parse(
      await readFile(path.join(E2E_OUTBOX_DIR, file), 'utf8'),
    );
    const token = /#token=([\w-]+)/.exec(message.text)?.[1];

    if (message.to === email && token) {
      return token;
    }
  }

  throw new Error(`No confirmation email for ${email}`);
};

/**
 * Registers a user, which also signs them in, without confirming the email
 * address: they can browse but not post, apply, message or report.
 */
export const registerUnverifiedUser = async (
  request: APIRequestContext,
  user: TestUser,
): Promise<void> => {
  const response = await request.post(`${E2E_API_URL}/auth/register`, {
    data: user,
  });

  expect(response.status(), 'register').toBe(201);
};

/** Confirms the signed-in user's address with the newest emailed link. */
export const confirmEmail = async (
  request: APIRequestContext,
  email: string,
): Promise<void> => {
  const confirmation = await request.post(
    `${E2E_API_URL}/auth/email-verification/confirm`,
    { data: { token: await readVerificationToken(email) } },
  );

  expect(confirmation.status(), 'confirm email').toBe(204);
};

/**
 * Registers a user, which also signs them in, and confirms their email
 * address with the emailed link, so they may post pets, apply and message.
 * With `page.request` the session cookie lands in the browser context, so the
 * page is signed in too.
 */
export const registerUser = async (
  request: APIRequestContext,
  user: TestUser,
): Promise<void> => {
  await registerUnverifiedUser(request, user);
  // The API writes the email before it answers the registration.
  await confirmEmail(request, user.email);
};

/** The id of the signed-in user of `request`. */
export const currentUserId = async (
  request: APIRequestContext,
): Promise<string> => {
  const response = await request.get(`${E2E_API_URL}/auth/me`);

  expect(response.status(), 'current user').toBe(200);

  return (await response.json())._id;
};

/** Creates a pet as the signed-in user of `request`. */
export const createPet = async (
  request: APIRequestContext,
  pet: {
    name: string;
    species?: string;
    age?: number;
    location?: { country: string; locality: string };
    handover?: string[];
    compatibility?: Record<string, string>;
  },
): Promise<TestPet> => {
  const response = await request.post(`${E2E_API_URL}/pets`, {
    data: {
      species: 'dog',
      age: 3,
      description: 'Friendly and house-trained.',
      location: { country: 'RS', locality: 'Beograd' },
      handover: ['meet'],
      ...pet,
    },
  });

  expect(response.status(), 'create pet').toBe(201);

  return response.json();
};

/** Submits an adoption application as the signed-in user of `request`. */
export const applyForPet = async (
  request: APIRequestContext,
  petId: string,
  message: string,
): Promise<void> => {
  const response = await request.post(
    `${E2E_API_URL}/pets/${petId}/applications`,
    { data: { message } },
  );

  expect(response.status(), 'apply').toBe(201);
};
