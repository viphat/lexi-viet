import { useEffect, useMemo, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { blankedSentence, clozeAnswer } from '../../src/lib/cloze';
import type {
  DictionaryLookupResult,
  DictionaryLookupRuntimeResult,
} from '../../src/shared/dictionary';
import type { PronunciationResult } from '../../src/shared/model';
import {
  reviewGrades,
  type CardKind,
  type ClozeQueueCard,
  type GradeCardResult,
  type ReviewGrade,
  type ReviewQueue,
  type ReviewQueueCard,
} from '../../src/shared/review';
import { LookupDetail, type DictionaryFeedback } from './DictionaryPanel';
import { IpaLine } from './IpaLine';
import { emptyIpa, requestEntryIpa, withAiFallback, type EntryIpa } from './ipa-lookup';

type KindFilter = 'all' | CardKind;

const gradeLabels: Record<ReviewGrade, string> = {
  again: 'Again',
  hard: 'Hard',
  good: 'Good',
  easy: 'Easy',
};

function cardKey(card: ReviewQueueCard): string {
  return card.cardKind === 'cloze' ? `cloze:${card.clozeId}` : `word:${card.entryId}`;
}

function ClozePrompt({ card, revealed }: { card: ClozeQueueCard; revealed: boolean }) {
  if (!revealed) {
    return <p className="review-prompt">{blankedSentence(card.tokens, card)}</p>;
  }

  const before = card.tokens.slice(0, card.tokenStart).join(' ');
  const after = card.tokens.slice(card.tokenEnd).join(' ');
  return (
    <p className="review-prompt">
      {before && <>{before} </>}
      <mark>{clozeAnswer(card.tokens, card)}</mark>
      {after && <> {after}</>}
    </p>
  );
}

/**
 * Read-only. Review issues no network request and shows no request buttons, so
 * a study session stays fast and free while enrichment done earlier in the
 * Collection view pays off exactly when recall is being tested.
 */
function ReviewEnrichment({ card }: { card: ReviewQueueCard }) {
  const translation = card.aiTranslation || card.googleTranslation;
  if (!translation && !card.aiMeaning) return null;

  return (
    <dl className="review-enrichment">
      {translation && (
        <div>
          <dt>Translation</dt>
          <dd aria-label="Translation">{translation}</dd>
        </div>
      )}
      {card.aiMeaning && (
        <div>
          <dt>Meaning</dt>
          <dd aria-label="Meaning">{card.aiMeaning}</dd>
        </div>
      )}
    </dl>
  );
}

// The queue is refetched whenever a session drains, so a malformed response is
// no longer a mount-only risk. Validate before storing it: the empty view reads
// the counters directly, and `undefined` there would take the tab down.
function isReviewQueue(value: unknown): value is ReviewQueue {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const candidate = value as ReviewQueue;
  const numericKeys: Array<keyof ReviewQueue> = [
    'dueCount', 'newAdmitted', 'newAllowanceRemaining',
  ];
  return Array.isArray(candidate.cards)
    && numericKeys.every((key) => typeof candidate[key] === 'number')
    && (candidate.nextDue === null || typeof candidate.nextDue === 'number');
}

export function ReviewView() {
  const [queue, setQueue] = useState<ReviewQueue | null>(null);
  const [filter, setFilter] = useState<KindFilter>('all');
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [error, setError] = useState('');
  const [grading, setGrading] = useState(false);
  const [lookupResult, setLookupResult] = useState<DictionaryLookupResult | null>(null);
  const [dictionaryFeedback, setDictionaryFeedback] = useState<DictionaryFeedback | null>(null);
  const lookupGeneration = useRef(0);
  const [entryIpa, setEntryIpa] = useState<EntryIpa>(emptyIpa());
  const ipaGeneration = useRef(0);

  const resetLookup = () => {
    lookupGeneration.current += 1;
    setLookupResult(null);
    setDictionaryFeedback(null);
  };

  const loadQueue = async () => {
    try {
      const result: unknown = await browser.runtime.sendMessage({
        type: 'list-review-queue',
      });
      if (!isReviewQueue(result)) {
        setError('Could not load the review queue.');
        return;
      }
      setQueue(result);
      setIndex(0);
    } catch {
      setError('Could not load the review queue.');
    }
  };

  useEffect(() => {
    void loadQueue();
  }, []);

  const visible = useMemo(
    () => (queue?.cards ?? []).filter(
      (card) => filter === 'all' || card.cardKind === filter,
    ),
    [queue, filter],
  );
  const current = visible[index] ?? null;
  const currentWordId = current?.cardKind === 'word' ? current.entryId : null;

  useEffect(() => {
    const generation = ipaGeneration.current + 1;
    ipaGeneration.current = generation;
    setEntryIpa(emptyIpa());
    if (currentWordId === null) return;

    void requestEntryIpa(currentWordId).then((result) => {
      if (generation === ipaGeneration.current) setEntryIpa(result);
    });
  }, [currentWordId]);

  const grade = async (value: ReviewGrade) => {
    if (!current || grading) return;

    setGrading(true);
    setError('');
    try {
      const result = await browser.runtime.sendMessage({
        type: 'grade-card',
        entryId: current.entryId,
        ...(current.cardKind === 'cloze' ? { clozeId: current.clozeId } : {}),
        grade: value,
      }) as GradeCardResult;

      setRevealed(false);
      resetLookup();
      if (!result.ok) {
        setError('That card is no longer available.');
        const key = cardKey(current);
        setQueue((value) => value === null ? value : {
          ...value,
          cards: value.cards.filter((card) => cardKey(card) !== key),
        });
        return;
      }
      // Grading the last card drains the session, and every server-derived
      // number travels with the queue: the due total, both new-card counters,
      // and `nextDue`. Refetching here keeps the exhausted view honest — the
      // card you just graded `Again` is due in a minute, and a stale `nextDue`
      // computed at mount would not know that. It also picks up cards that came
      // due during a long session, and entries archived on the Collection tab.
      if (index + 1 >= visible.length) await loadQueue();
      else setIndex((value) => value + 1);
    } catch {
      setError('Could not save that grade.');
    } finally {
      setGrading(false);
    }
  };

  const lookupDictionary = async () => {
    if (!current || current.cardKind !== 'word') return;

    const generation = lookupGeneration.current + 1;
    lookupGeneration.current = generation;
    setDictionaryFeedback(null);
    setLookupResult(null);
    try {
      const result = await browser.runtime.sendMessage({
        type: 'lookup-dictionary', entryId: current.entryId,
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

  const playPronunciation = async () => {
    if (!current || current.cardKind !== 'word') return;

    const generation = lookupGeneration.current;
    setDictionaryFeedback(null);
    try {
      const result = await browser.runtime.sendMessage({
        type: 'play-pronunciation', entryId: current.entryId,
      }) as PronunciationResult;
      if (generation !== lookupGeneration.current) return;

      if (result.ok) {
        setDictionaryFeedback({ kind: 'success', message: 'Pronunciation started.' });
      } else if (result.code === 'TTS_UNAVAILABLE') {
        setDictionaryFeedback({ kind: 'error', message: 'Pronunciation is not available on this device.' });
      } else {
        setDictionaryFeedback({ kind: 'error', message: 'Could not play pronunciation.' });
      }
    } catch {
      if (generation !== lookupGeneration.current) return;
      setDictionaryFeedback({ kind: 'error', message: 'Could not play pronunciation.' });
    }
  };

  return (
    <section className="review-view" aria-label="Review">
      <div className="review-header">
        <h2>Review</h2>
      </div>
      <div className="review-controls">
        <label>
          Card type
          <select
            value={filter}
            disabled={grading}
            onChange={(event) => {
              setFilter(event.target.value as KindFilter);
              setIndex(0);
              setRevealed(false);
              setError('');
              resetLookup();
            }}
          >
            <option value="all">All cards</option>
            <option value="word">Words</option>
            <option value="cloze">Clozes</option>
          </select>
        </label>
        {queue && (
          // The progress cue is this sentence restyled, not a new number: it
          // carries its meaning in visible words and needs no `aria-label`,
          // which a browser would discard on a `p` anyway.
          <p className="review-progress">
            {queue.dueCount} due · {queue.newAdmitted} new in this session ·
            {' '}{queue.newAllowanceRemaining} new still allowed today
          </p>
        )}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="review-stage">
      {current ? (
        <article className="review-card">
          <p className="review-card-kind">
            {current.cardKind === 'word' ? 'Word or phrase' : 'Sentence cloze'}
          </p>
          {current.cardKind === 'word' ? (
            <>
              <p className="review-prompt">{current.text}</p>
              {/* Deliberately visible before the reveal. The answer being
                  tested is the Vietnamese meaning; how the prompt is
                  pronounced is an attribute of the question. */}
              <IpaLine {...withAiFallback(entryIpa, current.aiIpa)} />
            </>
          ) : (
            <ClozePrompt card={current} revealed={revealed} />
          )}
          {revealed ? (
            <>
              {current.note && <p>{current.note}</p>}
              {current.surrounding && <blockquote>{current.surrounding}</blockquote>}
              <ReviewEnrichment card={current} />
              {current.cardKind === 'word' && (
                <>
                  <div className="dictionary-actions">
                    <button type="button" onClick={() => void lookupDictionary()}>Look up dictionary</button>
                    <button type="button" onClick={() => void playPronunciation()}>Play pronunciation</button>
                  </div>
                  {dictionaryFeedback && (
                    <p
                      className={dictionaryFeedback.kind === 'error' ? 'error' : 'success'}
                      role={dictionaryFeedback.kind === 'error' ? 'alert' : 'status'}
                    >
                      {dictionaryFeedback.message}
                    </p>
                  )}
                  {lookupResult && <LookupDetail result={lookupResult} />}
                </>
              )}
              <div className="review-grades">
                {reviewGrades.map((value) => (
                  <button
                    className={`review-grade review-grade--${value}`}
                    key={value}
                    type="button"
                    onClick={() => void grade(value)}
                    disabled={grading}
                  >
                    {gradeLabels[value]}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <button
              className="review-primary-action"
              type="button"
              onClick={() => setRevealed(true)}
            >
              Show answer
            </button>
          )}
        </article>
      ) : (
        <div className="review-empty">
          <p>
            {queue !== null && queue.newAllowanceRemaining === 0 && queue.cards.length === 0
              ? 'Daily new-card limit reached.'
              : 'Nothing is due right now.'}
          </p>
          {queue?.nextDue != null && (
            <p>
              Next card is due{' '}
              <time dateTime={new Date(queue.nextDue).toISOString()}>
                {new Date(queue.nextDue).toLocaleString()}
              </time>
              .
            </p>
          )}
        </div>
      )}
      </div>
    </section>
  );
}
