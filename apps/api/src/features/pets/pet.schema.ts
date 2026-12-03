import { z } from 'zod';
import {
  DEFAULT_PET_PROFILE,
  PET_AGE_MAX,
  PET_ALONE_TIME_VALUES,
  PET_ALONE_TIMES,
  PET_BREED_MAX_LENGTH,
  PET_COMPATIBILITY_TARGETS,
  PET_COMPATIBILITY_VALUES,
  PET_SEX_FILTERS,
  PET_SEXES,
  MY_PETS_SORT_OPTIONS,
  PET_DESCRIPTION_MAX_LENGTH,
  PET_LOCATIONS,
  PET_LIST_DEFAULT_PAGE_SIZE,
  PET_LIST_MAX_PAGE_SIZE,
  PET_NAME_MAX_LENGTH,
  PET_SEARCH_MAX_LENGTH,
  PET_SORT_OPTIONS,
  PET_SPECIES,
  PET_STATUSES,
  type CreatePetInput,
  type MyPetsQuery,
  type PetListQuery,
  type UpdatePetInput,
} from '@pet-adoption/models';

import { emptyToUndefined } from '../../core/middleware/validate';

const compatibilityValue = z
  .enum(PET_COMPATIBILITY_VALUES)
  .default(DEFAULT_PET_PROFILE.compatibility.children);

// `satisfies` makes the compiler fail if a schema drifts from the shared types.
// Profile facts are optional for older clients; defaults fill the gaps, so the
// stored pet (and PUT, which replaces everything) is always complete.
export const createPetSchema = z.object({
  name: z.string().trim().min(1).max(PET_NAME_MAX_LENGTH),
  species: z.enum(PET_SPECIES),
  age: z.number().int().min(0).max(PET_AGE_MAX),
  description: z.string().trim().min(1).max(PET_DESCRIPTION_MAX_LENGTH),
  location: z.enum(PET_LOCATIONS),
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
 * `GET /api/pets` query. Defaults guarantee a bounded page even when the
 * client sends nothing. Repeated parameters (`?species=a&species=b`) arrive
 * as arrays and are rejected; unknown parameters are ignored.
 */
export const petListQuerySchema = z.object({
  search: z.preprocess(
    emptyToUndefined,
    z.string().trim().max(PET_SEARCH_MAX_LENGTH).optional(),
  ),
  species: z.preprocess(emptyToUndefined, z.enum(PET_SPECIES).optional()),
  status: z.preprocess(emptyToUndefined, z.enum(PET_STATUSES).optional()),
  location: z.preprocess(emptyToUndefined, z.enum(PET_LOCATIONS).optional()),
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
}) satisfies z.ZodType<PetListQuery>;

/**
 * Paging for one owner's pets (profile and "My pets"): the same defaults and
 * limits as the public list. Other parameters, such as an `owner`, are
 * ignored: the owner always comes from the route or the session.
 */
export const ownerPetsQuerySchema = petListQuerySchema.pick({
  page: true,
  pageSize: true,
});

/**
 * `GET /api/pets/mine`: the owner's own pets with a name search, a status
 * filter and the listing-date and name sorts. The owner comes from the
 * session; any other parameter is ignored.
 */
export const myPetsQuerySchema = petListQuerySchema
  .pick({ search: true, status: true, page: true, pageSize: true })
  .extend({
    sort: z.preprocess(
      emptyToUndefined,
      z.enum(MY_PETS_SORT_OPTIONS).default('newest'),
    ),
  }) satisfies z.ZodType<MyPetsQuery>;

export type ParsedPetListQuery = z.output<typeof petListQuerySchema>;
