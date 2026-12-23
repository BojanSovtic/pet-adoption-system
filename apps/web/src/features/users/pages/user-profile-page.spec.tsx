import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_PET_PROFILE,
  type Pet,
  type PublicUserProfile,
  type Rating,
  type User,
} from '@pet-adoption/models';

import { i18n } from '../../../i18n/config';
import { ApiError } from '../../../lib/api-client';
import { pageOf } from '../../../lib/testing/page-of';
import { getCurrentUser } from '../../auth/api/get-current-user';
import { getUserPets, getUserProfile, getUserRatings } from '../api/users';
import { UserProfilePage } from './user-profile-page';

vi.mock('../api/users', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/users')>()),
  getUserProfile: vi.fn(),
  getUserPets: vi.fn(),
  getUserRatings: vi.fn(),
}));

vi.mock('../../auth/api/get-current-user', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../auth/api/get-current-user')>()),
  getCurrentUser: vi.fn(),
}));

const viewer: User = {
  _id: 'viewer-1',
  email: 'viewer@example.com',
  name: 'Marko',
  role: 'user',
  emailVerified: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const pet: Pet = {
  _id: 'pet-1',
  owner: 'owner-1',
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

const profile: PublicUserProfile = {
  _id: 'owner-1',
  name: 'Ana',
  memberSince: '2026-01-01T00:00:00.000Z',
  ratingSummary: { average: 4.5, count: 2 },
};

const rating = (overrides: Partial<Rating> = {}): Rating => ({
  _id: 'rating-1',
  score: 4,
  comment: 'Answered every question quickly.',
  raterRole: 'adopter',
  rater: { _id: 'rater-1', name: 'Jelena' },
  createdAt: '2026-03-01T00:00:00.000Z',
  ...overrides,
});

const renderProfile = (
  user: User | null,
  id = 'owner-1',
  search = '',
): ReturnType<typeof createMemoryRouter> => {
  vi.mocked(getCurrentUser).mockResolvedValue(user);

  const router = createMemoryRouter(
    [
      { path: '/users/:id', element: <UserProfilePage /> },
      { path: '/login', element: <p>Login page</p> },
    ],
    { initialEntries: [`/users/${id}${search}`] },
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

const ratingsSection = async () =>
  screen.findByRole('region', { name: 'Ratings' });

describe('UserProfilePage', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    await i18n.changeLanguage('en');
    vi.mocked(getUserProfile).mockResolvedValue(profile);
    vi.mocked(getUserPets).mockResolvedValue(pageOf([pet]));
    vi.mocked(getUserRatings).mockResolvedValue(pageOf([rating()]));
  });

  it('shows the name, member-since date and listed pets', async () => {
    renderProfile(viewer);

    expect(await screen.findByRole('heading', { name: 'Ana' })).toBeTruthy();
    expect(screen.getByText(/Member since/)).toBeTruthy();
    const petLink = await screen.findByRole('link', { name: 'Milo' });
    expect(petLink.getAttribute('href')).toBe('/pets/pet-1');
    expect(screen.queryByText(/Your pet/)).toBeNull();
    expect(screen.queryByText(/This is how other members/)).toBeNull();
  });

  it('explains that the own profile is what others see', async () => {
    vi.mocked(getUserProfile).mockResolvedValue({
      ...profile,
      _id: viewer._id,
      name: viewer.name,
    });
    renderProfile(viewer, viewer._id);

    expect(
      await screen.findByText(/This is how other members see your profile/),
    ).toBeTruthy();
  });

  it("offers a way to report another member's profile", async () => {
    renderProfile(viewer);

    fireEvent.click(
      await screen.findByRole('button', { name: 'Report member' }),
    );

    expect(screen.getByRole('heading', { name: 'Report Ana' })).toBeTruthy();
  });

  it('offers no report action on the own profile', async () => {
    vi.mocked(getUserProfile).mockResolvedValue({
      ...profile,
      _id: viewer._id,
      name: viewer.name,
    });
    renderProfile(viewer, viewer._id);

    expect(
      await screen.findByRole('heading', { name: viewer.name }),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Report member' })).toBeNull();
  });

  it('shows an empty state when no pets are listed', async () => {
    vi.mocked(getUserPets).mockResolvedValue(pageOf([]));
    renderProfile(viewer);

    expect(
      await screen.findByText('Ana has no pets listed for adoption right now.'),
    ).toBeTruthy();
  });

  it('shows "not found" for an unknown user', async () => {
    vi.mocked(getUserProfile).mockRejectedValue(
      new ApiError(404, 'USER_NOT_FOUND'),
    );
    renderProfile(viewer);

    expect(
      await screen.findByRole('heading', { name: 'Profile not found' }),
    ).toBeTruthy();
  });

  it('sends signed-out visitors to the login page', async () => {
    renderProfile(null);

    expect(await screen.findByText('Login page')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Report member' })).toBeNull();
    expect(getUserProfile).not.toHaveBeenCalled();
    expect(getUserRatings).not.toHaveBeenCalled();
  });

  describe('ratings', () => {
    it('shows the average and the count under the name, spoken as "out of 5"', async () => {
      renderProfile(viewer);

      await screen.findByRole('heading', { name: 'Ana' });
      expect(screen.getByText('4.5 out of 5')).toBeTruthy();
      expect(screen.getByText('2 ratings')).toBeTruthy();
    });

    it('formats the average in the reader’s language', async () => {
      await i18n.changeLanguage('sr');
      renderProfile(viewer);

      expect(await screen.findByText('4,5 od 5')).toBeTruthy();
      expect(screen.getByText('2 ocene')).toBeTruthy();
    });

    it('says "No ratings yet" and shows an empty list without ratings', async () => {
      vi.mocked(getUserProfile).mockResolvedValue({
        ...profile,
        ratingSummary: { average: null, count: 0 },
      });
      vi.mocked(getUserRatings).mockResolvedValue(pageOf([]));
      renderProfile(viewer);

      expect(await screen.findByText('No ratings yet')).toBeTruthy();
      expect(await screen.findByText('Ana has no ratings yet.')).toBeTruthy();
      expect(screen.queryByText(/out of 5/)).toBeNull();
    });

    it('lists each rating with the rater, their side, the score, comment and date', async () => {
      vi.mocked(getUserRatings).mockResolvedValue(
        pageOf([
          rating(),
          rating({
            _id: 'rating-2',
            score: 5,
            comment: undefined,
            raterRole: 'owner',
            rater: { _id: 'rater-2', name: 'Luka' },
          }),
        ]),
      );
      renderProfile(viewer);

      const section = await ratingsSection();
      // The skeleton is a list too: wait for the loaded ratings.
      await within(section).findByText('Answered every question quickly.');
      const items = within(section).getAllByRole('listitem');

      expect(items).toHaveLength(2);
      const [first, second] = items;
      expect(
        within(first)
          .getByRole('link', { name: 'Jelena' })
          .getAttribute('href'),
      ).toBe('/users/rater-1');
      expect(within(first).getByText('as adopter')).toBeTruthy();
      expect(within(first).getByText('4 out of 5')).toBeTruthy();
      expect(
        within(first).getByText('Answered every question quickly.'),
      ).toBeTruthy();
      expect(within(first).getByText(/2026/)).toBeTruthy();
      expect(within(second).getByText('as owner')).toBeTruthy();
      expect(within(second).getByText('5 out of 5')).toBeTruthy();
      // Never which pet the adoption was about.
      expect(within(section).queryByText('Milo')).toBeNull();
    });

    it('announces loading while the ratings arrive', async () => {
      vi.mocked(getUserRatings).mockReturnValue(new Promise(() => undefined));
      renderProfile(viewer);

      expect(await screen.findByText('Loading ratings...')).toBeTruthy();
    });

    it('shows an error with a retry', async () => {
      vi.mocked(getUserRatings).mockRejectedValueOnce(
        new ApiError(500, 'INTERNAL_SERVER_ERROR'),
      );
      renderProfile(viewer);

      const section = await ratingsSection();
      const alert = await within(section).findByRole('alert');
      expect(alert.textContent).toContain('Something went wrong.');

      fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));

      expect(
        await within(section).findByText('Answered every question quickly.'),
      ).toBeTruthy();
    });

    it('pages the ratings in their own URL parameter, keeping the pet page', async () => {
      vi.mocked(getUserRatings).mockResolvedValue(
        pageOf([rating()], { totalItems: 12, totalPages: 2 }),
      );
      const router = renderProfile(viewer, 'owner-1', '?page=2');

      const section = await ratingsSection();
      fireEvent.click(
        await within(section).findByRole('button', { name: /Next/ }),
      );

      await vi.waitFor(() =>
        expect(getUserRatings).toHaveBeenLastCalledWith('owner-1', {
          page: 2,
        }),
      );
      const params = new URLSearchParams(router.state.location.search);
      expect(params.get('ratingsPage')).toBe('2');
      expect(params.get('page')).toBe('2');
      expect(getUserPets).toHaveBeenLastCalledWith('owner-1', { page: 2 });
    });

    it('offers the first page past the end', async () => {
      vi.mocked(getUserRatings).mockImplementation(async (_id, { page }) =>
        page === 1
          ? pageOf([rating()])
          : pageOf([], { page, totalItems: 1, totalPages: 1 }),
      );
      renderProfile(viewer, 'owner-1', '?ratingsPage=5');

      const section = await ratingsSection();
      fireEvent.click(
        await within(section).findByRole('button', {
          name: 'Go to the first page',
        }),
      );

      expect(
        await within(section).findByText('Answered every question quickly.'),
      ).toBeTruthy();
    });
  });
});
