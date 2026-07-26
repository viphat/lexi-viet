import { describe, expect, it } from 'vitest';
import { normalizeWordPhrase } from '../src/lib/normalize';

describe('normalizeWordPhrase', () => {
  it('normalizes casing, apostrophes, and whitespace', () => {
    expect(normalizeWordPhrase('  Take\u00a0into\u2019account  ')).toBe("take into'account");
  });

  it('keeps hyphens meaningful', () => {
    expect(normalizeWordPhrase('look-up')).not.toBe(normalizeWordPhrase('look up'));
  });
});
