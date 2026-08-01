import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import type {
  CardStateCounts,
  DayCount,
  ReviewSettings,
  ReviewSettingsResult,
  ReviewStatistics,
} from '../../src/shared/review';

const stateOrder: Array<keyof CardStateCounts> = ['new', 'learning', 'review', 'relearning'];
const stateLabels: Record<keyof CardStateCounts, string> = {
  new: 'new',
  learning: 'learning',
  review: 'in review',
  relearning: 'relearning',
};

function Metric({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="metric">
      <dt>{label}</dt>
      <dd aria-label={label}>{children}</dd>
    </div>
  );
}

function isDayCounts(value: unknown): value is DayCount[] {
  return Array.isArray(value) && value.every((day) =>
    typeof day === 'object' && day !== null
    && typeof (day as DayCount).day === 'number'
    && typeof (day as DayCount).count === 'number');
}

function isCardStateCounts(value: unknown): value is CardStateCounts {
  if (typeof value !== 'object' || value === null) return false;
  const counts = value as Record<string, unknown>;
  return stateOrder.every((state) => typeof counts[state] === 'number');
}

// The predicate has to establish every field the view reads, not just the
// top-level shape: this is the only barrier between a malformed response and
// arithmetic on `undefined`.
function isReviewStatistics(value: unknown): value is ReviewStatistics {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const candidate = value as ReviewStatistics;
  const numericKeys: Array<keyof ReviewStatistics> = [
    'dueNow', 'reviewsInWindow', 'streakDays', 'retainedReviews',
  ];
  return isDayCounts(candidate.forecast)
    && isDayCounts(candidate.reviewsPerDay)
    && isCardStateCounts(candidate.words)
    && isCardStateCounts(candidate.clozes)
    && numericKeys.every((key) => typeof candidate[key] === 'number')
    && typeof candidate.trimmed === 'boolean'
    && (candidate.passRate === null || typeof candidate.passRate === 'number');
}

function ReviewsPerDay({ days }: { days: DayCount[] }) {
  const busiest = days.reduce((most, day) => Math.max(most, day.count), 0);
  return (
    <>
      <ul className="review-days" aria-label="Reviews per day over the last 30 days">
        {days.map((day) => {
          const date = new Date(day.day).toLocaleDateString();
          return (
            <li key={day.day} aria-label={`${date}: ${day.count}`} title={`${date}: ${day.count}`}>
              <span
                className="review-day-bar"
                style={{ height: busiest === 0 ? 0 : `${(day.count / busiest) * 100}%` }}
              />
            </li>
          );
        })}
      </ul>
      {/*
        A bar can never be the only carrier of a count. The due forecast
        already prints its pairs as visible text; a `title` tooltip on the bars
        above is neither visible nor keyboard-reachable, so the same pairs are
        printed here. Same `days` prop, no extra request.
      */}
      <ul className="day-counts day-counts--inline" aria-label="Reviews per day counts">
        {days.map((day) => (
          <li key={day.day}>
            {new Date(day.day).toLocaleDateString()}: {day.count}
          </li>
        ))}
      </ul>
    </>
  );
}

function StateCounts({ title, counts }: { title: string; counts: CardStateCounts }) {
  return (
    <dl className="state-counts">
      {stateOrder.map((state) => (
        <div key={state}>
          <dt>{`${title} ${stateLabels[state]}`}</dt>
          <dd aria-label={`${title} ${stateLabels[state]}`}>{counts[state]}</dd>
        </div>
      ))}
    </dl>
  );
}

export function StatisticsView() {
  const [stats, setStats] = useState<ReviewStatistics | null>(null);
  const [limit, setLimit] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    void browser.runtime.sendMessage({ type: 'review-stats' })
      .then((result: unknown) => {
        if (isReviewStatistics(result)) setStats(result);
        else setError('Could not load study statistics.');
      })
      .catch(() => setError('Could not load study statistics.'));
    void browser.runtime.sendMessage({ type: 'review-settings' })
      .then((result: ReviewSettings) => setLimit(String(result.dailyNewLimit)))
      .catch(() => setError('Could not load review settings.'));
  }, []);

  const saveLimit = async () => {
    setError('');
    setNotice('');
    if (limit.trim() === '') {
      setError('Enter a whole number between 0 and 500.');
      return;
    }
    try {
      const result = await browser.runtime.sendMessage({
        type: 'update-review-settings', dailyNewLimit: Number(limit),
      }) as ReviewSettingsResult;
      if (!result.ok) {
        setError('Enter a whole number between 0 and 500.');
        return;
      }
      setLimit(String(result.settings.dailyNewLimit));
      setNotice('Daily new-card limit saved.');
    } catch {
      setError('Could not save the daily new-card limit.');
    }
  };

  return (
    <section className="statistics-view" aria-label="Statistics">
      {error && <p className="error" role="alert">{error}</p>}
      {notice && <p className="success" role="status">{notice}</p>}
      {stats && (
        <section className="statistics-overview" aria-label="Learning overview">
          <dl className="metrics">
            <Metric label="Due now">{stats.dueNow}</Metric>
            <Metric label="Due in the next 7 days">
              {stats.forecast.reduce((total, day) => total + day.count, 0)}
            </Metric>
            <Metric label="Pass rate">
              {stats.passRate === null ? '—' : `${Math.round(stats.passRate * 100)}%`}
            </Metric>
            <Metric label="Current streak">
              {stats.streakDays === 1 ? '1 day' : `${stats.streakDays} days`}
            </Metric>
            <Metric label="Reviews in the last 30 days">{stats.reviewsInWindow}</Metric>
            <Metric label="Retained review records">{stats.retainedReviews}</Metric>
          </dl>
          {stats.trimmed && (
            <p>The review log is at its cap, so older reviews are dropped as new ones arrive and this may not be a lifetime total.</p>
          )}
          <h3>Cards by state</h3>
          <div className="state-groups">
            <div className="state-group">
              <h4>Words</h4>
              <StateCounts title="Words" counts={stats.words} />
            </div>
            <div className="state-group">
              <h4>Clozes</h4>
              <StateCounts title="Clozes" counts={stats.clozes} />
            </div>
          </div>
          <div className="chart-panel">
            <h3>Due forecast</h3>
            <ul className="day-counts">
              {stats.forecast.map((day) => (
                <li key={day.day}>
                  {new Date(day.day).toLocaleDateString()}: {day.count}
                </li>
              ))}
            </ul>
          </div>
          <div className="chart-panel">
            <h3>Reviews per day</h3>
            <ReviewsPerDay days={stats.reviewsPerDay} />
          </div>
        </section>
      )}
      {/* An operational control, kept apart so it does not compete with the
          learning insight above it. */}
      <section className="review-settings-surface" aria-label="Review settings">
        <h3>Review settings</h3>
        <label>
          Daily new-card limit
          <input
            type="number"
            min={0}
            max={500}
            step={1}
            value={limit}
            onChange={(event) => setLimit(event.target.value)}
          />
        </label>
        <button type="button" onClick={() => void saveLimit()}>Save limit</button>
      </section>
    </section>
  );
}
