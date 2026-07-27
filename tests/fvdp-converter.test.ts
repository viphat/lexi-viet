import { describe, expect, it } from 'vitest';

import { convertFvdpRows } from '../scripts/convert-fvdp.mjs';

describe('convertFvdpRows', () => {
  it('groups duplicate headwords into one V1 entry and preserves Vietnamese text', () => {
    expect(convertFvdpRows([
      'look up\t- tra cứu',
      'look up\t- tìm kiếm',
    ])).toMatchObject({
      format: 'lexiviet.dictionary',
      version: 1,
      source: { name: 'Free Vietnamese Dictionary Project (FVDP)' },
      entries: [{
        headword: 'look up',
        senses: [{ meanings: ['tra cứu', 'tìm kiếm'] }],
      }],
    });
  });
});
