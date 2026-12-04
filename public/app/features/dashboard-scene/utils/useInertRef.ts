import { type RefCallback, useCallback } from 'react';

/**
 * Returns a ref that sets or clears the `inert` attribute on the element.
 * React 18 does not know the `inert` prop, and React 19 treats `inert=""` as false,
 * so neither prop form works on both runtimes.
 */
export function useInertRef<T extends HTMLElement>(inert: boolean): RefCallback<T> {
  return useCallback(
    (element: T | null) => {
      element?.toggleAttribute('inert', inert);
    },
    [inert]
  );
}
