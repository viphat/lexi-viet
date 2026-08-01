# Blue Horizon UI Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver the approved Blue Horizon redesign across the dashboard and capture popup while retaining every existing learner workflow, runtime message, permission boundary, and security invariant.

**Architecture:** Introduce a small shared CSS token layer and compose it with focused dashboard and popup styles. Update only presentation markup and add a read-only dashboard queue summary guarded as untrusted runtime input; retain each view's current state, event handlers, and runtime message payloads.

**Tech Stack:** WXT, React 19, TypeScript, CSS, Vitest, Testing Library, `wxt/testing/fake-browser`.

## Global Constraints

- `src/lib/entry-store.ts` remains the only `chrome.storage.local` accessor; UI writes only through existing runtime messages.
- `src/lib/net.ts` remains the only `fetch` caller. This redesign adds no network request, permission, dependency, storage key, or host permission.
- The dashboard header may make the existing read-only `list-review-queue` runtime request solely to display `dueCount`; validate its untrusted response and omit the pill on failure.
- Keep `entry.text` immutable, `patchEntry` as the only `updatedAt` writer, and all current request payloads unchanged.
- API keys remain write-only and never appear in DOM text, attributes, test output, or logs.
- Render imported dictionary, translation, AI, and source text only as React text nodes. Do not add Markdown, HTML rendering, linkification, or URL navigation.
- Keep native controls, existing tab semantics, visible focus, plain DOM assertions, all visible copy in English, and no new runtime dependency.
- Apply the shared Blue Horizon palette: `#0b4f7d`, `#1478c5`, `#45afe1`, `#e3f4ff`, `#f6fbff`, `#ffffff`, `#173b5b`, `#607992`, `#27775c`, and `#b4232b`.
- Before handoff run `npm run typecheck`, `npm run test:run`, and `npm run build`.

---

## File structure

| Path | Responsibility |
| --- | --- |
| `entrypoints/shared/blue-horizon.css` | Shared CSS custom properties, base elements, focus treatment, semantic button/status utilities, and responsive token-safe defaults. |
| `entrypoints/dashboard/main.tsx` | Imports the shared visual layer before dashboard-specific styles. |
| `entrypoints/popup/main.tsx` | Imports the shared visual layer before popup-specific styles. |
| `entrypoints/dashboard/App.tsx` | Blue Horizon header, guarded due-count pill, and tab shell markup. |
| `entrypoints/dashboard/CollectionView.tsx` | Collection landmarks and presentational section wrappers only. |
| `entrypoints/dashboard/DictionaryPanel.tsx` | Compact dictionary status/action layout classes without changing import behavior. |
| `entrypoints/dashboard/EnrichmentPanel.tsx` | Vietnamese/enrichment presentation classes without changing permission or request flow. |
| `entrypoints/dashboard/ReviewView.tsx` | Centered review structure and presentational progress context. |
| `entrypoints/dashboard/StatisticsView.tsx` | Metric/state/forecast/settings grouping classes and headings. |
| `entrypoints/dashboard/SettingsView.tsx` | Provider and credential surface wrappers; security copy remains exposed. |
| `entrypoints/dashboard/style.css` | Dashboard-only layout, cards, collection, review, statistics, settings, and responsive rules using shared tokens. |
| `entrypoints/popup/App.tsx` | Popup header/body/action/status structure with unchanged capture and dashboard messages. |
| `entrypoints/popup/style.css` | Compact Blue Horizon popup layout and narrow-width rules using shared tokens. |
| `tests/dashboard.test.tsx` | Dashboard header, due-pill fallback, tab, collection landmarks, and existing workflow regression coverage. |
| `tests/review-view.test.tsx` | Review hierarchy/progress context plus existing reveal and grade behavior. |
| `tests/statistics-view.test.tsx` | Statistics grouping and existing values/settings behavior. |
| `tests/settings-view.test.tsx` | Settings surfaces plus existing API-key non-disclosure and permission behavior. |
| `tests/popup.test.tsx` | Popup hierarchy and both capture/dashboard message flows. |

