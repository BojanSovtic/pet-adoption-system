import type { ClientSession, QueryFilter, Types } from 'mongoose';
import {
  CONVERSATION_MESSAGES_PAGE_SIZE,
  UNANSWERED_MESSAGES_LIMIT,
  type Conversation,
  type ConversationMessage,
  type ConversationMessagesPage,
  type Paginated,
} from '@pet-adoption/models';

import { withTransaction } from '../../core/config/database';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../core/errors/app-error';
import {
  markConversationRead,
  notifyMessage,
} from '../notifications/notification.service';
import type { PetRecord } from '../pets/pet.model';
import { lockPet } from '../pets/pet.service';
import { lockUser } from '../users/user.service';
import { storage } from '../../core/storage';
import {
  ConversationModel,
  LAST_MESSAGE_PREVIEW_LENGTH,
  MessageModel,
  type ConversationRecord,
  type MessageRecord,
} from './conversation.model';
import type { ParsedConversationListQuery } from './conversation.schema';

type PopulatedPet = Pick<
  PetRecord,
  'name' | 'species' | 'status' | 'images'
> & {
  _id: Types.ObjectId;
};
type PopulatedUser = { _id: Types.ObjectId; name: string };
type PopulatedConversation = Omit<
  ConversationRecord,
  'pet' | 'petOwner' | 'adopter'
> & {
  _id: Types.ObjectId;
  pet: PopulatedPet;
  petOwner: PopulatedUser;
  adopter: PopulatedUser;
};

// Only what the conversation view shows: never emails or account data.
const PET_SUMMARY_FIELDS = 'name species status images';
const PARTICIPANT_FIELDS = 'name';

// Newest activity first; `_id` breaks ties so paging is stable.
const LATEST_ACTIVITY_FIRST = { 'lastMessage.createdAt': -1, _id: -1 } as const;

/**
 * Only the two participants ever match. Every read and write in this file is
 * scoped by it, so a guessed or foreign conversation id finds nothing (404).
 */
const participantFilter = (
  userId: string,
): QueryFilter<ConversationRecord> => ({
  $or: [{ adopter: userId }, { petOwner: userId }],
});

const toPreview = (body: string): string =>
  body.length > LAST_MESSAGE_PREVIEW_LENGTH
    ? `${body.slice(0, LAST_MESSAGE_PREVIEW_LENGTH - 1)}…`
    : body;

const toMessageView =
  (userId: string) =>
  (
    message: Pick<MessageRecord, 'body' | 'sender' | 'createdAt'> & {
      _id: Types.ObjectId;
    },
  ): ConversationMessage => ({
    _id: message._id.toString(),
    body: message.body,
    fromMe: message.sender.equals(userId),
    createdAt: message.createdAt.toISOString(),
  });

const toConversationView =
  (userId: string) =>
  (conversation: PopulatedConversation): Conversation => {
    const role = conversation.petOwner._id.equals(userId) ? 'owner' : 'adopter';
    const other =
      role === 'owner' ? conversation.adopter : conversation.petOwner;
    const { pet, lastMessage } = conversation;
    const mainImage = pet.images?.[0];

    return {
      _id: conversation._id.toString(),
      pet: {
        _id: pet._id.toString(),
        name: pet.name,
        species: pet.species,
        status: pet.status,
        imageUrl: mainImage ? storage.publicUrl(mainImage.key) : null,
      },
      role,
      otherParticipant: { _id: other._id.toString(), name: other.name },
      lastMessage: {
        body: lastMessage.body,
        fromMe: lastMessage.sender.equals(userId),
        createdAt: lastMessage.createdAt.toISOString(),
      },
      createdAt: conversation.createdAt.toISOString(),
      updatedAt: conversation.updatedAt.toISOString(),
    };
  };

// Conversations are deleted together with their pet (see `deleteOwnedPet`),
// and accounts can't be deleted, so the populated documents always exist.
const findConversationViews = async (
  userId: string,
  filter: QueryFilter<ConversationRecord>,
  { page, pageSize }: { page: number; pageSize: number },
): Promise<Conversation[]> => {
  const conversations = await ConversationModel.find({
    ...filter,
    ...participantFilter(userId),
  })
    .sort(LATEST_ACTIVITY_FIRST)
    .skip((page - 1) * pageSize)
    .limit(pageSize)
    .populate<{ pet: PopulatedPet }>('pet', PET_SUMMARY_FIELDS)
    .populate<{ petOwner: PopulatedUser }>('petOwner', PARTICIPANT_FIELDS)
    .populate<{ adopter: PopulatedUser }>('adopter', PARTICIPANT_FIELDS)
    .lean<PopulatedConversation[]>();

  return conversations.map(toConversationView(userId));
};

