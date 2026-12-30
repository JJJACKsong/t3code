import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import appCss from "~/index.css?inline";
import { render } from "../../../test/render";
import { type FileCrudCommandRunner, FileCrudDialogs } from "./FileCrudDialogs";
import {
  MANUSCRIPT_SPEECH_RATE_STORAGE_KEY,
  MarkdownModeToggle,
  MarkdownOutlinePopover,
  ManuscriptStatusBar,
} from "./MarkdownManuscriptControls";
import { ParagraphConflictBanner } from "./ParagraphConflictBanner";
import { RenderedMarkdownSelectionToolbar } from "./RenderedMarkdownSelectionToolbar";

function withAppCss(): Disposable {
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  return { [Symbol.dispose]: () => style.remove() };
}

function SelectionToolbarHarness(props: { readonly onSubmitComment: (comment: unknown) => void }) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  return (
    <div>
      <div id="rendered-md-test" ref={setContainer}>
        <p>First unique paragraph for annotation</p>
      </div>
      <RenderedMarkdownSelectionToolbar
        container={container}
        filePath="draft.md"
        sourceMarkdown={"# Title\n\nFirst unique paragraph for annotation\n"}
        onSubmitComment={props.onSubmitComment}
      />
    </div>
  );
}

function resetSpeechRate(): Disposable {
  localStorage.removeItem(MANUSCRIPT_SPEECH_RATE_STORAGE_KEY);
  return { [Symbol.dispose]: () => localStorage.removeItem(MANUSCRIPT_SPEECH_RATE_STORAGE_KEY) };
}

