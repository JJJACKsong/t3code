import { IsoDateTime, type EnvironmentId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestratorMcpThreadReadResult } from "@t3tools/contracts/orchestratorMcp";
import {
  isOrchestrationV2WorkActive,
  type OrchestrationV2Run,
  type OrchestrationV2RuntimeRequest,
  type OrchestrationV2Subagent,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import type {
  ProjectRoomSeatActivity,
  ProjectRoomSeatSubagentView,
  RoomSeatRole,
  RoomSeatState,
} from "@t3tools/contracts/room";
import {
  deriveBlockedOnThreadWait,
  derivePendingBackgroundWork,
} from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type { ProjectionRecords } from "../orchestration-v2/ProjectionStore.ts";
import type { ThreadManagementServiceShape } from "../orchestration-v2/ThreadManagementService.ts";

const liveRunStatuses = ["preparing", "queued", "starting", "running", "waiting"] as const;
export const seatStatusFilter = {
  runStatuses: liveRunStatuses,
  includeLatestRun: true,
  latestActiveProviderUsageOnly: true,
  runtimeRequestStatuses: ["pending"],
  subagentStatuses: ["pending", "running", "waiting"],
  turnItemStatuses: ["pending", "running", "waiting"],
} as const;

export function isRunLive(run: Pick<OrchestrationV2Run, "status">) {
  return liveRunStatuses.some((status) => status === run.status);
}

export function milestonePhase(
  status: OrchestrationV2Subagent["status"],
): "started" | "completed" | "failed" | "stopped" | "settled" {
  if (isOrchestrationV2WorkActive(status)) return "started";
  if (status === "failed" || status === "completed") return status;
  return "stopped";
}

export function isOwnerRequest(request: OrchestrationV2RuntimeRequest) {
  return (
    request.status === "pending" &&
    request.kind !== "dynamic_tool_call" &&
    request.kind !== "auth_refresh"
  );
}

type Child = ProjectRoomSeatSubagentView;
type ActivityRecords = ProjectionRecords<
  "runs" | "subagents" | "turnItems" | "providerThreads" | "runtimeRequests"
>;
const stepLabels: Partial<Record<OrchestrationV2TurnItem["type"], string>> = {
  command_execution: "正在执行命令",
  file_change: "正在修改文件",
  file_search: "正在检索文件",
  web_search: "正在搜索网页",
  dynamic_tool: "正在调用工具",
  reasoning: "正在思考",
  assistant_message: "正在回复",
  proposed_plan: "正在拟定计划",
  todo_list: "正在更新计划",
  compaction: "正在整理上下文",
  subagent: "正在委派任务",
};
const iso = (at: DateTime.Utc | null | undefined) =>
  at ? IsoDateTime.make(DateTime.formatIso(at)) : null;
const waitingLabel = (kind: Child["requestKind"]) =>
  kind === "approval" ? "等待审批" : "等待答复";

function currentStep(records: ActivityRecords) {
  const runs = records.runs.toSorted((a, b) => b.ordinal - a.ordinal);
  const live = runs.find((r) => isRunLive(r) && r.status !== "queued") ?? runs.find(isRunLive);
  const items = (records.turnItems ?? []).filter((item) =>
    isOrchestrationV2WorkActive(item.status),
  );
  const step =
    live &&
    items.findLast(
      (item) => item.runId === live.id && stepLabels[item.type] && item.type !== "subagent",
    );
  const request = records.runtimeRequests?.find(isOwnerRequest);
  const requestKind = request
    ? request.kind === "user_input"
      ? ("user_input" as const)
      : ("approval" as const)
    : undefined;
  return {
    live,
    latest: runs[0],
    items,
    requestKind,
    stepSummary: requestKind ? waitingLabel(requestKind) : step ? stepLabels[step.type] : undefined,
    messageId: step?.type === "assistant_message" ? step.messageId : null,
  };
}

function collectWork(
  records: ActivityRecords,
  environmentId: EnvironmentId,
  parentId: string | null,
  step: ReturnType<typeof currentStep>,
  inherited: readonly OrchestrationV2Subagent[] = [],
) {
  const { live, latest, items } = step;
  const children: Child[] = [];
  const ids = new Set<string>();
  function add(child: Child) {
    if (ids.has(child.id)) return;
    ids.add(child.id);
    children.push(child);
  }
  for (const child of [...(records.subagents ?? []), ...inherited]) {
    if (!isOrchestrationV2WorkActive(child.status) || child.result != null) continue;
    const remote = child.remoteChild;
    const requestKind =
      remote?.pendingRequests?.[0]?.kind ?? (remote?.waitingForInput ? "user_input" : undefined);
    const progress = remote && /^\d{1,5}\/\d{1,5}\b/u.exec(child.progress ?? "")?.[0];
    const title =
      child.origin === "app_owned"
        ? (child.title ?? remote?.title)?.split("\n", 1)[0]?.trim().slice(0, 80)
        : null;
    add({
      id: child.id,
      parentId,
      title: title || "子代理",
      role: child.origin,
      status: child.status,
      stepSummary: requestKind
        ? waitingLabel(requestKind)
        : progress
          ? "正在执行步骤 " + progress
          : child.status === "waiting"
            ? "等待中"
            : "执行中",
      startedAt: iso(child.startedAt),
      threadId: remote?.threadId ?? child.childThreadId ?? null,
      environmentId: remote?.environmentId ?? environmentId,
      waitingForOwner: !!requestKind,
      requestKind,
      isRemote: !!remote,
    });
    if (child.nativeTaskRef?.nativeId) ids.add(child.nativeTaskRef.nativeId);
  }
  for (const item of items) {
    if (item.type !== "subagent") continue;
    const remote = item.remoteChild;
    const requestKind =
      remote?.pendingRequests?.[0]?.kind ?? (remote?.waitingForInput ? "user_input" : undefined);
    add({
      id: item.subagentId ?? item.id,
      parentId,
      title: "子代理",
      role: item.origin ?? "provider_native",
      status: item.status,
      stepSummary: requestKind ? waitingLabel(requestKind) : "执行中",
      startedAt: iso(item.startedAt),
      threadId: remote?.threadId ?? item.childThreadId ?? null,
      environmentId: remote?.environmentId ?? environmentId,
      waitingForOwner: !!requestKind,
      requestKind,
      isRemote: !!remote,
    });
    ids.add(item.id);
    if (item.nativeItemRef?.nativeId) ids.add(item.nativeItemRef.nativeId);
  }
  // The shared settlement helper deliberately hides pending work during a live run.
  // Keep provider-reported tasks visible then, without counting foreground tools twice.
  const providerThreads = records.providerThreads ?? [];
  const tasks = [
    ...providerThreads.flatMap((thread) => thread.pendingBackgroundTasks ?? []),
    ...derivePendingBackgroundWork({
      latestRun: latest,
      providerThreads,
      turnItems: items,
      runs: records.runs,
      hasActiveRun: !!live && live.status !== "waiting",
      pullRequests: records.thread.pullRequests,
    }),
  ];
  for (const task of tasks) {
    if (ids.has(task.taskId) || (task.itemId && ids.has(task.itemId))) continue;
    const item = items.find(
      (it) => it.id === task.taskId || it.nativeItemRef?.nativeId === task.taskId,
    );
    const run = task.runId ? records.runs.find((r) => r.id === task.runId) : latest;
    add({
      id: task.taskId,
      parentId: task.parentTaskId ?? parentId,
      title: task.kind === "subagent" ? "子代理" : "后台任务",
      role: task.kind === "subagent" ? "provider_native" : task.kind,
      status: "running",
      stepSummary: task.needsUserAction ? "等待外部操作" : "执行中",
      startedAt: iso(item?.startedAt ?? run?.startedAt ?? run?.requestedAt),
      threadId: task.kind === "subagent" ? (task.childThreadId ?? null) : null,
      environmentId,
      waitingForOwner: false,
      isRemote: false,
    });
  }
  return children;
}

export const readActivityRecords = (threads: ThreadManagementServiceShape, id: ThreadId) =>
  threads
    .getThreadRecords(
      id,
      ["runs", "providerThreads", "providerTurns", "runtimeRequests", "turnItems", "subagents"],
      seatStatusFilter,
    )
    .pipe(Effect.orElseSucceed(() => null));

export const projectActivity = Effect.fn("RoomService.projectActivity")(function* (
  threads: ThreadManagementServiceShape,
  records: ActivityRecords,
  environmentId: EnvironmentId,
  inherited: readonly OrchestrationV2Subagent[] = [],
) {
  const root = currentStep(records);
  const { live, latest, items, stepSummary, messageId } = root;
  const children = new Map<string, Child>();
  const queue: string[] = [];
  function enqueue(work: readonly Child[]) {
    for (const child of work) {
      const key = JSON.stringify([
        child.environmentId,
        child.threadId,
        child.threadId ? null : child.id,
      ]);
      if (children.has(key) || (child.threadId === records.thread.id && !child.isRemote)) continue;
      children.set(key, child);
      if (queue.length < 20) queue.push(key);
    }
  }
  enqueue(collectWork(records, environmentId, null, root, inherited));
  for (const key of queue) {
    const child = children.get(key)!;
    if (!child.threadId || child.isRemote) continue;
    const detail = yield* readActivityRecords(threads, child.threadId);
    if (!detail || detail.thread.deletedAt != null) continue;
    const step = currentStep(detail);
    children.set(key, {
      ...child,
      requestKind: step.requestKind,
      waitingForOwner: !!step.requestKind,
      startedAt: child.startedAt ?? iso(step.live?.startedAt),
      stepSummary: step.stepSummary ?? child.stepSummary,
    });
    enqueue(collectWork(detail, environmentId, child.id, step));
  }
  const waitingOnChildren =
    children.size > 0 &&
    (!live ||
      live.status === "waiting" ||
      deriveBlockedOnThreadWait({ activeRun: live, turnItems: items }));
  let activeStartedAt = iso(live?.workStartedAt ?? live?.startedAt ?? live?.requestedAt);
  let waiting: Child | undefined;
  for (const child of children.values()) {
    if (child.startedAt && (!activeStartedAt || child.startedAt < activeStartedAt))
      activeStartedAt = child.startedAt;
    if (child.waitingForOwner) waiting ??= child;
  }
  const activeSubagents = queue.map((key) => children.get(key)!);
  if (waiting && !activeSubagents.includes(waiting)) activeSubagents.splice(-1, 1, waiting);
  return {
    status: live?.status ?? latest?.status ?? "idle",
    activity: {
      waitingOnChildren,
      activeStartedAt,
      activeRunId: live?.id ?? null,
      activeMessageId: messageId,
      activeSubagentCount: children.size,
      activeSubagents,
      activeStepSummary: waiting
        ? "子代理" + waitingLabel(waiting.requestKind)
        : waitingOnChildren
          ? "等待子代理或后台任务"
          : (stepSummary ?? (live ? (live.status === "queued" ? "排队中" : "处理中") : null)),
    } satisfies ProjectRoomSeatActivity,
  };
});

export function legacyRemoteActivity(
  detail: OrchestratorMcpThreadReadResult | undefined,
  environmentId: EnvironmentId,
): ProjectRoomSeatActivity {
  const thread = detail?.thread;
  const tasks = thread?.pendingBackgroundTasks ?? [];
  const run = detail?.recentRuns.find((r) => r.runId === thread?.activeRunId);
  const waitingOnChildren =
    !!thread?.blockedOnThreadWait ||
    (thread?.status === "waiting" && !thread.pendingRequestCount) ||
    (!run && tasks.length > 0);
  return {
    activeRunId: thread?.activeRunId ?? null,
    activeStartedAt: run?.startedAt ?? null,
    activeStepSummary: waitingOnChildren ? "等待子任务" : run ? "处理中" : null,
    waitingOnChildren,
    activeSubagentCount: tasks.length,
    activeSubagents: tasks.slice(0, 20).map((task) => ({
      id: task.taskId,
      parentId: null,
      title: task.kind === "subagent" ? "子代理" : "后台任务",
      role: task.kind === "subagent" ? "provider_native" : task.kind,
      status: "running",
      stepSummary: "执行中",
      startedAt: null,
      threadId: task.childThreadId ?? null,
      environmentId,
      waitingForOwner: false,
      isRemote: true,
    })),
  };
}

export function resolveSeatActivity(
  role: RoomSeatRole,
  status: string | undefined,
  activity: ProjectRoomSeatActivity,
  pendingTitle: string | undefined,
) {
  const waiting =
    pendingTitle !== undefined || activity.activeSubagents?.some((child) => child.waitingForOwner);
  const active =
    activity.waitingOnChildren ||
    activity.activeSubagentCount ||
    liveRunStatuses.some((s) => s === status);
  const state: RoomSeatState = waiting
    ? "waiting_owner"
    : active
      ? role === "lead"
        ? "cooking"
        : "working"
      : status === "failed"
        ? "error"
        : status === "interrupted"
          ? "paused"
          : "idle";
  const activeStepSummary =
    pendingTitle ?? activity.activeStepSummary ?? (active ? "处理中" : null);
  return { ...activity, state, activeStepSummary, activeRunSummary: activeStepSummary };
}
