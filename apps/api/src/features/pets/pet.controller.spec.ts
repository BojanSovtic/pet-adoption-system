import mongoose from 'mongoose';
import request from 'supertest';
import { PET_AGE_MAX, toLocalityKey } from '@pet-adoption/models';

import { app } from '../../app';
import { LOCALITY_SEARCHES_PER_IP } from '../../core/middleware/rate-limit';
import {
  createSignedInAgent,
  type SignedInAgent,
} from '../../test/auth-test-helpers';
import { UserModel } from '../users/user.model';
import { PetModel } from './pet.model';

const validPet = {
  name: 'Milo',
  species: 'dog',
  age: 3,
  description: 'A friendly dog.',
  location: { country: 'RS', locality: 'Novi Sad' },
  handover: ['meet'],
};

/** A location as stored, for pets inserted directly with `seedPets`. */
const storedLocation = (country: string, locality: string) => ({
  country,
  locality,
  localityKey: toLocalityKey(locality),
});

/** `validPet` as stored, for `PetModel.insertMany`, which skips the API. */
const storedValidPet = {
  ...validPet,
  location: storedLocation('RS', 'Novi Sad'),
};

const missingPetId = '507f1f77bcf86cd799439011';

const createPetAs = async (
  { agent }: SignedInAgent,
  pet: object = validPet,
): Promise<string> => {
  const response = await agent.post('/api/pets').send(pet);

  return response.body._id;
};

type SeedPet = {
  name?: string;
  species?: string;
  status?: string;
  age?: number;
  /** A stored location, or anything else an old document may hold. */
  location?: unknown;
  handover?: string[];
  sex?: string;
  compatibility?: Record<string, string>;
  aloneTime?: string;
  hiddenAt?: Date;
  createdAt?: Date;
};

/**
 * Inserts pets directly (much faster than the API) with predictable
 * `createdAt` values: each pet is one minute newer than the previous one.
 */
const seedPets = async (
  pets: SeedPet[],
  owner: mongoose.Types.ObjectId | string = new mongoose.Types.ObjectId(),
): Promise<void> => {
  const start = Date.UTC(2026, 0, 1);

  await PetModel.collection.insertMany(
    pets.map((pet, index) => {
      const createdAt = pet.createdAt ?? new Date(start + index * 60_000);

      return {
        owner,
        name: `Pet ${index}`,
        species: 'dog',
        status: 'available',
        age: 1,
        description: 'A pet.',
        ...pet,
        createdAt,
        updatedAt: createdAt,
      };
    }),
  );
};

const names = (response: { body: { items: Array<{ name: string }> } }) =>
  response.body.items.map((pet) => pet.name);