/** The user's conversations (either side), newest activity first. */
export const listConversations = async (
  userId: string,
  { pet, ...paging }: ParsedConversationListQuery,
): Promise<Paginated<Conversation>> => {
  const filter: QueryFilter<ConversationRecord> = pet ? { pet } : {};

  const [items, totalItems] = await Promise.all([
    findConversationViews(userId, filter, paging),
    ConversationModel.countDocuments({
      ...filter,
      ...participantFilter(userId),
    }),
  ]);

  return {
    items,
    page: paging.page,
    pageSize: paging.pageSize,
    totalItems,
    totalPages: Math.ceil(totalItems / paging.pageSize),
  };
};

/** One conversation, or `null` if it doesn't exist or the user isn't in it. */
export const getConversationView = async (
  conversationId: string,
  userId: string,
): Promise<Conversation | null> => {
  const [view] = await findConversationViews(
    userId,
    { _id: conversationId },
    { page: 1, pageSize: 1 },
  );

  return view ?? null;
};

/**
 * One page of messages, oldest first: the newest page, or the page before the
 * message `before`. `null` if the user isn't a participant.
 */
export const listMessages = async (
  conversationId: string,
  userId: string,
  before?: string,
): Promise<ConversationMessagesPage | null> => {
  const isParticipant = await ConversationModel.exists({
    _id: conversationId,
    ...participantFilter(userId),
  });

  if (!isParticipant) {
    return null;
  }

  // Scoped by conversation, so a cursor from another conversation can't
  // reveal anything.
  const filter: QueryFilter<MessageRecord> = { conversation: conversationId };

  if (before) {
    filter._id = { $lt: before };
  }

  // One extra tells whether older messages exist.
  const messages = await MessageModel.find(filter)
    .sort({ _id: -1 })
    .limit(CONVERSATION_MESSAGES_PAGE_SIZE + 1)
    .lean();

  return {
    items: messages
      .slice(0, CONVERSATION_MESSAGES_PAGE_SIZE)
      .reverse()
      .map(toMessageView(userId)),
    hasOlder: messages.length > CONVERSATION_MESSAGES_PAGE_SIZE,
  };
};

/**
 * The user's messages still waiting for a reply, across their conversations:
 * in each conversation, those sent after the other person's newest message.
 * Counting stops at the limit. Deleted conversations (deleted with their
 * pet) and their messages no longer count.
 */
export const countUnansweredMessages = async (
  userId: string,
  session: ClientSession | null = null,
): Promise<number> => {
  // Only a conversation the user wrote last can hold unanswered messages, and
  // each such conversation holds at least one, so the first LIMIT of them
  // are enough to decide.
  const conversations = await ConversationModel.find(
    { ...participantFilter(userId), 'lastMessage.sender': userId },
    '_id',
  )
    .limit(UNANSWERED_MESSAGES_LIMIT)
    .session(session)
    .lean();
  let count = 0;

  for (const { _id: conversation } of conversations) {
    const lastReply = await MessageModel.findOne(
      { conversation, sender: { $ne: userId } },
      '_id',
    )
      .sort({ _id: -1 })
      .session(session)
      .lean();

    count += await MessageModel.countDocuments({
      conversation,
      sender: userId,
      ...(lastReply ? { _id: { $gt: lastReply._id } } : {}),
    }).session(session);

    if (count >= UNANSWERED_MESSAGES_LIMIT) {
      break;
    }
  }

  return count;
};

/**
 * Refuses a message that would wait for a reply when the sender already has
 * UNANSWERED_MESSAGES_LIMIT of those. Answering someone who wrote last is
 * always allowed, so nobody is kept from replying.
 *
 * Called inside the send transaction. Locking the sender first makes
 * concurrent sends by the same user conflict: the retried one counts again
 * and sees the other's message, so parallel requests can't pass the limit.
 */
