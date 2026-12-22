import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';

import { i18n } from '../i18n/config';
import { AppFooter } from './app-footer';

describe('AppFooter', () => {
  afterEach(async () => {
    await act(() => i18n.changeLanguage('en'));
  });

  it.each([
    [
      'en',
      /not a real adoption service/,
      'Source code on GitHub',
      'Privacy notice',
    ],
    [
      'sr',
      /nije prava služba za udomljavanje/,
      'Izvorni kod na GitHub-u',
      'Obaveštenje o privatnosti',
    ],
  ])(
    'shows the demo notice, privacy link and source link in %s',
    async (lng, notice, sourceLink, privacyLink) => {
      await act(() => i18n.changeLanguage(lng));
      render(
        <MemoryRouter>
          <AppFooter />
        </MemoryRouter>,
      );

      expect(screen.getByRole('contentinfo').textContent).toMatch(notice);
      expect(
        screen.getByRole('link', { name: sourceLink }).getAttribute('href'),
      ).toBe('https://github.com/BojanSovtic/pet-adoption-system');
      expect(
        screen.getByRole('link', { name: privacyLink }).getAttribute('href'),
      ).toBe('/privacy');
    },
  );

  it.each([
    ['en', ['About', 'Terms of use', 'Contact']],
    ['sr', ['O projektu', 'Uslovi korišćenja', 'Kontakt']],
  ])(
    'links to the about, terms and contact pages in %s',
    async (lng, [about, terms, contact]) => {
      await act(() => i18n.changeLanguage(lng));
      render(
        <MemoryRouter>
          <AppFooter />
        </MemoryRouter>,
      );

      const href = (name: string) =>
        screen.getByRole('link', { name }).getAttribute('href');

      expect(href(about)).toBe('/about');
      expect(href(terms)).toBe('/terms');
      expect(href(contact)).toBe('/contact');
    },
  );
});
