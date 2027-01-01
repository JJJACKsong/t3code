import { filePreviewKind } from "@t3tools/shared/filePreview";
import {
  applyMarkdownWritingAction as applyMarkdownAction,
  computeManuscriptStats,
} from "@t3tools/shared/markdownWriting";

import { isMarkdownPreviewFile, isSvgImagePreviewFile } from "./filePath";

export { applyMarkdownAction, computeManuscriptStats };
export {
  applySmartMarkdownNewline,
  canRedoWritingHistory,
  canUndoWritingHistory,
  createWritingHistory,
  extractMarkdownHeadings,
  findActiveHeadingIndex,
  findMarkdownMatches,
  pushWritingHistory,
  redoWritingHistory,
  replaceAllMarkdownMatches,
  replaceMarkdownMatch,
  undoWritingHistory,
  type WritingHistoryState,
} from "@t3tools/shared/markdownWriting";

export type MarkdownActionId = Parameters<typeof applyMarkdownAction>[2];
export type TextSelection = Parameters<typeof applyMarkdownAction>[1];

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
  const { words, characters, lines } = computeManuscriptStats(contents);
  return { words, characters, lines };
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