describe('GET /api/pets', () => {
  it('is public and returns pets newest first with their owner', async () => {
    const owner = await createSignedInAgent();
    await createPetAs(owner, { ...validPet, name: 'Milo' });
    await createPetAs(owner, { ...validPet, name: 'Luna' });

    const response = await request(app).get('/api/pets');

    expect(response.status).toBe(200);
    expect(names(response)).toEqual(['Luna', 'Milo']);
    expect(response.body.items[0].owner).toBe(owner.userId);
  });

  describe('pagination', () => {
    it('returns the first 12 pets and metadata by default', async () => {
      await seedPets(Array.from({ length: 15 }, () => ({})));

      const response = await request(app).get('/api/pets');

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        page: 1,
        pageSize: 12,
        totalItems: 15,
        totalPages: 2,
      });
      expect(response.body.items).toHaveLength(12);
      // Newest first: the last inserted pet comes first.
      expect(response.body.items[0].name).toBe('Pet 14');
    });

    it('returns later pages', async () => {
      await seedPets(Array.from({ length: 15 }, () => ({})));

      const response = await request(app).get('/api/pets?page=2');

      expect(response.body.page).toBe(2);
      expect(names(response)).toEqual(['Pet 2', 'Pet 1', 'Pet 0']);
    });

    it('returns an empty page past the end, with correct totals', async () => {
      await seedPets([{}, {}]);

      const response = await request(app).get('/api/pets?page=5&pageSize=1');

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        items: [],
        page: 5,
        pageSize: 1,
        totalItems: 2,
        totalPages: 2,
      });
    });

    it('reports zero pages when there are no pets', async () => {
      const response = await request(app).get('/api/pets');

      expect(response.body).toEqual({
        items: [],
        page: 1,
        pageSize: 12,
        totalItems: 0,
        totalPages: 0,
      });
    });

    it('accepts the maximum page size', async () => {
      await seedPets(Array.from({ length: 51 }, () => ({})));

      const response = await request(app).get('/api/pets?pageSize=50');

      expect(response.status).toBe(200);
      expect(response.body.items).toHaveLength(50);
    });

    it('keeps a stable order across pages when sort values are equal', async () => {
      const sameTime = new Date(Date.UTC(2026, 0, 1));
      await seedPets(
        Array.from({ length: 5 }, () => ({ createdAt: sameTime })),
      );

      const pages = await Promise.all(
        [1, 2, 3].map((page) =>
          request(app).get(`/api/pets?pageSize=2&page=${page}`),
        ),
      );
      const ids = pages.flatMap((page) =>
        page.body.items.map((pet: { _id: string }) => pet._id),
      );

      expect(ids).toHaveLength(5);
      expect(new Set(ids).size).toBe(5);
    });

    it('treats empty parameters as not set', async () => {
      await seedPets([{}]);

      const response = await request(app).get(
        '/api/pets?page=&pageSize=&species=&status=&sort=&search=&country=&locality=&sex=&goodWith=&ageMin=&ageMax=&aloneTime=',
      );

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({ page: 1, pageSize: 12 });
    });
  });

  describe('validation', () => {
    it.each([
      ['page=0', 'page', 'too_small'],
      ['page=abc', 'page', 'invalid_type'],
      ['page=1.5', 'page', 'invalid_type'],
      ['page=10001', 'page', 'too_big'],
      ['pageSize=0', 'pageSize', 'too_small'],
      ['pageSize=51', 'pageSize', 'too_big'],
      ['species=dragon', 'species', 'invalid_value'],
      ['species=dog&species=cat', 'species', 'invalid_value'],
      ['status=lost', 'status', 'invalid_value'],
      ['sort=price', 'sort', 'invalid_value'],
      [`search=${'a'.repeat(101)}`, 'search', 'too_big'],
      ['country=XX', 'country', 'invalid_value'],
      ['country=rs', 'country', 'invalid_value'],
      ['country=Serbia', 'country', 'invalid_value'],
      ['country=RS&country=XK', 'country', 'invalid_value'],
      [`country=RS&locality=${'a'.repeat(81)}`, 'locality', 'too_big'],
      ['country=RS&locality=---', 'locality', 'too_small'],
      ['country=RS&locality=nis&locality=cacak', 'locality', 'invalid_type'],
      // The same name exists in many countries.
      ['locality=nis', 'locality', 'custom'],
      ['sex=unknown', 'sex', 'invalid_value'],
      ['goodWith=children,lizards', 'goodWith.1', 'invalid_value'],
      ['goodWith=children&goodWith=dogs', 'goodWith', 'invalid_type'],
      ['ageMin=-1', 'ageMin', 'too_small'],
      ['ageMin=abc', 'ageMin', 'invalid_type'],
      ['ageMax=101', 'ageMax', 'too_big'],
      ['ageMax=2.5', 'ageMax', 'invalid_type'],
      ['aloneTime=unknown', 'aloneTime', 'invalid_value'],
    ])('rejects %s', async (query, field, code) => {
      const response = await request(app).get(`/api/pets?${query}`);

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('VALIDATION_FAILED');
      expect(response.body.details).toContainEqual({ field, code });
    });

    it('ignores unknown parameters', async () => {
      const response = await request(app).get('/api/pets?color=brown');

      expect(response.status).toBe(200);
    });
  });

  describe('search and filters', () => {
    it('searches names case-insensitively, anywhere in the name', async () => {
      await seedPets([{ name: 'Milo' }, { name: 'Luna' }, { name: 'Camilo' }]);

      const response = await request(app).get('/api/pets?search=MIL');

      expect(names(response)).toEqual(['Camilo', 'Milo']);
      expect(response.body.totalItems).toBe(2);
    });

    it('matches the search text literally, not as a pattern', async () => {
      await seedPets([{ name: 'a.b' }, { name: 'axb' }, { name: 'a*' }]);

      const dot = await request(app).get('/api/pets?search=a.b');
      const star = await request(app).get(
        `/api/pets?search=${encodeURIComponent('a*')}`,
      );

      expect(names(dot)).toEqual(['a.b']);
      expect(names(star)).toEqual(['a*']);
    });

    it('filters by species and status', async () => {
      await seedPets([
        { name: 'Rex', species: 'dog', status: 'available' },
        { name: 'Tom', species: 'cat', status: 'available' },
        { name: 'Kit', species: 'cat', status: 'adopted' },
      ]);

      const cats = await request(app).get('/api/pets?species=cat');
      const adopted = await request(app).get('/api/pets?status=adopted');

      expect(names(cats)).toEqual(['Kit', 'Tom']);
      expect(names(adopted)).toEqual(['Kit']);
    });

    it('combines search, filters and paging, counting only matches', async () => {
      await seedPets([
        ...Array.from({ length: 4 }, (_, i) => ({
          name: `Cat ${i}`,
          species: 'cat',
        })),
        { name: 'Cat adopted', species: 'cat', status: 'adopted' },
        ...Array.from({ length: 10 }, (_, i) => ({ name: `Cat-dog ${i}` })),
      ]);

      const response = await request(app).get(
        '/api/pets?search=cat&species=cat&status=available&pageSize=3&page=2',
      );

      expect(response.body).toMatchObject({
        page: 2,
        pageSize: 3,
        totalItems: 4,
        totalPages: 2,
      });
      expect(names(response)).toEqual(['Cat 0']);
    });
  });

  describe('advanced filters', () => {
    const yes = { children: 'yes', dogs: 'yes', cats: 'yes' };

    it('filters by country, leaving out pets without a location', async () => {
      await seedPets([
        { name: 'Rex', location: storedLocation('RS', 'Beograd') },
        { name: 'Hans', location: storedLocation('DE', 'Berlin') },
        { name: 'Max', location: storedLocation('RS', 'Niš') },
        // Listed before locations existed.
        { name: 'Legacy' },
        // The earlier, never released string format (development data).
        { name: 'Old format', location: 'beograd' },
      ]);

      const serbia = await request(app).get('/api/pets?country=RS');
      const all = await request(app).get('/api/pets');

      expect(names(serbia)).toEqual(['Max', 'Rex']);
      expect(serbia.body.totalItems).toBe(2);
      expect(all.body.totalItems).toBe(5);
    });

    it('filters by locality within the country, whatever the spelling', async () => {
      await seedPets([
        { name: 'Latin', location: storedLocation('RS', 'Čačak') },
        { name: 'Cyrillic', location: storedLocation('RS', 'Чачак') },
        { name: 'Plain', location: storedLocation('RS', 'Cacak') },
        { name: 'Elsewhere', location: storedLocation('RS', 'Kraljevo') },
        { name: 'Same name abroad', location: storedLocation('ME', 'Čačak') },
      ]);

      for (const query of ['Čačak', 'cacak', 'ЧАЧАК', ' čačak ']) {
        const response = await request(app).get(
          `/api/pets?country=RS&locality=${encodeURIComponent(query)}`,
        );

        expect(names(response)).toEqual(['Plain', 'Cyrillic', 'Latin']);
      }
    });

    it('matches only the listed locality, also for pets offering delivery', async () => {
      await seedPets([
        {
          name: 'Delivers',
          location: storedLocation('RS', 'Mrčajevci'),
          handover: ['pickup', 'delivery'],
        },
        { name: 'Local', location: storedLocation('RS', 'Čačak') },
      ]);

      const cacak = await request(app).get(
        '/api/pets?country=RS&locality=cacak',
      );

      expect(names(cacak)).toEqual(['Local']);
    });

    it('combines the location with other filters, sorting and paging', async () => {
      const nis = storedLocation('RS', 'Niš');
      await seedPets([
        { name: 'Ada', location: nis, species: 'cat', age: 5 },
        { name: 'Bea', location: nis, species: 'cat', age: 1 },
        { name: 'Cleo', location: nis, species: 'cat', age: 3 },
        { name: 'Dog', location: nis, species: 'dog', age: 4 },
        {
          name: 'Elsewhere',
          location: storedLocation('RS', 'Beograd'),
          species: 'cat',
          age: 2,
        },
      ]);

      const response = await request(app).get(
        '/api/pets?country=RS&locality=nis&species=cat&sort=age&pageSize=2&page=2',
      );

      expect(response.body).toMatchObject({ totalItems: 3, totalPages: 2 });
      expect(names(response)).toEqual(['Ada']);
    });

    it('ignores the earlier `location` parameter', async () => {
      await seedPets([{ name: 'Rex', location: storedLocation('RS', 'Niš') }]);

      const response = await request(app).get('/api/pets?location=beograd');

      expect(response.status).toBe(200);
      expect(response.body.totalItems).toBe(1);
    });

    it('filters by sex', async () => {
      await seedPets([
        { name: 'Rex', sex: 'male' },
        { name: 'Luna', sex: 'female' },
        { name: 'Pip', sex: 'unknown' },
      ]);

      const response = await request(app).get('/api/pets?sex=female');

      expect(names(response)).toEqual(['Luna']);
    });

    it('requires a confirmed "yes" for every selected "good with" target', async () => {
      await seedPets([
        { name: 'All', compatibility: yes },
        { name: 'Kids only', compatibility: { ...yes, cats: 'no' } },
        {
          name: 'Kids, cats unknown',
          compatibility: { ...yes, cats: 'unknown' },
        },
        { name: 'No kids', compatibility: { ...yes, children: 'no' } },
        // Stored before the profile facts existed: reads as unknown.
        { name: 'Legacy' },
      ]);

      const children = await request(app).get('/api/pets?goodWith=children');
      const both = await request(app).get(
        '/api/pets?goodWith=children,cats,children',
      );

      expect(names(children)).toEqual([
        'Kids, cats unknown',
        'Kids only',
        'All',
      ]);
      expect(names(both)).toEqual(['All']);
    });

    it('filters by an inclusive age range or a single bound', async () => {
      await seedPets(
        [0, 1, 3, 5, 8].map((age) => ({ name: `Age ${age}`, age })),
      );

      const range = await request(app).get('/api/pets?ageMin=1&ageMax=5');
      const atLeast = await request(app).get('/api/pets?ageMin=5');
      const upTo = await request(app).get('/api/pets?ageMax=0');
      const inverted = await request(app).get('/api/pets?ageMin=5&ageMax=1');

      expect(names(range)).toEqual(['Age 5', 'Age 3', 'Age 1']);
      expect(names(atLeast)).toEqual(['Age 8', 'Age 5']);
      expect(names(upTo)).toEqual(['Age 0']);
      // An inverted range is not an error; it just matches nothing.
      expect(inverted.status).toBe(200);
      expect(inverted.body.totalItems).toBe(0);
    });

    it('treats the alone-time filter as "at least this long"', async () => {
      await seedPets([
        { name: 'Short', aloneTime: 'short' },
        { name: 'Part', aloneTime: 'part-day' },
        { name: 'Full', aloneTime: 'full-day' },
        { name: 'Unknown', aloneTime: 'unknown' },
        { name: 'Legacy' },
      ]);

      const partDay = await request(app).get('/api/pets?aloneTime=part-day');
      const short = await request(app).get('/api/pets?aloneTime=short');

      expect(names(partDay)).toEqual(['Full', 'Part']);
      expect(names(short)).toEqual(['Full', 'Part', 'Short']);
    });

    it('combines every filter with sorting and paging, counting only matches', async () => {
      const match = {
        species: 'dog',
        sex: 'female',
        compatibility: { children: 'yes', dogs: 'yes', cats: 'unknown' },
        aloneTime: 'full-day',
      };
      await seedPets([
        { ...match, name: 'Ada', age: 4 },
        { ...match, name: 'Bea', age: 2 },
        { ...match, name: 'Cleo', age: 3 },
        { ...match, name: 'Too old', age: 9 },
        { ...match, name: 'Male', sex: 'male', age: 3 },
        { ...match, name: 'Cat', species: 'cat', age: 3 },
        { ...match, name: 'Alone less', aloneTime: 'short', age: 3 },
        {
          ...match,
          name: 'Not with dogs',
          compatibility: { ...match.compatibility, dogs: 'no' },
          age: 3,
        },
      ]);

      const response = await request(app).get(
        '/api/pets?species=dog&sex=female&goodWith=children,dogs&ageMin=2&ageMax=4&aloneTime=part-day&sort=age-desc&pageSize=2&page=2',
      );

      expect(response.body).toMatchObject({
        page: 2,
        pageSize: 2,
        totalItems: 3,
        totalPages: 2,
      });
      expect(names(response)).toEqual(['Bea']);
    });

    it('returns an empty page when nothing matches', async () => {
      await seedPets([{ name: 'Rex', sex: 'male' }]);

      const response = await request(app).get(
        '/api/pets?sex=female&goodWith=cats',
      );

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        items: [],
        totalItems: 0,
        totalPages: 0,
      });
    });
  });

  describe('sorting', () => {
    beforeEach(async () => {
      // Listed in this order, so Daisy is the newest listing. Bella and Daisy
      // share an age; charlie and Charlie share a name (ignoring case).
      await seedPets([
        { name: 'charlie', age: 2 },
        { name: 'Bella', age: 7 },
        { name: 'alfie', age: 1 },
        { name: 'Charlie', age: 4 },
        { name: 'Daisy', age: 7 },
      ]);
    });

    it.each([
      ['newest', ['Daisy', 'Charlie', 'alfie', 'Bella', 'charlie']],
      ['oldest', ['charlie', 'Bella', 'alfie', 'Charlie', 'Daisy']],
      ['name', ['alfie', 'Bella', 'Charlie', 'charlie', 'Daisy']],
      ['name-desc', ['Daisy', 'Charlie', 'charlie', 'Bella', 'alfie']],
      ['age', ['alfie', 'charlie', 'Charlie', 'Daisy', 'Bella']],
      ['age-desc', ['Daisy', 'Bella', 'Charlie', 'charlie', 'alfie']],
    ])(
      'sorts by %s, newest listing first among equal values',
      async (sort, expected) => {
        const response = await request(app).get(`/api/pets?sort=${sort}`);

        expect(names(response)).toEqual(expected);
      },
    );

    it('keeps the order across pages with a filter applied', async () => {
      const pages = await Promise.all(
        [1, 2].map((page) =>
          request(app).get(
            `/api/pets?sort=age-desc&ageMin=2&pageSize=2&page=${page}`,
          ),
        ),
      );

      expect(pages.flatMap(names)).toEqual([
        'Daisy',
        'Bella',
        'Charlie',
        'charlie',
      ]);
    });
  });
});

