import type {
  CountryCode,
  PetHandoverOption,
  PetLocation,
  PetLocationInput,
} from './location.model.js';

/** `rodent` covers hamsters, guinea pigs, rats, mice and similar. */
export const PET_SPECIES = [
  'dog',
  'cat',
  'rabbit',
  'bird',
  'rodent',
  'other',
] as const;
export type PetSpecies = (typeof PET_SPECIES)[number];

export const PET_SEXES = ['male', 'female', 'unknown'] as const;
export type PetSex = (typeof PET_SEXES)[number];

export const PET_BREED_MAX_LENGTH = 60;

/**
 * Lifestyle facts that help adopters judge whether a pet suits their home.
 * Each one has an explicit "unknown": owners often don't know, and an honest
 * "not sure" is better than a guess. Old records without these read as unknown.
 */
export const PET_COMPATIBILITY_TARGETS = ['children', 'dogs', 'cats'] as const;
export type PetCompatibilityTarget = (typeof PET_COMPATIBILITY_TARGETS)[number];

export const PET_COMPATIBILITY_VALUES = ['yes', 'no', 'unknown'] as const;
export type PetCompatibilityValue = (typeof PET_COMPATIBILITY_VALUES)[number];

/** Whether the pet gets along with children, dogs and cats. */
export type PetCompatibility = Record<
  PetCompatibilityTarget,
  PetCompatibilityValue
>;

/**
 * How long the pet is comfortable being left alone, shortest first:
 * `short` = up to about 2 hours, `part-day` = up to about 5 hours,
 * `full-day` = a working day. The order matters for filtering.
 */
export const PET_ALONE_TIMES = ['short', 'part-day', 'full-day'] as const;
export type PetAloneTimeKnown = (typeof PET_ALONE_TIMES)[number];
export type PetAloneTime = PetAloneTimeKnown | 'unknown';
export const PET_ALONE_TIME_VALUES = [...PET_ALONE_TIMES, 'unknown'] as const;

/** What a pet without the profile facts reads as. */
export const DEFAULT_PET_PROFILE = {
  sex: 'unknown',
  breed: '',
  compatibility: { children: 'unknown', dogs: 'unknown', cats: 'unknown' },
  aloneTime: 'unknown',
} as const satisfies PetProfile;

/** The profile facts of a pet (see DEFAULT_PET_PROFILE). */
export type PetProfile = {
  sex: PetSex;
  /** Free text such as "Labrador mix"; empty when not given. */
  breed: string;
  compatibility: PetCompatibility;
  aloneTime: PetAloneTime;
};

export const PET_STATUSES = ['available', 'pending', 'adopted'] as const;
export type PetStatus = (typeof PET_STATUSES)[number];

/**
 * An adopted pet's listing is a record of a finished adoption (the adopter
 * and the rejected applicants saw it as it is), so its details and photos
 * can no longer be changed. The API refuses with 409 PET_ADOPTED.
 */
export const isPetEditable = (pet: { status: PetStatus }): boolean =>
  pet.status !== 'adopted';

export const PET_NAME_MAX_LENGTH = 100;
export const PET_DESCRIPTION_MAX_LENGTH = 2000;

/**
 * Age is a whole number of years, 0 to `PET_AGE_MAX`. The bound only rejects
 * typos and absurd values: some birds and tortoises live for decades, so it is
 * deliberately generous.
 */
export const PET_AGE_MAX = 100;

/**
 * Pet photos: up to `PET_IMAGE_MAX_COUNT` per pet, each at most
 * `PET_IMAGE_MAX_BYTES`. Added with `POST /api/pets/:id/images`, removed one
 * by one with `DELETE /api/pets/:id/images/:imageId`. The first photo is the
 * main one; `POST /api/pets/:id/images/:imageId/main` moves a photo to the front.
 */
export const PET_IMAGE_MAX_COUNT = 5;
export const PET_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const PET_IMAGE_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;
export type PetImageType = (typeof PET_IMAGE_TYPES)[number];

/** One photo of a pet. `_id` identifies it for removal. */
export type PetImage = {
  _id: string;
  url: string;
};

