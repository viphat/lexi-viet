import { useEffect, useMemo, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import type {
  DictionaryLookupResult,
  DictionaryLookupRuntimeResult,
  DictionaryStatus,
} from '../../src/shared/dictionary';
import type { Entry, PatchEntryInput, PronunciationResult } from '../../src/shared/model';
import { ClozeEditor } from './ClozeEditor';
import { DictionaryPanel, LookupDetail, type DictionaryFeedback } from './DictionaryPanel';
import { EnrichmentPanel } from './EnrichmentPanel';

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
          {source.sourceUrl ? (
            <a href={source.sourceUrl} target="_blank" rel="noreferrer">
              {source.sourceUrl}
            </a>
          ) : <span>No source URL</span>}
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

  const invalidateLookup = () => {
    lookupGeneration.current += 1;
    setLookupResult(null);
  };

  useEffect(() => {
    void browser.runtime.sendMessage({ type: 'list-entries' })
      .then((result: Entry[]) => {
        setEntries(result);
        setSelectedId(result[0]?.id ?? null);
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
                </div>
                <button
                  type="button"
                  onClick={() => void patch({ id: selected.id, status: selected.status === 'inbox' ? 'archived' : 'inbox' })}
                >
                  {selected.status === 'inbox' ? 'Archive' : 'Restore'}
                </button>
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
