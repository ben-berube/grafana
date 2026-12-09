import { isEqual } from 'lodash';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSet } from 'react-use';

import { Trans, t } from '@grafana/i18n';
import { config } from '@grafana/runtime';
import { Alert, Button, LoadingPlaceholder, Stack } from '@grafana/ui';
import {
  NotificationPoliciesFilter,
  useNotificationPoliciesFilters,
} from 'app/features/alerting/unified/components/notification-policies/Filters';
import { PoliciesTree } from 'app/features/alerting/unified/components/notification-policies/PoliciesTree';
import { CreateModal } from 'app/features/alerting/unified/components/notification-policies/components/Modals';
import {
  useCreatePolicyAction,
  useListNotificationPolicyRoutes,
} from 'app/features/alerting/unified/components/notification-policies/useNotificationPolicyRoute';
import { AlertGroupAction } from 'app/features/alerting/unified/hooks/abilities/types';
import { useRouteGroupsMatcher } from 'app/features/alerting/unified/useRouteGroupsMatcher';
import { type ObjectMatcher } from 'app/plugins/datasource/alertmanager/types';

import { alertmanagerApi } from './api/alertmanagerApi';
import { AlertmanagerPageWrapper } from './components/AlertingPageWrapper';
import { GrafanaAlertmanagerWarning } from './components/GrafanaAlertmanagerWarning';
import { InhibitionRulesAlert } from './components/InhibitionRulesAlert';
import { Spacer } from './components/Spacer';
import {
  trackNotificationPoliciesFilterContactPoint,
  trackNotificationPoliciesFilterMatchers,
  trackNotificationPoliciesFilterPolicyTree,
  trackNotificationPoliciesToggledAll,
} from './components/notification-policies/notificationPolicyAnalytics';
import { useAlertGroupAbility } from './hooks/abilities/alertmanager/useAlertGroupAbility';
import { useNotificationPoliciesNav } from './navigation/useNotificationConfigNav';
import { useAlertmanager } from './state/AlertmanagerContext';
import { ROOT_ROUTE_NAME } from './utils/k8s/constants';
import { stringifyErrorLike } from './utils/misc';
import { withPageErrorBoundary } from './withPageErrorBoundary';

const NotificationPoliciesTabs = () => {
  const { selectedAlertmanager = '' } = useAlertmanager();

  return (
    <>
      <GrafanaAlertmanagerWarning currentAlertmanager={selectedAlertmanager} />
      <InhibitionRulesAlert alertmanagerSourceName={selectedAlertmanager} />
      <PolicyTreeTab />
    </>
  );
};

/**
 * Unified policy tree view that handles both single and multiple policy trees.
 * Owns the single Web Worker instance and alert groups query shared by all PoliciesTree children.
 *
 * When the `alertingMultiplePolicies` feature toggle is enabled (Grafana AM only),
 * lists all policy trees with create/filter/expand controls.
 * Otherwise, renders a single default policy tree.
 */
