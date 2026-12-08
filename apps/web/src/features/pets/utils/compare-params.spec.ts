import { describe, expect, it } from 'vitest';

import { parseCompareIds, toCompareSearch } from './compare-params';

const a = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const b = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const c = 'cccccccccccccccccccccccc';
const d = 'dddddddddddddddddddddddd';

describe('parseCompareIds', () => {
  it('returns nothing without ids', () => {
    expect(parseCompareIds(null)).toEqual([]);
    expect(parseCompareIds('')).toEqual([]);
  });

  it('keeps valid ids in URL order', () => {
    expect(parseCompareIds(`${b},${a}`)).toEqual([b, a]);
  });

  it('drops duplicates, empty entries and values that are not pet ids', () => {
    expect(
      parseCompareIds(`${a},,${a}, ${b} ,pet-1,${'e'.repeat(25)},<x>`),
    ).toEqual([a, b]);
  });

  it('matches ids case-insensitively, as the API does', () => {
    expect(parseCompareIds(`${a.toUpperCase()},${a}`)).toEqual([a]);
  });

  it('keeps at most three pets', () => {
    expect(parseCompareIds([a, b, c, d].join(','))).toEqual([a, b, c]);
  });
});

describe('toCompareSearch', () => {
  it('writes readable commas, and nothing for an empty list', () => {
    expect(toCompareSearch([a, b])).toBe(`?ids=${a},${b}`);
    expect(toCompareSearch([])).toBe('');
  });
});
