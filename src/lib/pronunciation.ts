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

  const usable = voices.filter(({ lang, remote, voiceName }) =>
    lang?.toLowerCase().startsWith('en')
    && remote !== true
    && Boolean(voiceName?.trim()),
  );

  // `extensionId` is the id of the *extension* providing a voice, so a voice
  // from the OS speech engine has none — which is every voice Chrome reports on
  // macOS and Windows. Requiring one made pronunciation permanently unavailable
  // there, so it is a preference: pin the engine when a voice identifies one,
  // and otherwise let Chrome resolve the name against the native engine.
  const voice = usable.find(({ extensionId }) => Boolean(extensionId?.trim())) ?? usable[0];
  if (!voice?.voiceName) {
    return { ok: false, code: 'TTS_UNAVAILABLE' };
  }

  const engineId = voice.extensionId?.trim();
  try {
    await browser.tts.speak(text, {
      lang: 'en-US',
      voiceName: voice.voiceName,
      ...(engineId ? { extensionId: engineId } : {}),
    });
    return { ok: true };
  } catch {
    return { ok: false, code: 'TTS_FAILED' };
  }
}