function PolicyTreeTab() {
  const { selectedAlertmanager = '', isGrafanaAlertmanager } = useAlertmanager();
  const { granted: canSeeAlertGroups } = useAlertGroupAbility(AlertGroupAction.View);

  // Single worker + alert groups query shared by all PoliciesTree instances
  const { getRouteGroupsMap } = useRouteGroupsMatcher();
  const { currentData: alertGroups, refetch: refetchAlertGroups } = alertmanagerApi.useGetAlertmanagerAlertGroupsQuery(
    { amSourceName: selectedAlertmanager },
    { skip: !canSeeAlertGroups || !selectedAlertmanager }
  );

  const useMultiplePolicies = isGrafanaAlertmanager && config.featureToggles.alertingMultiplePolicies;

  const {
    currentData: allPolicies,
    isLoading,
    error: fetchPoliciesError,
  } = useListNotificationPolicyRoutes({ skip: !useMultiplePolicies });

  const {
    isCreateModalOpen,
    openCreateModal,
    closeCreateModal,
    createPoliciesSupported,
    createPoliciesAllowed,
    createTrigger,
    existingPolicyNames,
  } = useCreatePolicyAction(allPolicies);

  const { selectedPolicyTreeNames } = useNotificationPoliciesFilters();

  const [contactPointFilter, setContactPointFilter] = useState<string | undefined>();
  const [labelMatchersFilter, setLabelMatchersFilter] = useState<ObjectMatcher[]>([]);

  const prevLabelMatchersRef = useRef<ObjectMatcher[]>([]);
  const prevContactPointRef = useRef<string | undefined>(undefined);

  /**
   * Expand / collapse state
   * `defaultExpanded` is the baseline; `expandedOverrides` holds route IDs (hash-based) that are
   * toggled opposite to the baseline. Individual toggle receives the route's hash-based id from Policy.
   * "Expand all" / "Collapse all" flip the baseline and clear overrides.
   */
  const [expandedOverrides, { toggle: handleTogglePolicyExpanded, clear }] = useSet<string>(new Set());
  const [manualDefaultExpanded, setManualDefaultExpanded] = useState<boolean | undefined>(undefined);

  // Resets the expand/collapse state back to auto-expand mode
  const resetExpandState = useCallback(() => {
    setManualDefaultExpanded(undefined);
    clear();
  }, [clear]);

  const handleChangeContactPoint = useCallback(
    (value: string | undefined) => {
      if (prevContactPointRef.current === value) {
        return;
      }
      prevContactPointRef.current = value;
      if (value) {
        trackNotificationPoliciesFilterContactPoint();
      }
      setContactPointFilter(value);
      resetExpandState();
    },
    [resetExpandState]
  );

  const handleChangeLabelMatchers = useCallback(
    (value: ObjectMatcher[]) => {
      if (isEqual(prevLabelMatchersRef.current, value)) {
        return;
      }
      prevLabelMatchersRef.current = value;
      if (value.length > 0) {
        trackNotificationPoliciesFilterMatchers();
      }
      setLabelMatchersFilter(value);
      resetExpandState();
    },
    [resetExpandState]
  );

  // Reset expand state when the policy-tree selector filter changes
  useEffect(() => {
    if (selectedPolicyTreeNames.length > 0) {
      trackNotificationPoliciesFilterPolicyTree({ selectedCount: selectedPolicyTreeNames.length });
    }
    resetExpandState();
  }, [selectedPolicyTreeNames, resetExpandState]);

  const sortedPolicies = useMemo(() => sortPoliciesDefaultFirst(allPolicies), [allPolicies]);

  // Filter to only selected trees (or all if no selection)
  const visiblePolicies = useMemo(() => {
    if (selectedPolicyTreeNames.length === 0) {
      return sortedPolicies;
    }
    return sortedPolicies.filter((policy) => {
      const name = policy.name ?? ROOT_ROUTE_NAME;
      return selectedPolicyTreeNames.includes(name);
    });
  }, [sortedPolicies, selectedPolicyTreeNames]);

  const hasActiveFilters = Boolean(contactPointFilter) || labelMatchersFilter.length > 0;
  // Auto-expand when there is only one visible tree or filters are active; collapse when there are multiple trees
  const defaultExpanded = manualDefaultExpanded ?? (visiblePolicies.length === 1 || hasActiveFilters);
  // All expanded when: default=expanded with no individual collapses,
  // OR default=collapsed but every visible policy root has been individually toggled open.
  const isAllExpanded = defaultExpanded
    ? expandedOverrides.size === 0
    : expandedOverrides.size === visiblePolicies.length;

  const toggleAllExpanded = useCallback(() => {
    trackNotificationPoliciesToggledAll({
      action: isAllExpanded ? 'collapse' : 'expand',
      visiblePoliciesCount: visiblePolicies.length,
    });
    setManualDefaultExpanded(!isAllExpanded);
    clear();
  }, [isAllExpanded, clear, visiblePolicies]);

  // Single-tree mode: show filters but no collapse/expand or create button
  if (!useMultiplePolicies) {
    return (
      <Stack direction="column" gap={2}>
        <NotificationPoliciesFilter
          onChangeMatchers={handleChangeLabelMatchers}
          onChangeReceiver={handleChangeContactPoint}
        />
        <PoliciesTree
          contactPointFilter={contactPointFilter}
          labelMatchersFilter={labelMatchersFilter}
          alertGroups={alertGroups}
          refetchAlertGroups={refetchAlertGroups}
          getRouteGroupsMap={getRouteGroupsMap}
        />
      </Stack>
    );
  }

  if (isLoading) {
    return <LoadingPlaceholder text={t('alerting.policies-list.text-loading', 'Loading....')} />;
  }

  if (fetchPoliciesError) {
    return (
      <Alert title={t('alerting.policies-list.fetch.error', 'Failed to fetch policies')}>
        {stringifyErrorLike(fetchPoliciesError)}
      </Alert>
    );
  }

  return (
    <>
      <Stack direction="column" gap={2}>
        {/* Filter bar row */}
        <Stack direction="row" alignItems="flex-end" gap={1} wrap="wrap">
          <NotificationPoliciesFilter
            onChangeMatchers={handleChangeLabelMatchers}
            onChangeReceiver={handleChangeContactPoint}
          />
          <Button
            icon={isAllExpanded ? 'table-collapse-all' : 'table-expand-all'}
            onClick={toggleAllExpanded}
            variant="secondary"
            aria-label={
              isAllExpanded
                ? t('alerting.multiple-policies-view.collapse-all', 'Collapse all')
                : t('alerting.multiple-policies-view.expand-all', 'Expand all')
            }
          >
            {isAllExpanded ? (
              <Trans i18nKey="alerting.multiple-policies-view.collapse-all">Collapse all</Trans>
            ) : (
              <Trans i18nKey="alerting.multiple-policies-view.expand-all">Expand all</Trans>
            )}
          </Button>
          <Spacer />
          {createPoliciesSupported && (
            <Button
              data-testid="create-policy-button"
              icon="plus"
              aria-label={t('alerting.policies-list.create.aria-label', 'add policy')}
              variant="primary"
              disabled={!createPoliciesAllowed}
              onClick={openCreateModal}
            >
              <Trans i18nKey="alerting.policies-list.create.text">New notification policy</Trans>
            </Button>
          )}
        </Stack>

        <Stack direction="column" gap={0} alignItems="stretch">
          {visiblePolicies.map((policy) => (
            <PoliciesTree
              key={policy.name ?? ROOT_ROUTE_NAME}
              routeName={policy.name}
              contactPointFilter={contactPointFilter}
              labelMatchersFilter={labelMatchersFilter}
              defaultExpanded={defaultExpanded}
              expandedOverrides={expandedOverrides}
              onTogglePolicyExpanded={handleTogglePolicyExpanded}
              alertGroups={alertGroups}
              refetchAlertGroups={refetchAlertGroups}
              getRouteGroupsMap={getRouteGroupsMap}
            />
          ))}
        </Stack>
      </Stack>
      <CreateModal
        existingPolicyNames={existingPolicyNames}
        isOpen={isCreateModalOpen}
        onConfirm={(route) => createTrigger.execute(route)}
        onDismiss={closeCreateModal}
      />
    </>
  );
}

/**
 * Sort policies so that the default policy (ROOT_ROUTE_NAME or unnamed) comes first
 */
function sortPoliciesDefaultFirst<T extends { name?: string }>(policies: T[] | undefined): T[] {
  if (!policies) {
    return [];
  }
  return [...policies].sort((a, b) => {
    const aIsDefault = a.name === ROOT_ROUTE_NAME || !a.name;
    const bIsDefault = b.name === ROOT_ROUTE_NAME || !b.name;
    if (aIsDefault && !bIsDefault) {
      return -1;
    }
    if (!aIsDefault && bIsDefault) {
      return 1;
    }
    return 0;
  });
}

function NotificationPoliciesPage() {
  const { navId, pageNav } = useNotificationPoliciesNav();

  return (
    <AlertmanagerPageWrapper navId={navId} pageNav={pageNav} accessType="notification">
      <NotificationPoliciesTabs />
    </AlertmanagerPageWrapper>
  );
}

export default withPageErrorBoundary(NotificationPoliciesPage);
