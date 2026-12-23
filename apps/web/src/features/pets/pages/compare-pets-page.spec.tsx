import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PET_PROFILE, type Pet } from '@pet-adoption/models';

import '../../../i18n/config';
import { ApiError } from '../../../lib/api-client';
import { getPet } from '../api/get-pet';
import { petQueryKeys } from '../api/pet-query-keys';
import { usePetShortlistStore } from '../stores/pet-shortlist-store';
import { ComparePetsPage } from './compare-pets-page';

vi.mock('../api/get-pet', () => ({ getPet: vi.fn() }));

const makePet = (index: number, overrides: Partial<Pet> = {}): Pet => ({
  _id: String(index).repeat(24),
  owner: 'owner-1',
  name: `Pet ${index}`,
  species: 'dog',
  age: index,
  description: 'A pet.',
  location: { country: 'RS', locality: 'Beograd', localityKey: 'beograd' },
  handover: ['meet'],
  status: 'available',
  ...DEFAULT_PET_PROFILE,
  hidden: false,
  imageUrl: null,
  images: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

const pets = [
  makePet(1, {
    compatibility: { children: 'yes', dogs: 'no', cats: 'unknown' },
  }),
  makePet(2, { species: 'cat', sex: 'female', status: 'pending' }),
  makePet(3),
  makePet(4),
];
const [id1, id2, id3, id4] = pets.map((pet) => pet._id);
const missingId = 'f'.repeat(24);

const renderAt = (search: string) => {
  const router = createMemoryRouter(
    [
      { path: '/compare', element: <ComparePetsPage /> },
      { path: '/pets', element: <p>Pet list</p> },
      { path: '/pets/:id', element: <p>Pet page</p> },
    ],
    { initialEntries: [`/compare${search}`] },
  );

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );

  return { router, queryClient };
};

const columnHeaders = () =>
  screen.getAllByRole('columnheader').map((cell) => cell.textContent);

describe('ComparePetsPage', () => {
  beforeEach(() => {
    usePetShortlistStore.getState().clear();
    vi.mocked(getPet).mockReset();
    vi.mocked(getPet).mockImplementation(async (id) => {
      const pet = pets.find((candidate) => candidate._id === id);

      if (!pet) {
        throw new ApiError(404, 'PET_NOT_FOUND');
      }

      return pet;
    });
  });

  it('explains how to pick pets when the link has none', async () => {
    renderAt('');

    expect(await screen.findByText('No pets to compare')).toBeTruthy();
    expect(getPet).not.toHaveBeenCalled();
  });

  it('shows the pets from the URL side by side, with an empty shortlist', async () => {
    renderAt(`?ids=${id1},${id2}`);

    await screen.findByRole('table');
    expect(columnHeaders()).toEqual(['Pet 1', 'Pet 2']);

    const row = (label: string) =>
      within(screen.getByRole('rowheader', { name: label }).closest('tr')!)
        .getAllByRole('cell')
        .map((cell) => cell.textContent);

    expect(row('Species')).toEqual(['Dog', 'Cat']);
    expect(row('Age')).toEqual(['1 year', '2 years']);
    expect(row('Sex')).toEqual(['Unknown', 'Female']);
    expect(row('Status')).toEqual(['Available', 'Pending']);
    expect(row('Children')).toEqual(['Gets along well', 'Not known yet']);
    expect(row('Dogs')).toEqual(['Better without', 'Not known yet']);
    expect(row('Time alone')).toEqual(['Not known yet', 'Not known yet']);
    expect(usePetShortlistStore.getState().petIds).toEqual([]);
  });

  it('ignores duplicate and malformed ids and shows at most three pets', async () => {
    renderAt(`?ids=${id1},${id1},,not-a-pet,${id2},${id3},${id4}`);

    await screen.findByRole('table');
    expect(columnHeaders()).toEqual(['Pet 1', 'Pet 2', 'Pet 3']);
    expect(vi.mocked(getPet).mock.calls.map(([id]) => id)).toEqual([
      id1,
      id2,
      id3,
    ]);
  });

  it('says when pets are no longer available and removes them on request', async () => {
    const { router } = renderAt(`?ids=${missingId},${id1}`);

    await screen.findByRole('table');
    expect(columnHeaders()).toEqual(['Pet 1']);
    expect(
      screen.getByText('Some pets in this comparison are no longer available.'),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Remove them' }));

    expect(router.state.location.search).toBe(`?ids=${id1}`);
    expect(
      screen.queryByText(
        'Some pets in this comparison are no longer available.',
      ),
    ).toBeNull();
  });

  it('removes a pet from both the URL and the shortlist', async () => {
    usePetShortlistStore.setState({ petIds: [id1, id2] });
    const { router } = renderAt(`?ids=${id1},${id2}`);

    fireEvent.click(
      await screen.findByRole('button', { name: 'Remove from compare: Pet 1' }),
    );

    expect(router.state.location.search).toBe(`?ids=${id2}`);
    expect(usePetShortlistStore.getState().petIds).toEqual([id2]);
    expect(columnHeaders()).toEqual(['Pet 2']);
    // Replaced, so Back doesn't bring the removed pet back.
    expect(router.state.historyAction).toBe('REPLACE');

    fireEvent.click(
      screen.getByRole('button', { name: 'Remove from compare: Pet 2' }),
    );

    expect(router.state.location.search).toBe('');
    expect(await screen.findByText('No pets to compare')).toBeTruthy();
    expect(usePetShortlistStore.getState().petIds).toEqual([]);
  });

  it('drops a pet that becomes unavailable after it was shown', async () => {
    const { queryClient } = renderAt(`?ids=${id1},${id2}`);
    await screen.findByRole('table');

    // Deleted, or hidden from this viewer, since the page loaded.
    vi.mocked(getPet).mockRejectedValue(new ApiError(404, 'PET_NOT_FOUND'));
    await act(() =>
      queryClient.refetchQueries({ queryKey: petQueryKeys.detail(id1) }),
    );

    expect(
      await screen.findByText(
        'Some pets in this comparison are no longer available.',
      ),
    ).toBeTruthy();
    expect(columnHeaders()).toEqual(['Pet 2']);
  });

  it('shows an error with a retry when pets fail to load', async () => {
    vi.mocked(getPet).mockRejectedValueOnce(new ApiError(0, 'NETWORK_ERROR'));
    renderAt(`?ids=${id1}`);

    expect((await screen.findByRole('alert')).textContent).toContain(
      'The pets could not be loaded.',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('table')).toBeTruthy();
  });
});