/** A pet as returned by the API (JSON: ids and dates are strings). */
export type Pet = PetProfile & {
  _id: string;
  /** Id of the user who posted the pet; always set by the server. */
  owner: string;
  name: string;
  species: PetSpecies;
  age: number;
  description: string;
  /**
   * Where the pet can be handed over (see location.model.ts); `null` for
   * pets listed before locations existed.
   */
  location: PetLocation | null;
  /** At least one option; empty for pets listed before handover existed. */
  handover: PetHandoverOption[];
  status: PetStatus;
  /**
   * `true` when an admin hid the listing. Hidden pets are left out of the
   * public list and are only returned to their owner and to admins, so other
   * clients always see `false`.
   */
  hidden: boolean;
  /**
   * Public URL of the pet's primary (first) photo, or `null` if it has none.
   * Kept next to `images` so lists and older clients need only one field.
   */
  imageUrl: string | null;
  /** All photos in display order, the primary one first; may be empty. */
  images: PetImage[];
  createdAt: string;
  updatedAt: string;
};

/**
 * The photo is not part of this input; it has its own endpoint. Profile facts
 * are optional (older clients don't send them); omitted ones are stored as
 * their DEFAULT_PET_PROFILE value.
 *
 * `location` and `handover` are optional only while clients released before
 * them may still be open: the API accepts their requests, and an update that
 * omits either keeps the stored value. Current clients always send both; the
 * API will require them again once old clients are gone.
 */
export type CreatePetInput = {
  name: string;
  species: PetSpecies;
  age: number;
  description: string;
  location?: PetLocationInput;
  handover?: PetHandoverOption[];
  sex?: PetSex;
  breed?: string;
  compatibility?: Partial<PetCompatibility>;
  aloneTime?: PetAloneTime;
};

/**
 * `PUT` replaces every client-editable field, so it takes the same input as
 * create: an omitted profile fact is reset to its default (an omitted
 * `location` or `handover` is kept, see CreatePetInput). Photos, `status`
 * and timestamps are server-managed and never part of the input.
 */
export type UpdatePetInput = CreatePetInput;

/**
 * Sort options for the pet list; the named options form the whitelist.
 * `newest`/`oldest` are by listing date, `age`/`age-desc` by the pet's age
 * (youngest/oldest first). The original four names stay for existing links.
 */
export const PET_SORT_OPTIONS = [
  'newest',
  'oldest',
  'name',
  'name-desc',
  'age',
  'age-desc',
] as const;
export type PetSort = (typeof PET_SORT_OPTIONS)[number];

/** Sex filter values: "unknown" is not something adopters filter for. */
export const PET_SEX_FILTERS = ['male', 'female'] as const;
export type PetSexFilter = (typeof PET_SEX_FILTERS)[number];

export const PET_LIST_DEFAULT_PAGE_SIZE = 12;
export const PET_LIST_MAX_PAGE_SIZE = 50;
export const PET_SEARCH_MAX_LENGTH = 100;

/**
 * Query parameters of `GET /api/pets`. Omitted values use the defaults.
 * Different filters combine with AND. `goodWith` (sent as one comma-separated
 * parameter, e.g. `children,cats`) also uses AND: the pet must get along with
 * every selected target, and only a confirmed "yes" matches. `aloneTime`
 * means "at least this long" (PET_ALONE_TIMES order). The age bounds are
 * inclusive.
 */
export type PetListQuery = {
  search?: string;
  species?: PetSpecies;
  status?: PetStatus;
  /** Exact match on the country; pets without a location never match. */
  country?: CountryCode;
  /**
   * A locality as typed or suggested. The API compares its `toLocalityKey`
   * with the stored keys, so any spelling with the same key matches. Needs
   * `country`: the same name exists in many countries.
   */
  locality?: string;
  sex?: PetSexFilter;
  goodWith?: PetCompatibilityTarget[];
  ageMin?: number;
  ageMax?: number;
  aloneTime?: PetAloneTimeKnown;
  sort?: PetSort;
  page?: number;
  pageSize?: number;
};

/**
 * Sorts offered on "My pets": listing date and name. Owners know their own
 * pets' ages, so the age sorts of the public list are left out.
 */
export const MY_PETS_SORT_OPTIONS = [
  'newest',
  'oldest',
  'name',
  'name-desc',
] as const satisfies readonly PetSort[];
export type MyPetsSort = (typeof MY_PETS_SORT_OPTIONS)[number];

/**
 * Query parameters of `GET /api/pets/mine`. The owner is always the signed-in
 * user; search, status, sort and paging work as in PetListQuery.
 */
export type MyPetsQuery = {
  search?: string;
  status?: PetStatus;
  sort?: MyPetsSort;
  page?: number;
  pageSize?: number;
};

/** One page of results plus what the UI needs to render paging controls. */
export type Paginated<T> = {
  items: T[];
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
};
