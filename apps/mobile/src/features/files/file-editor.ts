import { filePreviewKind } from "@t3tools/shared/filePreview";

import { isMarkdownPreviewFile, isSvgImagePreviewFile } from "./filePath";

export type MarkdownActionId =
  | "heading"
  | "bold"
  | "italic"
  | "list"
  | "todo"
  | "quote"
  | "code"
  | "divider";

export interface TextSelection {
  readonly start: number;
  readonly end: number;
}

export interface DocumentStats {
  readonly words: number;
  readonly characters: number;
  readonly lines: number;
}

export type FileSaveConflictResult =
  | { readonly kind: "ready" }
  | { readonly kind: "truncated" }
  | { readonly kind: "read_only" }
  | { readonly kind: "deleted" }
  | { readonly kind: "conflict"; readonly latestContents: string };

export function isMarkdownEditableFile(path: string | null): boolean {
  return path !== null && isMarkdownPreviewFile(path);
}

export function isTextEditableFile(path: string | null): boolean {
  if (path === null || path.trim().length === 0) {
    return false;
  }
  const kind = filePreviewKind({ name: path });
  if (
    kind === "image" ||
    kind === "video" ||
    kind === "audio" ||
    kind === "pdf" ||
    kind === "font" ||
    kind === "archive" ||
    kind === "sqlite" ||
    kind === "docx" ||
    kind === "xlsx" ||
    kind === "pptx" ||
    kind === "odt" ||
    kind === "ods" ||
    kind === "odp" ||
    kind === "epub" ||
    kind === "ipynb"
  ) {
    return isSvgImagePreviewFile(path);
  }
  return true;
}

export function canEditWorkspaceFile(input: {
  readonly canWriteFiles: boolean;
  readonly isTextFile: boolean;
  readonly truncated: boolean;
  readonly readFileTruncated?: boolean | undefined;
  readonly exists?: boolean | undefined;
  readonly readOnly?: boolean | undefined;
  readonly isDecodedText?: boolean | undefined;
}): boolean {
  return (
    input.canWriteFiles &&
    input.isTextFile &&
    input.truncated === false &&
    input.readFileTruncated !== true &&
    input.exists !== false &&
    input.readOnly !== true &&
    input.isDecodedText !== true
  );
}

