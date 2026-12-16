import { useCallback } from 'react';

/**
 * Returns a ref callback that adds or removes the `inert` attribute on the element.
 *
 * There is no JSX value that works on both runtimes: React 18 does not know `inert` (only a string
 * value is rendered, and `true` warns), while React 19 treats it as a boolean, so `inert=""` is
 * dropped as false. Setting the attribute directly behaves the same on both.
 */
export function useInertRef<T extends HTMLElement = HTMLElement>(inert: boolean) {
  return useCallback(
    (node: T | null) => {
      node?.toggleAttribute('inert', inert);
    },
    [inert]
  );
}
