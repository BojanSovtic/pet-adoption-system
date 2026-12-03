import type { NotificationList } from '@pet-adoption/models';

import { http } from '../../../lib/api-client';

/**
 * The signed-in user's notifications (removed on every identity change, see
 * `setCurrentUser`). The list and the unread count come in one response, so
 * they can't disagree.
 */
export const notificationQueryKeys = {
  all: ['notifications'] as const,
};

export const getNotifications = async (): Promise<NotificationList> => {
  const { data } = await http.get<NotificationList>('/notifications');
  return data;
};

export const markNotificationRead = async (id: string): Promise<void> => {
  await http.post(`/notifications/${id}/read`);
};

export const markAllNotificationsRead = async (): Promise<void> => {
  await http.post('/notifications/read-all');
};
