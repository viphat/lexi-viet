import { describe, expect, it } from 'vitest';
import { tokenizeSentence } from '../src/lib/tokenize';

describe('tokenizeSentence', () => {
  it('splits on whitespace runs and preserves punctuation verbatim', () => {
    expect(tokenizeSentence('  We take it\tinto  account, quickly.  ')).toEqual([
      'We', 'take', 'it', 'into', 'account,', 'quickly.',
    ]);
  });

  it('returns no tokens for blank text', () => {
    expect(tokenizeSentence('')).toEqual([]);
    expect(tokenizeSentence('   \t\n ')).toEqual([]);
  });

  it('is deterministic, so a stored token index always resolves to the same token', () => {
    const text = 'She looked up the word again.';
    expect(tokenizeSentence(text)).toEqual(tokenizeSentence(text));
    expect(tokenizeSentence(text)[2]).toBe('up');
  });
});
