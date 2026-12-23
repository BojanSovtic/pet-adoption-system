import { randomUUID } from 'node:crypto';
import {
  Types,
  type ClientSession,
  type QueryFilter,
  type SortOrder,
} from 'mongoose';
import {
  canTransitionPetStatus,
  isCountryCode,
  LOCALITY_SUGGESTION_LIMIT,
  PET_ALONE_TIMES,
  PET_IMAGE_MAX_COUNT,
  toLocalityKey,
  type CountryCode,
  type CreatePetInput,
  type Paginated,
  type PetImageType,
  type PetSort,
  type PetStatus,
  type UpdatePetInput,
} from '@pet-adoption/models';

import { ApplicationModel } from '../applications/application.model';
import { deletePetNotifications } from '../notifications/notification.service';
import { deletePetReports } from '../reports/report.service';
import { withTransaction } from '../../core/config/database';
import {
  ConversationModel,
  MessageModel,
} from '../conversations/conversation.model';
import { ConflictError, NotFoundError } from '../../core/errors/app-error';
import { deleteStoredFileQuietly, storage } from '../../core/storage';
import { IMAGE_EXTENSIONS, tooManyImagesError } from './pet-image';
import { PetModel, type PetRecord } from './pet.model';
import type { ParsedPetListQuery } from './pet.schema';

type StoredPet = PetRecord & { _id: Types.ObjectId };

// Equal names or ages (common: many pets are 2) show the newest listing first.
const NEWEST_FIRST = { createdAt: -1, _id: -1 } as const;

// The sort whitelist. `_id` is the final tie-breaker so the order is stable
// across pages; without it, pets with equal values could appear on two pages
// or none. `age` is required, so no pet lacks a value to sort by.
const SORTS: Record<PetSort, Record<string, SortOrder>> = {
  newest: NEWEST_FIRST,
  oldest: { createdAt: 1, _id: 1 },
  name: { name: 1, ...NEWEST_FIRST },
  'name-desc': { name: -1, ...NEWEST_FIRST },
  age: { age: 1, ...NEWEST_FIRST },
  'age-desc': { age: -1, ...NEWEST_FIRST },
};

// Case-insensitive ordering for names ("luna" next to "Luna", not after "Z").
const NAME_COLLATION = { locale: 'en', strength: 2 };

/**
 * The public list's filters as a MongoDB filter. Missing profile facts (older
 * pets) read as "unknown", and a missing field never equals "yes" or a known
 * value, so those pets are correctly left out.
 */
const toPetListFilter = ({
  search,
  species,
  status,
  country,
  locality,
  sex,
  goodWith,
  ageMin,
  ageMax,
  aloneTime,
}: Partial<ParsedPetListQuery>): Record<string, unknown> => {
  const filter: Record<string, unknown> = {};

  if (search) {
    filter.name = { $regex: escapeRegex(search), $options: 'i' };
  }

  if (species) {
    filter.species = species;
  }

  if (status) {
    filter.status = status;
  }

  // Only the pet's own locality matches: offering delivery doesn't make a
  // pet appear under other places. `locality` is already a key (pet.schema).
  if (country) {
    filter['location.country'] = country;
  }

  if (locality) {
    filter['location.localityKey'] = locality;
  }

  if (sex) {
    filter.sex = sex;
  }

  for (const target of goodWith ?? []) {
    filter[`compatibility.${target}`] = 'yes';
  }

  if (ageMin !== undefined || ageMax !== undefined) {
    filter.age = {
      ...(ageMin !== undefined && { $gte: ageMin }),
      ...(ageMax !== undefined && { $lte: ageMax }),
    };
  }

  if (aloneTime) {
    filter.aloneTime = {
      $in: PET_ALONE_TIMES.slice(PET_ALONE_TIMES.indexOf(aloneTime)),
    };
  }

  return filter;
};

/** User input is matched literally: "a.b" must not match "axb". */
export const escapeRegex = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Which pets a list may contain: the public list only shows visible pets;
 * the admin list can show hidden ones too.
 */
