import { renderHook } from '@testing-library/react';

import { config } from '@grafana/runtime';
import { contextSrv } from 'app/core/services/context_srv';
import { useSelector } from 'app/types/store';

import { getAlertRulesNavId, useAlertRulesNav } from './useAlertRulesNav';

const alertRulesItem = {
  id: 'alert-rules',
  text: 'Alert rules',
  url: '/alerting/list',
};

jest.mock('react-router-dom-v5-compat', () => ({
  useLocation: jest.fn(() => ({ pathname: '/alerting/list' })),
}));

jest.mock('app/types/store', () => ({
  useSelector: jest.fn(),
}));

jest.mock('app/core/services/context_srv', () => ({
  contextSrv: {
    hasRole: jest.fn(),
    isGrafanaAdmin: false,
  },
}));

const mockUseSelector = jest.mocked(useSelector);
const mockHasRole = contextSrv.hasRole as jest.Mock;

describe('useAlertRulesNav', () => {
  const originalFeatureToggles = config.featureToggles;

  beforeEach(() => {
    jest.clearAllMocks();
    contextSrv.isGrafanaAdmin = false;
    mockHasRole.mockReturnValue(false);
    config.featureToggles = { ...originalFeatureToggles };
    mockUseSelector.mockImplementation((selector) =>
      selector({
        navIndex: {
          'alert-rules': alertRulesItem,
        },
      } as never)
    );
  });

  afterEach(() => {
    config.featureToggles = originalFeatureToggles;
  });

  it('returns the alert rules nav id', () => {
    expect(getAlertRulesNavId()).toBe('alert-rules');
    const { result } = renderHook(() => useAlertRulesNav());
    expect(result.current.navId).toBe('alert-rules');
  });

  it('hides the tabs bar when recently deleted is not available', () => {
    const { result } = renderHook(() => useAlertRulesNav());

    // eslint-disable-next-line testing-library/no-node-access
    expect(result.current.pageNav?.children).toBeUndefined();
  });

  it('adds the recently deleted tab for an admin when recovery is enabled', () => {
    mockHasRole.mockImplementation((role: string) => role === 'Admin');
    config.featureToggles = {
      ...originalFeatureToggles,
      alertingRuleRecoverDeleted: true,
      alertRuleRestore: true,
    };

    const { result } = renderHook(() => useAlertRulesNav());

    // eslint-disable-next-line testing-library/no-node-access
    const tabs = result.current.pageNav?.children;
    expect(tabs).toHaveLength(2);
    expect(tabs?.[0].id).toBe('alert-rules-list');
    expect(tabs?.[1].id).toBe('alert-rules-recently-deleted');
    expect(tabs?.[1].url).toBe('/alerting/recently-deleted');
  });

  it('still returns the alert rules nav id when the nav item is missing', () => {
    mockUseSelector.mockImplementation((selector) => selector({ navIndex: {} } as never));

    const { result } = renderHook(() => useAlertRulesNav());

    expect(result.current.navId).toBe('alert-rules');
    expect(result.current.pageNav).toBeUndefined();
  });
});
