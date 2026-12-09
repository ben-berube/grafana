import { useAlertRulesNav } from './useAlertRulesNav';

/**
 * Returns the navigation settings for the Deleted Rules page.
 * The deleted rules page appears as a tab under Alert rules.
 */
export function useDeletedRulesNav() {
  return useAlertRulesNav();
}
