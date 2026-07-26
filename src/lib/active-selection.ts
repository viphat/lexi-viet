import { browser } from 'wxt/browser';
import type { RawCaptureSource } from '../shared/model';

export async function readActiveSelection(
  tabId: number,
): Promise<RawCaptureSource & { text: string }> {
  const [tab, injected] = await Promise.all([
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
    }).catch(() => []),
  ]);

  return {
    text: injected[0]?.result?.text ?? '',
    surrounding: injected[0]?.result?.surrounding ?? '',
    title: tab.title ?? '',
    url: tab.url ?? '',
  };
}
