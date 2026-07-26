export function normalizeWordPhrase(text: string): string {
  return text
    .normalize('NFKC')
    .replaceAll('\u2018', "'")
    .replaceAll('\u2019', "'")
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}
