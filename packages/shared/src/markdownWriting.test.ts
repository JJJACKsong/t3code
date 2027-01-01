import { describe, expect, it } from "vite-plus/test";

import {
  applyMarkdownWritingAction as apply,
  applySmartMarkdownNewline,
  canRedoWritingHistory,
  canUndoWritingHistory,
  computeManuscriptStats,
  createWritingHistory,
  extractMarkdownHeadings,
  findActiveHeadingIndex,
  findMarkdownMatches,
  handleEnterKeyInMarkdown,
  pushWritingHistory,
  redoWritingHistory,
  replaceAllMarkdownMatches,
  replaceMarkdownMatch,
  undoWritingHistory,
} from "./markdownWriting.ts";

function range(start: number, end = start) {
  return { start, end };
}

function entry(text: string, start = text.length, end = start) {
  return { text, selection: range(start, end) };
}

describe("manuscript statistics", () => {
  it("keeps editor character and line counts while counting mixed CJK and Latin prose", () => {
    expect(computeManuscriptStats("", range(0))).toEqual({
      words: 0,
      characters: 0,
      charactersNoSpaces: 0,
      lines: 1,
      paragraphs: 0,
      speakingSeconds: 0,
      readingMinutes: 0,
    });
    expect(computeManuscriptStats("中文测试 text\n第三行", range(9, 0))).toEqual({
      words: 8,
      characters: 13,
      charactersNoSpaces: 11,
      lines: 2,
      paragraphs: 1,
      speakingSeconds: 2,
      readingMinutes: 1,
      selectionWords: 5,
      selectionCharacters: 9,
    });
    expect(
      computeManuscriptStats("かなカナ 한국\r\n \t\r\nT3 don't re-enter foo_bar 123\r"),
    ).toMatchObject({
      words: 11,
      paragraphs: 2,
      lines: 4,
    });
  });

  it("excludes frontmatter, formatting, list markers and link targets from the word count", () => {
    const text =
      "---\ntitle: 草稿\n---\n# **开篇**\n1. [示例](https://example.com)\n- [x] _done_\n---\n```ts\ncode\n```";
    expect(computeManuscriptStats(text, range(-5, 500))).toMatchObject({
      words: 5,
      selectionWords: 5,
      selectionCharacters: text.length,
    });
    expect(computeManuscriptStats("---\n___\n- [x]\n> ...").words).toBe(0);
  });

  it("omits fenced examples from speech and selections without moving source offsets", () => {
    const text = [
      "今天开场",
      "````ts",
      "const a = 123",
      "```",
      "不会朗读",
      "````",
      "中间",
      "~~~",
      "第一行",
      "```",
      "第二行",
      "~~~~",
      "结束",
    ].join("\r\n");
    const start = text.indexOf("第一行");
    expect(computeManuscriptStats(text, range(start, start + 3))).toMatchObject({
      words: 8,
      speakingSeconds: 2,
      selectionWords: 0,
      selectionCharacters: 3,
    });
    expect(
      computeManuscriptStats(text, range(text.indexOf("结束"), text.length)).selectionWords,
    ).toBe(2);
  });

  it("rounds speaking seconds and rounds reading minutes up", () => {
    expect(computeManuscriptStats("字")).toMatchObject({ speakingSeconds: 1, readingMinutes: 1 });
    expect(computeManuscriptStats("字".repeat(402))).toMatchObject({
      speakingSeconds: 101,
      readingMinutes: 2,
    });
  });
});

