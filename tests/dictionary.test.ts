import { describe, expect, it } from 'vitest';
import {
  buildDictionaryIndex, dictionaryLemmaKeys, lookupDictionary, lookupIpa, parseDictionaryDocument,
} from '../src/lib/dictionary';
import { maxIpaLength, type DictionaryDocumentV1 } from '../src/shared/dictionary';

const text = JSON.stringify({
  format: 'lexiviet.dictionary', version: 1,
  source: { name: 'Test', attribution: 'Test attribution', license: 'Test licence' },
  entries: [
    { headword: 'take into account', senses: [{ meanings: ['cân nhắc'] }] },
    { headword: 'run', inflections: ['running'], senses: [{ meanings: ['chạy'] }] },
    { headword: 'account', senses: [{ meanings: ['tài khoản'] }] },
  ],
});

describe('dictionary parsing and lookup', () => {
  it('rejects malformed JSON and unsupported document versions', () => {
    expect(parseDictionaryDocument('{')).toEqual({ ok: false, code: 'INVALID_JSON' });
    expect(parseDictionaryDocument(JSON.stringify({ format: 'lexiviet.dictionary', version: 2 })))
      .toEqual({ ok: false, code: 'UNSUPPORTED_DOCUMENT' });
  });

  it.each([
    ['name', ''],
    ['attribution', '   '],
    ['license', 1],
  ])('rejects invalid source %s attribution', (field, invalidValue) => {
    const document = JSON.parse(text) as Record<string, unknown>;
    document.source = {
      name: 'Test',
      attribution: 'Test attribution',
      license: 'Test licence',
      [field]: invalidValue,
    };

    expect(parseDictionaryDocument(JSON.stringify(document)))
      .toEqual({ ok: false, code: 'INVALID_ENTRY' });
  });

  it.each([
    { headword: '', senses: [{ meanings: ['nghĩa'] }] },
    { headword: 'word', senses: [] },
    { headword: 'word', senses: [{ meanings: [] }] },
    { headword: 'word', senses: [{ meanings: [' '] }] },
    { headword: 'word', senses: [{ meanings: ['nghĩa'], partOfSpeech: '' }] },
    { headword: 'word', senses: [{ meanings: ['nghĩa'] }], inflections: [''] },
  ])('rejects an invalid entry %#', (entry) => {
    const document = JSON.parse(text) as Record<string, unknown>;
    document.entries = [entry];

    expect(parseDictionaryDocument(JSON.stringify(document)))
      .toEqual({ ok: false, code: 'INVALID_ENTRY' });
  });

  it('prefers a phrase headword over its components', () => {
    const parsed = parseDictionaryDocument(text);
    if (!parsed.ok) throw new Error('expected valid document');
    expect(lookupDictionary(buildDictionaryIndex(parsed.document, 'imported', 1), 'take into account'))
      .toMatchObject({ kind: 'exact', headword: 'take into account' });
  });

  it('labels a single-word inflection as a base form', () => {
    const parsed = parseDictionaryDocument(text);
    if (!parsed.ok) throw new Error('expected valid document');
    expect(lookupDictionary(buildDictionaryIndex(parsed.document, 'imported', 1), 'running'))
      .toMatchObject({ kind: 'base-form', headword: 'run' });
  });

  it('returns an exact single-word headword', () => {
    const parsed = parseDictionaryDocument(text);
    if (!parsed.ok) throw new Error('expected valid document');

    expect(lookupDictionary(buildDictionaryIndex(parsed.document, 'imported', 1), 'RUN'))
      .toEqual({
        kind: 'exact',
        query: 'RUN',
        headword: 'run',
        senses: [{ meanings: ['chạy'] }],
      });
  });

  it('returns component headwords and base forms in source-text order', () => {
    const parsed = parseDictionaryDocument(text);
    if (!parsed.ok) throw new Error('expected valid document');

    expect(lookupDictionary(buildDictionaryIndex(parsed.document, 'imported', 1), 'running account missing'))
      .toEqual({
        kind: 'component',
        query: 'running account missing',
        matches: [
          {
            kind: 'component-base-form',
            query: 'running',
            headword: 'run',
            senses: [{ meanings: ['chạy'] }],
          },
          {
            kind: 'component',
            query: 'account',
            headword: 'account',
            senses: [{ meanings: ['tài khoản'] }],
          },
        ],
      });
  });

  it('does not use component fallback for a single unmatched word', () => {
    const parsed = parseDictionaryDocument(text);
    if (!parsed.ok) throw new Error('expected valid document');

    expect(lookupDictionary(buildDictionaryIndex(parsed.document, 'imported', 1), 'missing'))
      .toEqual({ kind: 'none', query: 'missing' });
  });

  it('preserves punctuation as part of normalized lookup keys', () => {
    const punctuationText = JSON.stringify({
      format: 'lexiviet.dictionary',
      version: 1,
      source: { name: 'Test', attribution: 'Test attribution', license: 'Test licence' },
      entries: [{ headword: 'run!', senses: [{ meanings: ['chạy!'] }] }],
    });
    const parsed = parseDictionaryDocument(punctuationText);
    if (!parsed.ok) throw new Error('expected valid document');
    const index = buildDictionaryIndex(parsed.document, 'imported', 1);

    expect(lookupDictionary(index, 'RUN!')).toMatchObject({ kind: 'exact', headword: 'run!' });
    expect(lookupDictionary(index, 'run')).toEqual({ kind: 'none', query: 'run' });
  });

  it('preserves validated source strings as plain serializable data', () => {
    const plainTextDocument = JSON.stringify({
      format: 'lexiviet.dictionary',
      version: 1,
      source: {
        name: '<img src=x onerror=alert(1)>',
        attribution: '**not Markdown**',
        license: ' javascript:alert(1) ',
      },
      entries: [{
        headword: '<b>word</b>',
        inflections: ['<i>words</i>'],
        senses: [{ meanings: ['<script>alert(1)</script>'], partOfSpeech: '<em>noun</em>' }],
      }],
    });
    const parsed = parseDictionaryDocument(plainTextDocument);
    if (!parsed.ok) throw new Error('expected valid document');
    const index = buildDictionaryIndex(parsed.document, 'imported', 42);

    expect(parsed.document.source).toEqual({
      name: '<img src=x onerror=alert(1)>',
      attribution: '**not Markdown**',
      license: ' javascript:alert(1) ',
    });
    expect(lookupDictionary(index, '<I>WORDS</I>')).toEqual({
      kind: 'base-form',
      query: '<I>WORDS</I>',
      headword: '<b>word</b>',
      senses: [{ meanings: ['<script>alert(1)</script>'], partOfSpeech: '<em>noun</em>' }],
    });
    expect(JSON.parse(JSON.stringify(index))).toMatchObject({
      source: 'imported',
      activatedAt: 42,
      entryCount: 1,
    });
  });

  it('does not mutate the parsed document during lookup', () => {
    const parsed = parseDictionaryDocument(text);
    if (!parsed.ok) throw new Error('expected valid document');
    const before = JSON.stringify(parsed.document);

    lookupDictionary(buildDictionaryIndex(parsed.document, 'imported', 1), 'running account');

    expect(JSON.stringify(parsed.document)).toBe(before);
  });

  it('indexes prototype-shaped text without exposing object prototypes', () => {
    const document: DictionaryDocumentV1 = {
      format: 'lexiviet.dictionary',
      version: 1,
      source: { name: 'Test', attribution: 'Test attribution', license: 'Test licence' },
      entries: [{ headword: '__proto__', senses: [{ meanings: ['prototype'] }] }],
    };
    const parsed = parseDictionaryDocument(JSON.stringify(document));
    if (!parsed.ok) throw new Error('expected valid document');

    expect(lookupDictionary(buildDictionaryIndex(parsed.document, 'imported', 1), '__proto__'))
      .toMatchObject({ kind: 'exact', headword: '__proto__' });
  });

  it('rejects a document with duplicate normalized keys without producing an index', () => {
    expect(parseDictionaryDocument(text.replace('"account"', '"RUNNING"')))
      .toEqual({ ok: false, code: 'DUPLICATE_KEY' });
  });

  it('rejects duplicate keys after NFKC, apostrophe, whitespace, and case normalization', () => {
    const document = {
      format: 'lexiviet.dictionary',
      version: 1,
      source: { name: 'Test', attribution: 'Test attribution', license: 'Test licence' },
      entries: [
        { headword: "don't", senses: [{ meanings: ['không'] }] },
        { headword: 'ＤＯＮ’T', senses: [{ meanings: ['trùng'] }] },
      ],
    };

    expect(parseDictionaryDocument(JSON.stringify(document)))
      .toEqual({ ok: false, code: 'DUPLICATE_KEY' });
  });

  const ipaDocument = (ipa: unknown) => JSON.stringify({
    format: 'lexiviet.dictionary', version: 1,
    source: { name: 'Test', attribution: 'Test attribution', license: 'Test licence' },
    entries: [{ headword: 'word', senses: [{ meanings: ['từ'] }], ipa }],
  });

  it('accepts one or two labeled transcriptions', () => {
    const result = parseDictionaryDocument(ipaDocument([
      { label: 'US', value: '/wɝd/' },
      { label: 'UK', value: '/wɜːd/' },
    ]));

    expect(result.ok).toBe(true);
    expect(result.ok && result.document.entries[0].ipa).toEqual([
      { label: 'US', value: '/wɝd/' },
      { label: 'UK', value: '/wɜːd/' },
    ]);
  });

  it('accepts a lone General transcription', () => {
    const result = parseDictionaryDocument(ipaDocument([{ label: 'General', value: '/wɜːd/' }]));

    expect(result.ok && result.document.entries[0].ipa)
      .toEqual([{ label: 'General', value: '/wɜːd/' }]);
  });

  it('imports an entry that carries no ipa field at all', () => {
    const result = parseDictionaryDocument(ipaDocument(undefined));

    expect(result.ok).toBe(true);
    expect(result.ok && 'ipa' in result.document.entries[0]).toBe(false);
  });

  it('keeps a transcription of exactly the maximum length', () => {
    const atBound = '/'.padEnd(maxIpaLength, 'a');

    expect(parseDictionaryDocument(ipaDocument([{ label: 'US', value: atBound }])).ok).toBe(true);
  });

  it.each([
    ['a non-array', '/wɝd/'],
    ['an empty array', []],
    ['three items', [
      { label: 'US', value: '/a/' },
      { label: 'UK', value: '/b/' },
      { label: 'General', value: '/c/' },
    ]],
    ['a non-record item', ['/wɝd/']],
    ['an unknown label', [{ label: 'AU', value: '/wɝd/' }]],
    ['a missing value', [{ label: 'US' }]],
    ['a blank value', [{ label: 'US', value: '   ' }]],
    ['an over-length value', [{ label: 'US', value: '/'.padEnd(maxIpaLength + 1, 'a') }]],
    ['duplicate labels', [{ label: 'US', value: '/a/' }, { label: 'US', value: '/b/' }]],
    ['General mixed with a region', [
      { label: 'General', value: '/a/' },
      { label: 'US', value: '/b/' },
    ]],
  ])('rejects %s as an invalid entry', (_description, ipa) => {
    expect(parseDictionaryDocument(ipaDocument(ipa)))
      .toEqual({ ok: false, code: 'INVALID_ENTRY' });
  });

  const ipaIndexDocument = {
    format: 'lexiviet.dictionary' as const,
    version: 1 as const,
    source: { name: 'Test', attribution: 'Test attribution', license: 'Test licence' },
    entries: [
      { headword: 'account', senses: [{ meanings: ['tài khoản'] }], ipa: [{ label: 'US' as const, value: '/əˈkaʊnt/' }] },
      { headword: 'take', inflections: ['taking'], senses: [{ meanings: ['lấy'] }], ipa: [{ label: 'US' as const, value: '/teɪk/' }] },
      { headword: 'into', senses: [{ meanings: ['vào'] }] },
      { headword: 'take into account', senses: [{ meanings: ['cân nhắc'] }] },
      { headword: 'bear in mind', senses: [{ meanings: ['ghi nhớ'] }], ipa: [{ label: 'UK' as const, value: '/bɛː ɪn maɪnd/' }] },
    ],
  };

  const ipaIndex = () => buildDictionaryIndex(ipaIndexDocument, 'imported', 1);

  it('carries the entry ipa onto an exact match', () => {
    const result = lookupDictionary(ipaIndex(), 'Account');

    expect(result.kind).toBe('exact');
    expect(result.kind === 'exact' && result.ipa).toEqual([{ label: 'US', value: '/əˈkaʊnt/' }]);
  });

  it('hands out a copy a caller cannot use to corrupt the index', () => {
    const index = ipaIndex();
    const result = lookupDictionary(index, 'account');

    if (result.kind !== 'exact' || !result.ipa) throw new Error('expected an exact match with ipa');
    result.ipa[0].value = 'mutated';
    result.ipa.push({ label: 'UK', value: 'added' });

    expect(index.headwords.account.ipa).toEqual([{ label: 'US', value: '/əˈkaʊnt/' }]);
  });

  it('hands out senses a caller cannot use to corrupt the index', () => {
    const index = ipaIndex();
    const result = lookupDictionary(index, 'account');

    if (result.kind !== 'exact') throw new Error('expected an exact match');
    result.senses[0].meanings[0] = 'mutated';
    result.senses[0].meanings.push('added');
    result.senses.push({ meanings: ['injected'] });

    expect(lookupDictionary(index, 'account')).toMatchObject({
      senses: [{ meanings: ['tài khoản'] }],
    });
  });

  it('returns the headword transcription of a phrase and no component chips', () => {
    expect(lookupIpa(ipaIndex(), 'bear in mind')).toEqual({
      headwordIpa: [{ label: 'UK', value: '/bɛː ɪn maɪnd/' }],
      componentIpa: [],
    });
  });

  it('falls through to component chips for a phrase headword with no transcription', () => {
    expect(lookupIpa(ipaIndex(), 'take into account')).toEqual({
      headwordIpa: [],
      componentIpa: [
        { query: 'take', ipa: { label: 'US', value: '/teɪk/' } },
        { query: 'account', ipa: { label: 'US', value: '/əˈkaʊnt/' } },
      ],
    });
  });

  it('resolves an inflected component to its base form transcription', () => {
    expect(lookupIpa(ipaIndex(), 'taking account')).toEqual({
      headwordIpa: [],
      componentIpa: [
        { query: 'taking', ipa: { label: 'US', value: '/teɪk/' } },
        { query: 'account', ipa: { label: 'US', value: '/əˈkaʊnt/' } },
      ],
    });
  });

  // A component chip shows one transcription and no region label, so which of an
  // entry's two the chip carries is a decision rather than an accident. US wins,
  // then UK, then General — the same order the converter emits.
  const preferenceDocument = {
    format: 'lexiviet.dictionary' as const,
    version: 1 as const,
    source: { name: 'Test', attribution: 'Test attribution', license: 'Test licence' },
    entries: [
      {
        headword: 'through',
        senses: [{ meanings: ['qua'] }],
        ipa: [{ label: 'US' as const, value: '/θɹu/' }, { label: 'UK' as const, value: '/θɹuː/' }],
      },
      { headword: 'bath', senses: [{ meanings: ['bồn tắm'] }], ipa: [{ label: 'UK' as const, value: '/bɑːθ/' }] },
      { headword: 'here', senses: [{ meanings: ['đây'] }], ipa: [{ label: 'General' as const, value: '/hɪə/' }] },
      { headword: 'through bath here', senses: [{ meanings: ['không có nghĩa'] }] },
    ],
  };

  it('prefers US, then UK, then General for a component chip', () => {
    const index = buildDictionaryIndex(preferenceDocument, 'imported', 1);

    expect(lookupIpa(index, 'through bath here')).toEqual({
      headwordIpa: [],
      componentIpa: [
        { query: 'through', ipa: { label: 'US', value: '/θɹu/' } },
        { query: 'bath', ipa: { label: 'UK', value: '/bɑːθ/' } },
        { query: 'here', ipa: { label: 'General', value: '/hɪə/' } },
      ],
    });
  });

  it('reports nothing for a single word with no transcription and no chips', () => {
    expect(lookupIpa(ipaIndex(), 'into')).toEqual({ headwordIpa: [], componentIpa: [] });
    expect(lookupIpa(ipaIndex(), 'absent')).toEqual({ headwordIpa: [], componentIpa: [] });
    expect(lookupIpa(ipaIndex(), '   ')).toEqual({ headwordIpa: [], componentIpa: [] });
  });

  it('falls back to a derived bare form when both direct probes miss', () => {
    const parsed = parseDictionaryDocument(JSON.stringify({
      format: 'lexiviet.dictionary', version: 1,
      source: { name: 'Test', attribution: 'Test attribution', license: 'Test licence' },
      entries: [
        { headword: 'cloze', senses: [{ meanings: ['điền khuyết'] }] },
        { headword: 'will', senses: [{ meanings: ['sẽ'] }] },
        { headword: 'run', senses: [{ meanings: ['chạy'] }] },
      ],
    }));
    if (!parsed.ok) throw new Error('fixture failed to parse');
    const index = buildDictionaryIndex(parsed.document, 'imported', 1);

    expect(lookupDictionary(index, 'clozes')).toMatchObject({
      kind: 'base-form', query: 'clozes', headword: 'cloze',
    });
    // Candidate order decides: `will` is the stem, `wil` the undoubled form.
    expect(lookupDictionary(index, 'willing')).toMatchObject({
      kind: 'base-form', headword: 'will',
    });
    // The reverse: `runn` is not a headword, so the undoubled form wins.
    expect(lookupDictionary(index, 'running')).toMatchObject({
      kind: 'base-form', headword: 'run',
    });
    expect(lookupDictionary(index, 'zzzles')).toEqual({ kind: 'none', query: 'zzzles' });
  });

  it('resolves an unlisted -ves plural to its -f headword', () => {
    const parsed = parseDictionaryDocument(JSON.stringify({
      format: 'lexiviet.dictionary', version: 1,
      source: { name: 'Test', attribution: 'Test attribution', license: 'Test licence' },
      entries: [{ headword: 'leaf', senses: [{ meanings: ['lá'] }] }],
    }));
    if (!parsed.ok) throw new Error('fixture failed to parse');
    const index = buildDictionaryIndex(parsed.document, 'imported', 1);

    expect(lookupDictionary(index, 'leaves')).toMatchObject({
      kind: 'base-form', query: 'leaves', headword: 'leaf',
    });
  });

  it('prefers the dictionary inflection table over a derived form', () => {
    const parsed = parseDictionaryDocument(JSON.stringify({
      format: 'lexiviet.dictionary', version: 1,
      source: { name: 'Test', attribution: 'Test attribution', license: 'Test licence' },
      entries: [
        { headword: 'boxis', inflections: ['boxes'], senses: [{ meanings: ['trục'] }] },
        // `boxes` derives to `box`, which IS a headword here, so a reversed probe
        // order would return `box` instead of `boxis`. Without this headword the
        // test passes even if the probes ran in the wrong order, because the
        // derived path would return nothing either way.
        { headword: 'box', senses: [{ meanings: ['rìu'] }] },
      ],
    }));
    if (!parsed.ok) throw new Error('fixture failed to parse');
    const index = buildDictionaryIndex(parsed.document, 'imported', 1);

    expect(lookupDictionary(index, 'boxes')).toMatchObject({ headword: 'boxis' });
  });

  it('derives a bare form for each component of a phrase', () => {
    const parsed = parseDictionaryDocument(JSON.stringify({
      format: 'lexiviet.dictionary', version: 1,
      source: { name: 'Test', attribution: 'Test attribution', license: 'Test licence' },
      entries: [{ headword: 'cloze', senses: [{ meanings: ['điền khuyết'] }] }],
    }));
    if (!parsed.ok) throw new Error('fixture failed to parse');
    const index = buildDictionaryIndex(parsed.document, 'imported', 1);

    expect(lookupDictionary(index, 'nested clozes')).toMatchObject({
      kind: 'component',
      matches: [{ kind: 'component-base-form', query: 'clozes', headword: 'cloze' }],
    });
  });

  it('lists every derived key the lookup can probe', () => {
    expect(dictionaryLemmaKeys('clozes')).toEqual(['cloze', 'cloz']);
    // Each component contributes its own candidates: `nested` -> `nest`/`neste`
    // (an ordinary dropped-e/undouble split) ahead of `clozes` -> `cloze`/`cloz`.
    expect(dictionaryLemmaKeys('nested clozes')).toEqual(['nest', 'neste', 'cloze', 'cloz']);
    expect(dictionaryLemmaKeys('run')).toEqual([]);
    expect(dictionaryLemmaKeys('   ')).toEqual([]);
  });
});
