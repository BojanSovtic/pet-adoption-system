import { create } from 'zustand';

export const PET_SHORTLIST_MAX = 3;

type PetShortlistState = {
  /** In the order they were added. */
  petIds: string[];
  /** Adds the pet, or removes it if already selected; ignored when full. */
  toggle: (petId: string) => void;
  remove: (petId: string) => void;
  clear: () => void;
};

/**
 * The pets picked for comparison while browsing. Only ids: pet data stays in
 * the TanStack Query cache, and the comparison page reads its ids from the
 * URL. Held in memory only, so a reload starts empty and nothing is stored in
 * the browser; `setCurrentUser` clears it on every identity change.
 */
export const usePetShortlistStore = create<PetShortlistState>()((set) => ({
  petIds: [],
  toggle: (petId) =>
    set((state) => {
      if (state.petIds.includes(petId)) {
        return { petIds: state.petIds.filter((id) => id !== petId) };
      }

      return state.petIds.length < PET_SHORTLIST_MAX
        ? { petIds: [...state.petIds, petId] }
        : state;
    }),
  remove: (petId) =>
    set((state) =>
      state.petIds.includes(petId)
        ? { petIds: state.petIds.filter((id) => id !== petId) }
        : state,
    ),
  clear: () => set({ petIds: [] }),
}));
