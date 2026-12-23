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
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PET_REPORT_REASONS,
  REPORT_COMMENT_MAX_LENGTH,
} from '@pet-adoption/models';

import { queryClient } from '../../../app/query-client';
import { i18n } from '../../../i18n/config';
import { http } from '../../../lib/api-client';
import { respondWith } from '../../../lib/testing/mock-http-adapter';
import type { ReportTarget } from '../hooks/use-submit-report';
import { ReportDialog } from './report-dialog';

const PET: ReportTarget = { type: 'pet', id: 'pet-1', name: 'Milo' };
const USER: ReportTarget = { type: 'user', id: 'user-2', name: 'Ana' };

const originalAdapter = http.defaults.adapter;
const requests: InternalAxiosRequestConfig[] = [];
let answer: AxiosAdapter = respondWith(201);

const posts = () => requests.filter((config) => config.method === 'post');
const bodyOf = (config: InternalAxiosRequestConfig): unknown =>
  JSON.parse(String(config.data));

beforeEach(() => {
  requests.length = 0;
  answer = respondWith(201);
  queryClient.clear();

  http.defaults.adapter = async (config) => {
    requests.push(config);
    return answer(config);
  };
});

afterEach(async () => {
  http.defaults.adapter = originalAdapter;
  vi.restoreAllMocks();
  await act(() => i18n.changeLanguage('en'));
});

const open = (target: ReportTarget) => {
  render(
    <QueryClientProvider client={queryClient}>
      <ReportDialog target={target} />
    </QueryClientProvider>,
  );

  fireEvent.click(
    screen.getByRole('button', {
      name: target.type === 'pet' ? 'Report listing' : 'Report member',
    }),
  );

  return screen.getByRole('alertdialog');
};

const reasonSelect = () =>
  screen.getByRole('combobox', { name: 'Reason' }) as HTMLSelectElement;
const commentField = () =>
  screen.getByRole('textbox', { name: /^Details/ }) as HTMLTextAreaElement;
const choose = (reason: string) =>
  fireEvent.change(reasonSelect(), { target: { value: reason } });
const type = (comment: string) =>
  fireEvent.change(commentField(), { target: { value: comment } });
const send = () =>
  fireEvent.click(screen.getByRole('button', { name: 'Send report' }));
const reasonOptions = () =>
  within(reasonSelect())
    .getAllByRole('option')
    .map((option) => (option as HTMLOptionElement).value)
    .filter(Boolean);

