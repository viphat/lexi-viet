import type { SentenceEntry } from '../shared/model';
import {
  clozeBlankMarker,
  clozeLimitPerSentence,
  type Cloze,
  type ClozeErrorCode,
} from '../shared/review';
import { newCard } from './srs';
import { tokenizeSentence } from './tokenize';

export type ClozeSpan = Pick<Cloze, 'tokenStart' | 'tokenEnd'>;

export function clozeAnswer(tokens: string[], span: ClozeSpan): string {
  return tokens.slice(span.tokenStart, span.tokenEnd).join(' ');
}

export function blankedSentence(tokens: string[], span: ClozeSpan): string {
  return [
    ...tokens.slice(0, span.tokenStart),
    clozeBlankMarker,
    ...tokens.slice(span.tokenEnd),
  ].join(' ');
}

export function validateClozeRange(
  entry: SentenceEntry,
  tokenStart: number,
  tokenEnd: number,
): { ok: true } | { ok: false; code: ClozeErrorCode } {
  const tokenCount = tokenizeSentence(entry.text).length;
  const existing = entry.clozes ?? [];

  if (!Number.isInteger(tokenStart) || !Number.isInteger(tokenEnd)) {
    return { ok: false, code: 'CLOZE_RANGE_INVALID' };
  }
  if (tokenStart < 0 || tokenStart >= tokenEnd || tokenEnd > tokenCount) {
    return { ok: false, code: 'CLOZE_RANGE_INVALID' };
  }
  if (tokenStart === 0 && tokenEnd === tokenCount) {
    return { ok: false, code: 'CLOZE_COVERS_SENTENCE' };
  }
  if (existing.some((cloze) =>
    cloze.tokenStart === tokenStart && cloze.tokenEnd === tokenEnd,
  )) {
    return { ok: false, code: 'CLOZE_DUPLICATE' };
  }
  if (existing.length >= clozeLimitPerSentence) {
    return { ok: false, code: 'CLOZE_LIMIT_REACHED' };
  }

  return { ok: true };
}

export function buildCloze(
  tokenStart: number,
  tokenEnd: number,
  now: number,
): Cloze {
  return {
    id: crypto.randomUUID(),
    tokenStart,
    tokenEnd,
    createdAt: now,
    review: newCard(now),
  };
}
