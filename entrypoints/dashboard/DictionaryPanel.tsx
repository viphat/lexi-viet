import { useEffect, type ChangeEvent } from 'react';
import { browser } from 'wxt/browser';
import type {
  DictionaryDefaultRuntimeResult,
  DictionaryImportErrorCode,
  DictionaryImportRuntimeResult,
  DictionaryIpa,
  DictionaryLookupResult,
  DictionarySense,
  DictionaryStatus,
} from '../../src/shared/dictionary';
import { IpaLine } from './IpaLine';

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
  ipa,
}: {
  kind: 'exact' | 'base-form' | 'component' | 'component-base-form';
  query: string;
  headword: string;
  senses: DictionarySense[];
  ipa?: DictionaryIpa[];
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
      <IpaLine ipa={ipa ?? []} components={[]} source="dictionary" />
      <SenseList senses={senses} />
    </article>
  );
}

export function LookupDetail({ result }: { result: DictionaryLookupResult }) {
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
            ipa={match.ipa}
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
        ipa={result.ipa}
      />
    </div>
  );
}

export type DictionaryFeedback = {
  kind: 'error' | 'success';
  message: string;
};

export function DictionaryPanel({
  status,
  onStatusChange,
  onFeedback,
  onDictionaryReplaced,
}: {
  status: DictionaryStatus | null;
  onStatusChange: (status: DictionaryStatus) => void;
  onFeedback: (feedback: DictionaryFeedback | null) => void;
  onDictionaryReplaced: () => void;
}) {
  const refreshDictionaryStatus = async () => {
    try {
      const result = await browser.runtime.sendMessage({ type: 'dictionary-status' }) as DictionaryStatus;
      onStatusChange(result);
    } catch {
      onFeedback({ kind: 'error', message: 'Could not load dictionary status.' });
    }
  };

  useEffect(() => {
    void refreshDictionaryStatus();
  }, []);

  const importDictionaryFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;

    onDictionaryReplaced();
    onFeedback(null);
    try {
      const text = await file.text();
      const result = await browser.runtime.sendMessage({
        type: 'import-dictionary', text,
      }) as DictionaryImportRuntimeResult;
      if (!result.ok) {
        onFeedback({ kind: 'error', message: importErrorMessage(result.code) });
        return;
      }

      onStatusChange(result.status);
      onFeedback({ kind: 'success', message: 'Dictionary imported.' });
    } catch {
      onFeedback({ kind: 'error', message: 'Could not import the selected dictionary.' });
    } finally {
      input.value = '';
    }
  };

  const restoreDefaultDictionary = async () => {
    if (!window.confirm('Replace the imported dictionary with the default dictionary?')) return;

    onDictionaryReplaced();
    onFeedback(null);
    try {
      const result = await browser.runtime.sendMessage({
        type: 'restore-default-dictionary',
      }) as DictionaryDefaultRuntimeResult;
      if (result.ok) {
        onStatusChange(result.status);
        onFeedback({ kind: 'success', message: 'Default dictionary restored.' });
      } else {
        onFeedback({ kind: 'error', message: 'The default dictionary is not available yet.' });
      }
      await refreshDictionaryStatus();
    } catch {
      onFeedback({ kind: 'error', message: 'Could not restore the default dictionary.' });
    }
  };

  // The source name rides on the summary rather than staying inside the card.
  // Collapsing puts CC BY-SA attribution behind a disclosure, so which
  // dictionary is answering lookups is never fully off screen.
  const sourceNote = status?.available ? status.attribution.name : 'Not available';

  return (
    <details className="disclosure-panel">
      <summary>
        <h2 id="dictionary-heading" className="disclosure-title">
          Dictionary <span className="disclosure-note">{`— ${sourceNote}`}</span>
        </h2>
      </summary>
      <section className="dictionary-manager" aria-labelledby="dictionary-heading">
        <div className="dictionary-manager__status">
          {status?.available ? (
            <dl className="dictionary-status">
              <div><dt>Source</dt><dd>{status.attribution.name}</dd></div>
              <div><dt>Attribution</dt><dd>{status.attribution.attribution}</dd></div>
              <div><dt>Licence</dt><dd>{status.attribution.license}</dd></div>
              <div><dt>Entries</dt><dd>{status.entryCount}</dd></div>
              <div>
                <dt>Activated</dt>
                <dd>
                  <time dateTime={new Date(status.activatedAt).toISOString()}>
                    {new Date(status.activatedAt).toLocaleString()}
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
          {status?.available && status.source === 'imported' && (
            <button type="button" onClick={() => void restoreDefaultDictionary()}>
              Use default dictionary
            </button>
          )}
        </div>
      </section>
    </details>
  );
}