describe("outline", () => {
  it("maps headings to original source lines across frontmatter and nested fence markers", () => {
    const first = "   # 序言 ##";
    const second = "######\t结束";
    const text = [
      "---",
      "# yaml",
      "---",
      first,
      "````js",
      "# hidden",
      "```",
      "~~~",
      "## hidden",
      "````",
      "  ~~~",
      "# hidden",
      "~~~~",
      second,
    ].join("\r\n");
    const start = text.indexOf(first);
    const end = text.indexOf(second);
    const headings = extractMarkdownHeadings(text);
    expect(headings).toEqual([
      { level: 1, text: "序言", line: 4, offset: start, endOffset: start + first.length },
      { level: 6, text: "结束", line: 14, offset: end, endOffset: text.length },
    ]);
    expect(findActiveHeadingIndex(headings, start - 1)).toBe(-1);
    expect(findActiveHeadingIndex(headings, end - 1)).toBe(0);
    expect(findActiveHeadingIndex(headings, end)).toBe(1);
    expect(findActiveHeadingIndex(headings, text.length)).toBe(1);
  });

  it("rejects indented code, invalid headings and an unclosed fenced block", () => {
    const text = "    # code\n####### too deep\n#tag\n#   \n~~~ts\n# ignored";
    expect(extractMarkdownHeadings(text)).toEqual([]);
    expect(findActiveHeadingIndex([], 0)).toBe(-1);
  });
});

describe("writing actions", () => {
  it.each([
    ["bold", "**"],
    ["italic", "*"],
    ["strike", "~~"],
    ["code", "`"],
  ] as const)("toggles %s with inner, outer and empty selections", (action, marker) => {
    const formatted = apply("a稿b", range(2, 1), action);
    expect(formatted).toEqual(
      entry(`a${marker}稿${marker}b`, 1 + marker.length, 2 + marker.length),
    );
    expect(apply(formatted.text, formatted.selection, action)).toEqual(entry("a稿b", 1, 2));
    expect(apply(formatted.text, range(1, formatted.text.length - 1), action)).toEqual(
      entry("a稿b", 1, 2),
    );
    const empty = apply("", range(-10, 40), action);
    expect(empty).toEqual(entry(marker + marker, marker.length));
    expect(apply(empty.text, empty.selection, action)).toEqual(entry(""));
  });

  it("keeps bold when toggling italic around the same words", () => {
    const both = apply("**word**", range(2, 6), "italic");
    expect(both).toEqual(entry("***word***", 3, 7));
    expect(apply(both.text, both.selection, "italic")).toEqual(entry("**word**", 2, 6));
    expect(apply("**word**", range(0, 8), "italic").text).toBe("***word***");
  });

  it("cycles heading levels and changes explicit levels without stacking markers", () => {
    let current = entry("Title");
    for (const text of ["# Title", "## Title", "### Title", "Title"]) {
      current = apply(current.text, current.selection, "heading");
      expect(current).toEqual(entry(text));
    }
    expect(apply("## 标题", range(5), "h1")).toEqual(entry("# 标题"));
    expect(apply("标题", range(2), "h2")).toEqual(entry("## 标题"));
    expect(apply("# 标题", range(4), "h3")).toEqual(entry("### 标题"));
  });

  it("preserves mobile toolbar selections and excludes the next line at a line boundary", () => {
    expect(apply("first\nsecond", range(0, 12), "list")).toEqual(entry("- first\n- second", 2, 16));
    expect(apply("task", range(4), "todo")).toEqual(entry("- [ ] task"));
    expect(apply("note\nnext", range(0, 5), "quote")).toEqual(entry("> note\nnext", 2, 7));
    expect(apply("above", range(5), "divider")).toEqual(entry("above\n---\n"));
    expect(apply("above\n", range(6), "divider")).toEqual(entry("above\n---\n"));
  });

  it("numbers a multiline selection and removes the numbers on the second click", () => {
    const text = "标题\n甲\n乙\n丙";
    const numbered = apply(text, range(3, 7), "orderedList");
    expect(numbered).toEqual(entry("标题\n1. 甲\n2. 乙\n丙", 6, 13));
    expect(apply(numbered.text, numbered.selection, "orderedList")).toEqual(entry(text, 3, 7));
  });

  it("indents and outdents multiple lines without deleting prose", () => {
    const indented = apply("一\n二", range(0, 3), "indent");
    expect(indented).toEqual(entry("  一\n  二", 2, 7));
    expect(apply(indented.text, indented.selection, "outdent")).toEqual(entry("一\n二", 0, 3));
    expect(apply("\tA\n B\n    C", range(0, 50), "outdent")).toEqual(entry("A\nB\n  C", 0, 7));
  });

  it("keeps the text selection with a moved block, including at the document edges", () => {
    const text = "start\r\n一\r\n二\r\nend";
    const up = apply(text, range(7, 11), "moveLineUp");
    expect(up).toEqual(entry("一\r\n二\r\nstart\r\nend", 0, 4));
    expect(apply(up.text, up.selection, "moveLineDown")).toEqual(entry(text, 7, 11));
    expect(apply("a\nb", range(0), "moveLineUp")).toEqual(entry("a\nb", 0));
    expect(apply("a\nb", range(9), "moveLineDown")).toEqual(entry("a\nb"));
    expect(apply("a\nb\ncd", range(2, 4), "moveLineDown")).toEqual(entry("a\ncd\nb", 5, 6));
  });

  it("selects the missing link field and positions a code fence on separate lines", () => {
    expect(apply("看文档", range(1, 3), "link")).toEqual(entry("看[文档](url)", 6, 9));
    expect(apply("https://t3.codes", range(0, 20), "link")).toEqual(
      entry("[链接](https://t3.codes)", 1, 3),
    );
    expect(apply("", range(0), "link")).toEqual(entry("[](url)", 1));
    expect(apply("", range(0), "codeBlock")).toEqual(entry("```\n\n```", 4));
    expect(apply("a```b", range(1, 4), "codeBlock")).toEqual(entry("a\n````\n```\n````\nb", 7, 10));
  });
});