export type PetVisibility = 'visible' | 'hidden' | 'all';

/**
 * One page of pets. Search and filters apply before paging, and the count uses
 * the same filter, so the metadata matches the results. `ownerId` (admin list
 * only) narrows it to one owner's pets with an exact match on the indexed
 * `owner` field; the public list never passes it.
 */
export const listPets = async (
  query: ParsedPetListQuery,
  visibility: PetVisibility = 'visible',
  ownerId?: string,
): Promise<Paginated<PetRecord>> => {
  const filter = toPetListFilter(query);

  if (visibility === 'visible') {
    filter.hiddenAt = null;
  } else if (visibility === 'hidden') {
    filter.hiddenAt = { $ne: null };
  }

  if (ownerId) {
    filter.owner = ownerId;
  }

  return findPetPage(filter, query);
};

/** The countries with at least one visible listing, for the country filter. */
export const listPetCountries = async (): Promise<CountryCode[]> => {
  const values: unknown[] = await PetModel.distinct('location.country', {
    hiddenAt: null,
  });

  return values.filter(isCountryCode).sort();
};

export type LocalitySuggestion = { key: string; label: string };

/**
 * Localities of visible listings in `country` with a word starting with
 * `queryKey` (a `toLocalityKey` result: "sad" finds "Novi Sad"), at most
 * LOCALITY_SUGGESTION_LIMIT. Each key appears once, with the spelling most of
 * its listings use. Keys that start with the query come first, then the most
 * listed, then alphabetically, so a rarely used locality is still found by
 * typing more of its name. Hidden listings are left out, so their places
 * aren't revealed.
 */
export const searchLocalities = async (
  country: CountryCode,
  queryKey: string,
): Promise<LocalitySuggestion[]> => {
  if (!queryKey) {
    return [];
  }

  return PetModel.aggregate<LocalitySuggestion>([
    {
      $match: {
        hiddenAt: null,
        'location.country': country,
        'location.localityKey': {
          $regex: new RegExp(`(?:^|-)${escapeRegex(queryKey)}`),
        },
      },
    },
    {
      $group: {
        _id: { key: '$location.localityKey', label: '$location.locality' },
        count: { $sum: 1 },
      },
    },
    // The most used spelling first, so `$first` below picks it.
    { $sort: { count: -1, '_id.label': 1 } },
    {
      $group: {
        _id: '$_id.key',
        label: { $first: '$_id.label' },
        count: { $sum: '$count' },
      },
    },
    {
      $addFields: {
        startsWithQuery: { $eq: [{ $indexOfCP: ['$_id', queryKey] }, 0] },
      },
    },
    { $sort: { startsWithQuery: -1, count: -1, label: 1, _id: 1 } },
    { $limit: LOCALITY_SUGGESTION_LIMIT },
    { $project: { _id: 0, key: '$_id', label: 1 } },
  ]);
};

type PageRequest = { sort: PetSort; page: number; pageSize: number };

const findPetPage = async (
  filter: QueryFilter<PetRecord>,
  { sort, page, pageSize }: PageRequest,
): Promise<Paginated<PetRecord>> => {
  const findPage = PetModel.find(filter)
    .sort(SORTS[sort])
    .skip((page - 1) * pageSize)
    .limit(pageSize);

  if (sort === 'name' || sort === 'name-desc') {
    findPage.collation(NAME_COLLATION);
  }

  const [items, totalItems] = await Promise.all([
    findPage.lean(),
    PetModel.countDocuments(filter),
  ]);

  return {
    items,
    page,
    pageSize,
    totalItems,
    totalPages: Math.ceil(totalItems / pageSize),
  };
};

/** Paging plus the optional name search, status and sort of "My pets". */
export type OwnerPetsQuery = Pick<
  ParsedPetListQuery,
  'search' | 'status' | 'page' | 'pageSize'
> & { sort?: PetSort };