export function computeDocumentStats(contents: string): DocumentStats {
  const characters = contents.length;
  const lines = contents.length === 0 ? 1 : contents.split(/\r\n|\r|\n/).length;
  const matches = contents.match(
    /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|[A-Za-z0-9_'-]+/gu,
  );
  return {
    words: matches?.length ?? 0,
    characters,
    lines,
  };
}

function clampSelection(text: string, selection: TextSelection): TextSelection {
  const max = text.length;
  const start = Math.max(0, Math.min(max, selection.start));
  const end = Math.max(0, Math.min(max, selection.end));
  return start <= end ? { start, end } : { start: end, end: start };
}

function wrapInlineSelection(
  text: string,
  selection: TextSelection,
  prefix: string,
  suffix: string,
): { readonly text: string; readonly selection: TextSelection } {
  const { start, end } = clampSelection(text, selection);
  const selected = text.slice(start, end);
  const nextText = `${text.slice(0, start)}${prefix}${selected}${suffix}${text.slice(end)}`;
  if (start === end) {
    const cursor = start + prefix.length;
    return { text: nextText, selection: { start: cursor, end: cursor } };
  }
  return {
    text: nextText,
    selection: {
      start: start + prefix.length,
      end: end + prefix.length,
    },
  };
}

function applyLinePrefix(
  text: string,
  selection: TextSelection,
  prefix: string,
  cycleHeading = false,
): { readonly text: string; readonly selection: TextSelection } {
  const { start, end } = clampSelection(text, selection);
  const lineStart = text.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
  const effectiveEnd = end > start && text[end - 1] === "\n" ? end - 1 : end;
  const nextNewline = text.indexOf("\n", effectiveEnd);
  const blockEnd = nextNewline === -1 ? text.length : nextNewline;
  const block = text.slice(lineStart, blockEnd);
  const lines = block.split("\n");

  let firstLineDelta = 0;
  let totalDelta = 0;
  const transformed = lines.map((line, index) => {
    let nextLine: string;
    if (cycleHeading) {
      if (line.startsWith("### ")) {
        nextLine = line.slice(4);
      } else if (line.startsWith("## ")) {
        nextLine = `### ${line.slice(3)}`;
      } else if (line.startsWith("# ")) {
        nextLine = `## ${line.slice(2)}`;
      } else {
        nextLine = `# ${line}`;
      }
    } else {
      nextLine = `${prefix}${line}`;
    }
    const delta = nextLine.length - line.length;
    if (index === 0) {
      firstLineDelta = delta;
    }
    totalDelta += delta;
    return nextLine;
  });

  const nextText = `${text.slice(0, lineStart)}${transformed.join("\n")}${text.slice(blockEnd)}`;
  return {
    text: nextText,
    selection: {
      start: Math.max(lineStart, start + firstLineDelta),
      end: Math.max(lineStart, end + totalDelta),
    },
  };
}

function insertDivider(
  text: string,
  selection: TextSelection,
): { readonly text: string; readonly selection: TextSelection } {
  const { start, end } = clampSelection(text, selection);
  const atLineStart = start === 0 || text[start - 1] === "\n";
  const prefix = atLineStart ? "" : "\n";
  const snippet = `${prefix}---\n`;
  const nextText = `${text.slice(0, start)}${snippet}${text.slice(end)}`;
  const cursor = start + snippet.length;
  return {
    text: nextText,
    selection: { start: cursor, end: cursor },
  };
}

export function applyMarkdownAction(
  text: string,
  selection: TextSelection,
  action: MarkdownActionId,
): { readonly text: string; readonly selection: TextSelection } {
  switch (action) {
    case "heading":
      return applyLinePrefix(text, selection, "# ", true);
    case "bold":
      return wrapInlineSelection(text, selection, "**", "**");
    case "italic":
      return wrapInlineSelection(text, selection, "*", "*");
    case "code":
      return wrapInlineSelection(text, selection, "`", "`");
    case "list":
      return applyLinePrefix(text, selection, "- ");
    case "todo":
      return applyLinePrefix(text, selection, "- [ ] ");
    case "quote":
      return applyLinePrefix(text, selection, "> ");
    case "divider":
      return insertDivider(text, selection);
  }
}

export type FileSaveConflictChoice = "cancel" | "reload" | "overwrite";

export type ExecuteFileSaveOutcome =
  | { readonly kind: "saved"; readonly contents: string }
  | { readonly kind: "reloaded"; readonly contents: string }
  | { readonly kind: "cancelled" }
  | { readonly kind: "truncated" }
  | { readonly kind: "read_only" }
  | { readonly kind: "error"; readonly message: string };

export async function executeWorkspaceFileSave(input: {
  readonly baseContents: string;
  readonly draftContents: string;
  readonly readLatest: () => Promise<
    | {
        readonly ok: true;
        readonly contents: string;
        readonly exists: boolean;
        readonly truncated: boolean;
        readonly readOnly?: boolean | undefined;
      }
    | { readonly ok: false; readonly message: string }
  >;
  readonly writeFile: (
    contents: string,
  ) => Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string }>;
  readonly confirmConflict: (latestContents: string) => Promise<FileSaveConflictChoice>;
  readonly confirmDeleted: () => Promise<boolean>;
}): Promise<ExecuteFileSaveOutcome> {
  const latest = await input.readLatest();
  if (!latest.ok) {
    return { kind: "error", message: latest.message };
  }

  const conflict = detectFileSaveConflict({
    baseContents: input.baseContents,
    latestContents: latest.contents,
    latestExists: latest.exists,
    latestTruncated: latest.truncated,
    latestReadOnly: latest.readOnly,
    draftContents: input.draftContents,
  });

  if (conflict.kind === "truncated") {
    return { kind: "truncated" };
  }

  if (conflict.kind === "read_only") {
    return { kind: "read_only" };
  }

  if (conflict.kind === "deleted") {
    const recreate = await input.confirmDeleted();
    if (!recreate) {
      return { kind: "cancelled" };
    }
  }

  if (conflict.kind === "conflict") {
    const choice = await input.confirmConflict(conflict.latestContents);
    if (choice === "cancel") {
      return { kind: "cancelled" };
    }
    if (choice === "reload") {
      return { kind: "reloaded", contents: conflict.latestContents };
    }
  }

  const written = await input.writeFile(input.draftContents);
  if (!written.ok) {
    return { kind: "error", message: written.message };
  }
  return { kind: "saved", contents: input.draftContents };
}

export interface SavedPreviewOverride<TFileData> {
  readonly relativePath: string | null;
  readonly contents: string;
  readonly staleFileData: TFileData;
}

export function resolveSavedPreviewOverride<TFileData>(input: {
  readonly override: SavedPreviewOverride<TFileData> | null;
  readonly activeRelativePath: string | null;
  readonly currentFileData: TFileData;
}): string | null {
  if (input.override === null) {
    return null;
  }
  if (
    input.override.relativePath === input.activeRelativePath &&
    input.currentFileData === input.override.staleFileData
  ) {
    return input.override.contents;
  }
  return null;
}

export function shouldPreventEditorLeave(input: {
  readonly hasUnsavedChanges: boolean;
  readonly isSaving: boolean;
  readonly hasPendingLeaveAction: boolean;
}): boolean {
  return (input.hasUnsavedChanges || input.isSaving) && !input.hasPendingLeaveAction;
}

export function detectFileSaveConflict(input: {
  readonly baseContents: string;
  readonly latestContents: string | null;
  readonly latestExists: boolean;
  readonly latestTruncated: boolean;
  readonly latestReadOnly?: boolean | undefined;
  readonly draftContents: string;
}): FileSaveConflictResult {
  if (input.latestTruncated) {
    return { kind: "truncated" };
  }
  if (input.latestReadOnly === true) {
    return { kind: "read_only" };
  }
  if (!input.latestExists) {
    return { kind: "deleted" };
  }
  if (
    input.latestContents !== null &&
    input.latestContents !== input.baseContents &&
    input.latestContents !== input.draftContents
  ) {
    return { kind: "conflict", latestContents: input.latestContents };
  }
  return { kind: "ready" };
}
