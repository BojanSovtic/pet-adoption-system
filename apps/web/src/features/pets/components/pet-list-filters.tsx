import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import {
  PET_ALONE_TIMES,
  PET_COMPATIBILITY_TARGETS,
  PET_SEX_FILTERS,
  type PetAloneTimeKnown,
  type PetSexFilter,
} from '@pet-adoption/models';

import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';

import {
  normalizeGoodWith,
  type ActiveFilter,
  type PetListParams,
} from '../utils/pet-list-params';

type FiltersProps = {
  params: PetListParams;
  onChange: (changes: Partial<PetListParams>) => void;
};

// Ages are whole years. A short list keeps the select usable on phones; a
// value from a hand-edited URL that isn't listed is added so it still shows.
const AGE_CHOICES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20];

const withCurrent = (choices: number[], current?: number): number[] =>
  current === undefined || choices.includes(current)
    ? choices
    : [...choices, current].sort((a, b) => a - b);

const toAge = (value: string): number | undefined =>
  value === '' ? undefined : Number(value);

/**
 * The filters behind "More filters": profile facts adopters care about.
 * Each change applies at once (and goes back to page 1, like every filter).
 */
const PetMoreFilters = ({ params, onChange }: FiltersProps) => {
  const { t } = useTranslation('pets');
  const id = useId();
  const { sex, goodWith, ageMin, ageMax, aloneTime } = params;

  // Each bound only offers values that keep the range valid.
  const minChoices = withCurrent(
    AGE_CHOICES.filter(
      (age) => age > 0 && (ageMax === undefined || age <= ageMax),
    ),
    ageMin,
  );
  const maxChoices = withCurrent(
    AGE_CHOICES.filter((age) => ageMin === undefined || age >= ageMin),
    ageMax,
  );

  const toggleGoodWith = (target: string, checked: boolean) =>
    onChange({
      goodWith: normalizeGoodWith(
        checked
          ? [...goodWith, target]
          : goodWith.filter((other) => other !== target),
      ),
    });

  return (
    <div className="grid gap-x-4 gap-y-5 sm:grid-cols-2 lg:grid-cols-4">
      <fieldset aria-describedby={`${id}-good-with-hint`} className="space-y-2">
        <legend className="text-sm font-medium">{t('filters.goodWith')}</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {PET_COMPATIBILITY_TARGETS.map((target) => (
            <label key={target} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={goodWith.includes(target)}
                onChange={(event) =>
                  toggleGoodWith(target, event.target.checked)
                }
                className="size-4 accent-primary"
              />
              {t(`lifestyle.${target}`)}
            </label>
          ))}
        </div>
        <p
          id={`${id}-good-with-hint`}
          className="text-xs text-muted-foreground"
        >
          {t('filters.goodWithHint')}
        </p>
      </fieldset>

      <div className="space-y-2">
        <Label htmlFor={`${id}-sex`}>{t('filters.sex')}</Label>
        <NativeSelect
          id={`${id}-sex`}
          value={sex ?? ''}
          onChange={(event) =>
            onChange({
              sex: (event.target.value || undefined) as
                PetSexFilter | undefined,
            })
          }
        >
          <option value="">{t('filters.any')}</option>
          {PET_SEX_FILTERS.map((value) => (
            <option key={value} value={value}>
              {t(`sex.${value}`)}
            </option>
          ))}
        </NativeSelect>
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t('filters.age')}</legend>
        <div className="grid grid-cols-2 gap-2">
          <NativeSelect
            value={ageMin?.toString() ?? ''}
            onChange={(event) =>
              onChange({ ageMin: toAge(event.target.value) })
            }
            aria-label={t('filters.ageMin')}
          >
            <option value="">{t('filters.ageMinAny')}</option>
            {minChoices.map((age) => (
              <option key={age} value={age}>
                {t('filters.ageFrom', { count: age })}
              </option>
            ))}
          </NativeSelect>
          <NativeSelect
            value={ageMax?.toString() ?? ''}
            onChange={(event) =>
              onChange({ ageMax: toAge(event.target.value) })
            }
            aria-label={t('filters.ageMax')}
          >
            <option value="">{t('filters.ageMaxAny')}</option>
            {maxChoices.map((age) => (
              <option key={age} value={age}>
                {age === 0
                  ? t('filters.underOneYear')
                  : t('filters.ageTo', { count: age })}
              </option>
            ))}
          </NativeSelect>
        </div>
      </fieldset>

      <div className="space-y-2">
        <Label htmlFor={`${id}-alone`}>{t('filters.aloneTime')}</Label>
        <NativeSelect
          id={`${id}-alone`}
          value={aloneTime ?? ''}
          onChange={(event) =>
            onChange({
              aloneTime: (event.target.value || undefined) as
                PetAloneTimeKnown | undefined,
            })
          }
        >
          <option value="">{t('filters.any')}</option>
          {PET_ALONE_TIMES.map((value) => (
            <option key={value} value={value}>
              {t(`filters.aloneTimeOption.${value}`)}
            </option>
          ))}
        </NativeSelect>
      </div>
    </div>
  );
};

type ActiveFilterListProps<Params> = {
  filters: ActiveFilter<Params>[];
  onRemove: (filter: ActiveFilter<Params>) => void;
  onClearAll: () => void;
};

/**
 * The active filters as removable chips, so filters inside the closed
 * "More filters" panel stay visible. "Clear all" appears for two or more.
 * Used by the public list and "My pets" (`Params` is that page's URL state).
 */
const ActiveFilterList = <Params,>({
  filters,
  onRemove,
  onClearAll,
}: ActiveFilterListProps<Params>) => {
  const { t } = useTranslation('pets');

  if (filters.length === 0) {
    return null;
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <h2 className="text-sm font-medium text-muted-foreground">
        {t('filters.active')}
      </h2>
      <ul className="contents">
        {filters.map((filter) => {
          const label = t(filter.label.key, filter.label.options);

          return (
            <li key={filter.id}>
              <Button
                variant="outline"
                size="sm"
                className="rounded-full"
                onClick={() => onRemove(filter)}
                aria-label={t('filters.remove', { filter: label })}
              >
                {label}
                <X aria-hidden="true" />
              </Button>
            </li>
          );
        })}
      </ul>
      {filters.length > 1 && (
        <Button variant="link" size="sm" onClick={onClearAll}>
          {t('filters.clearAll')}
        </Button>
      )}
    </div>
  );
};

export { ActiveFilterList, PetMoreFilters };
