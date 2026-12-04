import { Fragment, useRef } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { Search, TriangleAlert, Users } from 'lucide-react';
import {
  ADMIN_LIST_DEFAULT_PAGE_SIZE,
  ADMIN_USER_STATUSES,
  USER_ROLES,
  type AdminUser,
} from '@pet-adoption/models';

import { PageHeader } from '@/components/page-header';
import { Pagination } from '@/components/pagination';
import { StateMessage } from '@/components/state-message';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

import { formatDate } from '../../../lib/format-date';
import { getErrorMessage } from '../../../lib/get-error-message';
import { useDebouncedSearchInput } from '../../../lib/use-debounced-search-input';
import { useCurrentUser } from '../../auth/hooks/use-current-user';
import { adminQueryKeys, getAdminUsers } from '../api/admin';
import { UserActions } from '../components/user-actions';
import {
  readEnum,
  readPage,
  withListChanges,
} from '../utils/admin-list-params';

const UserRow = ({ user, isSelf }: { user: AdminUser; isSelf: boolean }) => {
  const { t, i18n } = useTranslation('admin');

  return (
    <li className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 py-4">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold">{user.name}</span>
          <Badge variant={user.role === 'admin' ? 'secondary' : 'neutral'}>
            {t(`roles.${user.role}`)}
          </Badge>
          {user.suspendedAt && (
            <Badge variant="destructive">{t('users.status.suspended')}</Badge>
          )}
          {isSelf && <Badge variant="outline">{t('users.you')}</Badge>}
        </div>
        <p className="text-sm break-all text-muted-foreground">{user.email}</p>
        <p className="text-sm text-muted-foreground">
          {[
            t('users.joined', {
              date: formatDate(user.createdAt, i18n.language),
            }),
            // The count opens this user's pets in the admin pet list (no
            // link for 0: it would only lead to an empty list).
            user.petCount > 0 ? (
              <Link
                to={`/admin/pets?${new URLSearchParams({ owner: user._id })}`}
                className="font-medium text-primary underline-offset-4 hover:underline"
              >
                {t('users.petCount', { count: user.petCount })}
                <span className="sr-only">: {user.name}</span>
              </Link>
            ) : (
              t('users.petCount', { count: user.petCount })
            ),
            t('users.applicationCount', { count: user.applicationCount }),
            user.suspendedAt
              ? t('users.suspendedOn', {
                  date: formatDate(user.suspendedAt, i18n.language),
                })
              : null,
          ]
            .filter(Boolean)
            .map((detail, index) => (
              <Fragment key={index}>
                {index > 0 && ' · '}
                {detail}
              </Fragment>
            ))}
        </p>
      </div>

      {isSelf ? (
        <p className="text-sm text-muted-foreground">
          {t('users.ownRoleHint')}
        </p>
      ) : (
        <UserActions user={user} />
      )}
    </li>
  );
};

const AdminUsersPage = () => {
  const { t } = useTranslation('admin');
  const { data: currentUser } = useCurrentUser();
  const [searchParams, setSearchParams] = useSearchParams();
  const search = searchParams.get('search') ?? '';
  const role = readEnum(searchParams, 'role', USER_ROLES);
  const status = readEnum(searchParams, 'status', ADMIN_USER_STATUSES);
  const page = readPage(searchParams);

  const update = (changes: Record<string, string | number | undefined>) =>
    setSearchParams((current) => withListChanges(current, changes), {
      replace: true,
    });

  // The input updates on every keystroke; the URL (and the request) after a pause.
  const [searchInput, setSearchInput] = useDebouncedSearchInput(
    search,
    (next) => update({ search: next }),
  );

  // As on the pet lists: a new page starts at the top of the results, and
  // focus moves there for keyboard and screen-reader users.
  const resultsTopRef = useRef<HTMLParagraphElement>(null);
  const changePage = (next: number) => {
    update({ page: next });
    resultsTopRef.current?.scrollIntoView({
      block: 'start',
      behavior: 'instant',
    });
    resultsTopRef.current?.focus({ preventScroll: true });
  };

  const query = {
    search: search || undefined,
    role,
    status,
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
    queryKey: adminQueryKeys.users(query),
    queryFn: () => getAdminUsers(query),
    placeholderData: keepPreviousData,
  });

  return (
    <section className="space-y-6">
      <PageHeader title={t('nav.users')} description={t('users.description')} />

      <div
        role="search"
        className="grid gap-3 rounded-lg border bg-card p-3 shadow-card sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_12rem_12rem]"
      >
        <div className="relative sm:col-span-2 lg:col-span-1">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            type="search"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder={t('users.searchPlaceholder')}
            aria-label={t('users.searchPlaceholder')}
            className="pl-9"
          />
        </div>
        <NativeSelect
          value={role ?? ''}
          onChange={(event) => update({ role: event.target.value })}
          aria-label={t('users.filterByRole')}
        >
          <option value="">{t('users.allRoles')}</option>
          {USER_ROLES.map((value) => (
            <option key={value} value={value}>
              {t(`roles.${value}`)}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect
          value={status ?? ''}
          onChange={(event) => update({ status: event.target.value })}
          aria-label={t('users.filterByStatus')}
        >
          <option value="">{t('users.allStatuses')}</option>
          {ADMIN_USER_STATUSES.map((value) => (
            <option key={value} value={value}>
              {t(`users.status.${value}`)}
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
            <Skeleton key={index} className="h-16 w-full" />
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
        <StateMessage icon={Users} title={t('users.empty')} />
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
            {t('users.resultCount', { count: data.totalItems })}
          </p>
          {data.items.length === 0 ? (
            // A page past the end, e.g. after suspending the last user shown
            // under the "Active" filter, or from an old link.
            <StateMessage
              title={t('users.pageOutOfRange')}
              action={
                <Button variant="outline" onClick={() => update({ page: 1 })}>
                  {t('firstPage')}
                </Button>
              }
            />
          ) : (
            <Card className="py-0">
              <ul className="divide-y px-5">
                {data.items.map((user) => (
                  <UserRow
                    key={user._id}
                    user={user}
                    isSelf={user._id === currentUser?._id}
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

export { AdminUsersPage };
