import { act, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';

import { i18n, resources } from '../i18n/config';
import { AboutPage } from './about-page';
import { REPOSITORY_URL } from './app-footer';
import { ContactPage, ISSUES_URL } from './contact-page';
import { PRIVACY_CONTACT_EMAIL } from './privacy-page';
import { TermsPage } from './terms-page';

/** Every key path with its value's shape, so both languages can be compared. */
const shape = (value: unknown, path = ''): string[] => {
  if (Array.isArray(value)) {
    return [
      `${path}[${value.length}]`,
      ...value.flatMap((item, index) => shape(item, `${path}[${index}]`)),
    ];
  }

  if (typeof value === 'object' && value !== null) {
    return Object.entries(value).flatMap(([key, item]) =>
      shape(item, `${path}.${key}`),
    );
  }

  return [path];
};

const renderPage = (page: ReactElement) =>
  render(<MemoryRouter>{page}</MemoryRouter>);

const linkHref = (name: string) =>
  screen.getByRole('link', { name }).getAttribute('href');

describe('public information pages', () => {
  afterEach(async () => {
    await act(() => i18n.changeLanguage('en'));
  });

  it('have the same structure in English and Serbian', () => {
    expect(shape(resources.sr.info)).toEqual(shape(resources.en.info));
  });

  it.each([
    ['en', 'About Pet Adoption', 'What this is', 'How it works'],
    ['sr', 'O projektu Udomljavanje ljubimaca', 'Šta je ovo', 'Kako radi'],
  ])('renders the about page in %s', async (lng, title, ...headings) => {
    await act(() => i18n.changeLanguage(lng));
    renderPage(<AboutPage />);

    expect(screen.getByRole('heading', { level: 1, name: title })).toBeTruthy();
    for (const heading of headings) {
      expect(
        screen.getByRole('heading', { level: 2, name: heading }),
      ).toBeTruthy();
    }
  });

  it('says the about page describes a demo and links to the other pages', () => {
    renderPage(<AboutPage />);

    expect(document.body.textContent).toContain(
      'It is not an animal shelter, a rescue organisation or an official adoption service',
    );
    expect(linkHref('Source code on GitHub')).toBe(REPOSITORY_URL);
    expect(linkHref('Terms of use')).toBe('/terms');
    expect(linkHref('Privacy notice')).toBe('/privacy');
    expect(linkHref('Contact')).toBe('/contact');
  });

  it.each([
    ['en', 'Terms of use', 'Last updated: 22 December 2026', 'Not allowed'],
    [
      'sr',
      'Uslovi korišćenja',
      'Poslednja izmena: 22. decembar 2026.',
      'Nije dozvoljeno',
    ],
  ])('renders the terms in %s', async (lng, title, updated, heading) => {
    await act(() => i18n.changeLanguage(lng));
    renderPage(<TermsPage />);

    expect(screen.getByRole('heading', { level: 1, name: title })).toBeTruthy();
    expect(
      screen.getByRole('heading', { level: 2, name: heading }),
    ).toBeTruthy();
    expect(screen.getByText(updated)).toBeTruthy();
  });

  it.each([
    ['en', 'Contact and feedback', 'Open an issue on GitHub'],
    ['sr', 'Kontakt i povratne informacije', 'Otvori issue na GitHub-u'],
  ])(
    'renders the contact page with its channels in %s',
    async (lng, title, issuesLink) => {
      await act(() => i18n.changeLanguage(lng));
      renderPage(<ContactPage />);

      expect(
        screen.getByRole('heading', { level: 1, name: title }),
      ).toBeTruthy();
      expect(linkHref(issuesLink)).toBe(ISSUES_URL);
      expect(linkHref(PRIVACY_CONTACT_EMAIL)).toBe(
        `mailto:${PRIVACY_CONTACT_EMAIL}`,
      );
    },
  );
});
