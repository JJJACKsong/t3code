import { graphemePrefix } from "./graphemes.ts";

const FENCE = /^\s*(```|~~~)/;
const HEADING = /^\s*#{1,6}\s/;
const SENTENCE = /^.+?(?:[。！？]|[.!?](?=\s+[\p{Lu}\P{ASCII}]|\s*$))/u;
const MAX_LENGTH = 160;

/**
 * The first sentence of a message that says something, without its markdown, for one line in a
 * list. A heading or code stands in only when the message has nothing else.
 */
export function messageSummary(text: string): string | null {
  let fenced = false;
  let fallback = "";
  for (const line of text.split("\n")) {
    if (FENCE.test(line)) {
      fenced = !fenced;
      continue;
    }
    const plain = fenced
      ? line.trim()
      : line
          .replace(/^\s*(?:(?:[-*+]|\d+[.)]|#{1,6}|>)\s+)+/, "")
          .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
          .replace(/(\*\*|__|~~|`)(.+?)\1/g, "$2")
          .replace(/\s+/g, " ")
          .trim();
    if (!/[\p{L}\p{N}]/u.test(plain)) continue;
    if (!fenced && !HEADING.test(line)) return cut(plain);
    fallback ||= plain;
  }
  return fallback === "" ? null : cut(fallback);
}

function cut(line: string): string {
  const sentence = (SENTENCE.exec(line)?.[0] ?? line).replace(/[。.]$/, "");
  return sentence.length <= MAX_LENGTH ? sentence : `${graphemePrefix(sentence, MAX_LENGTH)}…`;
}
