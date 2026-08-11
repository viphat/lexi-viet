import { useEffect, useMemo, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { isLinkableSource } from '../../src/lib/source';
import type {
  DictionaryLookupResult,
  DictionaryLookupRuntimeResult,
  DictionaryStatus,
} from '../../src/shared/dictionary';
import type {
  DeleteEntryResult,
  Entry,
  PatchEntryInput,
  PronunciationResult,
} from '../../src/shared/model';
import { ClozeEditor } from './ClozeEditor';
import { DictionaryPanel, LookupDetail, type DictionaryFeedback } from './DictionaryPanel';
import { EnrichmentPanel } from './EnrichmentPanel';
import { IpaLine } from './IpaLine';
import { emptyIpa, requestEntryIpa, withAiFallback, type EntryIpa } from './ipa-lookup';

type KindFilter = 'all' | Entry['kind'];
type StatusFilter = 'all' | Entry['status'];

function sourceFields(entry: Entry): string[] {
  const occurrences = entry.kind === 'word' ? entry.occurrences : [entry.source];
  return occurrences.flatMap((source) => [
    source.sourceTitle,
    source.sourceUrl,
    source.sourceDomain,
    source.surrounding,
  ]);
}

// A learner who remembers the Vietnamese meaning but not the English word can
// search for it, which is the more common direction for this audience.
function vietnameseFields(entry: Entry): string[] {
  return [
    entry.googleTranslation?.text ?? '',
    entry.aiAnnotation?.translation ?? '',
    entry.aiAnnotation?.insight?.meaning ?? '',
  ];
}

function matchesEntry(entry: Entry, query: string): boolean {
  const haystack = [
    entry.text,
    entry.note,
    ...entry.tags,
    ...sourceFields(entry),
    ...vietnameseFields(entry),
  ].join(' ').toLocaleLowerCase();
  return haystack.includes(query.toLocaleLowerCase());
}

function tagsFromInput(value: string): string[] {
  return value.split(',').map((tag) => tag.trim()).filter(Boolean);
}

function isDeleteEntryResult(value: unknown): value is DeleteEntryResult {
  if (typeof value !== 'object' || value === null || !('ok' in value)) return false;
  if (value.ok === true) return true;
  return value.ok === false
    && 'code' in value
    && value.code === 'ENTRY_NOT_FOUND';
}

/**
 * Storage appends captures, so `list-entries` answers oldest-first. The most
 * recent capture is the one a learner just made and came here to work on, so
 * `entries` is held newest-first from the moment it is read — the initial
 * selection included.
 *
 * `createdAt`, not `updatedAt`: an entry's place in the list is where it was
 * collected, so editing a note, archiving, or re-capturing a word that already
 * exists must not shuffle rows out from under the learner. `sort` is stable, so
 * captures sharing a millisecond keep the order they were captured in.
 */
function newestFirst(entries: Entry[]): Entry[] {
  return [...entries].sort((first, second) => second.createdAt - first.createdAt);
}

const kindLabels: Record<Entry['kind'], string> = { word: 'Words', sentence: 'Sentences' };
const statusLabels: Record<Entry['status'], string> = { inbox: 'Inbox', archived: 'Archived' };

/**
 * What the collapsed filter panel says it is doing. Every narrowing filter is
 * named, Status included: it defaults to Inbox, so a learner who has never
 * opened the panel would otherwise have no visible reason for archived entries
 * being absent from the list.
 */
function filterSummary(
  query: string,
  kind: KindFilter,
  status: StatusFilter,
  tag: string,
): string {
  const search = query.trim();
  const parts = [
    search && `"${search}"`,
    kind !== 'all' && kindLabels[kind],
    status !== 'all' && statusLabels[status],
    tag !== 'all' && tag,
  ].filter((part): part is string => Boolean(part));
  return parts.length > 0 ? parts.join(' · ') : 'All entries';
}

/**
 * Three cases, not two: a linkable page, a source that is recorded but cannot
 * be linked (a `file://` path — Chrome refuses that navigation from an
 * extension page), and no source at all.
 */
function SourceLocation({ url }: { url: string }) {
  if (!url) return <span>No source URL</span>;
  if (!isLinkableSource(url)) return <span className="source-path">{url}</span>;

  return <a href={url} target="_blank" rel="noreferrer">{url}</a>;
}

function SourceList({ entry }: { entry: Entry }) {
  const sources = entry.kind === 'word' ? entry.occurrences : [entry.source];

  if (sources.length === 0) {
    return <p>No source details were available.</p>;
  }

  return (
    <ul className="source-list">
      {sources.map((source, index) => (
        <li key={`${source.capturedAt}-${index}`}>
          <strong>{source.sourceTitle || 'Untitled page'}</strong>
          <SourceLocation url={source.sourceUrl} />
          {source.sourceDomain && <span>{source.sourceDomain}</span>}
          {source.surrounding && <blockquote>{source.surrounding}</blockquote>}
        </li>
      ))}
    </ul>
  );
}

export function CollectionView() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<KindFilter>('all');
  const [status, setStatus] = useState<StatusFilter>('inbox');
  const [tag, setTag] = useState('all');
  const [note, setNote] = useState('');
  const [tags, setTags] = useState('');
  const [error, setError] = useState('');
  const [dictionaryStatus, setDictionaryStatus] = useState<DictionaryStatus | null>(null);
  const [lookupResult, setLookupResult] = useState<DictionaryLookupResult | null>(null);
  const [dictionaryFeedback, setDictionaryFeedback] = useState<DictionaryFeedback | null>(null);
  const lookupGeneration = useRef(0);
  const [entryIpa, setEntryIpa] = useState<EntryIpa>(emptyIpa());
  const ipaGeneration = useRef(0);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const invalidateLookup = () => {
    lookupGeneration.current += 1;
    setLookupResult(null);
  };

  useEffect(() => {
    void browser.runtime.sendMessage({ type: 'list-entries' })
      .then((result: Entry[]) => {
        const ordered = newestFirst(result);
        setEntries(ordered);
        setSelectedId(ordered[0]?.id ?? null);
      })
      .catch(() => setError('Could not load entries.'));
  }, []);

  const availableTags = useMemo(
    () => [...new Set(entries.flatMap((entry) => entry.tags))].sort((a, b) => a.localeCompare(b)),
    [entries],
  );
  const filteredEntries = useMemo(
    () => entries.filter((entry) =>
      (kind === 'all' || entry.kind === kind)
      && (status === 'all' || entry.status === status)
      && (tag === 'all' || entry.tags.includes(tag))
      && matchesEntry(entry, query),
    ),
    [entries, kind, query, status, tag],
  );
  const selected = entries.find((entry) => entry.id === selectedId) ?? null;
  const selectedWordId = selected?.kind === 'word' ? selected.id : null;

  // Keyed on `selectedId`, not `selected`: `selected` is recomputed via
  // `entries.find(...)` every render, so it gets a new object identity
  // whenever `entries` changes (e.g. EnrichmentPanel's onEntryChanged
  // rebuilds it). Re-seeding on every `entries` change would silently
  // discard an unsaved note or tag draft the learner is mid-typing.
  useEffect(() => {
    if (selected) {
      setNote(selected.note);
      setTags(selected.tags.join(', '));
    }
  }, [selectedId]);

  // Keyed on `selectedWordId`, derived like `ReviewView`'s `currentWordId`: it
  // is `null` unless the selection is a word, so switching to or between
  // non-word entries and back cannot skip a refetch the way keying on
  // `selectedId` alone would risk. The generation ref is what keeps a learner
  // clicking down the list faster than storage answers from seeing one word's
  // transcription under another's.
  useEffect(() => {
    const generation = ipaGeneration.current + 1;
    ipaGeneration.current = generation;
    setEntryIpa(emptyIpa());
    if (selectedWordId === null) return;

    void requestEntryIpa(selectedWordId).then((result) => {
      if (generation === ipaGeneration.current) setEntryIpa(result);
    });
  }, [selectedWordId]);

  const patch = async (input: PatchEntryInput) => {
    setError('');
    try {
      const updated = await browser.runtime.sendMessage({
        type: 'patch-entry', input,
      }) as Entry | null;
      if (updated) {
        setEntries((current) => current.map((entry) => entry.id === updated.id ? updated : entry));
      }
    } catch {
      setError('Could not save this entry.');
    }
  };

  const deleteSelected = async () => {
    if (!selected || deletingId !== null) return;

    const entryId = selected.id;
    if (!window.confirm(`Permanently delete "${selected.text}"? This cannot be undone.`)) return;

    // `filteredEntries` is the learner's visible reading order. Prefer the row
    // after the deleted one, then the one before it, so the detail pane does
    // not jump to an unrelated entry. A selected detail can remain open while
    // a filter hides its row; in that case, select the first visible result.
    const selectedIndex = filteredEntries.findIndex((entry) => entry.id === entryId);
    const replacementId = selectedIndex === -1
      ? (filteredEntries[0]?.id ?? null)
      : (filteredEntries[selectedIndex + 1]?.id ?? filteredEntries[selectedIndex - 1]?.id ?? null);

    setDeletingId(entryId);
    setError('');
    try {
      const result = await browser.runtime.sendMessage({
        type: 'delete-entry', entryId,
      });
      if (!isDeleteEntryResult(result)) throw new Error('Invalid delete response');
      if (!result.ok) {
        setError('Could not delete this entry.');
        return;
      }

      invalidateLookup();
      setDictionaryFeedback(null);
      setEntries((current) => current.filter((entry) => entry.id !== entryId));
      setSelectedId((current) => current === entryId ? replacementId : current);
    } catch {
      setError('Could not delete this entry.');
    } finally {
      setDeletingId((current) => current === entryId ? null : current);
    }
  };

  const lookupDictionary = async () => {
    if (!selected || selected.kind !== 'word') return;

    const generation = lookupGeneration.current + 1;
    lookupGeneration.current = generation;
    setDictionaryFeedback(null);
    setLookupResult(null);
    try {
      const result = await browser.runtime.sendMessage({
        type: 'lookup-dictionary', entryId: selected.id,
      }) as DictionaryLookupRuntimeResult;
      if (generation !== lookupGeneration.current) return;

      if ('ok' in result) {
        setDictionaryFeedback({
          kind: 'error',
          message: result.code === 'DEFAULT_UNAVAILABLE'
            ? 'The default dictionary is unavailable. Import a dictionary to look up entries.'
            : 'This word entry is no longer available.',
        });
        return;
      }
      setLookupResult(result);
    } catch {
      if (generation !== lookupGeneration.current) return;
      setDictionaryFeedback({ kind: 'error', message: 'Could not look up this entry.' });
    }
  };

  const playSelectedPronunciation = async () => {
    if (!selected || selected.kind !== 'word') return;

    setDictionaryFeedback(null);
    try {
      const result = await browser.runtime.sendMessage({
        type: 'play-pronunciation', entryId: selected.id,
      }) as PronunciationResult;
      if (result.ok) {
        setDictionaryFeedback({ kind: 'success', message: 'Pronunciation started.' });
      } else if (result.code === 'TTS_UNAVAILABLE') {
        setDictionaryFeedback({ kind: 'error', message: 'Pronunciation is not available on this device.' });
      } else {
        setDictionaryFeedback({ kind: 'error', message: 'Could not play pronunciation.' });
      }
    } catch {
      setDictionaryFeedback({ kind: 'error', message: 'Could not play pronunciation.' });
    }
  };

  return (
    <section className="collection-workspace" aria-label="Collection workspace">
      {/* Collapsed by default — the absence of `open`, not state to initialise.
          A native disclosure carries the keyboard and screen-reader behaviour
          without an `aria-expanded` pair to keep in sync, and expanding
          survives a tab switch because this view stays mounted. */}
      <details className="disclosure-panel">
        <summary>
          <h2 className="disclosure-title">
            Filters <span className="disclosure-note">{`— ${filterSummary(query, kind, status, tag)}`}</span>
          </h2>
        </summary>
        <section className="collection-filters" aria-label="Entry filters">
          <label>
            Search
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Text, note, tag, or source" />
          </label>
          <label>
            Type
            <select value={kind} onChange={(event) => setKind(event.target.value as KindFilter)}>
              <option value="all">All types</option>
              <option value="word">Words</option>
              <option value="sentence">Sentences</option>
            </select>
          </label>
          <label>
            Status
            <select value={status} onChange={(event) => setStatus(event.target.value as StatusFilter)}>
              <option value="all">All statuses</option>
              <option value="inbox">Inbox</option>
              <option value="archived">Archived</option>
            </select>
          </label>
          <label>
            Tag
            <select value={tag} onChange={(event) => setTag(event.target.value)}>
              <option value="all">All tags</option>
              {availableTags.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
        </section>
      </details>
      <DictionaryPanel
        status={dictionaryStatus}
        onStatusChange={setDictionaryStatus}
        onFeedback={setDictionaryFeedback}
        onDictionaryReplaced={invalidateLookup}
      />
      {dictionaryFeedback && (
        <p
          className={dictionaryFeedback.kind === 'error' ? 'error' : 'success'}
          role={dictionaryFeedback.kind === 'error' ? 'alert' : 'status'}
        >
          {dictionaryFeedback.message}
        </p>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="dashboard-content">
        <section className="entry-list" aria-label="Collection results">
          {filteredEntries.length === 0 ? <p>No entries match these filters.</p> : (
            <ul>
              {filteredEntries.map((entry) => (
                <li key={entry.id}>
                  <button
                    className={entry.id === selectedId ? 'selected' : ''}
                    aria-current={entry.id === selectedId ? 'true' : undefined}
                    onClick={() => {
                      invalidateLookup();
                      setDictionaryFeedback(null);
                      setSelectedId(entry.id);
                    }}
                    type="button"
                  >
                    <span>{entry.text}</span>
                    <small>{entry.kind} · {entry.status}</small>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="entry-detail" aria-label="Selected entry details" aria-live="polite">
          {selected ? (
            <>
              <div className="detail-heading">
                <div>
                  <p>{selected.kind} · {selected.status}</p>
                  {/* The entry is the heading. `entry.text` stays a plain text
                      node and is never reinterpreted. */}
                  <h2 className="detail-title">{selected.text}</h2>
                  {/* Failure is silent by construction: `requestEntryIpa`
                      reports no transcription for every error, and `IpaLine`
                      renders nothing for that. An automatic read must not put a
                      banner on a selection nobody asked to look up. */}
                  <IpaLine
                    {...withAiFallback(
                      entryIpa,
                      selected.kind === 'word' ? selected.aiAnnotation?.insight?.ipa : undefined,
                    )}
                  />
                </div>
                <div className="detail-actions">
                  <button
                    type="button"
                    onClick={() => void patch({ id: selected.id, status: selected.status === 'inbox' ? 'archived' : 'inbox' })}
                  >
                    {selected.status === 'inbox' ? 'Archive' : 'Restore'}
                  </button>
                  <button
                    className="delete-entry"
                    disabled={deletingId === selected.id}
                    type="button"
                    onClick={() => void deleteSelected()}
                  >
                    Delete
                  </button>
                </div>
              </div>
              <section className="entry-section" aria-labelledby="source-heading">
                <h3 className="entry-section__heading" id="source-heading">Source</h3>
                <SourceList entry={selected} />
              </section>
              {/* These keys force a remount when the selection changes, which
                  is what clears each panel's local draft state. They must also
                  differ from each other: two siblings sharing a key put React
                  on its keyed-reconciliation path, where a duplicate key
                  duplicates or drops the child on every update. */}
              <EnrichmentPanel
                key={`enrichment-${selected.id}`}
                entry={selected}
                onEntryChanged={(next) => setEntries((current) =>
                  current.map((item) => item.id === next.id ? next : item))}
              />
              {selected.kind === 'sentence' && (
                <ClozeEditor
                  key={`cloze-${selected.id}`}
                  entry={selected}
                  onClozesChanged={(clozes) => setEntries((current) => current.map((entry) =>
                    entry.id === selected.id && entry.kind === 'sentence'
                      ? { ...entry, clozes }
                      : entry,
                  ))}
                />
              )}
              {selected.kind === 'word' && (
                <section className="entry-section dictionary-lookup" aria-labelledby="lookup-heading">
                  <h3 className="entry-section__heading" id="lookup-heading">Dictionary details</h3>
                  <div className="dictionary-actions">
                    <button type="button" onClick={() => void lookupDictionary()}>Look up dictionary</button>
                    <button type="button" onClick={() => void playSelectedPronunciation()}>Play pronunciation</button>
                  </div>
                  {lookupResult && <LookupDetail result={lookupResult} />}
                </section>
              )}
              <div className="entry-section">
                <label>
                  Note
                  <textarea value={note} onChange={(event) => setNote(event.target.value)} />
                </label>
                <button type="button" onClick={() => void patch({ id: selected.id, note })}>Save note</button>
              </div>
              <div className="entry-section">
                <label>
                  Tags
                  <input value={tags} onChange={(event) => setTags(event.target.value)} placeholder="Comma-separated tags" />
                </label>
                <button type="button" onClick={() => void patch({ id: selected.id, tags: tagsFromInput(tags) })}>Save tags</button>
              </div>
            </>
          ) : <p>Select an entry to view its details.</p>}
        </section>
      </div>
    </section>
  );
}
