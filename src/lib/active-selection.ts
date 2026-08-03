import { browser } from 'wxt/browser';
import type { RawCaptureSource } from '../shared/model';

export interface ActiveSelection extends RawCaptureSource {
  text: string;
  /**
   * False when the page never ran our function — a `chrome://` page, the Web
   * Store, a PDF, a `file://` URL without file access, or any host the active
   * tab grant does not cover. The selection is then *unknown*, not empty, and
   * collapsing the two is what told a learner to "select text on the page" on
   * a page LexiViet can never read.
   */
  injected: boolean;
}

export async function readActiveSelection(tabId: number): Promise<ActiveSelection> {
  const [tab, frame] = await Promise.all([
    browser.tabs.get(tabId),
    browser.scripting.executeScript({
      target: { tabId },
      func: () => {
        const selection = window.getSelection();
        const text = selection?.toString() ?? '';
        const element = selection?.anchorNode?.parentElement;
        const surrounding = element?.closest('p, li, blockquote, article, section')
          ?.textContent ?? element?.textContent ?? '';

        return { text, surrounding: surrounding.trim().replace(/\s+/g, ' ') };
      },
      // A resolved call with no frame result is a refusal wearing a success:
      // the function never ran, so it reads the same as a rejection.
    }).then((results) => results[0]?.result ?? null).catch(() => null),
  ]);

  return {
    text: frame?.text ?? '',
    surrounding: frame?.surrounding ?? '',
    injected: frame !== null,
    title: tab.title ?? '',
    url: tab.url ?? '',
  };
}
