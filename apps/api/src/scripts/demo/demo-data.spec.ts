import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  PET_COMPATIBILITY_TARGETS,
  PET_HANDOVER_OPTIONS,
  toLocalityKey,
  UNANSWERED_MESSAGES_LIMIT,
  type ApplicationStatus,
  type PetStatus,
} from '@pet-adoption/models';

import { createApplicationSchema } from '../../features/applications/application.schema';
import { registerSchema } from '../../features/auth/auth.schema';
import { sendMessageSchema } from '../../features/conversations/conversation.schema';
import { createPetSchema } from '../../features/pets/pet.schema';
import { createRatingSchema } from '../../features/ratings/rating.schema';
import {
  createPetReportSchema,
  createUserReportSchema,
} from '../../features/reports/report.schema';
import {
  APPLICATIONS,
  applicationMessage,
  CONVERSATIONS,
  PETS,
  RATINGS,
  REPORTS,
  USERS,
  type ApplicationSpec,
  type Outcome,
  type PetSpec,
  type UserKey,
} from './demo-data';
import { findDemoImages, parseDemoImageName } from './demo-images';

/**
 * The seed sends this data through the real API, so a record the API would
 * refuse stops a seed halfway. These tests catch that before a run, and pin
 * the facts the manual QA cases (docs/manual-qa-test-cases.csv, "Seed data:")
 * rely on. If a QA expectation below fails after a deliberate dataset change,
 * update the QA workbook in the same change.
 */

const DEMO_IMAGE_DIR = path.join(__dirname, 'demo-images');

const petNamed = (name: string) => {
  const pet = PETS.find((spec) => spec.name === name);

  if (!pet) {
    throw new Error(`No demo pet ${name}`);
  }

  return pet;
};

const finalStatus = (outcome: Outcome): ApplicationStatus =>
  outcome === 'autoRejected' ? 'rejected' : outcome;

const applicationsFor = (petName: string): ApplicationSpec[] =>
  APPLICATIONS.filter((spec) => spec.pet === petName);

/** The pet status the seeded applications leave behind (pet state machine). */
const petStatus = (petName: string): PetStatus => {
  const statuses = applicationsFor(petName).map((spec) =>
    finalStatus(spec.outcome),
  );

  if (statuses.includes('accepted')) {
    return 'adopted';
  }

  return statuses.includes('pending') ? 'pending' : 'available';
};

const photoCount = (petName: string) =>
  findDemoImages(DEMO_IMAGE_DIR, petName).length;

/** Case-insensitive substring, like the pet list's `search`. */
const searchNames = (text: string) =>
  PETS.map((pet) => pet.name)
    .filter((name) => name.toLowerCase().includes(text))
    .sort();

const isDogOrCat = (pet: PetSpec) =>
  pet.species === 'dog' || pet.species === 'cat';

type PhotoSource = {
  page: string;
  photographer: string;
  species: string;
  animal: string;
  ageGroup: string;
};

const photoSources = (
  JSON.parse(
    readFileSync(path.join(DEMO_IMAGE_DIR, 'sources.json'), 'utf8'),
  ) as { photos: Record<string, PhotoSource> }
).photos;

const userKeys = Object.keys(USERS) as UserKey[];