describe("MarkdownManuscript UI", () => {
  it("switches between Source, Split, and Reading modes", async () => {
    const onModeChange = vi.fn();
    await using screen = await render(
      <MarkdownModeToggle mode="source" onModeChange={onModeChange} />,
      { router: false },
    );
    await userEvent.click(screen.getByRole("button", { name: "Split" }));
    expect(onModeChange).toHaveBeenCalledWith("split");
    await userEvent.click(screen.getByRole("button", { name: "Reading" }));
    expect(onModeChange).toHaveBeenCalledWith("reading");
  });

  it("shows extracted headings in the outline popover and jumps on click", async () => {
    const onSelectHeading = vi.fn();
    await using screen = await render(
      <MarkdownOutlinePopover
        markdown={"# Opening\n\nBody\n\n## Details\n\nMore"}
        onSelectHeading={onSelectHeading}
      />,
      { router: false },
    );
    await userEvent.click(screen.getByRole("button", { name: "Document outline" }));
    await expect.element(page.getByText("Opening")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: /Details/ }));
    expect(onSelectHeading).toHaveBeenCalledWith(
      expect.objectContaining({ level: 2, text: "Details", line: 5 }),
    );
  });

  it("computes manuscript stats and updates duration across 260/300/340 speech rates", async () => {
    using _speechRate = resetSpeechRate();
    const markdown = `${"字".repeat(300)} hello world`;
    await using screen = await render(
      <ManuscriptStatusBar
        markdown={markdown}
        pendingSave={false}
        changedOnDisk={false}
        readOnly={false}
      />,
      { router: false },
    );
    await expect.element(screen.getByText("300 chars")).toBeVisible();
    await expect.element(screen.getByText("2 words")).toBeVisible();
    await expect.element(screen.getByText("1 paragraphs")).toBeVisible();
    await expect.element(screen.getByText("Saved")).toBeVisible();
    expect(screen.container.querySelector("[data-manuscript-duration]")?.textContent).toBe("01:01");

    await userEvent.click(screen.getByRole("combobox", { name: "Speech rate" }));
    await userEvent.click(page.getByRole("option", { name: "260 chars/min" }));
    await vi.waitFor(() => {
      expect(screen.container.querySelector("[data-manuscript-duration]")?.textContent).toBe(
        "01:10",
      );
    });
  });

  it("resolves paragraph conflicts per block and applies the merged document", async () => {
    const onApplyMerged = vi.fn();
    await using screen = await render(
      <ParagraphConflictBanner
        baseText={"intro\n\nmiddle\n\nend"}
        localText={"my intro\n\nmiddle\n\nmy end"}
        diskText={"intro\n\ndisk middle\n\ndisk end"}
        canWriteFiles
        isOverwriting={false}
        onApplyMerged={onApplyMerged}
        onOverwriteAll={vi.fn()}
        onDropDraft={vi.fn()}
      />,
      { router: false },
    );
    await userEvent.click(screen.getByRole("button", { name: "Compare paragraphs" }));
    const applyButton = screen.getByRole("button", { name: "Apply merged version" });
    await expect.element(applyButton).toBeDisabled();

    await userEvent.click(screen.getByRole("button", { name: "Use disk" }));
    await expect.element(applyButton).toBeEnabled();
    await userEvent.click(applyButton);
    expect(onApplyMerged).toHaveBeenCalledWith(
      "my intro\n\ndisk middle\n\ndisk end",
      "intro\n\ndisk middle\n\ndisk end",
    );
  });

  it("shows floating Quote and Comment actions for rendered markdown selections", async () => {
    using _css = withAppCss();
    const onSubmitComment = vi.fn();
    await using screen = await render(
      <SelectionToolbarHarness onSubmitComment={onSubmitComment} />,
      { router: false },
    );
    const target = screen.container.querySelector("#rendered-md-test p")!;
    const range = document.createRange();
    range.selectNodeContents(target.firstChild!);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
    target.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));

    const quoteButton = await vi.waitFor(() => {
      const btn = document.querySelector<HTMLButtonElement>(
        '[data-markdown-selection-toolbar] button[aria-label="Quote selection in composer"]',
      );
      if (!btn) throw new Error("quote toolbar not visible");
      return btn;
    });
    quoteButton.click();

    await vi.waitFor(() => {
      expect(onSubmitComment).toHaveBeenCalledWith(
        expect.objectContaining({
          filePath: "draft.md",
          startIndex: 2,
          endIndex: 2,
          rangeLabel: "L3",
          text: "",
        }),
      );
    });
  });

  it("supports creating, renaming, and permanently deleting workspace files with confirmation", async () => {
    using _css = withAppCss();
    const runner: FileCrudCommandRunner = {
      createFile: vi.fn(async ({ relativePath }) => AsyncResult.success({ relativePath })),
      renameFile: vi.fn(async ({ newRelativePath }) =>
        AsyncResult.success({ relativePath: newRelativePath }),
      ),
      deleteFile: vi.fn(async ({ relativePath }) => AsyncResult.success({ relativePath })),
    };
    const onCreated = vi.fn();
    const onRenamed = vi.fn();
    const onDeleted = vi.fn();
    const onClose = vi.fn();
    const envId = EnvironmentId.make("env-crud-test");

    await using screen = await render(
      <FileCrudDialogs
        environmentId={envId}
        cwd="/repo"
        dialog={{ kind: "create", initialPath: "docs/" }}
        runner={runner}
        onClose={onClose}
        onCreated={onCreated}
        onRenamed={onRenamed}
        onDeleted={onDeleted}
      />,
      { router: false },
    );
    await userEvent.type(page.getByRole("textbox", { name: "File path" }), "new.md");
    await userEvent.click(page.getByRole("button", { name: "Create file" }));
    await vi.waitFor(() => expect(onCreated).toHaveBeenCalledWith("docs/new.md"));
    expect(runner.createFile).toHaveBeenCalledWith({
      environmentId: envId,
      cwd: "/repo",
      relativePath: "docs/new.md",
      contents: "",
    });

    await screen.rerender(
      <FileCrudDialogs
        environmentId={envId}
        cwd="/repo"
        dialog={{ kind: "rename", relativePath: "docs/new.md" }}
        runner={runner}
        onClose={onClose}
        onCreated={onCreated}
        onRenamed={onRenamed}
        onDeleted={onDeleted}
      />,
    );
    const renameInput = page.getByRole("textbox", { name: "New file path" });
    await userEvent.clear(renameInput);
    await userEvent.type(renameInput, "docs/final.md");
    await userEvent.click(page.getByRole("button", { name: "Rename" }));
    await vi.waitFor(() => expect(onRenamed).toHaveBeenCalledWith("docs/new.md", "docs/final.md"));
    expect(runner.renameFile).toHaveBeenCalledWith({
      environmentId: envId,
      cwd: "/repo",
      relativePath: "docs/new.md",
      newRelativePath: "docs/final.md",
    });

    await screen.rerender(
      <FileCrudDialogs
        environmentId={envId}
        cwd="/repo"
        dialog={{ kind: "delete", relativePath: "docs/final.md" }}
        runner={runner}
        onClose={onClose}
        onCreated={onCreated}
        onRenamed={onRenamed}
        onDeleted={onDeleted}
      />,
    );
    await expect.element(page.getByText(/permanently deleted from disk/i)).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Delete permanently" }));
    await vi.waitFor(() => expect(onDeleted).toHaveBeenCalledWith("docs/final.md"));
    expect(runner.deleteFile).toHaveBeenCalledWith({
      environmentId: envId,
      cwd: "/repo",
      relativePath: "docs/final.md",
      permanent: true,
    });
  });
});
