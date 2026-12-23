import { z } from 'zod';
import {
  COUNTRY_CODES,
  DEFAULT_PET_PROFILE,
  normalizeLocalityText,
  PET_AGE_MAX,
  PET_ALONE_TIME_VALUES,
  PET_ALONE_TIMES,
  PET_BREED_MAX_LENGTH,
  PET_COMPATIBILITY_TARGETS,
  PET_COMPATIBILITY_VALUES,
  PET_HANDOVER_OPTIONS,
  PET_LOCALITY_MAX_LENGTH,
  PET_LOCALITY_MIN_LENGTH,
  PET_SEX_FILTERS,
  PET_SEXES,
  MY_PETS_SORT_OPTIONS,
  PET_DESCRIPTION_MAX_LENGTH,
  PET_LIST_DEFAULT_PAGE_SIZE,
  PET_LIST_MAX_PAGE_SIZE,
  PET_NAME_MAX_LENGTH,
  PET_SEARCH_MAX_LENGTH,
  PET_SORT_OPTIONS,
  PET_SPECIES,
  PET_STATUSES,
  toLocalityKey,
  type CreatePetInput,
  type MyPetsQuery,
  type PetListQuery,
  type UpdatePetInput,
} from '@pet-adoption/models';

import { emptyToUndefined } from '../../core/middleware/validate';

const compatibilityValue = z
  .enum(PET_COMPATIBILITY_VALUES)
  .default(DEFAULT_PET_PROFILE.compatibility.children);

/**
 * The owner's locality, stored as written after `normalizeLocalityText`. It
 * must contain a letter: text of only digits or punctuation is no place name
 * (and would give an empty `localityKey`). Control characters other than the
 * collapsed whitespace are refused.
 */
const localityText = z
  .string()
  .transform(normalizeLocalityText)
  .pipe(
    z
      .string()
      .min(PET_LOCALITY_MIN_LENGTH)
      .max(PET_LOCALITY_MAX_LENGTH)
      .regex(/\p{L}/u)
      .regex(/^\P{Cc}*$/u),
  );

const petLocationInput = z.object({
  country: z.enum(COUNTRY_CODES),
  locality: localityText,
});

/** At least one option; duplicates collapse, stored in the canonical order. */
const handoverOptions = z
  .array(z.enum(PET_HANDOVER_OPTIONS))
  .min(1)
  .transform((options) =>
    PET_HANDOVER_OPTIONS.filter((option) => options.includes(option)),
  );

// `satisfies` makes the compiler fail if a schema drifts from the shared types.
// Profile facts are optional for older clients; defaults fill the gaps, so the
// stored pet (and PUT, which replaces everything) is always complete.
export const createPetSchema = z.object({
  name: z.string().trim().min(1).max(PET_NAME_MAX_LENGTH),
  species: z.enum(PET_SPECIES),
  age: z.number().int().min(0).max(PET_AGE_MAX),
  description: z.string().trim().min(1).max(PET_DESCRIPTION_MAX_LENGTH),
  // Optional only for clients released before them (see CreatePetInput);
  // the service keeps the stored values when an update omits them.
  location: petLocationInput.optional(),
  handover: handoverOptions.optional(),
  sex: z.enum(PET_SEXES).default(DEFAULT_PET_PROFILE.sex),
  breed: z
    .string()
    .trim()
    .max(PET_BREED_MAX_LENGTH)
    .default(DEFAULT_PET_PROFILE.breed),
  // `prefault({})` runs the inner defaults when the whole object is omitted.
  compatibility: z
    .object({
      children: compatibilityValue,
      dogs: compatibilityValue,
      cats: compatibilityValue,
    })
    .prefault({}),
  aloneTime: z
    .enum(PET_ALONE_TIME_VALUES)
    .default(DEFAULT_PET_PROFILE.aloneTime),
}) satisfies z.ZodType<CreatePetInput>;

// PUT replaces all client-editable fields, so it validates the full shape.
export const updatePetSchema =
  createPetSchema satisfies z.ZodType<UpdatePetInput>;

/** Caps how deep offset pagination can skip (keeps `skip` cheap). */
const MAX_PAGE = 10_000;

const petAgeBound = z.coerce.number().int().min(0).max(PET_AGE_MAX).optional();

