const NOTHING_TO_READ = /<!--[\s\S]*?-->|<[^>]+>|!\[[^\]]*\]\([^)]*\)/gu;
const LINK = /\[([^\]]*)\]\([^)]*\)/gu;
const MARKS = /^[\s#>*+-]*(?:\[[ xX]\]\s*)?|[*_`~]+/gu;

/** The first line of a description that says something, without its markup. */
export function firstWords(markdown: string): string | null {
  for (const line of markdown.replace(NOTHING_TO_READ, "").split("\n")) {
    const words = line.replace(LINK, "$1").replace(MARKS, "").trim();
    if (/[\p{L}\p{N}]/u.test(words)) return words;
  }
  return null;
}
