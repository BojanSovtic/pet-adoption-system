import request from 'supertest';

import { app } from '../app';
import { UserModel } from '../features/users/user.model';

export type SignedInAgent = {
  /** Keeps the session cookie between requests, like a browser. */
  agent: ReturnType<typeof request.agent>;
  userId: string;
};

/**
 * Registers a user (which signs them in) and returns a cookie-keeping agent.
 * The user's email address is not confirmed, as after a real registration.
 */
export const createUnverifiedAgent = async (
  email = 'owner@example.com',
  name = 'Test User',
): Promise<SignedInAgent> => {
  const agent = request.agent(app);
  const response = await agent.post('/api/auth/register').send({
    email,
    name,
    password: 'correct horse battery',
  });

  if (response.status !== 201) {
    throw new Error(`Test registration failed with ${response.status}`);
  }

  return { agent, userId: response.body._id };
};

/**
 * A signed-in user with a confirmed email address, who may use every action
 * open to ordinary users. Confirmed directly in the database; the real
 * confirmation is tested in email-verification.spec.ts.
 */
export const createSignedInAgent = async (
  email?: string,
  name?: string,
): Promise<SignedInAgent> => {
  const signedIn = await createUnverifiedAgent(email, name);

  await UserModel.updateOne(
    { _id: signedIn.userId },
    { emailVerifiedAt: new Date() },
  );

  return signedIn;
};
