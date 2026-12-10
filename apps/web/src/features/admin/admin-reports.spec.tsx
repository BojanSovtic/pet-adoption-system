import { QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MODERATION_REASON_MAX_LENGTH,
  type AdminReport,
  type AdminStats,
  type Paginated,
  type User,
} from '@pet-adoption/models';

import { queryClient } from '../../app/query-client';
import { i18n } from '../../i18n/config';
import { ApiError } from '../../lib/api-client';
import { pageOf } from '../../lib/testing/page-of';
import { getCurrentUser } from '../auth/api/get-current-user';
import {
  adminQueryKeys,
  dismissReport,
  getAdminReports,
  getAdminStats,
  resolveReport,
} from './api/admin';
import { AdminLayout } from './components/admin-layout';
import { AdminDashboardPage } from './pages/admin-dashboard-page';
import { AdminReportsPage } from './pages/admin-reports-page';

vi.mock('./api/admin', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api/admin')>()),
  getAdminStats: vi.fn(),
  getAdminReports: vi.fn(),
  resolveReport: vi.fn(),
  dismissReport: vi.fn(),
}));

vi.mock('../auth/api/get-current-user', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../auth/api/get-current-user')>()),
  getCurrentUser: vi.fn(),
}));

const admin: User = {
  _id: 'admin-1',
  email: 'ana@example.com',
  name: 'Ana',
  role: 'admin',
  emailVerified: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const marko = { _id: 'member-1', name: 'Marko', email: 'marko@example.com' };
const jelena = { _id: 'member-2', name: 'Jelena', email: 'jelena@example.com' };

const memberReport = (overrides: Partial<AdminReport> = {}): AdminReport => ({
  _id: 'report-1',
  targetType: 'user',
  targetUser: marko,
  targetPet: null,
  reporter: jelena,
  reason: 'scam',
  comment: 'Asked me to pay\nbefore meeting.',
  status: 'open',
  createdAt: '2026-03-01T00:00:00.000Z',
  closedBy: null,
  closedAt: null,
  ...overrides,
});

const petReport = (overrides: Partial<AdminReport> = {}): AdminReport =>
  memberReport({
    _id: 'report-2',
    targetType: 'pet',
    targetPet: { _id: 'pet-1', name: 'Luna' },
    reason: 'animal_welfare',
    comment: undefined,
    ...overrides,
  });

const stats: AdminStats = {
  users: { total: 4, admins: 1, suspended: 0 },
  pets: { total: 14, hidden: 0, available: 9, pending: 3, adopted: 2 },
  applications: {
    total: 13,
    pending: 5,
    accepted: 2,
    rejected: 4,
    withdrawn: 2,
  },
  reports: { open: 3 },
  recentActivity: [],
};

const renderAt = (path: string) => {
  vi.mocked(getCurrentUser).mockResolvedValue(admin);

  const router = createMemoryRouter(
    [
      {
        path: '/admin',
        element: <AdminLayout />,
        children: [
          { index: true, element: <AdminDashboardPage /> },
          { path: 'reports', element: <AdminReportsPage /> },
          { path: 'users', element: <p>Users page</p> },
        ],
      },
      { path: '/pets/:id', element: <p>Pet page</p> },
    ],
    { initialEntries: [path] },
  );

  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );

  return router;
};

const lastQuery = () => vi.mocked(getAdminReports).mock.lastCall?.[0];
const row = async (text: string) =>
  (await screen.findByText(text)).closest('li') as HTMLElement;
/** Label/value pairs of a report, e.g. ["Reported by", "Jelena (…)"]. */
const facts = (item: HTMLElement) =>
  within(item)
    .getAllByRole('term')
    .map((term) => [term.textContent, term.nextElementSibling?.textContent]);

beforeEach(() => {
  queryClient.clear();
  vi.mocked(getAdminStats).mockReset().mockResolvedValue(stats);
  vi.mocked(getAdminReports)
    .mockReset()
    .mockResolvedValue(pageOf([memberReport()]));
  vi.mocked(resolveReport).mockReset();
  vi.mocked(dismissReport).mockReset();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await act(() => i18n.changeLanguage('en'));
});

