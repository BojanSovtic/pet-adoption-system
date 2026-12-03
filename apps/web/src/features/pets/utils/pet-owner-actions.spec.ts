import { describe, expect, it } from 'vitest';

import { getPetOwnerActions } from './pet-owner-actions';

describe('getPetOwnerActions', () => {
  it.each([
    ['available', { canEdit: true, canDelete: true, hintKey: undefined }],
    [
      'pending',
      { canEdit: true, canDelete: false, hintKey: 'ownerActions.pending' },
    ],
    [
      'adopted',
      { canEdit: false, canDelete: false, hintKey: 'ownerActions.adopted' },
    ],
  ] as const)('matches the API rules for a %s pet', (status, expected) => {
    expect(getPetOwnerActions({ status })).toEqual(expected);
  });
});
