import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PET_PROFILE, type Pet, type User } from '@pet-adoption/models';

import '../../../i18n/config';
import { ApiError } from '../../../lib/api-client';
import { pageOf } from '../../../lib/testing/page-of';
import { getCurrentUser } from '../../auth/api/get-current-user';
import { getMyPets } from '../api/get-my-pets';
import { getPet } from '../api/get-pet';
import { getPets } from '../api/get-pets';
import { MyPetsPage } from '../pages/my-pets-page';
import { PetDetailsPage } from '../pages/pet-details-page';
import { PetsPage } from '../pages/pets-page';
import { usePetShortlistStore } from '../stores/pet-shortlist-store';
import { PetCard } from './pet-card';
import { PetShortlistTray } from './pet-shortlist-tray';

vi.mock('../api/get-pets', () => ({ getPets: vi.fn() }));
vi.mock('../api/get-pet', () => ({ getPet: vi.fn() }));
vi.mock('../api/get-my-pets', () => ({ getMyPets: vi.fn() }));
vi.mock('../api/get-pet-countries', () => ({
  getPetCountries: vi.fn().mockResolvedValue([]),
}));

// The details page includes the adoption and contact sections.
vi.mock('../../applications/api/applications', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../applications/api/applications')
  >()),
  getMyApplications: vi.fn().mockResolvedValue(pageOf([])),
}));
vi.mock('../../messages/api/conversations', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../messages/api/conversations')
  >()),
  getConversations: vi.fn().mockResolvedValue(pageOf([])),
}));
vi.mock('../../users/api/users', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../users/api/users')>()),
  getUserProfile: vi.fn().mockResolvedValue({
    _id: 'owner-1',
    name: 'Ana',
    memberSince: '2026-01-01T00:00:00.000Z',
  }),
}));

vi.mock('../../auth/api/get-current-user', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../auth/api/get-current-user')>()),
  getCurrentUser: vi.fn(),
}));

const me: User = {
  _id: 'me',
  email: 'me@example.com',
  name: 'Me',
  role: 'user',
  emailVerified: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const makePet = (index: number, owner = 'owner-1'): Pet => ({
  // ObjectId-shaped, like the API's ids.
  _id: String(index).repeat(24),
  owner,
  name: `Pet ${index}`,
  species: 'dog',
  age: 2,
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
});

const pets = [1, 2, 3, 4].map((index) => makePet(index));
const ownPet = { ...makePet(5, me._id), name: 'My pet' };
const allPets = [...pets, ownPet];

// The tray sits after the page, as in the app shell.
const renderAt = (url: string) => {
  const router = createMemoryRouter(
    [
      {
        element: (
          <>
            <main>
              <Outlet />
            </main>
            <PetShortlistTray />
          </>
        ),
        children: [
          { path: '/pets', element: <PetsPage /> },
          { path: '/pets/:id', element: <PetDetailsPage /> },
          { path: '/my-pets', element: <MyPetsPage /> },
          { path: '/compare', element: <p>Comparison</p> },
        ],
      },
    ],
    { initialEntries: [url] },
  );

  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );

  return router;
};

const main = () => within(screen.getByRole('main'));
const tray = () => screen.queryByRole('region', { name: 'Pets to compare' });

