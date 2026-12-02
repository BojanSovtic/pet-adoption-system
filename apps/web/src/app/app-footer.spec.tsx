import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { i18n } from '../i18n/config';
import { AppFooter } from './app-footer';

describe('AppFooter', () => {
  afterEach(async () => {
    await act(() => i18n.changeLanguage('en'));
  });

  it.each([
    ['en', /not a real adoption service/, 'Source code on GitHub'],
    ['sr', /nije prava služba za udomljavanje/, 'Izvorni kod na GitHub-u'],
  ])(
    'shows the demo notice and source link in %s',
    async (lng, notice, link) => {
      await act(() => i18n.changeLanguage(lng));
      render(<AppFooter />);

      expect(screen.getByRole('contentinfo').textContent).toMatch(notice);
      expect(
        screen.getByRole('link', { name: link }).getAttribute('href'),
      ).toBe('https://github.com/BojanSovtic/pet-adoption-system');
    },
  );
});
