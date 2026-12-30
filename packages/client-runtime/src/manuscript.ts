import { maskMarkdownFrontmatter } from "@t3tools/shared/markdownFrontmatter";
import type { Nodes } from "mdast";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import { unified } from "unified";

const parser = unified().use(remarkParse).use(remarkGfm).freeze();

function readMarkdown(markdown: string) {
  const headings: Array<{
    level: number;
    text: string;
    line: number;
    offset: number;
    slug: string;
  }> = [];
  const slugs = new Set<string>();
  const lines: string[] = Array.from({ length: markdown.split(/\r\n?|\n/).length }, () => "");
  let paragraphs = 0;
  function visit(node: Nodes): string {
    const start = node.position?.start;
    if (!start) return "";
    if (node.type === "text" || node.type === "inlineCode") {
      for (const [index, text] of node.value.split(/\r\n?|\n/).entries())
        lines[start.line - 1 + index] += text;
      return node.value;
    }
    if (!("children" in node)) return "";
    const text = node.children.map(visit).join("");
    if (node.type === "paragraph" && text.trim()) paragraphs++;
    if (node.type === "heading") {
      const base =
        text
          .trim()
          .toLowerCase()
          .replace(/[^\p{L}\p{N}\s_-]/gu, "")
          .replace(/\s+/g, "-") || "section";
      let slug = base;
      for (let n = 1; slugs.has(slug); n++) slug = base + "-" + n;
      slugs.add(slug);
      headings.push({ level: node.depth, text, line: start.line, offset: start.offset ?? 0, slug });
    }
    return text;
  }
  visit(parser.parse(maskMarkdownFrontmatter(markdown)));
  return { headings, lines, paragraphs };
}
export function extractMarkdownOutline(markdown: string) {
  return readMarkdown(markdown).headings;
}

export function computeManuscriptStats(markdown: string, charsPerMinute = 300) {
  const { lines, paragraphs } = readMarkdown(markdown);
  const text = lines.join("\n");
  const chineseChars = text.match(/\p{Script=Han}/gu)?.length ?? 0;
  const englishWords = text.match(/[a-z]+(?:['’-][a-z]+)*/gi)?.length ?? 0;
  const numbers = text.match(/\d+(?:[.,]\d+)*/g)?.length ?? 0;
  const total = chineseChars + englishWords + numbers;
  const seconds = Math.ceil(
    (total * 60) / (Number.isFinite(charsPerMinute) && charsPerMinute > 0 ? charsPerMinute : 300),
  );
  const formattedDuration = [Math.floor(seconds / 60), seconds % 60]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
  return { chineseChars, englishWords, numbers, total, paragraphs, seconds, formattedDuration };
}

export function mapRenderedSelectionToSourceLines(
  sourceMarkdown: string,
  selectedText: string,
  contextHint?: number,
) {
  const { lines } = readMarkdown(sourceMarkdown);
  const normalize = (s: string) => s.replace(/\s+/gu, "");
  const needle = normalize(selectedText);
  if (!needle) return null;
  const positions: number[] = [];
  const text = lines
    .map((line, i) => {
      const part = normalize(line);
      for (let j = 0; j < part.length; j++) positions.push(i + 1);
      return part;
    })
    .join("");
  let best = null;
  let distance = Infinity;
  for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + 1)) {
    const startLine = positions[i]!;
    const delta = Math.abs(startLine - (contextHint ?? 0));
    if (best && contextHint === undefined && startLine !== best.startLine) return null;
    if (delta < distance) {
      best = { startLine, endLine: positions[i + needle.length - 1]! };
      distance = delta;
    }
  }
  return best;
}

// Keep separators so choosing one side can reproduce the original document byte for byte.
function split(text: string) {
  return text
    .split(/(?<=\n)(?=[^\r\n])/)
    .reduce<string[]>((parts, line) => {
      if (!parts.length || /\r?\n[ \t]*\r?\n$/.test(parts.at(-1) ?? "")) parts.push(line);
      else parts[parts.length - 1] += line;
      return parts;
    }, [])
    .filter(Boolean);
}
function align(base: string[], side: string[]) {
  const rows = base.map(() => ({ before: "", value: "" }));
  rows.push({ before: "", value: "" });
  // Bound memory for large drafts. Without anchors, compare by position conservatively.
  const originals = base.map((part) => part.trim());
  const edits = side.map((part) => part.trim());
  const width = side.length + 1;
  const scores =
    (base.length + 1) * width <= 2000000 ? new Uint32Array((base.length + 1) * width) : null;
  if (scores)
    for (let i = base.length - 1; i >= 0; i--)
      for (let j = side.length - 1; j >= 0; j--) {
        const k = i * width + j;
        scores[k] =
          originals[i] === edits[j]
            ? 1 + scores[k + width + 1]!
            : Math.max(scores[k + 1]!, scores[k + width]!);
      }
  let i = 0,
    j = 0;
  while (i < base.length || j < side.length) {
    const k = i * width + j;
    if (j === side.length) {
      i++;
      continue;
    }
    if (i < base.length && originals[i] === edits[j]) {
      rows[i++]!.value = side[j++]!;
      continue;
    }
    if (
      i === base.length ||
      (scores && scores[k + 1]! > scores[k + width + 1]! && scores[k + 1]! >= scores[k + width]!)
    ) {
      rows[i]!.before += side[j++]!;
    } else if (scores && scores[k + width]! > scores[k + width + 1]!) i++;
    else rows[i++]!.value = side[j++]!;
  }
  return rows;
}
export function buildParagraphConflictBlocks(
  baseText: string,
  localText: string,
  diskText: string,
) {
  const base = split(baseText);
  const local = align(base, split(localText)),
    disk = align(base, split(diskText));
  function block(original: string, mine: string, theirs: string) {
    const kind: "same" | "local-only" | "disk-only" | "conflict" =
      mine === theirs
        ? "same"
        : mine === original
          ? "disk-only"
          : theirs === original
            ? "local-only"
            : "conflict";
    return { kind, base: original, local: mine, disk: theirs };
  }
  return local.flatMap((row, i) => {
    const other = disk[i]!;
    return [
      ...(row.before || other.before ? [block("", row.before, other.before)] : []),
      ...(i < base.length ? [block(base[i]!, row.value, other.value)] : []),
    ];
  });
}
