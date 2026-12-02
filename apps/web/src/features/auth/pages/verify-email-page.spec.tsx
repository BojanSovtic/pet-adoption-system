import { StrictMode } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { AxiosAdapter, InternalAxiosRequestConfig } from 'axios';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '@pet-adoption/models';

import { queryClient } from '../../../app/query-client';
import { i18n } from '../../../i18n/config';
import { http } from '../../../lib/api-client';
import {
  failWithNetworkError,
  respondWith,
} from '../../../lib/testing/mock-http-adapter';
import { VerifyEmailPage } from './verify-email-page';

const TOKEN = 'abcDEF123_-abcDEF123_-abcDEF123_-abcDEF1234';
const CONFIRM = '/auth/email-verification/confirm';
const RESEND = '/auth/email-verification/resend';

const makeUser = (emailVerified: boolean): User => ({
  _id: 'user-1',
  email: 'milo@example.com',
  name: 'Milo Owner',
  role: 'user',
  emailVerified,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
});

const originalAdapter = http.defaults.adapter;
const requests: InternalAxiosRequestConfig[] = [];
let me: User | null = null;
let confirmAnswer: AxiosAdapter;
let resendAnswer: AxiosAdapter;

const sent = (url: string) => requests.filter((config) => config.url === url);

const fail = (status: number, code: string) => respondWith(status, { code });

beforeEach(() => {
  requests.length = 0;
  me = null;
  confirmAnswer = respondWith(204);
  resendAnswer = respondWith(204);
  queryClient.clear();

  http.defaults.adapter = async (config) => {
    requests.push(config);

    if (config.url === CONFIRM) {
      return confirmAnswer(config);
    }

    if (config.url === RESEND) {
      return resendAnswer(config);
    }

    return (me ? respondWith(200, me) : fail(401, 'UNAUTHENTICATED'))(config);
  };
});

afterEach(async () => {
  http.defaults.adapter = originalAdapter;
  await act(() => i18n.changeLanguage('en'));
});

const renderPage = (path = `/verify-email#token=${TOKEN}`) => {
  const router = createMemoryRouter(
    [
      { path: '/verify-email', element: <VerifyEmailPage /> },
      { path: '/pets', element: <p>Pet list</p> },
      { path: '/login', element: <p>Sign-in page</p> },
    ],
    { initialEntries: [path] },
  );

  render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </StrictMode>,
  );

  return router;
};

const clickConfirm = async () =>
  fireEvent.click(
    await screen.findByRole('button', { name: 'Confirm email address' }),
  );