describe('demo dataset', () => {
  describe('users', () => {
    it('registers every user with the default demo password', () => {
      for (const { name, email } of Object.values(USERS)) {
        expect(
          registerSchema.safeParse({ name, email, password: 'demo-password' })
            .success,
          email,
        ).toBe(true);
      }
    });

    it('uses unique addresses on the reserved example.com domain', () => {
      const emails = Object.values(USERS).map((user) => user.email);

      expect(new Set(emails).size).toBe(emails.length);
      for (const email of emails) {
        expect(email).toMatch(/@demo\.example\.com$/);
      }
    });
  });

  describe('pets', () => {
    it('passes the API create schema', () => {
      for (const { owner, ...input } of PETS) {
        const result = createPetSchema.safeParse(input);

        expect(result.success, input.name).toBe(true);
        // Given values arrive unchanged (not trimmed or coerced); omitted
        // ones such as `breed` get the schema's default.
        expect(result.data, input.name).toMatchObject(input);
        expect(userKeys, input.name).toContain(owner);
      }
    });

    it('sets every profile fact explicitly', () => {
      for (const pet of PETS) {
        expect(pet.sex, pet.name).toBeDefined();
        expect(pet.aloneTime, pet.name).toBeDefined();
        expect(Object.keys(pet.compatibility ?? {}).sort(), pet.name).toEqual(
          [...PET_COMPATIBILITY_TARGETS].sort(),
        );
      }
    });

    it('gives every pet a location and handover options', () => {
      for (const pet of PETS) {
        expect(pet.location.locality, pet.name).toBe(
          pet.location.locality.trim(),
        );
        expect(pet.handover.length, pet.name).toBeGreaterThan(0);
        // In the order the API stores them, so a re-run compares equal.
        expect(pet.handover, pet.name).toEqual(
          PET_HANDOVER_OPTIONS.filter((option) =>
            pet.handover.includes(option),
          ),
        );
      }
      // Every option appears, so the cards and details show each wording.
      expect(new Set(PETS.flatMap((pet) => pet.handover))).toEqual(
        new Set(PET_HANDOVER_OPTIONS),
      );
    });

    it('spreads the pets over several countries and localities, enough to show the filters', () => {
      const countries = new Set(PETS.map((pet) => pet.location.country));
      expect(countries.size).toBeGreaterThanOrEqual(3);

      const serbian = PETS.filter((pet) => pet.location.country === 'RS');
      const perLocality = new Map<string, number>();
      for (const pet of serbian) {
        const key = toLocalityKey(pet.location.locality);
        perLocality.set(key, (perLocality.get(key) ?? 0) + 1);
      }

      expect(perLocality.size).toBeGreaterThanOrEqual(4);
      // A filter that returns several pets, and more than one such locality.
      expect(
        [...perLocality.values()].filter((count) => count >= 3).length,
      ).toBeGreaterThanOrEqual(2);
      // Belgrade, the largest city, shows the most pets but not all of them.
      expect(perLocality.get('beograd')).toBe(
        Math.max(...perLocality.values()),
      );
      expect(perLocality.get('beograd')).toBeLessThan(PETS.length / 2);
      // A locality with diacritics, to show that "nis" finds "Niš".
      expect(perLocality.get('nis')).toBeGreaterThanOrEqual(1);
      expect(serbian.map((pet) => pet.location.locality)).toContain('Niš');
    });

    // The seed finds a pet by name, and photo files are named after it
    // (lowercase letters only, see demo-images.ts).
    it('has unique names that can name photo files', () => {
      const names = PETS.map((pet) => pet.name.toLowerCase());

      expect(new Set(names).size).toBe(names.length);
      for (const name of names) {
        expect(name).toMatch(/^[a-z]+$/);
      }
    });
  });

  describe('applications', () => {
    it('sends messages the API accepts', () => {
      for (const spec of APPLICATIONS) {
        expect(
          createApplicationSchema.safeParse({
            message: applicationMessage(spec.pet),
          }).success,
          spec.pet,
        ).toBe(true);
      }
    });

    it('applies for existing pets of other users', () => {
      for (const spec of APPLICATIONS) {
        expect(userKeys).toContain(spec.applicant);
        expect(
          petNamed(spec.pet).owner,
          `${spec.applicant} → ${spec.pet}`,
        ).not.toBe(spec.applicant);
      }
    });

    it('has one application per applicant and pet', () => {
      const pairs = APPLICATIONS.map((spec) => `${spec.applicant}|${spec.pet}`);

      expect(new Set(pairs).size).toBe(pairs.length);
    });

    // The seed submits every application before any decision. Accepting
    // adopts the pet and auto-rejects its other pending applications, so on
    // a pet with an accept every other application can only end
    // auto-rejected, and auto-rejected needs an accept.
    it('auto-rejects exactly the other applications of an adopted pet', () => {
      for (const pet of PETS) {
        const specs = applicationsFor(pet.name);
        const accepted = specs.filter((spec) => spec.outcome === 'accepted');

        expect(accepted.length, pet.name).toBeLessThanOrEqual(1);

        for (const spec of specs) {
          if (spec.outcome !== 'accepted') {
            expect(
              spec.outcome === 'autoRejected',
              `${spec.applicant} → ${pet.name}: ${spec.outcome}`,
            ).toBe(accepted.length === 1);
          }
        }
      }
    });
  });

  describe('conversations', () => {
    const participants = (spec: (typeof CONVERSATIONS)[number]) => ({
      adopter: spec.adopter,
      owner: petNamed(spec.pet).owner,
    });
    /** Who wrote the last message, and how many in a row. */
    const lastRun = (spec: (typeof CONVERSATIONS)[number]) => {
      const last = spec.messages[spec.messages.length - 1].from;
      let count = 0;

      for (const message of [...spec.messages].reverse()) {
        if (message.from !== last) break;
        count += 1;
      }

      return { user: participants(spec)[last], count };
    };

    it('sends messages the API accepts', () => {
      for (const spec of CONVERSATIONS) {
        for (const { body } of spec.messages) {
          expect(sendMessageSchema.safeParse({ body }).success, body).toBe(
            true,
          );
        }
      }
    });

    it('is about existing pets of other users, started by the adopter', () => {
      for (const spec of CONVERSATIONS) {
        expect(userKeys).toContain(spec.adopter);
        expect(petNamed(spec.pet).owner).not.toBe(spec.adopter);
        expect(spec.messages[0]?.from).toBe('adopter');
      }

      const pairs = CONVERSATIONS.map((spec) => `${spec.adopter}|${spec.pet}`);
      expect(new Set(pairs).size).toBe(pairs.length);
    });

    // The seed writes them after the decisions; nobody can start a
    // conversation about an adopted pet.
    it("is only about pets that don't end adopted", () => {
      for (const spec of CONVERSATIONS) {
        expect(
          applicationsFor(spec.pet).some((a) => a.outcome === 'accepted'),
          spec.pet,
        ).toBe(false);
      }
    });

    it('shows Ana every state: an exchange, one to answer and one waiting', () => {
      const ana = CONVERSATIONS.filter(
        (spec) => spec.adopter === 'ana' || petNamed(spec.pet).owner === 'ana',
      );
      const sides = (spec: (typeof CONVERSATIONS)[number]) =>
        new Set(spec.messages.map((message) => message.from));

      expect(
        ana.some((spec) => sides(spec).size === 2 && spec.messages.length >= 4),
      ).toBe(true);
      expect(ana.some((spec) => lastRun(spec).user !== 'ana')).toBe(true);
      expect(
        ana.some(
          (spec) => lastRun(spec).user === 'ana' && sides(spec).size === 1,
        ),
      ).toBe(true);
    });

    it('stays small, and leaves every account room under the unanswered limit', () => {
      expect(CONVERSATIONS.length).toBeLessThanOrEqual(4);

      for (const user of userKeys) {
        const unanswered = CONVERSATIONS.map(lastRun)
          .filter((run) => run.user === user)
          .reduce((sum, run) => sum + run.count, 0);

        expect(unanswered, user).toBeLessThan(UNANSWERED_MESSAGES_LIMIT);
      }
    });
  });

  describe('ratings', () => {
    it('sends ratings the API accepts', () => {
      for (const { score, comment } of RATINGS) {
        expect(createRatingSchema.safeParse({ score, comment }).success).toBe(
          true,
        );
      }
    });

    // Only an accepted application can be rated, once per side.
    it('rates only adopted pets, each side at most once', () => {
      for (const spec of RATINGS) {
        expect(
          applicationsFor(spec.pet).filter((a) => a.outcome === 'accepted'),
          spec.pet,
        ).toHaveLength(1);
      }

      const sides = RATINGS.map((spec) => `${spec.pet}|${spec.by}`);
      expect(new Set(sides).size).toBe(sides.length);
    });

    it('leaves one side of an adoption unrated, so the demo shows the action', () => {
      const adopted = new Set(RATINGS.map((spec) => spec.pet));

      expect(
        [...adopted].some(
          (pet) => RATINGS.filter((spec) => spec.pet === pet).length < 2,
        ),
      ).toBe(true);
    });
  });

  describe('reports', () => {
    it('sends reports the API accepts', () => {
      for (const spec of REPORTS) {
        const schema =
          'pet' in spec ? createPetReportSchema : createUserReportSchema;

        expect(
          schema.safeParse({ reason: spec.reason, comment: spec.comment })
            .success,
          `${spec.by} → ${'pet' in spec ? spec.pet : spec.user}`,
        ).toBe(true);
      }
    });

    // The API refuses reports about oneself or one's own listing.
    it('reports existing demo listings and profiles of other members', () => {
      for (const spec of REPORTS) {
        const targetOwner =
          'pet' in spec ? petNamed(spec.pet).owner : spec.user;

        expect(userKeys).toContain(targetOwner);
        expect(targetOwner).not.toBe(spec.by);
      }
    });

    it('shows one open report of each kind, at most one per reporter and target', () => {
      expect(REPORTS.filter((spec) => 'pet' in spec)).toHaveLength(1);
      expect(REPORTS.filter((spec) => 'user' in spec)).toHaveLength(1);

      const pairs = REPORTS.map(
        (spec) => `${spec.by}|${'pet' in spec ? spec.pet : spec.user}`,
      );
      expect(new Set(pairs).size).toBe(pairs.length);
    });
  });

  describe('photos', () => {
    // A prepared photo of a renamed or removed pet would silently be ignored.
    it('has prepared photos only for demo pets', () => {
      const names = new Set(PETS.map((pet) => pet.name.toLowerCase()));

      for (const fileName of readdirSync(DEMO_IMAGE_DIR)) {
        const parsed = parseDemoImageName(fileName);

        if (parsed) {
          expect(names, fileName).toContain(parsed.pet);
        }
      }
    });
  });

  describe('first impression', () => {
    it('has a photo for every dog and cat', () => {
      for (const pet of PETS.filter(isDogOrCat)) {
        expect(photoCount(pet.name), pet.name).toBeGreaterThan(0);
      }
    });

    it('has at least 30% puppies and kittens, shown and described as such', () => {
      const young = PETS.filter((pet) => isDogOrCat(pet) && pet.age === 0);

      expect(young.length).toBeGreaterThanOrEqual(Math.ceil(PETS.length * 0.3));

      for (const pet of PETS.filter(isDogOrCat)) {
        const isYoung = pet.age === 0;
        const word = pet.species === 'dog' ? 'puppy' : 'kitten';

        expect(
          pet.description.includes(word),
          `${pet.name}: "${word}" in the description`,
        ).toBe(isYoung);

        for (const photo of findDemoImages(DEMO_IMAGE_DIR, pet.name)) {
          expect(photoSources[photo]?.ageGroup, photo).toBe(
            isYoung ? 'young' : 'adult',
          );
        }
      }
    });

    it('records the source of every prepared photo, and nothing else', () => {
      const prepared = PETS.flatMap((pet) =>
        findDemoImages(DEMO_IMAGE_DIR, pet.name),
      );

      expect(Object.keys(photoSources).sort()).toEqual(prepared.sort());

      for (const pet of PETS) {
        for (const photo of findDemoImages(DEMO_IMAGE_DIR, pet.name)) {
          const source = photoSources[photo];

          expect(source.page, photo).toMatch(
            /^https:\/\/www\.pexels\.com\/photo\/(?:[a-z0-9-]+-)?\d+\/$/,
          );
          expect(source.photographer, photo).not.toBe('');
          expect(source.animal, photo).not.toBe('');
          expect(source.species, photo).toBe(pet.species);
        }
      }

      const pages = Object.values(photoSources).map(({ page }) => page);
      expect(new Set(pages).size).toBe(pages.length);
    });
  });

  // Facts the manual QA cases name ("Seed data: ..."), by case id.
  describe('manual QA expectations', () => {
    it('has 4 users, 14 pets (more than one page of 12) and 13 applications', () => {
      expect(userKeys).toHaveLength(4);
      expect(PETS).toHaveLength(14); // PETS-003
      expect(APPLICATIONS).toHaveLength(13);
    });

    it('gives the QA roles their pets and received applications', () => {
      const ownedBy = (key: UserKey) =>
        PETS.filter((pet) => pet.owner === key).length;
      const receivedBy = (key: UserKey) =>
        APPLICATIONS.filter((spec) => petNamed(spec.pet).owner === key).length;

      // Checklist roles: Owner = Ana, Another user = Marko, Adopters = Jelena, Luka.
      expect(ownedBy('ana')).toBe(9);
      expect(receivedBy('ana')).toBe(11); // OWN-004: more than 10 per page
      expect(ownedBy('marko')).toBe(5);
      expect(ownedBy('jelena')).toBe(0);
      expect(ownedBy('luka')).toBe(0); // PETS-012
    });

    it('has similar names for search', () => {
      // PETS-002
      expect(searchNames('max')).toEqual(['Max', 'Maxi']);
      expect(searchNames('bel')).toEqual(['Bella', 'Bello']);
    });

    it('owns the pets the cases open as Ana', () => {
      // PETS-006, PETS-008, PETS-009, PETS-011, APP-003, UPL-002, UPL-005
      for (const name of [
        'Max',
        'Maxi',
        'Nala',
        'Rex',
        'Bella',
        'Kiki',
        'Toby',
      ]) {
        expect(petNamed(name).owner, name).toBe('ana');
      }
    });

    it('leaves the pets in the statuses the cases expect', () => {
      expect(petStatus('Max')).toBe('pending'); // PETS-009, PETS-011
      expect(petStatus('Maxi')).toBe('adopted'); // APP-006, PROF-001, PETS-011
      expect(petStatus('Bella')).toBe('available'); // APP-001
      expect(petStatus('Coco')).toBe('available'); // APP-005
    });

    it('has the applications the cases decide or withdraw', () => {
      const pending = (petName: string) =>
        applicationsFor(petName)
          .filter((spec) => spec.outcome === 'pending')
          .map((spec) => spec.applicant)
          .sort();

      // PETS-009: Jelena's pending application for Max.
      expect(pending('Max')).toContain('jelena');
      // OWN-002, OWN-006: Rex has pending applications from Luka and Marko.
      expect(pending('Rex')).toEqual(['luka', 'marko']);
      // OWN-003: Luka's is the only pending application for Toby.
      expect(pending('Toby')).toEqual(['luka']);
      // APP-004: Jelena's is the only (pending) application for Kiki.
      expect(applicationsFor('Kiki')).toEqual([
        { pet: 'Kiki', applicant: 'jelena', outcome: 'pending' },
      ]);
      // APP-006: Maxi was adopted by Jelena; Marko never applied.
      expect(
        applicationsFor('Maxi').find((spec) => spec.outcome === 'accepted')
          ?.applicant,
      ).toBe('jelena');
      expect(
        applicationsFor('Maxi').map((spec) => spec.applicant),
      ).not.toContain('marko');
      // OWN-005: Marko did not apply for Max.
      expect(
        applicationsFor('Max').map((spec) => spec.applicant),
      ).not.toContain('marko');
      // APP-001, APP-005, MSG-001: Jelena hasn't applied for Bella or Coco.
      for (const name of ['Bella', 'Coco']) {
        expect(
          applicationsFor(name).map((spec) => spec.applicant),
          name,
        ).not.toContain('jelena');
      }
    });

    it('covers every application outcome', () => {
      expect(new Set(APPLICATIONS.map((spec) => spec.outcome))).toEqual(
        new Set<Outcome>([
          'pending',
          'accepted',
          'rejected',
          'withdrawn',
          'autoRejected',
        ]),
      );
    });

    it('has the gallery sizes the upload cases use', () => {
      expect(photoCount('Max')).toBe(5); // UPL-002, UPL-006
      expect(photoCount('Rex')).toBe(3); // UPL-005
      expect(photoCount('Toby')).toBe(1); // UPL-006
      expect(photoCount('Kiki')).toBe(0); // UPL-006
      // README: 11 of the 14 pets have photos.
      expect(PETS.filter((pet) => photoCount(pet.name) > 0)).toHaveLength(11);
    });
  });
});