## Task 1: Add the shared visual foundation and dashboard shell

**Files:**

- Create: `entrypoints/shared/blue-horizon.css`
- Modify: `entrypoints/dashboard/main.tsx`
- Modify: `entrypoints/popup/main.tsx`
- Modify: `entrypoints/dashboard/App.tsx:1-75`
- Modify: `entrypoints/dashboard/style.css:1-66`
- Modify: `tests/dashboard.test.tsx`

**Interfaces:**

- Consumes: existing `list-review-queue` runtime response, treated as `unknown`.
- Produces: `isDueSummary(value: unknown): value is { dueCount: number }`; a header that displays `"{dueCount} to review"` only for a valid numeric result; shared CSS variables available to both entrypoints.

- [ ] **Step 1: Write failing dashboard-shell tests**

  Add the following tests near the `DashboardApp` tests. Extend `installBasicRuntime` only with the keyed `list-review-queue` reply needed by these tests; do not make the helper return a queue by default.

  ```tsx
  it('shows the valid read-only due count in the Blue Horizon header', async () => {
    const sendMessage = installBasicRuntime({
      extra: (request) => request.type === 'list-review-queue'
        ? { dueCount: 12 }
        : undefined,
    });
    render(<DashboardApp />);

    expect(await screen.findByText('12 to review')).toBeTruthy();
    expect(sendMessage).toHaveBeenCalledWith({ type: 'list-review-queue' });
    expect(screen.getByRole('tablist', { name: 'Dashboard sections' })).toBeTruthy();
  });

  it('omits the due pill when the queue response is malformed', async () => {
    installBasicRuntime({
      extra: (request) => request.type === 'list-review-queue' ? { cards: [] } : undefined,
    });
    render(<DashboardApp />);

    await screen.findByText('running account');
    expect(screen.queryByText(/to review$/)).toBeNull();
  });
  ```

- [ ] **Step 2: Run the focused test and verify it fails**

  Run: `npm run test:run -- tests/dashboard.test.tsx`

  Expected: FAIL because the current app sends no `list-review-queue` request and renders no due-count text.

- [ ] **Step 3: Create the shared token layer and import it first**

  Create `entrypoints/shared/blue-horizon.css` with token definitions and base styles. Keep values semantic and do not put dashboard layout selectors in this file.

  ```css
  :root {
    --sky-950: #0b4f7d;
    --sky-700: #1478c5;
    --sky-500: #45afe1;
    --sky-100: #e3f4ff;
    --mist-50: #f6fbff;
    --surface: #ffffff;
    --ink: #173b5b;
    --muted: #607992;
    --success: #27775c;
    --danger: #b4232b;
    color: var(--ink);
    background: var(--mist-50);
    font-family: Inter, ui-sans-serif, system-ui, sans-serif;
  }

  * { box-sizing: border-box; }
  body { margin: 0; }
  button, input, select, textarea { font: inherit; }
  button:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible, a:focus-visible {
    outline: 3px solid var(--sky-500);
    outline-offset: 2px;
  }
  ```

  Add `import '../shared/blue-horizon.css';` before each local style import in
  `entrypoints/dashboard/main.tsx` and `entrypoints/popup/main.tsx`.

