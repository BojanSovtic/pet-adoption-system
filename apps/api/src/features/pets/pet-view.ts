import type { PetLocation } from '@pet-adoption/models';

import { storage } from '../../core/storage';
import { withProfileDefaults, type PetRecord } from './pet.model';

/**
 * A stored location as the API returns it, or `null` when the pet has none.
 * Lean reads return whatever the document holds, including the string of an
 * earlier format in development and QA data, so only a complete object counts.
 */
const toLocationView = (location: unknown): PetLocation | null => {
  if (typeof location !== 'object' || location === null) {
    return null;
  }

  const { country, locality, localityKey } = location as Partial<PetLocation>;

  return typeof country === 'string' &&
    typeof locality === 'string' &&
    typeof localityKey === 'string'
    ? { country, locality, localityKey }
    : null;
};

/**
 * The API shape of a pet: storage keys become public URLs. `imageUrl` is the
 * primary (first) photo, so single-photo clients keep working. Missing profile
 * facts (older pets) are filled with their defaults, a missing or unreadable
 * location becomes `null` and missing handover options an empty list.
 * Moderation becomes a
 * plain `hidden` flag (the date is only in the admin view). Ids and dates
 * become strings when the result is sent as JSON.
 */
export const toPetView = ({ images = [], hiddenAt, ...pet }: PetRecord) => {
  const views = images.map(({ _id, key }) => ({
    _id: _id.toString(),
    url: storage.publicUrl(key),
  }));

  return {
    ...pet,
    ...withProfileDefaults(pet),
    location: toLocationView(pet.location),
    handover: pet.handover ?? [],
    hidden: Boolean(hiddenAt),
    imageUrl: views[0]?.url ?? null,
    images: views,
  };
};

/** Public listings: pets an admin hid are left out (missing field = visible). */
export const VISIBLE_PETS = { hiddenAt: null } as const;
