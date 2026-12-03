import type { ClientSession, Types } from 'mongoose';
import {
  NOTIFICATION_LIST_SIZE,
  type AppNotification,
  type NotificationList,
  type NotificationType,
} from '@pet-adoption/models';

import { NotFoundError } from '../../core/errors/app-error';
import {
  NotificationModel,
  type NotificationRecord,
} from './notification.model';

/**
 * Notifications are written by the feature services inside the transaction
 * of the change they report, so a failed or rolled-back change leaves none.
 * Reads and read-state changes are always scoped to the recipient: anyone
 * else's notification id finds nothing (404).
 */

type Id = Types.ObjectId | string;

/**
 * A new message for `recipient`. An unread notification for the same
 * conversation is moved forward instead of adding another one.
 */
export const notifyMessage = async (
  session: ClientSession,
  {
    recipient,
    actor,
    pet,
    conversation,
    createdAt,
  }: {
    recipient: Id;
    actor: Id;
    pet: Id;
    conversation: Id;
    createdAt: Date;
  },
): Promise<void> => {
  await NotificationModel.updateOne(
    { recipient, conversation, type: 'message', read: false },
    { $set: { actor, pet, createdAt } },
    { upsert: true, session },
  );
};

/**
 * Writing in a conversation shows the user has seen it: their own unread
 * message notification for it is no longer news.
 */
export const markConversationRead = async (
  session: ClientSession,
  recipient: Id,
  conversation: Id,
): Promise<void> => {
  await NotificationModel.updateMany(
    { recipient, conversation, type: 'message', read: false },
    { $set: { read: true } },
    { session },
  );
};

export type ApplicationNotification = {
  type: Exclude<NotificationType, 'message'>;
  recipient: Id;
  actor: Id;
  pet: Id;
  application: Id;
};

export const notifyApplicationEvents = async (
  session: ClientSession,
  notifications: readonly ApplicationNotification[],
): Promise<void> => {
  if (notifications.length === 0) {
    return;
  }

  const createdAt = new Date();

  await NotificationModel.insertMany(
    notifications.map((notification) => ({
      ...notification,
      read: false,
      createdAt,
    })),
    { session },
  );
};

/** Part of deleting a pet. */
export const deletePetNotifications = async (
  session: ClientSession,
  pet: Id,
): Promise<void> => {
  await NotificationModel.deleteMany({ pet }, { session });
};

type PopulatedNotification = Omit<NotificationRecord, 'pet' | 'actor'> & {
  _id: Types.ObjectId;
  // `null` only if the pet was removed without its notifications (e.g. by
  // hand); such notifications are left out rather than linking nowhere.
  pet: { _id: Types.ObjectId; name: string } | null;
  actor: { _id: Types.ObjectId; name: string } | null;
};

const toView = (
  notification: PopulatedNotification,
): AppNotification | null => {
  const { pet, actor } = notification;

  if (!pet || !actor) {
    return null;
  }

  return {
    _id: notification._id.toString(),
    type: notification.type,
    pet: { _id: pet._id.toString(), name: pet.name },
    actor: { _id: actor._id.toString(), name: actor.name },
    ...(notification.conversation
      ? { conversationId: notification.conversation.toString() }
      : {}),
    ...(notification.application
      ? { applicationId: notification.application.toString() }
      : {}),
    read: notification.read,
    createdAt: notification.createdAt.toISOString(),
  };
};

/** The user's newest notifications and their unread count. */
export const listNotifications = async (
  recipient: string,
): Promise<NotificationList> => {
  const [notifications, unreadCount] = await Promise.all([
    NotificationModel.find({ recipient })
      .sort({ createdAt: -1, _id: -1 })
      .limit(NOTIFICATION_LIST_SIZE)
      // Names only: never emails or account data.
      .populate('pet', 'name')
      .populate('actor', 'name')
      .lean<PopulatedNotification[]>(),
    NotificationModel.countDocuments({ recipient, read: false }),
  ]);

  return {
    items: notifications.flatMap((notification) => toView(notification) ?? []),
    unreadCount,
  };
};

/** Marks one of the user's notifications read; 404 for anyone else's. */
export const markNotificationRead = async (
  recipient: string,
  id: string,
): Promise<void> => {
  const result = await NotificationModel.updateOne(
    { _id: id, recipient },
    { $set: { read: true } },
  );

  if (result.matchedCount === 0) {
    throw new NotFoundError('NOTIFICATION_NOT_FOUND');
  }
};

export const markAllNotificationsRead = async (
  recipient: string,
): Promise<void> => {
  await NotificationModel.updateMany(
    { recipient, read: false },
    { $set: { read: true } },
  );
};
