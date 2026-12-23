import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_PET_PROFILE,
  type Paginated,
  type Pet,
} from '@pet-adoption/models';

import '../../../i18n/config';
import { deletePet } from '../api/delete-pet';
import { petQueryKeys } from '../api/pet-query-keys';
import { DeletePetButton } from './delete-pet-button';

vi.mock('../api/delete-pet', () => ({
  deletePet: vi.fn(),
}));

const pet: Pet = {
  _id: 'pet-1',
  owner: 'user-1',
  name: 'Milo',
  species: 'dog',
  age: 3,
  description: 'A friendly dog.',
  location: { country: 'RS', locality: 'Beograd', localityKey: 'beograd' },
  handover: ['meet'],
  status: 'available',
  ...DEFAULT_PET_PROFILE,
  hidden: false,
  imageUrl: null,
  images: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const otherPet: Pet = { ...pet, _id: 'pet-2', name: 'Luna' };

const listKey = petQueryKeys.list({ sort: 'newest', page: 1 });
const listPage: Paginated<Pet> = {
  items: [pet, otherPet],
  page: 1,
  pageSize: 12,
  totalItems: 2,
  totalPages: 1,
};

const renderButton = () => {
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  });

  queryClient.setQueryData(listKey, listPage);
  queryClient.setQueryData(petQueryKeys.detail(pet._id), pet);

  const router = createMemoryRouter(
    [
      { path: '/pets', element: <p>Pet list</p> },
      { path: '/pets/:id', element: <DeletePetButton pet={pet} /> },
    ],
    { initialEntries: ['/pets', `/pets/${pet._id}`], initialIndex: 1 },
  );

  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );

  return { queryClient, router };
};

describe('DeletePetButton', () => {
  beforeEach(() => {
    vi.mocked(deletePet).mockReset();
  });

  it('asks for confirmation in a dialog and can be cancelled', async () => {
    renderButton();

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    const dialog = screen.getByRole('alertdialog', { name: 'Delete Milo?' });
    expect(
      within(dialog).getByText(
        'The listing and its photos are removed permanently. This cannot be undone.',
      ),
    ).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(deletePet).not.toHaveBeenCalled();
  });

  it('deletes the pet, updates the cache and navigates to the list', async () => {
    vi.mocked(deletePet).mockResolvedValue(undefined);
    const { queryClient, router } = renderButton();

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, delete' }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/pets');
    });

    expect(deletePet).toHaveBeenCalledWith(pet._id);
    // Removed from cached list pages, which are marked stale to refetch.
    expect(queryClient.getQueryData<Paginated<Pet>>(listKey)?.items).toEqual([
      otherPet,
    ]);
    expect(queryClient.getQueryState(listKey)?.isInvalidated).toBe(true);
    expect(
      queryClient.getQueryData(petQueryKeys.detail(pet._id)),
    ).toBeUndefined();
    expect(screen.getByText('Pet list')).toBeTruthy();
  });

  it('stays on the page when deletion fails', async () => {
    vi.mocked(deletePet).mockRejectedValue(new Error('boom'));
    const { queryClient, router } = renderButton();

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, delete' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Delete' })).toBeTruthy();
    });

    expect(router.state.location.pathname).toBe(`/pets/${pet._id}`);
    expect(queryClient.getQueryData(listKey)).toEqual(listPage);
  });
});
