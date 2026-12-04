import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { i18n, resources } from '../i18n/config';
import { PRIVACY_CONTACT_EMAIL, PrivacyPage } from './privacy-page';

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

describe('PrivacyPage', () => {
  afterEach(async () => {
    await act(() => i18n.changeLanguage('en'));
  });

  it('has the same structure in English and Serbian', () => {
    expect(shape(resources.sr.privacy)).toEqual(shape(resources.en.privacy));
  });

  it.each([
    [
      'en',
      'Privacy notice',
      [
        'Who runs this site',
        'What the site stores and why',
        'Who can see what',
        'Cookies and browser storage',
        'Service providers',
        'How long data is kept',
        'Your data: copies, corrections and deletion',
      ],
    ],
    [
      'sr',
      'Obaveštenje o privatnosti',
      [
        'Ko vodi ovaj sajt',
        'Šta sajt čuva i zašto',
        'Ko šta može da vidi',
        'Kolačići i skladište pregledača',
        'Pružaoci usluga',
        'Koliko dugo se podaci čuvaju',
        'Tvoji podaci: kopija, ispravka i brisanje',
      ],
    ],
  ])('renders the notice in %s', async (lng, title, headings) => {
    await act(() => i18n.changeLanguage(lng));
    render(<PrivacyPage />);

    expect(screen.getByRole('heading', { level: 1, name: title })).toBeTruthy();
    for (const heading of headings) {
      expect(
        screen.getByRole('heading', { level: 2, name: heading }),
      ).toBeTruthy();
    }
    expect(
      screen
        .getByRole('link', { name: PRIVACY_CONTACT_EMAIL })
        .getAttribute('href'),
    ).toBe(`mailto:${PRIVACY_CONTACT_EMAIL}`);
  });

  it('states who sees applicants, which cookies are used and that nothing tracks', () => {
    render(<PrivacyPage />);
    const text = document.body.textContent ?? '';

    expect(text).toContain('Bojan Sovtić');
    expect(text).toContain(
      'The owner of a pet you apply for: your name, your email address and your application message.',
    );
    expect(text).toContain('sid (cookie)');
    expect(text).toContain('language (browser storage)');
    expect(text).toContain(
      "The site doesn't use analytics, advertising or tracking cookies or scripts",
    );
  });
});
