import { describe, expect, it } from "vite-plus/test";

import {
  applyMarkdownAction,
  applySmartMarkdownNewline,
  canEditWorkspaceFile,
  computeDocumentStats,
  computeManuscriptStats,
  createWritingHistory,
  detectFileSaveConflict,
  isMarkdownEditableFile,
  isTextEditableFile,
  pushWritingHistory,
  redoWritingHistory,
  resolveSavedPreviewOverride,
  shouldPreventEditorLeave,
  undoWritingHistory,
} from "./file-editor";

describe("file-editor", () => {
  it("evaluates edit eligibility and blocks truncated, missing, non-text, or unauthorized files", () => {
    expect(
      canEditWorkspaceFile({
        canWriteFiles: true,
        isTextFile: true,
        truncated: false,
        exists: true,
      }),
    ).toBe(true);
    expect(
      canEditWorkspaceFile({
        canWriteFiles: true,
        isTextFile: true,
        truncated: false,
      }),
    ).toBe(true);
    expect(
      canEditWorkspaceFile({
        canWriteFiles: false,
        isTextFile: true,
        truncated: false,
        exists: true,
      }),
    ).toBe(false);
    expect(
      canEditWorkspaceFile({
        canWriteFiles: true,
        isTextFile: true,
        truncated: true,
        exists: true,
      }),
    ).toBe(false);
    expect(
      canEditWorkspaceFile({
        canWriteFiles: true,
        isTextFile: false,
        truncated: false,
        exists: true,
      }),
    ).toBe(false);
    expect(
      canEditWorkspaceFile({
        canWriteFiles: true,
        isTextFile: true,
        truncated: false,
        readFileTruncated: true,
        exists: true,
      }),
    ).toBe(false);
    expect(
      canEditWorkspaceFile({
        canWriteFiles: true,
        isTextFile: true,
        truncated: false,
        exists: false,
      }),
    ).toBe(false);
    expect(
      canEditWorkspaceFile({
        canWriteFiles: true,
        isTextFile: true,
        truncated: false,
        readOnly: true,
        exists: true,
      }),
    ).toBe(false);
    expect(
      canEditWorkspaceFile({
        canWriteFiles: true,
        isTextFile: true,
        truncated: false,
        isDecodedText: true,
        exists: true,
      }),
    ).toBe(false);
  });

  it("distinguishes markdown and text editable files from binary and media files", () => {
    expect(isMarkdownEditableFile("docs/README.md")).toBe(true);
    expect(isMarkdownEditableFile("notes.markdown")).toBe(true);
    expect(isMarkdownEditableFile("guide.mdx")).toBe(true);
    expect(isMarkdownEditableFile("src/index.ts")).toBe(false);

    expect(isTextEditableFile("src/index.ts")).toBe(true);
    expect(isTextEditableFile("docs/README.md")).toBe(true);
    expect(isTextEditableFile("Dockerfile")).toBe(true);
    expect(isTextEditableFile("assets/logo.png")).toBe(false);
    expect(isTextEditableFile("clip.mp4")).toBe(false);
    expect(isTextEditableFile("manual.pdf")).toBe(false);
    expect(isTextEditableFile("archive.zip")).toBe(false);
    expect(isTextEditableFile(null)).toBe(false);
  });

  it("computes words, characters, and lines for empty, English, and Chinese documents", () => {
    expect(computeDocumentStats("")).toEqual({ words: 0, characters: 0, lines: 1 });
    expect(computeDocumentStats("Hello world\nSecond line")).toEqual({
      words: 4,
      characters: 23,
      lines: 2,
    });
    expect(computeDocumentStats("中文测试 text\n第三行")).toEqual({
      words: 8,
      characters: 13,
      lines: 2,
    });
  });

  it("counts mixed Chinese manuscript and selection words and estimates speech and reading", () => {
    const text = "你好，Hello world！ T3 Code\n# 标题";
    expect(computeManuscriptStats(text, { start: 0, end: 8 })).toMatchObject({
      words: 8,
      selectionWords: 3,
      speakingSeconds: 2,
      readingMinutes: 1,
    });
    expect(computeManuscriptStats("稿".repeat(300)).speakingSeconds).toBe(75);
  });

  it("coalesces typing for 600 ms and isolates forced edits and subsequent typing", () => {
    const entry = (text: string) => ({
      text,
      selection: { start: text.length, end: text.length },
    });
    const first = pushWritingHistory(createWritingHistory(""), entry("你"), { nowMs: 0 });
    const typed = pushWritingHistory(first, entry("你好"), { nowMs: 599 });
    expect(undoWritingHistory(typed).present.text).toBe("");
    const paused = pushWritingHistory(typed, entry("你好啊"), { nowMs: 1200 });
    expect(undoWritingHistory(paused).present).toEqual(entry("你好"));
    const heading = pushWritingHistory(typed, entry("# 你好"), { nowMs: 600, force: true });
    const more = pushWritingHistory(heading, entry("# 你好啊"), { nowMs: 601 });
    expect(undoWritingHistory(more).present).toEqual(entry("# 你好"));
    expect(undoWritingHistory(heading).present).toEqual(entry("你好"));
    expect(redoWritingHistory(undoWritingHistory(more)).present).toEqual(more.present);
  });

  it.each([
    ["- 甲", "- 甲\n- "],
    ["9. 甲", "9. 甲\n10. "],
    ["- [x] 甲", "- [x] 甲\n- [ ] "],
    ["> 甲", "> 甲\n> "],
    ["- ", ""],
    ["- [ ] ", ""],
  ])("continues or exits a Markdown line after %s", (before, after) => {
    expect(applySmartMarkdownNewline(before, before + "\n")).toEqual({
      text: after,
      selection: { start: after.length, end: after.length },
    });
  });

  it("wraps selection and places cursor inside templates for inline markdown actions", () => {
    expect(applyMarkdownAction("hello world", { start: 6, end: 11 }, "bold")).toEqual({
      text: "hello **world**",
      selection: { start: 8, end: 13 },
    });
    expect(applyMarkdownAction("hello ", { start: 6, end: 6 }, "bold")).toEqual({
      text: "hello ****",
      selection: { start: 8, end: 8 },
    });
    expect(applyMarkdownAction("hello world", { start: 0, end: 5 }, "italic")).toEqual({
      text: "*hello* world",
      selection: { start: 1, end: 6 },
    });
    expect(applyMarkdownAction("", { start: 0, end: 0 }, "code")).toEqual({
      text: "``",
      selection: { start: 1, end: 1 },
    });
    expect(applyMarkdownAction("const x = 1", { start: 6, end: 7 }, "code")).toEqual({
      text: "const `x` = 1",
      selection: { start: 7, end: 8 },
    });
  });

  it("applies heading cycling, list, todo, quote, and divider markdown actions", () => {
    const h1 = applyMarkdownAction("Title", { start: 5, end: 5 }, "heading");
    expect(h1).toEqual({ text: "# Title", selection: { start: 7, end: 7 } });
    const h2 = applyMarkdownAction(h1.text, h1.selection, "heading");
    expect(h2).toEqual({ text: "## Title", selection: { start: 8, end: 8 } });
    const h3 = applyMarkdownAction(h2.text, h2.selection, "heading");
    expect(h3).toEqual({ text: "### Title", selection: { start: 9, end: 9 } });
    const cleared = applyMarkdownAction(h3.text, h3.selection, "heading");
    expect(cleared).toEqual({ text: "Title", selection: { start: 5, end: 5 } });

    expect(applyMarkdownAction("first\nsecond", { start: 0, end: 12 }, "list")).toEqual({
      text: "- first\n- second",
      selection: { start: 2, end: 16 },
    });
    expect(applyMarkdownAction("task", { start: 4, end: 4 }, "todo")).toEqual({
      text: "- [ ] task",
      selection: { start: 10, end: 10 },
    });
    expect(applyMarkdownAction("note", { start: 0, end: 4 }, "quote")).toEqual({
      text: "> note",
      selection: { start: 2, end: 6 },
    });
    expect(applyMarkdownAction("above", { start: 5, end: 5 }, "divider")).toEqual({
      text: "above\n---\n",
      selection: { start: 10, end: 10 },
    });
    expect(applyMarkdownAction("above\n", { start: 6, end: 6 }, "divider")).toEqual({
      text: "above\n---\n",
      selection: { start: 10, end: 10 },
    });
  });

  it("detects truncated server files and remote save conflicts accurately", () => {
    expect(
      detectFileSaveConflict({
        baseContents: "v1",
        latestContents: "v2",
        latestExists: true,
        latestTruncated: true,
        draftContents: "draft",
      }),
    ).toEqual({ kind: "truncated" });

    expect(
      detectFileSaveConflict({
        baseContents: "v1",
        latestContents: "v2",
        latestExists: true,
        latestTruncated: false,
        latestReadOnly: true,
        draftContents: "draft",
      }),
    ).toEqual({ kind: "read_only" });

    expect(
      detectFileSaveConflict({
        baseContents: "v1",
        latestContents: "v2",
        latestExists: true,
        latestTruncated: false,
        draftContents: "draft",
      }),
    ).toEqual({ kind: "conflict", latestContents: "v2" });

    expect(
      detectFileSaveConflict({
        baseContents: "v1",
        latestContents: "draft",
        latestExists: true,
        latestTruncated: false,
        draftContents: "draft",
      }),
    ).toEqual({ kind: "ready" });

    expect(
      detectFileSaveConflict({
        baseContents: "v1",
        latestContents: "v1",
        latestExists: true,
        latestTruncated: false,
        draftContents: "draft",
      }),
    ).toEqual({ kind: "ready" });

    expect(
      detectFileSaveConflict({
        baseContents: "v1",
        latestContents: "",
        latestExists: false,
        latestTruncated: false,
        draftContents: "draft",
      }),
    ).toEqual({ kind: "deleted" });
  });

  it("expires saved preview override as soon as a new fileData reference arrives", () => {
    const staleFileData = { contents: "old" };
    const refreshedFileData = { contents: "new" };
    const override = {
      relativePath: "docs/notes.md",
      contents: "new",
      staleFileData,
    };

    expect(
      resolveSavedPreviewOverride({
        override,
        activeRelativePath: "docs/notes.md",
        currentFileData: staleFileData,
      }),
    ).toBe("new");

    expect(
      resolveSavedPreviewOverride({
        override,
        activeRelativePath: "docs/notes.md",
        currentFileData: refreshedFileData,
      }),
    ).toBeNull();

    expect(
      resolveSavedPreviewOverride({
        override,
        activeRelativePath: "docs/other.md",
        currentFileData: staleFileData,
      }),
    ).toBeNull();
  });

  it("controls usePreventRemove state across unsaved edits, in-flight save, and confirmed leave", () => {
    expect(
      shouldPreventEditorLeave({
        hasUnsavedChanges: false,
        isSaving: false,
        hasPendingLeaveAction: false,
      }),
    ).toBe(false);
    expect(
      shouldPreventEditorLeave({
        hasUnsavedChanges: true,
        isSaving: false,
        hasPendingLeaveAction: false,
      }),
    ).toBe(true);
    expect(
      shouldPreventEditorLeave({
        hasUnsavedChanges: false,
        isSaving: true,
        hasPendingLeaveAction: false,
      }),
    ).toBe(true);
    expect(
      shouldPreventEditorLeave({
        hasUnsavedChanges: true,
        isSaving: false,
        hasPendingLeaveAction: true,
      }),
    ).toBe(false);
  });
});
