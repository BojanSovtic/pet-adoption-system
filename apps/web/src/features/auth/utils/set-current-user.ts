import type { QueryClient } from '@tanstack/react-query';
import type { User } from '@pet-adoption/models';

import { adminQueryKeys } from '../../admin/api/admin';
import { applicationQueryKeys } from '../../applications/api/applications';
import { petQueryKeys } from '../../pets/api/pet-query-keys';
import { usePetShortlistStore } from '../../pets/stores/pet-shortlist-store';
import { conversationQueryKeys } from '../../messages/api/conversations';
import { notificationQueryKeys } from '../../notifications/api/notifications';
import { userQueryKeys } from '../../users/api/users';
import { currentUserQueryKey } from '../api/get-current-user';

/**
 * Use for every identity change (sign-in, sign-out, expired session). Cached
 * data that belongs to a user is removed first, so the next user never sees
 * the previous user's pets list, applications, messages or admin data.
 */
export const setCurrentUser = (
  queryClient: QueryClient,
  user: User | null,
): void => {
  queryClient.removeQueries({ queryKey: applicationQueryKeys.all });
  queryClient.removeQueries({ queryKey: conversationQueryKeys.all });
  queryClient.removeQueries({ queryKey: notificationQueryKeys.all });
  queryClient.removeQueries({ queryKey: userQueryKeys.all });
  queryClient.removeQueries({ queryKey: petQueryKeys.mine() });
  queryClient.removeQueries({ queryKey: adminQueryKeys.all });
  // Client state outside the query cache: the next person at this browser
  // starts with an empty comparison shortlist too.
  usePetShortlistStore.getState().clear();
  queryClient.setQueryData(currentUserQueryKey, user);
};
