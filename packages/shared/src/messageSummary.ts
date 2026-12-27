import { graphemePrefix } from "./graphemes.ts";

const FENCE = /^\s*(```|~~~)/;
const HEADING = /^\s*#{1,6}\s/;
const LIST_ITEM = /^\s*(?:[-*+]|(\d+[.)]))\s+(?:\[[ xX]\]\s+)?/;
const BLOCK_MARKS = /^\s*(?:(?:[-*+]|\d+[.)]|#{1,6}|>)\s+(?:\[[ xX]\]\s+)?)+/;
const TABLE_ROW = /^\s*\|(.*)\|\s*$/;
const TAGS =
  /<!--.*?-->|<\/?(?:a|b|br|code|details|div|em|h[1-6]|hr|i|img|kbd|li|ol|p|s|span|strong|sub|summary|sup|ul)\b[^<>]*>/gi;
const LINK = /!?\[([^\]]*)\](?:\([^)]*\)|\[[^\]]*\])/g;
const LITERAL = /(`+)(.+?)\1|\\([!-/:-@[-`{-~])/g;
const EMPHASIS =
  /(\*{1,3}|~~)(?=\S)(.+?)(?<=\S)\1|(?<![\p{L}\p{N}_])(_{1,3})(?=\S)(.+?)(?<=\S)\3(?![\p{L}\p{N}_])/gu;
const SENTENCE = /^.+?(?:[。！？]|[.!?](?=\s+[\p{Lu}\P{ASCII}]|\s*$))/u;
const MAX_LENGTH = 160;

/** A line as it reads, without its inline markdown. */
function plainLine(line: string): string {
  // Code and escaped characters are kept as written, so they wait out the rest.
  const literals: string[] = [];
  let text = line
    .replace(LITERAL, (_match, _ticks, code?: string, escaped?: string) => {
      literals.push(code?.trim() ?? escaped ?? "");
      return `${literals.length - 1}`;
    })
    .replace(TAGS, "")
    .replace(LINK, "$1");
  for (let before = ""; before !== text;) {
    before = text;
    text = text.replace(
      EMPHASIS,
      (_match, _star, starred?: string, _line?: string, lined?: string) => starred ?? lined ?? "",
    );
  }
  const cells = TABLE_ROW.exec(text)?.[1];
  return (
    cells === undefined
      ? text
      : cells
          .split("|")
          .map((cell) => cell.trim())
          .join(" · ")
  )
    .replace(/\s+/g, " ")
    .replace(/(\d+)/g, (_match, index: string) => literals[Number(index)] ?? "")
    .trim();
}

/** The lines of a message that say something, with the code in them as written. */
function* readableLines(text: string) {
  let fenced = false;
  for (const line of text.split(/\r\n?|\n/)) {
    if (FENCE.test(line)) {
      fenced = !fenced;
      continue;
    }
    const plain = fenced ? line.trim() : plainLine(line.replace(BLOCK_MARKS, ""));
    if (/[\p{L}\p{N}]/u.test(plain)) yield { line, plain, fenced };
  }
}

/**
 * The first sentence of a message that says something, without its markdown, for one line in a
 * list. A heading or code stands in only when the message has nothing else.
 */
export function messageSummary(text: string): string | null {
  let fallback = "";
  for (const { line, plain, fenced } of readableLines(text)) {
    if (!fenced && !HEADING.test(line)) return cut(plain);
    fallback ||= plain;
  }
  return fallback === "" ? null : cut(fallback);
}

/** A message as plain text for a preview of a few lines: list items keep a bullet or number. */
export function markdownPreview(text: string): string {
  return [...readableLines(text)]
    .map(({ line, plain, fenced }) => {
      const item = fenced ? null : LIST_ITEM.exec(line);
      return item ? `${item[1] ?? "•"} ${plain}` : plain;
    })
    .join("\n");
}

function cut(line: string): string {
  const sentence = (SENTENCE.exec(line)?.[0] ?? line).replace(/[。.]$/, "");
  return sentence.length <= MAX_LENGTH ? sentence : `${graphemePrefix(sentence, MAX_LENGTH)}…`;
}
