import { Schema, model, type Types } from 'mongoose';
import {
  REPORT_COMMENT_MAX_LENGTH,
  REPORT_REASONS,
  REPORT_STATUSES,
  REPORT_TARGET_TYPES,
  MODERATION_REASON_MAX_LENGTH,
  type ReportReason,
  type ReportStatus,
  type ReportTargetType,
} from '@pet-adoption/models';

/**
 * A member's report of another member's profile or of a pet listing, for the
 * admins. Creating one changes nothing else: suspending or hiding stays an
 * explicit admin action. Only admin routes read reports.
 */
export type ReportRecord = {
  targetType: ReportTargetType;
  /**
   * Always set: the reported member, or the pet's owner when the report was
   * made. Used for the self-report check, the admin list and for removing an
   * account's reports.
   */
  targetUser: Types.ObjectId;
  /** Pet reports only. */
  targetPet?: Types.ObjectId;
  /** From the session, never from the request. */
  reporter: Types.ObjectId;
  reason: ReportReason;
  comment?: string;
  status: ReportStatus;
  /** The admin who resolved or dismissed it. */
  closedBy?: Types.ObjectId;
  closedAt?: Date;
  /** The closing admin's private note; never shown outside the admin area. */
  adminNote?: string;
  createdAt: Date;
  updatedAt: Date;
};

const reportSchema = new Schema<ReportRecord>(
  {
    targetType: {
      type: String,
      enum: [...REPORT_TARGET_TYPES],
      required: true,
    },
    targetUser: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    targetPet: {
      type: Schema.Types.ObjectId,
      ref: 'Pet',
      required: function (this: ReportRecord) {
        return this.targetType === 'pet';
      },
    },
    reporter: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    reason: { type: String, enum: [...REPORT_REASONS], required: true },
    comment: { type: String, trim: true, maxlength: REPORT_COMMENT_MAX_LENGTH },
    status: {
      type: String,
      enum: [...REPORT_STATUSES],
      required: true,
      default: 'open',
    },
    closedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    closedAt: { type: Date },
    adminNote: {
      type: String,
      trim: true,
      maxlength: MODERATION_REASON_MAX_LENGTH,
    },
  },
  { timestamps: true },
);

// The admin queue: by status, newest first (`_id` keeps pages stable).
reportSchema.index({ status: 1, createdAt: -1, _id: -1 });

// One open report per reporter and target. The final guarantee, also against
// two submissions at the same moment; a closed report no longer counts, so
// the same member can report the same target again later.
reportSchema.index(
  { reporter: 1, targetUser: 1 },
  {
    unique: true,
    partialFilterExpression: { targetType: 'user', status: 'open' },
  },
);
reportSchema.index(
  { reporter: 1, targetPet: 1 },
  {
    unique: true,
    partialFilterExpression: { targetType: 'pet', status: 'open' },
  },
);

// Removing the reports about an account or a pet, and those an account made.
reportSchema.index({ targetUser: 1 });
reportSchema.index({ targetPet: 1 });
reportSchema.index({ reporter: 1 });

export const ReportModel = model<ReportRecord>('Report', reportSchema);
