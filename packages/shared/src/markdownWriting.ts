import { maskMarkdownFrontmatter } from "./markdownFrontmatter.ts";

export interface TextSelection {
  readonly start: number;
  readonly end: number;
}

export interface WritingEntry {
  readonly text: string;
  readonly selection: TextSelection;
}

function cursor(at: number): TextSelection {
  return { start: at, end: at };
}

function clampSelection(text: string, selection: TextSelection): TextSelection {
  const clamp = (offset: number) => Math.max(0, Math.min(text.length, Math.trunc(offset) || 0));
  const start = clamp(selection.start);
  const end = clamp(selection.end);
  return start <= end ? { start, end } : { start: end, end: start };
}

export interface ManuscriptStats {
  readonly words: number;
  readonly characters: number;
  readonly charactersNoSpaces: number;
  readonly lines: number;
  readonly paragraphs: number;
  readonly speakingSeconds: number;
  readonly readingMinutes: number;
  readonly selectionWords?: number;
  readonly selectionCharacters?: number;
}

const lineBreak = /\r\n|[\r\n]/;

function maskNonProse(text: string) {
  const body = maskMarkdownFrontmatter(text);
  if (!/^ {0,3}(?:`{3}|~{3})/m.test(body)) return body;
  let fence = "";
  return body.replace(/^[^\r\n]+/gm, (line) => {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (marker) {
      if (!fence) fence = marker[1]!;
      else if (marker[1]!.startsWith(fence) && !marker[2]!.trim()) fence = "";
    } else if (!fence) return line;
    return " ".repeat(line.length);
  });
}

function countWords(text: string) {
  const content = text
    .replace(/^[ \t]*(?:\d+\.[ \t]+|[-*+][ \t]+\[[ xX]\](?=[ \t]|$))/gm, "")
    .replace(/\]\([^()\r\n]*\)/g, "]");
  const word =
    /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|[a-zA-Z0-9]+(?:['_’-][a-zA-Z0-9]+)*/gu;
  let words = 0;
  while (word.test(content)) words++;
  return words;
}

export function computeManuscriptStats(text: string, selection?: TextSelection): ManuscriptStats {
  const body = maskNonProse(text);
  const words = countWords(body);
  const lines = body.split(lineBreak);
  let paragraphs = 0;
  let inParagraph = false;
  for (const line of lines) {
    const nonEmpty = line.trim().length > 0;
    if (nonEmpty && !inParagraph) paragraphs++;
    inParagraph = nonEmpty;
  }
  const stats = {
    words,
    characters: text.length,
    charactersNoSpaces: text.replace(/\s/g, "").length,
    lines: lines.length,
    paragraphs,
    speakingSeconds: words === 0 ? 0 : Math.max(1, Math.round((words / 240) * 60)),
    readingMinutes: words === 0 ? 0 : Math.max(1, Math.ceil(words / 400)),
  };
  if (!selection) return stats;
  const { start, end } = clampSelection(text, selection);
  if (start === end) return stats;
  return {
    ...stats,
    selectionWords: countWords(body.slice(start, end)),
    selectionCharacters: end - start,
  };
}

export interface MarkdownHeading {
  readonly level: 1 | 2 | 3 | 4 | 5 | 6;
  readonly text: string;
  readonly line: number;
  readonly offset: number;
  readonly endOffset: number;
}

export function extractMarkdownHeadings(text: string): MarkdownHeading[] {
  const headings: MarkdownHeading[] = [];
  let line = 0;
  for (const match of maskNonProse(text).matchAll(/([^\r\n]*)(?:\r\n|[\n\r]|$)/g)) {
    line++;
    const source = match[1]!;
    const heading = /^ {0,3}(#{1,6})[ \t]+(.+)$/.exec(source);
    if (!heading) continue;
    const title = heading[2]!.trim().replace(/#+$/, "").trimEnd();
    if (!title) continue;
    headings.push({
      level: heading[1]!.length as MarkdownHeading["level"],
      text: title,
      line,
      offset: match.index,
      endOffset: match.index + source.length,
    });
  }
  return headings;
}

export function findActiveHeadingIndex(
  headings: readonly MarkdownHeading[],
  cursorOffset: number,
): number {
  let low = 0;
  let high = headings.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (headings[middle]!.offset <= cursorOffset) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

const inlineMarkers = { bold: "**", italic: "*", strike: "~~", code: "`" };
const prefixes = { list: "- ", todo: "- [ ] ", quote: "> " };

type LineAction =
  | keyof typeof prefixes
  | "heading"
  | "h1"
  | "h2"
  | "h3"
  | "orderedList"
  | "indent"
  | "outdent"
  | "moveLineUp"
  | "moveLineDown";

export type MarkdownWritingAction =
  | LineAction
  | keyof typeof inlineMarkers
  | "codeBlock"
  | "link"
  | "divider";

function replaceRange(
  text: string,
  { start, end }: TextSelection,
  insert: string,
  selection = cursor(start + insert.length),
): WritingEntry {
  return { text: text.slice(0, start) + insert + text.slice(end), selection };
}

function toggleInline(text: string, range: TextSelection, marker: string): WritingEntry {
  const { start, end } = range;
  const n = marker.length;
  const selected = text.slice(start, end);
  // A pair of stars is strong emphasis. A third star toggles italic independently.
  const strongOutside =
    marker === "*" &&
    ((text.endsWith("**", start) && text[start - 3] !== "*") ||
      (text.startsWith("**", end) && text[end + 2] !== "*"));
  if (
    !strongOutside &&
    start >= n &&
    text.startsWith(marker, start - n) &&
    text.startsWith(marker, end)
  ) {
    return replaceRange(text, { start: start - n, end: end + n }, selected, {
      start: start - n,
      end: end - n,
    });
  }
  const strongInside =
    marker === "*" &&
    selected.length > 2 &&
    ((selected.startsWith("**") && !selected.startsWith("***")) ||
      (selected.endsWith("**") && !selected.endsWith("***")));
  if (
    !strongInside &&
    selected.length >= 2 * n &&
    selected.startsWith(marker) &&
    selected.endsWith(marker)
  ) {
    return replaceRange(text, range, selected.slice(n, -n), { start, end: end - 2 * n });
  }
  return replaceRange(text, range, marker + selected + marker, { start: start + n, end: end + n });
}

function lineStart(text: string, offset: number) {
  return offset === 0 ? 0 : text.lastIndexOf("\n", offset - 1) + 1;
}

function lineEnd(text: string, offset: number) {
  const lf = text.indexOf("\n", offset);
  if (lf < 0) return text.length;
  return text[lf - 1] === "\r" ? lf - 1 : lf;
}

function moveLines(
  text: string,
  range: TextSelection,
  start: number,
  end: number,
  up: boolean,
): WritingEntry {
  if (up ? start === 0 : end === text.length) return { text, selection: range };
  const otherStart = up ? lineStart(text, start - 1) : text.indexOf("\n", end) + 1;
  const otherEnd = lineEnd(text, otherStart);
  const separator = up ? text.slice(otherEnd, start) : text.slice(end, otherStart);
  const block = text.slice(start, end);
  const other = text.slice(otherStart, otherEnd);
  const delta = (other.length + separator.length) * (up ? -1 : 1);
  return replaceRange(
    text,
    { start: Math.min(start, otherStart), end: Math.max(end, otherEnd) },
    up ? block + separator + other : other + separator + block,
    clampSelection(text, { start: range.start + delta, end: range.end + delta }),
  );
}

function editLines(text: string, range: TextSelection, action: LineAction): WritingEntry {
  const start = lineStart(text, range.start);
  const end = lineEnd(
    text,
    range.end > range.start && text[range.end - 1] === "\n" ? range.end - 1 : range.end,
  );
  if (action === "moveLineUp" || action === "moveLineDown") {
    return moveLines(text, range, start, end, action === "moveLineUp");
  }
  const lines = text.slice(start, end).split("\n");
  const removeNumbers =
    action === "orderedList" && lines.every((line) => /^[ \t]*\d+\. /.test(line));
  let delta = 0;
  let nextStart = range.start;
  let lastStart = start;
  const transformed = lines.map((line, index) => {
    const indent = /^[ \t]*/.exec(line)![0];
    const body = line.slice(indent.length);
    let next: string;
    switch (action) {
      case "indent":
        next = "  " + line;
        break;
      case "outdent":
        next = line.replace(/^(?: {1,2}|\t)/, "");
        break;
      case "heading":
      case "h1":
      case "h2":
      case "h3": {
        const heading = /^(#{1,6})[ \t]+/.exec(body);
        const level =
          action === "heading" ? ((heading?.[1]?.length ?? 0) + 1) % 4 : Number(action[1]);
        next =
          indent + (level ? "#".repeat(level) + " " : "") + body.slice(heading?.[0].length ?? 0);
        break;
      }
      case "orderedList":
        next = indent + (removeNumbers ? "" : `${index + 1}. `) + body.replace(/^\d+\. /, "");
        break;
      default:
        next = indent + prefixes[action] + body;
    }
    delta += next.length - line.length;
    if (index === 0) nextStart = Math.max(start, range.start + delta);
    if (index < lines.length - 1) lastStart += next.length + 1;
    return next;
  });
  return replaceRange(text, { start, end }, transformed.join("\n"), {
    start: nextStart,
    end: Math.max(lastStart, range.end + delta),
  });
}

export function applyMarkdownWritingAction(
  text: string,
  selection: TextSelection,
  action: MarkdownWritingAction,
): WritingEntry {
  const range = clampSelection(text, selection);
  const { start, end } = range;
  switch (action) {
    case "bold":
    case "italic":
    case "strike":
    case "code":
      return toggleInline(text, range, inlineMarkers[action]);
    case "link": {
      const selected = text.slice(start, end);
      if (/^(?:https?:\/\/|mailto:)\S+$/i.test(selected)) {
        return replaceRange(text, range, `[链接](${selected})`, {
          start: start + 1,
          end: start + 3,
        });
      }
      const url = end + 3;
      return replaceRange(
        text,
        range,
        `[${selected}](url)`,
        selected ? { start: url, end: url + 3 } : cursor(start + 1),
      );
    }
    case "codeBlock": {
      const before = start === 0 || text[start - 1] === "\n" ? "" : "\n";
      const after = end === text.length || text[end] === "\n" ? "" : "\n";
      const selected = text.slice(start, end);
      let fence = "```";
      for (const match of selected.matchAll(/`{3,}/g)) {
        if (match[0].length >= fence.length) fence = match[0] + "`";
      }
      const opening = before + fence + "\n";
      const closing = (selected.endsWith("\n") ? "" : "\n") + fence + after;
      return replaceRange(text, range, opening + selected + closing, {
        start: start + opening.length,
        end: end + opening.length,
      });
    }
    case "divider":
      return replaceRange(
        text,
        range,
        start === 0 || text[start - 1] === "\n" ? "---\n" : "\n---\n",
      );
    default:
      return editLines(text, range, action);
  }
}

export function handleEnterKeyInMarkdown(
  text: string,
  selection: TextSelection,
): WritingEntry | null {
  const range = clampSelection(text, selection);
  const start = lineStart(text, range.start);
  const before = text.slice(start, range.start);
  const prefix = /^([ \t]*)(?:[-*+][ \t]+(?:\[[ xX]\][ \t]+)?|(\d+)\.[ \t]+|>[ \t]+)/.exec(before);
  if (!prefix) return null;
  const end = lineEnd(text, range.end);
  if (!before.slice(prefix[0].length).trim() && !text.slice(range.end, end).trim()) {
    return replaceRange(text, { start, end }, "");
  }
  let next = prefix[0].replace(/\[[xX]\]/, "[ ]");
  if (prefix[2]) next = prefix[1] + String(Number(prefix[2]) + 1) + ". ";
  return replaceRange(text, range, "\n" + next);
}

export function applySmartMarkdownNewline(
  prevText: string,
  nextText: string,
  nextCursor?: number,
): WritingEntry | null {
  if (nextText.length !== prevText.length + 1) return null;
  let at = 0;
  if (nextCursor === undefined) {
    while (at < prevText.length && prevText[at] === nextText[at]) at++;
    // A repeated newline alone cannot tell which side of the line break was edited.
    if (nextText[at - 1] === "\n") return null;
  } else {
    at = nextCursor - 1;
  }
  if (
    nextText[at] !== "\n" ||
    prevText.slice(0, at) !== nextText.slice(0, at) ||
    prevText.slice(at) !== nextText.slice(at + 1)
  ) {
    return null;
  }
  return handleEnterKeyInMarkdown(prevText, cursor(at));
}

export interface MarkdownMatch extends TextSelection {
  readonly line: number;
}

export function findMarkdownMatches(
  text: string,
  query: string,
  caseSensitive = false,
): MarkdownMatch[] {
  if (!query) return [];
  const literal = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(literal, caseSensitive ? "g" : "gi");
  const matches: MarkdownMatch[] = [];
  let line = 1;
  let offset = 0;
  for (const match of text.matchAll(pattern)) {
    while (offset < match.index) {
      if (text[offset] === "\n" || (text[offset] === "\r" && text[offset + 1] !== "\n")) line++;
      offset++;
    }
    matches.push({ start: match.index, end: match.index + match[0].length, line });
  }
  return matches;
}

export function replaceMarkdownMatch(
  text: string,
  query: string,
  replacement: string,
  index = 0,
  caseSensitive = false,
) {
  const match = findMarkdownMatches(text, query, caseSensitive)[index];
  if (!match) return { text, selection: cursor(0), nextIndex: -1 };
  const result = replaceRange(text, match, replacement, {
    start: match.start,
    end: match.start + replacement.length,
  });
  const matches = findMarkdownMatches(result.text, query, caseSensitive);
  const next = matches.findIndex((item) => item.start >= result.selection.end);
  return { ...result, nextIndex: next < 0 && matches.length ? 0 : next };
}

export function replaceAllMarkdownMatches(
  text: string,
  query: string,
  replacement: string,
  caseSensitive = false,
) {
  const matches = findMarkdownMatches(text, query, caseSensitive);
  const first = matches[0];
  if (!first) return { text, selection: cursor(0), count: 0 };
  const pieces: string[] = [];
  let end = 0;
  for (const match of matches) {
    pieces.push(text.slice(end, match.start), replacement);
    end = match.end;
  }
  pieces.push(text.slice(end));
  return {
    text: pieces.join(""),
    count: matches.length,
    selection: { start: first.start, end: first.start + replacement.length },
  };
}

export interface WritingHistoryState {
  readonly past: readonly WritingEntry[];
  readonly present: WritingEntry;
  readonly future: readonly WritingEntry[];
  readonly lastTypingMs: number | null;
}

export function createWritingHistory(
  initialText: string,
  initialSelection = cursor(0),
): WritingHistoryState {
  return {
    past: [],
    present: { text: initialText, selection: clampSelection(initialText, initialSelection) },
    future: [],
    lastTypingMs: null,
  };
}

export function pushWritingHistory(
  history: WritingHistoryState,
  entry: WritingEntry,
  options: { nowMs?: number; force?: boolean; coalesceMs?: number; maxEntries?: number } = {},
): WritingHistoryState {
  const present = { text: entry.text, selection: clampSelection(entry.text, entry.selection) };
  if (present.text === history.present.text) {
    const previous = history.present.selection;
    if (previous.start === present.selection.start && previous.end === present.selection.end)
      return history;
    return { ...history, present, lastTypingMs: null };
  }
  const { nowMs = performance.now(), force = false, coalesceMs = 600, maxEntries = 100 } = options;
  const merge =
    !force &&
    history.lastTypingMs !== null &&
    nowMs >= history.lastTypingMs &&
    nowMs - history.lastTypingMs < coalesceMs;
  const past = merge ? history.past : [...history.past, history.present];
  return {
    past:
      past.length > maxEntries
        ? past.slice(past.length - Math.max(0, Math.floor(maxEntries)))
        : past,
    present,
    future: [],
    lastTypingMs: force ? null : nowMs,
  };
}

export function canUndoWritingHistory(history: WritingHistoryState) {
  return history.past.length > 0;
}

export function canRedoWritingHistory(history: WritingHistoryState) {
  return history.future.length > 0;
}

export function undoWritingHistory(history: WritingHistoryState): WritingHistoryState {
  const present = history.past.at(-1);
  if (!present) return history;
  return {
    past: history.past.slice(0, -1),
    present,
    future: [...history.future, history.present],
    lastTypingMs: null,
  };
}

export function redoWritingHistory(history: WritingHistoryState): WritingHistoryState {
  const present = history.future.at(-1);
  if (!present) return history;
  return {
    past: [...history.past, history.present],
    present,
    future: history.future.slice(0, -1),
    lastTypingMs: null,
  };
}
