import { useTranslation } from 'react-i18next';
import { Check, Plus } from 'lucide-react';
import type { Pet } from '@pet-adoption/models';

import { Button } from '@/components/ui/button';

import {
  PET_SHORTLIST_MAX,
  usePetShortlistStore,
} from '../stores/pet-shortlist-store';

type CompareToggleButtonProps = {
  pet: Pick<Pet, '_id' | 'name'>;
  className?: string;
};

/**
 * Adds the pet to the comparison shortlist or removes it. The visible text
 * names the action; the accessible name adds the pet's name, because a list
 * page has one of these per card.
 */
const CompareToggleButton = ({ pet, className }: CompareToggleButtonProps) => {
  const { t } = useTranslation('pets');
  // Two selectors returning booleans: the button re-renders only when its own
  // state changes, not whenever another pet is added or removed.
  const isSelected = usePetShortlistStore((state) =>
    state.petIds.includes(pet._id),
  );
  const isFull = usePetShortlistStore(
    (state) => state.petIds.length >= PET_SHORTLIST_MAX,
  );
  const toggle = usePetShortlistStore((state) => state.toggle);

  if (!isSelected && isFull) {
    // The tray explains the limit; the label says why this one is disabled.
    return (
      <Button variant="outline" size="sm" disabled className={className}>
        {t('compare.full')}
      </Button>
    );
  }

  return (
    <Button
      variant={isSelected ? 'secondary' : 'outline'}
      size="sm"
      className={className}
      aria-label={t(isSelected ? 'compare.removeNamed' : 'compare.addNamed', {
        name: pet.name,
      })}
      onClick={() => toggle(pet._id)}
    >
      {isSelected ? <Check aria-hidden="true" /> : <Plus aria-hidden="true" />}
      {t(isSelected ? 'compare.remove' : 'compare.add')}
    </Button>
  );
};

export { CompareToggleButton };
