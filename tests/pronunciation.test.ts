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

  // `extensionId` marks a voice supplied by a `ttsEngine` extension. A native OS
  // voice has none, and on macOS and Windows that is every voice Chrome reports,
  // so requiring one turned "no cloud speech" into no speech at all.
  it('speaks through a native voice that reports no extension id', async () => {
    chrome.tts.getVoices = vi.fn().mockResolvedValue([
      { lang: 'en-US', voiceName: 'Samantha', remote: false },
    ]);
    chrome.tts.speak = vi.fn().mockResolvedValue(undefined);

    await expect(playPronunciation('run')).resolves.toEqual({ ok: true });
    expect(chrome.tts.speak).toHaveBeenCalledWith('run', {
      lang: 'en-US',
      voiceName: 'Samantha',
    });
  });

  it('omits a blank extension id rather than passing it through', async () => {
    chrome.tts.getVoices = vi.fn().mockResolvedValue([
      { lang: 'en-GB', voiceName: 'Daniel', extensionId: '  ', remote: false },
    ]);
    chrome.tts.speak = vi.fn().mockResolvedValue(undefined);

    await expect(playPronunciation('run')).resolves.toEqual({ ok: true });
    expect(chrome.tts.speak).toHaveBeenCalledWith('run', {
      lang: 'en-US',
      voiceName: 'Daniel',
    });
  });

  // The reason the identifier is still passed when it exists: a voice name
  // duplicated across engines must not resolve to the other one.
  it('still pins the engine when the platform identifies one', async () => {
    chrome.tts.getVoices = vi.fn().mockResolvedValue([
      { lang: 'en-US', voiceName: 'Shared name', extensionId: 'local-engine', remote: false },
    ]);
    chrome.tts.speak = vi.fn().mockResolvedValue(undefined);

    await expect(playPronunciation('run')).resolves.toEqual({ ok: true });
    expect(chrome.tts.speak).toHaveBeenCalledWith('run', {
      lang: 'en-US',
      voiceName: 'Shared name',
      extensionId: 'local-engine',
    });
  });

  // The locality guarantee is `remote`, and it is not negotiable: a cloud voice
  // would send the learner's saved words to a third party.
  it('never falls back to a remote voice', async () => {
    chrome.tts.getVoices = vi.fn().mockResolvedValue([
      { lang: 'en-US', voiceName: 'Cloud voice', extensionId: 'remote-engine', remote: true },
    ]);
    chrome.tts.speak = vi.fn().mockResolvedValue(undefined);

    await expect(playPronunciation('run')).resolves.toEqual({
      ok: false,
      code: 'TTS_UNAVAILABLE',
    });
    expect(chrome.tts.speak).not.toHaveBeenCalled();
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