describe('GET /api/pets/:id', () => {
  it('is public and includes the owner id', async () => {
    const owner = await createSignedInAgent();
    const petId = await createPetAs(owner);

    const response = await request(app).get(`/api/pets/${petId}`);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      _id: petId,
      owner: owner.userId,
      name: 'Milo',
    });
  });

  it('returns 404 when the pet does not exist', async () => {
    const response = await request(app).get(`/api/pets/${missingPetId}`);

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ code: 'PET_NOT_FOUND' });
  });

  it('rejects an invalid pet id', async () => {
    const response = await request(app).get('/api/pets/banana');

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ code: 'INVALID_PET_ID' });
  });
});

describe('GET /api/pets/mine', { timeout: 20_000 }, () => {
  it('requires authentication', async () => {
    const response = await request(app).get('/api/pets/mine');

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ code: 'UNAUTHENTICATED' });
  });

  it("returns only the signed-in user's pets, including adopted and hidden ones", async () => {
    const owner = await createSignedInAgent('owner@example.com');
    const other = await createSignedInAgent('other@example.com');

    await PetModel.insertMany([
      { ...storedValidPet, name: 'Mine', owner: owner.userId },
      {
        ...storedValidPet,
        name: 'Adopted',
        owner: owner.userId,
        status: 'adopted',
      },
      {
        ...storedValidPet,
        name: 'Hidden',
        owner: owner.userId,
        hiddenAt: new Date(),
      },
      { ...storedValidPet, name: 'Theirs', owner: other.userId },
    ]);

    const response = await owner.agent.get('/api/pets/mine');

    expect(response.status).toBe(200);
    expect(
      response.body.items.map((pet: { name: string }) => pet.name).sort(),
    ).toEqual(['Adopted', 'Hidden', 'Mine']);
    expect(response.body).toMatchObject({ page: 1, totalItems: 3 });
    expect(
      response.body.items.find(
        (pet: { name: string }) => pet.name === 'Hidden',
      ),
    ).toMatchObject({ hidden: true });
  });

  it('ignores an owner sent by the client', async () => {
    const owner = await createSignedInAgent('owner@example.com');
    const other = await createSignedInAgent('other@example.com');
    await PetModel.insertMany([
      { ...storedValidPet, name: 'Theirs', owner: other.userId },
    ]);

    const response = await owner.agent.get(
      `/api/pets/mine?owner=${other.userId}&userId=${other.userId}`,
    );

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ items: [], totalItems: 0 });
  });

  it('pages the list and validates paging', async () => {
    const owner = await createSignedInAgent();
    await PetModel.insertMany(
      Array.from({ length: 3 }, (_, index) => ({
        ...storedValidPet,
        name: `Pet ${index}`,
        owner: owner.userId,
      })),
    );

    const second = await owner.agent.get('/api/pets/mine?page=2&pageSize=2');
    expect(second.body).toMatchObject({
      page: 2,
      totalItems: 3,
      totalPages: 2,
    });
    expect(second.body.items).toHaveLength(1);

    const invalid = await owner.agent.get('/api/pets/mine?page=0');
    expect(invalid.status).toBe(400);
    expect(invalid.body.code).toBe('VALIDATION_FAILED');
  });

  describe('search, status filter and sorting', () => {
    let owner: SignedInAgent;

    beforeEach(async () => {
      owner = await createSignedInAgent('owner@example.com');
      // Listed in this order, so Daisy is the newest listing.
      await seedPets(
        [
          { name: 'charlie', status: 'available' },
          { name: 'Bella', status: 'adopted' },
          { name: 'alfie', status: 'pending' },
          { name: 'Charlie Brown', status: 'adopted' },
          { name: 'Daisy', status: 'available' },
        ],
        new mongoose.Types.ObjectId(owner.userId),
      );
      // Another owner's matching pet never appears.
      await seedPets([{ name: 'Charlie', status: 'adopted' }]);
    });

    const mine = (query: string) => owner.agent.get(`/api/pets/mine?${query}`);

    it('searches names case-insensitively, anywhere in the name, ignoring outer spaces', async () => {
      const response = await mine(`search=${encodeURIComponent('  CHAR ')}`);

      expect(response.status).toBe(200);
      expect(names(response)).toEqual(['Charlie Brown', 'charlie']);
      expect(response.body).toMatchObject({ totalItems: 2, totalPages: 1 });
    });

    it('treats an empty search as no search', async () => {
      const response = await mine('search=&status=');

      expect(response.body.totalItems).toBe(5);
    });

    it('filters by each status', async () => {
      const available = await mine('status=available');
      const pending = await mine('status=pending');
      const adopted = await mine('status=adopted');

      expect(names(available)).toEqual(['Daisy', 'charlie']);
      expect(names(pending)).toEqual(['alfie']);
      expect(names(adopted)).toEqual(['Charlie Brown', 'Bella']);
    });

    it.each([
      ['newest', ['Daisy', 'Charlie Brown', 'alfie', 'Bella', 'charlie']],
      ['oldest', ['charlie', 'Bella', 'alfie', 'Charlie Brown', 'Daisy']],
      ['name', ['alfie', 'Bella', 'charlie', 'Charlie Brown', 'Daisy']],
      ['name-desc', ['Daisy', 'Charlie Brown', 'charlie', 'Bella', 'alfie']],
    ])('sorts by %s', async (sort, expected) => {
      expect(names(await mine(`sort=${sort}`))).toEqual(expected);
    });

    it('combines search, status, sorting and paging, counting only matches', async () => {
      const pages = await Promise.all(
        [1, 2].map((page) =>
          mine(`search=a&status=adopted&sort=name&pageSize=1&page=${page}`),
        ),
      );

      expect(pages.flatMap(names)).toEqual(['Bella', 'Charlie Brown']);
      expect(pages[1].body).toMatchObject({
        page: 2,
        totalItems: 2,
        totalPages: 2,
      });
    });

    it('returns an empty page when nothing matches', async () => {
      const response = await mine('search=zzz&status=pending');

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        items: [],
        totalItems: 0,
        totalPages: 0,
      });
    });

    it('rejects an unknown status or sort, including the public age sorts', async () => {
      for (const query of ['status=lost', 'sort=age', 'sort=random']) {
        const response = await mine(query);

        expect(response.status).toBe(400);
        expect(response.body.code).toBe('VALIDATION_FAILED');
      }
    });

    it('ignores the public list filters', async () => {
      const response = await mine('species=cat&country=RS&locality=nis');

      expect(response.body.totalItems).toBe(5);
    });
  });

  it('keeps the deletion rule: a pet with a pending application stays', async () => {
    const owner = await createSignedInAgent('owner@example.com');
    const applicant = await createSignedInAgent('applicant@example.com');
    const petId = await createPetAs(owner);
    await applicant.agent
      .post(`/api/pets/${petId}/applications`)
      .send({ message: 'We have a garden.' });

    const deletion = await owner.agent.delete(`/api/pets/${petId}`);
    expect(deletion.status).toBe(409);
    expect(deletion.body).toEqual({ code: 'PET_HAS_ACTIVE_APPLICATIONS' });

    const mine = await owner.agent.get('/api/pets/mine');
    expect(mine.body.items).toEqual([
      expect.objectContaining({ _id: petId, status: 'pending' }),
    ]);
  });
});

