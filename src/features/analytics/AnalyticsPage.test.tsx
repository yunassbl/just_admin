import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { vi } from 'vitest';
import { PublicApiClient } from '../../api/client';
import type {
  DataResponse,
  ItemAnalyticsData,
  SessionUser,
} from '../../api/contracts';
import { AppRoutes } from '../../app/AppRoutes';
import { createSessionStore } from '../../auth/session';
import { analyticsLabels as a } from '../../config/analyticsLabels';
import { labels as l } from '../../config/labels';
import { createTestRouter, TestRouter } from '../../test/TestRouter';

const user: SessionUser = {
  id: 1,
  email: 'example@example.com',
  name: '관리자',
  role: 'super',
  status: 'active',
  mustChangePassword: false,
  lastLoginAt: null,
};

function client() {
  const api = new PublicApiClient({
    baseUrl: '/backend',
    session: createSessionStore(),
  });
  return { api, get: vi.spyOn(api, 'get') };
}

function items(count: number): DataResponse<ItemAnalyticsData> {
  return {
    data: {
      kpis: { created: count, active: count, amountTotal: 0, overLimit: 0 },
      trend: [{ bucket: '2026-10-01', count }],
      byStatus: [{ status: 'active', count }],
      byCategory: [],
      nearLimit: [],
    },
  };
}

test('keeps the current buckets visible while the URL range loads, then updates the plot and table together', async () => {
  const { api, get } = client();
  const request = Promise.withResolvers<DataResponse<ItemAnalyticsData>>();
  get.mockResolvedValueOnce(items(4)).mockReturnValueOnce(request.promise);
  const router = createTestRouter(['/analytics/items?range=unknown']);
  render(
    <TestRouter router={router}>
      <AppRoutes api={api} user={user} />
    </TestRouter>
  );
  expect(
    (screen.getByRole('radio', { name: '90일' }) as HTMLInputElement).checked
  ).toBe(true);
  const trend = await screen.findByRole('region', { name: a.items.trend });
  fireEvent.click(within(trend).getByRole('button', { name: '표로 보기' }));
  const rows = () =>
    within(within(trend).getByRole('table')).getAllByRole('row');
  expect(rows()[1].textContent).toContain('시작 주');
  expect(within(rows()[1]).getByRole('cell', { name: '4건' })).toBeTruthy();
  fireEvent.click(screen.getByRole('radio', { name: '30일' }));
  expect(router.state.location.search).toBe('?range=30d');
  expect(get.mock.calls).toEqual([
    ['/analytics/items?range=90d'],
    ['/analytics/items?range=30d'],
  ]);
  expect(trend.closest('[aria-busy]')?.getAttribute('aria-busy')).toBe('true');
  expect(rows()[1].textContent).toContain('시작 주');
  expect(within(rows()[1]).getByRole('cell', { name: '4건' })).toBeTruthy();
  await act(async () => request.resolve(items(2)));
  expect(trend.closest('[aria-busy]')?.getAttribute('aria-busy')).toBe('false');
  expect(rows()[1].textContent).not.toContain('시작 주');
  expect(within(rows()[1]).getByRole('cell', { name: '2건' })).toBeTruthy();
});

test('the audit overview follows the list permission before reading any data', () => {
  const { api, get } = client();
  render(
    <TestRouter initialEntries={['/analytics/audit-logs?range=7d']}>
      <AppRoutes api={api} user={{ ...user, role: 'manager' }} />
    </TestRouter>
  );
  expect(screen.getByText(l.forbidden)).toBeTruthy();
  expect(get).not.toHaveBeenCalled();
});
