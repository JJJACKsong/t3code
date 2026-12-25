import * as Atom from "effect/reactivity/Atom";
import type { CanvasDetail } from "@t3tools/contracts/canvas";
import type {
  TaskboardEvent,
  TaskboardLinkedTask,
  TaskboardTask,
} from "@t3tools/contracts/taskboard";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { canvasEnvironment } from "../canvas/canvasAtoms";
import {
  buildCanvasAgentPrompt,
  type CanvasAgentImageAttachmentMeta,
} from "../canvas/canvas.logic";
import { renderAnnotatedImageToBlob } from "../canvas/CanvasAnnotationOverlay";
import { useAssetUrls } from "~/assets/assetUrls";
import { randomUUID } from "~/lib/utils";
import { CanvasPicker, type CanvasOptions } from "./TaskboardCanvasPicker";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useContext } from "react";
import { taskboardEnvironment } from "./taskboardAtoms";
import { useLaunchTaskThread } from "./useLaunchTaskThread";
import {
  buildTaskRelayPrompt,
  resolveTargetProjectForTask,
} from "@t3tools/client-runtime/taskboard";
import { orderTaskboardTargetThreads } from "./taskboard.logic";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";

import { useRouter } from "@tanstack/react-router";
import { msg, T, useGT, useMessages } from "gt-react";
import {
  BotIcon,
  CheckIcon,
  CopyIcon,
  FolderIcon,
  MessageSquareIcon,
  SearchIcon,
} from "lucide-react";
import { useState } from "react";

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
import { cn } from "~/lib/utils";
import { useProjects, useVisibleThreadShells } from "~/state/entities";
import { buildThreadRouteParams } from "~/threadRoutes";
const LAST_TASKBOARD_PROJECT_KEY = "t3code:taskboard-send-project:v1";

function readStoredProjectId(environmentId: EnvironmentId): string | null {
  try {
    return window.localStorage.getItem(`${LAST_TASKBOARD_PROJECT_KEY}:${environmentId}`);
  } catch {
    return null;
  }
}

function writeStoredProjectId(environmentId: EnvironmentId, projectId: string) {
  try {
    window.localStorage.setItem(`${LAST_TASKBOARD_PROJECT_KEY}:${environmentId}`, projectId);
  } catch {
    // Ignore storage quota / private mode failures.
  }
}

function canvasImageExtension(mimeType: string): string {
  switch (mimeType) {
    case "image/jpeg":
      return "jpg";
    case "image/webp":
      return "webp";
    case "image/gif":
      return "gif";
    default:
      return "png";
  }
}

