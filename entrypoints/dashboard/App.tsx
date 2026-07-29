import { useState } from 'react';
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

export function DashboardApp() {
  const [tab, setTab] = useState<DashboardTab>('collection');

  return (
    <main className="dashboard-shell">
      <header>
        <h1>LexiViet</h1>
        <p>Capture review</p>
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
            onClick={() => setTab(id)}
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
