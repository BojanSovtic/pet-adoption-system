import { UNANSWERED_MESSAGES_LIMIT } from '@pet-adoption/models';

import {
  createSignedInAgent,
  type SignedInAgent,
} from '../../test/auth-test-helpers';
import { NotificationModel } from '../notifications/notification.model';
import { MessageModel } from './conversation.model';
import { countUnansweredMessages } from './conversation.service';

const LIMIT_REACHED = { code: 'UNANSWERED_MESSAGES_LIMIT' };

const createPet = async ({ agent }: SignedInAgent, name: string) =>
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

const contact = (user: SignedInAgent, petId: string, body = 'Hello') =>
  user.agent.post(`/api/pets/${petId}/conversations`).send({ body });

const reply = (user: SignedInAgent, conversationId: string, body = 'Hi') =>
  user.agent
    .post(`/api/conversations/${conversationId}/messages`)
    .send({ body });

/**
 * An owner with three pets and an adopter who has used up the limit: three
 * unanswered messages about Milo, two about Rex. Bella is still free.
 */
const setUpAtLimit = async () => {
  const owner = await createSignedInAgent('owner@example.com', 'Ana');
  const adopter = await createSignedInAgent('adopter@example.com', 'Marko');
  const milo = await createPet(owner, 'Milo');
  const rex = await createPet(owner, 'Rex');
  const bella = await createPet(owner, 'Bella');

  const first = await contact(adopter, milo);
  const miloChat: string = first.body._id;
  const sent = [
    first,
    await reply(adopter, miloChat),
    await reply(adopter, miloChat),
  ];
  const second = await contact(adopter, rex);
  const rexChat: string = second.body._id;
  sent.push(second, await reply(adopter, rexChat));

  expect(sent.map((response) => response.status)).toEqual([
    201, 201, 201, 201, 201,
  ]);
  expect(await countUnansweredMessages(adopter.userId)).toBe(
    UNANSWERED_MESSAGES_LIMIT,
  );

  return { owner, adopter, milo, rex, bella, miloChat, rexChat };
};

// Several users are registered per test (Argon2id hashing).
describe('unanswered-message limit', { timeout: 30_000 }, () => {
  it('counts across conversations and refuses the sixth message', async () => {
    const { adopter, bella, rexChat } = await setUpAtLimit();
    const messages = await MessageModel.countDocuments();
    const notifications = await NotificationModel.find().lean();

    const followUp = await reply(adopter, rexChat);
    const newConversation = await contact(adopter, bella);

    expect(followUp.status).toBe(409);
    expect(followUp.body).toEqual(LIMIT_REACHED);
    expect(newConversation.status).toBe(409);
    expect(newConversation.body).toEqual(LIMIT_REACHED);
    // Nothing was stored, and nobody was notified.
    expect(await MessageModel.countDocuments()).toBe(messages);
    expect(await NotificationModel.find().lean()).toEqual(notifications);
  });

  it('frees the answered conversation’s messages when the other person replies', async () => {
    const { owner, adopter, bella, miloChat } = await setUpAtLimit();

    expect((await reply(owner, miloChat, 'Yes, he is.')).status).toBe(201);

    // Only Rex's two messages still wait.
    expect(await countUnansweredMessages(adopter.userId)).toBe(2);
    expect((await contact(adopter, bella)).status).toBe(201);
    expect((await reply(adopter, miloChat)).status).toBe(201);
    expect((await reply(adopter, miloChat)).status).toBe(201);
    expect((await reply(adopter, miloChat)).status).toBe(409);
  });

  it('always lets a user answer someone who wrote last', async () => {
    const { adopter } = await setUpAtLimit();
    // The adopter also lists a pet, and someone asks about it.
    const visitor = await createSignedInAgent('visitor@example.com', 'Luka');
    const ownPet = await createPet(adopter, 'Toby');
    const question = await contact(visitor, ownPet, 'Is Toby available?');

    const answer = await reply(adopter, question.body._id, 'Yes!');
    const followUp = await reply(adopter, question.body._id, 'Any news?');

    expect(answer.status).toBe(201);
    // Writing again before the visitor answers is limited again.
    expect(followUp.status).toBe(409);
  });

  it("doesn't count other users' messages", async () => {
    const { owner, adopter, milo } = await setUpAtLimit();
    const other = await createSignedInAgent('other@example.com', 'Jelena');

    // The owner answers freely, and another adopter has their own count.
    expect(await countUnansweredMessages(owner.userId)).toBe(0);
    for (let index = 0; index < UNANSWERED_MESSAGES_LIMIT; index += 1) {
      const response =
        index === 0
          ? await contact(other, milo)
          : await contact(other, milo, `Message ${index}`);
      expect(response.status).toBe(index === 0 ? 201 : 200);
    }
    expect(await countUnansweredMessages(other.userId)).toBe(
      UNANSWERED_MESSAGES_LIMIT,
    );
    expect(await countUnansweredMessages(adopter.userId)).toBe(
      UNANSWERED_MESSAGES_LIMIT,
    );
  });

  it('stops counting a conversation once its pet is deleted', async () => {
    const { owner, adopter, bella, milo } = await setUpAtLimit();

    expect((await owner.agent.delete(`/api/pets/${milo}`)).status).toBe(204);

    expect(await countUnansweredMessages(adopter.userId)).toBe(2);
    expect((await contact(adopter, bella)).status).toBe(201);
  });

  it("can't be passed with concurrent requests", async () => {
    const { owner, adopter, bella, miloChat, rexChat } = await setUpAtLimit();
    // Answering Milo leaves two unanswered messages (Rex): room for three.
    await reply(owner, miloChat, 'Yes.');
    expect((await reply(adopter, miloChat)).status).toBe(201);
    expect((await reply(adopter, rexChat)).status).toBe(201);
    // Four now: exactly one more fits. Each request below writes to a
    // different conversation, so only the limit's lock serializes them.
    const responses = await Promise.all([
      reply(adopter, miloChat),
      reply(adopter, rexChat),
      contact(adopter, bella),
    ]);

    expect(responses.map((response) => response.status).sort()).toEqual([
      201, 409, 409,
    ]);
    expect(await countUnansweredMessages(adopter.userId)).toBe(
      UNANSWERED_MESSAGES_LIMIT,
    );
  });
});
