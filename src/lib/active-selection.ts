import { browser } from 'wxt/browser';
import type { RawCaptureSource } from '../shared/model';

export interface ActiveSelection extends RawCaptureSource {
  text: string;
  /**
   * False when no frame ran our function — a `chrome://` page, the Web Store, a
   * PDF, a `file://` URL without file access, or any host the active tab grant
   * does not cover. The selection is then *unknown*, not empty, and collapsing
   * the two is what told a learner to "select text on the page" on a page
   * LexiViet can never read.
   */
  injected: boolean;
}

interface FrameSelection {
  text: string;
  surrounding: string;
}

interface FrameResult {
  frameId?: number;
  result?: FrameSelection | null;
}

/**
 * The main frame sorts first, so a selection a subframe is still holding never
 * outranks the one the learner is looking at. Frames we may not script are
 * omitted from the results rather than failing the call, so a missing result
 * must not decide the outcome either.
 */
function chooseFrame(frames: readonly FrameResult[]): FrameSelection | null {
  const selections = [...frames]
    .sort((a, b) => (a.frameId ?? 0) - (b.frameId ?? 0))
    .map(({ result }) => result)
    .filter((result): result is FrameSelection => result != null);

  return selections.find(({ text }) => text.trim()) ?? selections[0] ?? null;
}

export async function readActiveSelection(tabId: number): Promise<ActiveSelection> {
  const [tab, frames] = await Promise.all([
    browser.tabs.get(tabId),
    // `allFrames` because a selection lives in the frame that holds it, and
    // reading only the top frame made an iframe selection unsavable from the
    // popup and the keyboard shortcut, which have no resolved selection to fall
    // back on. Frames the active tab grant does not reach are simply absent, so
    // this is best-effort by design: worst case it returns the top frame alone,
    // exactly as before. The injected function is small enough that fanning it
    // out across a page full of ad frames costs nothing worth measuring.
    browser.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: () => {
        const selection = window.getSelection();
        const text = selection?.toString() ?? '';
        const element = selection?.anchorNode?.parentElement;
        const surrounding = element?.closest('p, li, blockquote, article, section')
          ?.textContent ?? element?.textContent ?? '';

        return { text, surrounding: surrounding.trim().replace(/\s+/g, ' ') };
      },
    }).catch(() => null),
  ]);

  // A resolved call with nothing usable in it is a refusal wearing a success:
  // the function never ran, so it reads the same as a rejection.
  const selection = frames === null ? null : chooseFrame(frames);

  return {
    text: selection?.text ?? '',
    surrounding: selection?.surrounding ?? '',
    injected: selection !== null,
    title: tab.title ?? '',
    url: tab.url ?? '',
  };
}