const emptyDetail = Atom.make(AsyncResult.initial<CanvasDetail>());
function loadDestination(env: EnvironmentId) {
  try {
    return {
      mode: localStorage.getItem("taskboard:mode:" + env),
      thread: localStorage.getItem("taskboard:thread:" + env),
    };
  } catch {
    return null;
  }
}
function remember(env: EnvironmentId, thread?: string) {
  try {
    localStorage.setItem("taskboard:mode:" + env, thread ? "thread" : "project");
    if (thread) localStorage.setItem("taskboard:thread:" + env, thread);
  } catch {
    /* Storage can be disabled. */
  }
}
function attachFiles(
  target: Parameters<ReturnType<typeof useComposerDraftStore.getState>["addImages"]>[0],
  files: File[],
) {
  if (!files.length) return;
  const images: ComposerImageAttachment[] = [];
  try {
    for (const file of files)
      images.push({
        type: "image",
        id: randomUUID(),
        name: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        file,
        previewUrl: URL.createObjectURL(file),
      });
    useComposerDraftStore.getState().addImages(target, images, { allowDuplicates: true });
  } catch (error) {
    for (const image of images) URL.revokeObjectURL(image.previewUrl);
    throw error;
  }
}
export function TaskboardSendToAgentDialog({
  canvases,
  onOpenCanvas,
  environmentId,
  task,
  initialEvents,
  initialLinks,
  onClose,
}: CanvasOptions & {
  readonly environmentId: EnvironmentId;
  readonly task: TaskboardTask;
  readonly initialEvents?: ReadonlyArray<TaskboardEvent>;
  readonly initialLinks?: ReadonlyArray<TaskboardLinkedTask>;
  readonly onClose: () => void;
}) {
  const registry = useContext(RegistryContext);
  const { launchTaskThread } = useLaunchTaskThread();
  const result = useAtomValue(taskboardEnvironment.get({ environmentId, input: { id: task.id } }));
  const detail = AsyncResult.getOrElse(result, () => null);
  const liveTask = detail?.task ?? task;
  const liveEvents = detail?.events ?? initialEvents ?? [];
  const liveLinks = detail?.links ?? initialLinks ?? [];
  const claimedId = liveTask.currentThreadId;
  const gt = useGT();
  const m = useMessages();
  const router = useRouter();
  const handleNewThread = useNewThreadHandler();
  const allProjects = useProjects();
  const allThreads = useVisibleThreadShells();

  const envProjects = allProjects.filter((project) => project.environmentId === environmentId);
  const projectById = new Map(envProjects.map((project) => [project.id, project]));
  const [recent] = useState(() => loadDestination(environmentId));
  const envThreads = orderTaskboardTargetThreads(
    allThreads.filter(
      (thread) =>
        thread.environmentId === environmentId &&
        thread.archivedAt === null &&
        thread.delegatedFrom === null,
    ),
    claimedId,
    recent?.thread,
  );
  const [mode, setDestinationMode] = useState<"project" | "thread" | null>(null);
  const destinationMode =
    envThreads.length === 0
      ? "project"
      : (mode ??
        (recent?.mode === "thread" ||
        (liveTask.status === "doing" && envThreads.some((t) => t.id === claimedId))
          ? "thread"
          : "project"));
  const [stored] = useState(() => readStoredProjectId(environmentId));
  const [projectChoice, setSelectedProjectId] = useState<string | null>(null);
  const selectedProjectId =
    projectChoice ??
    resolveTargetProjectForTask(liveTask, envProjects, environmentId)?.id ??
    envProjects.find((p) => p.id === stored)?.id ??
    envProjects.find((p) => !p.isScratch)?.id ??
    envProjects[0]?.id;
  const targetProject = envProjects.find((p) => p.id === selectedProjectId);
  const [threadChoice, setSelectedThreadId] = useState<string | null>(null);
  const [autoClaim, setAutoClaim] = useState(true);
  const [threadFilter, setThreadFilter] = useState("");

  const [extraInstruction, setExtraInstruction] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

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

  const selectedThreadId = threadChoice ?? filteredThreads[0]?.id;
  const targetThread = filteredThreads.find((t) => t.id === selectedThreadId);

  const [choice, setChoice] = useState<number | null | undefined>(undefined);
  const [attach, setAttach] = useState<boolean | undefined>(undefined);
  const selected = choice === undefined ? liveTask.canvasId : choice;
  const attachedCanvasId = (attach ?? selected !== null) ? selected : null;
  const canvasResult = useAtomValue(
    attachedCanvasId === null
      ? emptyDetail
      : canvasEnvironment.get({ environmentId, input: { id: attachedCanvasId } }),
  );
  const canvas = AsyncResult.getOrElse(canvasResult, () => null);
  const images = (canvas?.nodes ?? []).flatMap((node) =>
    node.image ? [{ id: node.id, title: node.title, image: node.image }] : [],
  );
  const urls = useAssetUrls(
    environmentId,
    images.map(({ image }) => ({ _tag: "attachment" as const, attachmentId: image.attachmentId })),
  );
  const previewCanvasMeta: CanvasAgentImageAttachmentMeta[] = images.map(
    ({ id, title, image }) => ({
      nodeId: id,
      title,
      fileName: `${id}.png`,
      annotationCount: image.annotations.length,
    }),
  );
  const buildFullPrompt = (attachedImages?: ReadonlyArray<CanvasAgentImageAttachmentMeta>) =>
    [
      buildTaskRelayPrompt(liveTask, liveEvents, { extraInstruction, links: liveLinks }),
      canvas ? buildCanvasAgentPrompt(canvas, attachedImages ? { attachedImages } : undefined) : "",
    ]
      .filter(Boolean)
      .join("\n\n");
  const prompt = buildFullPrompt(previewCanvasMeta.length > 0 ? previewCanvasMeta : undefined);
  const prepareImages = async (): Promise<{
    readonly files: File[];
    readonly meta: CanvasAgentImageAttachmentMeta[];
  }> => {
    const prepared = await Promise.all(
      images.map(async ({ id, title, image }, index) => {
        const url = urls[index];
        if (!url) throw new Error(gt`Canvas image unavailable`);
        const blob = image.annotations.length
          ? await renderAnnotatedImageToBlob({
              imageUrl: url,
              imageWidth: image.width,
              imageHeight: image.height,
              annotations: image.annotations,
            })
          : await fetch(url).then((response) => (response.ok ? response.blob() : null));
        if (!blob) throw new Error(gt`Could not attach canvas image`);
        const mime = blob.type && blob.type.startsWith("image/") ? blob.type : "image/png";
        const fileName = `${id}.${canvasImageExtension(mime)}`;
        return {
          file: new File([blob], fileName, { type: mime }),
          meta: {
            nodeId: id,
            title,
            fileName,
            annotationCount: image.annotations.length,
          },
        };
      }),
    );
    return {
      files: prepared.map((item) => item.file),
      meta: prepared.map((item) => item.meta),
    };
  };

  const handleCopyPrompt = async () => {
    const ok = await writeTextToClipboard(prompt, namedClipboardTarget("task agent prompt"));
    if (ok) {
      setCopiedPrompt(true);
      toastManager.add({ type: "success", title: m(msg`Copied agent prompt`) });
      setTimeout(() => setCopiedPrompt(false), 1500);
    }
  };

  const submit = async (direct: boolean) => {
    const prepared =
      direct || images.length === 0 ? { files: [], meta: [] } : await prepareImages();
    const finalPrompt = buildFullPrompt(
      !direct && prepared.meta.length > 0 ? prepared.meta : undefined,
    );
    if (destinationMode === "project") {
      if (!targetProject) return;
      writeStoredProjectId(environmentId, targetProject.id);
      if (direct) {
        if (
          await launchTaskThread(environmentId, liveTask, liveEvents, {
            preferredProject: targetProject,
            prompt: finalPrompt,
          })
        ) {
          remember(environmentId);
          onClose();
        }
      } else {
        const created = await handleNewThread(scopeProjectRef(environmentId, targetProject.id), {
          prompt: finalPrompt,
        });
        if (!created) return;
        attachFiles(created.draftId, prepared.files);
        remember(environmentId);
        onClose();
      }
      return;
    }
    if (!targetThread) return;
    if (autoClaim && targetThread.id !== claimedId) {
      const claim = await runAtomCommand(
        registry,
        taskboardEnvironment.claim,
        {
          environmentId,
          input: {
            id: liveTask.id,
            threadId: targetThread.id,
            threadTitle: targetThread.title,
            actor: "user",
            envId: environmentId,
          },
        },
        { label: "taskboard:claim-existing", reportFailure: false, reportDefect: true },
      );
      if (claim._tag === "Failure") throw squashAtomCommandFailure(claim);
    }
    const store = useComposerDraftStore.getState();
    const threadRef = scopeThreadRef(environmentId, targetThread.id);
    const existing = store.getComposerDraft(threadRef)?.prompt.trim() ?? "";
    attachFiles(threadRef, prepared.files);
    remember(environmentId, targetThread.id);
    store.setPrompt(threadRef, existing ? `${existing}\n\n${finalPrompt}` : finalPrompt);
    onClose();
    await router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams({ environmentId, threadId: targetThread.id }),
    });
  };
  const loadingDetail = AsyncResult.isInitial(result) && detail === null;
  const busy = submitting || loadingDetail || (attachedCanvasId !== null && !canvas);
  const canSubmit = !busy && Boolean(destinationMode === "project" ? targetProject : targetThread);
  const handleSubmit = (direct: boolean) => {
    if (!canSubmit) return;
    setSubmitting(true);
    void submit(direct)
      .catch((error: unknown) => {
        toastManager.add({
          type: "error",
          title: m(msg`Could not send task to Agent`),
          description: error instanceof Error ? error.message : undefined,
        });
      })
      .finally(() => setSubmitting(false));
  };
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
            <T>Send task to Agent</T>
          </DialogTitle>
          <DialogDescription>
            <span className="flex items-center gap-2">
              <span className="min-w-0 truncate">
                #{liveTask.id} · {liveTask.title}
              </span>
              {loadingDetail ? (
                <Spinner className="size-3 shrink-0" />
              ) : AsyncResult.isFailure(result) && !detail ? (
                <span className="shrink-0 text-warning-foreground">
                  <T>Could not load task details.</T>
                </span>
              ) : null}
            </span>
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
                          aria-pressed={active}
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
                          aria-pressed={active}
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
                          {thread.id === claimedId ? (
                            <Badge size="sm">
                              <T>Claimed</T>
                            </Badge>
                          ) : null}
                          {thread.id === recent?.thread && thread.id !== claimedId ? (
                            <Badge variant="outline" size="sm">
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

            {destinationMode === "thread" && targetThread && targetThread.id !== claimedId ? (
              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-border bg-card/50 px-3 py-2 text-xs">
                <T>Claim task for this thread</T>
                <input
                  type="checkbox"
                  checked={autoClaim}
                  onChange={(event) => setAutoClaim(event.target.checked)}
                  className="size-4 accent-primary"
                />
              </label>
            ) : null}
            <div className="grid gap-2 text-xs">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  disabled={submitting || selected === null}
                  checked={attachedCanvasId !== null}
                  onChange={(e) => setAttach(e.target.checked)}
                />
                <T>Attach linked canvas</T>
              </label>
              <CanvasPicker
                canvases={canvases}
                value={selected}
                disabled={submitting}
                onOpenCanvas={(id) => {
                  if (!submitting) {
                    onClose();
                    onOpenCanvas(id);
                  }
                }}
                onChange={(id) => {
                  setChoice(id);
                  setAttach(id !== null);
                }}
              />
              {attachedCanvasId !== null && AsyncResult.isFailure(canvasResult) && (
                <T>Could not load canvas. Choose another canvas or uncheck to continue.</T>
              )}
              {images.length > 0 && (
                <T>Open in composer to include images. Direct send includes canvas text only.</T>
              )}
            </div>
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="taskboard-send-extra-instruction"
                className="text-xs font-medium text-muted-foreground"
              >
                <T>Extra instruction (optional)</T>
              </label>
              <Textarea
                id="taskboard-send-extra-instruction"
                rows={2}
                size="sm"
                value={extraInstruction}
                onChange={(event) => setExtraInstruction(event.target.value)}
                placeholder={gt`e.g. Implement these UI changes directly and run tests...`}
              />
            </div>
          </div>
          <details className="mt-3 text-xs">
            <summary className="cursor-pointer">
              <T>Preview prompt</T>
            </summary>
            <pre className="mt-2 max-h-48 overflow-auto rounded bg-muted p-2 whitespace-pre-wrap wrap-anywhere">
              {prompt}
            </pre>
          </details>
        </DialogPanel>

        <DialogFooter>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void handleCopyPrompt()}
          >
            {copiedPrompt ? <CheckIcon className="text-success-foreground" /> : <CopyIcon />}
            <span>
              <T>Copy prompt</T>
            </span>
          </Button>
          {destinationMode === "project" ? (
            <Button
              size="sm"
              variant="secondary"
              disabled={!canSubmit}
              onClick={() => handleSubmit(true)}
            >
              <T>Send &amp; claim now</T>
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="default"
            disabled={!canSubmit}
            onClick={() => handleSubmit(false)}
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