/**
 * One page of one owner's pets, newest first unless sorted otherwise.
 * `listed` (public profiles): only pets that are not hidden by an admin and
 * not adopted. `all` (the owner's own "My pets" page): every pet they own,
 * including adopted and hidden ones, optionally searched by name and filtered
 * by status. `ownerId` must come from the route or the session, never from a
 * filter the client controls; it is set last, so the query can't replace it.
 */
export const listPetsByOwner = async (
  ownerId: string,
  { search, status, sort = 'newest', page, pageSize }: OwnerPetsQuery,
  scope: 'listed' | 'all',
): Promise<Paginated<PetRecord>> => {
  const filter: QueryFilter<PetRecord> =
    scope === 'listed'
      ? { owner: ownerId, hiddenAt: null, status: { $ne: 'adopted' } }
      : { ...toPetListFilter({ search, status }), owner: ownerId };

  return findPetPage(filter, { sort, page, pageSize });
};

export const getPetById = async (id: string): Promise<PetRecord | null> => {
  return PetModel.findById(id).lean();
};

export const petExists = async (id: string): Promise<boolean> => {
  return (await PetModel.exists({ _id: id })) !== null;
};

export const isPetOwnedBy = async (
  id: string,
  ownerId: string,
): Promise<boolean> => {
  return (await PetModel.exists({ _id: id, owner: ownerId })) !== null;
};

/**
 * The filter of every owner change to a pet's details or photos: owned by
 * `ownerId` and not adopted (see `isPetEditable`). Both conditions are part
 * of the update query, so neither can race: a pet adopted after the owner
 * opened the form is refused when they save.
 */
const editablePetFilter = (id: string, ownerId: string) => ({
  _id: id,
  owner: ownerId,
  status: { $ne: 'adopted' as const },
});

export const isPetEditableBy = async (
  id: string,
  ownerId: string,
): Promise<boolean> =>
  (await PetModel.exists(editablePetFilter(id, ownerId))) !== null;

/**
 * The input as stored: the location gets its `localityKey`, derived here and
 * never taken from the client. An omitted `location` or `handover` (clients
 * released before them) is left out entirely rather than set to `undefined`,
 * so an update keeps the stored value: `findOneAndUpdate` only sets the keys
 * it is given.
 */
const toStoredPetFields = ({
  location,
  handover,
  ...fields
}: CreatePetInput) => ({
  ...fields,
  ...(location && {
    location: { ...location, localityKey: toLocalityKey(location.locality) },
  }),
  ...(handover && { handover }),
});

export const createPet = async (
  input: CreatePetInput,
  ownerId: string,
): Promise<PetRecord> => {
  // `owner` comes last so nothing in the input can override it.
  const pet = await PetModel.create({
    ...toStoredPetFields(input),
    owner: ownerId,
  });

  return pet.toObject();
};

/**
 * Updates the pet only if `ownerId` owns it and it isn't adopted. Returns
 * `null` if no such pet matched. Status is not part of the input, so this
 * never changes the pet's status.
 */
export const updateOwnedPet = async (
  id: string,
  ownerId: string,
  input: UpdatePetInput,
): Promise<PetRecord | null> => {
  return PetModel.findOneAndUpdate(
    editablePetFilter(id, ownerId),
    toStoredPetFields(input),
    { returnDocument: 'after', runValidators: true },
  ).lean();
};

/**
 * Writes to the pet as the first step of a transaction and returns its current
 * state. MongoDB allows only one open transaction to modify a document, so
 * concurrent transactions on the same pet conflict and are retried one after
 * another instead of acting on stale data.
 */
export const lockPet = async (
  session: ClientSession,
  petId: string | Types.ObjectId,
  ownerId?: string,
): Promise<StoredPet | null> => {
  return PetModel.findOneAndUpdate(
    ownerId ? { _id: petId, owner: ownerId } : { _id: petId },
    { $currentDate: { updatedAt: true } },
    { session, timestamps: false, returnDocument: 'after' },
  ).lean<StoredPet>();
};

