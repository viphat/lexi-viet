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

  const voiceName = voices.find(({ lang, remote, voiceName }) =>
    lang?.toLowerCase().startsWith('en')
    && remote !== true
    && Boolean(voiceName?.trim()),
  )?.voiceName;
  if (!voiceName) return { ok: false, code: 'TTS_UNAVAILABLE' };

  try {
    await browser.tts.speak(text, { lang: 'en-US', voiceName });
    return { ok: true };
  } catch {
    return { ok: false, code: 'TTS_FAILED' };
  }
}