describe("smart Enter", () => {
  it.each([
    ["  - 一", "  - "],
    ["* a", "* "],
    ["+ a", "+ "],
    ["- [ ] 待办", "- [ ] "],
    ["\t- [x] 已完成", "\t- [ ] "],
    ["  9. 章节", "  10. "],
    ["> 引言", "> "],
  ])("continues %s on desktop and mobile", (text, prefix) => {
    const expected = entry(text + "\n" + prefix);
    expect(handleEnterKeyInMarkdown(text, range(text.length))).toEqual(expected);
    expect(applySmartMarkdownNewline(text, text + "\n")).toEqual(expected);
  });

  it("exits empty items and leaves surrounding paragraphs untouched", () => {
    for (const prefix of ["- ", "  * ", "- [ ] ", "9. ", "> "]) {
      const text = "前\n" + prefix;
      expect(applySmartMarkdownNewline(text + "\n后", text + "\n\n后", text.length + 1)).toEqual(
        entry("前\n\n后", 2),
      );
    }
    expect(handleEnterKeyInMarkdown("- 甲乙丙", range(3, 4))).toEqual(entry("- 甲\n- 丙", 6));
    expect(applySmartMarkdownNewline("- 一\n二", "- 一\n\n二")).toBeNull();
    expect(applySmartMarkdownNewline("- 一\n二", "- 一\n\n二", 5)).toBeNull();
    expect(applySmartMarkdownNewline("- 一\n二", "- 一\n\n二", 4)).toEqual(
      entry("- 一\n- \n二", 6),
    );
  });

  it("ignores composition, correction, paste, stale cursors and plain text", () => {
    for (const next of ["- zh", "- 中", "- 中\n", "- z\n粘贴", "- z\n\n", "- z\r\n", "- z"]) {
      expect(applySmartMarkdownNewline("- z", next)).toBeNull();
    }
    expect(applySmartMarkdownNewline("- 甲乙", "- 甲\n丙")).toBeNull();
    expect(applySmartMarkdownNewline("- 甲乙", "- 甲\n乙", 3)).toBeNull();
    expect(handleEnterKeyInMarkdown("正文", range(2))).toBeNull();
  });
});

