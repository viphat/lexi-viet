import { useMemo, useState } from 'react';
import { browser } from 'wxt/browser';
import { blankedSentence, clozeAnswer } from '../../src/lib/cloze';
import { tokenizeSentence } from '../../src/lib/tokenize';
import type { SentenceEntry } from '../../src/shared/model';
import type {
  Cloze,
  ClozeErrorCode,
  ClozeMutationResult,
  ReviewRuntimeRequest,
} from '../../src/shared/review';

type Selection = { start: number; end: number };

/** The two requests that resolve to a `ClozeMutationResult`. */
type ClozeRequest = Extract<ReviewRuntimeRequest, { type: 'create-cloze' | 'delete-cloze' }>;

function clozeErrorMessage(code: ClozeErrorCode): string {
  switch (code) {
    case 'ENTRY_NOT_FOUND':
      return 'That sentence is no longer available.';
    case 'ENTRY_NOT_WORD':
    case 'ENTRY_NOT_SENTENCE':
      return 'Clozes can only be added to a saved sentence.';
    case 'CLOZE_NOT_FOUND':
      return 'That cloze is no longer available.';
    case 'CLOZE_RANGE_INVALID':
      return 'Select one or more neighbouring words to blank.';
    case 'CLOZE_DUPLICATE':
      return 'That cloze already exists on this sentence.';
    case 'CLOZE_COVERS_SENTENCE':
      return 'Leave at least one word outside the blank.';
    case 'CLOZE_LIMIT_REACHED':
      return 'This sentence already has the maximum of ten clozes.';
  }
}

function nextSelection(current: Selection | null, index: number): Selection | null {
  if (!current) return { start: index, end: index + 1 };
  if (index === current.start && index + 1 === current.end) return null;
  if (index === current.end) return { start: current.start, end: index + 1 };
  if (index + 1 === current.start) return { start: index, end: current.end };
  if (index === current.start) return { start: index + 1, end: current.end };
  if (index + 1 === current.end) return { start: current.start, end: index };
  return { start: index, end: index + 1 };
}

export function ClozeEditor({
  entry,
  onClozesChanged,
}: {
  entry: SentenceEntry;
  onClozesChanged: (clozes: Cloze[]) => void;
}) {
  const tokens = useMemo(() => tokenizeSentence(entry.text), [entry.text]);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const clozes = entry.clozes ?? [];

  const send = async (
    request: ClozeRequest,
    success: string,
    onDone: () => void,
  ) => {
    setError('');
    setNotice('');
    try {
      const result = await browser.runtime.sendMessage(request) as ClozeMutationResult;
      if (!result.ok) {
        setError(clozeErrorMessage(result.code));
        return;
      }
      onClozesChanged(result.clozes);
      setNotice(success);
      onDone();
    } catch {
      setError('Could not save that change.');
    }
  };

  return (
    <section className="entry-section cloze-editor" aria-labelledby="cloze-heading">
      <h3 className="entry-section__heading" id="cloze-heading">Clozes</h3>
      <p>Select neighbouring words to blank, then add the cloze.</p>
      <div className="cloze-tokens">
        {tokens.map((token, index) => {
          const selected = selection !== null
            && index >= selection.start && index < selection.end;
          return (
            <button
              key={index}
              type="button"
              aria-pressed={selected}
              className={selected ? 'selected' : ''}
              onClick={() => setSelection((current) => nextSelection(current, index))}
            >
              {token}
            </button>
          );
        })}
      </div>
      <button
        type="button"
        disabled={selection === null}
        onClick={() => {
          if (!selection) return;
          void send(
            {
              type: 'create-cloze',
              entryId: entry.id,
              tokenStart: selection.start,
              tokenEnd: selection.end,
            },
            'Cloze added.',
            () => setSelection(null),
          );
        }}
      >
        Add cloze
      </button>
      {error && <p className="error" role="alert">{error}</p>}
      {notice && <p className="success" role="status">{notice}</p>}
      {clozes.length === 0 ? <p>This sentence has no clozes yet.</p> : (
        <ul className="cloze-list">
          {clozes.map((cloze) => (
            <li key={cloze.id}>
              <p>{blankedSentence(tokens, cloze)}</p>
              <p className="cloze-answer">Answer: {clozeAnswer(tokens, cloze)}</p>
              <button
                type="button"
                onClick={() => void send(
                  { type: 'delete-cloze', entryId: entry.id, clozeId: cloze.id },
                  'Cloze deleted.',
                  () => undefined,
                )}
              >
                Delete cloze
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
