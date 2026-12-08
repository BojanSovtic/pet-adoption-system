import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { X } from 'lucide-react';

import { Button } from '@/components/ui/button';

import { usePetsById } from '../hooks/use-pets-by-id';
import {
  PET_SHORTLIST_MAX,
  usePetShortlistStore,
} from '../stores/pet-shortlist-store';
import { toCompareSearch } from '../utils/compare-params';

/**
 * The comparison shortlist, at the bottom of every page while it has pets.
 * The store holds only ids; names come from the pet detail queries.
 */
const PetShortlistTray = () => {
  const { t } = useTranslation('pets');
  const { pathname } = useLocation();
  const petIds = usePetShortlistStore((state) => state.petIds);
  const remove = usePetShortlistStore((state) => state.remove);
  const clear = usePetShortlistStore((state) => state.clear);
  const pets = usePetsById(petIds);

  // The comparison page shows its own list (from the URL).
  if (petIds.length === 0 || pathname === '/compare') {
    return null;
  }

  return (
    <section
      aria-label={t('compare.trayLabel')}
      className="sticky bottom-0 z-20 border-t bg-card shadow-raised"
    >
      <div className="page-container flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
        <p className="text-sm font-medium">
          {t('compare.count', {
            count: petIds.length,
            max: PET_SHORTLIST_MAX,
          })}
        </p>

        <ul className="flex min-w-0 flex-wrap gap-2">
          {petIds.map((id, index) => {
            const { data: pet, isError } = pets[index];
            const name = pet
              ? pet.name
              : t(isError ? 'compare.unavailable' : 'compare.loading');

            return (
              <li
                key={id}
                className="inline-flex max-w-full items-center gap-1 rounded-full border bg-background py-0.5 pl-3 pr-0.5 text-sm"
              >
                {pet ? (
                  <Link
                    to={`/pets/${id}`}
                    className="truncate font-medium hover:text-primary"
                  >
                    {name}
                  </Link>
                ) : (
                  <span className="truncate text-muted-foreground">{name}</span>
                )}
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7 rounded-full"
                  aria-label={t('compare.removeNamed', { name })}
                  onClick={() => remove(id)}
                >
                  <X aria-hidden="true" />
                </Button>
              </li>
            );
          })}
        </ul>

        <div className="ml-auto flex gap-2">
          <Button variant="ghost" size="sm" onClick={clear}>
            {t('compare.clear')}
          </Button>
          <Button asChild size="sm">
            <Link to={`/compare${toCompareSearch(petIds)}`}>
              {t('compare.open')}
            </Link>
          </Button>
        </div>

        {petIds.length >= PET_SHORTLIST_MAX && (
          <p className="w-full text-xs text-muted-foreground">
            {t('compare.fullHint', { max: PET_SHORTLIST_MAX })}
          </p>
        )}
      </div>
    </section>
  );
};

export { PetShortlistTray };
