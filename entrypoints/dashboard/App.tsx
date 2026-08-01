import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { CollectionView } from './CollectionView';
import { ReviewView } from './ReviewView';
import { StatisticsView } from './StatisticsView';
import { SettingsView } from './SettingsView';

type DashboardTab = 'collection' | 'review' | 'statistics' | 'settings';

const tabs: Array<{ id: DashboardTab; label: string }> = [
  { id: 'collection', label: 'Collection' },
  { id: 'review', label: 'Review' },
  { id: 'statistics', label: 'Statistics' },
  { id: 'settings', label: 'Settings' },
];

type DueSummary = { dueCount: number; newAdmitted: number };

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

// Deliberately narrower than ReviewView's `isReviewQueue`: the header consumes
// two fields and nothing else, so it should not fail on a response shape it
// never reads.
function isDueSummary(value: unknown): value is DueSummary {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as { dueCount?: unknown; newAdmitted?: unknown };
  return isNumber(candidate.dueCount) && isNumber(candidate.newAdmitted);
}

export function DashboardApp() {
  const [tab, setTab] = useState<DashboardTab>('collection');
  const [pendingReviews, setPendingReviews] = useState<number | null>(null);
  const [queueReads, setQueueReads] = useState(0);

  // Read-only. `dueCount` counts only cards past `new`, so it has to be added
  // to `newAdmitted` to describe the session a learner would actually get.
  useEffect(() => {
    void browser.runtime.sendMessage({ type: 'list-review-queue' })
      .then((value: unknown) => {
        setPendingReviews(isDueSummary(value) ? value.dueCount + value.newAdmitted : null);
      })
      .catch(() => setPendingReviews(null));
  }, [queueReads]);

  // Grading lives in ReviewView, so this count is only ever stale after a
  // review session. Bumping the read on the way out refreshes it once instead
  // of rebuilding the whole queue on every unrelated tab switch.
  const selectTab = (next: DashboardTab) => {
    if (tab === 'review' && next !== 'review') setQueueReads((value) => value + 1);
    setTab(next);
  };

  return (
    <main className="dashboard-shell">
      <header className="dashboard-hero">
        <div>
          <p className="dashboard-eyebrow">Your English learning space</p>
          <h1 className="brand-lockup">
            <img className="brand-mark" src="/icon/32.png" alt="" width={32} height={32} />
            LexiViet
          </h1>
          <p className="dashboard-subtitle">Your vocabulary, growing one capture at a time.</p>
        </div>
        {/*
          No `aria-label`: the visible words already name this, and role
          `generic` on a `p` makes a browser discard an author-supplied name.
          The number must also stay a bare expression — wrapping it in an
          element would leave only " to review" as this element's own text.
        */}
        {pendingReviews !== null && pendingReviews > 0 && (
          <p className="review-summary">{pendingReviews} to review</p>
        )}
      </header>
      <div className="dashboard-tabs" role="tablist" aria-label="Dashboard sections">
        {tabs.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`panel-${id}`}
            className={tab === id ? 'selected' : ''}
            onClick={() => selectTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        id="panel-collection"
        aria-labelledby="tab-collection"
        hidden={tab !== 'collection'}
      >
        <CollectionView />
      </div>
      <div
        role="tabpanel"
        id="panel-review"
        aria-labelledby="tab-review"
        hidden={tab !== 'review'}
      >
        {tab === 'review' && <ReviewView />}
      </div>
      <div
        role="tabpanel"
        id="panel-statistics"
        aria-labelledby="tab-statistics"
        hidden={tab !== 'statistics'}
      >
        {tab === 'statistics' && <StatisticsView />}
      </div>
      <div
        role="tabpanel"
        id="panel-settings"
        aria-labelledby="tab-settings"
        hidden={tab !== 'settings'}
      >
        {tab === 'settings' && <SettingsView />}
      </div>
    </main>
  );
}
