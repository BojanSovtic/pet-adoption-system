import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AppNotification,
  NotificationList,
  User,
} from '@pet-adoption/models';

import { i18n } from '../../../i18n/config';
import { ApiError } from '../../../lib/api-client';
import { getCurrentUser } from '../../auth/api/get-current-user';
import {
  getNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../api/notifications';
import { NotificationMenu } from './notification-menu';

vi.mock('../api/notifications', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/notifications')>()),
  getNotifications: vi.fn(),
  markNotificationRead: vi.fn(),
  markAllNotificationsRead: vi.fn(),
}));

vi.mock('../../auth/api/get-current-user', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../auth/api/get-current-user')>()),
  getCurrentUser: vi.fn(),
}));

const user: User = {
  _id: 'user-1',
  email: 'ana@example.com',
  name: 'Ana',
  role: 'user',
  emailVerified: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const notification = (
  overrides: Partial<AppNotification> & Pick<AppNotification, '_id' | 'type'>,
): AppNotification => ({
  pet: { _id: 'pet-1', name: 'Max' },
  actor: { _id: 'user-2', name: 'Jelena' },
  read: false,
  createdAt: '2026-01-03T10:00:00.000Z',
  ...overrides,
});

const list: NotificationList = {
  items: [
    notification({ _id: 'n1', type: 'message', conversationId: 'conv-1' }),
    notification({
      _id: 'n2',
      type: 'applicationReceived',
      applicationId: 'a1',
    }),
    notification({
      _id: 'n3',
      type: 'applicationAccepted',
      applicationId: 'a2',
      read: true,
    }),
    notification({
      _id: 'n4',
      type: 'applicationRejected',
      applicationId: 'a3',
      pet: { _id: 'pet-9', name: 'Bella' },
      read: true,
    }),
  ],
  unreadCount: 2,
};

// In a layout, so the menu stays mounted while pages change.
const renderMenu = (currentUser: User | null = user) => {
  vi.mocked(getCurrentUser).mockResolvedValue(currentUser);
  const page = (name: string) => <p>{name}</p>;
  const router = createMemoryRouter(
    [
      {
        element: (
          <>
            <NotificationMenu />
            <button type="button">Outside</button>
            <Outlet />
          </>
        ),
        children: [
          { path: '/pets', element: page('Pets page') },
          { path: '/messages/:id', element: page('Conversation page') },
          { path: '/applications', element: page('Applications page') },
          { path: '/pets/:id', element: page('Pet page') },
        ],
      },
    ],
    { initialEntries: ['/pets'] },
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

const bell = (name: RegExp | string = /^Notifications/) =>
  screen.findByRole('button', { name });

const panel = () =>
  screen.getByRole('region', { name: 'Notifications', hidden: true });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getNotifications).mockResolvedValue(list);
  vi.mocked(markNotificationRead).mockResolvedValue();
  vi.mocked(markAllNotificationsRead).mockResolvedValue();
});

afterEach(async () => {
  await i18n.changeLanguage('en');
});