/** Applies a pet status change allowed by the pet state machine. */
export const transitionPetStatus = async (
  session: ClientSession,
  pet: Pick<StoredPet, '_id' | 'status'>,
  to: PetStatus,
): Promise<void> => {
  if (!canTransitionPetStatus(pet.status, to)) {
    throw new ConflictError('INVALID_STATUS_TRANSITION');
  }

  const result = await PetModel.updateOne(
    { _id: pet._id, status: pet.status },
    { status: to },
    { session },
  );

  if (result.matchedCount === 0) {
    throw new ConflictError('INVALID_STATUS_TRANSITION');
  }
};

/**
 * Deletes the pet only if `ownerId` owns it and it has no pending or accepted
 * applications. Its inactive (rejected/withdrawn) applications, its
 * conversations (with their messages), notifications and reports are
 * deleted with it. Returns the
 * deleted pet (so the caller can remove its photo after the transaction), or
 * `null` if no owned pet matched.
 */
export const deleteOwnedPet = (
  id: string,
  ownerId: string,
): Promise<StoredPet | null> =>
  withTransaction(async (session) => {
    const pet = await lockPet(session, id, ownerId);

    if (!pet) {
      return null;
    }

    const hasActiveApplications = await ApplicationModel.exists({
      pet: pet._id,
      status: { $in: ['pending', 'accepted'] },
    }).session(session);

    if (hasActiveApplications) {
      throw new ConflictError('PET_HAS_ACTIVE_APPLICATIONS');
    }

    await ApplicationModel.deleteMany({ pet: pet._id }, { session });

    const conversationIds = await ConversationModel.find({ pet: pet._id })
      .session(session)
      .distinct('_id');

    await MessageModel.deleteMany(
      { conversation: { $in: conversationIds } },
      { session },
    );
    await ConversationModel.deleteMany({ pet: pet._id }, { session });
    await deletePetNotifications(session, pet._id);
    await deletePetReports(session, pet._id);
    await PetModel.deleteOne({ _id: pet._id }, { session });

    return pet;
  });

type ImageFile = { data: Buffer; type: PetImageType };

export const petImageKeys = (pet: Pick<PetRecord, 'images'>): string[] =>
  (pet.images ?? []).map((image) => image.key);

const deleteStoredFilesQuietly = (keys: string[]): Promise<unknown> =>
  Promise.all(keys.map(deleteStoredFileQuietly));

/**
 * Writes the files to storage under new random keys. If one write fails, the
 * ones already written are removed again. Keys are never reused, so a file
 * always belongs to exactly one photo.
 */
const storeImageFiles = async (files: ImageFile[]): Promise<string[]> => {
  const keys = files.map(
    ({ type }) => `pets/${randomUUID()}.${IMAGE_EXTENSIONS[type]}`,
  );

  try {
    await Promise.all(
      files.map(({ data, type }, index) =>
        storage.save(keys[index], data, type),
      ),
    );
  } catch (error) {
    await deleteStoredFilesQuietly(keys);
    throw error;
  }

  return keys;
};

/**
 * Runs a photo update that points the pet at `newKeys`. If the update fails
 * or matches no pet, the database never referenced the new files, so they are
 * removed again.
 */
const updateWithNewFiles = async (
  newKeys: string[],
  update: () => Promise<PetRecord | null>,
): Promise<PetRecord | null> => {
  let result: PetRecord | null;

  try {
    result = await update();
  } catch (error) {
    await deleteStoredFilesQuietly(newKeys);
    throw error;
  }

  if (!result) {
    await deleteStoredFilesQuietly(newKeys);
  }

  return result;
};

/**
 * Adds photos after the existing ones. The count limit is part of the update
 * query, so two concurrent uploads can't exceed it together. Returns `null`
 * if no owned pet matched; throws TOO_MANY_IMAGES if the pet has no room.
 */