describe('POST /api/pets', () => {
  it('requires authentication', async () => {
    const response = await request(app).post('/api/pets').send(validPet);

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ code: 'UNAUTHENTICATED' });
    expect(await PetModel.countDocuments()).toBe(0);
  });

  it('creates a pet owned by the signed-in user', async () => {
    const owner = await createSignedInAgent();

    const response = await owner.agent.post('/api/pets').send(validPet);

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      ...validPet,
      owner: owner.userId,
      status: 'available',
    });
  });

  it('ignores an owner id supplied in the body', async () => {
    const victim = await createSignedInAgent('victim@example.com');
    const attacker = await createSignedInAgent('attacker@example.com');

    const response = await attacker.agent
      .post('/api/pets')
      .send({ ...validPet, owner: victim.userId });

    expect(response.status).toBe(201);
    expect(response.body.owner).toBe(attacker.userId);
  });

  it('rejects a session whose user no longer exists', async () => {
    const owner = await createSignedInAgent();
    await UserModel.deleteMany({});

    const response = await owner.agent.post('/api/pets').send(validPet);

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ code: 'UNAUTHENTICATED' });
    expect(await PetModel.countDocuments()).toBe(0);
  });

  it('rejects an invalid pet', async () => {
    const owner = await createSignedInAgent();

    const response = await owner.agent.post('/api/pets').send({
      name: '',
      species: 'dragon',
      age: -5,
      description: '',
    });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      code: 'VALIDATION_FAILED',
      details: [
        { field: 'name', code: 'too_small' },
        { field: 'species', code: 'invalid_value' },
        { field: 'age', code: 'too_small' },
        { field: 'description', code: 'too_small' },
      ],
    });
  });

  it.each([
    ['the earlier id format', 'novi-sad', 'location', 'invalid_type'],
    ['an empty location', {}, 'location.country', 'invalid_value'],
    ['null', null, 'location', 'invalid_type'],
    [
      'an unknown country',
      { country: 'XX', locality: 'Novi Sad' },
      'location.country',
      'invalid_value',
    ],
    [
      'a lowercase country',
      { country: 'rs', locality: 'Novi Sad' },
      'location.country',
      'invalid_value',
    ],
    [
      'a missing locality',
      { country: 'RS' },
      'location.locality',
      'invalid_type',
    ],
    [
      'an empty locality',
      { country: 'RS', locality: '   ' },
      'location.locality',
      'too_small',
    ],
    [
      'a one-letter locality',
      { country: 'RS', locality: ' N ' },
      'location.locality',
      'too_small',
    ],
    [
      'a too long locality',
      { country: 'RS', locality: 'a'.repeat(81) },
      'location.locality',
      'too_big',
    ],
    [
      'a locality of digits only',
      { country: 'RS', locality: '11000' },
      'location.locality',
      'invalid_format',
    ],
    [
      'a locality of punctuation only',
      { country: 'RS', locality: '--?!' },
      'location.locality',
      'invalid_format',
    ],
    [
      'a control character',
      { country: 'RS', locality: 'Novi\u0000Sad' },
      'location.locality',
      'invalid_format',
    ],
  ])('rejects %s', async (_case, location, field, code) => {
    const owner = await createSignedInAgent();

    const response = await owner.agent
      .post('/api/pets')
      .send({ ...validPet, location });

    expect(response.status).toBe(400);
    expect(response.body.details).toContainEqual({ field, code });
    expect(await PetModel.countDocuments()).toBe(0);
  });

  it.each([
    ['empty', [], 'handover', 'too_small'],
    ['an unknown option', ['home'], 'handover.0', 'invalid_value'],
    ['a string', 'pickup', 'handover', 'invalid_type'],
  ])('rejects %s handover', async (_case, handover, field, code) => {
    const owner = await createSignedInAgent();

    const response = await owner.agent
      .post('/api/pets')
      .send({ ...validPet, handover });

    expect(response.status).toBe(400);
    expect(response.body.details).toEqual([{ field, code }]);
    expect(await PetModel.countDocuments()).toBe(0);
  });

  it('stores the locality as written, with a key derived on the server', async () => {
    const owner = await createSignedInAgent();

    const response = await owner.agent.post('/api/pets').send({
      ...validPet,
      location: {
        country: 'RS',
        locality: '  Mrčajevci \n (Čačak) ',
        // Never accepted from clients.
        localityKey: 'beograd',
      },
    });

    const expected = {
      country: 'RS',
      locality: 'Mrčajevci (Čačak)',
      localityKey: 'mrcajevci-cacak',
    };
    expect(response.status).toBe(201);
    expect(response.body.location).toEqual(expected);
    expect(
      (await request(app).get(`/api/pets/${response.body._id}`)).body.location,
    ).toEqual(expected);
  });

  it('accepts XK as a country', async () => {
    const owner = await createSignedInAgent();

    const response = await owner.agent
      .post('/api/pets')
      .send({ ...validPet, location: { country: 'XK', locality: 'Prizren' } });

    expect(response.status).toBe(201);
    expect(response.body.location.country).toBe('XK');
  });

  it('stores the handover options once each, in the fixed order', async () => {
    const owner = await createSignedInAgent();

    const response = await owner.agent.post('/api/pets').send({
      ...validPet,
      handover: ['delivery', 'pickup', 'delivery'],
    });

    expect(response.status).toBe(201);
    expect(response.body.handover).toEqual(['pickup', 'delivery']);
  });

  // Clients released before locations existed send neither field; until
  // they are gone the API accepts their listings.
  it('accepts a pet without location and handover from older clients', async () => {
    const owner = await createSignedInAgent();
    const {
      location: _location,
      handover: _handover,
      ...oldClientPet
    } = validPet;

    const response = await owner.agent.post('/api/pets').send(oldClientPet);

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({ location: null, handover: [] });
    const stored = await PetModel.collection.findOne({
      _id: new mongoose.Types.ObjectId(response.body._id),
    });
    expect(stored).not.toHaveProperty('location');
    expect(stored).not.toHaveProperty('handover');
  });

  it.each([0, 1, PET_AGE_MAX])('accepts age %s', async (age) => {
    const owner = await createSignedInAgent();

    const response = await owner.agent
      .post('/api/pets')
      .send({ ...validPet, age });

    expect(response.status).toBe(201);
    expect(response.body.age).toBe(age);
  });

  it.each([
    [PET_AGE_MAX + 1, 'too_big'],
    [1_000_000_000, 'too_big'],
    [-1, 'too_small'],
  ])('rejects age %s as %s', async (age, code) => {
    const owner = await createSignedInAgent();

    const response = await owner.agent
      .post('/api/pets')
      .send({ ...validPet, age });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      code: 'VALIDATION_FAILED',
      details: [{ field: 'age', code }],
    });
    expect(await PetModel.countDocuments()).toBe(0);
  });

  it.each([2.5, '3'])('rejects a non-integer age (%s)', async (age) => {
    const owner = await createSignedInAgent();

    const response = await owner.agent
      .post('/api/pets')
      .send({ ...validPet, age });

    expect(response.status).toBe(400);
    expect(response.body.code).toBe('VALIDATION_FAILED');
    expect(response.body.details).toEqual([
      expect.objectContaining({ field: 'age' }),
    ]);
    expect(await PetModel.countDocuments()).toBe(0);
  });

  it('rejects a malformed JSON body', async () => {
    const response = await request(app)
      .post('/api/pets')
      .set('Content-Type', 'application/json')
      .send('{"name": ');

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ code: 'INVALID_JSON' });
  });
});

