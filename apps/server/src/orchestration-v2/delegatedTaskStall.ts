import type { RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { orchestrationV2RunWorkStartedAt } from "@t3tools/contracts/orchestrationV2";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type { ProjectionStoreV2Shape } from "./ProjectionStore.ts";
import { delegatedTaskAwaitsWork } from "./RestartBackgroundNote.ts";

export const stallMessagePrefix = "message:delegated-task-stall:";
export const stallThresholdMs = Context.Reference<number>("t3/delegated-stall-threshold", {
  defaultValue: () => 10 * 60_000,
});

export const readStalledTask = Effect.fn("DelegatedTaskStall.read")(function* (
  store: ProjectionStoreV2Shape,
  childId: ThreadId,
  runId: RunId,
  before: number,
) {
  const { run, providerThread, providerTurn } = yield* store.getRunningTurnContext(childId);
  if (
    run?.id !== runId ||
    run.status !== "running" ||
    run.completedAt !== null ||
    run.restartContinuationOfRunId !== undefined ||
    run.usageLimitContinuationOfRunId !== undefined ||
    !providerThread ||
    !providerTurn ||
    providerTurn.status !== "running" ||
    providerThread.status !== "active" ||
    run.activeAttemptId === null
  )
    return;
  const lastStart = Math.max(
    ...[
      orchestrationV2RunWorkStartedAt(run),
      providerThread.updatedAt,
      providerTurn.startedAt ?? run.requestedAt,
    ].map((at) => DateTime.toEpochMillis(at)),
  );
  if (lastStart >= before || !((yield* store.getRunActivity(childId, runId)) < before)) return;

  const child = yield* store.getThreadRecords(
    childId,
    ["attempts", "turnItems", "runtimeRequests", "subagents", "providerSessions"],
    {
      attemptIds: [run.activeAttemptId],
      runtimeRequestStatuses: ["pending"],
      subagentRunIds: [runId],
      turnItemRunId: runId,
      turnItemStatuses: ["pending", "running", "waiting"],
      turnItemTypes: [
        "command_execution",
        "dynamic_tool",
        "subagent",
        "file_search",
        "web_search",
        "compaction",
        "approval_request",
        "user_input_request",
        "error",
        "run_interrupt_request",
        "secret_request",
        "link_request",
      ],
    },
  );
  const attempt = child.attempts[0];
  const thread = child.thread;
  const session = child.providerSessions.find(
    (candidate) => candidate.id === providerThread.providerSessionId,
  );
  if (
    thread.archivedAt !== null ||
    thread.deletedAt !== null ||
    thread.lineage.relationshipToParent !== "subagent" ||
    thread.lineage.parentThreadId === null ||
    thread.limitRecovery?.runId === runId ||
    (run.workspacePreparation?.type === "worktree" && thread.worktreePath === null) ||
    attempt?.status !== "running" ||
    attempt.reason === "retry" ||
    attempt.reason === "provider_recovery" ||
    child.turnItems.length ||
    child.runtimeRequests.length ||
    (session &&
      (session.startupPhase !== undefined ||
        (session.status !== "running" && session.status !== "ready") ||
        DateTime.toEpochMillis(session.updatedAt) >= before)) ||
    delegatedTaskAwaitsWork([run], {
      subagents: child.subagents,
      providerThreads: [providerThread],
    })
  )
    return;
  const taskId =
    run.delegatedTaskId ??
    (thread.forkedFrom?.type === "node" ? thread.forkedFrom.nodeId : undefined);
  if (taskId === undefined) return;
  const parent = yield* store.getThreadRecords(thread.lineage.parentThreadId, ["subagents"], {
    subagentIds: [taskId],
  });
  const task = parent.subagents[0];
  if (
    parent.thread.archivedAt !== null ||
    parent.thread.deletedAt !== null ||
    task?.id !== taskId ||
    task.origin !== "app_owned" ||
    task.childThreadId !== childId ||
    task.remoteChild !== undefined ||
    task.status !== "running" ||
    task.cancelledRunId !== undefined ||
    task.completedAt !== null ||
    task.result !== null ||
    task.completionDelivery?.state === "disposed"
  )
    return;
  return task;
});