export const addPetImages = async (
  id: string,
  ownerId: string,
  files: ImageFile[],
): Promise<PetRecord | null> => {
  const keys = await storeImageFiles(files);
  const maxExisting = PET_IMAGE_MAX_COUNT - files.length;

  const pet = await updateWithNewFiles(keys, () =>
    PetModel.findOneAndUpdate(
      {
        ...editablePetFilter(id, ownerId),
        $expr: {
          $lte: [{ $size: { $ifNull: ['$images', []] } }, maxExisting],
        },
      },
      { $push: { images: { $each: keys.map((key) => ({ key })) } } },
      { returnDocument: 'after' },
    ).lean(),
  );

  if (!pet && (await isPetEditableBy(id, ownerId))) {
    throw tooManyImagesError();
  }

  return pet;
};

/**
 * Removes one photo and then its file. `returnDocument: 'before'` reports the
 * removed photo's key from the update itself. Returns `null` if no owned pet
 * matched; throws IMAGE_NOT_FOUND if the pet has no such photo.
 */
export const removePetImageById = async (
  id: string,
  ownerId: string,
  imageId: string,
): Promise<PetRecord | null> => {
  const previous = await PetModel.findOneAndUpdate(
    { ...editablePetFilter(id, ownerId), 'images._id': imageId },
    { $pull: { images: { _id: imageId } } },
    { returnDocument: 'before' },
  ).lean();

  if (!previous) {
    if (await isPetEditableBy(id, ownerId)) {
      throw new NotFoundError('IMAGE_NOT_FOUND');
    }

    return null;
  }

  const removed = previous.images?.find((image) => image._id.equals(imageId));

  if (removed) {
    await deleteStoredFileQuietly(removed.key);
  }

  return PetModel.findById(id).lean();
};

/**
 * Moves one photo to the front, which makes it the main photo (`imageUrl`,
 * used on cards). A single pipeline update, so it can't interleave with
 * another photo change. Returns `null` if no owned pet matched; throws
 * IMAGE_NOT_FOUND if the pet has no such photo.
 */
export const setMainPetImage = async (
  id: string,
  ownerId: string,
  imageId: string,
): Promise<PetRecord | null> => {
  // Pipelines aren't cast by Mongoose, so the id must already be an ObjectId.
  const imageObjectId = new Types.ObjectId(imageId);
  const isChosen = { $eq: ['$$this._id', imageObjectId] };

  const pet = await PetModel.findOneAndUpdate(
    { ...editablePetFilter(id, ownerId), 'images._id': imageObjectId },
    [
      {
        $set: {
          images: {
            $concatArrays: [
              { $filter: { input: '$images', cond: isChosen } },
              { $filter: { input: '$images', cond: { $not: [isChosen] } } },
            ],
          },
        },
      },
    ],
    { returnDocument: 'after', updatePipeline: true },
  ).lean();

  if (!pet && (await isPetEditableBy(id, ownerId))) {
    throw new NotFoundError('IMAGE_NOT_FOUND');
  }

  return pet;
};

/**
 * Replaces all photos with one (`PUT /api/pets/:id/image`, the single-photo
 * endpoint kept for existing clients). The replaced files are deleted after
 * the update. Returns `null` (and stores nothing) if no owned pet matched.
 */
export const setPetImage = async (
  id: string,
  ownerId: string,
  file: ImageFile,
): Promise<PetRecord | null> => {
  const keys = await storeImageFiles([file]);
  const previous = await updateWithNewFiles(keys, () =>
    PetModel.findOneAndUpdate(
      editablePetFilter(id, ownerId),
      { $set: { images: [{ key: keys[0] }] } },
      { returnDocument: 'before' },
    ).lean(),
  );

  if (!previous) {
    return null;
  }

  await deleteStoredFilesQuietly(petImageKeys(previous));

  return PetModel.findById(id).lean();
};

/** Removes all photos. Returns `null` if no owned pet matched. */
export const removePetImages = async (
  id: string,
  ownerId: string,
): Promise<PetRecord | null> => {
  const previous = await PetModel.findOneAndUpdate(
    editablePetFilter(id, ownerId),
    { $set: { images: [] } },
    { returnDocument: 'before' },
  ).lean();

  if (!previous) {
    return null;
  }

  await deleteStoredFilesQuietly(petImageKeys(previous));

  return PetModel.findById(id).lean();
};
