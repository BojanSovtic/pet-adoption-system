import { useEffect, useId } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { Bell, BellOff, TriangleAlert } from 'lucide-react';
import type { AppNotification } from '@pet-adoption/models';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

import { formatDateTime } from '../../../lib/format-date';
import { useDropdownDisclosure } from '../../../lib/use-dropdown-disclosure';
import { useCurrentUser } from '../../auth/hooks/use-current-user';
import {
  getNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  notificationQueryKeys,
} from '../api/notifications';
import { notificationTarget } from '../utils/notification-target';

/**
 * No real-time delivery: the list is fetched again when it is older than
 * this and the window regains focus, the user navigates or opens the panel.
 */
const STALE_TIME_MS = 30_000;

const NotificationItem = ({
  notification,
  onOpen,
}: {
  notification: AppNotification;
  onOpen: (notification: AppNotification) => void;
}) => {
  const { t, i18n } = useTranslation('common');
  const { read, type, actor, pet, createdAt } = notification;

  return (
    <li>
      <Link
        to={notificationTarget(notification)}
        onClick={() => onOpen(notification)}
        className={cn(
          'flex gap-3 rounded-sm px-3 py-3 text-sm hover:bg-muted sm:py-2',
          !read && 'bg-secondary/40',
        )}
      >
        {/* Unread: a dot and bold text, and the word for screen readers. */}
        <span
          aria-hidden="true"
          className={cn(
            'mt-1.5 size-2 shrink-0 rounded-full',
            read ? 'bg-transparent' : 'bg-primary',
          )}
        />
        <span className="min-w-0 flex-1 space-y-0.5">
          {!read && (
            <span className="sr-only">{t('notifications.unread')}: </span>
          )}
          <span
            className={cn(
              'block break-words',
              read ? 'text-muted-foreground' : 'font-semibold',
            )}
          >
            {t(`notifications.types.${type}`, {
              name: actor.name,
              pet: pet.name,
            })}
          </span>
          <time
            dateTime={createdAt}
            className="block text-xs text-muted-foreground"
          >
            {formatDateTime(createdAt, i18n.language)}
          </time>
        </span>
      </Link>
    </li>
  );
};

/**
 * The bell in the header: the unread count on the button, and a panel with
 * the newest notifications. Opening the panel marks nothing read; following
 * a notification marks that one read, and "Mark all as read" marks the rest.
 */
const NotificationPanelMenu = () => {
  const { t } = useTranslation('common');
  const queryClient = useQueryClient();
  const location = useLocation();
  const panelId = useId();
  const titleId = useId();
  const { isOpen, toggle, close, containerRef, buttonRef, handleBlur } =
    useDropdownDisclosure();

  const notifications = useQuery({
    queryKey: notificationQueryKeys.all,
    queryFn: getNotifications,
    staleTime: STALE_TIME_MS,
    // The panel shows its own error; the badge just keeps the last count.
    meta: { skipGlobalErrorToast: true },
  });

  // Navigating, or opening the panel, refreshes a list that has gone stale.
  useEffect(() => {
    void queryClient.refetchQueries({
      queryKey: notificationQueryKeys.all,
      stale: true,
      type: 'active',
    });
  }, [location.pathname, isOpen, queryClient]);

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: notificationQueryKeys.all });

  const markRead = useMutation({
    mutationFn: markNotificationRead,
    // Already on its way to the destination; an unread one left behind is
    // harmless, so no error toast.
    meta: { skipGlobalErrorToast: true },
    onSettled: refresh,
  });

  const markAllRead = useMutation({
    mutationFn: markAllNotificationsRead,
    onSettled: refresh,
  });

  const openNotification = (notification: AppNotification) => {
    close();

    if (!notification.read) {
      markRead.mutate(notification._id);
    }
  };

  const unreadCount = notifications.data?.unreadCount ?? 0;
  const items = notifications.data?.items ?? [];

  return (
    // Positioned like the account menu: across the header on small screens,
    // a dropdown under the button from `sm`.
    <div ref={containerRef} className="sm:relative" onBlur={handleBlur}>
      <Button
        ref={buttonRef}
        variant="ghost"
        size="icon"
        aria-expanded={isOpen}
        aria-controls={panelId}
        onClick={toggle}
        className="relative"
      >
        <Bell aria-hidden="true" />
        <span className="sr-only">
          {t('notifications.button')}
          {unreadCount > 0 &&
            `, ${t('notifications.unreadCount', { count: unreadCount })}`}
        </span>
        {unreadCount > 0 && (
          <Badge
            aria-hidden="true"
            className="absolute -right-0.5 -top-0.5 min-w-5 justify-center px-1 py-0 text-[0.6875rem] tabular-nums"
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </Badge>
        )}
      </Button>

      <section
        id={panelId}
        hidden={!isOpen}
        aria-labelledby={titleId}
        className="absolute inset-x-4 top-full z-40 mt-2 rounded-md border bg-card shadow-raised sm:left-auto sm:right-0 sm:w-96"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
          <h2 id={titleId} className="text-sm font-semibold">
            {t('notifications.title')}
          </h2>
          {unreadCount > 0 && (
            <Button
              variant="link"
              size="sm"
              className="h-auto px-0 py-1"
              disabled={markAllRead.isPending}
              onClick={() => markAllRead.mutate()}
            >
              {t('notifications.markAllRead')}
            </Button>
          )}
        </div>

        {/* Scrolls inside the panel, so it never pushes past the screen. */}
        <div className="max-h-[min(28rem,70vh)] overflow-y-auto p-1">
          {notifications.isPending ? (
            <div className="space-y-2 p-2">
              <p role="status" className="sr-only">
                {t('notifications.loading')}
              </p>
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : notifications.isError && items.length === 0 ? (
            <div className="space-y-3 px-3 py-6 text-center">
              <p className="flex items-center justify-center gap-2 text-sm text-destructive">
                <TriangleAlert aria-hidden="true" className="size-4" />
                {t('notifications.error')}
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void notifications.refetch()}
              >
                {t('actions.retry')}
              </Button>
            </div>
          ) : items.length === 0 ? (
            <div className="space-y-1 px-3 py-6 text-center">
              <BellOff
                aria-hidden="true"
                className="mx-auto mb-2 size-6 text-muted-foreground"
              />
              <p className="text-sm font-medium">{t('notifications.empty')}</p>
              <p className="text-sm text-muted-foreground">
                {t('notifications.emptyHint')}
              </p>
            </div>
          ) : (
            <ul className="space-y-0.5">
              {items.map((notification) => (
                <NotificationItem
                  key={notification._id}
                  notification={notification}
                  onOpen={openNotification}
                />
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
};

/** Only for signed-in users; nothing while the session is being checked. */
const NotificationMenu = () => {
  const { data: currentUser } = useCurrentUser();

  return currentUser ? <NotificationPanelMenu /> : null;
};

export { NotificationMenu };
