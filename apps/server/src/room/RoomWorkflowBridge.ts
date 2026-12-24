import {
  IsoDateTime,
  type EnvironmentId,
  type ProjectId,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import {
  ProjectRoomError,
  RoomEntryId,
  type ProjectRoomArtifactRef,
  type ProjectRoomEntry,
  type RoomId,
  type RoomWorkspaceMode,
} from "@t3tools/contracts/room";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { WorkflowRun, WorkflowStep } from "@t3tools/contracts/workflow";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";

import type * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import type * as WorkflowStore from "../workflows/WorkflowStore.ts";
import * as Workflows from "../workflows/Workflows.ts";
import type * as RoomStore from "./RoomStore.ts";

export type RoomWorkflowExecutionMode = "clean" | "seat_thread";

export interface ResolvedRoomWorkflowStepTarget {
  readonly roomId: RoomId;
  readonly seatId: string;
  readonly handle: string;
  readonly project: ProjectId;
  readonly environment?: EnvironmentId;
  readonly workspaceMode: RoomWorkspaceMode;
  readonly executionMode: RoomWorkflowExecutionMode;
  readonly thread?: ThreadId;
  readonly freshContext: boolean;
  readonly model?: ModelSelection;
  readonly launch?: {
    readonly workspace: { readonly type: "root" } | { readonly type: "worktree" };
    readonly runtimeMode: "approval-required" | "full-access";
    readonly interactionMode: "plan" | "default";
  };
}

export interface RoomWorkflowStartInput {
  readonly roomId: RoomId;
  readonly workflow: string;
  readonly input: unknown;
  readonly idempotencyKey: string;
  readonly version?: number | undefined;
  readonly subject?: WorkflowStore.ReferenceInput | undefined;
  readonly artifactRefs?: ReadonlyArray<ProjectRoomArtifactRef> | undefined;
}

export interface RoomWorkflowProjectedResult {
  readonly run: WorkflowRun;
  readonly steps: ReadonlyArray<WorkflowStep>;
  readonly link: RoomStore.RoomWorkflowLinkRecord | null;
  readonly projectedEntries: ReadonlyArray<ProjectRoomEntry>;
}

const nowIso = Effect.map(DateTime.now, (dt) => DateTime.formatIso(dt) as IsoDateTime);

const toWorkflowRoomError = (error: unknown): ProjectRoomError => {
  const message = error instanceof Error ? error.message : String(error);
  return new ProjectRoomError({
    code: "orchestration_error",
    message: message.includes("workflowsEnabled") ? message : `Workflow bridge error: ${message}`,
  });
};

function labelForRunStatus(status: WorkflowRun["status"]): string {
  switch (status) {
    case "running":
      return "启动/运行中";
    case "waiting":
      return "等待审批/输入";
    case "paused":
      return "已暂停";
    case "completed":
      return "已完成";
    case "cancelled":
      return "已取消";
    case "stopped":
      return "已停止";
    case "skipped":
      return "已跳过";
    default:
      return String(status);
  }
}

function labelForStepTransition(step: WorkflowStep): string {
  if (step.status === "running" && (step.kind === "wait" || step.kind === "ask")) {
    return `等待审批（${step.name}）`;
  }
  if (step.attempts > 1 && step.status === "running") {
    return `返工重试第 ${step.attempts} 次（${step.name}）`;
  }
  if (step.status === "completed") return `完成（${step.name}）`;
  if (step.status === "failed") return `失败（${step.name}）`;
  return `${step.status}（${step.name}）`;
}

export function makeRoomWorkflowBridge(deps: {
  readonly roomStore: RoomStore.RoomStoreShape;
  readonly workflows: Workflows.Workflows["Service"];
  readonly localEnvironmentId: EnvironmentId;
  readonly getThreadModel?: (threadId: ThreadId) => Effect.Effect<ModelSelection | undefined>;
  readonly getThreadWorktreePath?: (threadId: ThreadId) => Effect.Effect<string | null>;
  readonly onRoomUpdated?: (roomId: RoomId) => Effect.Effect<void>;
}) {
  const requireRoom = Effect.fn("RoomWorkflowBridge.requireRoom")(function* (roomId: RoomId) {
    const room = yield* deps.roomStore.getRoom(roomId);
    if (room === null) {
      return yield* new ProjectRoomError({
        code: "not_found",
        message: `Project room ${roomId} not found.`,
      });
    }
    return room;
  });

  const requireLinkedWorkflow = Effect.fn("RoomWorkflowBridge.requireLinkedWorkflow")(function* (
    roomId: RoomId,
    runId: string,
  ) {
    const link = yield* deps.roomStore.getRoomWorkflowLink(roomId, runId);
    if (link === null) {
      return yield* new ProjectRoomError({
        code: "not_found",
        message: `Workflow run ${runId} is not linked to room ${roomId}.`,
      });
    }
    return link;
  });

  const requireActiveUnpausedRoom = Effect.fn("RoomWorkflowBridge.requireActiveUnpausedRoom")(
    function* (roomId: RoomId, action: string) {
      const room = yield* requireRoom(roomId);
      if (room.archivedAt !== null) {
        return yield* new ProjectRoomError({
          code: "policy_blocked",
          message: `Cannot ${action} in an archived room.`,
        });
      }
      if (room.pausedAt != null) {
        return yield* new ProjectRoomError({
          code: "policy_blocked",
          message: `Room is paused; cannot ${action} until the room is resumed.`,
        });
      }
      return room;
    },
  );

  const projectRunEvents = Effect.fn("RoomWorkflowBridge.projectRunEvents")(function* (input: {
    readonly roomId: RoomId;
    readonly runId: string;
    readonly artifactRefs?: ReadonlyArray<ProjectRoomArtifactRef> | undefined;
  }): Effect.fn.Return<RoomWorkflowProjectedResult, ProjectRoomError> {
    yield* requireRoom(input.roomId);
    const existingLink = yield* requireLinkedWorkflow(input.roomId, input.runId);
    const detail = yield* deps.workflows
      .get(input.runId)
      .pipe(Effect.mapError(toWorkflowRoomError));
    const now = yield* nowIso;
    const nextSteps: Record<string, string> = { ...existingLink.lastProjectedSteps };
    const projectedEntries: ProjectRoomEntry[] = [];

    const runStatusChanged = existingLink.lastProjectedStatus !== detail.run.status;
    if (runStatusChanged) {
      const statusEntryId = RoomEntryId.make(
        `wf:${input.roomId}:${detail.run.runId}:status:${detail.run.status}`,
      );
      const entry = yield* deps.roomStore.appendEntryIfAbsent({
        id: statusEntryId,
        roomId: input.roomId,
        kind: "system",
        fromHandle: "workflow",
        toHandles: [],
        wokenHandles: [],
        visibility: "room",
        sourceRunId: detail.run.runId as RunId,
        injectToDelta: false,
        artifactRefs: input.artifactRefs,
        text: `Workflow「${detail.run.workflow}」${labelForRunStatus(detail.run.status)}${
          detail.run.detail ? `：${detail.run.detail}` : ""
        }`,
        now,
      });
      if (entry !== null) projectedEntries.push(entry);
    }

    for (const step of detail.steps) {
      const signature = `${step.status}:${step.attempts}`;
      if (nextSteps[step.name] === signature) continue;
      nextSteps[step.name] = signature;
      const shouldProject =
        (step.status === "running" && (step.kind === "wait" || step.kind === "ask")) ||
        step.status === "failed" ||
        step.status === "completed" ||
        step.attempts > 1;
      if (!shouldProject) continue;
      const stepEntryId = RoomEntryId.make(
        `wf:${input.roomId}:${detail.run.runId}:step:${step.name}:${signature}`,
      );
      const entry = yield* deps.roomStore.appendEntryIfAbsent({
        id: stepEntryId,
        roomId: input.roomId,
        kind: "system",
        fromHandle: "workflow",
        toHandles: [],
        wokenHandles: [],
        visibility: "room",
        sourceThreadId: (step.threadId as ThreadId | null) ?? null,
        sourceRunId: detail.run.runId as RunId,
        injectToDelta: false,
        artifactRefs: input.artifactRefs,
        text: `Workflow「${detail.run.workflow}」步骤${labelForStepTransition(step)}${
          step.detail ? `：${step.detail}` : ""
        }`,
        now,
      });
      if (entry !== null) projectedEntries.push(entry);
    }

    const updatedLink = yield* deps.roomStore.updateRoomWorkflowState({
      roomId: input.roomId,
      workflowRunId: input.runId,
      lastProjectedStatus: detail.run.status,
      lastProjectedSteps: nextSteps,
      now,
    });

    if (projectedEntries.length > 0 && deps.onRoomUpdated !== undefined) {
      yield* deps.onRoomUpdated(input.roomId);
    }

    return {
      run: detail.run,
      steps: detail.steps,
      link: updatedLink,
      projectedEntries,
    };
  });

  const startWorkflow = Effect.fn("RoomWorkflowBridge.startWorkflow")(function* (
    input: RoomWorkflowStartInput,
  ): Effect.fn.Return<RoomWorkflowProjectedResult, ProjectRoomError> {
    yield* requireActiveUnpausedRoom(input.roomId, "start a linked workflow");
    const rawKey = input.idempotencyKey.trim();
    const scopedKey = `room:${input.roomId}:${input.workflow}:${rawKey}`;
    const now = yield* nowIso;

    // Reserve BEFORE starting the engine so a DB failure never leaves an unlinked double-started run.
    const reservation = yield* deps.roomStore.reserveRoomWorkflowLink({
      roomId: input.roomId,
      workflowName: input.workflow,
      idempotencyKey: scopedKey,
      now,
    });
    if (!reservation.reserved && !reservation.link.workflowRunId.startsWith("pending:")) {
      return yield* projectRunEvents({
        roomId: input.roomId,
        runId: reservation.link.workflowRunId,
        artifactRefs: input.artifactRefs,
      });
    }

    const startedExit = yield* Effect.exit(
      deps.workflows
        .start(input.workflow, input.input, {
          idempotencyKey: scopedKey,
          ...(input.version === undefined ? {} : { version: input.version }),
          ...(input.subject === undefined ? {} : { subject: input.subject }),
        })
        .pipe(Effect.mapError(toWorkflowRoomError)),
    );
    if (startedExit._tag === "Failure") {
      if (reservation.reserved) {
        yield* deps.roomStore
          .deleteRoomWorkflowReservation({
            roomId: input.roomId,
            workflowName: input.workflow,
            idempotencyKey: scopedKey,
          })
          .pipe(Effect.ignore);
      }
      return yield* Effect.failCause(startedExit.cause);
    }

    const started = startedExit.value;
    yield* deps.roomStore.finalizeRoomWorkflowLink({
      roomId: input.roomId,
      workflowName: input.workflow,
      idempotencyKey: scopedKey,
      workflowRunId: started.runId,
      now: yield* nowIso,
    });
    return yield* projectRunEvents({
      roomId: input.roomId,
      runId: started.runId,
      artifactRefs: input.artifactRefs,
    });
  });

  const getWorkflow = Effect.fn("RoomWorkflowBridge.getWorkflow")(function* (input: {
    readonly roomId: RoomId;
    readonly runId: string;
  }): Effect.fn.Return<RoomWorkflowProjectedResult, ProjectRoomError> {
    yield* requireRoom(input.roomId);
    yield* requireLinkedWorkflow(input.roomId, input.runId);
    return yield* projectRunEvents({ roomId: input.roomId, runId: input.runId });
  });

  const listWorkflows = Effect.fn("RoomWorkflowBridge.listWorkflows")(function* (input: {
    readonly roomId: RoomId;
    readonly status?: WorkflowRun["status"] | undefined;
    readonly limit?: number | undefined;
    readonly includeAll?: boolean | undefined;
    readonly throwOnLookupError?: boolean | undefined;
  }) {
    yield* requireRoom(input.roomId);
    const links = yield* deps.roomStore.listRoomWorkflowLinks(input.roomId);
    const targetLinks = input.includeAll
      ? links
      : links.slice(0, Math.max(1, Math.min(100, input.limit ?? 20)));
    const results: Array<{
      readonly link: RoomStore.RoomWorkflowLinkRecord;
      readonly run: WorkflowRun | null;
      readonly lookupFailed?: boolean;
    }> = [];
    for (const link of targetLinks) {
      if (link.workflowRunId.startsWith("pending:")) continue;
      const detailExit = yield* Effect.exit(deps.workflows.get(link.workflowRunId));
      if (Exit.isFailure(detailExit)) {
        if (input.throwOnLookupError) {
          results.push({ link, run: null, lookupFailed: true });
          continue;
        }
        if (input.status !== undefined) continue;
        results.push({ link, run: null });
        continue;
      }
      const run = detailExit.value.run;
      if (input.status !== undefined && run.status !== input.status) continue;
      results.push({ link, run });
    }
    return results;
  });

  const pauseWorkflow = Effect.fn("RoomWorkflowBridge.pauseWorkflow")(function* (input: {
    readonly roomId: RoomId;
    readonly runId: string;
    readonly reason?: string | undefined;
  }) {
    yield* requireRoom(input.roomId);
    yield* requireLinkedWorkflow(input.roomId, input.runId);
    // WorkflowEngine does not expose a manual pause primitive; never fake paused state in rooms.sqlite.
    return yield* new ProjectRoomError({
      code: "invalid_input",
      message:
        "Pausing a running workflow is unsupported by the workflow engine. Use room pause to block new starts, or cancel the run.",
    });
  });

  const resumeWorkflow = Effect.fn("RoomWorkflowBridge.resumeWorkflow")(function* (input: {
    readonly roomId: RoomId;
    readonly runId: string;
  }) {
    yield* requireActiveUnpausedRoom(input.roomId, "resume a linked workflow");
    yield* requireLinkedWorkflow(input.roomId, input.runId);
    const detail = yield* deps.workflows
      .get(input.runId)
      .pipe(Effect.mapError(toWorkflowRoomError));
    if (detail.run.status === "paused") {
      yield* deps.workflows.resume(input.runId).pipe(Effect.mapError(toWorkflowRoomError));
    }
    const now = yield* nowIso;
    yield* deps.roomStore.updateRoomWorkflowState({
      roomId: input.roomId,
      workflowRunId: input.runId,
      pausedAt: null,
      pauseReason: null,
      now,
    });
    return yield* projectRunEvents({ roomId: input.roomId, runId: input.runId });
  });

  const cancelWorkflow = Effect.fn("RoomWorkflowBridge.cancelWorkflow")(function* (input: {
    readonly roomId: RoomId;
    readonly runId: string;
    readonly reason?: string | undefined;
  }) {
    yield* requireRoom(input.roomId);
    yield* requireLinkedWorkflow(input.roomId, input.runId);
    yield* deps.workflows
      .cancel(input.runId, input.reason)
      .pipe(Effect.mapError(toWorkflowRoomError));
    return yield* projectRunEvents({ roomId: input.roomId, runId: input.runId });
  });

  const resolveStepTarget = Effect.fn("RoomWorkflowBridge.resolveStepTarget")(function* (input: {
    readonly roomId: RoomId;
    readonly handle: string;
    readonly executionMode?: RoomWorkflowExecutionMode | undefined;
  }): Effect.fn.Return<ResolvedRoomWorkflowStepTarget, ProjectRoomError> {
    yield* requireRoom(input.roomId);
    const seats = yield* deps.roomStore.listSeats(input.roomId);
    const seat = seats.find((s) => s.handle.toLowerCase() === input.handle.toLowerCase());
    if (seat === undefined) {
      return yield* new ProjectRoomError({
        code: "not_found",
        message: `Seat @${input.handle} not found in room ${input.roomId}.`,
      });
    }
    const executionMode: RoomWorkflowExecutionMode = input.executionMode ?? "clean";
    const isLocal = seat.environmentId === deps.localEnvironmentId;
    const model =
      deps.getThreadModel !== undefined && isLocal
        ? yield* deps.getThreadModel(seat.threadId).pipe(Effect.orElseSucceed(() => undefined))
        : undefined;
    // Resolve real workspace mode for legacy lead seats that may have been persisted as "worktree".
    let effectiveWorkspaceMode: RoomWorkspaceMode = seat.workspaceMode;
    if (seat.role === "lead" && isLocal && deps.getThreadWorktreePath !== undefined) {
      const worktreePath = yield* deps
        .getThreadWorktreePath(seat.threadId)
        .pipe(Effect.orElseSucceed(() => undefined));
      if (worktreePath !== undefined) {
        effectiveWorkspaceMode = worktreePath !== null ? "worktree" : "local";
      }
    }
    const isReadOnly = effectiveWorkspaceMode === "read_only";
    const base = {
      roomId: input.roomId,
      seatId: seat.seatId,
      handle: seat.handle,
      project: seat.targetProjectId,
      workspaceMode: effectiveWorkspaceMode,
      executionMode,
      freshContext: executionMode === "clean",
      ...(!isLocal ? { environment: seat.environmentId } : {}),
      ...(model !== undefined ? { model } : {}),
    };
    if (executionMode === "seat_thread") {
      // Continuing an existing thread must NOT include `launch` (WorkflowAgentThreads rejects it).
      return { ...base, thread: seat.threadId };
    }
    return {
      ...base,
      launch: {
        workspace: effectiveWorkspaceMode === "worktree" ? { type: "worktree" } : { type: "root" },
        runtimeMode: isReadOnly ? "approval-required" : "full-access",
        interactionMode: isReadOnly ? "plan" : "default",
      },
    };
  });

  return {
    startWorkflow,
    getWorkflow,
    listWorkflows,
    pauseWorkflow,
    resumeWorkflow,
    cancelWorkflow,
    projectRunEvents,
    resolveStepTarget,
  };
}

/** Convenience helper for MCP handlers that resolve optional `Workflows.Workflows`. */
export const makeOptionalRoomWorkflowBridge = Effect.fn(
  "RoomWorkflowBridge.makeOptionalRoomWorkflowBridge",
)(function* (input: {
  readonly roomStore: RoomStore.RoomStoreShape;
  readonly localEnvironmentId: EnvironmentId;
  readonly threads?: ThreadManagement.ThreadManagementService["Service"] | undefined;
  readonly onRoomUpdated?: ((roomId: RoomId) => Effect.Effect<void>) | undefined;
}) {
  const workflowsOpt = yield* Effect.serviceOption(Workflows.Workflows);
  if (Option.isNone(workflowsOpt)) {
    return null;
  }
  const getThreadModel =
    input.threads === undefined
      ? undefined
      : (threadId: ThreadId) =>
          input.threads!.getThreadRecords(threadId, []).pipe(
            Effect.map((r) => r.thread.modelSelection),
            Effect.orElseSucceed(() => undefined),
          );
  const getThreadWorktreePath =
    input.threads === undefined
      ? undefined
      : (threadId: ThreadId) =>
          input.threads!.getThreadRecords(threadId, []).pipe(
            Effect.map((r) => r.thread.worktreePath),
            Effect.orElseSucceed(() => null),
          );
  return makeRoomWorkflowBridge({
    roomStore: input.roomStore,
    workflows: workflowsOpt.value,
    localEnvironmentId: input.localEnvironmentId,
    ...(getThreadModel === undefined ? {} : { getThreadModel }),
    ...(getThreadWorktreePath === undefined ? {} : { getThreadWorktreePath }),
    ...(input.onRoomUpdated === undefined ? {} : { onRoomUpdated: input.onRoomUpdated }),
  });
});
