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
    for (const word of ['clozes', 'cities', 'running', 'bus', 'take into account', 'glasses', 'kisses']) {
      expect(dedupLemma(dedupLemma(word))).toBe(dedupLemma(word));
    }
  });

  it('is inert on a plural whose extra reading is now offered', () => {
    expect(dedupLemma('movies')).toBe('movy');
  });

  it('declines -ves, which has no single defensible answer', () => {
    expect(dedupLemma('leaves')).toBe('leaves');
    expect(dedupLemma('knives')).toBe('knives');
    expect(dedupLemma('lives')).toBe('lives');
  });
});

describe('lemmaCandidates', () => {
  it('offers both readings of an ambiguous plural', () => {
    expect(lemmaCandidates('clozes')).toEqual(['cloze', 'cloz']);
    expect(lemmaCandidates('buses')).toEqual(['buse', 'bus']);
  });

  it('offers both readings of -ies', () => {
    expect(lemmaCandidates('movies')).toEqual(['movy', 'movie']);
    expect(lemmaCandidates('cookies')).toEqual(['cooky', 'cookie']);
    expect(lemmaCandidates('cities')).toEqual(['city', 'citie']);
    expect(lemmaCandidates('ties')).toEqual(['tie']);
  });

  it('offers the doubled and undoubled readings of -ing, stem first', () => {
    expect(lemmaCandidates('willing')).toEqual(['will', 'wil', 'wille']);
    expect(lemmaCandidates('running')).toEqual(['runn', 'run', 'runne']);
    expect(lemmaCandidates('making')).toEqual(['make', 'mak']);
  });

  it('prefers the dropped-e reading on an undoubled CVC stem', () => {
    expect(lemmaCandidates('noted')).toEqual(['note', 'not']);
    expect(lemmaCandidates('riding')).toEqual(['ride', 'rid']);
    expect(lemmaCandidates('hoping')).toEqual(['hope', 'hop']);
  });

  it('does not prefer dropped-e when the stem ends in w, x, or y', () => {
    expect(lemmaCandidates('fixed')).toEqual(['fix', 'fixe']);
    expect(lemmaCandidates('played')).toEqual(['play', 'playe']);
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

  it('offers the -f/-fe readings before the plain -s reading for -ves', () => {
    expect(lemmaCandidates('leaves')).toEqual(['leaf', 'leafe', 'leave']);
    expect(lemmaCandidates('knives')).toEqual(['knif', 'knife', 'knive']);
    expect(lemmaCandidates('halves')).toEqual(['half', 'halfe', 'halve']);
  });

  it('still reaches the plain -s reading for a regular verb ending in -ves', () => {
    expect(lemmaCandidates('moves')).toEqual(['mof', 'mofe', 'move']);
  });
});
