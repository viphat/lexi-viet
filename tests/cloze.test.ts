import { describe, expect, it } from 'vitest';
import {
  blankedSentence,
  buildCloze,
  clozeAnswer,
  validateClozeRange,
} from '../src/lib/cloze';
import { tokenizeSentence } from '../src/lib/tokenize';
import type { Cloze } from '../src/shared/review';
import type { SentenceEntry } from '../src/shared/model';

const text = 'We take it into account every time.';
const tokens = tokenizeSentence(text);

const sentence = (clozes: Cloze[] = []): SentenceEntry => ({
  kind: 'sentence',
  id: 'sentence-1',
  text,
  note: '',
  tags: [],
  source: {
    sourceTitle: '', sourceUrl: '', sourceDomain: '', surrounding: '', capturedAt: 1,
  },
  createdAt: 1,
  updatedAt: 1,
  status: 'inbox',
  clozes,
});

describe('cloze rendering', () => {
  it('joins the span as the answer and replaces it with the blank marker', () => {
    const span = { tokenStart: 1, tokenEnd: 4 };
    expect(clozeAnswer(tokens, span)).toBe('take it into');
    expect(blankedSentence(tokens, span)).toBe('We [...] account every time.');
  });

  it('renders a span at the start and at the end without stray spaces', () => {
    expect(blankedSentence(tokens, { tokenStart: 0, tokenEnd: 1 }))
      .toBe('[...] take it into account every time.');
    expect(blankedSentence(tokens, { tokenStart: 6, tokenEnd: 7 }))
      .toBe('We take it into account every [...]');
  });
});

describe('validateClozeRange', () => {
  it('accepts a contiguous span inside the sentence', () => {
    expect(validateClozeRange(sentence(), 1, 4)).toEqual({ ok: true });
  });

  it('rejects a reversed, fractional, or out-of-bounds span', () => {
    expect(validateClozeRange(sentence(), 4, 4)).toEqual({ ok: false, code: 'CLOZE_RANGE_INVALID' });
    expect(validateClozeRange(sentence(), 3, 2)).toEqual({ ok: false, code: 'CLOZE_RANGE_INVALID' });
    expect(validateClozeRange(sentence(), -1, 2)).toEqual({ ok: false, code: 'CLOZE_RANGE_INVALID' });
    expect(validateClozeRange(sentence(), 0, 99)).toEqual({ ok: false, code: 'CLOZE_RANGE_INVALID' });
    expect(validateClozeRange(sentence(), 0.5, 2)).toEqual({ ok: false, code: 'CLOZE_RANGE_INVALID' });
  });

  it('rejects a span covering every token', () => {
    expect(validateClozeRange(sentence(), 0, tokens.length))
      .toEqual({ ok: false, code: 'CLOZE_COVERS_SENTENCE' });
  });

  it('rejects an identical span but allows an overlapping one', () => {
    const existing = buildCloze(1, 4, 10);
    expect(validateClozeRange(sentence([existing]), 1, 4))
      .toEqual({ ok: false, code: 'CLOZE_DUPLICATE' });
    expect(validateClozeRange(sentence([existing]), 2, 5)).toEqual({ ok: true });
  });

  it('rejects an eleventh cloze on one sentence', () => {
    const existing = Array.from({ length: 10 }, (_, index) => buildCloze(index, index + 1, 10));
    expect(validateClozeRange(sentence(existing), 0, 2))
      .toEqual({ ok: false, code: 'CLOZE_LIMIT_REACHED' });
  });

  it('prefers the duplicate diagnosis over the limit when both hold', () => {
    const existing = Array.from({ length: 10 }, (_, index) => buildCloze(index, index + 1, 10));
    expect(validateClozeRange(sentence(existing), 2, 3))
      .toEqual({ ok: false, code: 'CLOZE_DUPLICATE' });
  });
});

describe('buildCloze', () => {
  it('creates a cloze with a fresh unseen card', () => {
    const cloze = buildCloze(1, 3, 500);
    expect(cloze).toMatchObject({ tokenStart: 1, tokenEnd: 3, createdAt: 500 });
    expect(cloze.review.state).toBe('new');
    expect(cloze.id).not.toBe(buildCloze(1, 3, 500).id);
  });
});
