import { useEffect, useMemo, useState } from 'react';
import { browser } from 'wxt/browser';
import { blankedSentence, clozeAnswer } from '../../src/lib/cloze';
import {
  reviewGrades,
  type CardKind,
  type ClozeQueueCard,
  type GradeCardResult,
  type ReviewGrade,
  type ReviewQueue,
  type ReviewQueueCard,
} from '../../src/shared/review';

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

export function ReviewView() {
  const [queue, setQueue] = useState<ReviewQueue | null>(null);
  const [filter, setFilter] = useState<KindFilter>('all');
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [error, setError] = useState('');
  const [grading, setGrading] = useState(false);

  useEffect(() => {
    void browser.runtime.sendMessage({ type: 'list-review-queue' })
      .then((result: ReviewQueue) => setQueue(result))
      .catch(() => setError('Could not load the review queue.'));
  }, []);

  const visible = useMemo(
    () => (queue?.cards ?? []).filter(
      (card) => filter === 'all' || card.cardKind === filter,
    ),
    [queue, filter],
  );
  const current = visible[index] ?? null;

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
      if (!result.ok) {
        setError('That card is no longer available.');
        const key = cardKey(current);
        setQueue((value) => value === null ? value : {
          ...value,
          cards: value.cards.filter((card) => cardKey(card) !== key),
        });
        return;
      }
      setIndex((value) => value + 1);
    } catch {
      setError('Could not save that grade.');
    } finally {
      setGrading(false);
    }
  };

  return (
    <section className="review-view" aria-label="Review">
      <div className="review-controls">
        <label>
          Card type
          <select
            value={filter}
            onChange={(event) => {
              setFilter(event.target.value as KindFilter);
              setIndex(0);
              setRevealed(false);
              setError('');
            }}
          >
            <option value="all">All cards</option>
            <option value="word">Words</option>
            <option value="cloze">Clozes</option>
          </select>
        </label>
        {queue && (
          <p className="review-counts">
            {queue.dueCount} due · {queue.newAdmitted} new in this session ·
            {' '}{queue.newAllowanceRemaining} new still allowed today
          </p>
        )}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {current ? (
        <article className="review-card">
          <p className="review-card-kind">
            {current.cardKind === 'word' ? 'Word or phrase' : 'Sentence cloze'}
          </p>
          {current.cardKind === 'word' ? (
            <p className="review-prompt">{current.text}</p>
          ) : (
            <ClozePrompt card={current} revealed={revealed} />
          )}
          {revealed ? (
            <>
              {current.cardKind === 'word' && (
                <>
                  {current.note && <p>{current.note}</p>}
                  {current.occurrences[0]?.surrounding && (
                    <blockquote>{current.occurrences[0].surrounding}</blockquote>
                  )}
                </>
              )}
              {current.cardKind === 'cloze' && current.source.surrounding && (
                <blockquote>{current.source.surrounding}</blockquote>
              )}
              <div className="review-grades">
                {reviewGrades.map((value) => (
                  <button key={value} type="button" onClick={() => void grade(value)} disabled={grading}>
                    {gradeLabels[value]}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <button type="button" onClick={() => setRevealed(true)}>Show answer</button>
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
    </section>
  );
}