- [ ] **Step 4: Implement the guarded header summary and shell markup**

  In `DashboardApp`, import `useEffect` and add a focused guard; do not import
  `ReviewQueue` or reuse the `ReviewView` private guard because the header only
  consumes one field.

  ```tsx
  import { browser } from 'wxt/browser';

  type DueSummary = { dueCount: number };

  function isDueSummary(value: unknown): value is DueSummary {
    return typeof value === 'object' && value !== null
      && typeof (value as { dueCount?: unknown }).dueCount === 'number'
      && Number.isFinite((value as { dueCount: number }).dueCount);
  }

  const [dueCount, setDueCount] = useState<number | null>(null);

  useEffect(() => {
    void browser.runtime.sendMessage({ type: 'list-review-queue' })
      .then((value: unknown) => {
        if (isDueSummary(value)) setDueCount(value.dueCount);
      })
      .catch(() => {});
  }, []);
  ```

  Replace the bare `<header>` with a semantic `dashboard-hero` header that
  retains the `h1`, uses the concise line `Your vocabulary, growing one
  capture at a time.`, and conditionally renders the due count as a plain
  status element. Preserve all existing tab roles, IDs, `aria-controls`, and
  lazy rendering of Review, Statistics, and Settings.

  ```tsx
  <header className="dashboard-hero">
    <div>
      <p className="dashboard-eyebrow">Your English learning space</p>
      <h1>LexiViet</h1>
      <p className="dashboard-subtitle">Your vocabulary, growing one capture at a time.</p>
    </div>
    {dueCount !== null && (
      <p className="review-summary" aria-label="Current review workload">
        <strong>{dueCount}</strong> to review
      </p>
    )}
  </header>
  ```

- [ ] **Step 5: Replace dashboard base and tab styles with Blue Horizon rules**

  Rewrite the generic base selectors at the top of `entrypoints/dashboard/style.css`
  to consume the shared variables. Add `dashboard-hero`, `dashboard-eyebrow`,
  `dashboard-subtitle`, `review-summary`, and `dashboard-tabs` rules. The header
  may use one pseudo-element horizon curve, but cards and form controls must
  remain opaque `var(--surface)`. Keep the 720px one-column breakpoint and add
  header wrapping so the due pill never overlaps the title.

- [ ] **Step 6: Run focused tests and the typecheck**

  Run: `npm run test:run -- tests/dashboard.test.tsx && npm run typecheck`

  Expected: PASS. The malformed header response remains non-fatal and no test
  helper assumes a queue reply for unrelated message types.

- [ ] **Step 7: Commit the shell foundation**

  ```bash
  git add entrypoints/shared/blue-horizon.css entrypoints/dashboard/main.tsx entrypoints/popup/main.tsx entrypoints/dashboard/App.tsx entrypoints/dashboard/style.css tests/dashboard.test.tsx
  git commit -m "feat: add Blue Horizon dashboard shell"
  ```

## Task 2: Refine the Collection workspace without changing collection behavior

**Files:**

- Modify: `entrypoints/dashboard/CollectionView.tsx:195-324`
- Modify: `entrypoints/dashboard/DictionaryPanel.tsx:111-156`
- Modify: `entrypoints/dashboard/EnrichmentPanel.tsx:167-203`
- Modify: `entrypoints/dashboard/style.css`
- Modify: `tests/dashboard.test.tsx`

**Interfaces:**

- Consumes: existing list, patch, dictionary, TTS, cloze, enrichment, and permission handlers unchanged.
- Produces: `Collection workspace`, `Collection results`, and `Selected entry details` landmarks; Blue Horizon presentation classes only.

- [ ] **Step 1: Write failing landmark and selection tests**

  ```tsx
  it('keeps collection controls in named workspace landmarks', async () => {
    installBasicRuntime();
    render(<DashboardApp />);

    expect(await screen.findByRole('region', { name: 'Collection workspace' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Collection results' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Selected entry details' })).toBeTruthy();
  });
  ```

  Extend the existing selected-entry test to assert that the selected row has
  `aria-current="true"`; this supplies a non-color selection signal without
  changing the click handler.

- [ ] **Step 2: Run the focused test and verify it fails**

  Run: `npm run test:run -- tests/dashboard.test.tsx`

  Expected: FAIL because the three named regions and selected-row
  `aria-current` do not exist.

- [ ] **Step 3: Add presentational grouping and accessible selection state**

  In `CollectionView`, change the filters section class from `filters` to
  `collection-filters`, then wrap filters, dictionary panel, feedback, and the
  existing two-pane content in `<section className="collection-workspace"
  aria-label="Collection workspace">`. Keep the input labels and handlers
  intact. Rename the existing list section's label to `Collection results` and
  the detail section's label to `Selected entry details`; retain `aria-live`.

  Add the following only to the existing selected entry button:

  ```tsx
  aria-current={entry.id === selectedId ? 'true' : undefined}
  ```

  Use section wrappers and classes around existing Source, Vietnamese,
  Dictionary details, Clozes, Note, and Tags blocks. Do not reorder the
  network-capable Vietnamese controls ahead of the source or make any action
  automatic.

