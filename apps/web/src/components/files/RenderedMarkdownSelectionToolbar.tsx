import { mapRenderedSelectionToSourceLines } from "@t3tools/client-runtime/manuscript";
import { useGT } from "gt-react";
import { MessageCircleIcon, QuoteIcon } from "lucide-react";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { dismissChatOverlaysIn } from "~/components/chat/dismissChatOverlaysIn";
import { Button } from "~/components/ui/button";
import { usePortalContainer } from "~/components/ui/portal-container";
import { Textarea } from "~/components/ui/textarea";
import { useOwnerWindow } from "~/lib/ownerWindow";
import {
  isSelectionRectVisible,
  observeSelectionActions,
  resolveSelectionToolbarMaxWidth,
  resolveSelectionToolbarPosition,
} from "~/lib/selectionActions";
import type { ReviewCommentContext } from "~/reviewCommentContext";
import { buildFileReviewComment } from "~/reviewCommentContext";
import { resolveReviewCommentSectionTitle } from "@t3tools/shared/reviewCommentFormat";
import { FILE_COMMENT_SECTION_TITLE } from "@t3tools/shared/reviewCommentFormat";

import { nextFileCommentId } from "./fileCommentAnnotations";

export interface RenderedMarkdownSelectionSnapshot {
  readonly text: string;
  readonly contextHint?: number | undefined;
  readonly bounds: DOMRect;
  readonly selection: { readonly top: number; readonly bottom: number };
  readonly anchorLeft: number;
}

export function buildRenderedMarkdownReviewComment(input: {
  readonly filePath: string;
  readonly sourceMarkdown: string;
  readonly selectedText: string;
  readonly commentText: string;
  readonly contextHint?: number | undefined;
}): ReviewCommentContext {
  const id = nextFileCommentId();
  const mapped = mapRenderedSelectionToSourceLines(
    input.sourceMarkdown,
    input.selectedText,
    input.contextHint,
  );
  if (mapped) {
    return buildFileReviewComment({
      id,
      filePath: input.filePath,
      startLine: mapped.startLine,
      endLine: mapped.endLine,
      text: input.commentText,
      contents: input.sourceMarkdown,
    });
  }
  const trimmedText = input.commentText.trim();
  const sectionId = `file:${input.filePath}`;
  return {
    id,
    sectionId,
    sectionTitle: resolveReviewCommentSectionTitle({
      sectionId,
      sectionTitle: FILE_COMMENT_SECTION_TITLE,
      text: trimmedText,
    }),
    filePath: input.filePath,
    startIndex: 0,
    endIndex: 0,
    // oxlint-disable-next-line t3code/no-untranslated-copy -- stored in the review comment record sent to the agent
    rangeLabel: "Excerpt",
    text: trimmedText,
    diff: input.selectedText.trim(),
    fenceLanguage: "markdown",
  };
}

function readContainerSelection(
  container: HTMLElement,
  resolveContextHint?: (node: Node) => number | undefined,
): RenderedMarkdownSelectionSnapshot | null {
  const selection = container.ownerDocument.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  if (!container.contains(range.commonAncestorContainer)) return null;
  const text = selection.toString().trim();
  if (!text) return null;
  const bounds = container.getBoundingClientRect();
  const rects = Array.from(range.getClientRects()).filter(
    (rect) => (rect.width > 0 || rect.height > 0) && isSelectionRectVisible(rect, [bounds]),
  );
  const fallbackRect = range.getBoundingClientRect();
  const visible =
    rects.length > 0
      ? rects
      : fallbackRect.width > 0 || fallbackRect.height > 0
        ? [fallbackRect]
        : [];
  if (visible.length === 0) return null;
  return {
    text,
    contextHint: resolveContextHint?.(range.startContainer),
    bounds,
    selection: {
      top: Math.min(...visible.map((rect) => rect.top)),
      bottom: Math.max(...visible.map((rect) => rect.bottom)),
    },
    anchorLeft: Math.max(bounds.left, Math.min(...visible.map((rect) => rect.left))),
  };
}

