import { Schema, model, type Types } from 'mongoose';
import {
  NOTIFICATION_TYPES,
  type NotificationType,
} from '@pet-adoption/models';

export type NotificationRecord = {
  recipient: Types.ObjectId;
  type: NotificationType;
  /** Every notification is about a pet; it is deleted together with the pet. */
  pet: Types.ObjectId;
  /** The user whose action caused it (sender, applicant or owner). */
  actor: Types.ObjectId;
  conversation?: Types.ObjectId;
  application?: Types.ObjectId;
  read: boolean;
  /** Set by the service; moved forward when a message notification is reused. */
  createdAt: Date;
};

const notificationSchema = new Schema<NotificationRecord>({
  recipient: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  type: { type: String, enum: [...NOTIFICATION_TYPES], required: true },
  pet: { type: Schema.Types.ObjectId, ref: 'Pet', required: true },
  actor: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  conversation: { type: Schema.Types.ObjectId, ref: 'Conversation' },
  application: { type: Schema.Types.ObjectId, ref: 'AdoptionApplication' },
  read: { type: Boolean, required: true, default: false },
  createdAt: { type: Date, required: true },
});

// The bell's list: the recipient's newest first (`_id` keeps the order stable).
notificationSchema.index({ recipient: 1, createdAt: -1, _id: -1 });

// At most one unread message notification per conversation and recipient:
// further messages move it forward instead of adding more.
notificationSchema.index(
  { conversation: 1, recipient: 1 },
  {
    unique: true,
    partialFilterExpression: { type: 'message', read: false },
  },
);

// Each application event is notified once, even if a request is repeated.
notificationSchema.index(
  { application: 1, type: 1 },
  {
    unique: true,
    partialFilterExpression: { application: { $exists: true } },
  },
);

// Deleting a pet deletes its notifications.
notificationSchema.index({ pet: 1 });

export const NotificationModel = model<NotificationRecord>(
  'Notification',
  notificationSchema,
);