describe('NotificationMenu', () => {
  it('is not shown to signed-out visitors', async () => {
    renderMenu(null);

    await screen.findByText('Pets page');
    await waitFor(() => expect(getCurrentUser).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: /Notifications/ })).toBeNull();
    expect(getNotifications).not.toHaveBeenCalled();
  });

  it('shows the unread count on the closed button', async () => {
    renderMenu();

    const button = await bell('Notifications, 2 unread');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(within(button).getByText('2')).toBeTruthy();
  });

  it('lists the notifications without marking any read', async () => {
    renderMenu();

    fireEvent.click(await bell('Notifications, 2 unread'));

    const links = within(panel()).getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual([
      expect.stringContaining('Unread: Jelena sent you a message about Max.'),
      expect.stringContaining('Unread: Jelena applied to adopt Max.'),
      expect.stringContaining('Jelena accepted your application for Max.'),
      expect.stringContaining('Your application for Bella was not accepted.'),
    ]);
    expect(links[2].textContent).not.toContain('Unread');
    // Each leads to the existing page for it.
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/messages/conv-1',
      '/applications',
      '/pets/pet-1',
      '/pets/pet-9',
    ]);
    expect(markNotificationRead).not.toHaveBeenCalled();
    expect(markAllNotificationsRead).not.toHaveBeenCalled();
  });

  it('marks only the followed notification read and goes to it', async () => {
    const router = renderMenu();
    fireEvent.click(await bell('Notifications, 2 unread'));

    fireEvent.click(
      within(panel()).getByRole('link', { name: /message about Max/ }),
    );

    expect(await screen.findByText('Conversation page')).toBeTruthy();
    expect(router.state.location.pathname).toBe('/messages/conv-1');
    await waitFor(() => expect(markNotificationRead).toHaveBeenCalledTimes(1));
    expect(vi.mocked(markNotificationRead).mock.calls[0][0]).toBe('n1');
    expect((await bell()).getAttribute('aria-expanded')).toBe('false');
  });

  it("doesn't mark a read notification again", async () => {
    renderMenu();
    fireEvent.click(await bell('Notifications, 2 unread'));

    fireEvent.click(
      within(panel()).getByRole('link', { name: /Bella was not accepted/ }),
    );

    expect(await screen.findByText('Pet page')).toBeTruthy();
    expect(markNotificationRead).not.toHaveBeenCalled();
  });

  it('marks all read and refreshes the count', async () => {
    renderMenu();
    fireEvent.click(await bell('Notifications, 2 unread'));
    vi.mocked(getNotifications).mockResolvedValue({
      items: list.items.map((item) => ({ ...item, read: true })),
      unreadCount: 0,
    });

    fireEvent.click(
      within(panel()).getByRole('button', { name: 'Mark all as read' }),
    );

    expect(await bell('Notifications')).toBeTruthy();
    expect(markAllNotificationsRead).toHaveBeenCalledTimes(1);
    expect(
      within(panel()).queryByRole('button', { name: 'Mark all as read' }),
    ).toBeNull();
  });

  it('shows an empty state', async () => {
    vi.mocked(getNotifications).mockResolvedValue({
      items: [],
      unreadCount: 0,
    });
    renderMenu();

    fireEvent.click(await bell('Notifications'));

    expect(within(panel()).getByText('No notifications yet')).toBeTruthy();
    expect(
      within(panel()).getByText(
        'New messages and updates on your applications will appear here.',
      ),
    ).toBeTruthy();
  });

  it('shows a loading state, then an error with a retry button', async () => {
    let fail: (error: Error) => void = () => undefined;
    vi.mocked(getNotifications).mockReturnValueOnce(
      new Promise((_, reject) => {
        fail = reject;
      }),
    );
    renderMenu();
    fireEvent.click(await bell());

    expect(within(panel()).getByRole('status').textContent).toBe(
      'Loading notifications…',
    );

    fail(new ApiError(0, 'NETWORK_ERROR'));
    expect(
      await within(panel()).findByText("Notifications couldn't be loaded."),
    ).toBeTruthy();

    fireEvent.click(within(panel()).getByRole('button', { name: 'Try again' }));
    expect(
      await within(panel()).findByRole('link', { name: /message about Max/ }),
    ).toBeTruthy();
  });

  it('closes on Escape and returns focus to the button', async () => {
    renderMenu();
    const button = await bell('Notifications, 2 unread');
    fireEvent.click(button);
    const region = panel();
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(button.getAttribute('aria-controls')).toBe(region.id);

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(button);
    expect(region.hidden).toBe(true);
  });

  it('closes on a click outside', async () => {
    renderMenu();
    const button = await bell('Notifications, 2 unread');
    fireEvent.click(button);

    fireEvent.pointerDown(screen.getByRole('button', { name: 'Outside' }));

    expect(button.getAttribute('aria-expanded')).toBe('false');
  });

  it('spans the header on small screens and drops down from `sm`', async () => {
    renderMenu();
    fireEvent.click(await bell('Notifications, 2 unread'));

    const { className } = panel();
    expect(className).toContain('inset-x-4');
    expect(className).toContain('sm:w-96');
    // A long list scrolls inside the panel.
    expect(panel().querySelector('.overflow-y-auto')).not.toBeNull();
  });

  it('speaks Serbian, with Serbian plurals', async () => {
    await i18n.changeLanguage('sr');
    vi.mocked(getNotifications).mockResolvedValue({
      ...list,
      unreadCount: 3,
    });
    renderMenu();

    fireEvent.click(await bell('Obaveštenja, 3 nepročitana'));

    const region = screen.getByRole('region', { name: 'Obaveštenja' });
    expect(
      within(region).getByRole('button', { name: 'Označi sve kao pročitano' }),
    ).toBeTruthy();
    expect(
      within(region).getByText('Jelena: nova poruka o ljubimcu Max.'),
    ).toBeTruthy();
    expect(
      within(region).getByText('Tvoj zahtev za ljubimca Bella nije prihvaćen.'),
    ).toBeTruthy();
  });
});
