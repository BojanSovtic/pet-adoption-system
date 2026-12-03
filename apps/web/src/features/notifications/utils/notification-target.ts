import type { AppNotification } from '@pet-adoption/models';

/**
 * Where a notification leads: always an existing page that checks access
 * itself, so a notification about something the user can no longer see
 * ends on that page's "not found" state, never on someone else's data.
 *
 * - message: the conversation;
 * - new application: the owner's received applications;
 * - accepted or rejected: the pet's page, which shows the applicant their
 *   application's status and the owner's reason for a rejection.
 */
export const notificationTarget = (notification: AppNotification): string => {
  switch (notification.type) {
    case 'message':
      return notification.conversationId
        ? `/messages/${notification.conversationId}`
        : '/messages';
    case 'applicationReceived':
      return '/applications';
    case 'applicationAccepted':
    case 'applicationRejected':
      return `/pets/${notification.pet._id}`;
  }
};