describe("literal find and replace", () => {
  it("tracks original offsets and lines without treating query characters as a regex", () => {
    const text = "a.b\r\nA.B\naxb";
    expect(findMarkdownMatches(text, "a.b")).toEqual([
      { start: 0, end: 3, line: 1 },
      { start: 5, end: 8, line: 2 },
    ]);
    expect(findMarkdownMatches(text, "a.b", true)).toEqual([{ start: 0, end: 3, line: 1 }]);
    expect(findMarkdownMatches(text, "")).toEqual([]);
    expect(findMarkdownMatches("İ字字字", "字字")).toEqual([{ start: 1, end: 3, line: 1 }]);
  });
  it("indexes the next match in the edited document, skipping inserted matches", () => {
    expect(replaceMarkdownMatch("a a a", "a", "b", 1)).toEqual({
      ...entry("a b a", 2, 3),
      nextIndex: 1,
    });
    expect(replaceMarkdownMatch("a a", "a", "aa", 0)).toEqual({
      ...entry("aa a", 0, 2),
      nextIndex: 2,
    });
    expect(replaceMarkdownMatch("a a", "a", "", 1)).toEqual({ ...entry("a ", 2), nextIndex: 0 });
    expect(replaceMarkdownMatch("A a", "a", "字", 0, true)).toEqual({
      ...entry("A 字", 2, 3),
      nextIndex: -1,
    });
  });
  it("replaces each original occurrence once and preserves dollar signs literally", () => {
    expect(replaceAllMarkdownMatches("ABC abc", "abc", "$&")).toEqual({
      ...entry("$& $&", 0, 2),
      count: 2,
    });
    expect(replaceAllMarkdownMatches("ABC abc", "abc", "", true)).toEqual({
      ...entry("ABC "),
      count: 1,
    });
    expect(replaceAllMarkdownMatches("原稿", "", "字")).toEqual({ ...entry("原稿", 0), count: 0 });
  });
});

describe("writing history", () => {
  it("coalesces a burst of typing, restores selections, and respects a pause", () => {
    const initial = createWritingHistory("稿", range(0, 1));
    const first = pushWritingHistory(initial, entry("草"), { nowMs: 0 });
    const burst = pushWritingHistory(first, entry("草稿"), { nowMs: 500 });
    const paused = pushWritingHistory(burst, entry("草稿一"), { nowMs: 1200 });
    expect(canUndoWritingHistory(initial)).toBe(false);
    expect(undoWritingHistory(paused).present).toEqual(entry("草稿"));
    const undone = undoWritingHistory(burst);
    expect(undone.present).toEqual(entry("稿", 0, 1));
    expect(undoWritingHistory(undone)).toBe(undone);
    expect(canRedoWritingHistory(undone)).toBe(true);
    expect(redoWritingHistory(undone).present).toEqual(burst.present);
    expect(redoWritingHistory(burst)).toBe(burst);
  });

  it("isolates forced edits on both sides and invalidates redo only for text changes", () => {
    const first = pushWritingHistory(createWritingHistory(""), entry("a"), { nowMs: 0 });
    const forced = pushWritingHistory(first, entry("**a**", 2, 3), { force: true, nowMs: 1 });
    const typed = pushWritingHistory(forced, entry("**ab**", 4), { nowMs: 2 });
    const undone = undoWritingHistory(typed);
    expect(undone.present).toEqual(forced.present);
    expect(undoWritingHistory(undone).present).toEqual(first.present);
    const moved = pushWritingHistory(undone, entry("**a**", 3), { nowMs: 3 });
    expect(canRedoWritingHistory(moved)).toBe(true);
    const branched = pushWritingHistory(moved, entry("**ac**", 4), { nowMs: 4 });
    expect(canRedoWritingHistory(branched)).toBe(false);
    expect(undoWritingHistory(branched).present).toEqual(moved.present);
  });

  it("bounds undo steps and allows a shorter typing window", () => {
    let history = createWritingHistory("");
    for (const nowMs of [100, 200, 300]) {
      history = pushWritingHistory(history, entry(String(nowMs)), {
        nowMs,
        coalesceMs: 50,
        maxEntries: 2,
      });
    }
    const oldest = undoWritingHistory(undoWritingHistory(history));
    expect(oldest.present).toEqual(entry("100"));
    expect(canUndoWritingHistory(oldest)).toBe(false);
  });
});
