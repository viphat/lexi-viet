import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { playPronunciation } from '../src/lib/pronunciation';

beforeEach(() => {
  fakeBrowser.reset();
  chrome.tts = {
    getVoices: vi.fn(),
    speak: vi.fn(),
  } as unknown as typeof chrome.tts;
});

describe('playPronunciation', () => {
  it('requests speech with the first named local English voice', async () => {
    chrome.tts.getVoices = vi.fn().mockResolvedValue([
      { lang: 'vi-VN', voiceName: 'Vietnamese voice' },
      {
        lang: 'en-US',
        voiceName: 'First English voice',
        extensionId: 'remote-engine',
        remote: true,
      },
      {
        lang: 'en-GB',
        voiceName: 'First English voice',
        extensionId: 'local-engine',
        remote: false,
      },
      { lang: 'en-US', voiceName: 'Second English voice' },
    ]);
    chrome.tts.speak = vi.fn().mockResolvedValue(undefined);

    await expect(playPronunciation('take into account')).resolves.toEqual({ ok: true });
    expect(chrome.tts.speak).toHaveBeenCalledWith('take into account', {
      lang: 'en-US',
      voiceName: 'First English voice',
      extensionId: 'local-engine',
    });
  });

  it('returns unavailable when no named local English voice is reported', async () => {
    chrome.tts.getVoices = vi.fn().mockResolvedValue([
      { lang: 'vi-VN', voiceName: 'Vietnamese voice' },
      { lang: 'en-US', voiceName: 'Remote English voice', remote: true },
      { lang: 'en-AU', remote: false },
    ]);
    chrome.tts.speak = vi.fn().mockResolvedValue(undefined);

    await expect(playPronunciation('run')).resolves.toEqual({
      ok: false,
      code: 'TTS_UNAVAILABLE',
    });
    expect(chrome.tts.speak).not.toHaveBeenCalled();
  });

  // `extensionId` is "the ID of the extension providing this voice", so a voice
  // from the OS speech engine has none. Requiring one made pronunciation
  // impossible on macOS and Windows, where every voice Chrome reports is a
  // system voice: 43 English voices present, none selectable. The engine id
  // stays a preference (see the next test) so the duplicate-voice-name
  // protection still applies wherever an engine actually identifies itself.
  it('speaks with a native voice that reports no extension id', async () => {
    chrome.tts.getVoices = vi.fn().mockResolvedValue([
      { lang: 'en-US', voiceName: 'Alex', remote: false },
      { lang: 'en-GB', voiceName: 'Daniel', extensionId: '  ', remote: false },
    ]);
    chrome.tts.speak = vi.fn().mockResolvedValue(undefined);

    await expect(playPronunciation('run')).resolves.toEqual({ ok: true });

    const [, options] = (chrome.tts.speak as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(options.voiceName).toBe('Alex');
    // A blank engine id must not be forwarded as if it identified an engine.
    expect('extensionId' in options).toBe(false);
  });

  it('prefers a voice that identifies its engine over one that does not', async () => {
    chrome.tts.getVoices = vi.fn().mockResolvedValue([
      { lang: 'en-US', voiceName: 'Native voice', remote: false },
      { lang: 'en-US', voiceName: 'Engine voice', extensionId: 'local-engine', remote: false },
    ]);
    chrome.tts.speak = vi.fn().mockResolvedValue(undefined);

    await expect(playPronunciation('run')).resolves.toEqual({ ok: true });
    expect(chrome.tts.speak).toHaveBeenCalledWith('run', {
      lang: 'en-US',
      voiceName: 'Engine voice',
      extensionId: 'local-engine',
    });
  });

  it('returns unavailable when the browser cannot enumerate voices', async () => {
    chrome.tts.getVoices = vi.fn().mockRejectedValue(new Error('TTS unavailable'));
    chrome.tts.speak = vi.fn();

    await expect(playPronunciation('run')).resolves.toEqual({
      ok: false,
      code: 'TTS_UNAVAILABLE',
    });
    expect(chrome.tts.speak).not.toHaveBeenCalled();
  });

  it('returns failed when speech playback rejects', async () => {
    chrome.tts.getVoices = vi.fn().mockResolvedValue([
      {
        lang: 'en-US',
        voiceName: 'Local English voice',
        extensionId: 'local-engine',
        remote: false,
      },
    ]);
    chrome.tts.speak = vi.fn().mockRejectedValue(new Error('Playback failed'));

    await expect(playPronunciation('run')).resolves.toEqual({
      ok: false,
      code: 'TTS_FAILED',
    });
  });

  it('rejects blank speech without calling the browser TTS API', async () => {
    chrome.tts.getVoices = vi.fn();
    chrome.tts.speak = vi.fn();

    await expect(playPronunciation(' \n ')).resolves.toEqual({
      ok: false,
      code: 'TTS_FAILED',
    });
    expect(chrome.tts.getVoices).not.toHaveBeenCalled();
    expect(chrome.tts.speak).not.toHaveBeenCalled();
  });
});
