import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  SEARCH_DEBOUNCE_MS,
  useDebouncedSearchInput,
} from './use-debounced-search-input';

// `urlSearch` stands in for the page's URL: tests change it with `rerender`,
// as the router does after a commit or a navigation.
const setup = (initialUrlSearch: string) => {
  const onCommit = vi.fn();
  const hook = renderHook(
    ({ urlSearch }) => useDebouncedSearchInput(urlSearch, onCommit),
    { initialProps: { urlSearch: initialUrlSearch } },
  );
  const type = (value: string) => act(() => hook.result.current[1](value));
  const input = () => hook.result.current[0];

  return { ...hook, onCommit, type, input };
};

describe('useDebouncedSearchInput', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('starts with the URL value and commits nothing on its own', () => {
    const { input, onCommit } = setup('luna');

    act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS));

    expect(input()).toBe('luna');
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('commits the trimmed text once typing pauses', () => {
    const { type, input, onCommit } = setup('');

    type('m');
    act(() => vi.advanceTimersByTime(200));
    type('  mil ');
    act(() => vi.advanceTimersByTime(200));

    expect(input()).toBe('  mil ');
    expect(onCommit).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(100));

    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith('mil');
  });

  it('shows a search changed in the URL from outside, without committing the old text', () => {
    const { rerender, input, onCommit } = setup('zzz');

    // E.g. a link to the same list without a search.
    rerender({ urlSearch: '' });

    expect(input()).toBe('');

    act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS));

    expect(onCommit).not.toHaveBeenCalled();

    rerender({ urlSearch: 'bello' });

    expect(input()).toBe('bello');
  });

  it('follows a quick second URL change, e.g. Back right after a link', () => {
    const { rerender, input, onCommit } = setup('zzz');

    rerender({ urlSearch: '' });
    rerender({ urlSearch: 'zzz' });

    expect(input()).toBe('zzz');

    act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS));

    expect(input()).toBe('zzz');
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('keeps text typed while its own commit was on the way to the URL', () => {
    const { rerender, type, input, onCommit } = setup('');

    type('ab');
    act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS));
    expect(onCommit).toHaveBeenLastCalledWith('ab');

    // The router applies the URL change later than the next keystroke.
    type('abc');
    rerender({ urlSearch: 'ab' });

    expect(input()).toBe('abc');

    act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS));

    expect(onCommit).toHaveBeenLastCalledWith('abc');
  });
});