describe('admin reports navigation and dashboard', () => {
  it('opens the reports from the navigation, showing open reports', async () => {
    const router = renderAt('/admin');

    const nav = await screen.findByRole('navigation', {
      name: 'Administration sections',
    });
    fireEvent.click(within(nav).getByRole('link', { name: 'Reports' }));

    expect(
      await screen.findByRole('heading', { name: 'Reports', level: 1 }),
    ).toBeTruthy();
    expect(router.state.location.pathname).toBe('/admin/reports');
    expect(
      within(nav)
        .getByRole('link', { name: 'Reports' })
        .getAttribute('aria-current'),
    ).toBe('page');
    expect(lastQuery()).toEqual({
      status: 'open',
      targetType: undefined,
      page: 1,
      pageSize: 20,
    });
  });

  it('shows the open-report count, linked to the open reports', async () => {
    renderAt('/admin');

    const card = (await screen.findByRole('heading', { name: 'Open reports' }))
      .parentElement as HTMLElement;
    expect(within(card).getByText('3')).toBeTruthy();
    expect(
      within(card)
        .getByRole('link', { name: 'View all (Open reports)' })
        .getAttribute('href'),
    ).toBe('/admin/reports');
  });
});

describe('AdminReportsPage filters', () => {
  it('reads the status and type from the URL', async () => {
    renderAt('/admin/reports?status=resolved&targetType=pet');

    await screen.findByText('Marko (marko@example.com)');
    expect(lastQuery()).toMatchObject({
      status: 'resolved',
      targetType: 'pet',
    });
    expect(
      (
        screen.getByRole('combobox', {
          name: 'Filter by status',
        }) as HTMLSelectElement
      ).value,
    ).toBe('resolved');
    expect(
      (
        screen.getByRole('combobox', {
          name: 'Filter by type',
        }) as HTMLSelectElement
      ).value,
    ).toBe('pet');
  });

  it('falls back to open reports for an unknown status or type', async () => {
    renderAt('/admin/reports?status=closed&targetType=everyone');

    await screen.findByText('Marko (marko@example.com)');
    expect(lastQuery()).toMatchObject({
      status: 'open',
      targetType: undefined,
    });
  });

  it('filters through the URL from page 1, leaving the default out', async () => {
    const router = renderAt('/admin/reports?page=2');
    await screen.findByText('Marko (marko@example.com)');

    fireEvent.change(
      screen.getByRole('combobox', { name: 'Filter by status' }),
      {
        target: { value: 'dismissed' },
      },
    );
    await waitFor(() =>
      expect(lastQuery()).toMatchObject({ status: 'dismissed', page: 1 }),
    );
    expect(router.state.location.search).toBe('?status=dismissed');

    fireEvent.change(screen.getByRole('combobox', { name: 'Filter by type' }), {
      target: { value: 'user' },
    });
    await waitFor(() =>
      expect(lastQuery()).toMatchObject({
        status: 'dismissed',
        targetType: 'user',
      }),
    );

    fireEvent.change(
      screen.getByRole('combobox', { name: 'Filter by status' }),
      {
        target: { value: 'open' },
      },
    );
    await waitFor(() => expect(lastQuery()).toMatchObject({ status: 'open' }));
    expect(router.state.location.search).toBe('?targetType=user');

    // Only the existing statuses are offered: there is no "all".
    expect(
      within(screen.getByRole('combobox', { name: 'Filter by status' }))
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Open', 'Resolved', 'Dismissed']);
  });
});

describe('AdminReportsPage states', () => {
  it('announces loading, then shows the reports', async () => {
    let resolve: (value: Paginated<AdminReport>) => void = () => undefined;
    vi.mocked(getAdminReports).mockReturnValue(
      new Promise((done) => (resolve = done)),
    );
    renderAt('/admin/reports');

    expect(await screen.findByRole('status')).toBeTruthy();
    resolve(pageOf([memberReport()]));
    expect(await screen.findByText('1 report')).toBeTruthy();
  });

  it('shows an error with a retry', async () => {
    vi.mocked(getAdminReports)
      .mockRejectedValueOnce(new ApiError(429, 'RATE_LIMITED'))
      .mockResolvedValueOnce(pageOf([memberReport()]));
    renderAt('/admin/reports');

    expect(
      await screen.findByText(
        'Too many attempts. Please wait a few minutes and try again.',
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Marko (marko@example.com)')).toBeTruthy();
  });

  it('shows the empty state', async () => {
    vi.mocked(getAdminReports).mockResolvedValue(pageOf([]));
    renderAt('/admin/reports');

    expect(
      await screen.findByText('No reports match these filters.'),
    ).toBeTruthy();
  });
});

describe('AdminReportsPage rows', () => {
  it('shows a member report with everything needed to decide it', async () => {
    renderAt('/admin/reports');

    const item = await row('Scam or fraud');
    const badges = within(item)
      .getAllByText(/./, { selector: '[data-slot="badge"]' })
      .map((badge) => badge.textContent);
    expect(badges).toEqual(['Member', 'Open']);
    expect(facts(item)).toEqual([
      ['Reported member', 'Marko (marko@example.com)'],
      ['Reported by', 'Jelena (jelena@example.com)'],
      ['Reported on', expect.stringContaining('2026')],
      ['Comment', 'Asked me to pay\nbefore meeting.'],
    ]);
    expect(
      within(item)
        .getByRole('link', { name: 'Marko (marko@example.com)' })
        .getAttribute('href'),
    ).toBe('/admin/users?search=marko%40example.com');
    expect(
      within(item).getByRole('button', {
        name: 'Resolve: report about Marko (Scam or fraud)',
      }),
    ).toBeTruthy();
    expect(
      within(item).getByRole('button', {
        name: 'Dismiss: report about Marko (Scam or fraud)',
      }),
    ).toBeTruthy();
    expect(within(item).queryByText(/another administrator/)).toBeNull();
  });

  it('shows a listing report with the pet and its owner', async () => {
    vi.mocked(getAdminReports).mockResolvedValue(pageOf([petReport()]));
    renderAt('/admin/reports');

    const item = await row('Animal welfare concern');
    expect(
      within(item).getByText('Listing', { selector: '[data-slot="badge"]' }),
    ).toBeTruthy();
    expect(facts(item).slice(0, 2)).toEqual([
      ['Listing', 'Luna'],
      ['Owner', 'Marko (marko@example.com)'],
    ]);
    expect(
      within(item).getByRole('link', { name: 'Luna' }).getAttribute('href'),
    ).toBe('/pets/pet-1');
    expect(within(item).queryByText('Comment')).toBeNull();
    expect(
      within(item).getByRole('button', {
        name: 'Resolve: report about Luna (Animal welfare concern)',
      }),
    ).toBeTruthy();
  });

  it('says when the member, listing or reporter no longer exists', async () => {
    vi.mocked(getAdminReports).mockResolvedValue(
      pageOf([
        memberReport({ targetUser: null, reporter: null }),
        petReport({ targetPet: null, targetUser: null }),
      ]),
    );
    renderAt('/admin/reports');

    const member = await row('Scam or fraud');
    expect(facts(member).slice(0, 2)).toEqual([
      ['Reported member', 'This account no longer exists'],
      ['Reported by', 'This account no longer exists'],
    ]);
    expect(
      within(member).getByRole('button', {
        name: 'Resolve: report about deleted (Scam or fraud)',
      }),
    ).toBeTruthy();

    const listing = await row('Animal welfare concern');
    expect(facts(listing).slice(0, 2)).toEqual([
      ['Listing', 'This listing no longer exists'],
      ['Owner', 'This account no longer exists'],
    ]);
    expect(within(listing).queryByRole('link', { name: /Luna/ })).toBeNull();
  });

  it('shows the decision on a closed report, without actions', async () => {
    vi.mocked(getAdminReports).mockResolvedValue(
      pageOf([
        memberReport({
          status: 'resolved',
          closedBy: { _id: 'admin-2', name: 'Petar', email: 'p@example.com' },
          closedAt: '2026-03-02T00:00:00.000Z',
          adminNote: 'Warned by email.',
        }),
        petReport({
          status: 'dismissed',
          closedBy: null,
          closedAt: '2026-03-03T00:00:00.000Z',
        }),
      ]),
    );
    renderAt('/admin/reports?status=resolved');

    const resolved = await row('Scam or fraud');
    expect(within(resolved).getByText('Resolved')).toBeTruthy();
    expect(facts(resolved).slice(4)).toEqual([
      ['Resolved by', 'Petar (p@example.com)'],
      ['Decided on', expect.stringContaining('2026')],
      ['Internal note', 'Warned by email.'],
    ]);

    const dismissed = await row('Animal welfare concern');
    expect(within(dismissed).getByText('Dismissed')).toBeTruthy();
    expect(facts(dismissed).slice(-2)).toEqual([
      ['Dismissed by', 'This account no longer exists'],
      ['Decided on', expect.stringContaining('2026')],
    ]);

    expect(
      screen.queryByRole('button', { name: /Resolve|Dismiss/ }),
    ).toBeNull();
  });
});

describe('deciding a report', () => {
  const openDialog = async (action: 'Resolve' | 'Dismiss') => {
    renderAt('/admin/reports');
    fireEvent.click(
      await screen.findByRole('button', {
        name: `${action}: report about Marko (Scam or fraud)`,
      }),
    );
    return screen.getByRole('alertdialog');
  };

  const noteField = () =>
    screen.getByRole('textbox', {
      name: 'Internal note (optional, only administrators see it)',
    }) as HTMLTextAreaElement;

  it('resolves with the trimmed note, then refreshes the reports and the counts', async () => {
    const success = vi.spyOn(toast, 'success');
    vi.mocked(resolveReport).mockResolvedValue(
      memberReport({ status: 'resolved' }),
    );
    queryClient.setQueryData(adminQueryKeys.stats, stats);
    const dialog = await openDialog('Resolve');

    expect(within(dialog).getByText(/report was valid/)).toBeTruthy();
    expect(within(dialog).getByText(/changes nothing else/)).toBeTruthy();
    expect(noteField().maxLength).toBe(MODERATION_REASON_MAX_LENGTH);
    const calls = vi.mocked(getAdminReports).mock.calls.length;

    fireEvent.change(noteField(), {
      target: { value: '  Warned by email.  ' },
    });
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Yes, resolve' }),
    );

    await waitFor(() =>
      expect(success).toHaveBeenCalledWith('The report is resolved.'),
    );
    expect(resolveReport).toHaveBeenCalledWith('report-1', {
      note: 'Warned by email.',
    });
    expect(dismissReport).not.toHaveBeenCalled();
    expect(vi.mocked(getAdminReports).mock.calls.length).toBeGreaterThan(calls);
    expect(queryClient.getQueryState(adminQueryKeys.stats)?.isInvalidated).toBe(
      true,
    );
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });

  it('dismisses without a note when it is left blank', async () => {
    const success = vi.spyOn(toast, 'success');
    vi.mocked(dismissReport).mockResolvedValue(
      memberReport({ status: 'dismissed' }),
    );
    const dialog = await openDialog('Dismiss');

    expect(within(dialog).getByText(/nothing needs to be done/)).toBeTruthy();
    fireEvent.change(noteField(), { target: { value: '   ' } });
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Yes, dismiss' }),
    );

    await waitFor(() =>
      expect(success).toHaveBeenCalledWith('The report is dismissed.'),
    );
    expect(dismissReport).toHaveBeenCalledWith('report-1', {});
    expect(resolveReport).not.toHaveBeenCalled();
  });

  it('changes nothing when cancelled', async () => {
    const dialog = await openDialog('Resolve');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(resolveReport).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', {
          name: 'Resolve: report about Marko (Scam or fraud)',
        }),
      ),
    );
  });

  // The decided report leaves the list together with its buttons, so focus
  // can't return to the button that opened the dialog.
  it('moves focus to the updated count once the decided report has left the list', async () => {
    vi.mocked(getAdminReports).mockResolvedValue(
      pageOf([memberReport(), petReport()]),
    );
    vi.mocked(resolveReport).mockResolvedValue(
      memberReport({ status: 'resolved' }),
    );
    const dialog = await openDialog('Resolve');
    vi.mocked(getAdminReports).mockResolvedValue(pageOf([petReport()]));

    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Yes, resolve' }),
    );

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByText('1 report')),
    );
  });

  it('moves focus to the status filter when no report is left', async () => {
    vi.mocked(dismissReport).mockResolvedValue(
      memberReport({ status: 'dismissed' }),
    );
    const dialog = await openDialog('Dismiss');
    vi.mocked(getAdminReports).mockResolvedValue(pageOf([]));

    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Yes, dismiss' }),
    );

    expect(
      await screen.findByText('No reports match these filters.'),
    ).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('combobox', { name: 'Filter by status' }),
      ),
    );
  });

  it('sends the decision only once while it is pending', async () => {
    let finish: () => void = () => undefined;
    vi.mocked(resolveReport).mockReturnValue(
      new Promise((done) => {
        finish = () => done(memberReport({ status: 'resolved' }));
      }),
    );
    const dialog = await openDialog('Resolve');
    const confirm = within(dialog).getByRole('button', {
      name: 'Yes, resolve',
    }) as HTMLButtonElement;

    fireEvent.click(confirm);
    await waitFor(() => expect(confirm.disabled).toBe(true));
    expect(
      (
        within(dialog).getByRole('button', {
          name: 'Cancel',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    fireEvent.click(confirm);
    expect(resolveReport).toHaveBeenCalledTimes(1);

    await act(async () => finish());
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(resolveReport).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      'already decided',
      new ApiError(409, 'REPORT_ALREADY_CLOSED'),
      'This report has already been resolved or dismissed.',
    ],
    [
      'gone',
      new ApiError(404, 'REPORT_NOT_FOUND'),
      'This report no longer exists.',
    ],
  ])(
    'says the report is %s and refreshes the list',
    async (_label, error, message) => {
      const toastError = vi.spyOn(toast, 'error');
      vi.mocked(resolveReport).mockRejectedValue(error);
      const dialog = await openDialog('Resolve');
      const calls = vi.mocked(getAdminReports).mock.calls.length;
      vi.mocked(getAdminReports).mockResolvedValue(pageOf([]));

      fireEvent.click(
        within(dialog).getByRole('button', { name: 'Yes, resolve' }),
      );

      await waitFor(() => expect(toastError).toHaveBeenCalledWith(message));
      expect(vi.mocked(getAdminReports).mock.calls.length).toBeGreaterThan(
        calls,
      );
      expect(
        await screen.findByText('No reports match these filters.'),
      ).toBeTruthy();
    },
  );

  it('explains that another administrator decides a report about you', async () => {
    const toastError = vi.spyOn(toast, 'error');
    vi.mocked(getAdminReports).mockResolvedValue(
      pageOf([
        memberReport({
          targetUser: { _id: admin._id, name: admin.name, email: admin.email },
        }),
      ]),
    );
    vi.mocked(dismissReport).mockRejectedValue(
      new ApiError(403, 'CANNOT_REVIEW_OWN_REPORT'),
    );
    renderAt('/admin/reports');

    const item = await row('Scam or fraud');
    expect(
      within(item).getByText(
        'This report is about you or your listing, so another administrator has to decide it.',
      ),
    ).toBeTruthy();

    // The API decides: the actions stay, and its refusal is explained.
    fireEvent.click(
      within(item).getByRole('button', {
        name: 'Dismiss: report about Ana (Scam or fraud)',
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Yes, dismiss' }));

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "You can't decide a report about yourself or your own listing. Another administrator has to.",
      ),
    );
    expect(dismissReport).toHaveBeenCalledTimes(1);
  });
});
