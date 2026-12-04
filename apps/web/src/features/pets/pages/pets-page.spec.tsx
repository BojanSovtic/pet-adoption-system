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
import {
  DEFAULT_PET_PROFILE,
  type Paginated,
  type Pet,
  type User,
} from '@pet-adoption/models';

import '../../../i18n/config';
import { formatDate } from '../../../lib/format-date';
import { getCurrentUser } from '../../auth/api/get-current-user';
import { getPets } from '../api/get-pets';
import { PetsPage } from './pets-page';

vi.mock('../api/get-pets', () => ({ getPets: vi.fn() }));

vi.mock('../../auth/api/get-current-user', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../auth/api/get-current-user')>()),
  getCurrentUser: vi.fn(),
}));

const owner: User = {
  _id: 'owner-1',
  email: 'owner@example.com',
  name: 'Owner',
  role: 'user',
  emailVerified: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const makePet = (index: number): Pet => ({
  _id: `pet-${index}`,
  owner: 'owner-1',
  name: `Pet ${index}`,
  species: 'dog',
  age: 2,
  description: 'A pet.',
  location: 'beograd',
  status: 'available',
  ...DEFAULT_PET_PROFILE,
  hidden: false,
  imageUrl: null,
  images: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
});

const page = (overrides: Partial<Paginated<Pet>> = {}): Paginated<Pet> => ({
  items: [makePet(1), makePet(2)],
  page: 1,
  pageSize: 12,
  totalItems: 2,
  totalPages: 1,
  ...overrides,
});

const renderPage = (url = '/pets') => {
  const router = createMemoryRouter(
    [
      { path: '/pets', element: <PetsPage /> },
      { path: '/pets/new', element: <p>New pet</p> },
      { path: '/pets/:id', element: <p>Pet details</p> },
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

const lastQuery = () => vi.mocked(getPets).mock.lastCall?.[0];

// jsdom does not implement scrollIntoView.
const scrollIntoView = vi.fn();

describe('PetsPage', () => {
  beforeEach(() => {
    scrollIntoView.mockReset();
    Element.prototype.scrollIntoView = scrollIntoView;
    vi.mocked(getPets).mockReset();
    vi.mocked(getPets).mockResolvedValue(page());
    vi.mocked(getCurrentUser).mockReset();
    vi.mocked(getCurrentUser).mockResolvedValue(null);
  });

  describe('"Your pet" indicator', () => {
    // makePet(1) and makePet(2) belong to owner-1; this one to someone else.
    const mixedPage = () =>
      page({
        items: [makePet(1), { ...makePet(2), owner: 'other-1' }],
      });

    it("marks only the signed-in user's pets", async () => {
      vi.mocked(getCurrentUser).mockResolvedValue(owner);
      vi.mocked(getPets).mockResolvedValue(mixedPage());
      renderPage();

      const own = (await screen.findByText('Pet 1')).closest('li');
      await waitFor(() => {
        expect(own?.textContent).toContain('Your pet');
      });
      const other = screen.getByText('Pet 2').closest('li');
      expect(other?.textContent).not.toContain('Your pet');
      expect(screen.getAllByText('Your pet')).toHaveLength(1);
    });

    it('marks nothing for a signed-out visitor', async () => {
      vi.mocked(getPets).mockResolvedValue(mixedPage());
      renderPage();

      await screen.findByText('Pet 1');
      await waitFor(() => expect(getCurrentUser).toHaveBeenCalled());
      expect(screen.queryByText('Your pet')).toBeNull();
    });

    it('marks nothing while the session is still loading', async () => {
      vi.mocked(getCurrentUser).mockReturnValue(new Promise(() => undefined));
      vi.mocked(getPets).mockResolvedValue(mixedPage());
      renderPage();

      await screen.findByText('Pet 1');
      expect(screen.queryByText('Your pet')).toBeNull();
    });
  });

  describe('"Add a pet" action', () => {
    it('is hidden from a signed-out visitor', async () => {
      renderPage();

      await screen.findByText('Pet 1');
      await waitFor(() => expect(getCurrentUser).toHaveBeenCalled());
      expect(screen.queryByRole('link', { name: 'Add a pet' })).toBeNull();
    });

    it('is hidden while the session is still loading', async () => {
      vi.mocked(getCurrentUser).mockReturnValue(new Promise(() => undefined));
      renderPage();

      await screen.findByText('Pet 1');
      expect(screen.queryByRole('link', { name: 'Add a pet' })).toBeNull();
    });

    it('opens the pet form for a signed-in user', async () => {
      vi.mocked(getCurrentUser).mockResolvedValue(owner);
      const router = renderPage();

      fireEvent.click(await screen.findByRole('link', { name: 'Add a pet' }));

      expect(router.state.location.pathname).toBe('/pets/new');
      expect(await screen.findByText('New pet')).toBeTruthy();
    });
  });

  it('requests the page described by the URL', async () => {
    renderPage('/pets?species=cat&status=pending&sort=name&page=2');

    await waitFor(() => {
      expect(lastQuery()).toEqual({
        search: undefined,
        species: 'cat',
        status: 'pending',
        sort: 'name',
        page: 2,
        pageSize: 12,
      });
    });
  });

  it('shows results, the count and no paging for a single page', async () => {
    renderPage();

    expect(await screen.findByText('Pet 1')).toBeTruthy();
    expect(screen.getByText('2 pets found')).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: 'Pagination' })).toBeNull();
  });

  it('shows sex and only the confirmed "good with" answers on cards', async () => {
    vi.mocked(getPets).mockResolvedValue(
      page({
        items: [
          {
            ...makePet(1),
            species: 'rabbit',
            sex: 'female',
            compatibility: { children: 'yes', dogs: 'no', cats: 'unknown' },
          },
        ],
        totalItems: 1,
      }),
    );
    renderPage();

    expect(await screen.findByText('Rabbit · Female · 2 years')).toBeTruthy();
    expect(screen.getByText('Good with children')).toBeTruthy();
    expect(screen.queryByText('Good with dogs')).toBeNull();
    expect(screen.queryByText('Good with cats')).toBeNull();
  });

  it('resets to page 1 when a filter changes', async () => {
    const router = renderPage('/pets?page=3');
    await screen.findByText('Pet 1');

    fireEvent.change(
      screen.getByRole('combobox', { name: 'Filter by species' }),
      {
        target: { value: 'cat' },
      },
    );

    await waitFor(() => {
      expect(lastQuery()).toMatchObject({ species: 'cat', page: 1 });
    });
    expect(router.state.location.search).toBe('?species=cat');
  });

  it('waits for the user to stop typing before searching', async () => {
    const router = renderPage('/pets?page=2');
    await screen.findByText('Pet 1');
    const callsBefore = vi.mocked(getPets).mock.calls.length;

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'm' } });
    fireEvent.change(screen.getByRole('searchbox'), {
      target: { value: 'mil' },
    });

    // Nothing is requested while typing.
    expect(vi.mocked(getPets).mock.calls.length).toBe(callsBefore);

    await waitFor(() => {
      expect(lastQuery()).toMatchObject({ search: 'mil', page: 1 });
    });
    expect(
      vi.mocked(getPets).mock.calls.filter(([query]) => query.search === 'm'),
    ).toHaveLength(0);
    expect(router.state.location.search).toBe('?search=mil');
  });

  it('shows the new search when the list is opened again without leaving it', async () => {
    const router = renderPage('/pets?search=zzz');
    await screen.findByText('Pet 1');
    const searchbox = screen.getByRole('searchbox') as HTMLInputElement;
    expect(searchbox.value).toBe('zzz');

    // E.g. the logo link while the list is open.
    await act(() => router.navigate('/pets'));

    expect(searchbox.value).toBe('');
    await waitFor(() => {
      expect(lastQuery()).toMatchObject({ search: undefined });
    });

    // The old text is not sent again after the pause.
    await act(() => new Promise((resolve) => setTimeout(resolve, 400)));
    expect(router.state.location.search).toBe('');

    await act(() => router.navigate('/pets?search=bello'));

    expect(searchbox.value).toBe('bello');
  });

  it('moves between pages', async () => {
    vi.mocked(getPets).mockResolvedValue(
      page({ totalItems: 30, totalPages: 3 }),
    );
    const router = renderPage();

    expect(await screen.findByText('Page 1 of 3')).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Previous' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    await waitFor(() => {
      expect(lastQuery()).toMatchObject({ page: 2 });
    });
    expect(router.state.location.search).toBe('?page=2');
  });

  it('starts a new page at the top of the results, keeping filters and sort', async () => {
    vi.mocked(getPets).mockResolvedValue(
      page({ totalItems: 30, totalPages: 3 }),
    );
    const router = renderPage('/pets?goodWith=children&sort=age-desc');

    fireEvent.click(await screen.findByRole('button', { name: 'Next' }));

    await waitFor(() => {
      expect(lastQuery()).toMatchObject({
        goodWith: ['children'],
        sort: 'age-desc',
        page: 2,
      });
    });
    expect(router.state.location.search).toBe(
      '?goodWith=children&sort=age-desc&page=2',
    );
    expect(scrollIntoView).toHaveBeenCalledWith({
      block: 'start',
      behavior: 'instant',
    });
    // Keyboard and screen-reader users continue from the result count.
    expect(document.activeElement).toBe(screen.getByText('30 pets found'));
  });

  it('shows when each pet was listed, and nothing for an unreadable date', async () => {
    vi.mocked(getPets).mockResolvedValue(
      page({
        items: [makePet(1), { ...makePet(2), createdAt: 'not-a-date' }],
      }),
    );

    renderPage();

    const listed = await screen.findAllByText(/^Listed /);
    expect(listed).toHaveLength(1);
    expect(listed[0].textContent).toBe(
      `Listed ${formatDate(makePet(1).createdAt, 'en')}`,
    );
    expect(listed[0].getAttribute('datetime')).toBe(makePet(1).createdAt);
  });

  describe('location', () => {
    it('shows the city on cards, and nothing for a pet without one', async () => {
      vi.mocked(getPets).mockResolvedValue(
        page({ items: [makePet(1), { ...makePet(2), location: null }] }),
      );

      renderPage();

      const card = async (name: string) =>
        (await screen.findByRole('link', { name })).closest(
          '[data-slot="card"]',
        ) as HTMLElement;

      // Screen readers hear "Location: Belgrade".
      expect(
        within(await card('Pet 1')).getByText('Belgrade').textContent,
      ).toBe('Location: Belgrade');
      // The legacy pet still shows its listing date, without a dangling "·".
      const legacyCard = await card('Pet 2');
      expect(within(legacyCard).queryByText('Belgrade')).toBeNull();
      expect(within(legacyCard).queryByText('·')).toBeNull();
      expect(within(legacyCard).getByText(/^Listed /)).toBeTruthy();
    });

    it('filters by city from page 1, keeping the other filters and the sort', async () => {
      const router = renderPage('/pets?species=dog&sort=age&page=3');
      await screen.findByText('Pet 1');
      const city = screen.getByRole('combobox', { name: 'Filter by city' });

      fireEvent.change(city, { target: { value: 'novi-sad' } });

      await waitFor(() => {
        expect(lastQuery()).toMatchObject({
          species: 'dog',
          location: 'novi-sad',
          sort: 'age',
          page: 1,
        });
      });
      expect(router.state.location.search).toBe(
        '?species=dog&location=novi-sad&sort=age',
      );
      expect(
        screen.getByRole('button', { name: 'Remove filter: Novi Sad' }),
      ).toBeTruthy();
    });

    it('can be removed as a chip, showing all cities again', async () => {
      const router = renderPage('/pets?location=nis&page=2');
      await screen.findByText('Pet 1');

      fireEvent.click(
        screen.getByRole('button', { name: 'Remove filter: Niš' }),
      );

      await waitFor(() => {
        expect(router.state.location.search).toBe('');
      });
      expect(lastQuery()).toMatchObject({ location: undefined, page: 1 });
      expect(
        (
          screen.getByRole('combobox', {
            name: 'Filter by city',
          }) as HTMLSelectElement
        ).value,
      ).toBe('');
    });

    it('is restored by the Back button after opening a pet', async () => {
      const router = renderPage('/pets?location=kragujevac');

      fireEvent.click(await screen.findByRole('link', { name: 'Pet 1' }));
      expect(await screen.findByText('Pet details')).toBeTruthy();

      await router.navigate(-1);

      await waitFor(() => {
        expect(
          (
            screen.getByRole('combobox', {
              name: 'Filter by city',
            }) as HTMLSelectElement
          ).value,
        ).toBe('kragujevac');
      });
      expect(lastQuery()).toMatchObject({ location: 'kragujevac' });
    });

    it('ignores an unknown city in the URL', async () => {
      renderPage('/pets?location=atlantis');
      await screen.findByText('Pet 1');

      expect(lastQuery()).toMatchObject({ location: undefined });
      expect(screen.queryByText('Active filters:')).toBeNull();
    });
  });

  it('offers every sort order and resets to page 1 when it changes', async () => {
    const router = renderPage('/pets?page=2');
    await screen.findByText('Pet 1');
    const sort = screen.getByRole('combobox', { name: 'Sort by' });

    expect(
      Array.from((sort as HTMLSelectElement).options, (option) => option.text),
    ).toEqual([
      'Listed: newest first',
      'Listed: oldest first',
      'Name: A–Z',
      'Name: Z–A',
      'Age: youngest first',
      'Age: oldest first',
    ]);

    fireEvent.change(sort, { target: { value: 'age-desc' } });

    await waitFor(() => {
      expect(lastQuery()).toMatchObject({ sort: 'age-desc', page: 1 });
    });
    expect(router.state.location.search).toBe('?sort=age-desc');
  });

  describe('more filters', () => {
    it('are collapsed by default and open on request', async () => {
      renderPage();
      await screen.findByText('Pet 1');
      const toggle = screen.getByRole('button', { name: /More filters/ });

      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      expect(
        screen.queryByRole('group', { name: 'Gets along with' }),
      ).toBeNull();

      fireEvent.click(toggle);

      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      expect(
        screen.getByRole('group', { name: 'Gets along with' }),
      ).toBeTruthy();
    });

    it('are open, with their count, when the URL already uses them', async () => {
      renderPage('/pets?sex=female&goodWith=dogs,cats');
      await screen.findByText('Pet 1');

      expect(
        screen
          .getByRole('button', { name: 'More filters (2)' })
          .getAttribute('aria-expanded'),
      ).toBe('true');
      expect(
        (screen.getByRole('checkbox', { name: 'Dogs' }) as HTMLInputElement)
          .checked,
      ).toBe(true);
      expect(
        (screen.getByRole('combobox', { name: 'Sex' }) as HTMLSelectElement)
          .value,
      ).toBe('female');
    });

    it('apply each choice to the request and the URL, from page 1', async () => {
      const router = renderPage('/pets?page=3');
      await screen.findByText('Pet 1');
      fireEvent.click(screen.getByRole('button', { name: 'More filters' }));

      fireEvent.click(screen.getByRole('checkbox', { name: 'Cats' }));
      fireEvent.click(screen.getByRole('checkbox', { name: 'Children' }));
      fireEvent.change(screen.getByRole('combobox', { name: 'Sex' }), {
        target: { value: 'male' },
      });
      fireEvent.change(screen.getByRole('combobox', { name: 'Minimum age' }), {
        target: { value: '2' },
      });
      fireEvent.change(screen.getByRole('combobox', { name: 'Maximum age' }), {
        target: { value: '8' },
      });
      fireEvent.change(
        screen.getByRole('combobox', { name: 'Can stay home alone' }),
        { target: { value: 'part-day' } },
      );

      await waitFor(() => {
        expect(lastQuery()).toMatchObject({
          goodWith: ['children', 'cats'],
          sex: 'male',
          ageMin: 2,
          ageMax: 8,
          aloneTime: 'part-day',
          page: 1,
        });
      });
      expect(router.state.location.search).toBe(
        '?sex=male&goodWith=children%2Ccats&ageMin=2&ageMax=8&aloneTime=part-day',
      );
    });

    it('only offer age bounds that keep the range valid', async () => {
      renderPage('/pets?ageMin=3&ageMax=5');
      await screen.findByText('Pet 1');

      const values = (name: string) =>
        Array.from(
          (screen.getByRole('combobox', { name }) as HTMLSelectElement).options,
          (option) => option.value,
        ).filter(Boolean);

      expect(values('Minimum age')).toEqual(['1', '2', '3', '4', '5']);
      expect(values('Maximum age')).toEqual([
        '3',
        '4',
        '5',
        '6',
        '7',
        '8',
        '9',
        '10',
        '12',
        '15',
        '20',
      ]);
    });
  });

  describe('active filters', () => {
    it('are listed and can be removed one at a time', async () => {
      const router = renderPage(
        '/pets?species=dog&goodWith=children,dogs&ageMax=0&sort=name&page=2',
      );
      await screen.findByText('Pet 1');

      for (const name of [
        'Remove filter: Dog',
        'Remove filter: Good with children',
        'Remove filter: Good with dogs',
        'Remove filter: Under 1 year',
      ]) {
        expect(screen.getByRole('button', { name })).toBeTruthy();
      }

      fireEvent.click(
        screen.getByRole('button', {
          name: 'Remove filter: Good with children',
        }),
      );

      await waitFor(() => {
        expect(router.state.location.search).toBe(
          '?species=dog&goodWith=dogs&ageMax=0&sort=name',
        );
      });
    });

    it('clears all at once, including the search, but keeps the sort', async () => {
      const router = renderPage(
        '/pets?search=max&status=available&aloneTime=short&sort=age',
      );
      await screen.findByText('Pet 1');

      fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));

      await waitFor(() => {
        expect(router.state.location.search).toBe('?sort=age');
      });
      expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe(
        '',
      );
      expect(screen.queryByText('Active filters:')).toBeNull();
    });

    it('offers no "Clear all" for a single filter', async () => {
      renderPage('/pets?sex=male');
      await screen.findByText('Pet 1');

      expect(
        screen.getByRole('button', { name: 'Remove filter: Male' }),
      ).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Clear all' })).toBeNull();
    });

    it('clear the search box when the search is removed', async () => {
      const router = renderPage('/pets?search=max');
      await screen.findByText('Pet 1');

      fireEvent.click(
        screen.getByRole('button', { name: 'Remove filter: Name: “max”' }),
      );

      await waitFor(() => {
        expect(router.state.location.search).toBe('');
      });
      expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe(
        '',
      );
    });
  });

  it('remembers the list state when a pet is opened', async () => {
    vi.mocked(getPets).mockResolvedValue(
      page({ page: 2, totalItems: 30, totalPages: 3 }),
    );
    const router = renderPage('/pets?species=dog&page=2');

    fireEvent.click(await screen.findByRole('link', { name: 'Pet 1' }));

    expect(await screen.findByText('Pet details')).toBeTruthy();
    expect(router.state.location.pathname).toBe('/pets/pet-1');
    expect(router.state.location.state).toEqual({
      petListSearch: '?species=dog&page=2',
    });

    // The browser Back button still returns to the same page.
    await router.navigate(-1);
    expect(await screen.findByText('Page 2 of 3')).toBeTruthy();
    expect(router.state.location.search).toBe('?species=dog&page=2');
  });

  it('distinguishes "no pets yet" from "no matches"', async () => {
    vi.mocked(getPets).mockResolvedValue(
      page({ items: [], totalItems: 0, totalPages: 0 }),
    );

    renderPage();
    expect(
      await screen.findByText('No pets are currently available.'),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
  });

  it('offers to clear filters when nothing matches', async () => {
    vi.mocked(getPets).mockResolvedValue(
      page({ items: [], totalItems: 0, totalPages: 0 }),
    );
    const router = renderPage('/pets?species=cat&sort=name');

    fireEvent.click(
      await screen.findByRole('button', { name: 'Clear filters' }),
    );

    // Filters are cleared; the chosen sort order is kept.
    await waitFor(() => {
      expect(router.state.location.search).toBe('?sort=name');
    });
  });

  it('shows API errors', async () => {
    const { ApiError } = await import('../../../lib/api-client');
    vi.mocked(getPets).mockRejectedValue(new ApiError(0, 'NETWORK_ERROR'));

    renderPage();

    expect(
      await screen.findByText(
        'The server could not be reached. Check your connection and try again.',
      ),
    ).toBeTruthy();
  });
});