/**
 * A locality as a stored key (see `toLocalityKey`). Text without letters or
 * digits has no key and is refused rather than silently matching nothing.
 */
const localityKeyQuery = z
  .string()
  .max(PET_LOCALITY_MAX_LENGTH)
  .transform(toLocalityKey)
  .pipe(z.string().min(1));

// The fields of `GET /api/pets`, without the rule across them. Zod can't
// `.pick()` from a schema with a refinement, and the owner schemas below
// pick from this one.
const petListQueryFields = z.object({
  search: z.preprocess(
    emptyToUndefined,
    z.string().trim().max(PET_SEARCH_MAX_LENGTH).optional(),
  ),
  species: z.preprocess(emptyToUndefined, z.enum(PET_SPECIES).optional()),
  status: z.preprocess(emptyToUndefined, z.enum(PET_STATUSES).optional()),
  country: z.preprocess(emptyToUndefined, z.enum(COUNTRY_CODES).optional()),
  locality: z.preprocess(emptyToUndefined, localityKeyQuery.optional()),
  sex: z.preprocess(emptyToUndefined, z.enum(PET_SEX_FILTERS).optional()),
  // One comma-separated parameter; a string is required, so a repeated
  // parameter (an array) is rejected like the others. Duplicates collapse.
  goodWith: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .transform((value) => value.split(','))
      .pipe(z.array(z.enum(PET_COMPATIBILITY_TARGETS)))
      .transform((targets) => [...new Set(targets)])
      .optional(),
  ),
  // An inverted range (ageMin > ageMax) is not an error: it matches nothing.
  ageMin: z.preprocess(emptyToUndefined, petAgeBound),
  ageMax: z.preprocess(emptyToUndefined, petAgeBound),
  aloneTime: z.preprocess(emptyToUndefined, z.enum(PET_ALONE_TIMES).optional()),
  sort: z.preprocess(
    emptyToUndefined,
    z.enum(PET_SORT_OPTIONS).default('newest'),
  ),
  page: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1).max(MAX_PAGE).default(1),
  ),
  pageSize: z.preprocess(
    emptyToUndefined,
    z.coerce
      .number()
      .int()
      .min(1)
      .max(PET_LIST_MAX_PAGE_SIZE)
      .default(PET_LIST_DEFAULT_PAGE_SIZE),
  ),
});

/**
 * `GET /api/pets` query. Defaults guarantee a bounded page even when the
 * client sends nothing. Repeated parameters (`?species=a&species=b`) arrive
 * as arrays and are rejected; unknown parameters are ignored. A `locality`
 * needs a `country`: names repeat across countries, so a locality alone
 * would mix unrelated places.
 */
export const petListQuerySchema = petListQueryFields.refine(
  (query) => query.locality === undefined || query.country !== undefined,
  { path: ['locality'] },
) satisfies z.ZodType<PetListQuery>;

/**
 * Paging for one owner's pets (profile and "My pets"): the same defaults and
 * limits as the public list. Other parameters, such as an `owner`, are
 * ignored: the owner always comes from the route or the session.
 */
export const ownerPetsQuerySchema = petListQueryFields.pick({
  page: true,
  pageSize: true,
});

/**
 * `GET /api/pets/mine`: the owner's own pets with a name search, a status
 * filter and the listing-date and name sorts. The owner comes from the
 * session; any other parameter is ignored.
 */
export const myPetsQuerySchema = petListQueryFields
  .pick({ search: true, status: true, page: true, pageSize: true })
  .extend({
    sort: z.preprocess(
      emptyToUndefined,
      z.enum(MY_PETS_SORT_OPTIONS).default('newest'),
    ),
  }) satisfies z.ZodType<MyPetsQuery>;

export type ParsedPetListQuery = z.output<typeof petListQuerySchema>;

/**
 * `GET /api/pets/localities`: suggestions for a locality being typed. `q` is
 * normalized like the stored keys, so "cac", "čač" and "чач" search alike;
 * one without letters or digits gives an empty key, which finds nothing.
 */
export const localitySearchQuerySchema = z.object({
  country: z.enum(COUNTRY_CODES),
  q: z.string().max(PET_LOCALITY_MAX_LENGTH).transform(toLocalityKey),
});
