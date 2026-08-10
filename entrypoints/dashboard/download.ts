/**
 * Saves bytes without the `downloads` permission. An extension page can create
 * an object URL and click an anchor at it, which keeps the manifest permission
 * array unchanged — `chrome.downloads` would add the install warning "Manage
 * your downloads" for a Save As dialog. The cost is that the browser names the
 * file from the anchor and drops it in the default download folder.
 *
 * This is the only DOM-coupled piece of Phase 5, which is why it is a module of
 * its own rather than something the pure builders reach for.
 */
export function downloadBytes(name: string, bytes: Uint8Array, mimeType: string): void {
  // Re-wrapped rather than passed directly: TypeScript types `Uint8Array` as
  // generic over `ArrayBufferLike` (which includes `SharedArrayBuffer`), while
  // `BlobPart` only accepts an `ArrayBuffer`-backed view. The copy constructor
  // always allocates a fresh `ArrayBuffer`, so this satisfies the type without
  // an unsafe cast.
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mimeType }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  document.body.append(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    // Revoked immediately: the click has already handed the blob to the browser,
    // and holding the URL would pin the whole archive in memory. This runs even
    // if `click()` throws, so a failed download never leaks the object URL.
    URL.revokeObjectURL(url);
  }
}
