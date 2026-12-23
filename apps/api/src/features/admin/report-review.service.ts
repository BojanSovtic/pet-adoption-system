import type { QueryFilter, Types } from 'mongoose';
import type {
  AdminAuditSource,
  AdminReport,
  Paginated,
  UserSummary,
} from '@pet-adoption/models';

import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../core/errors/app-error';
import { ReportModel, type ReportRecord } from '../reports/report.model';
import { UserModel } from '../users/user.model';
import { runAudited } from './admin-audit.service';
import type { ParsedAdminReportListQuery } from './admin.schema';

type SummaryFields = { _id: Types.ObjectId; name: string; email: string };

type PopulatedReport = Omit<
  ReportRecord,
  'targetUser' | 'targetPet' | 'reporter' | 'closedBy'
> & {
  _id: Types.ObjectId;
  // `null` when the referenced document no longer exists.
  targetUser: SummaryFields | null;
  targetPet?: { _id: Types.ObjectId; name: string } | null;
  reporter: SummaryFields | null;
  closedBy?: SummaryFields | null;
};

// Only names and email addresses leave the report queries, never other
// account fields.
const USER_SUMMARY_FIELDS = 'name email';

const toUserSummary = (user?: SummaryFields | null): UserSummary | null =>
  user
    ? { _id: user._id.toString(), name: user.name, email: user.email }
    : null;

const toAdminReport = (report: PopulatedReport): AdminReport => ({
  _id: report._id.toString(),
  targetType: report.targetType,
  targetUser: toUserSummary(report.targetUser),
  targetPet: report.targetPet
    ? { _id: report.targetPet._id.toString(), name: report.targetPet.name }
    : null,
  reporter: toUserSummary(report.reporter),
  reason: report.reason,
  ...(report.comment ? { comment: report.comment } : {}),
  status: report.status,
  createdAt: report.createdAt.toISOString(),
  closedBy: toUserSummary(report.closedBy),
  closedAt: report.closedAt?.toISOString() ?? null,
  ...(report.adminNote ? { adminNote: report.adminNote } : {}),
});

const findAdminReports = (filter: QueryFilter<ReportRecord>) =>
  ReportModel.find(filter)
    .populate('targetUser', USER_SUMMARY_FIELDS)
    .populate('targetPet', 'name')
    .populate('reporter', USER_SUMMARY_FIELDS)
    .populate('closedBy', USER_SUMMARY_FIELDS);

/** One page of the queue, newest first (`_id` keeps pages stable). */
export const listAdminReports = async ({
  status,
  targetType,
  page,
  pageSize,
}: ParsedAdminReportListQuery): Promise<Paginated<AdminReport>> => {
  const filter: QueryFilter<ReportRecord> = targetType
    ? { status, targetType }
    : { status };

  const [reports, totalItems] = await Promise.all([
    findAdminReports(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .lean<PopulatedReport[]>(),
    ReportModel.countDocuments(filter),
  ]);

  return {
    items: reports.map(toAdminReport),
    page,
    pageSize,
    totalItems,
    totalPages: Math.ceil(totalItems / pageSize),
  };
};

type CloseReportInput = {
  reportId: string;
  status: 'resolved' | 'dismissed';
  note?: string;
  actorId: string;
  source: AdminAuditSource;
};

/**
 * Resolves or dismisses an open report, once: both are final. Only records
 * the decision; suspending or hiding stays a separate admin action.
 *
 * Rules, in one audited transaction:
 * - the actor must still be an active admin;
 * - nobody decides a report about their own account or listing
 *   (`targetUser` is the reported member or the listing's owner);
 * - the update matches only a report that is still open, so of two admins
 *   closing it at the same moment exactly one succeeds (MongoDB lets one
 *   transaction write the document; the other retries, matches nothing and
 *   gets REPORT_ALREADY_CLOSED) and nobody's decision is overwritten.
 *
 * The audit entry names the report's targets and its id, never the
 * reporter's comment or the admin's note.
 */
export const closeReport = async ({
  reportId,
  status,
  note,
  actorId,
  source,
}: CloseReportInput): Promise<AdminReport> => {
  // A report's targets never change after it is created, so reading them
  // before the transaction is safe. They only label the audit entry, which
  // is also written for refused attempts.
  const targets = await ReportModel.findById(
    reportId,
    'targetType targetUser targetPet',
  ).lean();

  await runAudited(
    {
      action: status === 'resolved' ? 'report.resolved' : 'report.dismissed',
      actorId,
      targetUserId: targets?.targetUser.toString(),
      targetPetId: targets?.targetPet?.toString(),
      source,
      metadata: {
        reportId,
        ...(targets ? { reportTargetType: targets.targetType } : {}),
      },
    },
    async (session) => {
      const actorIsAdmin = await UserModel.exists({
        _id: actorId,
        role: 'admin',
        suspendedAt: null,
      }).session(session);

      if (!actorIsAdmin) {
        throw new ForbiddenError('ADMIN_REQUIRED');
      }

      const report = await ReportModel.findById(reportId, 'targetUser status')
        .session(session)
        .lean();

      if (!report) {
        throw new NotFoundError('REPORT_NOT_FOUND');
      }

      if (report.targetUser.equals(actorId)) {
        throw new ForbiddenError('CANNOT_REVIEW_OWN_REPORT');
      }

      const { matchedCount } = await ReportModel.updateOne(
        { _id: reportId, status: 'open' },
        {
          status,
          closedBy: actorId,
          closedAt: new Date(),
          ...(note ? { adminNote: note } : {}),
        },
        { session },
      );

      if (matchedCount === 0) {
        throw new ConflictError('REPORT_ALREADY_CLOSED');
      }

      return { result: undefined, metadata: {} };
    },
  );

  const [closed] = await findAdminReports({ _id: reportId }).lean<
    PopulatedReport[]
  >();

  return toAdminReport(closed);
};

/** For the dashboard. */
export const countOpenReports = (): Promise<number> =>
  ReportModel.countDocuments({ status: 'open' });