describe('VerifyEmailPage with a link', () => {
  it('sends nothing until the user confirms', async () => {
    renderPage();

    await screen.findByRole('button', { name: 'Confirm email address' });
    await waitFor(() => expect(sent('/auth/me').length).toBeGreaterThan(0));

    expect(sent(CONFIRM)).toHaveLength(0);
  });

  it('removes the token from the address and stores it nowhere', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const router = renderPage();

    await waitFor(() => expect(router.state.location.hash).toBe(''));

    expect(router.state.location.pathname).toBe('/verify-email');
    expect(JSON.stringify(router.state.location)).not.toContain(TOKEN);
    expect(JSON.stringify(setItem.mock.calls)).not.toContain(TOKEN);
    expect(document.body.innerHTML).not.toContain(TOKEN);
    // Still usable.
    expect(
      screen.getByRole('button', { name: 'Confirm email address' }),
    ).toBeTruthy();
    setItem.mockRestore();
  });

  it('confirms once, with the token in the body only', async () => {
    renderPage();

    await clickConfirm();

    expect(
      await screen.findByText('Your email address is confirmed'),
    ).toBeTruthy();
    expect(sent(CONFIRM)).toHaveLength(1);
    expect(sent(CONFIRM)[0].method).toBe('post');
    expect(JSON.parse(sent(CONFIRM)[0].data)).toEqual({ token: TOKEN });
    expect(sent(CONFIRM)[0].params).toBeUndefined();
  });

  it('shows progress and ignores further clicks meanwhile', async () => {
    let answer: () => void = () => undefined;
    confirmAnswer = async (config) => {
      await new Promise<void>((resolve) => {
        answer = resolve;
      });

      return respondWith(204)(config);
    };
    renderPage();

    await clickConfirm();
    const button = (await screen.findByRole('button', {
      name: 'Confirming...',
    })) as HTMLButtonElement;
    fireEvent.click(button);

    expect(button.disabled).toBe(true);
    expect(sent(CONFIRM)).toHaveLength(1);

    act(() => answer());
    await screen.findByText('Your email address is confirmed');
  });

  it('refreshes the signed-in user after confirming and leads on', async () => {
    me = makeUser(false);
    renderPage();
    await screen.findByRole('button', { name: 'Confirm email address' });
    await waitFor(() =>
      expect(queryClient.getQueryData(['auth', 'me'])).toEqual(me),
    );

    me = makeUser(true);
    await clickConfirm();

    await waitFor(() =>
      expect(queryClient.getQueryData(['auth', 'me'])).toEqual(makeUser(true)),
    );
    expect(
      screen.getByRole('link', { name: 'Browse pets' }).getAttribute('href'),
    ).toBe('/pets');
  });

  it('works signed out (another device) and leads to sign-in', async () => {
    renderPage();

    await clickConfirm();
    await screen.findByText('Your email address is confirmed');

    expect(
      screen.getByRole('link', { name: 'Sign in' }).getAttribute('href'),
    ).toBe('/login');
  });

  it.each([
    [
      'VERIFICATION_TOKEN_INVALID',
      'This confirmation link is no longer valid. It may have been used already or replaced by a newer one.',
    ],
    ['VERIFICATION_TOKEN_EXPIRED', 'This confirmation link has expired.'],
  ])(
    'offers a new link to an unconfirmed user on %s',
    async (code, message) => {
      me = makeUser(false);
      confirmAnswer = fail(400, code);
      renderPage();

      await clickConfirm();

      expect((await screen.findByRole('alert')).textContent).toContain(message);
      expect(
        screen.queryByRole('button', { name: 'Confirm email address' }),
      ).toBeNull();

      fireEvent.click(
        await screen.findByRole('button', { name: 'Send a new link' }),
      );
      expect(
        await screen.findByText(
          'We sent you a new link. Earlier links no longer work.',
        ),
      ).toBeTruthy();
    },
  );

  it('sends a signed-out user with a dead link to sign in, then back here', async () => {
    confirmAnswer = fail(400, 'VERIFICATION_TOKEN_EXPIRED');
    const router = renderPage();

    await clickConfirm();
    fireEvent.click(await screen.findByRole('link', { name: 'Sign in' }));

    expect(await screen.findByText('Sign-in page')).toBeTruthy();
    expect(router.state.location.state).toEqual({ from: '/verify-email' });
  });

  it('reassures a confirmed user whose link was already used', async () => {
    me = makeUser(true);
    confirmAnswer = fail(400, 'VERIFICATION_TOKEN_INVALID');
    renderPage();

    await clickConfirm();

    expect(
      await screen.findByText('Your email address is already confirmed'),
    ).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([
    ['a network failure', failWithNetworkError, 'could not be reached'],
    ['a rate limit', fail(429, 'RATE_LIMITED'), 'Too many attempts'],
    ['a server error', fail(500, 'INTERNAL_SERVER_ERROR'), 'went wrong'],
    ['an unknown code', fail(400, 'SOMETHING_NEW'), 'could not be confirmed'],
  ])(
    'keeps the link and can try again after %s',
    async (_label, answer, text) => {
      confirmAnswer = answer;
      renderPage();

      await clickConfirm();
      expect((await screen.findByRole('alert')).textContent).toContain(text);
      expect(document.body.textContent).not.toMatch(/[A-Z]{4,}_[A-Z]{4,}/);

      confirmAnswer = respondWith(204);
      await clickConfirm();

      expect(
        await screen.findByText('Your email address is confirmed'),
      ).toBeTruthy();
      expect(sent(CONFIRM)).toHaveLength(2);
    },
  );

  it('uses a newer link opened while the page is shown', async () => {
    confirmAnswer = fail(400, 'VERIFICATION_TOKEN_EXPIRED');
    const router = renderPage();
    await clickConfirm();
    await screen.findByRole('alert');

    const newToken = TOKEN.split('').reverse().join('');
    confirmAnswer = respondWith(204);
    await act(() => router.navigate(`/verify-email#token=${newToken}`));
    await clickConfirm();

    await screen.findByText('Your email address is confirmed');
    expect(JSON.parse(sent(CONFIRM)[1].data)).toEqual({ token: newToken });
    expect(router.state.location.hash).toBe('');
  });

  it('is translated, and follows a language change', async () => {
    renderPage();
    await screen.findByRole('button', { name: 'Confirm email address' });

    await act(() => i18n.changeLanguage('sr'));
    confirmAnswer = fail(400, 'VERIFICATION_TOKEN_EXPIRED');
    fireEvent.click(
      screen.getByRole('button', { name: 'Potvrdi email adresu' }),
    );

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Ovaj link za potvrdu je istekao.',
    );
  });
});

describe('VerifyEmailPage without a link', () => {
  it.each(['/verify-email', '/verify-email#', '/verify-email#token='])(
    'explains what is missing and sends nothing (%s)',
    async (path) => {
      renderPage(path);

      expect(
        await screen.findByText('Open the link from your email'),
      ).toBeTruthy();
      expect(await screen.findByRole('link', { name: 'Sign in' })).toBeTruthy();
      expect(sent(CONFIRM)).toHaveLength(0);
    },
  );

  it('ignores a token in the query string', async () => {
    renderPage(`/verify-email?token=${TOKEN}`);

    expect(
      await screen.findByText('Open the link from your email'),
    ).toBeTruthy();
  });

  it('offers a new link to an unconfirmed user', async () => {
    me = makeUser(false);
    renderPage('/verify-email');

    expect(
      await screen.findByRole('button', { name: 'Send a new link' }),
    ).toBeTruthy();
  });

  it('tells a confirmed user that nothing is left to do', async () => {
    me = makeUser(true);
    renderPage('/verify-email');

    expect(
      await screen.findByText('Your email address is already confirmed'),
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Send a new link' }),
    ).toBeNull();
  });
});
