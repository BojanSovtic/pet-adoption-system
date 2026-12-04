/**
 * In-app notifications about another user's action that concerns the
 * recipient. Only the recipient can read them or mark them read; they are
 * fetched with the API (no real-time delivery) and deleted with their pet.
 */
export const NOTIFICATION_TYPES = [
  /** Someone wrote in a conversation (one unread notification per conversation). */
  'message',
  /** Someone applied for the recipient's pet. */
  'applicationReceived',
  'applicationAccepted',
  /** Rejected by the owner, or automatically when another one was accepted. */
  'applicationRejected',
] as const;

export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** How many of the newest notifications `GET /api/notifications` returns. */
export const NOTIFICATION_LIST_SIZE = 20;

export type AppNotification = {
  _id: string;
  type: NotificationType;
  pet: { _id: string; name: string };
  /** Who did it: the sender, the applicant or the pet's owner. */
  actor: { _id: string; name: string };
  /** Set for `message`. */
  conversationId?: string;
  /** Set for the application types. */
  applicationId?: string;
  read: boolean;
  /** For `message`: when the newest message it stands for arrived. */
  createdAt: string;
};

export type NotificationList = {
  items: AppNotification[];
  /** All of the user's unread notifications, also those beyond `items`. */
  unreadCount: number;
};