describe('pet profile facts', () => {
  const profile = {
    sex: 'female',
    breed: 'Lop-eared mix',
    compatibility: { children: 'yes', dogs: 'no', cats: 'unknown' },
    aloneTime: 'part-day',
  };

  const defaults = {
    sex: 'unknown',
    breed: '',
    compatibility: { children: 'unknown', dogs: 'unknown', cats: 'unknown' },
    aloneTime: 'unknown',
  };

  it('stores and returns the facts, for any species', async () => {
    const owner = await createSignedInAgent();

    const response = await owner.agent
      .post('/api/pets')
      .send({ ...validPet, species: 'rabbit', ...profile });

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({ species: 'rabbit', ...profile });

    const details = await request(app).get(`/api/pets/${response.body._id}`);
    expect(details.body).toMatchObject(profile);
  });

  it('accepts a pet without facts and fills in "unknown"', async () => {
    const owner = await createSignedInAgent();

    const response = await owner.agent.post('/api/pets').send(validPet);

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject(defaults);
  });

  it('fills in a partly given compatibility', async () => {
    const owner = await createSignedInAgent();

    const response = await owner.agent
      .post('/api/pets')
      .send({ ...validPet, compatibility: { cats: 'yes' } });

    expect(response.body.compatibility).toEqual({
      children: 'unknown',
      dogs: 'unknown',
      cats: 'yes',
    });
  });

  it('reads pets stored before the facts existed as "unknown"', async () => {
    // Inserted directly, without the new fields, like an old document.
    await seedPets([{ name: 'Old timer' }]);

    const list = await request(app).get('/api/pets');
    expect(list.body.items[0]).toMatchObject({
      name: 'Old timer',
      ...defaults,
      location: null,
      handover: [],
    });

    const details = await request(app).get(
      `/api/pets/${list.body.items[0]._id}`,
    );
    expect(details.body).toMatchObject({
      ...defaults,
      location: null,
      handover: [],
    });
  });

  it('rejects invalid facts', async () => {
    const owner = await createSignedInAgent();

    const response = await owner.agent.post('/api/pets').send({
      ...validPet,
      sex: 'robot',
      breed: 'x'.repeat(61),
      compatibility: { children: 'maybe' },
      aloneTime: 'week',
    });

    expect(response.status).toBe(400);
    expect(response.body.details).toEqual([
      { field: 'sex', code: 'invalid_value' },
      { field: 'breed', code: 'too_big' },
      { field: 'compatibility.children', code: 'invalid_value' },
      { field: 'aloneTime', code: 'invalid_value' },
    ]);
    expect(await PetModel.countDocuments()).toBe(0);
  });

  it('resets omitted facts on PUT, which replaces the whole pet', async () => {
    const owner = await createSignedInAgent();
    const petId = await createPetAs(owner, { ...validPet, ...profile });

    const response = await owner.agent
      .put(`/api/pets/${petId}`)
      .send({ ...validPet, sex: 'male' });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ ...defaults, sex: 'male' });
  });
});

