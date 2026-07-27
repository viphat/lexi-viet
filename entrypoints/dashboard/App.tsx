import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { browser } from 'wxt/browser';
import type {
  DictionaryDefaultRuntimeResult,
  DictionaryImportErrorCode,
  DictionaryImportRuntimeResult,
  DictionaryLookupResult,
  DictionaryLookupRuntimeResult,
  DictionarySense,
  DictionaryStatus,
} from '../../src/shared/dictionary';
import type { Entry, PatchEntryInput, PronunciationResult } from '../../src/shared/model';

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

function matchesEntry(entry: Entry, query: string): boolean {
  const haystack = [entry.text, entry.note, ...entry.tags, ...sourceFields(entry)]
    .join(' ')
    .toLocaleLowerCase();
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

function importErrorMessage(code: DictionaryImportErrorCode): string {
  switch (code) {
    case 'INVALID_JSON':
      return 'The selected file is not valid dictionary JSON.';
    case 'UNSUPPORTED_DOCUMENT':
      return 'The selected file uses an unsupported dictionary format.';
    case 'INVALID_ENTRY':
      return 'The selected file contains an invalid dictionary entry.';
    case 'DUPLICATE_KEY':
      return 'The selected file contains a duplicate dictionary key.';
  }
}

function SenseList({ senses }: { senses: DictionarySense[] }) {
  return (
    <ol className="sense-list">
      {senses.map((sense, senseIndex) => (
        <li key={senseIndex}>
          {sense.partOfSpeech && <p className="part-of-speech">{sense.partOfSpeech}</p>}
          <ul>
            {sense.meanings.map((meaning, meaningIndex) => (
              <li key={meaningIndex}>{meaning}</li>
            ))}
          </ul>
        </li>
      ))}
    </ol>
  );
}

function DictionaryMatch({
  kind,
  query,
  headword,
  senses,
}: {
  kind: 'exact' | 'base-form' | 'component' | 'component-base-form';
  query: string;
  headword: string;
  senses: DictionarySense[];
}) {
  const heading = {
    exact: `Exact match: ${headword}`,
    'base-form': `Base-form match: ${headword}`,
    component: `Component: ${query} -> ${headword}`,
    'component-base-form': `Component base form: ${query} -> ${headword}`,
  }[kind];

  return (
    <article className="dictionary-match">
      <h4>{heading}</h4>
      <SenseList senses={senses} />
    </article>
  );
}

function LookupDetail({ result }: { result: DictionaryLookupResult }) {
  if (result.kind === 'none') {
    return <p>No dictionary entry found.</p>;
  }

  if (result.kind === 'component') {
    return (
      <div className="lookup-result">
        <h4>Component matches</h4>
        {result.matches.map((match, index) => (
          <DictionaryMatch
            key={`${match.query}-${match.headword}-${index}`}
            kind={match.kind}
            query={match.query}
            headword={match.headword}
            senses={match.senses}
          />
        ))}
      </div>
    );
  }

  return (
    <div className="lookup-result">
      <DictionaryMatch
        kind={result.kind}
        query={result.query}
        headword={result.headword}
        senses={result.senses}
      />
    </div>
  );
}

type DictionaryFeedback = {
  kind: 'error' | 'success';
  message: string;
};

export function DashboardApp() {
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

  const refreshDictionaryStatus = async () => {
    try {
      const result = await browser.runtime.sendMessage({ type: 'dictionary-status' }) as DictionaryStatus;
      setDictionaryStatus(result);
    } catch {
      setDictionaryFeedback({ kind: 'error', message: 'Could not load dictionary status.' });
    }
  };

  useEffect(() => {
    void browser.runtime.sendMessage({ type: 'list-entries' })
      .then((result: Entry[]) => {
        setEntries(result);
        setSelectedId(result[0]?.id ?? null);
      })
      .catch(() => setError('Could not load entries.'));
    void refreshDictionaryStatus();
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

  useEffect(() => {
    if (selected) {
      setNote(selected.note);
      setTags(selected.tags.join(', '));
    }
  }, [selected]);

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

  const importDictionaryFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;

    invalidateLookup();
    setDictionaryFeedback(null);
    try {
      const text = await file.text();
      const result = await browser.runtime.sendMessage({
        type: 'import-dictionary', text,
      }) as DictionaryImportRuntimeResult;
      if (!result.ok) {
        setDictionaryFeedback({ kind: 'error', message: importErrorMessage(result.code) });
        return;
      }

      setDictionaryStatus(result.status);
      setDictionaryFeedback({ kind: 'success', message: 'Dictionary imported.' });
    } catch {
      setDictionaryFeedback({ kind: 'error', message: 'Could not import the selected dictionary.' });
    } finally {
      input.value = '';
    }
  };

  const restoreDefaultDictionary = async () => {
    if (!window.confirm('Replace the imported dictionary with the default dictionary?')) return;

    invalidateLookup();
    setDictionaryFeedback(null);
    try {
      const result = await browser.runtime.sendMessage({
        type: 'restore-default-dictionary',
      }) as DictionaryDefaultRuntimeResult;
      if (result.ok) {
        setDictionaryStatus(result.status);
        setDictionaryFeedback({ kind: 'success', message: 'Default dictionary restored.' });
      } else {
        setDictionaryFeedback({ kind: 'error', message: 'The default dictionary is not available yet.' });
      }
      await refreshDictionaryStatus();
    } catch {
      setDictionaryFeedback({ kind: 'error', message: 'Could not restore the default dictionary.' });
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
    <main className="dashboard-shell">
      <header>
        <h1>LexiViet</h1>
        <p>Capture review</p>
      </header>
      <section className="filters" aria-label="Entry filters">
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
      <section className="dictionary-manager" aria-labelledby="dictionary-heading">
        <div>
          <h2 id="dictionary-heading">Dictionary</h2>
          {dictionaryStatus?.available ? (
            <dl className="dictionary-status">
              <div><dt>Source</dt><dd>{dictionaryStatus.attribution.name}</dd></div>
              <div><dt>Attribution</dt><dd>{dictionaryStatus.attribution.attribution}</dd></div>
              <div><dt>Licence</dt><dd>{dictionaryStatus.attribution.license}</dd></div>
              <div><dt>Entries</dt><dd>{dictionaryStatus.entryCount}</dd></div>
              <div>
                <dt>Activated</dt>
                <dd>
                  <time dateTime={new Date(dictionaryStatus.activatedAt).toISOString()}>
                    {new Date(dictionaryStatus.activatedAt).toLocaleString()}
                  </time>
                </dd>
              </div>
            </dl>
          ) : (
            <p>The default dictionary is currently unavailable. Import a compatible local JSON dictionary to enable lookup.</p>
          )}
        </div>
        <div className="dictionary-management-actions">
          <label>
            Import dictionary
            <input
              type="file"
              accept="application/json,.json"
              onChange={(event) => void importDictionaryFile(event)}
            />
          </label>
          {dictionaryStatus?.available && dictionaryStatus.source === 'imported' && (
            <button type="button" onClick={() => void restoreDefaultDictionary()}>
              Use default dictionary
            </button>
          )}
        </div>
      </section>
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
        <section className="entry-list" aria-label="Entries">
          {filteredEntries.length === 0 ? <p>No entries match these filters.</p> : (
            <ul>
              {filteredEntries.map((entry) => (
                <li key={entry.id}>
                  <button
                    className={entry.id === selectedId ? 'selected' : ''}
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
        <section className="entry-detail" aria-live="polite">
          {selected ? (
            <>
              <div className="detail-heading">
                <div>
                  <p>{selected.kind} · {selected.status}</p>
                  <h2>Selected entry</h2>
                </div>
                <button
                  type="button"
                  onClick={() => void patch({ id: selected.id, status: selected.status === 'inbox' ? 'archived' : 'inbox' })}
                >
                  {selected.status === 'inbox' ? 'Archive' : 'Restore'}
                </button>
              </div>
              <h3>Source</h3>
              <SourceList entry={selected} />
              {selected.kind === 'word' && (
                <section className="dictionary-lookup" aria-labelledby="lookup-heading">
                  <h3 id="lookup-heading">Dictionary details</h3>
                  <div className="dictionary-actions">
                    <button type="button" onClick={() => void lookupDictionary()}>Look up dictionary</button>
                    <button type="button" onClick={() => void playSelectedPronunciation()}>Play pronunciation</button>
                  </div>
                  {lookupResult && <LookupDetail result={lookupResult} />}
                </section>
              )}
              <label>
                Note
                <textarea value={note} onChange={(event) => setNote(event.target.value)} />
              </label>
              <button type="button" onClick={() => void patch({ id: selected.id, note })}>Save note</button>
              <label>
                Tags
                <input value={tags} onChange={(event) => setTags(event.target.value)} placeholder="Comma-separated tags" />
              </label>
              <button type="button" onClick={() => void patch({ id: selected.id, tags: tagsFromInput(tags) })}>Save tags</button>
            </>
          ) : <p>Select an entry to view its details.</p>}
        </section>
      </div>
    </main>
  );
}
