import { isPetEditable, type Pet } from '@pet-adoption/models';

/**
 * Which owner actions a pet allows, for display only: the API decides.
 *
 * The API refuses to delete a pet with a pending or accepted application
 * (409 PET_HAS_ACTIVE_APPLICATIONS). The pet status follows the applications
 * in the same transaction: "pending" means at least one is pending, and
 * "adopted" means one was accepted (final). So only available pets can be
 * deleted, and adopted pets can't be edited either (`isPetEditable`).
 */
export type PetOwnerActions = {
  canEdit: boolean;
  canDelete: boolean;
  /** Translation key of the reason an action is unavailable, if any. */
  hintKey?: 'ownerActions.adopted' | 'ownerActions.pending';
};

export const getPetOwnerActions = (
  pet: Pick<Pet, 'status'>,
): PetOwnerActions => {
  const canEdit = isPetEditable(pet);
  const canDelete = pet.status === 'available';

  return {
    canEdit,
    canDelete,
    hintKey: !canEdit
      ? 'ownerActions.adopted'
      : !canDelete
        ? 'ownerActions.pending'
        : undefined,
  };
};
