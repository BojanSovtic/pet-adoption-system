import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PET_PROFILE, type Pet, type User } from '@pet-adoption/models';

import '../../../i18n/config';
import { ApiError } from '../../../lib/api-client';
import { pageOf } from '../../../lib/testing/page-of';
import { getCurrentUser } from '../../auth/api/get-current-user';
import { deletePet } from '../api/delete-pet';
import { getMyPets } from '../api/get-my-pets';
import { MyPetsPage } from './my-pets-page';

vi.mock('../api/get-my-pets', () => ({ getMyPets: vi.fn() }));
vi.mock('../api/delete-pet', () => ({ deletePet: vi.fn() }));

vi.mock('../../auth/api/get-current-user', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../auth/api/get-current-user')>()),
  getCurrentUser: vi.fn(),
}));

const owner: User = {
  _id: 'owner-1',
  email: 'ana@example.com',
  name: 'Ana',
  role: 'user',
  emailVerified: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const makePet = (id: string, name: string, extra: Partial<Pet> = {}): Pet => ({
  _id: id,
  owner: owner._id,
  name,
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
  ...extra,
});

const renderPage = (user: User | null, initialEntry = '/my-pets') => {
  vi.mocked(getCurrentUser).mockResolvedValue(user);

  const router = createMemoryRouter(
    [
      { path: '/my-pets', element: <MyPetsPage /> },
      { path: '/login', element: <p>Login page</p> },
      { path: '/pets', element: <p>Pet list</p> },
    ],
    { initialEntries: [initialEntry] },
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

const defaultQuery = {
  search: undefined,
  status: undefined,
  sort: 'newest',
  page: 1,
  pageSize: 12,
};

const lastQuery = () => vi.mocked(getMyPets).mock.lastCall?.[0];

const itemOf = (name: string) =>
  screen.getByRole('link', { name }).closest('li') as HTMLElement;

// jsdom does not implement scrollIntoView.
const scrollIntoView = vi.fn();

describe('MyPetsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Element.prototype.scrollIntoView = scrollIntoView;
  });

  describe('search, status filter and sorting', () => {
    const twoPages = () =>
      pageOf([makePet('pet-1', 'Milo')], { totalItems: 13, totalPages: 2 });

    it('searches by name after a pause in typing, trimmed, from page 1', async () => {
      vi.mocked(getMyPets).mockResolvedValue(twoPages());
      const router = renderPage(owner, '/my-pets?page=2');
      await screen.findByRole('link', { name: 'Milo' });
      const callsBefore = vi.mocked(getMyPets).mock.calls.length;

      fireEvent.change(screen.getByRole('searchbox'), {
        target: { value: 'm' },
      });
      fireEvent.change(screen.getByRole('searchbox'), {
        target: { value: '  Mil ' },
      });
      // Nothing is requested while typing.
      expect(vi.mocked(getMyPets).mock.calls.length).toBe(callsBefore);

      await waitFor(() => {
        expect(lastQuery()).toMatchObject({ search: 'Mil', page: 1 });
      });
      expect(router.state.location.search).toBe('?search=Mil');
      expect(
        screen.getByRole('button', { name: 'Remove filter: Name: “Mil”' }),
      ).toBeTruthy();
    });

    it('combines the status filter and sort with the search, from page 1', async () => {
      vi.mocked(getMyPets).mockResolvedValue(twoPages());
      const router = renderPage(owner, '/my-pets?search=mi&page=2');
      await screen.findByRole('link', { name: 'Milo' });

      fireEvent.change(
        screen.getByRole('combobox', { name: 'Filter by status' }),
        { target: { value: 'adopted' } },
      );
      fireEvent.change(screen.getByRole('combobox', { name: 'Sort by' }), {
        target: { value: 'name-desc' },
      });

      await waitFor(() => {
        expect(lastQuery()).toEqual({
          search: 'mi',
          status: 'adopted',
          sort: 'name-desc',
          page: 1,
          pageSize: 12,
        });
      });
      expect(router.state.location.search).toBe(
        '?search=mi&status=adopted&sort=name-desc',
      );
      // The active status is shown as a chip as well as in the select.
      expect(
        screen.getByRole('button', { name: 'Remove filter: Adopted' }),
      ).toBeTruthy();
    });

    it('offers all statuses and only the date and name sorts', async () => {
      vi.mocked(getMyPets).mockResolvedValue(pageOf([makePet('p', 'Milo')]));
      renderPage(owner);
      await screen.findByRole('link', { name: 'Milo' });

      const optionsOf = (name: string) =>
        within(screen.getByRole('combobox', { name }))
          .getAllByRole('option')
          .map((option) => option.textContent);

      expect(optionsOf('Filter by status')).toEqual([
        'All statuses',
        'Available',
        'Pending',
        'Adopted',
      ]);
      expect(optionsOf('Sort by')).toEqual([
        'Listed: newest first',
        'Listed: oldest first',
        'Name: A–Z',
        'Name: Z–A',
      ]);
    });

    it('restores the state from the URL and ignores invalid values', async () => {
      vi.mocked(getMyPets).mockResolvedValue(twoPages());
      renderPage(owner, '/my-pets?search=lu&status=pending&sort=name&page=2');
      await screen.findByRole('link', { name: 'Milo' });

      expect(lastQuery()).toEqual({
        search: 'lu',
        status: 'pending',
        sort: 'name',
        page: 2,
        pageSize: 12,
      });
      expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe(
        'lu',
      );
      expect(
        (
          screen.getByRole('combobox', {
            name: 'Filter by status',
          }) as HTMLSelectElement
        ).value,
      ).toBe('pending');
    });

    it('shows the new search when the page is opened again without leaving it', async () => {
      vi.mocked(getMyPets).mockResolvedValue(twoPages());
      const router = renderPage(owner, '/my-pets?search=zzz');
      await screen.findByRole('link', { name: 'Milo' });
      const searchbox = screen.getByRole('searchbox') as HTMLInputElement;
      expect(searchbox.value).toBe('zzz');

      // E.g. "My pets" in the account menu while the page is open.
      await act(() => router.navigate('/my-pets'));

      expect(searchbox.value).toBe('');
      await waitFor(() => {
        expect(lastQuery()).toEqual(defaultQuery);
      });
      await act(() => new Promise((resolve) => setTimeout(resolve, 400)));
      expect(router.state.location.search).toBe('');
    });

    it('falls back to the defaults for unknown status and sort values', async () => {
      vi.mocked(getMyPets).mockResolvedValue(pageOf([makePet('p', 'Milo')]));
      renderPage(owner, '/my-pets?status=lost&sort=age&page=abc');
      await screen.findByRole('link', { name: 'Milo' });

      expect(lastQuery()).toEqual(defaultQuery);
    });

    it('keeps search, status and sort when moving between pages', async () => {
      vi.mocked(getMyPets).mockResolvedValue(twoPages());
      const router = renderPage(owner, '/my-pets?search=mi&status=available');

      fireEvent.click(await screen.findByRole('button', { name: 'Next' }));

      await waitFor(() => {
        expect(lastQuery()).toMatchObject({
          search: 'mi',
          status: 'available',
          page: 2,
        });
      });
      expect(router.state.location.search).toBe(
        '?search=mi&status=available&page=2',
      );
      expect(scrollIntoView).toHaveBeenCalled();
    });

    it('explains an empty result and clears the filters, keeping the sort', async () => {
      vi.mocked(getMyPets).mockImplementation(async (query) =>
        query.search || query.status
          ? pageOf([])
          : pageOf([makePet('pet-1', 'Milo')]),
      );
      const router = renderPage(
        owner,
        '/my-pets?search=zzz&status=adopted&sort=oldest',
      );

      expect(
        await screen.findByText(
          'None of your pets match your search and filters.',
        ),
      ).toBeTruthy();
      // Not the "no pets yet" invitation: the owner has pets.
      expect(screen.queryByText("You haven't added any pets yet")).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));

      expect(await screen.findByRole('link', { name: 'Milo' })).toBeTruthy();
      expect(lastQuery()).toEqual({ ...defaultQuery, sort: 'oldest' });
      expect(router.state.location.search).toBe('?sort=oldest');
      expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe(
        '',
      );
    });

    it('removes one filter with its chip, keeping the other', async () => {
      vi.mocked(getMyPets).mockResolvedValue(pageOf([makePet('p', 'Milo')]));
      const router = renderPage(owner, '/my-pets?search=mi&status=available');
      await screen.findByRole('link', { name: 'Milo' });

      fireEvent.click(
        screen.getByRole('button', { name: 'Remove filter: Name: “mi”' }),
      );

      await waitFor(() => {
        expect(router.state.location.search).toBe('?status=available');
      });
      expect(lastQuery()).toMatchObject({
        search: undefined,
        status: 'available',
      });
    });

    it('hides the search and filters for someone without any pets', async () => {
      vi.mocked(getMyPets).mockResolvedValue(pageOf([]));
      renderPage(owner);

      await screen.findByText("You haven't added any pets yet");
      expect(screen.queryByRole('search')).toBeNull();
    });
  });

  it('shows adopted pets as read-only, with the reason', async () => {
    vi.mocked(getMyPets).mockResolvedValue(
      pageOf([
        makePet('pet-1', 'Milo', { status: 'pending' }),
        makePet('pet-2', 'Luna', { status: 'adopted' }),
      ]),
    );
    renderPage(owner);
    await screen.findByRole('link', { name: 'Luna' });

    // Pending pets can still be edited.
    expect(
      within(itemOf('Milo')).getByRole('link', { name: /^Edit\W*Milo$/ }),
    ).toBeTruthy();

    const luna = itemOf('Luna');
    expect(within(luna).queryByRole('link', { name: /^Edit/ })).toBeNull();
    const edit = within(luna).getByRole('button', {
      name: /^Edit\W*Luna$/,
    }) as HTMLButtonElement;
    const remove = within(luna).getByRole('button', {
      name: 'Delete',
    }) as HTMLButtonElement;
    expect(edit.disabled).toBe(true);
    expect(remove.disabled).toBe(true);
    const hint = document.getElementById(
      edit.getAttribute('aria-describedby') ?? '',
    );
    expect(hint?.textContent).toBe(
      "Adopted: an application was accepted, so this listing can't be edited or deleted.",
    );
    expect(remove.getAttribute('aria-describedby')).toBe(hint?.id);
  });

  it('sends signed-out visitors to the login page without loading pets', async () => {
    renderPage(null);

    expect(await screen.findByText('Login page')).toBeTruthy();
    expect(getMyPets).not.toHaveBeenCalled();
  });

  it('lists the pets the API returns for the session user, with their status and actions', async () => {
    vi.mocked(getMyPets).mockResolvedValue(
      pageOf([
        makePet('pet-1', 'Milo'),
        makePet('pet-2', 'Luna', { status: 'adopted', hidden: true }),
      ]),
    );
    renderPage(owner);

    expect(await screen.findByRole('link', { name: 'Milo' })).toBeTruthy();
    // No user id is sent: the API uses the session.
    expect(getMyPets).toHaveBeenCalledWith(defaultQuery);
    expect(screen.getByText('2 pets')).toBeTruthy();

    const milo = itemOf('Milo');
    expect(within(milo).getByText('Available')).toBeTruthy();
    expect(
      within(milo)
        .getByRole('link', { name: /^Edit\W*Milo$/ })
        .getAttribute('href'),
    ).toBe('/pets/pet-1/edit');

    const luna = itemOf('Luna');
    expect(within(luna).getByText('Adopted')).toBeTruthy();
    expect(
      within(luna).getByText(/Hidden by the site administrators/),
    ).toBeTruthy();
  });

  it('shows an empty state with a way to add the first pet', async () => {
    vi.mocked(getMyPets).mockResolvedValue(pageOf([]));
    renderPage(owner);

    expect(
      await screen.findByText("You haven't added any pets yet"),
    ).toBeTruthy();
    const addLinks = screen.getAllByRole('link', { name: 'Add a pet' });
    expect(addLinks.length).toBeGreaterThan(0);
    for (const link of addLinks) {
      expect(link.getAttribute('href')).toBe('/pets/new');
    }
  });

  it('shows an error with a retry button', async () => {
    vi.mocked(getMyPets)
      .mockRejectedValueOnce(new ApiError(0, 'NETWORK_ERROR'))
      .mockResolvedValue(pageOf([]));
    renderPage(owner);

    expect((await screen.findByRole('alert')).textContent).toContain(
      'The server could not be reached.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(
      await screen.findByText("You haven't added any pets yet"),
    ).toBeTruthy();
  });

  it('disables Delete for pets with open or accepted applications and says why', async () => {
    vi.mocked(getMyPets).mockResolvedValue(
      pageOf([makePet('pet-1', 'Milo', { status: 'pending' })]),
    );
    renderPage(owner);

    await screen.findByRole('link', { name: 'Milo' });
    const deleteButton = within(itemOf('Milo')).getByRole('button', {
      name: 'Delete',
    }) as HTMLButtonElement;

    expect(deleteButton.disabled).toBe(true);
    expect(
      document.getElementById(
        deleteButton.getAttribute('aria-describedby') ?? '',
      )?.textContent,
    ).toBe(
      "Can't be deleted while applications are waiting for your decision.",
    );
  });

  it('deletes a pet after confirmation and stays on the page', async () => {
    vi.mocked(getMyPets)
      .mockResolvedValueOnce(pageOf([makePet('pet-1', 'Milo')]))
      .mockResolvedValue(pageOf([]));
    vi.mocked(deletePet).mockResolvedValue(undefined);
    const router = renderPage(owner);

    await screen.findByRole('link', { name: 'Milo' });
    fireEvent.click(
      within(itemOf('Milo')).getByRole('button', { name: 'Delete' }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, delete' }));

    await waitFor(() => expect(deletePet).toHaveBeenCalledWith('pet-1'));
    expect(
      await screen.findByText("You haven't added any pets yet"),
    ).toBeTruthy();
    expect(router.state.location.pathname).toBe('/my-pets');
  });
});