describe('PUT /api/pets/:id', () => {
  it('requires authentication', async () => {
    const owner = await createSignedInAgent();
    const petId = await createPetAs(owner);

    const response = await request(app)
      .put(`/api/pets/${petId}`)
      .send({ ...validPet, name: 'Hijacked' });

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ code: 'UNAUTHENTICATED' });
    expect((await PetModel.findById(petId))?.name).toBe('Milo');
  });

  it('lets the owner replace all editable fields', async () => {
    const owner = await createSignedInAgent();
    const petId = await createPetAs(owner);

    const response = await owner.agent.put(`/api/pets/${petId}`).send({
      name: 'Milo Jr.',
      species: 'other',
      age: 4,
      description: 'An even friendlier dog.',
      location: { country: 'RS', locality: 'Subotica' },
      handover: ['pickup', 'delivery'],
    });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      _id: petId,
      owner: owner.userId,
      name: 'Milo Jr.',
      species: 'other',
      age: 4,
      description: 'An even friendlier dog.',
      location: {
        country: 'RS',
        locality: 'Subotica',
        localityKey: 'subotica',
      },
      handover: ['pickup', 'delivery'],
      status: 'available',
      imageUrl: null,
      images: [],
    });
  });

  it("forbids changing another user's pet", async () => {
    const owner = await createSignedInAgent('owner@example.com');
    const other = await createSignedInAgent('other@example.com');
    const petId = await createPetAs(owner);

    const response = await other.agent
      .put(`/api/pets/${petId}`)
      .send({ ...validPet, name: 'Hijacked' });

    expect(response.status).toBe(403);
    expect(response.body).toEqual({ code: 'NOT_PET_OWNER' });
    expect((await PetModel.findById(petId))?.name).toBe('Milo');
  });

  it('cannot transfer ownership through the body', async () => {
    const owner = await createSignedInAgent('owner@example.com');
    const other = await createSignedInAgent('other@example.com');
    const petId = await createPetAs(owner);

    const response = await owner.agent
      .put(`/api/pets/${petId}`)
      .send({ ...validPet, owner: other.userId });

    expect(response.status).toBe(200);
    expect(response.body.owner).toBe(owner.userId);
  });

  it('keeps the photo, and ignores image fields in the body', async () => {
    const owner = await createSignedInAgent();
    const petId = await createPetAs(owner);
    await PetModel.updateOne(
      { _id: petId },
      { images: [{ key: 'pets/existing.jpg' }] },
    );

    const response = await owner.agent.put(`/api/pets/${petId}`).send({
      ...validPet,
      images: [{ key: 'pets/other.jpg' }],
      imageUrl: 'https://evil.example/x.jpg',
    });

    expect(response.status).toBe(200);
    expect(response.body.imageUrl).toContain('/uploads/pets/existing.jpg');
    expect(response.body.images).toEqual([
      { _id: expect.any(String), url: response.body.imageUrl },
    ]);
  });

  it('rejects a partial body', async () => {
    const owner = await createSignedInAgent();
    const petId = await createPetAs(owner);

    const response = await owner.agent
      .put(`/api/pets/${petId}`)
      .send({ name: 'Milo Jr.' });

    expect(response.status).toBe(400);
    expect(response.body.code).toBe('VALIDATION_FAILED');
    expect(
      response.body.details.map((issue: { field: string }) => issue.field),
    ).toEqual(['species', 'age', 'description']);
  });

  it('does not allow status to be updated', async () => {
    const owner = await createSignedInAgent();
    const petId = await createPetAs(owner);

    const response = await owner.agent
      .put(`/api/pets/${petId}`)
      .send({ ...validPet, status: 'adopted' });

    expect(response.status).toBe(200);
    expect(response.body.status).toBe('available');
  });

  it('returns 404 when the pet does not exist', async () => {
    const owner = await createSignedInAgent();

    const response = await owner.agent
      .put(`/api/pets/${missingPetId}`)
      .send(validPet);

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ code: 'PET_NOT_FOUND' });
  });

  it('rejects an invalid pet id', async () => {
    const owner = await createSignedInAgent();

    const response = await owner.agent.put('/api/pets/banana').send(validPet);

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ code: 'INVALID_PET_ID' });
  });

  // An older client's edit form sends neither field: its update must not
  // clear what a current client stored.
  it('keeps the stored location and handover when an update omits them', async () => {
    const owner = await createSignedInAgent();
    const petId = await createPetAs(owner, {
      ...validPet,
      location: { country: 'RS', locality: 'Čačak' },
      handover: ['pickup', 'meet'],
    });
    const {
      location: _location,
      handover: _handover,
      ...oldClientPet
    } = validPet;

    const response = await owner.agent
      .put(`/api/pets/${petId}`)
      .send({ ...oldClientPet, name: 'Renamed' });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      name: 'Renamed',
      location: { country: 'RS', locality: 'Čačak', localityKey: 'cacak' },
      handover: ['pickup', 'meet'],
    });
    const stored = await PetModel.findById(petId).lean();
    expect(stored?.location).toEqual({
      country: 'RS',
      locality: 'Čačak',
      localityKey: 'cacak',
    });
    expect(stored?.handover).toEqual(['pickup', 'meet']);
  });

  it('replaces the location and recomputes its key', async () => {
    const owner = await createSignedInAgent();
    const petId = await createPetAs(owner);

    const response = await owner.agent.put(`/api/pets/${petId}`).send({
      ...validPet,
      location: { country: 'RS', locality: 'Ђурђево', localityKey: 'x' },
    });

    expect(response.status).toBe(200);
    expect(response.body.location).toEqual({
      country: 'RS',
      locality: 'Ђурђево',
      localityKey: 'djurdjevo',
    });
  });

  it('updates a pet listed before locations existed, with or without one', async () => {
    const owner = await createSignedInAgent();
    const petId = await createPetAs(owner);
    await PetModel.updateOne(
      { _id: petId },
      { $unset: { location: 1, handover: 1 } },
    );
    const {
      location: _location,
      handover: _handover,
      ...oldClientPet
    } = validPet;

    const withoutLocation = await owner.agent
      .put(`/api/pets/${petId}`)
      .send(oldClientPet);
    expect(withoutLocation.status).toBe(200);
    expect(withoutLocation.body).toMatchObject({
      location: null,
      handover: [],
    });

    const withLocation = await owner.agent
      .put(`/api/pets/${petId}`)
      .send(validPet);
    expect(withLocation.status).toBe(200);
    expect(withLocation.body).toMatchObject({
      location: {
        country: 'RS',
        locality: 'Novi Sad',
        localityKey: 'novi-sad',
      },
      handover: ['meet'],
    });
  });

  it('rejects an invalid location on update and keeps the stored one', async () => {
    const owner = await createSignedInAgent();
    const petId = await createPetAs(owner);

    const response = await owner.agent
      .put(`/api/pets/${petId}`)
      .send({ ...validPet, location: { country: 'ZZ', locality: 'Nowhere' } });

    expect(response.status).toBe(400);
    expect(response.body.details).toEqual([
      { field: 'location.country', code: 'invalid_value' },
    ]);
    expect((await PetModel.findById(petId).lean())?.location).toMatchObject({
      locality: 'Novi Sad',
    });
  });

  it('rejects invalid update data', async () => {
    const owner = await createSignedInAgent();
    const petId = await createPetAs(owner);

    const response = await owner.agent
      .put(`/api/pets/${petId}`)
      .send({ ...validPet, name: '', age: -1 });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      code: 'VALIDATION_FAILED',
      details: [
        { field: 'name', code: 'too_small' },
        { field: 'age', code: 'too_small' },
      ],
    });
  });

  it('rejects an age above the maximum and keeps the stored pet', async () => {
    const owner = await createSignedInAgent();
    const petId = await createPetAs(owner);

    const response = await owner.agent
      .put(`/api/pets/${petId}`)
      .send({ ...validPet, age: PET_AGE_MAX + 1 });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      code: 'VALIDATION_FAILED',
      details: [{ field: 'age', code: 'too_big' }],
    });
    expect((await PetModel.findById(petId).lean())?.age).toBe(validPet.age);
  });
});