- [ ] **Step 4: Add focused classes to dictionary and enrichment panels**

  In `DictionaryPanel`, retain the current `section`, `h2`, status `dl`, file
  input, confirm dialog, and handlers. Add `dictionary-manager--compact` and
  a `dictionary-manager__status` wrapper/class so healthy imported status can
  be visually quiet but never collapsed.

  In `EnrichmentPanel`, retain `ensureOrigin`, `run`, `translate`, `annotate`,
  `clear`, every button label, and every feedback role. Add only classes such
  as `entry-section`, `entry-section__heading`, and `enrichment-actions` to
  support the new visual hierarchy.

- [ ] **Step 5: Style the collection in dashboard CSS**

  Add or replace styles for:

  ```css
  .collection-workspace { display: grid; gap: 1.25rem; }
  .collection-filters {
    display: grid;
    gap: .75rem;
    grid-template-columns: minmax(16rem, 2fr) repeat(3, minmax(9rem, 1fr));
  }
  .collection-filters > label:first-child { grid-column: 1 / -1; }
  .entry-list { background: var(--surface); }
  .entry-list button[aria-current='true'] {
    background: var(--sky-100);
    border-left: 3px solid var(--sky-700);
  }
  .entry-detail, .dictionary-manager { background: var(--surface); }
  ```

  The search occupies the first grid row and full width, selects remain native,
  desktop uses the current
  two-pane minmax layout, and the existing 720px rule stacks every collection
  section. Use `var(--muted)` for metadata and never target all `button`
  elements in a way that overwrites the grade controls from Task 3.

- [ ] **Step 6: Run collection and enrichment regressions**

  Run: `npm run test:run -- tests/dashboard.test.tsx tests/enrichment-panel.test.tsx tests/cloze-editor.test.tsx`

  Expected: PASS. Dictionary import, selected-word lookup, pronunciation,
  notes/tags, explicit permission request, and cloze editing keep their exact
  runtime messages.

- [ ] **Step 7: Commit the Collection workspace**

  ```bash
  git add entrypoints/dashboard/CollectionView.tsx entrypoints/dashboard/DictionaryPanel.tsx entrypoints/dashboard/EnrichmentPanel.tsx entrypoints/dashboard/style.css tests/dashboard.test.tsx
  git commit -m "feat: refine Blue Horizon collection workspace"
  ```

## Task 3: Center and clarify the Review experience

**Files:**

- Modify: `entrypoints/dashboard/ReviewView.tsx:227-319`
- Modify: `entrypoints/dashboard/style.css`
- Modify: `tests/review-view.test.tsx`

**Interfaces:**

- Consumes: the current validated `ReviewQueue`, `grade-card`, dictionary, and pronunciation flows.
- Produces: a non-persistent review progress context and semantic class structure; `Show answer` and each grade retain their current labels and payloads.

- [ ] **Step 1: Write failing review hierarchy tests**

  ```tsx
  it('labels the queue context and keeps Show answer as the only pre-reveal action', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue(queue({
      cards: [wordCard], dueCount: 3, newAdmitted: 1, newAllowanceRemaining: 19,
    }));
    render(<ReviewView />);

    expect(await screen.findByLabelText('Review progress')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Show answer' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Good' })).toBeNull();
  });
  ```

- [ ] **Step 2: Run the focused review test and verify it fails**

  Run: `npm run test:run -- tests/review-view.test.tsx`

  Expected: FAIL because `Review progress` is not an accessible named element.

