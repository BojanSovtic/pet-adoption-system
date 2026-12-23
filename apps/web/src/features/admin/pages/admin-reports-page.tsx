import { useRef, type ReactNode } from 'react';
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { Flag, TriangleAlert } from 'lucide-react';
import {
  ADMIN_LIST_DEFAULT_PAGE_SIZE,
  REPORT_STATUSES,
  REPORT_TARGET_TYPES,
  type AdminReport,
  type CloseReportInput,
  type ReportStatus,
  type UserSummary,
} from '@pet-adoption/models';

import { PageHeader } from '@/components/page-header';
import { Pagination } from '@/components/pagination';
import { StateMessage } from '@/components/state-message';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { NativeSelect } from '@/components/ui/native-select';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

import { ApiError } from '../../../lib/api-client';
import { formatDate } from '../../../lib/format-date';
import { getErrorMessage } from '../../../lib/get-error-message';
import { useCurrentUser } from '../../auth/hooks/use-current-user';
import {
  adminQueryKeys,
  dismissReport,
  getAdminReports,
  resolveReport,
} from '../api/admin';
import { ConfirmAction } from '../components/confirm-action';
import {
  readEnum,
  readPage,
  withListChanges,
} from '../utils/admin-list-params';

const STATUS_BADGE = {
  open: 'warning',
  resolved: 'success',
  dismissed: 'neutral',
} as const;

/**
 * The report changed meanwhile (decided by another admin, or removed with
 * its reporter's account): the list is refreshed, and the global toast says
 * what happened.
 */
const STALE_REPORT_CODES = ['REPORT_ALREADY_CLOSED', 'REPORT_NOT_FOUND'];

/**
 * A member as "Name (email)", linked to their account in the user list
 * (found by the existing name-or-email search), or the deleted-account text.
 */
const Person = ({ person }: { person: UserSummary | null }) => {
  const { t } = useTranslation('admin');

  if (!person) {
    return (
      <span className="text-muted-foreground">
        {t('reports.deletedAccount')}
      </span>
    );
  }

  return (
    <Link
      to={`/admin/users?${new URLSearchParams({ search: person.email })}`}
      className="font-medium text-primary underline-offset-4 hover:underline"
    >
      {`${person.name} (${person.email})`}
    </Link>
  );
};

const Fact = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="grid gap-x-4 sm:grid-cols-[9rem_minmax(0,1fr)]">
    <dt className="text-muted-foreground">{label}</dt>
    <dd className="break-words">{children}</dd>
  </div>
);

type ReportRowProps = {
  report: AdminReport;
  /** Where focus goes once a decision has removed the row from the list. */
  focusAfterDecision: () => HTMLElement | null;
};

