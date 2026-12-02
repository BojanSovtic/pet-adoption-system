import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { toast } from 'sonner';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { i18n } from '../i18n/config';
import { AppToaster } from './app-toaster';

const closeButtonOf = (message: string) => {
  const button = screen
    .getByText(message)
    .closest('li')
    ?.querySelector('button[aria-label]');

  if (!button) {
    throw new Error(`No close button on "${message}"`);
  }

  return button;
};

describe('AppToaster', () => {
  afterEach(async () => {
    act(() => {
      toast.dismiss();
    });
    await act(() => i18n.changeLanguage('en'));
  });

  it('closes only the dismissed toast, without running its action', async () => {
    const onAction = vi.fn();
    render(<AppToaster />);

    act(() => {
      toast.success('Saved', {
        action: { label: 'Undo', onClick: onAction },
      });
      toast.error('Failed');
    });
    await screen.findByText('Saved');

    fireEvent.click(closeButtonOf('Saved'));

    await waitFor(() => expect(screen.queryByText('Saved')).toBeNull());
    expect(screen.getByText('Failed')).toBeTruthy();
    expect(onAction).not.toHaveBeenCalled();
  });

  it('returns focus to where it was', async () => {
    render(
      <>
        <input aria-label="Email" />
        <AppToaster />
      </>,
    );
    act(() => {
      toast.success('Sent');
    });
    await screen.findByText('Sent');
    const input = screen.getByLabelText('Email');
    const button = closeButtonOf('Sent') as HTMLElement;

    act(() => {
      input.focus();
      button.focus();
    });
    fireEvent.click(button);

    expect(document.activeElement).toBe(input);
  });

  it('names the button in the current language', async () => {
    render(<AppToaster />);
    act(() => {
      toast.success('Updated');
    });

    expect(
      await screen.findByRole('button', { name: 'Close notification' }),
    ).toBeTruthy();

    await act(() => i18n.changeLanguage('sr'));

    expect(
      screen.getByRole('button', { name: 'Zatvori obaveštenje' }),
    ).toBeTruthy();
  });
});