describe('comparison shortlist', () => {
  beforeEach(() => {
    usePetShortlistStore.getState().clear();
    Element.prototype.scrollIntoView = vi.fn();
    vi.mocked(getCurrentUser).mockResolvedValue(me);
    vi.mocked(getPets).mockResolvedValue(pageOf(allPets));
    vi.mocked(getMyPets).mockResolvedValue(pageOf([ownPet]));
    vi.mocked(getPet).mockImplementation(async (id) => {
      const pet = allPets.find((candidate) => candidate._id === id);

      if (!pet) {
        throw new ApiError(404, 'PET_NOT_FOUND');
      }

      return pet;
    });
  });

  it('adds and removes a pet from its card, and the tray follows', async () => {
    renderAt('/pets');
    fireEvent.click(
      await main().findByRole('button', { name: 'Add to compare: Pet 1' }),
    );

    const shownTray = await screen.findByRole('region', {
      name: 'Pets to compare',
    });
    expect(
      await within(shownTray).findByRole('link', { name: 'Pet 1' }),
    ).toBeTruthy();
    expect(within(shownTray).getByText('1 of 3 selected')).toBeTruthy();

    fireEvent.click(
      main().getByRole('button', { name: 'Remove from compare: Pet 1' }),
    );

    expect(tray()).toBeNull();
    expect(usePetShortlistStore.getState().petIds).toEqual([]);
  });

  it('is hidden while the shortlist is empty', async () => {
    renderAt('/pets');
    await main().findByRole('link', { name: 'Pet 1' });

    expect(tray()).toBeNull();
  });

  it('disables adding a fourth pet and explains the limit', async () => {
    renderAt('/pets');
    for (const index of [1, 2, 3]) {
      fireEvent.click(
        await main().findByRole('button', {
          name: `Add to compare: Pet ${index}`,
        }),
      );
    }

    const full = main().getByRole('button', { name: 'Compare list full' });
    expect((full as HTMLButtonElement).disabled).toBe(true);
    expect(
      within(tray() as HTMLElement).getByText(
        'You can compare up to 3 pets. Remove one to add another.',
      ),
    ).toBeTruthy();

    // Removing one from the tray frees a place.
    fireEvent.click(
      within(tray() as HTMLElement).getByRole('button', {
        name: 'Remove from compare: Pet 2',
      }),
    );

    expect(
      main().getByRole('button', { name: 'Add to compare: Pet 4' }),
    ).toBeTruthy();
    expect(usePetShortlistStore.getState().petIds).toEqual([
      pets[0]._id,
      pets[2]._id,
    ]);
  });

  it("offers no compare button on the user's own pets", async () => {
    renderAt('/pets');
    await main().findByRole('link', { name: 'My pet' });

    expect(
      main().queryByRole('button', { name: 'Add to compare: My pet' }),
    ).toBeNull();
    expect(
      main().getByRole('button', { name: 'Add to compare: Pet 1' }),
    ).toBeTruthy();
  });

  it('keeps the selection across routes, with the same control on the pet page', async () => {
    renderAt('/pets');
    fireEvent.click(
      await main().findByRole('button', { name: 'Add to compare: Pet 1' }),
    );
    fireEvent.click(main().getByRole('link', { name: 'Pet 1' }));

    const remove = await main().findByRole('button', {
      name: 'Remove from compare: Pet 1',
    });
    expect(tray()).not.toBeNull();

    fireEvent.click(remove);
    expect(tray()).toBeNull();

    fireEvent.click(
      main().getByRole('button', { name: 'Add to compare: Pet 1' }),
    );
    expect(tray()).not.toBeNull();
    expect(usePetShortlistStore.getState().petIds).toEqual([pets[0]._id]);
  });

  it("shows no compare button on the user's own pet page", async () => {
    renderAt(`/pets/${ownPet._id}`);
    await main().findByRole('heading', { name: 'My pet' });

    expect(main().queryByRole('button', { name: /compare/i })).toBeNull();
  });

  it('shows no compare buttons on My pets', async () => {
    renderAt('/my-pets');
    await main().findByRole('link', { name: 'My pet' });

    expect(main().queryByRole('button', { name: /compare/i })).toBeNull();
  });

  it('links to the comparison and hides itself there', async () => {
    usePetShortlistStore.setState({ petIds: [pets[1]._id, pets[0]._id] });
    const router = renderAt('/pets');

    const compare = await within(
      await screen.findByRole('region', { name: 'Pets to compare' }),
    ).findByRole('link', { name: 'Compare' });
    expect(compare.getAttribute('href')).toBe(
      `/compare?ids=${pets[1]._id},${pets[0]._id}`,
    );

    fireEvent.click(compare);

    expect(await screen.findByText('Comparison')).toBeTruthy();
    expect(router.state.location.search).toBe(
      `?ids=${pets[1]._id},${pets[0]._id}`,
    );
    expect(tray()).toBeNull();
  });

  it('clears the whole shortlist', async () => {
    usePetShortlistStore.setState({ petIds: [pets[0]._id, pets[1]._id] });
    renderAt('/pets');

    fireEvent.click(
      within(
        await screen.findByRole('region', { name: 'Pets to compare' }),
      ).getByRole('button', { name: 'Clear' }),
    );

    expect(tray()).toBeNull();
    expect(usePetShortlistStore.getState().petIds).toEqual([]);
  });

  it('marks a pet that is no longer available and lets it be removed', async () => {
    const deletedId = 'f'.repeat(24);
    usePetShortlistStore.setState({ petIds: [pets[0]._id, deletedId] });
    renderAt('/pets');

    const shownTray = await screen.findByRole('region', {
      name: 'Pets to compare',
    });
    fireEvent.click(
      await within(shownTray).findByRole('button', {
        name: 'Remove from compare: Unavailable pet',
      }),
    );

    expect(usePetShortlistStore.getState().petIds).toEqual([pets[0]._id]);
  });
});

describe('PetCard', () => {
  // My pets and user profiles render it without `canCompare`.
  it('has no compare button unless the page asks for one', () => {
    render(
      <RouterProvider
        router={createMemoryRouter([
          { path: '/', element: <PetCard pet={pets[0]} /> },
        ])}
      />,
    );

    expect(screen.getByRole('link', { name: 'Pet 1' })).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
