export type AiProviderId = 'openai' | 'deepseek' | 'openrouter';

export interface AiProviderDescriptor {
  id: AiProviderId;
  label: string;
  /** Contributes exactly one optional host permission. Never learner input. */
  origin: string;
  endpoint: string;
  /**
   * Convenience default only. Vendor model IDs change faster than this
   * extension ships, so the model is a learner-editable string. A stale seed
   * surfaces as a recoverable PROVIDER_REJECTED and cannot corrupt stored data.
   */
  seedModel: string;
}

export const aiProviders: AiProviderDescriptor[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    origin: 'https://api.openai.com',
    endpoint: '/v1/chat/completions',
    seedModel: 'gpt-5.6-luna',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    origin: 'https://api.deepseek.com',
    endpoint: '/chat/completions',
    seedModel: 'deepseek-v4-flash',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    origin: 'https://openrouter.ai',
    endpoint: '/api/v1/chat/completions',
    seedModel: 'openai/gpt-5.6-luna',
  },
];

export function findProvider(id: string): AiProviderDescriptor | undefined {
  return aiProviders.find((provider) => provider.id === id);
}

export const translationOrigin = 'https://translate.googleapis.com';
export const translationEndpoint = '/translate_a/single';

export const maxTranslationInputLength = 1500;
export const maxAiInputLength = 2000;
export const aiMaxOutputTokens = 1000;
export const networkTimeoutMs = 30_000;

export interface GoogleTranslation {
  text: string;
  detectedSourceLanguage: string;
  requestedAt: number;
}

export interface AiInsight {
  meaning: string;
  partOfSpeech: string;
  /**
   * Optional, and deliberately not required for a valid insight. Annotations
   * already in storage were written before this field existed, and a model that
   * omits it still produced a usable reply. Absent rather than `''` when empty.
   */
  ipa?: string;
  usage: string;
  example: string;
  exampleTranslation: string;
}

export interface AiAnnotation {
  translation: string;
  /** null when the reply did not yield valid JSON; `rawText` holds it instead. */
  insight: AiInsight | null;
  rawText: string;
  provider: AiProviderId;
  model: string;
  requestedAt: number;
}

export interface AiSettings {
  provider: AiProviderId;
  model: string;
}

/**
 * A function, not a shared constant: a caller that mutates what it is handed
 * must not be able to corrupt the default for later callers.
 */
export function defaultAiSettings(): AiSettings {
  return { provider: aiProviders[0].id, model: aiProviders[0].seedModel };
}

export interface AiSettingsView {
  provider: AiProviderId;
  model: string;
  /** Never the key itself. */
  keyConfigured: boolean;
}

export type EnrichmentSlot = 'google' | 'ai';

export type EnrichmentErrorCode =
  | 'ENTRY_NOT_FOUND'
  | 'SLOT_OCCUPIED'
  | 'SLOT_EMPTY'
  | 'TEXT_TOO_LONG'
  | 'HOST_PERMISSION_DENIED'
  | 'AI_KEY_MISSING'
  | 'AI_KEY_REJECTED'
  | 'PROVIDER_RATE_LIMITED'
  | 'PROVIDER_REJECTED'
  | 'PROVIDER_UNAVAILABLE'
  | 'NETWORK_FAILED'
  | 'RESPONSE_UNREADABLE'
  | 'REQUEST_IN_FLIGHT';

export type NetErrorCode = Extract<
  EnrichmentErrorCode,
  | 'AI_KEY_REJECTED'
  | 'PROVIDER_RATE_LIMITED'
  | 'PROVIDER_REJECTED'
  | 'PROVIDER_UNAVAILABLE'
  | 'NETWORK_FAILED'
>;

export type NetResult =
  | { ok: true; body: string }
  | { ok: false; code: NetErrorCode };

export type TranslateEntryResult =
  | { ok: true; translation: GoogleTranslation }
  | { ok: false; code: EnrichmentErrorCode };

export type AiAnnotateResult =
  | { ok: true; annotation: AiAnnotation }
  | { ok: false; code: EnrichmentErrorCode };

export type ClearEnrichmentResult =
  | { ok: true }
  | { ok: false; code: EnrichmentErrorCode };

/**
 * A full `storage.local` refuses every write, so saving a provider or a key can
 * fail for a reason that has nothing to do with what was typed. It is a
 * separate code because the remedy is different: the learner has to free space,
 * not correct the field.
 */
export type AiWriteErrorCode = 'INVALID_AI_SETTING' | 'STORAGE_QUOTA_EXCEEDED';

export type AiSettingsResult =
  | { ok: true; settings: AiSettingsView }
  | { ok: false; code: AiWriteErrorCode };

export type AiKeyResult =
  | { ok: true }
  | { ok: false; code: AiWriteErrorCode };

export type EnrichmentRuntimeRequest =
  | { type: 'translate-entry'; entryId: string }
  | { type: 'ai-annotate-entry'; entryId: string }
  | { type: 'clear-enrichment'; entryId: string; slot: EnrichmentSlot }
  | { type: 'ai-settings' }
  | { type: 'update-ai-settings'; provider: AiProviderId; model: string }
  | { type: 'set-ai-key'; key: string }
  | { type: 'clear-ai-key' };