const enforceUnansweredLimit = async (
  session: ClientSession,
  senderId: string,
  previousSender: Types.ObjectId | undefined,
): Promise<void> => {
  const isAnswer = previousSender && !previousSender.equals(senderId);

  if (isAnswer) {
    return;
  }

  await lockUser(session, senderId);

  if (
    (await countUnansweredMessages(senderId, session)) >=
    UNANSWERED_MESSAGES_LIMIT
  ) {
    throw new ConflictError('UNANSWERED_MESSAGES_LIMIT');
  }
};

/**
 * Sends a message about a pet to its owner, starting the conversation or
 * continuing the existing one. In one transaction that starts by locking the
 * pet, so it can't race with deleting or hiding the pet. Rules match
 * applications: hidden or missing pet → 404, own pet → 403, adopted pet → 409
 * for a new conversation (an existing one continues). The unanswered-message
 * limit applies (409), and the owner is notified.
 */
export const sendMessageAboutPet = async (
  petId: string,
  senderId: string,
  body: string,
): Promise<{ conversationId: string; created: boolean }> =>
  withTransaction(async (session) => {
    const pet = await lockPet(session, petId);

    if (!pet || pet.hiddenAt) {
      throw new NotFoundError('PET_NOT_FOUND');
    }

    if (pet.owner?.equals(senderId)) {
      throw new ForbiddenError('CANNOT_MESSAGE_OWN_PET');
    }

    const createdAt = new Date();
    const lastMessage = { body: toPreview(body), sender: senderId, createdAt };

    const existing = await ConversationModel.findOneAndUpdate(
      { pet: pet._id, adopter: senderId },
      { $set: { lastMessage } },
      { session },
    ).lean();
    let conversationId = existing?._id;
    let petOwner = existing?.petOwner;

    if (!conversationId) {
      // Pets created before ownership existed have nobody to contact.
      if (!pet.owner || pet.status === 'adopted') {
        throw new ConflictError('PET_NOT_AVAILABLE');
      }
    }

    // `existing` is the conversation as it was before this message.
    await enforceUnansweredLimit(
      session,
      senderId,
      existing?.lastMessage.sender,
    );

    if (!conversationId || !petOwner) {
      const [conversation] = await ConversationModel.create(
        [{ pet: pet._id, petOwner: pet.owner, adopter: senderId, lastMessage }],
        { session },
      );
      conversationId = conversation._id;
      petOwner = conversation.petOwner;
    }

    await MessageModel.create(
      [{ conversation: conversationId, sender: senderId, body, createdAt }],
      { session },
    );
    await markConversationRead(session, senderId, conversationId);
    await notifyMessage(session, {
      recipient: petOwner,
      actor: senderId,
      pet: pet._id,
      conversation: conversationId,
      createdAt,
    });

    return { conversationId: conversationId.toString(), created: !existing };
  });

/**
 * Replies in an existing conversation. The first write updates the
 * conversation, scoped to its participants: it is both the access check and
 * a lock, so concurrent replies and pet deletion are serialized.
 */
export const sendReply = async (
  conversationId: string,
  senderId: string,
  body: string,
): Promise<ConversationMessage> =>
  withTransaction(async (session) => {
    const createdAt = new Date();

    const conversation = await ConversationModel.findOneAndUpdate(
      { _id: conversationId, ...participantFilter(senderId) },
      {
        $set: {
          lastMessage: { body: toPreview(body), sender: senderId, createdAt },
        },
      },
      { session },
    ).lean();

    if (!conversation) {
      throw new NotFoundError('CONVERSATION_NOT_FOUND');
    }

    // `conversation` is as it was before this message.
    await enforceUnansweredLimit(
      session,
      senderId,
      conversation.lastMessage.sender,
    );

    const [message] = await MessageModel.create(
      [{ conversation: conversation._id, sender: senderId, body, createdAt }],
      { session },
    );
    await markConversationRead(session, senderId, conversation._id);
    await notifyMessage(session, {
      recipient: conversation.adopter.equals(senderId)
        ? conversation.petOwner
        : conversation.adopter,
      actor: senderId,
      pet: conversation.pet,
      conversation: conversation._id,
      createdAt,
    });

    return toMessageView(senderId)(message);
  });
