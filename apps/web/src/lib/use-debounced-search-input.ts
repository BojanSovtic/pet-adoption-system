import { useEffect, useState } from 'react';

import { useDebouncedValue } from './use-debounced-value';

export const SEARCH_DEBOUNCE_MS = 300;

/**
 * The text of a list's search box, kept in step with the search in the URL.
 *
 * Typing updates the box at once; `onCommit` receives the trimmed text after
 * a pause, and the page writes it to the URL. When the URL's search changes
 * any other way (a link to the same list, Back, a removed chip), the box shows
 * the new value: the page stays mounted, so its state would otherwise keep
 * the old text above results that no longer match it.
 */
export const useDebouncedSearchInput = (
  urlSearch: string,
  onCommit: (search: string) => void,
): [string, (value: string) => void] => {
  const [input, setInput] = useState(urlSearch);
  const debouncedSearch = useDebouncedValue(input.trim(), SEARCH_DEBOUNCE_MS);

  // The URL value last rendered, and the value this hook last sent to the URL
  // and hasn't seen arrive yet. The router applies URL changes in a
  // transition, so keystrokes can come in before the commit arrives; it must
  // not replace them. Anything else is a change from outside.
  const [renderedUrlSearch, setRenderedUrlSearch] = useState(urlSearch);
  const [awaitedSearch, setAwaitedSearch] = useState<string | null>(null);

  // Adjusting state while rendering (instead of in an effect) avoids showing
  // one frame of the stale text.
  if (urlSearch !== renderedUrlSearch) {
    setRenderedUrlSearch(urlSearch);
    setAwaitedSearch(null);

    if (urlSearch !== awaitedSearch) {
      setInput(urlSearch);
    }
  }

  useEffect(() => {
    if (debouncedSearch !== urlSearch) {
      setAwaitedSearch(debouncedSearch);
      onCommit(debouncedSearch);
    }
    // Only react to the debounced text: a URL change must not commit the
    // text it has just replaced.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedSearch]);

  return [input, setInput];
};
