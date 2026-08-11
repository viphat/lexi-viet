import { describe, expect, it } from 'vitest';
import { dedupLemma, lemmaCandidates } from '../src/lib/lemma';

describe('dedupLemma', () => {
  it.each([
    ['clozes', 'cloze'],
    ['houses', 'house'],
    ['cats', 'cat'],
    ['runs', 'run'],
    ['boxes', 'box'],
    ['watches', 'watch'],
    ['dishes', 'dish'],
    ['glasses', 'glass'],
    ['buzzes', 'buzz'],
    ['cities', 'city'],
    ['studies', 'study'],
    ['flies', 'fly'],
    ['ties', 'tie'],
    ['topics', 'topic'],
  ])('derives %s -> %s', (word, expected) => {
    expect(dedupLemma(word)).toBe(expected);
  });

  it.each([
    ['class'], ['focus'], ['basis'], ['bus'], ['gas'], ['its'], ['yes'],
    ['news'], ['species'], ['does'], ['goes'], ['always'], ['physics'],
  ])('leaves %s alone', (word) => {
    expect(dedupLemma(word)).toBe(word);
  });

  it('declines the suffixes that have no single right answer', () => {
    expect(dedupLemma('running')).toBe('running');
    expect(dedupLemma('willing')).toBe('willing');
    expect(dedupLemma('stopped')).toBe('stopped');
  });

  it('normalizes before deriving', () => {
    expect(dedupLemma('  Clozes  ')).toBe('cloze');
  });

  it('leaves a phrase alone', () => {
    expect(dedupLemma('take into account')).toBe('take into account');
  });

  it('is idempotent', () => {
    for (const word of ['clozes', 'cities', 'running', 'bus', 'take into account']) {
      expect(dedupLemma(dedupLemma(word))).toBe(dedupLemma(word));
    }
  });
});

describe('lemmaCandidates', () => {
  it('offers both readings of an ambiguous plural', () => {
    expect(lemmaCandidates('clozes')).toEqual(['cloze', 'cloz']);
    expect(lemmaCandidates('buses')).toEqual(['buse', 'bus']);
  });

  it('offers the doubled and undoubled readings of -ing, stem first', () => {
    expect(lemmaCandidates('willing')).toEqual(['will', 'wil', 'wille']);
    expect(lemmaCandidates('running')).toEqual(['runn', 'run', 'runne']);
    expect(lemmaCandidates('making')).toEqual(['mak', 'make']);
  });

  it('handles -ed, including the dropped-e and -ied forms', () => {
    expect(lemmaCandidates('wanted')).toEqual(['want', 'wante']);
    expect(lemmaCandidates('stopped')).toEqual(['stopp', 'stop', 'stoppe']);
    expect(lemmaCandidates('used')).toEqual(['use']);
    expect(lemmaCandidates('tried')).toEqual(['try']);
    expect(lemmaCandidates('died')).toEqual(['die']);
  });

  it('offers nothing for a stem too short to be a word', () => {
    expect(lemmaCandidates('thing')).toEqual([]);
    expect(lemmaCandidates('red')).toEqual([]);
  });

  it('offers nothing for comparatives, which are deliberately excluded', () => {
    expect(lemmaCandidates('corner')).toEqual([]);
    expect(lemmaCandidates('bigger')).toEqual([]);
  });

  it('offers nothing for a phrase', () => {
    expect(lemmaCandidates('take into account')).toEqual([]);
  });
});
