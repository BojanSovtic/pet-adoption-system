import { QueryClient } from '@tanstack/react-query';
import { beforeEach, describe, expect, it } from 'vitest';
import type { User } from '@pet-adoption/models';

import { applicationQueryKeys } from '../../applications/api/applications';
import { petQueryKeys } from '../../pets/api/pet-query-keys';
import { usePetShortlistStore } from '../../pets/stores/pet-shortlist-store';
import { currentUserQueryKey } from '../api/get-current-user';
import { setCurrentUser } from './set-current-user';

const user: User = {
  _id: 'user-2',
  email: 'next@example.com',
  name: 'Next',
  role: 'user',
  emailVerified: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

describe('setCurrentUser', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    queryClient = new QueryClient();
    queryClient.setQueryData(applicationQueryKeys.all, ['previous user']);
    queryClient.setQueryData(petQueryKeys.mine(), ['previous user']);
    queryClient.setQueryData(petQueryKeys.detail('pet-1'), { public: true });
    usePetShortlistStore.setState({ petIds: ['pet-1', 'pet-2'] });
  });

  it.each([
    ['signing out', null],
    ['signing in as someone else', user],
  ])('clears per-user data and the comparison shortlist when %s', (_, next) => {
    setCurrentUser(queryClient, next);

    expect(queryClient.getQueryData(currentUserQueryKey)).toEqual(next);
    expect(queryClient.getQueryData(applicationQueryKeys.all)).toBeUndefined();
    expect(queryClient.getQueryData(petQueryKeys.mine())).toBeUndefined();
    expect(usePetShortlistStore.getState().petIds).toEqual([]);
    // Public data is kept.
    expect(queryClient.getQueryData(petQueryKeys.detail('pet-1'))).toEqual({
      public: true,
    });
  });
});
