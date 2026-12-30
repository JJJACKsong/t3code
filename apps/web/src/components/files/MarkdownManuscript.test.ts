import { buildParagraphConflictBlocks } from "@t3tools/client-runtime/manuscript";
import { describe, expect, it } from "vite-plus/test";

import { normalizeRelativeFilePath } from "./FileCrudDialogs";
import { resolveMarkdownViewMode } from "./filePreviewMode";
import { mergeConflictBlocks } from "./ParagraphConflictBanner";
import { buildRenderedMarkdownReviewComment } from "./RenderedMarkdownSelectionToolbar";

describe("markdown manuscript helpers", () => {
  it("resolves tri-state markdown mode while honoring legacy render preference", () => {
    expect(resolveMarkdownViewMode("split", false)).toBe("source");
    expect(resolveMarkdownViewMode("reading", false)).toBe("source");
    expect(resolveMarkdownViewMode("split", true)).toBe("split");
    expect(resolveMarkdownViewMode("reading", true)).toBe("reading");
    expect(resolveMarkdownViewMode(null, true)).toBe("reading");
    expect(resolveMarkdownViewMode(null, false)).toBe("source");
  });

  it("maps rendered selections to source lines and falls back to excerpt when ambiguous", () => {
    const source = "# 标题\n\n第一段 **重点** 内容\n\n重复句\n\n重复句";
    const mapped = buildRenderedMarkdownReviewComment({
      filePath: "docs/script.md",
      sourceMarkdown: source,
      selectedText: "第一段 重点 内容",
      commentText: "节奏紧凑",
    });
    expect(mapped.startIndex).toBe(2);
    expect(mapped.endIndex).toBe(2);
    expect(mapped.rangeLabel).toBe("L3");
    expect(mapped.text).toBe("节奏紧凑");

    const fallback = buildRenderedMarkdownReviewComment({
      filePath: "docs/script.md",
      sourceMarkdown: source,
      selectedText: "重复句",
      commentText: "需要区分",
    });
    expect(fallback.rangeLabel).toBe("Excerpt");
    expect(fallback.diff).toBe("重复句");
    expect(fallback.text).toBe("需要区分");
  });

  it("auto-merges non-conflicting paragraph blocks and honors per-conflict choices", () => {
    const blocks = buildParagraphConflictBlocks(
      "intro\n\nmiddle\n\nend",
      "my intro\n\nmiddle\n\nmy end",
      "intro\n\ndisk middle\n\ndisk end",
    );
    const conflictIndex = blocks.findIndex((block) => block.kind === "conflict");
    expect(conflictIndex).toBeGreaterThanOrEqual(0);
    expect(mergeConflictBlocks(blocks, new Map([[conflictIndex, "disk"]]))).toBe(
      "my intro\n\ndisk middle\n\ndisk end",
    );
    expect(mergeConflictBlocks(blocks, new Map([[conflictIndex, "local"]]))).toBe(
      "my intro\n\ndisk middle\n\nmy end",
    );
  });

  it("validates workspace-relative file paths for CRUD dialogs", () => {
    expect(normalizeRelativeFilePath("docs/draft.md")).toBe("docs/draft.md");
    expect(normalizeRelativeFilePath("docs\\draft.md")).toBe("docs/draft.md");
    expect(normalizeRelativeFilePath("  notes/a.md  ")).toBe("notes/a.md");
    expect(normalizeRelativeFilePath("")).toBeNull();
    expect(normalizeRelativeFilePath("/etc/passwd")).toBeNull();
    expect(normalizeRelativeFilePath("docs/")).toBeNull();
    expect(normalizeRelativeFilePath("../secret.md")).toBeNull();
    expect(normalizeRelativeFilePath("a/./b.md")).toBeNull();
  });
});
