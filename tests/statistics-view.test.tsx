import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { StatisticsView } from '../entrypoints/dashboard/StatisticsView';
import type { ReviewStatistics } from '../src/shared/review';

const stats = (overrides: Partial<ReviewStatistics> = {}): ReviewStatistics => ({
  dueNow: 4,
  forecast: Array.from({ length: 7 }, (_, index) => ({ day: index, count: index })),
  words: { new: 3, learning: 1, review: 6, relearning: 0 },
  clozes: { new: 2, learning: 0, review: 1, relearning: 1 },
  reviewsPerDay: Array.from({ length: 30 }, (_, index) => ({ day: index, count: 1 })),
  passRate: 0.75,
  reviewsInWindow: 40,
  streakDays: 5,
  retainedReviews: 40,
  trimmed: false,
  ...overrides,
});

beforeEach(() => fakeBrowser.reset());

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('StatisticsView', () => {
  it('groups learning metrics before the operational review limit', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValueOnce(stats())
      .mockResolvedValueOnce({ dailyNewLimit: 20 });
    render(<StatisticsView />);

    expect(await screen.findByRole('region', { name: 'Learning overview' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Review settings' })).toBeTruthy();
  });

  // The design forbids a bar being the only carrier of a count. The due
  // forecast already prints its seven pairs; this history printed none, and a
  // `title` tooltip is neither visible nor keyboard-reachable.
  it('prints every reviews-per-day count as visible text beside the bars', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValueOnce(stats())
      .mockResolvedValueOnce({ dailyNewLimit: 20 });
    render(<StatisticsView />);

    const counts = await screen.findByRole('list', { name: 'Reviews per day counts' });
    expect(within(counts).getAllByRole('listitem')).toHaveLength(30);
  });

  it('reports due load, state counts, pass rate, and streak', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValueOnce(stats())
      .mockResolvedValueOnce({ dailyNewLimit: 20 });
    render(<StatisticsView />);

    expect((await screen.findByLabelText('Due now')).textContent).toBe('4');
    expect(screen.getByLabelText('Pass rate').textContent).toBe('75%');
    expect(screen.getByLabelText('Current streak').textContent).toBe('5 days');
    expect(screen.getByLabelText('Words in review').textContent).toBe('6');
    expect(screen.getByLabelText('Clozes relearning').textContent).toBe('1');
  });

  it('reports a singular streak of one day', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValueOnce(stats({ streakDays: 1 }))
      .mockResolvedValueOnce({ dailyNewLimit: 20 });
    render(<StatisticsView />);

    expect((await screen.findByLabelText('Current streak')).textContent).toBe('1 day');
  });

  it('shows a dash for pass rate when the window holds no reviews', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValueOnce(stats({ passRate: null, reviewsInWindow: 0 }))
      .mockResolvedValueOnce({ dailyNewLimit: 20 });
    render(<StatisticsView />);

    expect((await screen.findByLabelText('Pass rate')).textContent).toBe('—');
  });

  it('warns that a trimmed log is not a lifetime total', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValueOnce(stats({ trimmed: true, retainedReviews: 10_000 }))
      .mockResolvedValueOnce({ dailyNewLimit: 20 });
    render(<StatisticsView />);

    expect(await screen.findByText(
      'The review log is at its cap, so older reviews are dropped as new ones arrive and this may not be a lifetime total.',
    )).toBeTruthy();
  });

  it('saves a valid daily new limit', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValueOnce(stats())
      .mockResolvedValueOnce({ dailyNewLimit: 20 })
      .mockResolvedValueOnce({ ok: true, settings: { dailyNewLimit: 8 } });
    const user = userEvent.setup();
    render(<StatisticsView />);

    const input = await screen.findByLabelText('Daily new-card limit');
    await user.clear(input);
    await user.type(input, '8');
    await user.click(screen.getByRole('button', { name: 'Save limit' }));

    expect(chrome.runtime.sendMessage).toHaveBeenLastCalledWith({
      type: 'update-review-settings', dailyNewLimit: 8,
    });
    expect((await screen.findByRole('status')).textContent)
      .toContain('Daily new-card limit saved.');
  });

  it('reports a rejected daily new limit', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValueOnce(stats())
      .mockResolvedValueOnce({ dailyNewLimit: 20 })
      .mockResolvedValueOnce({ ok: false, code: 'INVALID_SETTING' });
    const user = userEvent.setup();
    render(<StatisticsView />);

    const input = await screen.findByLabelText('Daily new-card limit');
    await user.clear(input);
    await user.type(input, '900');
    await user.click(screen.getByRole('button', { name: 'Save limit' }));

    expect((await screen.findByRole('alert')).textContent)
      .toContain('Enter a whole number between 0 and 500.');
  });

  it('reports malformed statistics instead of crashing when review-stats resolves to an array', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce({ dailyNewLimit: 20 });
    render(<StatisticsView />);

    expect((await screen.findByRole('alert')).textContent)
      .toContain('Could not load study statistics.');
  });

  it('reports malformed statistics instead of crashing when review-stats resolves to a partial object', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValueOnce({ forecast: [] })
      .mockResolvedValueOnce({ dailyNewLimit: 20 });
    render(<StatisticsView />);

    expect((await screen.findByRole('alert')).textContent)
      .toContain('Could not load study statistics.');
  });

  it('rejects statistics whose state counts are missing their numeric fields', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValueOnce({ ...stats(), words: {}, clozes: {} })
      .mockResolvedValueOnce({ dailyNewLimit: 20 });
    render(<StatisticsView />);

    expect((await screen.findByRole('alert')).textContent)
      .toContain('Could not load study statistics.');
    expect(screen.queryByLabelText('Due now')).toBeNull();
  });

  it('rejects statistics whose day buckets are not day counts', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValueOnce({ ...stats(), reviewsPerDay: [{ day: 1 }] })
      .mockResolvedValueOnce({ dailyNewLimit: 20 });
    render(<StatisticsView />);

    expect((await screen.findByRole('alert')).textContent)
      .toContain('Could not load study statistics.');
  });

  it('plots one bar per day of the thirty-day review window', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValueOnce(stats({
        reviewsPerDay: Array.from({ length: 30 }, (_, index) => ({
          day: Date.UTC(2026, 5, 30) + index * 86_400_000,
          count: index === 29 ? 4 : 0,
        })),
      }))
      .mockResolvedValueOnce({ dailyNewLimit: 20 });
    render(<StatisticsView />);

    const chart = await screen.findByLabelText('Reviews per day over the last 30 days');
    const days = within(chart).getAllByRole('listitem');
    expect(days).toHaveLength(30);

    const busiest = new Date(Date.UTC(2026, 5, 30) + 29 * 86_400_000).toLocaleDateString();
    expect(within(chart).getByLabelText(`${busiest}: 4`)).toBeTruthy();
    expect((days[29].firstElementChild as HTMLElement).style.height).toBe('100%');
    expect((days[0].firstElementChild as HTMLElement).style.height).toBe('0%');
  });

  it('rejects a blank daily new limit without sending an update', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValueOnce(stats())
      .mockResolvedValueOnce({ dailyNewLimit: 20 });
    const user = userEvent.setup();
    render(<StatisticsView />);

    const input = await screen.findByLabelText('Daily new-card limit');
    await user.clear(input);
    await user.click(screen.getByRole('button', { name: 'Save limit' }));

    expect((await screen.findByRole('alert')).textContent)
      .toContain('Enter a whole number between 0 and 500.');
    expect(
      (chrome.runtime.sendMessage as ReturnType<typeof vi.fn>).mock.calls
        .some(([message]) => (message as { type: string }).type === 'update-review-settings'),
    ).toBe(false);
  });
});
