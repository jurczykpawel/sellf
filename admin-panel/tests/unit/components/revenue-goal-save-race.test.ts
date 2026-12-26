// @vitest-environment happy-dom
/**
 * A goal read that started before a save must not put the old goal back after the save.
 * @see src/components/dashboard/RevenueGoal.tsx
 */
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import RevenueGoal from '@/components/dashboard/RevenueGoal';

const { read, save, realtime } = vi.hoisted(() => ({
  read: vi.fn(), save: vi.fn(), realtime: { addRefreshListener: vi.fn(), removeRefreshListener: vi.fn() },
}));
vi.mock('@/lib/api/dashboard-reads', () => ({ readDashboard: read }));
vi.mock('@/lib/actions/analytics', () => ({ setRevenueGoal: save }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock('next-intl', () => ({ useLocale: () => 'en', useTranslations: () => (key: string) => key }));
vi.mock('@/contexts/RealtimeContext', () => ({ useRealtime: () => realtime }));
vi.mock('@/contexts/UserPreferencesContext', () => ({ useUserPreferences: () => ({ hideValues: false, currencyViewMode: 'grouped', displayCurrency: null }) }));
vi.mock('@/hooks/useCurrencyConversion', () => ({ useCurrencyConversion: () => ({ convertToSingleCurrency: vi.fn() }) }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

const goal = (amount: number) => ({ amount, startDate: '2026-12-01T00:00:00Z', currency: 'USD' });
const stats = { totalRevenue: { USD: 100000 }, todayRevenue: {}, todayOrders: 0, lastOrderAt: null };

it('keeps a goal just saved when an earlier refresh answers later with the old goal', async () => {
  let storedGoal = goal(1000000);
  let finishStale: (value: unknown) => void = () => {};
  let holdNextGoalRead = false;
  read.mockImplementation((name: string) => {
    if (name !== 'goal') return Promise.resolve(stats);
    if (holdNextGoalRead) { holdNextGoalRead = false; return new Promise(resolve => { finishStale = resolve; }); }
    return Promise.resolve(storedGoal);
  });
  save.mockImplementation(async (amount: number) => { storedGoal = goal(amount); return { success: true }; });
  const { container } = render(createElement(RevenueGoal));
  await act(async () => {});
  expect(container.textContent).toContain('$10,000');

  // A realtime refresh starts reading the goal and is slow to answer.
  holdNextGoalRead = true;
  const refresh = realtime.addRefreshListener.mock.calls[0][0] as () => void;
  await act(async () => { refresh(); });

  fireEvent.click(screen.getByText('setGoal'));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '20000' } });
  await act(async () => { fireEvent.click(screen.getByText('save')); });
  expect(container.textContent).toContain('$20,000');

  await act(async () => { finishStale(goal(1000000)); });
  expect(container.textContent).toContain('$20,000');
});

const notify = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { error: notify } }));

it.each(['save', 'reset'])('reports failed goal %s and keeps the draft', async action => {
  read.mockImplementation(async name => name === 'goal' ? goal(100000) : stats);
  save.mockResolvedValue({ success: false });
  render(createElement(RevenueGoal));
  fireEvent.click(await screen.findByText('setGoal'));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '5000' } });
  await act(async () => { fireEvent.click(screen.getByText(action)); });
  expect(notify).toHaveBeenCalledWith('goalUpdateFailed');
  expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('5000');
});
