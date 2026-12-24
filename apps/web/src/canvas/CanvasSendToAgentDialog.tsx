import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { CanvasDetail, CanvasNode } from "@t3tools/contracts/canvas";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useRouter } from "@tanstack/react-router";
import { msg, T, useGT, Var, useMessages } from "gt-react";
import {
  BotIcon,
  CheckIcon,
  CopyIcon,
  FolderIcon,
  ImageIcon,
  MessageSquareIcon,
  SearchIcon,
} from "lucide-react";
import { useState } from "react";
import { useAssetUrls } from "~/assets/assetUrls";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Spinner } from "~/components/ui/spinner";
import { Textarea } from "~/components/ui/textarea";
import { toastManager } from "~/components/ui/toast";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { useComposerDraftStore, type ComposerImageAttachment } from "~/composerDraftStore";
import { namedClipboardTarget, writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { cn, randomUUID } from "~/lib/utils";
import { useProjects, useVisibleThreadShells } from "~/state/entities";
import { buildThreadRouteParams } from "~/threadRoutes";
import { renderAnnotatedImageToBlob } from "./CanvasAnnotationOverlay";
import {
  buildCanvasAgentPrompt,
  buildScopedCanvasDetail,
  type CanvasAgentImageAttachmentMeta,
} from "./canvas.logic";

const LAST_CANVAS_PROJECT_KEY = "t3code:canvas-send-project:v1";

function readDestination(environmentId: EnvironmentId) {
  try {
    const mode = window.localStorage.getItem("t3code:canvas-send-mode:" + environmentId);
    const threadId = window.localStorage.getItem("t3code:canvas-send-thread:" + environmentId);
    return { mode, threadId };
  } catch {
    return { mode: null, threadId: null };
  }
}
function rememberDestination(environmentId: EnvironmentId, threadId: string | null) {
  try {
    window.localStorage.setItem(
      "t3code:canvas-send-mode:" + environmentId,
      threadId ? "thread" : "project",
    );
    if (threadId)
      window.localStorage.setItem("t3code:canvas-send-thread:" + environmentId, threadId);
  } catch {
    // Storage may be unavailable in private browsing.
  }
}
function readStoredProjectId(environmentId: EnvironmentId): string | null {
  try {
    return window.localStorage.getItem(`${LAST_CANVAS_PROJECT_KEY}:${environmentId}`);
  } catch {
    return null;
  }
}

function writeStoredProjectId(environmentId: EnvironmentId, projectId: string) {
  try {
    window.localStorage.setItem(`${LAST_CANVAS_PROJECT_KEY}:${environmentId}`, projectId);
  } catch {
    // Ignore storage quota / private mode failures.
  }
}

function buildSafeAttachmentFileName(node: CanvasNode, mimeType: string): string {
  const base = (node.title.trim() || "image")
    .replace(/[^\w\u4e00-\u9fa5-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  const ext =
    mimeType === "image/jpeg"
      ? "jpg"
      : mimeType === "image/webp"
        ? "webp"
        : mimeType === "image/gif"
          ? "gif"
          : "png";
  return `${node.id}-${base || "image"}.${ext}`;
}

export interface CanvasSendToAgentDialogProps {
  readonly environmentId: EnvironmentId;
  readonly detail: CanvasDetail;
  readonly selectedNodeIds: ReadonlySet<string>;
  readonly onClose: () => void;
}

export function CanvasSendToAgentDialog({
  environmentId,
  detail,
  selectedNodeIds,
  onClose,
}: CanvasSendToAgentDialogProps) {
  const gt = useGT();
  const m = useMessages();
  const router = useRouter();
  const handleNewThread = useNewThreadHandler();
  const allProjects = useProjects();
  const allThreads = useVisibleThreadShells();

  const envProjects = allProjects.filter((project) => project.environmentId === environmentId);
  const projectById = new Map(envProjects.map((project) => [project.id, project]));
  const [recent] = useState(() => readDestination(environmentId));
  const envThreads = allThreads
    .filter(
      (thread) =>
        thread.environmentId === environmentId &&
        thread.archivedAt === null &&
        thread.delegatedFrom === null,
    )
    .toSorted(
      (a, b) =>
        Number(b.id === recent.threadId) - Number(a.id === recent.threadId) ||
        b.updatedAt.localeCompare(a.updatedAt),
    );

  const [destinationMode, setDestinationMode] = useState<"project" | "thread">(() =>
    recent.mode === "thread" && envThreads.length ? "thread" : "project",
  );
  const [scopeMode, setScopeMode] = useState<"selected" | "all">(() =>
    selectedNodeIds.size > 0 ? "selected" : "all",
  );
  const [selectedProjectId, setSelectedProjectId] = useState<string>(() => {
    const stored = readStoredProjectId(environmentId);
    if (stored && envProjects.some((project) => project.id === stored)) {
      return stored;
    }
    const firstNonScratch = envProjects.find((project) => !project.isScratch);
    return firstNonScratch?.id ?? envProjects[0]?.id ?? "";
  });
  const [threadChoice, setSelectedThreadId] = useState<string | null>(null);
  const [threadFilter, setThreadFilter] = useState("");
  const [includeImages, setIncludeImages] = useState(true);
  const [extraInstruction, setExtraInstruction] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  const effectiveScope = selectedNodeIds.size > 0 ? scopeMode : "all";
  const scopedDetail =
    effectiveScope === "selected" ? buildScopedCanvasDetail(detail, selectedNodeIds) : detail;
  const imageNodes = scopedDetail.nodes.filter(
    (node): node is CanvasNode & { readonly image: NonNullable<CanvasNode["image"]> } =>
      node.image !== null,
  );
  const imageResources = includeImages
    ? imageNodes.map(
        (node) => ({ _tag: "attachment", attachmentId: node.image.attachmentId }) as const,
      )
    : [];
  const imageUrls = useAssetUrls(environmentId, imageResources);

  const normalizedFilter = threadFilter.trim().toLowerCase();
  const filteredThreads = normalizedFilter
    ? envThreads.filter((thread) => {
        const projectName = projectById.get(thread.projectId)?.title ?? "";
        return (
          thread.title.toLowerCase().includes(normalizedFilter) ||
          projectName.toLowerCase().includes(normalizedFilter)
        );
      })
    : envThreads;
  const selectedThreadId =
    threadChoice && filteredThreads.some((t) => t.id === threadChoice)
      ? threadChoice
      : (filteredThreads[0]?.id ?? "");

  const prepareComposerImages = async (): Promise<{
    readonly attachments: Omit<ComposerImageAttachment, "previewUrl">[];
    readonly meta: CanvasAgentImageAttachmentMeta[];
    readonly failedCount: number;
  }> => {
    if (!includeImages || imageNodes.length === 0) {
      return { attachments: [], meta: [], failedCount: 0 };
    }

    const settled = await Promise.all(
      imageNodes.map(async (node, index) => {
        const url = imageUrls[index] ?? null;
        if (!url) return null;
        try {
          let blob: Blob | null = null;
          if (node.image.annotations.length > 0) {
            blob = await renderAnnotatedImageToBlob({
              imageUrl: url,
              imageWidth: node.image.width,
              imageHeight: node.image.height,
              annotations: node.image.annotations,
            });
          } else {
            const response = await fetch(url);
            if (response.ok) {
              blob = await response.blob();
            }
          }
          if (!blob) return null;
          const mimeType = blob.type && blob.type.startsWith("image/") ? blob.type : "image/png";
          const fileName = buildSafeAttachmentFileName(node, mimeType);
          const file = new File([blob], fileName, { type: mimeType });
          return {
            attachment: {
              type: "image" as const,
              id: randomUUID(),
              name: fileName,
              mimeType,
              sizeBytes: file.size,

              file,
            },
            meta: {
              nodeId: node.id,
              title: node.title,
              fileName,
              annotationCount: node.image.annotations.length,
            },
          };
        } catch {
          return null;
        }
      }),
    );

    const attachments: Omit<ComposerImageAttachment, "previewUrl">[] = [];
    const meta: CanvasAgentImageAttachmentMeta[] = [];
    let failedCount = 0;
    for (const item of settled) {
      if (!item) {
        failedCount += 1;
        continue;
      }
      attachments.push(item.attachment);
      meta.push(item.meta);
    }

    return { attachments, meta, failedCount };
  };

  const previewAttachedMeta: CanvasAgentImageAttachmentMeta[] = includeImages
    ? imageNodes.map((node) => ({
        nodeId: node.id,
        title: node.title,
        fileName: buildSafeAttachmentFileName(node, "image/png"),
        annotationCount: node.image.annotations.length,
      }))
    : [];
  const renderPrompt = (meta: CanvasAgentImageAttachmentMeta[]) =>
    buildCanvasAgentPrompt(scopedDetail, {
      extraInstruction,
      attachedImages: meta,
      scopedSelection: effectiveScope === "selected",
    });
  const previewPromptText = renderPrompt(previewAttachedMeta);
  const handleCopyPrompt = async () => {
    const ok = await writeTextToClipboard(
      previewPromptText,
      namedClipboardTarget("canvas agent prompt"),
    );
    if (ok) {
      setCopiedPrompt(true);
      toastManager.add({ type: "success", title: m(msg`Copied agent prompt`) });
      setTimeout(() => setCopiedPrompt(false), 1500);
    }
  };

  const revokeAttachments = (attachments: ReadonlyArray<ComposerImageAttachment>) => {
    for (const attachment of attachments) {
      URL.revokeObjectURL(attachment.previewUrl);
    }
  };

  const openInComposerWork = async () => {
    const targetThread =
      destinationMode === "thread"
        ? (envThreads.find((t) => t.id === selectedThreadId) ?? null)
        : null;
    if (destinationMode === "thread" && !targetThread) {
      toastManager.add({
        type: "error",
        title: m(msg`Please select a target thread.`),
      });
      return;
    }

    const targetProject =
      destinationMode === "project"
        ? (envProjects.find((project) => project.id === selectedProjectId) ??
          envProjects[0] ??
          null)
        : null;
    if (destinationMode === "project" && !targetProject) {
      toastManager.add({
        type: "error",
        title: m(msg`No project is available in this environment.`),
      });
      return;
    }

    const { attachments: files, meta, failedCount } = await prepareComposerImages();
    const attachments = files.map((file) => ({
      ...file,
      previewUrl: URL.createObjectURL(file.file),
    }));
    const prompt = renderPrompt(meta);
    if (failedCount > 0) {
      toastManager.add({
        type: "warning",
        title: m(msg`Could not attach ${{ count: failedCount }} canvas image(s)`),
      });
    }

    const store = useComposerDraftStore.getState();

    if (targetThread) {
      const threadRef = scopeThreadRef(environmentId, targetThread.id as ThreadId);
      const existingPrompt = store.getComposerDraft(threadRef)?.prompt.trim() ?? "";
      const mergedPrompt = existingPrompt ? `${existingPrompt}\n\n${prompt}` : prompt;
      store.setPrompt(threadRef, mergedPrompt);
      if (attachments.length > 0) {
        store.addImages(threadRef, attachments, { allowDuplicates: true });
      }
      rememberDestination(environmentId, targetThread.id);
      onClose();
      await router.navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams({ environmentId, threadId: targetThread.id }),
      });
      return;
    }

    if (!targetProject) {
      revokeAttachments(attachments);
      return;
    }
    writeStoredProjectId(environmentId, targetProject.id);
    const created = await handleNewThread(
      scopeProjectRef(environmentId, targetProject.id as ProjectId),
      { prompt },
    ).catch((error: unknown) => {
      revokeAttachments(attachments);
      throw error;
    });
    if (created) rememberDestination(environmentId, null);
    if (created && attachments.length > 0) {
      store.addImages(created.draftId, attachments, { allowDuplicates: true });
    } else if (!created) {
      revokeAttachments(attachments);
    }
    onClose();
  };

  const handleOpenInComposer = async () => {
    if (submitting) return;
    setSubmitting(true);
    await openInComposerWork().finally(() => setSubmitting(false));
  };

  const canSubmit =
    !submitting &&
    (destinationMode === "project" ? selectedProjectId.length > 0 : selectedThreadId.length > 0);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !submitting) onClose();
      }}
    >
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>
            <T>Send canvas to Agent</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Pre-fills the composer with grounded text pointers and annotated screenshots so you
              can choose the model or add a note before sending.
            </T>
          </DialogDescription>
        </DialogHeader>

        <DialogPanel>
          <div className="flex flex-col gap-4">
            {/* Destination mode */}
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-muted-foreground">
                <T>Destination</T>
              </span>
              <ToggleGroup
                variant="segmented"
                value={[destinationMode]}
                onValueChange={(next) => {
                  const val = next[0];
                  if (val === "project" || val === "thread") {
                    setDestinationMode(val);
                  }
                }}
              >
                <Toggle value="project">
                  <FolderIcon className="size-3.5" />
                  <span>
                    <T>New thread in project</T>
                  </span>
                </Toggle>
                <Toggle value="thread" disabled={envThreads.length === 0}>
                  <MessageSquareIcon className="size-3.5" />
                  <span>
                    <T>Existing thread</T>
                  </span>
                </Toggle>
              </ToggleGroup>
            </div>

            {destinationMode === "project" ? (
              <div className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">
                  <T>Target project</T>
                </span>
                <div className="flex max-h-40 flex-col gap-1 overflow-y-auto rounded-lg border border-border bg-card/50 p-1.5">
                  {envProjects.length === 0 ? (
                    <div className="px-2 py-4 text-center text-xs text-muted-foreground">
                      <T>No projects found in this environment.</T>
                    </div>
                  ) : (
                    envProjects.map((project) => {
                      const active = project.id === selectedProjectId;
                      return (
                        <button
                          key={project.id}
                          type="button"
                          onClick={() => setSelectedProjectId(project.id)}
                          className={cn(
                            "flex w-full cursor-pointer items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-left text-xs transition-colors",
                            active
                              ? "border-primary/50 bg-primary/10 text-foreground"
                              : "border-transparent text-foreground hover:bg-accent/60",
                          )}
                        >
                          <span className="flex min-w-0 items-center gap-1.5">
                            <FolderIcon
                              aria-hidden
                              className="size-3.5 shrink-0 text-muted-foreground"
                            />
                            <span className="truncate font-medium">{project.title}</span>
                          </span>
                          <span className="max-w-48 truncate font-mono text-2xs text-muted-foreground">
                            {project.workspaceRoot}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-muted-foreground">
                    <T>Target thread</T>
                  </span>
                  <div className="flex w-52 items-center gap-1.5">
                    <SearchIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                    <Input
                      type="text"
                      size="compact"
                      value={threadFilter}
                      onChange={(event) => {
                        setThreadFilter(event.target.value);
                        setSelectedThreadId(null);
                      }}
                      placeholder={gt`Filter threads...`}
                      aria-label={gt`Filter threads`}
                    />
                  </div>
                </div>
                <div className="flex max-h-40 flex-col gap-1 overflow-y-auto rounded-lg border border-border bg-card/50 p-1.5">
                  {filteredThreads.length === 0 ? (
                    <div className="px-2 py-4 text-center text-xs text-muted-foreground">
                      <T>No matching threads.</T>
                    </div>
                  ) : (
                    filteredThreads.slice(0, 30).map((thread) => {
                      const active = thread.id === selectedThreadId;
                      const projectName = projectById.get(thread.projectId)?.title ?? "";
                      return (
                        <button
                          key={thread.id}
                          type="button"
                          onClick={() => setSelectedThreadId(thread.id)}
                          className={cn(
                            "flex w-full cursor-pointer items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-left text-xs transition-colors",
                            active
                              ? "border-primary/50 bg-primary/10 text-foreground"
                              : "border-transparent text-foreground hover:bg-accent/60",
                          )}
                        >
                          <span className="min-w-0 flex-1 truncate font-medium">
                            {thread.title}
                          </span>
                          {recent.threadId === thread.id ? (
                            <Badge variant="secondary" size="sm">
                              <T>Recent</T>
                            </Badge>
                          ) : null}
                          {projectName ? (
                            <Badge variant="secondary" size="sm">
                              {projectName}
                            </Badge>
                          ) : null}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            {/* Scope selector when user has selected nodes */}
            {selectedNodeIds.size > 0 ? (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-card/50 px-3 py-2">
                <span className="text-xs font-medium text-muted-foreground">
                  <T>Content scope</T>
                </span>
                <ToggleGroup
                  variant="segmented"
                  value={[effectiveScope]}
                  onValueChange={(next) => {
                    const val = next[0];
                    if (val === "selected" || val === "all") {
                      setScopeMode(val);
                    }
                  }}
                >
                  <Toggle value="selected">
                    <T>
                      Selected (<Var>{selectedNodeIds.size}</Var>)
                    </T>
                  </Toggle>
                  <Toggle value="all">
                    <T>
                      All (<Var>{detail.nodes.length}</Var>)
                    </T>
                  </Toggle>
                </ToggleGroup>
              </div>
            ) : null}

            {/* Annotated image attachments */}
            {imageNodes.length > 0 ? (
              <div className="flex flex-col gap-2 rounded-lg border border-border bg-card/50 p-3">
                <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
                  <span className="flex items-center gap-1.5 font-medium text-foreground">
                    <ImageIcon aria-hidden className="size-3.5 text-primary" />
                    <T>
                      Attach canvas images (<Var>{imageNodes.length}</Var>)
                    </T>
                  </span>
                  <input
                    type="checkbox"
                    checked={includeImages}
                    onChange={(event) => setIncludeImages(event.target.checked)}
                    className="size-4 accent-primary"
                  />
                </label>
                {includeImages ? (
                  <div className="flex flex-wrap gap-1.5">
                    {imageNodes.map((node) => (
                      <Badge key={node.id} variant="secondary" size="sm">
                        <span className="font-mono">{node.id}</span>
                        <span className="max-w-32 truncate">{node.title}</span>
                        {node.image.annotations.length > 0 ? (
                          <span className="text-primary">· {node.image.annotations.length}</span>
                        ) : null}
                      </Badge>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}

            {/* Optional extra instruction */}
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="canvas-send-extra-instruction"
                className="text-xs font-medium text-muted-foreground"
              >
                <T>Extra instruction (optional)</T>
              </label>
              <Textarea
                id="canvas-send-extra-instruction"
                rows={2}
                size="sm"
                value={extraInstruction}
                onChange={(event) => setExtraInstruction(event.target.value)}
                placeholder={gt`e.g. Implement these UI changes directly and run tests...`}
              />
            </div>
            <details className="min-w-0 text-xs">
              <summary className="cursor-pointer font-medium">
                <T>Preview prompt</T>
              </summary>
              <pre className="mt-2 max-h-48 overflow-auto rounded-md bg-muted p-3 whitespace-pre-wrap wrap-anywhere">
                {previewPromptText}
              </pre>
            </details>
          </div>
        </DialogPanel>

        <DialogFooter>
          <Button
            size="sm"
            variant="outline"
            disabled={submitting}
            onClick={() => void handleCopyPrompt()}
          >
            {copiedPrompt ? <CheckIcon className="text-success-foreground" /> : <CopyIcon />}
            <span>
              <T>Copy prompt</T>
            </span>
          </Button>
          <Button size="sm" variant="outline" disabled={submitting} onClick={onClose}>
            <T>Cancel</T>
          </Button>
          <Button
            size="sm"
            variant="default"
            disabled={!canSubmit}
            onClick={() => void handleOpenInComposer()}
          >
            {submitting ? <Spinner className="size-3.5" /> : <BotIcon />}
            <span>
              <T>Open in composer</T>
            </span>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