- [ ] **Step 3: Add review presentation structure without touching grading**

  Keep `loadQueue`, `isReviewQueue`, filtering, `grade`, lookup, and
  pronunciation logic unchanged. Add a `review-header` with an `h2` named
  `Review`, retain the native card-type select, and label the existing counts:

  ```tsx
  <p className="review-progress" aria-label="Review progress">
    {queue.dueCount} due · {queue.newAdmitted} new in this session ·
    {' '}{queue.newAllowanceRemaining} new still allowed today
  </p>
  ```

  Add `review-stage` around the current article/empty state and
  `review-primary-action` only to the existing `Show answer` button. Do not
  change reveal timing, grade labels, disabled behavior, or any button handler.

- [ ] **Step 4: Style a centered study surface**

  In dashboard CSS, set `review-view` and `review-stage` to a readable maximum
  width, make `review-card` an opaque elevated surface, preserve source context
  after reveal, and style `review-grades` as an equal-width wrapping group.
  Apply class-specific grade treatment by changing the grade button to:

  ```tsx
  <button
    className={`review-grade review-grade--${value}`}
    key={value}
    type="button"
    onClick={() => void grade(value)}
    disabled={grading}
  >
    {gradeLabels[value]}
  </button>
  ```

  Labels and focus treatment must remain sufficient without color. The empty state uses the
  same surface and readable next-due `<time>` content.

- [ ] **Step 5: Run review regressions**

  Run: `npm run test:run -- tests/review-view.test.tsx`

  Expected: PASS. Cloze blanking, reveal, grading payloads, queue refetch,
  double-submit protection, dictionary lookup, pronunciation, and stored
  Vietnamese display are unchanged.

- [ ] **Step 6: Commit the Review surface**

  ```bash
  git add entrypoints/dashboard/ReviewView.tsx entrypoints/dashboard/style.css tests/review-view.test.tsx
  git commit -m "feat: refine Blue Horizon review surface"
  ```

## Task 4: Reframe Statistics and Settings as calm information surfaces

**Files:**

- Modify: `entrypoints/dashboard/StatisticsView.tsx:131-182`
- Modify: `entrypoints/dashboard/SettingsView.tsx:119-180`
- Modify: `entrypoints/dashboard/style.css`
- Modify: `tests/statistics-view.test.tsx`
- Modify: `tests/settings-view.test.tsx`

**Interfaces:**

- Consumes: existing `review-stats`, `review-settings`, `update-review-settings`, `ai-settings`, settings update, and credential messages.
- Produces: semantic visual grouping only; all field labels, validation, permission gestures, and credential protections remain unchanged.

- [ ] **Step 1: Write failing grouping and security-copy tests**

  Add one test to each suite:

  ```tsx
  it('groups learning metrics before the operational review limit', async () => {
    chrome.runtime.sendMessage = vi.fn()
      .mockResolvedValueOnce(stats)
      .mockResolvedValueOnce({ dailyNewLimit: 20 });
    render(<StatisticsView />);

    expect(await screen.findByRole('region', { name: 'Learning overview' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Review settings' })).toBeTruthy();
  });
  ```

  ```tsx
  it('keeps the local credential storage warning visible in its own settings surface', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({
      provider: 'openai', model: 'gpt-5.6-luna', keyConfigured: false,
    });
    render(<SettingsView />);

    expect(await screen.findByRole('region', { name: 'API key' })).toBeTruthy();
    expect(screen.getByText(/not encrypted at rest/i)).toBeTruthy();
  });
  ```

- [ ] **Step 2: Run focused tests and verify they fail**

  Run: `npm run test:run -- tests/statistics-view.test.tsx tests/settings-view.test.tsx`

  Expected: FAIL because those named regions do not yet exist.

- [ ] **Step 3: Add Statistics sections while retaining every data value**

  Wrap metrics, trimmed-log note, state totals, forecast, and reviews-per-day
  in `<section className="statistics-overview" aria-label="Learning overview">`.
  Keep the existing `Metric` labels and `aria-label` values exactly as-is. Wrap
  daily limit markup in `<section className="review-settings-surface"
  aria-label="Review settings">`; keep `saveLimit` and its validation intact.

