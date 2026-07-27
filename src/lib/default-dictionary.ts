import type { ActiveDictionary } from '../shared/dictionary';

export type DefaultDictionaryLoadResult =
  | { ok: true; dictionary: ActiveDictionary }
  | { ok: false; code: 'DEFAULT_UNAVAILABLE' };

export async function loadDefaultDictionary(): Promise<DefaultDictionaryLoadResult> {
  return { ok: false, code: 'DEFAULT_UNAVAILABLE' };
}
