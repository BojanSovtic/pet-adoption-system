import { describe, expect, it } from 'vitest';

import { formatDate } from './format-date';

// Midday UTC, so the calendar day is the same in every test time zone.
const date = '2026-10-26T12:00:00.000Z';

describe('formatDate', () => {
  it('formats in the interface language', () => {
    expect(formatDate(date, 'en')).toBe('10/26/2026');
    // Serbian in the Latin script, as the interface is written.
    expect(formatDate(date, 'sr')).toBe('26. 10. 2026.');
  });

  it.each(['', 'not-a-date'])(
    'returns an empty string for an unreadable date (%j)',
    (value) => {
      expect(formatDate(value, 'en')).toBe('');
    },
  );
});
