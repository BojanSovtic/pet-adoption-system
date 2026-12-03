import { describe, expect, it } from 'vitest';

import { petQueryKeys } from '../api/pet-query-keys';
import {
  countMoreFilters,
  DEFAULT_PET_LIST_FILTERS,
  getActiveFilters,
  getPetListReturnPath,
  parsePetListParams,
  toPetListQuery,
  toPetListSearchParams,
  type PetListParams,
} from './pet-list-params';

const defaults: PetListParams = {
  ...DEFAULT_PET_LIST_FILTERS,
  sort: 'newest',
  page: 1,
};

const parse = (query: string) => parsePetListParams(new URLSearchParams(query));

describe('parsePetListParams', () => {
  it('uses defaults for an empty URL', () => {
    expect(parse('')).toEqual(defaults);
  });

  it('reads valid values', () => {
    expect(
      parse(
        'search=%20milo%20&species=cat&status=pending&location=novi-sad&sex=female&goodWith=cats,children&ageMin=1&ageMax=5&aloneTime=part-day&sort=age-desc&page=3',
      ),
    ).toEqual({
      search: 'milo',
      species: 'cat',
      status: 'pending',
      location: 'novi-sad',
      sex: 'female',
      // Fixed order, whatever the URL's order.
      goodWith: ['children', 'cats'],
      ageMin: 1,
      ageMax: 5,
      aloneTime: 'part-day',
      sort: 'age-desc',
      page: 3,
    });
  });

  it('falls back to defaults for invalid values', () => {
    expect(
      parse(
        'species=dragon&status=lost&location=atlantis&sex=unknown&aloneTime=unknown&sort=price&page=-2&ageMin=-1&ageMax=abc',
      ),
    ).toEqual(defaults);
    expect(parse('page=abc').page).toBe(1);
    expect(parse('ageMin=1.5&ageMax=101')).toMatchObject({
      ageMin: undefined,
      ageMax: undefined,
    });
  });

  it('keeps only known "good with" targets, once each', () => {
    expect(parse('goodWith=dogs,lizards,dogs,').goodWith).toEqual(['dogs']);
  });

  it('drops the upper bound of an inverted age range', () => {
    expect(parse('ageMin=5&ageMax=2')).toMatchObject({
      ageMin: 5,
      ageMax: undefined,
    });
  });
});

describe('toPetListSearchParams', () => {
  it('leaves defaults out of the URL', () => {
    expect(toPetListSearchParams(defaults).toString()).toBe('');
  });

  it('round-trips through parsing', () => {
    const params: PetListParams = {
      search: 'milo',
      species: 'dog',
      status: 'available',
      location: 'nis',
      sex: 'male',
      goodWith: ['children', 'dogs'],
      ageMin: 0,
      ageMax: 3,
      aloneTime: 'full-day',
      sort: 'name-desc',
      page: 2,
    };

    expect(parsePetListParams(toPetListSearchParams(params))).toEqual(params);
  });

  it('writes "good with" as one comma-separated parameter', () => {
    expect(
      toPetListSearchParams({
        ...defaults,
        goodWith: ['children', 'cats'],
      }).toString(),
    ).toBe('goodWith=children%2Ccats');
  });
});

describe('getActiveFilters', () => {
  it('lists nothing for the defaults, and ignores sort and page', () => {
    expect(getActiveFilters({ ...defaults, sort: 'name', page: 4 })).toEqual(
      [],
    );
  });

  it('lists each filter with the change that removes it', () => {
    const params: PetListParams = {
      ...defaults,
      search: 'max',
      species: 'dog',
      location: 'beograd',
      sex: 'female',
      goodWith: ['children', 'cats'],
      ageMin: 2,
      aloneTime: 'part-day',
    };

    expect(
      getActiveFilters(params).map(({ id, remove }) => [id, remove]),
    ).toEqual([
      ['search', { search: '' }],
      ['species', { species: undefined }],
      ['location', { location: undefined }],
      ['sex', { sex: undefined }],
      ['goodWith.children', { goodWith: ['cats'] }],
      ['goodWith.cats', { goodWith: ['children'] }],
      ['age', { ageMin: undefined, ageMax: undefined }],
      ['aloneTime', { aloneTime: undefined }],
    ]);
  });

  it.each([
    [{ ageMin: 2, ageMax: 5 }, 'filters.ageChip.range'],
    [{ ageMin: 3, ageMax: 3 }, 'filters.ageChip.exactly'],
    [{ ageMin: 2 }, 'filters.ageChip.atLeast'],
    [{ ageMax: 5 }, 'filters.ageChip.upTo'],
    [{ ageMax: 0 }, 'filters.underOneYear'],
    [{ ageMin: 0, ageMax: 0 }, 'filters.underOneYear'],
  ])('labels the age range %o', (range, key) => {
    expect(getActiveFilters({ ...defaults, ...range })[0].label.key).toBe(key);
  });
});

describe('countMoreFilters', () => {
  it('counts filter groups behind "More filters", not species or status', () => {
    expect(
      countMoreFilters({ ...defaults, species: 'cat', location: 'nis' }),
    ).toBe(0);
    expect(
      countMoreFilters({
        ...defaults,
        sex: 'male',
        goodWith: ['children', 'dogs'],
        ageMax: 4,
        aloneTime: 'short',
      }),
    ).toBe(4);
  });
});

describe('petQueryKeys.list', () => {
  it('includes every parameter, so different lists never share a cache entry', () => {
    const base = toPetListQuery(defaults);

    const keys = [
      petQueryKeys.list(base),
      petQueryKeys.list({ ...base, page: 2 }),
      petQueryKeys.list({ ...base, search: 'milo' }),
      petQueryKeys.list({ ...base, species: 'cat' }),
      petQueryKeys.list({ ...base, status: 'adopted' }),
      petQueryKeys.list({ ...base, location: 'nis' }),
      petQueryKeys.list({ ...base, sex: 'female' }),
      petQueryKeys.list({ ...base, goodWith: ['dogs'] }),
      petQueryKeys.list({ ...base, ageMin: 1 }),
      petQueryKeys.list({ ...base, ageMax: 1 }),
      petQueryKeys.list({ ...base, aloneTime: 'short' }),
      petQueryKeys.list({ ...base, sort: 'name' }),
      petQueryKeys.list({ ...base, sort: 'name-desc' }),
    ].map((key) => JSON.stringify(key));

    expect(new Set(keys).size).toBe(keys.length);
  });

  it('sits under the shared "pets" prefix used for invalidation', () => {
    const key = petQueryKeys.list(toPetListQuery(defaults));

    expect(key.slice(0, 2)).toEqual([...petQueryKeys.lists()]);
    expect(key[0]).toBe(petQueryKeys.all[0]);
  });
});

describe('getPetListReturnPath', () => {
  it('returns to the saved list page, search and filters', () => {
    expect(
      getPetListReturnPath({
        petListSearch: '?search=max&status=pending&goodWith=dogs&page=2',
      }),
    ).toBe('/pets?search=max&status=pending&goodWith=dogs&page=2');
  });

  it.each([
    ['no state (a direct link)', null],
    ['state from another page', { from: '/applications' }],
    ['a non-string value', { petListSearch: 2 }],
    ['the first page with defaults', { petListSearch: '' }],
  ])('falls back to the first list page for %s', (_case, state) => {
    expect(getPetListReturnPath(state)).toBe('/pets');
  });

  it('drops unknown or invalid params', () => {
    expect(
      getPetListReturnPath({
        petListSearch: '?page=abc&species=dragon&x=1&sort=name',
      }),
    ).toBe('/pets?sort=name');
  });
});
