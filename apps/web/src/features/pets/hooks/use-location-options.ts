import { useTranslation } from 'react-i18next';
import { PET_LOCATIONS, type PetLocation } from '@pet-adoption/models';

/**
 * The cities as select options, alphabetical by their name in the current
 * language (Belgrade sorts as "Belgrade" in English and "Beograd" in Serbian).
 */
export const useLocationOptions = (): Array<{
  value: PetLocation;
  label: string;
}> => {
  const { t, i18n } = useTranslation('pets');
  // Serbian texts use the Latin script (see lib/format-date.ts).
  const collator = new Intl.Collator(
    i18n.language === 'sr' ? 'sr-Latn' : i18n.language,
  );

  return PET_LOCATIONS.map((value) => ({
    value,
    label: t(`locations.${value}`),
  })).sort((a, b) => collator.compare(a.label, b.label));
};
