import { describe, expect, it } from 'vitest';

import { formatCountry } from './format-country';

describe('formatCountry', () => {
  it('names countries in English', () => {
    expect(formatCountry('RS', 'en')).toBe('Serbia');
    expect(formatCountry('DE', 'en')).toBe('Germany');
  });

  it('names countries in Serbian in the Latin script', () => {
    expect(formatCountry('RS', 'sr')).toBe('Srbija');
    expect(formatCountry('DE', 'sr')).toBe('Nemačka');
  });

  it('names Kosovo (XK, outside ISO 3166-1) in both languages', () => {
    expect(formatCountry('XK', 'en')).toBe('Kosovo');
    expect(formatCountry('XK', 'sr')).toBe('Kosovo');
  });

  it('shows a code it cannot read as it is', () => {
    expect(formatCountry('not-a-code', 'en')).toBe('not-a-code');
  });
});
