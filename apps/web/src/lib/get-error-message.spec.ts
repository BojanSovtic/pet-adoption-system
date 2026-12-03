import { describe, expect, it, vi } from 'vitest';

import { i18n, resources } from '../i18n/config';
import { ApiError } from './api-client';
import { getErrorMessage, getFieldErrors } from './get-error-message';

// A limit other than the real one (5): the message must follow the shared
// constant, not a number written into the translations.
vi.mock('@pet-adoption/models', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@pet-adoption/models')>()),
  UNANSWERED_MESSAGES_LIMIT: 3,
}));

describe('getErrorMessage', () => {
  it('translates a known API error code', () => {
    expect(getErrorMessage(new ApiError(404, 'PET_NOT_FOUND'))).toBe(
      'The pet could not be found.',
    );
  });

  it('uses the fallback for an unknown code', () => {
    expect(getErrorMessage(new ApiError(418, 'TEAPOT'), 'Fallback')).toBe(
      'Fallback',
    );
  });

  it('shows the configured unanswered-message limit, in both languages', async () => {
    const error = new ApiError(409, 'UNANSWERED_MESSAGES_LIMIT');

    expect(getErrorMessage(error)).toMatch(
      /^You have 3 messages still waiting for a reply\./,
    );

    await i18n.changeLanguage('sr');
    try {
      // 3 takes the Serbian "few" form.
      expect(getErrorMessage(error)).toMatch(
        /^Imaš 3 poruke koje još čekaju odgovor\./,
      );
    } finally {
      await i18n.changeLanguage('en');
    }
  });

  it('has no limit written into the translations', () => {
    for (const language of ['en', 'sr'] as const) {
      const messages = Object.entries(resources[language].common.errors)
        .filter(([key]) => key.startsWith('UNANSWERED_MESSAGES_LIMIT'))
        .map(([, text]) => text);

      expect(messages.length, language).toBeGreaterThan(0);
      for (const text of messages) {
        expect(text).toContain('{{count}}');
        expect(text).not.toMatch(/\d/);
      }
    }
  });

  it('uses the generic message for non-API errors', () => {
    expect(getErrorMessage(new Error('boom'))).toBe(
      'Something went wrong. Please try again.',
    );
  });
});

describe('getFieldErrors', () => {
  it('maps validation issues to top-level fields, first issue wins', () => {
    const error = new ApiError(400, 'VALIDATION_FAILED', [
      { field: 'name', code: 'too_small' },
      { field: 'name', code: 'too_big' },
      { field: 'items.0', code: 'invalid_format' },
      { field: 'age', code: 'some_unknown_code' },
    ]);

    expect(getFieldErrors(error)).toEqual({
      name: 'This value is too short or too small.',
      items: 'This value has an invalid format.',
      age: 'This value is invalid.',
    });
  });

  it('returns no field errors for other errors', () => {
    expect(getFieldErrors(new ApiError(404, 'PET_NOT_FOUND'))).toEqual({});
    expect(getFieldErrors(null)).toEqual({});
  });
});
