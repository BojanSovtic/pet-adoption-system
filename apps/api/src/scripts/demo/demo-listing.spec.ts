import { readFileSync } from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import type { Pet } from '@pet-adoption/models';

import { app } from '../../app';
import { PetModel } from '../../features/pets/pet.model';
import {
  createSignedInAgent,
  type SignedInAgent,
} from '../../test/auth-test-helpers';
import { PETS, USERS, type UserKey } from './demo-data';
import { demoImageType, findDemoImages } from './demo-images';

/**
 * The first impression of a freshly seeded app: the first pets of the default
 * public list must be dogs or cats with a photo. Checked against the list the
 * API returns, so a changed default sort fails here too.
 */

const DEMO_IMAGE_DIR = path.join(__dirname, 'demo-images');
const FIRST_IMPRESSION_COUNT = 10;

const FIRST_PETS = [
  // Used in the README screenshots.
  'Bello',
  'Daisy',
  'Mila',
  'Oscar',
  'Bella',
  'Rex',
  'Luna',
  'Max',
  'Nala',
  'Toby',
];

/** Creates the demo pets and their photos as the seed does: one by one, through the API. */
const seedPets = async () => {
  const owners = new Map<UserKey, SignedInAgent>();

  for (const { owner, ...input } of PETS) {
    let signedIn = owners.get(owner);

    if (!signedIn) {
      signedIn = await createSignedInAgent(USERS[owner].email);
      owners.set(owner, signedIn);
    }

    const created = await signedIn.agent.post('/api/pets').send(input);
    expect(created.status, input.name).toBe(201);

    const photos = findDemoImages(DEMO_IMAGE_DIR, input.name);

    if (photos.length > 0) {
      const upload = signedIn.agent.post(
        `/api/pets/${created.body._id}/images`,
      );

      for (const photo of photos) {
        upload.attach(
          'images',
          readFileSync(path.join(DEMO_IMAGE_DIR, photo)),
          { filename: photo, contentType: demoImageType(photo) },
        );
      }

      const uploaded = await upload;
      expect(uploaded.status, `photos of ${input.name}`).toBe(200);
    }
  }
};

const firstListedPets = async (): Promise<Pet[]> => {
  const response = await request(app).get('/api/pets');
  expect(response.status).toBe(200);

  return response.body.items.slice(0, FIRST_IMPRESSION_COUNT);
};

describe('demo data in the default public list', () => {
  it('starts with 10 dogs and cats that have a photo, in a fixed order', async () => {
    await seedPets();

    const pets = await firstListedPets();

    expect(pets).toHaveLength(FIRST_IMPRESSION_COUNT);
    for (const pet of pets) {
      expect(['dog', 'cat'], `${pet.name}: species`).toContain(pet.species);
      expect(pet.images.length, `${pet.name}: photos`).toBeGreaterThan(0);
    }
    expect(pets.map((pet) => pet.name)).toEqual(FIRST_PETS);

    // Pets created in the same millisecond keep the order (by `_id`).
    await PetModel.collection.updateMany(
      {},
      { $set: { createdAt: new Date() } },
    );
    expect((await firstListedPets()).map((pet) => pet.name)).toEqual(
      FIRST_PETS,
    );
  }, 60_000);
});
