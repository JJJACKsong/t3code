import { it, expect } from "vite-plus/test";
import {
  extractMarkdownOutline,
  computeManuscriptStats,
  mapRenderedSelectionToSourceLines,
  buildParagraphConflictBlocks,
} from "./manuscript.ts";
it("tracks rendered headings with stable slugs and source positions", () => {
  const md = "---\ntitle: hello\n---\n# **第一** A\n~~~js\n# hidden\n~~~\n第一 A\n===";
  expect(extractMarkdownOutline(md)).toEqual([
    { level: 1, text: "第一 A", slug: "第一-a", line: 4, offset: md.indexOf("#") },
    { level: 1, text: "第一 A", slug: "第一-a-1", line: 8, offset: md.lastIndexOf("第一") },
  ]);
});
it("counts spoken text without markup, link destinations or fenced code", () => {
  expect(
    computeManuscriptStats("中文 [hello](https://example.org)\n\ndon't 42.5\n\n```\nabc\n```"),
  ).toEqual({
    chineseChars: 2,
    englishWords: 2,
    numbers: 1,
    total: 5,
    paragraphs: 2,
    seconds: 1,
    formattedDuration: "00:01",
  });
  for (const rate of [260, 300, 340])
    expect(computeManuscriptStats("好".repeat(rate), rate).formattedDuration).toBe("01:00");
  expect(computeManuscriptStats("").seconds).toBe(0);
});
it("maps rendered text through formatting and disambiguates repeated lines", () => {
  const md = "# Title\n\n**同样**\n[hello](url)\n\n同样";
  expect(mapRenderedSelectionToSourceLines(md, "同样 hello")).toEqual({ startLine: 3, endLine: 4 });
  expect(mapRenderedSelectionToSourceLines(md, "同样")).toBeNull();
  expect(mapRenderedSelectionToSourceLines(md, "同样", 6)?.startLine).toBe(6);
  expect(mapRenderedSelectionToSourceLines(md, "url")).toBeNull();
});
it("keeps independent edits aligned after insertions and deletions", () => {
  const inputs = ["a\n\nb\n\nc\n\nd", "x\n\na\n\nB\n\nc\n\nD", "a\n\nb\n\nC\n\nother"] as const;
  const blocks = buildParagraphConflictBlocks(...inputs);
  expect(blocks.map((b) => b.kind)).toEqual([
    "local-only",
    "same",
    "local-only",
    "disk-only",
    "conflict",
  ]);
  for (const [i, key] of (["base", "local", "disk"] as const).entries())
    expect(blocks.map((b) => b[key]).join("")).toBe(inputs[i]);
  expect(buildParagraphConflictBlocks("a\n\nb", "b", "a\n\nB").map((b) => b.kind)).toEqual([
    "local-only",
    "disk-only",
  ]);
});