- [ ] **Step 4: Add Settings surfaces while retaining credential behavior**

  Wrap provider/model/hint/save controls in `<section className="settings-surface"
  aria-labelledby="provider-heading">` with `h2 id="provider-heading"`.
  Wrap status, password input, warning, actions, and feedback in a separate
  `<section className="settings-surface" aria-label="API key">`. Do not pass
  `key` through a wrapper prop, alter `type="password"`, or move the warning
  into visually hidden content.

- [ ] **Step 5: Implement information-surface styling**

  Use a responsive four-metric grid that wraps to two and then one column.
  Metrics, state groups, charts, and settings surfaces use opaque white cards
  with `var(--sky-100)` only for low-emphasis graph/state accents. Retain the
  bar chart's existing `aria-label` and title text, giving bar counts a visible
  textual forecast list as already rendered. Use the shared `--danger` and
  `--success` colors for existing feedback classes.

- [ ] **Step 6: Run focused tests**

  Run: `npm run test:run -- tests/statistics-view.test.tsx tests/settings-view.test.tsx`

  Expected: PASS. Statistics retain each reported value; provider saves still
  request permission first; blank-model rejection happens before permission;
  and no test can find an API key value in the DOM.

- [ ] **Step 7: Commit Statistics and Settings**

  ```bash
  git add entrypoints/dashboard/StatisticsView.tsx entrypoints/dashboard/SettingsView.tsx entrypoints/dashboard/style.css tests/statistics-view.test.tsx tests/settings-view.test.tsx
  git commit -m "feat: refine Blue Horizon insight surfaces"
  ```

## Task 5: Apply Blue Horizon to the compact capture popup

**Files:**

- Modify: `entrypoints/popup/App.tsx:40-50`
- Modify: `entrypoints/popup/style.css`
- Modify: `tests/popup.test.tsx`

**Interfaces:**

- Consumes: `capture-active` with `kind: 'word' | 'sentence'` and `open-dashboard` messages.
- Produces: a compact header/body/action/status structure. All three messages and their feedback mapping remain exactly as they are.

- [ ] **Step 1: Write failing popup hierarchy and message-flow tests**

  ```tsx
  it('keeps both capture actions and the dashboard action in labeled popup regions', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({ ok: true, duplicate: false, entry: { text: 'example' } });
    render(<PopupApp />);

    expect(screen.getByRole('banner', { name: 'LexiViet capture' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Capture actions' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('Ready to save');
  });

  it('opens the dashboard through the background', async () => {
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<PopupApp />);

    await user.click(screen.getByRole('button', { name: 'Open dashboard' }));
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: 'open-dashboard' });
  });
  ```

- [ ] **Step 2: Run the focused test and verify it fails**

  Run: `npm run test:run -- tests/popup.test.tsx`

  Expected: FAIL because the popup does not expose the named banner or action group.

- [ ] **Step 3: Add only structural popup markup**

  Keep `feedbackFor`, `capture`, `openDashboard`, button text, and `isSaving`
  unchanged. Structure the JSX as follows:

  ```tsx
  <main className="popup-shell">
    <header className="popup-hero" aria-label="LexiViet capture">
      <h1>LexiViet</h1>
      <p>Save the selected text from this page.</p>
    </header>
    <div className="popup-body">
      <div className="actions" role="group" aria-label="Capture actions">
        <button type="button" onClick={() => void capture('word')} disabled={isSaving}>Save word</button>
        <button type="button" onClick={() => void capture('sentence')} disabled={isSaving}>Save sentence</button>
        <button type="button" className="secondary" onClick={() => void openDashboard()}>Open dashboard</button>
      </div>
      <p className="popup-feedback" role="status">{feedback}</p>
    </div>
  </main>
  ```

- [ ] **Step 4: Style the popup within its current footprint**

  Retain `body { min-width: 18rem; }` and the 320px fallback. Make
  `popup-hero` a compact `--sky-950` to `--sky-500` gradient, `popup-body`
  opaque white, and the first two actions equal-height capture controls. Keep
  `Save word` filled `--sky-700`, `Save sentence` mist/outlined but clearly
  available, and `Open dashboard` low emphasis. Do not use an image, external
  font, icon package, or an `aria-hidden` icon as the only feedback signal.