// Several users are registered per test, each with a slow Argon2id hash.
describe('adopted pets are read-only', { timeout: 20_000 }, () => {
  const renamed = { ...validPet, name: 'Renamed' };

  const adoptThroughWorkflow = async () => {
    const owner = await createSignedInAgent('owner@example.com');
    const applicant = await createSignedInAgent('applicant@example.com');
    const petId = await createPetAs(owner);
    const application = await applicant.agent
      .post(`/api/pets/${petId}/applications`)
      .send({ message: 'We have a garden and lots of time.' });

    return { owner, applicant, petId, applicationId: application.body._id };
  };

  it('lets the owner edit while applications are pending, then refuses once one is accepted', async () => {
    const { owner, petId, applicationId } = await adoptThroughWorkflow();

    const whilePending = await owner.agent
      .put(`/api/pets/${petId}`)
      .send({ ...validPet, name: 'Milo (pending)' });
    expect(whilePending.status).toBe(200);
    expect(whilePending.body.status).toBe('pending');

    const accept = await owner.agent.post(
      `/api/applications/${applicationId}/accept`,
    );
    expect(accept.status).toBe(200);

    const afterAdoption = await owner.agent
      .put(`/api/pets/${petId}`)
      .send(renamed);
    expect(afterAdoption.status).toBe(409);
    expect(afterAdoption.body).toEqual({ code: 'PET_ADOPTED' });

    const stored = await PetModel.findById(petId).lean();
    expect(stored).toMatchObject({ name: 'Milo (pending)', status: 'adopted' });
  });

  it('refuses a save from a form opened before the adoption', async () => {
    const owner = await createSignedInAgent();
    const petId = await createPetAs(owner);
    const loaded = await owner.agent.get(`/api/pets/${petId}`);
    expect(loaded.body.status).toBe('available');

    // An application is accepted while the owner is still editing.
    await PetModel.updateOne({ _id: petId }, { status: 'adopted' });

    const response = await owner.agent.put(`/api/pets/${petId}`).send(renamed);
    expect(response.status).toBe(409);
    expect(response.body).toEqual({ code: 'PET_ADOPTED' });
    expect((await PetModel.findById(petId).lean())?.name).toBe('Milo');
  });

  it('checks ownership first: other users and admins get 403, with no admin exception', async () => {
    const owner = await createSignedInAgent('owner@example.com');
    const other = await createSignedInAgent('other@example.com');
    const admin = await createSignedInAgent('admin@example.com');
    await UserModel.updateOne({ _id: admin.userId }, { role: 'admin' });
    const petId = await createPetAs(owner);
    await PetModel.updateOne({ _id: petId }, { status: 'adopted' });

    for (const user of [other, admin]) {
      const response = await user.agent.put(`/api/pets/${petId}`).send(renamed);

      expect(response.status).toBe(403);
      expect(response.body).toEqual({ code: 'NOT_PET_OWNER' });
    }
    expect((await PetModel.findById(petId).lean())?.name).toBe('Milo');
  });

  it('keeps admin moderation of adopted listings', async () => {
    const owner = await createSignedInAgent('owner@example.com');
    const admin = await createSignedInAgent('admin@example.com');
    await UserModel.updateOne({ _id: admin.userId }, { role: 'admin' });
    const petId = await createPetAs(owner);
    await PetModel.updateOne({ _id: petId }, { status: 'adopted' });

    const hide = await admin.agent
      .post(`/api/admin/pets/${petId}/hide`)
      .send({ reason: 'Contains contact details.' });

    expect(hide.status).toBe(200);
    expect((await PetModel.findById(petId).lean())?.hiddenAt).toBeTruthy();
  });

  it('still refuses deleting an adopted pet', async () => {
    const { owner, petId, applicationId } = await adoptThroughWorkflow();
    await owner.agent.post(`/api/applications/${applicationId}/accept`);

    const response = await owner.agent.delete(`/api/pets/${petId}`);

    expect(response.status).toBe(409);
    expect(response.body).toEqual({ code: 'PET_HAS_ACTIVE_APPLICATIONS' });
  });
});

describe('DELETE /api/pets/:id', () => {
  it('requires authentication', async () => {
    const owner = await createSignedInAgent();
    const petId = await createPetAs(owner);

    const response = await request(app).delete(`/api/pets/${petId}`);

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ code: 'UNAUTHENTICATED' });
    expect(await PetModel.exists({ _id: petId })).not.toBeNull();
  });

  it('lets the owner delete their pet', async () => {
    const owner = await createSignedInAgent();
    const petId = await createPetAs(owner);

    const response = await owner.agent.delete(`/api/pets/${petId}`);

    expect(response.status).toBe(204);
    expect(response.text).toBe('');

    const getResponse = await request(app).get(`/api/pets/${petId}`);

    expect(getResponse.status).toBe(404);
  });

  it("forbids deleting another user's pet", async () => {
    const owner = await createSignedInAgent('owner@example.com');
    const other = await createSignedInAgent('other@example.com');
    const petId = await createPetAs(owner);

    const response = await other.agent.delete(`/api/pets/${petId}`);

    expect(response.status).toBe(403);
    expect(response.body).toEqual({ code: 'NOT_PET_OWNER' });
    expect(await PetModel.exists({ _id: petId })).not.toBeNull();
  });

  it('returns 404 when the pet does not exist', async () => {
    const owner = await createSignedInAgent();

    const response = await owner.agent.delete(`/api/pets/${missingPetId}`);

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ code: 'PET_NOT_FOUND' });
  });

  it('rejects an invalid pet id', async () => {
    const owner = await createSignedInAgent();

    const response = await owner.agent.delete('/api/pets/banana');

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ code: 'INVALID_PET_ID' });
  });
});

