import { renderHook } from '@testing-library/react';

import { contextSrv } from 'app/core/services/context_srv';
import { AccessControlAction } from 'app/types/accessControl';
import { useSelector } from 'app/types/store';

import { getAlertActivityNavId, useAlertActivityNav, useAlertGroupsNav, useAlertsNav } from './useAlertActivityNav';

const alertActivityItem = {
  id: 'alert-activity',
  text: 'Alert activity',
  url: '/alerting/alerts',
};

jest.mock('react-router-dom-v5-compat', () => ({
  useLocation: jest.fn(() => ({ pathname: '/alerting/alerts' })),
}));

jest.mock('app/types/store', () => ({
  useSelector: jest.fn(),
}));

jest.mock('app/core/services/context_srv', () => ({
  contextSrv: {
    hasPermission: jest.fn(),
  },
}));

const mockUseSelector = jest.mocked(useSelector);
const mockHasPermission = contextSrv.hasPermission as jest.Mock;

function mockNavIndex(navIndex: Record<string, unknown>) {
  mockUseSelector.mockImplementation((selector) => selector({ navIndex } as never));
}

describe('useAlertActivityNav', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockNavIndex({ 'alert-activity': alertActivityItem });
  });

  it('should return navId alert-activity', () => {
    mockHasPermission.mockReturnValue(true);

    const { result } = renderHook(() => useAlertActivityNav());

    expect(result.current.navId).toBe('alert-activity');
  });

  it('should return pageNav with tabs when user has all permissions', () => {
    mockHasPermission.mockReturnValue(true);

    const { result } = renderHook(() => useAlertActivityNav());

    expect(result.current.pageNav).toBeDefined();
    // Note: children here refers to NavModelItem.children (tab items), not DOM children
    // eslint-disable-next-line testing-library/no-node-access
    expect(result.current.pageNav?.children).toHaveLength(2);
    // eslint-disable-next-line testing-library/no-node-access
    expect(result.current.pageNav?.children?.[0].id).toBe('alert-activity-alerts');
    // eslint-disable-next-line testing-library/no-node-access
    expect(result.current.pageNav?.children?.[1].id).toBe('alert-activity-notifications');
  });

  it('should filter tabs based on permissions - only alerts', () => {
    mockHasPermission.mockImplementation((action: AccessControlAction) => {
      return action === AccessControlAction.AlertingRuleRead;
    });

    const { result } = renderHook(() => useAlertActivityNav());

    // Single tab should not show tabs bar
    // eslint-disable-next-line testing-library/no-node-access
    expect(result.current.pageNav?.children).toBeUndefined();
  });

  it('should filter tabs based on permissions - only active notifications', () => {
    mockHasPermission.mockImplementation((action: AccessControlAction) => {
      return action === AccessControlAction.AlertingInstanceRead;
    });

    const { result } = renderHook(() => useAlertActivityNav());

    // Single tab should not show tabs bar
    // eslint-disable-next-line testing-library/no-node-access
    expect(result.current.pageNav?.children).toBeUndefined();
  });

  it('falls back to the standalone alerts nav id when alert activity is not in the nav index', () => {
    mockNavIndex({});

    const { result } = renderHook(() => useAlertActivityNav());

    expect(result.current.navId).toBe('alert-alerts');
    expect(result.current.pageNav).toBeUndefined();
  });
});

describe('getAlertActivityNavId', () => {
  it('returns the alert activity nav id', () => {
    expect(getAlertActivityNavId()).toBe('alert-activity');
  });
});

describe('consolidated navigation hooks', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockHasPermission.mockReturnValue(true);
    mockNavIndex({ 'alert-activity': alertActivityItem });
  });

  it('useAlertsNav should return alert-activity navId', () => {
    const { result } = renderHook(() => useAlertsNav());
    expect(result.current.navId).toBe('alert-activity');
  });

  it('useAlertGroupsNav should return alert-activity navId', () => {
    const { result } = renderHook(() => useAlertGroupsNav());
    expect(result.current.navId).toBe('alert-activity');
  });

  it('useAlertGroupsNav keeps the groups nav id when alert activity is unavailable', () => {
    mockNavIndex({});

    const { result } = renderHook(() => useAlertGroupsNav());

    expect(result.current.navId).toBe('groups');
  });
});