const ReportRow = ({ report, focusAfterDecision }: ReportRowProps) => {
  const { t, i18n } = useTranslation('admin');
  const { t: tReports } = useTranslation('reports');
  const queryClient = useQueryClient();
  const { data: currentUser } = useCurrentUser();
  const isPetReport = report.targetType === 'pet';
  const reason = tReports(`reasons.${report.reason}`);
  const subject =
    (isPetReport ? report.targetPet?.name : report.targetUser?.name) ??
    t('reports.deletedSubject');
  // Display only: the API refuses the decision either way, and says why.
  const isAboutMe = report.targetUser?._id === currentUser?._id;

  const close =
    (decide: typeof resolveReport) =>
    async (note?: string): Promise<unknown> => {
      const input: CloseReportInput = note ? { note } : {};

      try {
        return await decide(report._id, input);
      } catch (error) {
        if (
          error instanceof ApiError &&
          STALE_REPORT_CODES.includes(error.code)
        ) {
          await queryClient.invalidateQueries({
            queryKey: adminQueryKeys.all,
          });
        }

        throw error;
      }
    };

  const actionName = (action: string) =>
    t('reports.actionName', { action, subject, reason });

  return (
    <li className="space-y-3 py-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline">
          {t(`reports.type.${report.targetType}`)}
        </Badge>
        <Badge variant={STATUS_BADGE[report.status]}>
          {t(`reports.status.${report.status}`)}
        </Badge>
        <span className="font-semibold">{reason}</span>
      </div>

      <dl className="space-y-1 text-sm">
        {isPetReport ? (
          <>
            <Fact label={t('reports.listing')}>
              {report.targetPet ? (
                <Link
                  to={`/pets/${report.targetPet._id}`}
                  className="font-medium text-primary underline-offset-4 hover:underline"
                >
                  {report.targetPet.name}
                </Link>
              ) : (
                <span className="text-muted-foreground">
                  {t('reports.deletedListing')}
                </span>
              )}
            </Fact>
            <Fact label={t('reports.owner')}>
              <Person person={report.targetUser} />
            </Fact>
          </>
        ) : (
          <Fact label={t('reports.reportedMember')}>
            <Person person={report.targetUser} />
          </Fact>
        )}
        <Fact label={t('reports.reporter')}>
          <Person person={report.reporter} />
        </Fact>
        <Fact label={t('reports.reportedOn')}>
          {formatDate(report.createdAt, i18n.language)}
        </Fact>
        {report.comment && (
          <Fact label={t('reports.comment')}>
            <span className="whitespace-pre-line">{report.comment}</span>
          </Fact>
        )}
        {report.status !== 'open' && (
          <>
            <Fact label={t(`reports.decidedBy.${report.status}`)}>
              <Person person={report.closedBy} />
            </Fact>
            {report.closedAt && (
              <Fact label={t('reports.decidedOn')}>
                {formatDate(report.closedAt, i18n.language)}
              </Fact>
            )}
            {report.adminNote && (
              <Fact label={t('reports.note')}>
                <span className="whitespace-pre-line">{report.adminNote}</span>
              </Fact>
            )}
          </>
        )}
      </dl>

      {/* Closed reports are final: no actions, and no reopening. */}
      {report.status === 'open' && (
        <div className="space-y-2">
          {isAboutMe && (
            <p className="text-sm text-muted-foreground">
              {t('reports.ownReport')}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <ConfirmAction
              label={t('reports.resolve')}
              accessibleName={actionName(t('reports.resolve'))}
              question={t('reports.confirmResolve', { subject })}
              confirmLabel={t('reports.confirmResolveButton')}
              withReason
              reasonLabel={t('reports.noteLabel')}
              onConfirm={close(resolveReport)}
              successMessage={t('reports.resolved')}
              focusAfterSuccess={focusAfterDecision}
            />
            <ConfirmAction
              label={t('reports.dismiss')}
              accessibleName={actionName(t('reports.dismiss'))}
              question={t('reports.confirmDismiss', { subject })}
              confirmLabel={t('reports.confirmDismissButton')}
              withReason
              reasonLabel={t('reports.noteLabel')}
              onConfirm={close(dismissReport)}
              successMessage={t('reports.dismissed')}
              focusAfterSuccess={focusAfterDecision}
            />
          </div>
        </div>
      )}
    </li>
  );
};

/**
 * Members' reports, open ones first by default. Deciding a report only
 * records the decision; suspending a member or hiding a listing are the
 * separate actions on the Users and Pets pages.
 */
const AdminReportsPage = () => {
  const { t } = useTranslation('admin');
  const [searchParams, setSearchParams] = useSearchParams();
  // Open is the default, so it stays out of the URL like page 1.
  const status: ReportStatus =
    readEnum(searchParams, 'status', REPORT_STATUSES) ?? 'open';
  const targetType = readEnum(searchParams, 'targetType', REPORT_TARGET_TYPES);
  const page = readPage(searchParams);

  const update = (changes: Record<string, string | number | undefined>) =>
    setSearchParams((current) => withListChanges(current, changes), {
      replace: true,
    });

  // As on the pet lists: a new page starts at the top of the results, and
  // focus moves there for keyboard and screen-reader users.
  const resultsTopRef = useRef<HTMLParagraphElement>(null);
  const statusFilterRef = useRef<HTMLSelectElement>(null);
  const changePage = (next: number) => {
    update({ page: next });
    resultsTopRef.current?.scrollIntoView({
      block: 'start',
      behavior: 'instant',
    });
    resultsTopRef.current?.focus({ preventScroll: true });
  };

  // A decided report leaves the list with its buttons. Focus goes to the
  // updated count, or to the filter when no report is left, rather than
  // falling back to the page body.
  const focusAfterDecision = () =>
    resultsTopRef.current ?? statusFilterRef.current;

  const query = {
    status,
    targetType,
    page,
    pageSize: ADMIN_LIST_DEFAULT_PAGE_SIZE,
  };

  const {
    data,
    isPending,
    isError,
    error,
    refetch,
    isFetching,
    isPlaceholderData,
  } = useQuery({
    queryKey: adminQueryKeys.reports(query),
    queryFn: () => getAdminReports(query),
    placeholderData: keepPreviousData,
  });

  return (
    <section className="space-y-6">
      <PageHeader
        title={t('nav.reports')}
        description={t('reports.description')}
      />

      <div className="grid gap-3 rounded-lg border bg-card p-3 shadow-card sm:max-w-lg sm:grid-cols-2">
        <NativeSelect
          ref={statusFilterRef}
          value={status}
          onChange={(event) =>
            update({
              status:
                event.target.value === 'open' ? undefined : event.target.value,
            })
          }
          aria-label={t('reports.filterByStatus')}
        >
          {REPORT_STATUSES.map((value) => (
            <option key={value} value={value}>
              {t(`reports.status.${value}`)}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect
          value={targetType ?? ''}
          onChange={(event) => update({ targetType: event.target.value })}
          aria-label={t('reports.filterByType')}
        >
          <option value="">{t('reports.allTypes')}</option>
          {REPORT_TARGET_TYPES.map((value) => (
            <option key={value} value={value}>
              {t(`reports.typeFilter.${value}`)}
            </option>
          ))}
        </NativeSelect>
      </div>

      {isPending ? (
        <Card className="gap-4 p-5">
          <p role="status" className="sr-only">
            {t('loading')}
          </p>
          {[0, 1, 2].map((index) => (
            <Skeleton key={index} className="h-24 w-full" />
          ))}
        </Card>
      ) : isError ? (
        <StateMessage
          tone="error"
          icon={TriangleAlert}
          title={getErrorMessage(error, t('error'))}
          action={
            <Button variant="outline" onClick={() => void refetch()}>
              {t('common:actions.retry')}
            </Button>
          }
        />
      ) : data.totalItems === 0 ? (
        <StateMessage icon={Flag} title={t('reports.empty')} />
      ) : (
        <div
          className={cn(
            'space-y-4 transition-opacity',
            isFetching && isPlaceholderData && 'opacity-60',
          )}
          aria-busy={isFetching}
        >
          <p
            ref={resultsTopRef}
            tabIndex={-1}
            className="text-sm font-medium text-muted-foreground"
            aria-live="polite"
          >
            {t('reports.resultCount', { count: data.totalItems })}
          </p>
          {data.items.length === 0 ? (
            // A page past the end, e.g. after deciding the last open report
            // on the last page, or from an old link.
            <StateMessage
              title={t('reports.pageOutOfRange')}
              action={
                <Button variant="outline" onClick={() => update({ page: 1 })}>
                  {t('firstPage')}
                </Button>
              }
            />
          ) : (
            <Card className="py-0">
              <ul className="divide-y px-5">
                {data.items.map((report) => (
                  <ReportRow
                    key={report._id}
                    report={report}
                    focusAfterDecision={focusAfterDecision}
                  />
                ))}
              </ul>
            </Card>
          )}
          <Pagination
            page={page}
            totalPages={data.totalPages}
            onPageChange={changePage}
          />
        </div>
      )}
    </section>
  );
};

export { AdminReportsPage };