// The string format of an unreleased version, which only development and QA
// databases can hold. Lean reads return it unchanged, so the API must not.
describe('pets with an earlier string location', { timeout: 20_000 }, () => {
  const insertOldFormatPet = async (owner: string) => {
    const { insertedId } = await PetModel.collection.insertOne({
      owner: new mongoose.Types.ObjectId(owner),
      name: 'Old format',
      species: 'dog',
      status: 'available',
      age: 2,
      description: 'Stored before the location format changed.',
      location: 'cacak',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    return insertedId.toString();
  };

  it('returns it as no location everywhere', async () => {
    const owner = await createSignedInAgent('owner@example.com');
    const admin = await createSignedInAgent('admin@example.com');
    await UserModel.updateOne({ _id: admin.userId }, { role: 'admin' });
    const petId = await insertOldFormatPet(owner.userId);
    const expected = { _id: petId, location: null, handover: [] };

    expect((await request(app).get('/api/pets')).body.items).toEqual([
      expect.objectContaining(expected),
    ]);
    expect((await request(app).get(`/api/pets/${petId}`)).body).toMatchObject(
      expected,
    );
    expect(
      (await owner.agent.get('/api/pets/mine')).body.items[0],
    ).toMatchObject(expected);
    expect(
      (await admin.agent.get('/api/admin/pets')).body.items[0],
    ).toMatchObject(expected);
  });

  it('is left out of the location filters and suggestions', async () => {
    const owner = await createSignedInAgent();
    await insertOldFormatPet(owner.userId);

    const filtered = await request(app).get(
      '/api/pets?country=RS&locality=cacak',
    );
    const countries = await request(app).get('/api/pets/countries');
    const suggestions = await request(app).get(
      '/api/pets/localities?country=RS&q=cacak',
    );

    expect(filtered.body.totalItems).toBe(0);
    expect(countries.body).toEqual({ items: [] });
    expect(suggestions.body).toEqual({ items: [] });
  });

  it('is replaced by an update that sends a location', async () => {
    const owner = await createSignedInAgent();
    const petId = await insertOldFormatPet(owner.userId);

    const response = await owner.agent.put(`/api/pets/${petId}`).send({
      ...validPet,
      location: { country: 'RS', locality: 'Čačak' },
    });

    expect(response.status).toBe(200);
    expect((await PetModel.findById(petId).lean())?.location).toEqual({
      country: 'RS',
      locality: 'Čačak',
      localityKey: 'cacak',
    });
  });
});

describe('GET /api/pets/countries', () => {
  it('is public, registered before /:id, and lists countries with visible listings once each', async () => {
    await seedPets([
      { location: storedLocation('RS', 'Beograd') },
      { location: storedLocation('RS', 'Niš') },
      { location: storedLocation('XK', 'Prizren') },
      { location: storedLocation('DE', 'Berlin') },
      // Hidden by an admin: its country must not appear.
      { location: storedLocation('AT', 'Wien'), hiddenAt: new Date() },
      {},
    ]);

    const response = await request(app).get('/api/pets/countries');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ items: ['DE', 'RS', 'XK'] });
  });

  it('includes countries with only adopted pets, like the list', async () => {
    await seedPets([
      { location: storedLocation('HR', 'Zagreb'), status: 'adopted' },
    ]);

    const response = await request(app).get('/api/pets/countries');

    expect(response.body).toEqual({ items: ['HR'] });
  });
});

describe('GET /api/pets/localities', () => {
  const suggest = (query: string) =>
    request(app).get(`/api/pets/localities?${query}`);

  it('is public and registered before /:id', async () => {
    const response = await suggest('country=RS&q=no');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ items: [] });
  });

  it('finds localities by the start of any word, in any spelling', async () => {
    await seedPets([
      { location: storedLocation('RS', 'Novi Sad') },
      { location: storedLocation('RS', 'Sadovo') },
      { location: storedLocation('RS', 'Čačak') },
      { location: storedLocation('RS', 'Kosadica') },
    ]);

    const sad = await suggest('country=RS&q=sad');
    const cyrillic = await suggest(`country=RS&q=${encodeURIComponent('Чач')}`);
    const latin = await suggest(`country=RS&q=${encodeURIComponent('čač')}`);

    // "Kosadica" contains "sad" only inside a word, so it doesn't match.
    expect(sad.body.items).toEqual([
      { key: 'sadovo', label: 'Sadovo' },
      { key: 'novi-sad', label: 'Novi Sad' },
    ]);
    expect(cyrillic.body.items).toEqual([{ key: 'cacak', label: 'Čačak' }]);
    expect(latin.body.items).toEqual(cyrillic.body.items);
  });

  it('lists each key once, with the spelling most listings use', async () => {
    await seedPets([
      { location: storedLocation('RS', 'Čačak') },
      { location: storedLocation('RS', 'Čačak') },
      { location: storedLocation('RS', 'Cacak') },
      { location: storedLocation('RS', 'Чачак') },
    ]);

    const response = await suggest('country=RS&q=ca');

    expect(response.body.items).toEqual([{ key: 'cacak', label: 'Čačak' }]);
  });

  it('ranks keys starting with the query first, then the most listed', async () => {
    await seedPets([
      { location: storedLocation('RS', 'Banja Koviljača') },
      { location: storedLocation('RS', 'Banja Koviljača') },
      { location: storedLocation('RS', 'Banja Koviljača') },
      { location: storedLocation('RS', 'Kovin') },
      { location: storedLocation('RS', 'Kovilj') },
      { location: storedLocation('RS', 'Kovilj') },
    ]);

    const response = await suggest('country=RS&q=kov');

    expect(
      response.body.items.map(({ label }: { label: string }) => label),
    ).toEqual(['Kovilj', 'Kovin', 'Banja Koviljača']);
  });

  it('returns at most 10, and still finds a rare locality by typing more', async () => {
    const popular = Array.from({ length: 12 }, (_, index) => ({
      location: storedLocation('RS', `Selo ${String.fromCharCode(65 + index)}`),
    }));
    await seedPets([
      ...popular,
      ...popular,
      { location: storedLocation('RS', 'Selo Retko') },
    ]);

    const broad = await suggest('country=RS&q=selo');
    const narrow = await suggest('country=RS&q=selo-re');

    expect(broad.body.items).toHaveLength(10);
    expect(broad.body.items).not.toContainEqual(
      expect.objectContaining({ label: 'Selo Retko' }),
    );
    expect(narrow.body.items).toEqual([
      { key: 'selo-retko', label: 'Selo Retko' },
    ]);
  });

  it('only searches the given country and visible listings', async () => {
    await seedPets([
      { location: storedLocation('ME', 'Bar') },
      { location: storedLocation('RS', 'Barajevo'), hiddenAt: new Date() },
      { location: storedLocation('RS', 'Bački Jarak') },
    ]);

    const response = await suggest('country=RS&q=ba');

    expect(response.body.items).toEqual([
      { key: 'backi-jarak', label: 'Bački Jarak' },
    ]);
  });

  it('matches the query literally, not as a pattern', async () => {
    await seedPets([{ location: storedLocation('RS', 'Novi Sad') }]);

    const response = await suggest(`country=RS&q=${encodeURIComponent('.*')}`);

    expect(response.status).toBe(200);
    expect(response.body.items).toEqual([]);
  });

  it('returns nothing for a query without letters or digits', async () => {
    await seedPets([{ location: storedLocation('RS', 'Novi Sad') }]);

    const response = await suggest('country=RS&q=---');

    expect(response.status).toBe(200);
    expect(response.body.items).toEqual([]);
  });

  it.each([
    ['q=no', 'country', 'invalid_value'],
    ['country=XX&q=no', 'country', 'invalid_value'],
    ['country=RS', 'q', 'invalid_type'],
    [`country=RS&q=${'a'.repeat(81)}`, 'q', 'too_big'],
    ['country=RS&q=no&q=ni', 'q', 'invalid_type'],
  ])('rejects %s', async (query, field, code) => {
    const response = await suggest(query);

    expect(response.status).toBe(400);
    expect(response.body.code).toBe('VALIDATION_FAILED');
    expect(response.body.details).toContainEqual({ field, code });
  });

  it('is rate-limited per IP address', async () => {
    for (let index = 0; index < LOCALITY_SEARCHES_PER_IP; index += 1) {
      const response = await suggest('country=RS&q=no');

      if (response.status !== 200) {
        throw new Error(`Request ${index + 1} got ${response.status}`);
      }
    }

    const blocked = await suggest('country=RS&q=no');

    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({ code: 'RATE_LIMITED' });
    // Other reads have no such limit.
    expect((await request(app).get('/api/pets/countries')).status).toBe(200);
  });
});
