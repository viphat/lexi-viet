import { browser, type Browser } from 'wxt/browser';
import type { PronunciationResult } from '../shared/model';

export async function playPronunciation(text: string): Promise<PronunciationResult> {
  if (!text.trim()) return { ok: false, code: 'TTS_FAILED' };

  let voices: Browser.tts.TtsVoice[];
  try {
    voices = await browser.tts.getVoices();
  } catch {
    return { ok: false, code: 'TTS_UNAVAILABLE' };
  }

  // `remote` is the locality guarantee, and it carries the whole privacy
  // invariant on its own: a cloud voice would ship the learner's saved words to
  // a third party.
  const voice = voices.find(({ lang, remote, voiceName }) =>
    lang?.toLowerCase().startsWith('en')
    && remote !== true
    && Boolean(voiceName?.trim()),
  );
  if (!voice?.voiceName) return { ok: false, code: 'TTS_UNAVAILABLE' };

  // `extensionId` identifies a voice supplied by a `ttsEngine` extension. A
  // native OS voice has none, and on macOS and Windows that is every voice
  // Chrome reports — so requiring one did not enforce locality, it removed
  // speech entirely on the platforms LexiViet runs on. It is still passed when
  // the platform gives us one, which is what stops a voice name duplicated
  // across engines from resolving to the other engine.
  const engine = voice.extensionId?.trim();

  try {
    await browser.tts.speak(text, {
      lang: 'en-US',
      voiceName: voice.voiceName,
      ...(engine ? { extensionId: engine } : {}),
    });
    return { ok: true };
  } catch {
    return { ok: false, code: 'TTS_FAILED' };
  }
}