export function RenderedMarkdownSelectionToolbar(props: {
  readonly container: HTMLElement | null;
  readonly filePath: string;
  readonly sourceMarkdown: string;
  readonly resolveContextHint?: ((node: Node) => number | undefined) | undefined;
  readonly onSubmitComment: (comment: ReviewCommentContext) => void;
}) {
  const { container, filePath, sourceMarkdown, resolveContextHint, onSubmitComment } = props;
  const gt = useGT();
  const view = useOwnerWindow();
  const portalContainer = usePortalContainer();
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const actionsRef = useRef<ReturnType<typeof observeSelectionActions> | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const [snapshot, setSnapshot] = useState<RenderedMarkdownSelectionSnapshot | null>(null);
  const [commenting, setCommenting] = useState(false);
  const [commentText, setCommentText] = useState("");

  const readSelection = useEffectEvent(() =>
    readContainerSelection(container!, resolveContextHint),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- positions the floating toolbar beside the active DOM selection
  useLayoutEffect(() => {
    const toolbar = toolbarRef.current;
    if (!toolbar || !snapshot) return;
    const viewport = { width: view.innerWidth, height: view.innerHeight };
    toolbar.style.left = "0px";
    toolbar.style.maxWidth = `${resolveSelectionToolbarMaxWidth({ bounds: snapshot.bounds, viewport })}px`;
    const position = resolveSelectionToolbarPosition({
      bounds: snapshot.bounds,
      selection: snapshot.selection,
      anchorLeft: snapshot.anchorLeft,
      size: { width: toolbar.offsetWidth, height: toolbar.offsetHeight },
      viewport,
    });
    toolbar.style.left = `${position.x}px`;
    toolbar.style.top = `${position.y}px`;
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks DOM text selection within the rendered markdown container
  useEffect(() => {
    if (!container) return;
    const clear = () => {
      if (commenting) return;
      setSnapshot(null);
    };
    const update = () => {
      if (commenting) return;
      setSnapshot(readSelection());
    };
    const actions = observeSelectionActions({
      element: container,
      getActionElement: () => toolbarRef.current,
      restoreAfterScroll: true,
      immediateMultiClick: true,
      onSelection: update,
      onDismiss: clear,
    });
    actionsRef.current = actions;
    view.document.addEventListener("selectionchange", actions.selectionChanged);
    return () => {
      view.document.removeEventListener("selectionchange", actions.selectionChanged);
      actions.dispose();
      actionsRef.current = null;
    };
  }, [commenting, container, view]);

  if (!snapshot) return null;

  const dismiss = () => {
    actionsRef.current?.cancel();
    setCommenting(false);
    setCommentText("");
    setSnapshot(null);
  };

  const commit = (text: string) => {
    const comment = buildRenderedMarkdownReviewComment({
      filePath,
      sourceMarkdown,
      selectedText: snapshot.text,
      commentText: text,
      contextHint: snapshot.contextHint,
    });
    dismiss();
    view.document.getSelection()?.removeAllRanges();
    onSubmitComment(comment);
    dismissChatOverlaysIn(view);
  };

  return createPortal(
    <div
      ref={toolbarRef}
      role="toolbar"
      aria-label={gt`Selection actions`}
      data-markdown-selection-toolbar=""
      className="fixed z-50 flex flex-col gap-1.5 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg"
      onPointerDown={(event) => {
        if (!commenting) event.preventDefault();
        event.stopPropagation();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          dismiss();
        }
      }}
    >
      {commenting ? (
        <div className="flex w-72 flex-col gap-2 p-1.5">
          <p className="line-clamp-2 border-s-2 border-border ps-2 text-2xs text-muted-foreground">
            {snapshot.text}
          </p>
          <Textarea
            ref={inputRef}
            size="sm"
            rows={2}
            autoFocus
            value={commentText}
            placeholder={gt`Add a note for the assistant…`}
            onChange={(event) => setCommentText(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                !event.shiftKey &&
                !event.nativeEvent.isComposing &&
                commentText.trim()
              ) {
                event.preventDefault();
                commit(commentText);
              }
            }}
          />
          <div className="flex items-center justify-end gap-1.5">
            <Button type="button" size="xs" variant="ghost" onClick={dismiss}>
              {gt`Cancel`}
            </Button>
            <Button
              type="button"
              size="xs"
              disabled={!commentText.trim()}
              onClick={() => commit(commentText)}
            >
              {gt`Comment`}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-0.5">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label={gt`Quote selection in composer`}
            onClick={() => commit("")}
          >
            <QuoteIcon aria-hidden="true" />
            {gt({ context: "verb, quotes selected text into the prompt" })`Quote`}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label={gt`Comment on selection`}
            onClick={() => {
              setCommenting(true);
              queueMicrotask(() => inputRef.current?.focus());
            }}
          >
            <MessageCircleIcon aria-hidden="true" />
            {gt({ context: "verb, adds a comment on selected text" })`Comment`}
          </Button>
        </div>
      )}
    </div>,
    portalContainer ?? view.document.body,
  );
}
