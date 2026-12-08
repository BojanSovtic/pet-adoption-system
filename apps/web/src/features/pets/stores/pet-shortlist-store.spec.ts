import { beforeEach, describe, expect, it } from 'vitest';

import { PET_SHORTLIST_MAX, usePetShortlistStore } from './pet-shortlist-store';

const { toggle, remove, clear } = usePetShortlistStore.getState();
const petIds = () => usePetShortlistStore.getState().petIds;

describe('usePetShortlistStore', () => {
  beforeEach(() => {
    clear();
  });

  it('starts empty', () => {
    expect(petIds()).toEqual([]);
  });

  it('adds pets in the order they were picked', () => {
    toggle('b');
    toggle('a');

    expect(petIds()).toEqual(['b', 'a']);
  });

  it('removes a pet when it is toggled again', () => {
    toggle('a');
    toggle('b');
    toggle('a');

    expect(petIds()).toEqual(['b']);
  });

  it(`ignores a new pet once ${PET_SHORTLIST_MAX} are selected`, () => {
    toggle('a');
    toggle('b');
    toggle('c');
    toggle('d');

    expect(petIds()).toEqual(['a', 'b', 'c']);
  });

  it('still removes a selected pet when the shortlist is full', () => {
    toggle('a');
    toggle('b');
    toggle('c');
    toggle('b');
    toggle('d');

    expect(petIds()).toEqual(['a', 'c', 'd']);
  });

  it('removes one pet and ignores ids that are not selected', () => {
    toggle('a');
    toggle('b');
    const before = petIds();

    remove('x');
    expect(petIds()).toBe(before);

    remove('a');
    remove('a');
    expect(petIds()).toEqual(['b']);
  });

  it('clears the selection', () => {
    toggle('a');
    toggle('b');
    clear();

    expect(petIds()).toEqual([]);
  });
});