describe('ReportDialog', () => {
  it('says what is reported, who reviews it and that the owner is not told', () => {
    const dialog = open(PET);

    expect(
      within(dialog).getByRole('heading', {
        name: 'Report the listing for Milo',
      }),
    ).toBeTruthy();
    expect(within(dialog).getByText(/They review every report/)).toBeTruthy();
    expect(within(dialog).getByText(/The owner isn't notified/)).toBeTruthy();
  });

  it('offers the listing reasons, animal welfare included, for a pet', () => {
    open(PET);

    expect(reasonOptions()).toEqual([
      'spam',
      'scam',
      'inappropriate',
      'misleading',
      'animal_welfare',
      'other',
    ]);
    expect(
      screen.getByRole('option', { name: 'Animal welfare concern' }),
    ).toBeTruthy();
  });

  it('offers the member reasons, without animal welfare, for a member', () => {
    const dialog = open(USER);

    expect(
      within(dialog).getByRole('heading', { name: 'Report Ana' }),
    ).toBeTruthy();
    expect(within(dialog).getByText(/Ana isn't notified/)).toBeTruthy();
    expect(reasonOptions()).toEqual([
      'spam',
      'scam',
      'inappropriate',
      'misleading',
      'other',
    ]);
  });

  it('requires a reason before sending anything', async () => {
    open(PET);

    send();

    expect(await screen.findByText('Choose a reason.')).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(reasonSelect()));
    expect(posts()).toHaveLength(0);
  });

  it('makes the details required for "Other", and spaces do not count', async () => {
    open(PET);

    expect(commentField().required).toBe(false);
    choose('other');
    expect(commentField().required).toBe(true);
    expect(screen.getByRole('textbox', { name: 'Details' })).toBeTruthy();

    type('   ');
    send();

    expect(
      await screen.findByText('Describe the problem when you choose "Other".'),
    ).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(commentField()));
    expect(posts()).toHaveLength(0);

    // Another reason makes the missing details fine again.
    choose('spam');
    await waitFor(() =>
      expect(
        screen.queryByText('Describe the problem when you choose "Other".'),
      ).toBeNull(),
    );
  });

  it('limits the details to the API maximum', async () => {
    open(USER);

    expect(commentField().maxLength).toBe(REPORT_COMMENT_MAX_LENGTH);

    // A pasted or scripted value can bypass `maxLength`; the form still checks.
    choose('spam');
    type('a'.repeat(REPORT_COMMENT_MAX_LENGTH + 1));
    send();

    expect(
      await screen.findByText('Details can have at most 500 characters.'),
    ).toBeTruthy();
    expect(posts()).toHaveLength(0);
  });

  it('sends a listing report with the trimmed details, then closes and confirms', async () => {
    const success = vi.spyOn(toast, 'success');
    open(PET);

    choose('animal_welfare');
    type('  Kept outside in the cold.  ');
    send();

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(posts()).toHaveLength(1);
    expect(posts()[0].url).toBe('/pets/pet-1/reports');
    expect(bodyOf(posts()[0])).toEqual({
      reason: 'animal_welfare',
      comment: 'Kept outside in the cold.',
    });
    expect(success).toHaveBeenCalledWith(
      'Report sent. An administrator will review it.',
    );
  });

  it('sends a member report without empty details', async () => {
    open(USER);

    choose('scam');
    type('   ');
    send();

    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0].url).toBe('/users/user-2/reports');
    expect(bodyOf(posts()[0])).toEqual({ reason: 'scam' });
  });

  it('sends only once while a report is being sent', async () => {
    let finish: () => void = () => undefined;
    answer = (config) =>
      new Promise((resolve) => {
        finish = () => void resolve(respondWith(201)(config));
      });
    open(PET);

    choose('spam');
    send();

    const sending = await screen.findByRole('button', { name: 'Sending...' });
    expect((sending as HTMLButtonElement).disabled).toBe(true);
    expect(
      (screen.getByRole('button', { name: 'Cancel' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    fireEvent.click(sending);
    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' });
    expect(posts()).toHaveLength(1);
    expect(screen.getByRole('alertdialog')).toBeTruthy();

    await act(async () => finish());
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(posts()).toHaveLength(1);
  });

  it('keeps the dialog and what was typed when the report is already open', async () => {
    const success = vi.spyOn(toast, 'success');
    const error = vi.spyOn(toast, 'error');
    answer = respondWith(409, { code: 'ALREADY_REPORTED' });
    open(PET);

    choose('misleading');
    type('Wrong age.');
    send();

    expect((await screen.findByRole('alert')).textContent).toBe(
      "You have already reported this, and an admin hasn't reviewed it yet.",
    );
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    expect(reasonSelect().value).toBe('misleading');
    expect(commentField().value).toBe('Wrong age.');
    expect(success).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it('offers a new confirmation link when the email address is not confirmed', async () => {
    answer = respondWith(403, { code: 'EMAIL_NOT_VERIFIED' });
    open(USER);

    choose('spam');
    send();

    expect((await screen.findByRole('alert')).textContent).toMatch(
      /Confirm your email address first/,
    );
    expect(
      screen.getByRole('button', { name: 'Send a new link' }),
    ).toBeTruthy();
    expect(screen.getByRole('alertdialog')).toBeTruthy();
  });

  it('says to wait when too many reports were sent', async () => {
    answer = respondWith(429, { code: 'RATE_LIMITED' });
    open(PET);

    choose('spam');
    send();

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Too many attempts. Please wait a few minutes and try again.',
    );
    expect(screen.getByRole('alertdialog')).toBeTruthy();
  });

  it('explains a refused self-report and a generic failure', async () => {
    answer = respondWith(409, { code: 'CANNOT_REPORT_SELF' });
    open(USER);

    choose('spam');
    send();

    expect((await screen.findByRole('alert')).textContent).toBe(
      "You can't report yourself or your own listings.",
    );

    answer = respondWith(500, { code: 'SOMETHING_NEW' });
    send();

    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        "Your report couldn't be sent. Please try again.",
      ),
    );
  });

  it('starts empty again after being cancelled', async () => {
    open(PET);

    choose('other');
    type('   ');
    send();
    expect(await screen.findByText(/Describe the problem/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());

    fireEvent.click(screen.getByRole('button', { name: 'Report listing' }));

    expect(reasonSelect().value).toBe('');
    expect(commentField().value).toBe('');
    expect(screen.queryByText(/Describe the problem/)).toBeNull();
    expect(posts()).toHaveLength(0);
  });

  // `i18n.exists` would fall back to English, so read each language directly.
  it.each(['en', 'sr'])('labels every reason in %s', (lng) => {
    for (const reason of PET_REPORT_REASONS) {
      expect(i18n.getResource(lng, 'reports', `reasons.${reason}`)).toEqual(
        expect.any(String),
      );
    }
  });

  it('has the same texts in Serbian as in English', () => {
    const keys = (value: unknown, prefix = ''): string[] =>
      typeof value === 'object' && value !== null
        ? Object.entries(value).flatMap(([key, child]) =>
            keys(child, `${prefix}${key}.`),
          )
        : [prefix];

    expect(keys(i18n.getResourceBundle('sr', 'reports')).sort()).toEqual(
      keys(i18n.getResourceBundle('en', 'reports')).sort(),
    );
  });
});