- [ ] **Step 5: Run popup tests**

  Run: `npm run test:run -- tests/popup.test.tsx`

  Expected: PASS. Word and sentence capture still call their current payloads,
  controls disable while saving, feedback still changes, and dashboard opening
  remains a background message.

- [ ] **Step 6: Commit the popup redesign**

  ```bash
  git add entrypoints/popup/App.tsx entrypoints/popup/style.css tests/popup.test.tsx
  git commit -m "feat: redesign capture popup with Blue Horizon"
  ```

## Task 6: Verify responsive, accessibility, and architectural preservation

**Files:**

- Modify: `entrypoints/dashboard/style.css`
- Modify: `entrypoints/popup/style.css`
- Modify: `tests/dashboard.test.tsx`

**Interfaces:**

- Consumes: completed Blue Horizon views and their existing tests.
- Produces: responsive layouts and final proof that visual changes did not cross storage, network, permission, or untrusted-content boundaries.


- [ ] **Step 1: Add the final-shell accessibility regression**

  Add this test in `tests/dashboard.test.tsx` only if Tasks 1–5 have not
  already covered it:

  ```tsx
  it('keeps the selected Collection tab and panel linked after the shell redesign', async () => {
    installBasicRuntime();
    render(<DashboardApp />);

    const tab = screen.getByRole('tab', { name: 'Collection' });
    expect(tab.getAttribute('aria-selected')).toBe('true');
    expect(tab.getAttribute('aria-controls')).toBe('panel-collection');
    expect(document.getElementById('panel-collection')?.hidden).toBe(false);
  });
  ```

- [ ] **Step 2: Run the regression first**

  Run: `npm run test:run -- tests/dashboard.test.tsx`

  Expected: PASS if Tasks 1–5 preserved the existing tab contract. If it
  fails, restore the missing ID, `aria-selected`, `aria-controls`, or panel
  visibility behavior before touching style rules.

- [ ] **Step 3: Perform narrow-width CSS review and make only necessary fixes**

  At `max-width: 720px`, ensure the dashboard hero stacks, tabs wrap or remain
  usable, Collection's filter/grid and detail panes become one column, grade
  buttons wrap without clipping, and metrics become one column. At the popup's
  `max-width: 320px` rule, keep controls within the body and retain 44px-like
  usable vertical targets. Do not change JavaScript behavior to solve a CSS
  layout issue.

- [ ] **Step 4: Run required automated verification**

  Run:

  ```bash
  npm run typecheck
  npm run test:run
  npm run build
  ```

  Expected: all commands exit 0. If Vitest reports `GetPortError: Unable to
  find a random port on host "localhost"`, retry with the needed sandbox
  permission before treating it as a test failure.

- [ ] **Step 5: Run manual Chrome acceptance**

  Load the built extension and verify, on desktop and narrow viewport:

  1. The Blue Horizon header and optional due pill are readable; malformed or
     unavailable queue data simply leaves the pill absent.
  2. Every dashboard tab can be reached by keyboard, shows visible focus, and
     only the selected panel is visible.
  3. Collection search/filtering, selected-entry state, dictionary import,
     lookup, pronunciation, notes/tags, clozes, and explicit enrichment work
     exactly as before.
  4. Review supports word and cloze reveal/grade, including its exhausted and
     next-due states.
  5. Statistics values and the daily-new limit remain readable; Settings still
     shows the unencrypted-at-rest warning and never reveals an API key.
  6. Popup captures word and sentence, reports feedback, opens the dashboard,
     and remains fully usable at its narrow width.

- [ ] **Step 6: Commit any final responsive/accessibility correction**

  ```bash
  git add entrypoints/dashboard/style.css entrypoints/popup/style.css tests/dashboard.test.tsx
  git commit -m "fix: polish Blue Horizon responsive accessibility"
  ```

  Make this commit only when the narrow-width review changes one or more of
  those files; do not make an empty commit.
