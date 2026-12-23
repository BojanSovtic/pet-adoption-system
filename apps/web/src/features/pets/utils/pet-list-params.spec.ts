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
        'search=%20milo%20&species=cat&status=pending&country=RS&locality=%20Novi%20Sad%20&sex=female&goodWith=cats,children&ageMin=1&ageMax=5&aloneTime=part-day&sort=age-desc&page=3',
      ),
    ).toEqual({
      search: 'milo',
      species: 'cat',
      status: 'pending',
      country: 'RS',
      locality: 'Novi Sad',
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
        'species=dragon&status=lost&country=XX&locality=Atlantis&sex=unknown&aloneTime=unknown&sort=price&page=-2&ageMin=-1&ageMax=abc',
      ),
    ).toEqual(defaults);
    expect(parse('page=abc').page).toBe(1);
    expect(parse('ageMin=1.5&ageMax=101')).toMatchObject({
      ageMin: undefined,
      ageMax: undefined,
    });
  });

  it('accepts Kosovo (XK) as a country', () => {
    expect(parse('country=XK').country).toBe('XK');
  });

  it('ignores a locality without a country, which the API would refuse', () => {
    expect(parse('locality=Novi%20Sad')).toEqual(defaults);
  });

  it('ignores the old city parameter', () => {
    expect(parse('location=novi-sad')).toEqual(defaults);
  });

  it('keeps a typed locality as it is, cut to the longest a pet can have', () => {
    expect(parse('country=RS&locality=novi-sad').locality).toBe('novi-sad');
    expect(parse(`country=RS&locality=${'a'.repeat(90)}`).locality).toBe(
      'a'.repeat(80),
    );
  });

  it.each(['-', '...', ' ?! '])(
    'ignores a locality with no letters or digits (%j), which the API would refuse',
    (locality) => {
      const params = parse(
        `country=RS&locality=${encodeURIComponent(locality)}`,
      );

      expect(params).toEqual({ ...defaults, country: 'RS' });
      expect(toPetListQuery(params).locality).toBeUndefined();
      expect(getActiveFilters(params, (code) => code)).toHaveLength(1);
    },
  );

  it.each(['Niš', 'Ниш', '12', 'Novi Sad'])(
    'keeps a locality with letters or digits (%j)',
    (locality) => {
      const params = parse(
        `country=RS&locality=${encodeURIComponent(locality)}`,
      );

      expect(params.locality).toBe(locality);
      expect(toPetListQuery(params)).toMatchObject({ country: 'RS', locality });
    },
  );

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
      country: 'RS',
      locality: 'Niš',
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

  it('writes the typed locality next to its country', () => {
    expect(
      toPetListSearchParams({
        ...defaults,
        country: 'RS',
        locality: 'Novi Sad',
      }).toString(),
    ).toBe('country=RS&locality=Novi+Sad');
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
      country: 'RS',
      locality: 'Beograd',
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
      // Removing the country removes its locality too.
      ['country', { country: undefined, locality: '' }],
      ['locality', { locality: '' }],
      ['sex', { sex: undefined }],
      ['goodWith.children', { goodWith: ['cats'] }],
      ['goodWith.cats', { goodWith: ['children'] }],
      ['age', { ageMin: undefined, ageMax: undefined }],
      ['aloneTime', { aloneTime: undefined }],
    ]);
  });

  it('labels the country chip with the name it is given', () => {
    const [chip] = getActiveFilters({ ...defaults, country: 'RS' }, (code) =>
      code === 'RS' ? 'Serbia' : code,
    );

    expect(chip.label).toEqual({
      key: 'filters.countryChip',
      options: { country: 'Serbia' },
    });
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
      countMoreFilters({
        ...defaults,
        species: 'cat',
        country: 'RS',
        locality: 'Niš',
      }),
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
      petQueryKeys.list({ ...base, country: 'RS' }),
      petQueryKeys.list({ ...base, country: 'XK' }),
      petQueryKeys.list({ ...base, country: 'RS', locality: 'Niš' }),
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

describe('toPetListQuery', () => {
  it('sends the country and the typed locality', () => {
    expect(
      toPetListQuery({ ...defaults, country: 'RS', locality: 'novi sad' }),
    ).toMatchObject({ country: 'RS', locality: 'novi sad' });
  });

  it('sends no empty locality', () => {
    expect(toPetListQuery({ ...defaults, country: 'RS' }).locality).toBe(
      undefined,
    );
  });
});

describe('petQueryKeys.localities', () => {
  it('includes the country and the query', () => {
    const keys = [
      petQueryKeys.localities({ country: 'RS', q: 'no' }),
      petQueryKeys.localities({ country: 'RS', q: 'novi' }),
      petQueryKeys.localities({ country: 'HR', q: 'no' }),
    ].map((key) => JSON.stringify(key));

    expect(new Set(keys).size).toBe(keys.length);
    expect(petQueryKeys.localities({ country: 'RS', q: 'no' })[0]).toBe(
      petQueryKeys.all[0],
    );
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
