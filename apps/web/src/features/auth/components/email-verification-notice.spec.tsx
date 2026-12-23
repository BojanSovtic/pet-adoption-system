import { QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { AxiosAdapter, InternalAxiosRequestConfig } from 'axios';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PET_PROFILE, type Pet, type User } from '@pet-adoption/models';

import { queryClient } from '../../../app/query-client';
import { routes } from '../../../app/router';
import { i18n } from '../../../i18n/config';
import { http } from '../../../lib/api-client';
import { respondWith } from '../../../lib/testing/mock-http-adapter';
import { pageOf } from '../../../lib/testing/page-of';

// Typing a locality asks for suggestions after a pause, which can come after
// a test has restored the real adapter.
vi.mock('../../pets/api/search-localities', () => ({
  searchLocalities: vi.fn().mockResolvedValue([]),
}));

const RESEND = '/auth/email-verification/resend';
const NOTICE = 'Confirm your email address';
const NOT_VERIFIED =
  'Confirm your email address first: open the link we emailed you, or request a new one.';

const makeUser = (emailVerified: boolean | undefined): User =>
  ({
    _id: 'user-1',
    email: 'milo@example.com',
    name: 'Milo Owner',
    role: 'user',
    emailVerified,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }) as User;

const pet: Pet = {
  _id: 'pet-1',
  owner: 'owner-1',
  name: 'Luna',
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

const conversation = {
  _id: 'conv-1',
  pet: {
    _id: 'pet-1',
    name: 'Luna',
    species: 'dog',
    status: 'available',
    imageUrl: null,
  },
  role: 'adopter',
  otherParticipant: { _id: 'owner-1', name: 'Ana' },
  lastMessage: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const originalAdapter = http.defaults.adapter;
const requests: InternalAxiosRequestConfig[] = [];
let me: User | null = null;
let answers: Record<string, AxiosAdapter> = {};

const fail = (status: number, code: string) => respondWith(status, { code });
const sent = (method: string, url: string) =>
  requests.filter((config) => config.method === method && config.url === url);

beforeEach(() => {
  requests.length = 0;
  me = makeUser(false);
  answers = {};
  queryClient.clear();

  http.defaults.adapter = async (config) => {
    requests.push(config);
    const key = `${config.method} ${config.url}`;
    const defaults: Record<string, AxiosAdapter> = {
      'get /auth/me': me ? respondWith(200, me) : fail(401, 'UNAUTHENTICATED'),
      [`post ${RESEND}`]: respondWith(204),
      'get /pets/pet-1': respondWith(200, pet),
      'get /users/owner-1': respondWith(200, {
        _id: 'owner-1',
        name: 'Ana',
        memberSince: '2026-01-01T00:00:00.000Z',
      }),
      'get /conversations/conv-1': respondWith(200, conversation),
      'get /conversations/conv-1/messages': respondWith(200, {
        items: [],
        hasOlder: false,
      }),
    };

    return (
      answers[key] ??
      defaults[key] ??
      (config.method === 'get'
        ? respondWith(200, pageOf([]))
        : fail(500, 'INTERNAL_SERVER_ERROR'))
    )(config);
  };
});

afterEach(async () => {
  http.defaults.adapter = originalAdapter;
  vi.restoreAllMocks();
  await act(() => i18n.changeLanguage('en'));
});

const renderAt = (path: string) => {
  const router = createMemoryRouter(routes, { initialEntries: [path] });

  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );

  return router;
};

const notice = () => screen.findByRole('region', { name: NOTICE });

const clickResend = async () =>
  fireEvent.click(
    within(await notice()).getByRole('button', { name: 'Send a new link' }),
  );

describe('the notice for unconfirmed users', () => {
  it('explains what is blocked, on every page', async () => {
    renderAt('/pets');

    expect((await notice()).textContent).toContain(
      "you can't post pets, apply to adopt or send messages",
    );
  });

  it.each([
    ['confirmed users', makeUser(true)],
    ['visitors', null],
    ['an API without the field', makeUser(undefined)],
  ])('is not shown to %s', async (_label, user) => {
    me = user;
    renderAt('/pets');

    await waitFor(() =>
      expect(queryClient.getQueryData(['auth', 'me'])).toEqual(user),
    );
    expect(screen.queryByRole('region', { name: NOTICE })).toBeNull();
  });

  it('is left out on the confirmation page, which has its own button', async () => {
    renderAt('/verify-email');

    await screen.findByText('Open the link from your email');
    expect(
      await screen.findAllByRole('button', { name: 'Send a new link' }),
    ).toHaveLength(1);
    expect(screen.queryByRole('region', { name: NOTICE })).toBeNull();
  });

  it('is in Serbian when that is chosen', async () => {
    await act(() => i18n.changeLanguage('sr'));
    renderAt('/pets');

    const region = await screen.findByRole('region', {
      name: 'Potvrdi svoju email adresu',
    });

    expect(
      within(region).getByRole('button', { name: 'Pošalji novi link' }),
    ).toBeTruthy();
  });
});

describe('sending a new link', () => {
  it('sends one request without any account data', async () => {
    renderAt('/pets');

    await clickResend();

    expect((await screen.findByRole('status')).textContent).toBe(
      'We sent you a new link. Earlier links no longer work.',
    );
    expect(sent('post', RESEND)).toHaveLength(1);
    expect(sent('post', RESEND)[0].data).toBeUndefined();
  });

  it('is disabled while sending', async () => {
    let answer: () => void = () => undefined;
    answers[`post ${RESEND}`] = async (config) => {
      await new Promise<void>((resolve) => {
        answer = resolve;
      });

      return respondWith(204)(config);
    };
    renderAt('/pets');

    await clickResend();
    const button = (await screen.findByRole('button', {
      name: 'Sending...',
    })) as HTMLButtonElement;
    fireEvent.click(button);

    expect(button.disabled).toBe(true);
    expect(sent('post', RESEND)).toHaveLength(1);

    act(() => answer());
    await screen.findByText(/We sent you a new link/);
  });

  it.each([
    [
      429,
      'RATE_LIMITED',
      "You've requested too many links. Check your inbox and spam folder, or try again later.",
    ],
    [
      503,
      'EMAIL_DELIVERY_FAILED',
      'The email could not be sent. Please try again later.',
    ],
    [400, 'SOMETHING_NEW', 'The link could not be sent. Please try again.'],
  ])(
    'shows %s %s once, inline, and can be retried',
    async (status, code, text) => {
      const toastError = vi.spyOn(toast, 'error');
      answers[`post ${RESEND}`] = fail(status, code);
      renderAt('/pets');

      await clickResend();

      expect((await screen.findByRole('alert')).textContent).toBe(text);
      expect(toastError).not.toHaveBeenCalled();
      expect(sent('post', RESEND)).toHaveLength(1);

      delete answers[`post ${RESEND}`];
      await clickResend();
      await screen.findByText(/We sent you a new link/);
      expect(screen.queryByRole('alert')).toBeNull();
    },
  );

  it('removes the notice when the address turns out to be confirmed', async () => {
    const toastSuccess = vi.spyOn(toast, 'success');
    answers[`post ${RESEND}`] = async (config) => {
      // Confirmed in another tab.
      me = makeUser(true);

      return fail(409, 'EMAIL_ALREADY_VERIFIED')(config);
    };
    renderAt('/pets');

    await clickResend();

    await waitFor(() =>
      expect(screen.queryByRole('region', { name: NOTICE })).toBeNull(),
    );
    expect(toastSuccess).toHaveBeenCalledWith(
      'Your email address is already confirmed.',
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('an action the API refuses with EMAIL_NOT_VERIFIED', () => {
  const type = (label: string | RegExp, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });

  const cases = [
    {
      label: 'applying for a pet',
      path: '/pets/pet-1',
      endpoint: 'post /pets/pet-1/applications',
      act: async () => {
        type(await findLabel('Why would you like to adopt Luna?'), 'Hello');
        fireEvent.click(
          screen.getByRole('button', { name: 'Send application' }),
        );
      },
      typed: 'Hello',
    },
    {
      label: 'starting a conversation',
      path: '/pets/pet-1',
      endpoint: 'post /pets/pet-1/conversations',
      act: async () => {
        fireEvent.click(
          await screen.findByRole('button', { name: 'Message the owner' }),
        );
        type(await findLabel('Your message to Ana'), 'Hi Ana');
        fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
      },
      typed: 'Hi Ana',
    },
    {
      label: 'replying in a conversation',
      path: '/messages/conv-1',
      endpoint: 'post /conversations/conv-1/messages',
      act: async () => {
        type(await findLabel('Reply to Ana'), 'Hi again');
        fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
      },
      typed: 'Hi again',
    },
    {
      label: 'posting a pet',
      path: '/pets/new',
      endpoint: 'post /pets',
      act: async () => {
        type(await findLabel('Name'), 'Rex');
        fireEvent.change(screen.getByLabelText('Species'), {
          target: { value: 'dog' },
        });
        type(/^Age/, '3');
        type('Description', 'Calm and friendly.');
        fireEvent.change(screen.getByLabelText('Country'), {
          target: { value: 'RS' },
        });
        type('Town, village or neighbourhood', 'Niš');
        fireEvent.click(screen.getByLabelText('Meet nearby'));
        const form = screen.getByLabelText('Name').closest('form');
        fireEvent.submit(form as HTMLFormElement);
      },
      typed: 'Calm and friendly.',
    },
  ];

  const findLabel = async (label: string | RegExp) => {
    await screen.findByLabelText(label);

    return label;
  };

  it.each(cases)(
    'is explained in place when $label, keeping what was typed',
    async ({ path, endpoint, act: perform, typed }) => {
      const toastError = vi.spyOn(toast, 'error');
      answers[endpoint] = fail(403, 'EMAIL_NOT_VERIFIED');
      renderAt(path);
      await screen.findByRole('region', { name: NOTICE });

      await perform();

      const alert = await screen.findByText(NOT_VERIFIED);
      expect(alert.getAttribute('role')).toBe('alert');
      expect(screen.getByDisplayValue(typed)).toBeTruthy();
      expect(toastError).not.toHaveBeenCalled();

      // The button next to the error: sends a link, not the form again.
      const [method, url] = endpoint.split(' ');
      const inline = within(alert.parentElement as HTMLElement).getByRole(
        'button',
        { name: 'Send a new link' },
      );
      fireEvent.click(inline);

      expect(await screen.findByText(/We sent you a new link/)).toBeTruthy();
      expect(sent('post', RESEND)).toHaveLength(1);
      expect(sent(method, url)).toHaveLength(1);
      expect(screen.getByDisplayValue(typed)).toBeTruthy();
    },
  );

  it('disables every resend button while one is sending', async () => {
    answers['post /conversations/conv-1/messages'] = fail(
      403,
      'EMAIL_NOT_VERIFIED',
    );
    let answer: () => void = () => undefined;
    answers[`post ${RESEND}`] = async (config) => {
      await new Promise<void>((resolve) => {
        answer = resolve;
      });

      return respondWith(204)(config);
    };
    renderAt('/messages/conv-1');
    await notice();
    await cases[2].act();
    await screen.findByText(NOT_VERIFIED);

    await clickResend();
    await screen.findByRole('button', { name: 'Sending...' });
    const other = screen.getByRole('button', {
      name: 'Send a new link',
    }) as HTMLButtonElement;

    expect(other.disabled).toBe(true);

    act(() => answer());
    await screen.findByText(/We sent you a new link/);
  });

  it('corrects a cached user who was thought to be confirmed', async () => {
    me = makeUser(true);
    answers['post /conversations/conv-1/messages'] = async (config) => {
      me = makeUser(false);

      return fail(403, 'EMAIL_NOT_VERIFIED')(config);
    };
    renderAt('/messages/conv-1');

    await cases[2].act();

    await screen.findByText(NOT_VERIFIED);
    expect(await notice()).toBeTruthy();
  });

  it('does not offer a link for other errors', async () => {
    me = makeUser(true);
    answers['post /conversations/conv-1/messages'] = fail(429, 'RATE_LIMITED');
    renderAt('/messages/conv-1');

    await cases[2].act();

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Too many attempts',
    );
    expect(
      screen.queryByRole('button', { name: 'Send a new link' }),
    ).toBeNull();
  });
});
