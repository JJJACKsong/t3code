import * as Cause from "effect/Cause";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- compare persisted and pending request digests synchronously before delivery.
import * as NodeCrypto from "node:crypto";
import {
  CommandId,
  IsoDateTime,
  MessageId,
  ProjectId,
  type EnvironmentId,
  type RunId,
  type NodeId,
  type ScheduledTaskId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import {
  OrchestratorMcpThreadReadResult,
  OrchestratorMcpThreadSendResult,
} from "@t3tools/contracts/orchestratorMcp";
import {
  roomAttachmentLimitExceeded,
  ROOM_MILESTONE_PREFIX,
  type ProjectRoomSeatActivity,
  ROOM_AUTO_PRODUCTION_PRESET,
  ROOM_WATERMARK_URGENT_RATIO,
  ROOM_WATERMARK_WARN_RATIO,
  ROOM_WHITEBOARD_MAX_CHARS,
  normalizeRoomHandle,
  type ProjectRoom,
  type ProjectRoomAddSeatInput,
  type ProjectRoomArchiveInput,
  type ProjectRoomContextWatermark,
  type ProjectRoomCreateInput,
  type ProjectRoomEntry,
  ProjectRoomError,
  type ProjectRoomFeedLeadInput,
  type ProjectRoomFeedLeadResult,
  type ProjectRoomForThreadInput,
  type ProjectRoomForThreadResult,
  type ProjectRoomGetInput,
  type ProjectRoomHandoffSeatInput,
  type ProjectRoomHandoffSeatResult,
  type ProjectRoomListInput,
  type ProjectRoomListResult,
  type ProjectRoomListWorkflowsInput,
  type ProjectRoomListWorkflowsResult,
  type ProjectRoomMarkOwnerReadInput,
  type ProjectRoomPauseInput,
  type ProjectRoomPendingRequestRef,
  type ProjectRoomPostMessageInput,
  type ProjectRoomPostMessageResult,
  type ProjectRoomRemoveSeatInput,
  type ProjectRoomResumeInput,
  type ProjectRoomSeat,
  type ProjectRoomSeatStopResult,
  type ProjectRoomSeatSummary,
  type ProjectRoomSeatView,
  type RoomSeatId,
  type ProjectRoomSendSeatInput,
  type ProjectRoomSendSeatResult,
  type ProjectRoomSnapshot,
  type ProjectRoomStopInput,
  type ProjectRoomStopResult,
  type ProjectRoomStreamEvent,
  type ProjectRoomSubscribeInput,
  type ProjectRoomSummary,
  type ProjectRoomUpdateInput,
  type ProjectRoomUpdateSeatInput,
  type ProjectRoomWorkflowSummary,
  type RoomAgentWakeMode,
  type RoomContextWatermarkLevel,
  type RoomDispatchContextMode,
  type RoomEnvironmentStatus,
  type RoomFeedLeadMode,
  type RoomHandle,
  type RoomId,
  type RoomEntryId,
  type RoomSeatState,
  type RoomVisibility,
  type RoomWorkspaceMode,
  type ProjectRoomArtifactRef,
  type SeatHandoffCard,
} from "@t3tools/contracts/room";
import {
  isDelegatedAppThread,
  isOrchestrationV2WorkActive,
  type OrchestrationV2Run,
  type OrchestrationV2Subagent,
  type OrchestrationV2RuntimeRequest,
  type OrchestrationV2StoredEvent,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import {
  backgroundWorkHoldsCompletion,
  derivePendingBackgroundWork,
  monitorHoldsWakeCompletion,
  turnItemUpdateCanEndBackgroundWork,
} from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Equal from "effect/Equal";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as HttpClient from "effect/http/HttpClient";
import * as FileSystem from "effect/FileSystem";
import { AttachmentCreateUploadUrlResult } from "@t3tools/contracts/assets";
import { uploadAttachment } from "../peer/uploadAttachment.ts";
import {
  claimRoomAttachments,
  releaseRoomAttachment,
  roomAttachmentId,
  resolveAttachmentPathById,
} from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as CommandReceiptStore from "../orchestration-v2/CommandReceiptStore.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import {
  resolveTaskDefaultBranch,
  ThreadLaunchService,
  type ThreadLaunchWorkspaceStrategy,
} from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import * as PeerMcpClient from "../peer/PeerMcpClient.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import {
  buildBoundedSeatHandoffCard,
  buildCleanDispatchPrompt,
  buildHandoffCapsuleV2,
  deriveFallbackSeatHandoffCard,
  evaluateSeatContextLifecycle,
  formatTurnCompleteSummary,
} from "./RoomDeltaBuilder.ts";
import { RoomPeerSeatStateResult } from "../mcp/toolkits/room/tools.ts";
import {
  attachmentError,
  peerAttachmentFailure,
  linkAttachmentFailure,
  localAttachmentFailure,
} from "./RoomAttachmentFailure.ts";

import * as Taskboard from "../taskboard/TaskboardService.ts";
import {
  isRunLive,
  seatStatusFilter,
  isOwnerRequest,
  readActivityRecords,
  projectActivity,
  resolveSeatActivity,
  legacyRemoteActivity,
  milestonePhase,
} from "./RoomActivity.ts";
import * as RoomStore from "./RoomStore.ts";
import { makeOptionalRoomWorkflowBridge } from "./RoomWorkflowBridge.ts";
import { sharedLocalWriteLockArbitrator } from "./RoomWriteLock.ts";
import * as SecureRandom from "effect/crypto/SecureRandom";

const RemoteThreadLaunchSuccess = Schema.Struct({
  threadId: ThreadId,
  projectId: ProjectId,
  modelSelection: Schema.Unknown,
  runId: Schema.NullOr(Schema.String),
  status: Schema.NullOr(Schema.String),
});

const RemotePeerBindSuccess = Schema.Struct({
  ok: Schema.Boolean,
  bound: Schema.Boolean,
});

interface CachedRemoteSeatState {
  readonly activity?: ProjectRoomSeatActivity;
  readonly syncedAtMs: number;
  readonly reachable: boolean;
  readonly readFailed: boolean;
  readonly threadTitle?: string | undefined;
  readonly modelSelection?: ModelSelection | null | undefined;
  readonly runtimeMode?: ProjectRoomSeatView["runtimeMode"] | undefined;
  readonly interactionMode?: ProjectRoomSeatView["interactionMode"] | undefined;
  readonly worktreePath?: string | null | undefined;
  readonly branch?: string | null | undefined;
  readonly state: RoomSeatState;
  readonly activeRunSummary: string | null;
  readonly pendingRefs: ReadonlyArray<ProjectRoomPendingRequestRef>;
  readonly contextWatermark: ProjectRoomContextWatermark;
  readonly activeProviderThreadId: string | null;
  readonly contextTurnOrdinal: number | null;
}

function isUnknownOutcomeError(cause: unknown): boolean {
  const msg = cause instanceof Error ? cause.message : String(cause);
  return /timeout|timed out|abort|ECONNRESET|socket hang up/i.test(msg);
}

function classifyStopError(cause: unknown): {
  readonly outcome: ProjectRoomSeatStopResult["outcome"];
  readonly message: string | undefined;
} {
  const detail = cause instanceof Error ? cause.message : String(cause);
  if (/no_active_run|not running|no active run|idle/i.test(detail)) {
    return { outcome: "idle", message: undefined };
  }
  return {
    outcome: isUnknownOutcomeError(cause) ? "unknown" : "failed",
    message: detail,
  };
}

/**
 * Computes context watermark strictly from the ACTIVE provider thread and strictly AFTER
 * any post-handoff boundary. Never mixes `usedTokens` and `maxTokens` across threads.
 */
function deriveSeatContextWatermark(input: {
  readonly contextGeneration: number;
  readonly warnLimitTokens?: number | null | undefined;
  readonly hardLimitTokens?: number | null | undefined;
  readonly activeProviderThreadId?: string | null | undefined;
  readonly boundaryProviderThreadId?: string | null | undefined;
  readonly boundaryTurnOrdinal?: number | null | undefined;
  readonly boundaryAt?: string | null | undefined;
  readonly providerThreads: ReadonlyArray<{
    readonly id?: string | undefined;
    readonly status?: string | undefined;
    readonly contextUsage?:
      | {
          readonly usedTokens?: number | null | undefined;
          readonly maxTokens?: number | null | undefined;
        }
      | null
      | undefined;
  }>;
  readonly providerTurns?: ReadonlyArray<{
    readonly providerThreadId?: string | undefined;
    readonly ordinal?: number | undefined;
    readonly createdAt?: unknown;
    readonly tokenUsage?:
      | {
          readonly usedTokens?: number | null | undefined;
          readonly maxTokens?: number | null | undefined;
        }
      | null
      | undefined;
  }>;
}): ProjectRoomContextWatermark {
  const activePt =
    input.activeProviderThreadId !== undefined
      ? input.activeProviderThreadId === null
        ? null
        : (input.providerThreads.find((pt) => pt.id === input.activeProviderThreadId) ?? null)
      : (input.providerThreads.find((pt) => pt.status !== "closed") ??
        input.providerThreads.at(-1) ??
        null);
  const activePtId = activePt?.id ?? input.activeProviderThreadId ?? null;

  let usedTokens: number | null = null;
  let maxTokens: number | null = null;

  if (activePt !== null || activePtId !== null) {
    const boundaryMs = input.boundaryAt ? Date.parse(input.boundaryAt) : NaN;
    const sameAsBoundaryPt =
      input.boundaryProviderThreadId != null &&
      activePtId !== null &&
      input.boundaryProviderThreadId === activePtId;

    const matchingTurns = (input.providerTurns ?? [])
      .filter((turn) => {
        if (activePtId !== null && turn.providerThreadId !== undefined) {
          if (turn.providerThreadId !== activePtId) return false;
        }
        if (sameAsBoundaryPt && input.boundaryTurnOrdinal != null && turn.ordinal !== undefined) {
          if (turn.ordinal <= input.boundaryTurnOrdinal) return false;
        }
        if (sameAsBoundaryPt && Number.isFinite(boundaryMs) && turn.createdAt != null) {
          const turnMs =
            typeof turn.createdAt === "string"
              ? Date.parse(turn.createdAt)
              : DateTime.isDateTime(turn.createdAt)
                ? DateTime.toEpochMillis(turn.createdAt)
                : NaN;
          if (Number.isFinite(turnMs) && turnMs < boundaryMs) return false;
        }
        return turn.tokenUsage?.usedTokens != null;
      })
      .sort((a, b) => (a.ordinal ?? 0) - (b.ordinal ?? 0));

    const latestTurn = matchingTurns.at(-1);
    if (latestTurn?.tokenUsage?.usedTokens != null) {
      usedTokens = Math.max(0, Math.round(latestTurn.tokenUsage.usedTokens));
      if (
        typeof latestTurn.tokenUsage.maxTokens === "number" &&
        latestTurn.tokenUsage.maxTokens > 0
      ) {
        maxTokens = Math.round(latestTurn.tokenUsage.maxTokens);
      }
    } else if (
      activePt?.contextUsage != null &&
      (!sameAsBoundaryPt || matchingTurns.length > 0 || input.boundaryTurnOrdinal == null)
    ) {
      // Only fall back to the SAME active provider thread's contextUsage, never another thread's.
      if (typeof activePt.contextUsage.usedTokens === "number") {
        usedTokens = Math.max(0, Math.round(activePt.contextUsage.usedTokens));
      }
      if (
        typeof activePt.contextUsage.maxTokens === "number" &&
        activePt.contextUsage.maxTokens > 0
      ) {
        maxTokens = Math.round(activePt.contextUsage.maxTokens);
      }
    }
  }

  const ratio =
    usedTokens !== null && maxTokens !== null && maxTokens > 0 ? usedTokens / maxTokens : null;
  const effectiveWarnTokens =
    input.warnLimitTokens != null && input.warnLimitTokens > 0 ? input.warnLimitTokens : null;
  const effectiveHardTokens =
    input.hardLimitTokens != null && input.hardLimitTokens > 0 ? input.hardLimitTokens : null;
  const level: RoomContextWatermarkLevel =
    usedTokens !== null && effectiveHardTokens !== null
      ? usedTokens >= effectiveHardTokens
        ? "urgent"
        : usedTokens >= (effectiveWarnTokens ?? Math.floor(effectiveHardTokens * 0.85))
          ? "warn"
          : "ok"
      : ratio !== null && ratio >= ROOM_WATERMARK_URGENT_RATIO
        ? "urgent"
        : ratio !== null && ratio >= ROOM_WATERMARK_WARN_RATIO
          ? "warn"
          : "ok";

  return {
    usedTokens,
    maxTokens,
    ratio,
    level,
    contextGeneration: Math.max(1, input.contextGeneration),
    usageUnknown: usedTokens === null,
  };
}

const LIVE_RUN_STATUSES: ReadonlyArray<OrchestrationV2Run["status"]> = [
  "preparing",
  "queued",
  "starting",
  "running",
  "waiting",
];

function isTerminalSummaryRunStatus(
  status: OrchestrationV2Run["status"],
): status is "completed" | "failed" | "interrupted" {
  return status === "completed" || status === "failed" || status === "interrupted";
}

const DEFAULT_ROOM_RULES =
  "Let @lead cook undisturbed. Seats stay silent until explicitly addressed; never broadcast between seats.";

const nowIso = Effect.map(DateTime.now, (dt) => DateTime.formatIso(dt) as IsoDateTime);

const toOrchestrationError = (prefix: string, cause: unknown): ProjectRoomError =>
  new ProjectRoomError({
    code: "orchestration_error",
    message: `${prefix}: ${cause instanceof Error ? cause.message : String(cause)}`,
  });

const requestTitle = (request: OrchestrationV2RuntimeRequest): string => {
  if (request.kind === "user_input") return "Waiting for answer";
  return `Approval required (${request.kind})`;
};

export interface AgentRoomPostInput {
  readonly roomId: RoomId;
  readonly callerThreadId: ThreadId;
  readonly callerEnvironmentId?: EnvironmentId;
  readonly text: string;
  readonly toHandles?: ReadonlyArray<string> | undefined;
  readonly visibility?: RoomVisibility | undefined;
  readonly wakeMode?: RoomAgentWakeMode | undefined;
  readonly sourceRunId?: RunId | null | undefined;
  readonly artifactRefs?: ReadonlyArray<ProjectRoomArtifactRef> | undefined;
}

export interface AgentRoomPostResult {
  readonly entry: ProjectRoomEntry;
  readonly wokenHandles: ReadonlyArray<string>;
  readonly proposedHandles: ReadonlyArray<string>;
  readonly policyNote: string;
}

export interface AgentRoomFeedLeadInput {
  readonly roomId: RoomId;
  readonly callerThreadId: ThreadId;
  readonly callerEnvironmentId?: EnvironmentId;
  readonly summary: string;
  readonly mode: RoomFeedLeadMode;
  readonly pinToWhiteboard?: boolean | undefined;
  readonly sourceRunId?: RunId | null | undefined;
  readonly artifactRefs?: ReadonlyArray<ProjectRoomArtifactRef> | undefined;
}

export interface AgentRoomSendSeatInput {
  readonly roomId: RoomId;
  readonly callerThreadId: ThreadId;
  readonly callerEnvironmentId?: EnvironmentId;
  readonly targetHandle: string;
  readonly assignment?:
    | {
        readonly taskboardTaskId: number;
        readonly taskboardRevision?: number | undefined;
        readonly acceptance: string;
      }
    | undefined;
  readonly text: string;
  readonly visibility?: RoomVisibility | undefined;
  readonly deliveryMode?: "queue" | "auto" | undefined;
}

export interface RoomScheduledRunInput {
  readonly roomId: RoomId;
  readonly scheduledTaskId: ScheduledTaskId;
  readonly title: string;
  readonly prompt: string;
  readonly contextMode: RoomDispatchContextMode;
  readonly commandId: CommandId;
  readonly messageId: MessageId;
}

export interface RoomScheduledRunResult {
  readonly status: "triggered" | "skipped";
  readonly reason?: "room_paused" | "room_archived" | "previous_round_active" | "lead_missing";
  readonly round?: number;
  readonly runId?: string | null;
  readonly leadThreadId?: ThreadId | null;
}

export interface AgentRoomSendSeatResult {
  readonly entry: ProjectRoomEntry;
  readonly targetHandle: string;
  readonly targetEnvironmentId: EnvironmentId;
  readonly targetThreadId: ThreadId;
  readonly woken: boolean;
}

export interface RoomServiceShape {
  readonly inheritedRemoteTask: (
    env: EnvironmentId,
    current: ThreadId,
    id: NodeId,
  ) => Effect.Effect<OrchestrationV2Subagent | null, ProjectRoomError>;
  readonly directorWork: (seat: ProjectRoomSeat) => Effect.Effect<string>;
  readonly listRooms: (
    input: ProjectRoomListInput,
  ) => Effect.Effect<ProjectRoomListResult, ProjectRoomError>;
  readonly getRoom: (
    input: ProjectRoomGetInput,
  ) => Effect.Effect<ProjectRoomSnapshot, ProjectRoomError>;
  readonly findForThread: (
    input: ProjectRoomForThreadInput,
  ) => Effect.Effect<ProjectRoomForThreadResult, ProjectRoomError>;
  readonly subscribe: (
    input: ProjectRoomSubscribeInput,
  ) => Stream.Stream<ProjectRoomStreamEvent, ProjectRoomError>;
  readonly createRoom: (
    input: ProjectRoomCreateInput,
  ) => Effect.Effect<ProjectRoomSnapshot, ProjectRoomError>;
  readonly addSeat: (
    input: ProjectRoomAddSeatInput & { readonly actor?: "owner" | "agent" | undefined },
  ) => Effect.Effect<ProjectRoomSnapshot, ProjectRoomError>;
  readonly updateSeat: (
    input: ProjectRoomUpdateSeatInput,
  ) => Effect.Effect<ProjectRoomSnapshot, ProjectRoomError>;
  readonly removeSeat: (
    input: ProjectRoomRemoveSeatInput,
  ) => Effect.Effect<ProjectRoomSnapshot, ProjectRoomError>;
  readonly updateRoom: (
    input: ProjectRoomUpdateInput,
  ) => Effect.Effect<ProjectRoomSnapshot, ProjectRoomError>;
  readonly markOwnerRead: (
    input: ProjectRoomMarkOwnerReadInput,
  ) => Effect.Effect<ProjectRoomSnapshot, ProjectRoomError>;
  readonly postUserMessage: (
    input: ProjectRoomPostMessageInput,
  ) => Effect.Effect<ProjectRoomPostMessageResult, ProjectRoomError>;
  readonly feedLead: (
    input: ProjectRoomFeedLeadInput,
  ) => Effect.Effect<ProjectRoomFeedLeadResult, ProjectRoomError>;
  readonly stopRoom: (
    input: ProjectRoomStopInput,
  ) => Effect.Effect<ProjectRoomStopResult, ProjectRoomError>;
  readonly archiveRoom: (
    input: ProjectRoomArchiveInput,
  ) => Effect.Effect<ProjectRoomSnapshot, ProjectRoomError>;
  readonly pauseRoom: (
    input: ProjectRoomPauseInput,
  ) => Effect.Effect<ProjectRoomSnapshot, ProjectRoomError>;
  readonly resumeRoom: (
    input: ProjectRoomResumeInput,
  ) => Effect.Effect<ProjectRoomSnapshot, ProjectRoomError>;
  readonly sendSeat: (
    input: ProjectRoomSendSeatInput,
  ) => Effect.Effect<ProjectRoomSendSeatResult, ProjectRoomError>;
  readonly handoffSeat: (
    input: ProjectRoomHandoffSeatInput & {
      readonly actor?: "owner" | "agent" | undefined;
      readonly rotationReason?: string | undefined;
      readonly isAutoRotation?: boolean | undefined;
    },
  ) => Effect.Effect<ProjectRoomHandoffSeatResult, ProjectRoomError>;
  readonly listWorkflows: (
    input: ProjectRoomListWorkflowsInput,
  ) => Effect.Effect<ProjectRoomListWorkflowsResult, ProjectRoomError>;
  readonly triggerScheduledRun: (
    input: RoomScheduledRunInput,
  ) => Effect.Effect<RoomScheduledRunResult, ProjectRoomError>;
  readonly agentPost: (
    input: AgentRoomPostInput,
  ) => Effect.Effect<AgentRoomPostResult, ProjectRoomError>;
  readonly agentFeedLead: (
    input: AgentRoomFeedLeadInput,
  ) => Effect.Effect<ProjectRoomFeedLeadResult, ProjectRoomError>;
  readonly agentSendSeat: (
    input: AgentRoomSendSeatInput,
  ) => Effect.Effect<AgentRoomSendSeatResult, ProjectRoomError>;
  readonly reconcileInFlightHandoffs: () => Effect.Effect<{
    readonly committed: number;
    readonly released: number;
    readonly pending: number;
    readonly unknown: number;
  }>;
  readonly notifyRoomUpdated: (roomId: RoomId) => Effect.Effect<void>;
  readonly startObserver: () => Effect.Effect<void>;
}

export class RoomService extends Context.Service<RoomService, RoomServiceShape>()(
  "t3/room/RoomService",
) {}

// Each subscriber drains independently. Remove the id before rebuilding its snapshot so a
// change during the read queues a trailing refresh.
export const makeRoomUpdates = () => {
  const listeners = new Set<(roomId: RoomId) => void>();
  const subscribe = Effect.gen(function* () {
    const queue = yield* Queue.unbounded<RoomId>();
    const pending = new Set<RoomId>();
    const enqueue = (roomId: RoomId) => {
      if (pending.has(roomId)) return;
      pending.add(roomId);
      Queue.offerUnsafe(queue, roomId);
    };
    yield* Effect.acquireRelease(
      Effect.sync(() => listeners.add(enqueue)),
      () => Effect.sync(() => listeners.delete(enqueue)),
    );
    return Stream.fromEffectRepeat(
      Queue.take(queue).pipe(Effect.tap((id) => Effect.sync(() => pending.delete(id)))),
    );
  });
  return {
    subscribe,
    publish: (roomId: RoomId) => {
      for (const enqueue of listeners) enqueue(roomId);
    },
  };
};

export const layer: Layer.Layer<
  RoomService,
  never,
  | RoomStore.RoomStore
  | ThreadManagement.ThreadManagementService
  | ThreadLaunchService
  | ProjectService.ProjectService
  | GitVcsDriver.GitVcsDriver
  | EventSink.EventSinkV2
  | ServerEnvironment.ServerEnvironmentIdentity
  | SecureRandom.SecureRandom
> = Layer.effect(
  RoomService,
  Effect.gen(function* () {
    const store = yield* RoomStore.RoomStore;
    const threads = yield* ThreadManagement.ThreadManagementService;
    const threadLaunch = yield* ThreadLaunchService;
    const projects = yield* ProjectService.ProjectService;
    const git = yield* GitVcsDriver.GitVcsDriver;
    const eventSink = yield* EventSink.EventSinkV2;
    const envIdentity = yield* ServerEnvironment.ServerEnvironmentIdentity;
    const peerLinksOpt = yield* Effect.serviceOption(PeerLinks.PeerLinks);
    const peerMcpOpt = yield* Effect.serviceOption(PeerMcpClient.PeerMcpClient);
    const commandReceiptsOpt = yield* Effect.serviceOption(
      CommandReceiptStore.CommandReceiptStoreV2,
    );
    const serverConfigOpt = yield* Effect.serviceOption(ServerConfig.ServerConfig);
    const random = yield* SecureRandom.SecureRandom;
    const serviceScope = yield* Effect.scope;
    const localEnvironmentId = yield* envIdentity.getEnvironmentId;
    const taskboard = yield* Effect.serviceOption(Taskboard.TaskboardService);
    const claimedCard = Effect.fn("RoomService.claimedCard")(function* (
      seat: ProjectRoomSeat,
      id: number,
    ) {
      if (
        seat.role !== "lead" ||
        seat.environmentId !== localEnvironmentId ||
        Option.isNone(taskboard)
      )
        return null;
      const detail = yield* taskboard.value.get({ id }).pipe(Effect.orElseSucceed(() => null));
      if (!detail || detail.task.currentThreadId !== seat.threadId || detail.task.status === "done")
        return null;
      const claim = detail.events.findLast((e) => e.kind === "claim" || e.kind === "handoff");
      return claim?.envId === localEnvironmentId && claim.threadId === seat.threadId
        ? { ...detail.task, revision: detail.revision }
        : null;
    });
    // Keep the original parent for the follower and cancellation record. Never grant access
    // to a predecessor's unrelated children or a card that has since been claimed elsewhere.
    const inheritedRemoteTask: RoomServiceShape["inheritedRemoteTask"] = Effect.fn(
      "RoomService.inheritedRemoteTask",
    )(function* (env, current, id) {
      if (env !== localEnvironmentId) return null;
      const found = yield* store.findActiveSeatByThread(current, env);
      if (!found || found.seat.role !== "lead") return null;
      for (const parent of yield* store.directorSources(env, current)) {
        const records = yield* threads
          .getThreadRecords(parent, ["subagents"], { subagentIds: [id] })
          .pipe(Effect.orElseSucceed(() => null));
        if (!records || records.thread.deletedAt !== null) continue;
        const task = records.subagents.find(
          (child) =>
            child.id === id &&
            child.origin === "app_owned" &&
            child.threadId === parent &&
            child.childThreadId === null &&
            child.remoteChild &&
            child.taskboardEnvironmentId === env,
        );
        if (!task || task.taskboardTaskId === undefined) continue;
        if (!(yield* claimedCard(found.seat, task.taskboardTaskId))) return null;
        return (yield* store.directorSources(env, current, task.taskboardTaskId)).includes(parent)
          ? task
          : null;
      }
      return null;
    });
    // Only enrich the lead's private prompt or its explicit brief. Reuse the board's
    // live snapshot and bounded per-card projection, never peer calls or result bodies.
    const directorWork = Effect.fn("RoomService.directorWork")(function* (seat: ProjectRoomSeat) {
      if (
        seat.role !== "lead" ||
        seat.environmentId !== localEnvironmentId ||
        Option.isNone(taskboard)
      )
        return "";
      const board = taskboard.value;
      const current = yield* Stream.runHead(board.subscribe());
      if (Option.isNone(current)) return "";
      const owned = (task: { currentThreadId: string; status: string }) =>
        task.currentThreadId === seat.threadId && task.status !== "done";
      const cards = current.value.tasks
        .filter(owned)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      const lines: string[] = [];
      for (const card of cards.slice(0, 5)) {
        const claimed = yield* claimedCard(seat, card.id);
        if (!claimed) continue;
        const sources = yield* store
          .directorSources(localEnvironmentId, seat.threadId, card.id)
          .pipe(Effect.orElseSucceed(() => null));
        if (!sources) {
          lines.push("#" + card.id + " 远端状态待核对");
          continue;
        }
        const records = yield* Effect.forEach([seat.threadId, ...sources], (parent) =>
          threads
            .getThreadRecords(parent, ["subagents"], {
              remoteBoardBinding: { taskId: card.id, environmentId: localEnvironmentId },
            })
            .pipe(Effect.orElseSucceed(() => null)),
        );
        const work = records
          .flatMap((record) => record?.subagents ?? [])
          .filter(
            (child) =>
              child.remoteChild &&
              child.taskboardTaskId === card.id &&
              child.taskboardEnvironmentId === localEnvironmentId,
          );
        const live = work?.filter((child) => child.result === null) ?? [];
        const state =
          !live.length && records.some((record) => !record)
            ? "远端状态待核对"
            : live.some((child) =>
                  child.remoteChild?.pendingRequests?.some(
                    (request) => request.kind === "approval",
                  ),
                )
              ? "待审批"
              : live.some((child) => child.remoteChild?.waitingForInput)
                ? "待答复"
                : live.length
                  ? "执行中"
                  : work[0]?.status === "completed"
                    ? "有回执，待核验"
                    : work[0]
                      ? work[0].status
                      : "";
        const refs = sources.length
          ? (live.length ? live : work)
              .slice(0, 3)
              .map((child) => child.id)
              .join(",")
          : "";
        lines.push(
          `#${card.id} ${claimed.status} ${state}${refs ? " task_status: " + refs : ""}`.trim(),
        );
      }
      if (cards.length > 5) lines.push("更多任务见 taskboard_list");
      return lines.length
        ? "本线程看板快照（先用 taskboard_show 核对，勿重复派发） " + lines.join("；")
        : "";
    });
    const writeLocks = sharedLocalWriteLockArbitrator;
    const writeLockSemaphore = yield* Semaphore.make(1);

    interface PendingWriteLockPayload {
      readonly directorThreadId?: ThreadId | undefined;
      readonly seat: ProjectRoomSeat;
      readonly text: string;
      readonly mode: "auto" | "queue";
      readonly attachments?: ReadonlyArray<ChatAttachment> | undefined;
      readonly createdBy: "user" | "agent";
      readonly creationSource: "web" | "mcp";
      readonly freshContext?: boolean | undefined;
      readonly commandId: CommandId;
      readonly messageId: MessageId;
      readonly dispatchId?: string | undefined;
    }

    const extractLocalRunId = (localResult: unknown): string | null =>
      localResult != null &&
      typeof localResult === "object" &&
      "run" in localResult &&
      typeof localResult.run === "object" &&
      localResult.run !== null &&
      "id" in localResult.run &&
      typeof localResult.run.id === "string"
        ? localResult.run.id
        : localResult != null &&
            typeof localResult === "object" &&
            "runId" in localResult &&
            typeof localResult.runId === "string"
          ? localResult.runId
          : null;

    const unconfirmed = new Set<RoomSeatId>();
    const collectLiveLocalHolderSeats = Effect.fn("RoomService.collectLiveLocalHolderSeats")(
      function* (excludeSeatId?: RoomSeatId) {
        const existingHolders = writeLocks.listHolders();
        const liveHolderSeats = new Set<RoomSeatId>();
        for (const holder of existingHolders) {
          if (excludeSeatId !== undefined && holder.seatId === excludeSeatId) continue;
          if (holder.environmentId !== localEnvironmentId) continue;
          if (unconfirmed.has(holder.seatId)) {
            liveHolderSeats.add(holder.seatId);
            continue;
          }
          const holderRecords = yield* threads
            .getThreadRecords(holder.threadId, ["runs"])
            .pipe(Effect.orElseSucceed(() => null));
          if (holderRecords === null || holderRecords.runs.some(isRunLive)) {
            liveHolderSeats.add(holder.seatId);
          }
        }
        return liveHolderSeats;
      },
    );

    const drainGate = yield* Semaphore.make(1);
    const releaseWriteLock = Effect.fn("RoomService.releaseWriteLock")(function* (
      id: RoomSeatId,
      insideDrain = false,
    ): Effect.fn.Return<void> {
      writeLocks.releaseBySeat(id);
      if (insideDrain) yield* drainWriteLockWaiters.pipe(Effect.forkIn(serviceScope));
      else yield* drainWriteLockWaiters;
    });
    const drainAgentWaiters = drainGate.withPermits(1)(
      Effect.gen(function* () {
        while (true) {
          const nextWaiter = yield* writeLockSemaphore.withPermits(1)(
            Effect.gen(function* () {
              const liveHolderSeats = yield* collectLiveLocalHolderSeats();
              const candidate = writeLocks.takeNextRunnableWaiter({
                isHolderLive: (h) => liveHolderSeats.has(h.seatId),
              });
              if (candidate === null) return null;
              const payload = candidate.payload as PendingWriteLockPayload;
              const room = yield* store
                .getRoom(payload.seat.roomId)
                .pipe(Effect.orElseSucceed(() => null));
              if (room === null || room.pausedAt != null || room.archivedAt !== null) {
                return { skip: true as const };
              }
              if (payload.seat.role === "lead" && payload.seat.threadId !== room.leadThreadId)
                return { skip: true as const };
              if (payload.directorThreadId && payload.directorThreadId !== room.leadThreadId)
                return { skip: true as const };
              const acquired = writeLocks.tryAcquire({
                environmentId: candidate.environmentId,
                workspacePath: candidate.workspacePath,
                scopePath: candidate.scopePath,
                roomId: candidate.roomId,
                seatId: candidate.seatId,
                threadId: candidate.threadId,
                runId: null,
                nowMs: yield* Clock.currentTimeMillis,
                isHolderLive: (h) => liveHolderSeats.has(h.seatId),
              });
              if (!acquired.acquired) {
                writeLocks.enqueueWaiter({
                  id: candidate.id,
                  environmentId: candidate.environmentId,
                  workspacePath: candidate.workspacePath,
                  scopePath: candidate.scopePath,
                  roomId: candidate.roomId,
                  seatId: candidate.seatId,
                  threadId: candidate.threadId,
                  nowMs: candidate.enqueuedAtMs,
                  payload,
                });
                return null;
              }
              return { skip: false as const, waiter: candidate, payload };
            }),
          );
          if (nextWaiter === null) break;
          if (nextWaiter.skip) continue;
          const { waiter, payload } = nextWaiter;
          const sendExit = yield* Effect.exit(
            threads.sendToThread({
              projectId: payload.seat.targetProjectId,
              commandId: payload.commandId,
              threadId: payload.seat.threadId,
              messageId: payload.messageId,
              text: payload.text,
              attachments: payload.attachments ?? [],
              mode: payload.mode,
              ...(payload.freshContext === true ? { freshContext: true } : {}),
              createdBy: payload.createdBy,
              creationSource: payload.creationSource,
            }),
          );
          if (Exit.isFailure(sendExit)) {
            yield* releaseWriteLock(waiter.seatId, true);
            yield* Effect.logWarning("Failed to dispatch queued local write-lock waiter", {
              roomId: waiter.roomId,
              seatId: waiter.seatId,
              cause: sendExit.cause,
            });
            continue;
          }
          const dispatchedRunId = extractLocalRunId(sendExit.value);
          if (dispatchedRunId !== null) {
            writeLocks.bindRunId(waiter.seatId, dispatchedRunId);
            if (payload.dispatchId !== undefined) {
              yield* store
                .bindDispatchRunId({ id: payload.dispatchId, runId: dispatchedRunId })
                .pipe(Effect.ignore);
            }
          }
        }
      }),
    );

    const http = yield* Effect.serviceOption(HttpClient.HttpClient);
    const fs = yield* Effect.serviceOption(FileSystem.FileSystem);
    const attachmentWrites = yield* Semaphore.make(1);
    type Invalidation = { reason: "paused" | "archived" };
    const invalidations = new Map<RoomId, Invalidation>();
    const pausedError = () =>
      attachmentError("paused", "Room paused. Message not sent.", "policy_blocked");
    const prepareAttachments = Effect.fn("RoomService.prepareAttachments")(function* (
      items: readonly ChatAttachment[] = [],
    ) {
      if (roomAttachmentLimitExceeded(items))
        return yield* attachmentError(
          "limit",
          "Maximum 8 attachments, 10 MB per image and 50 MB per file. Share a NAS location for larger files.",
        );
      const dir = Option.getOrUndefined(serverConfigOpt)?.attachmentsDir;
      if (!dir || !items.length) return { attachments: items, keep: false };
      return yield* Effect.acquireRelease(
        Effect.try({
          try: () => claimRoomAttachments(dir, items),
          catch: () => attachmentError("upload", "Cannot retain room attachment", "storage_error"),
        }).pipe(
          Effect.filterOrFail(
            (saved) => saved !== null,
            () => attachmentError("missing", "Attachment unavailable. Select the file again."),
          ),
          Effect.map((saved) => ({ ...saved, keep: false })),
        ),
        (claim) => Effect.sync(() => claim.release(claim.keep)),
      );
    });

    const attachmentsToArtifactRefs = (
      attachments: ReadonlyArray<ChatAttachment> | undefined,
    ): ProjectRoomArtifactRef[] => {
      if (!attachments || attachments.length === 0) return [];
      const attachmentsDir = Option.isSome(serverConfigOpt)
        ? serverConfigOpt.value.attachmentsDir
        : undefined;
      return attachments.map((att) => {
        const resolvedPath =
          attachmentsDir !== undefined
            ? resolveAttachmentPathById({ attachmentsDir, attachmentId: att.id })
            : null;
        return {
          path: resolvedPath ?? `attachment:${att.id}`,
          label: att.name,
          type: att.type === "image" ? "image" : "file",
          attachmentId: att.id,
          mimeType: att.mimeType,
          sizeBytes: att.sizeBytes,
        };
      });
    };

    const retainedRefs = (items: readonly ChatAttachment[]) =>
      attachmentsToArtifactRefs(items.map((a) => ({ ...a, id: roomAttachmentId(a.id) })));

    const resolveActiveProviderThread = (
      records: {
        readonly thread?: { readonly activeProviderThreadId?: string | null | undefined } | null;
        readonly providerThreads: ReadonlyArray<{
          readonly id: string;
          readonly status?: string | undefined;
        }>;
      } | null,
    ) => {
      if (records === null) return null;
      const explicitId = records.thread?.activeProviderThreadId;
      if (explicitId !== undefined) {
        return explicitId === null
          ? null
          : (records.providerThreads.find((pt) => pt.id === explicitId) ?? null);
      }
      return (
        records.providerThreads.find((pt) => pt.status !== "closed") ??
        records.providerThreads.at(-1) ??
        null
      );
    };

    const requirePeerServices = Effect.fn("RoomService.requirePeerServices")(function* () {
      if (Option.isNone(peerLinksOpt) || Option.isNone(peerMcpOpt)) {
        return yield* new ProjectRoomError({
          code: "orchestration_error",
          message: "Linked remote environments are not available on this server.",
        });
      }
      return { links: peerLinksOpt.value, mcp: peerMcpOpt.value };
    });

    const peerCallLimits = (
      seat: Pick<ProjectRoomSeat, "workspaceMode">,
    ): PeerMcpClient.PeerCallLimits => ({
      runtimeMode: seat.workspaceMode === "read_only" ? "approval-required" : "full-access",
      interactionMode: seat.workspaceMode === "read_only" ? "plan" : "default",
    });

    const { pendingReceipts, beginSubmission } = store.ownerReceipts;
    const remoteSeatCache = new Map<string, CachedRemoteSeatState>();
    const summaryCache = new Map<RoomId, ProjectRoomSummary>();

    const confirmationWindowMs = 10 * 60 * 1000;
    const transfers = new Map<RoomSeatId, Deferred.Deferred<void>>();
    const cancelTransfer = Effect.fn("RoomService.cancelTransfer")(function* (id: RoomSeatId) {
      const signal = transfers.get(id);
      if (signal) yield* Deferred.succeed(signal, undefined);
    });
    const targetProblem = Effect.fn("RoomService.targetProblem")(function* (
      roomId: RoomId,
      target: Pick<ProjectRoomSeat, "seatId" | "threadId" | "environmentId">,
    ) {
      const room = yield* store.getRoom(roomId);
      if (!room || room.archivedAt) return "Room archived.";

      const seat = (yield* store.listSeats(roomId)).find((s) => s.seatId === target.seatId);
      if (!seat) return "Seat removed.";
      if (seat.threadId !== target.threadId || seat.environmentId !== target.environmentId)
        return "Seat moved to another conversation.";
      return null;
    });
    const peerRefused = (code: string) =>
      [
        "invalid_request",
        "thread_not_sendable",
        "thread_not_found",
        "capability_denied",
        "runtime_mode_escalation_denied",
        "interaction_mode_escalation_denied",
        "thread_credential_required",
      ].includes(code);
    const deliverToSeat = Effect.fn("RoomService.deliverToSeat")(function* (input: {
      readonly verifyAssignment?: Effect.Effect<unknown, ProjectRoomError> | undefined;
      readonly receipt?: { key: string; digest: string } | undefined;
      readonly transfer?: {
        claim: { keep: boolean };

        epoch: Invalidation | undefined;
      };
      readonly directorThreadId?: ThreadId | undefined;
      readonly owner?: RoomStore.DeliveryRow & { messageId: MessageId };
      readonly seat: ProjectRoomSeat;
      readonly text: string;
      readonly mode: "auto" | "queue";
      readonly attachments?: ReadonlyArray<ChatAttachment> | undefined;
      readonly createdBy: "user" | "agent";
      readonly creationSource: "web" | "mcp";
      readonly freshContext?: boolean | undefined;
      readonly clientRequestId?: string | undefined;
    }): Effect.fn.Return<
      {
        readonly blocked?: true;
        readonly delivery: "started" | "queued" | "steered" | "restarted";
        readonly runId: string | null;
      },
      ProjectRoomError
    > {
      const checkTarget = Effect.gen(function* () {
        const { roomId, seatId, threadId, environmentId } = input.seat;
        const room = yield* store.getRoom(roomId);
        const current = (yield* store.listSeats(roomId)).find((s) => s.seatId === seatId);
        const epoch = invalidations.get(roomId);
        const cancelled =
          input.transfer && epoch !== input.transfer.epoch ? epoch?.reason : undefined;
        if (!room || room.archivedAt !== null || cancelled === "archived")
          return yield* attachmentError("archived", "Room archived.");
        if (
          (environmentId !== localEnvironmentId && room.pausedAt != null) ||
          cancelled === "paused"
        )
          return yield* pausedError();
        if (input.directorThreadId && room.leadThreadId !== input.directorThreadId)
          return yield* new ProjectRoomError({
            code: "conflict",
            message: "Director changed before dispatch.",
          });
        if (input.verifyAssignment) yield* input.verifyAssignment;
        if (!current) return yield* attachmentError("removed", "Seat removed.", "not_found");
        if (current.threadId !== threadId || current.environmentId !== environmentId)
          return yield* attachmentError("changed", "Seat conversation changed.");
      });
      const receipt = input.receipt;
      const prior = receipt && pendingReceipts.get(receipt.key);
      const unknown = () =>
        attachmentError(
          "unconfirmed",
          "Delivery unconfirmed. Check the remote seat before retrying.",
          "orchestration_error",
        );
      if (prior && input.seat.environmentId === localEnvironmentId) return yield* unknown();
      const dispatch = Effect.gen(function* () {
        if (!input.owner) return;
        yield* checkTarget;
        yield* store.markDispatch(input.owner, yield* Clock.currentTimeMillis);
      });
      const refusal = (message: string) =>
        new ProjectRoomError({ code: "orchestration_error", message, deliveryFailed: true });
      if (input.seat.environmentId !== localEnvironmentId) {
        const { links, mcp } = yield* requirePeerServices().pipe(
          Effect.mapError((e) =>
            prior ? unknown() : input.transfer ? linkAttachmentFailure("disabled") : e,
          ),
        );
        const resolved = yield* links
          .resolve(input.seat.environmentId)
          .pipe(
            Effect.mapError((cause) =>
              prior
                ? unknown()
                : input.transfer
                  ? linkAttachmentFailure(cause.reason)
                  : toOrchestrationError(
                      `Remote environment for @${input.seat.handle} is offline`,
                      cause,
                    ),
            ),
          );

        const target = requestDigest([input.seat.environmentId, input.seat.threadId], "", []);

        if (prior && input.clientRequestId) {
          if (prior.pairingId !== resolved.pairingId || prior.target !== target)
            return yield* linkAttachmentFailure("pairing_changed");
          if (input.transfer) input.transfer.claim.keep = true;
          const state = yield* mcp
            .call({
              expectedPairingId: resolved.pairingId,
              environmentId: input.seat.environmentId,
              tool: "t3_room_peer_seat_state",
              arguments: {
                threadId: input.seat.threadId,
                limit: 1,
                clientRequestId: input.clientRequestId,
              },
              limits: peerCallLimits(input.seat),
              success: RoomPeerSeatStateResult,
            })
            .pipe(Effect.timeout("3 seconds"), Effect.mapError(unknown));
          if (!state.trackedRun || state.threadId !== input.seat.threadId) return yield* unknown();
          return { delivery: "queued" as const, runId: state.trackedRun.runId };
        }
        const reserve = () =>
          !receipt || beginSubmission(receipt.key, receipt.digest, resolved.pairingId, target);
        if (input.attachments?.length) {
          if (Option.isNone(http) || Option.isNone(fs) || Option.isNone(serverConfigOpt))
            return yield* attachmentError("upload", "Attachment upload unavailable.");
          const client = http.value,
            fileSystem = fs.value,
            { attachmentsDir } = serverConfigOpt.value;
          const { pairingId } = resolved;

          const peer = {
            expectedPairingId: pairingId,
            environmentId: input.seat.environmentId,
            limits: peerCallLimits(input.seat),
          };
          const cancelled = yield* Deferred.make<void>();
          const staged = yield* Effect.acquireUseRelease(
            Effect.sync(() => transfers.set(input.seat.seatId, cancelled)),
            () =>
              Effect.raceFirst(
                Effect.gen(function* () {
                  const uploads: ChatAttachment[] = [];
                  for (const { id, type, name, mimeType, sizeBytes } of input.attachments ?? []) {
                    yield* checkTarget;
                    const path = resolveAttachmentPathById({ attachmentsDir, attachmentId: id });
                    if (!path)
                      return yield* new ProjectRoomError({
                        code: "invalid_input",
                        message: "Attachment not found.",
                      });
                    const upload = { type, name, mimeType, sizeBytes };
                    const prepared = yield* mcp
                      .call({
                        ...peer,
                        tool: "t3_attachment_prepare_upload",
                        arguments: { upload },
                        success: Schema.Struct({
                          ...AttachmentCreateUploadUrlResult.fields,
                          supportsMode: Schema.optionalKey(Schema.Boolean),
                        }),
                      })
                      .pipe(
                        Effect.timeout("1 minute"),
                        Effect.mapError((cause) => peerAttachmentFailure(cause)),
                      );
                    if (!prepared.supportsMode)
                      return yield* attachmentError(
                        "upgrade",
                        "Please upgrade the remote machine to send attachments with queue support.",
                      );
                    yield* checkTarget;
                    yield* uploadAttachment(
                      client,
                      fileSystem,
                      `${resolved.url}${prepared.relativeUrl}`,
                      path,
                      mimeType,
                      sizeBytes,
                    ).pipe(
                      Effect.timeout("5 minutes"),
                      Effect.mapError(() =>
                        attachmentError(
                          "upload",
                          "Attachment upload failed",
                          "orchestration_error",
                        ),
                      ),
                    );
                    uploads.push({ ...upload, id: prepared.attachmentId });
                  }
                  return uploads;
                }),
                Deferred.await(cancelled).pipe(
                  Effect.andThen(checkTarget),
                  Effect.andThen(
                    Effect.fail(
                      new ProjectRoomError({
                        code: "policy_blocked",
                        message: "Attachment transfer cancelled because the recipient changed.",
                      }),
                    ),
                  ),
                ),
              ),
            () =>
              Effect.sync(() => {
                transfers.delete(input.seat.seatId);
              }),
          );
          yield* dispatch;
          const transfer = input.transfer;
          if (transfer) transfer.claim.keep = true;
          if (!reserve()) return yield* unknown();
          const result = yield* mcp
            .call({
              ...peer,
              tool: "t3_thread_send_attachments",
              arguments: {
                threadId: input.seat.threadId,
                message: input.text,
                mode: input.mode,
                clientRequestId: input.clientRequestId,
                attachments: staged,
                sourceAttachmentIds: input.attachments.map((a) => roomAttachmentId(a.id)),
              },
              success: Schema.Struct({ runId: Schema.String, status: Schema.String }),
            })
            .pipe(
              Effect.timeout("1 minute"),
              Effect.mapError((cause) => {
                const error = peerAttachmentFailure(cause, input.transfer?.claim);
                if (receipt && !transfer?.claim.keep) pendingReceipts.delete(receipt.key);
                return transfer && !transfer.claim.keep
                  ? new ProjectRoomError({ ...error, message: error.message, deliveryFailed: true })
                  : error;
              }),
            );
          return {
            delivery: result.status === "queued" ? "queued" : "started",
            runId: result.runId,
          };
        }
        if (input.directorThreadId || input.seat.role === "lead") yield* checkTarget;
        yield* dispatch;
        if (!reserve()) return yield* unknown();
        const remoteResult = yield* mcp
          .call({
            environmentId: input.seat.environmentId,
            expectedPairingId: resolved.pairingId,
            tool: "t3_thread_send",
            arguments: {
              threadId: input.seat.threadId,
              message: input.text,
              mode: input.mode,
              ...(input.freshContext === true ? { freshContext: true } : {}),
              ...(input.clientRequestId === undefined
                ? {}
                : { clientRequestId: input.clientRequestId }),
            },
            limits: peerCallLimits(input.seat),
            success: OrchestratorMcpThreadSendResult,
          })
          .pipe(
            Effect.mapError((cause) =>
              peerRefused(cause.code)
                ? refusal(cause.message)
                : toOrchestrationError(
                    `Failed to deliver message to remote seat @${input.seat.handle}`,
                    cause,
                  ),
            ),
          );
        return { delivery: remoteResult.delivery, runId: remoteResult.runId };
      }

      if (input.attachments?.length) yield* checkTarget;
      // Recheck the lead after asynchronous mode, workspace and lock-holder reads.
      const verifyDirector =
        input.directorThreadId || input.seat.role === "lead" ? checkTarget : Effect.void;
      const commandId = (input.clientRequestId ?? (yield* nextId("cmd"))) as CommandId;
      const messageId = (input.owner?.messageId ??
        (input.clientRequestId !== undefined
          ? `${input.clientRequestId}:msg`
          : yield* nextId("msg"))) as MessageId;

      if (input.seat.workspaceMode === "read_only") {
        const checkRecords = yield* threads
          .getThreadRecords(input.seat.threadId, [])
          .pipe(Effect.orElseSucceed(() => null));
        if (
          checkRecords !== null &&
          (checkRecords.thread.runtimeMode !== "approval-required" ||
            checkRecords.thread.interactionMode !== "plan")
        ) {
          const reason = `Read-only seat @${input.seat.handle} drifted to runtimeMode="${checkRecords.thread.runtimeMode}" / interactionMode="${checkRecords.thread.interactionMode}" (expected approval-required + plan).`;
          yield* store
            .updateRoom({
              roomId: input.seat.roomId,
              lastBlockReason: reason,
              now: yield* nowIso,
            })
            .pipe(Effect.ignore);
          return yield* new ProjectRoomError({
            code: "policy_blocked",
            ...(input.transfer ? { attachmentFailure: "permission" as const } : {}),
            message: reason,
          });
        }
      }

      let localWorkspacePath: string | null = null;
      let acquiredWriteLock = false;
      if (input.seat.workspaceMode === "local") {
        const projectOpt = yield* projects
          .getById(input.seat.targetProjectId, { includeDeleted: true })
          .pipe(Effect.orElseSucceed(Option.none));
        localWorkspacePath = Option.isSome(projectOpt) ? projectOpt.value.workspaceRoot : null;
        if (input.owner && !localWorkspacePath)
          return yield* toOrchestrationError("Cannot verify workspace", input.seat.targetProjectId);
        if (localWorkspacePath !== null) {
          const workspacePath = localWorkspacePath;
          const gate = yield* writeLockSemaphore.withPermits(1)(
            Effect.gen(function* () {
              const liveHolderSeats = yield* collectLiveLocalHolderSeats(input.seat.seatId);
              yield* verifyDirector;
              const attempt = writeLocks.tryAcquire({
                environmentId: input.seat.environmentId,
                workspacePath,
                scopePath: input.seat.writeScopePath,
                roomId: input.seat.roomId,
                seatId: input.seat.seatId,
                threadId: input.seat.threadId,
                runId: null,
                nowMs: yield* Clock.currentTimeMillis,
                isHolderLive: (h) => liveHolderSeats.has(h.seatId),
              });
              if (attempt.acquired) {
                if (input.owner) unconfirmed.add(input.seat.seatId);
                return { deferred: false as const };
              }
              const waiterId = yield* nextId("wlock");
              if (input.owner) return { deferred: true as const };
              const payload: PendingWriteLockPayload = {
                directorThreadId: input.directorThreadId,
                seat: input.seat,
                text: input.text,
                mode: input.mode,
                attachments: input.attachments,
                createdBy: input.createdBy,
                creationSource: input.creationSource,
                freshContext: input.freshContext,
                commandId,
                messageId,
              };
              if (input.transfer) input.transfer.claim.keep = true;
              writeLocks.enqueueWaiter({
                id: waiterId,
                environmentId: input.seat.environmentId,
                workspacePath,
                scopePath: input.seat.writeScopePath,
                roomId: input.seat.roomId,
                seatId: input.seat.seatId,
                threadId: input.seat.threadId,
                nowMs: yield* Clock.currentTimeMillis,
                payload,
              });
              return { deferred: true as const, waiterId };
            }),
          );
          if (gate.deferred) {
            return {
              blocked: true,
              delivery: "queued" as const,
              runId: null,
            };
          }
          acquiredWriteLock = true;
        }
      }

      if (!acquiredWriteLock) yield* verifyDirector;
      if (input.transfer) input.transfer.claim.keep = true;
      const sendExit = yield* Effect.exit(
        Effect.gen(function* () {
          yield* dispatch;
          const attachments = input.attachments ?? [];
          return yield* threads
            .sendToThread({
              projectId: input.seat.targetProjectId,
              commandId,
              threadId: input.seat.threadId,
              messageId,
              text: input.text,
              attachments,
              mode: input.mode,
              ...(input.freshContext === true ? { freshContext: true } : {}),
              createdBy: input.createdBy,
              creationSource: input.creationSource,
            })
            .pipe(
              Effect.catchTags({
                ThreadManagementDurableRunProjectionError: (cause) =>
                  input.owner
                    ? Effect.succeed({ delivery: "started" as const, runId: null })
                    : Effect.fail(cause),
              }),
              Effect.mapError((cause) => {
                if (input.transfer && input.attachments?.length) {
                  const error = localAttachmentFailure(cause, input.transfer.claim);
                  if (!input.transfer.claim.keep)
                    return new ProjectRoomError({
                      ...error,
                      message: error.message,
                      deliveryFailed: true,
                    });
                }
                switch (cause._tag) {
                  case "ThreadManagementWorktreeRestoreError":
                  case "ThreadManagementThreadArchivedError":
                  case "ThreadManagementThreadNotFoundError":
                  case "ThreadManagementProviderInstanceDisabledError":
                    return refusal(cause.message);
                  default:
                    return toOrchestrationError("Thread delivery unconfirmed", cause);
                }
              }),
            );
        }),
      );
      if (Exit.isFailure(sendExit)) {
        if (acquiredWriteLock && !input.owner) {
          yield* releaseWriteLock(input.seat.seatId);
        }
        return yield* Effect.failCause(sendExit.cause);
      }
      const localResult = sendExit.value;
      const localRunId = extractLocalRunId(localResult);
      if (acquiredWriteLock && localRunId !== null) {
        writeLocks.bindRunId(input.seat.seatId, localRunId);
      }
      return {
        delivery: localResult.delivery,
        runId: localRunId,
      };
    });

    const bindRemoteSeatOnPeer = Effect.fn("RoomService.bindRemoteSeatOnPeer")(function* (input: {
      readonly room: ProjectRoom;
      readonly seat: Pick<
        ProjectRoomSeat,
        "seatId" | "environmentId" | "threadId" | "role" | "handle" | "workspaceMode"
      >;
      readonly leadHandle: string;
    }) {
      const { links, mcp } = yield* requirePeerServices();
      yield* links
        .resolve(input.seat.environmentId)
        .pipe(
          Effect.mapError((cause) =>
            toOrchestrationError(
              `Remote environment for @${input.seat.handle} is offline; cannot register seat binding`,
              cause,
            ),
          ),
        );
      yield* mcp
        .call({
          environmentId: input.seat.environmentId,
          tool: "t3_room_peer_bind",
          arguments: {
            action: "bind",
            threadId: input.seat.threadId,
            ownerEnvironmentId: localEnvironmentId,
            roomId: input.room.id,
            seatId: input.seat.seatId,
            role: input.seat.role,
            handle: input.seat.handle,
            leadHandle: input.leadHandle,
            isActive: true,
          },
          limits: peerCallLimits(input.seat),
          success: RemotePeerBindSuccess,
        })
        .pipe(
          Effect.mapError((cause) =>
            toOrchestrationError(
              `Failed to register remote seat binding for @${input.seat.handle}`,
              cause,
            ),
          ),
        );
    });

    const setRemoteSeatBindingActiveOnPeer = Effect.fn(
      "RoomService.setRemoteSeatBindingActiveOnPeer",
    )(function* (input: {
      readonly seat: Pick<
        ProjectRoomSeat,
        "environmentId" | "threadId" | "handle" | "workspaceMode"
      >;
      readonly isActive: boolean;
    }) {
      const { mcp } = yield* requirePeerServices();
      yield* mcp
        .call({
          environmentId: input.seat.environmentId,
          tool: "t3_room_peer_bind",
          arguments: {
            action: "set_active",
            threadId: input.seat.threadId,
            isActive: input.isActive,
          },
          limits: peerCallLimits(input.seat),
          success: RemotePeerBindSuccess,
        })
        .pipe(
          Effect.mapError((cause) =>
            toOrchestrationError(
              `Failed to update remote seat binding for @${input.seat.handle}`,
              cause,
            ),
          ),
        );
    });

    const unbindRemoteSeatOnPeer = Effect.fn("RoomService.unbindRemoteSeatOnPeer")(function* (
      seat: Pick<ProjectRoomSeat, "environmentId" | "threadId" | "handle" | "workspaceMode">,
    ) {
      if (Option.isNone(peerMcpOpt)) return;
      yield* peerMcpOpt.value
        .call({
          environmentId: seat.environmentId,
          tool: "t3_room_peer_bind",
          arguments: { action: "unbind", threadId: seat.threadId },
          limits: peerCallLimits(seat),
          success: RemotePeerBindSuccess,
        })
        .pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Failed to unbind remote room seat", {
              environmentId: seat.environmentId,
              threadId: seat.threadId,
              cause,
            }),
          ),
        );
    });

    const finalizeQueuedHandoffIfReady = Effect.fn("RoomService.finalizeQueuedHandoffIfReady")(
      function* (input: {
        readonly room: ProjectRoom;
        readonly seat: ProjectRoomSeat;
        readonly observedStatus: string;
        readonly activeProviderThreadId: string | null;
        readonly turnOrdinal: number | null;
      }) {
        if (input.seat.handoffInFlightGen == null) {
          return false;
        }
        const now = yield* nowIso;
        const expectedGen = input.seat.handoffInFlightGen;
        const clientRequestId = input.seat.handoffClientRequestId ?? undefined;
        const attemptId = input.seat.handoffAttemptId ?? undefined;
        const cleanMode = input.seat.pendingHandoffMode === "clean";
        const expectedMessageId =
          clientRequestId !== undefined ? `${clientRequestId}:msg` : undefined;
        if (
          input.observedStatus === "failed" ||
          input.observedStatus === "interrupted" ||
          input.observedStatus === "cancelled" ||
          input.observedStatus === "rolled_back"
        ) {
          yield* store
            .clearCleanMessage({
              seatId: input.seat.seatId,
              messageId: expectedMessageId,
              runId: input.seat.handoffRunId ?? undefined,
            })
            .pipe(Effect.ignore);
          if (clientRequestId !== undefined) {
            yield* store
              .releaseSeatHandoff({
                roomId: input.room.id,
                seatId: input.seat.seatId,
                clientRequestId,
                attemptId,
                clearPending: true,
              })
              .pipe(Effect.ignore);
          }
          yield* store
            .appendEntry({
              roomId: input.room.id,
              kind: "system",
              fromSeatId: input.seat.seatId,
              fromHandle: input.seat.handle,
              toHandles: [],
              wokenHandles: [],
              visibility: "room",
              sourceThreadId: input.seat.threadId,
              injectToDelta: false,
              text: `@${input.seat.name || input.seat.handle} 交棒未完成（${input.observedStatus}），已安全回滚预留（保持 G${expectedGen}）。`,
              now,
            })
            .pipe(Effect.ignore);
          return true;
        }
        if (input.observedStatus !== "completed") {
          return false;
        }
        const latestSeq = yield* store.getLatestSeq(input.room.id);
        const nextGen = expectedGen + 1;
        const targetUpTo =
          input.seat.handoffPendingSeq ?? Math.min(latestSeq, input.seat.lastSeenSeq);
        const safeSeq = cleanMode
          ? input.seat.lastSeenSeq
          : yield* store.computeSafeCursorSeq({
              roomId: input.room.id,
              seat: input.seat,
              deliveredSeqs: [],
              upToSeq: targetUpTo,
            });
        yield* store
          .commitSeatHandoff({
            roomId: input.room.id,
            seatId: input.seat.seatId,
            expectedGeneration: expectedGen,
            clientRequestId,
            attemptId,
            lastSeenSeq: safeSeq,
            directoryVersionSeen: input.room.directoryVersion,
            boundaryProviderThreadId: input.activeProviderThreadId,
            boundaryTurnOrdinal: input.turnOrdinal,
            // Clean handoff strictly clears the previous SeatHandoffCard so future fallbacks never drag old state.
            ...(cleanMode ? { handoffCard: null } : {}),
            entryText: `@${input.seat.name || input.seat.handle} 已${cleanMode ? "开启纯净新会话" : "轻装接棒"}（G${expectedGen} → G${nextGen}）。`,
            now,
          })
          .pipe(Effect.ignore);
        yield* store
          .clearCleanMessage({
            seatId: input.seat.seatId,
            messageId: expectedMessageId,
            runId: input.seat.handoffRunId ?? undefined,
          })
          .pipe(Effect.ignore);
        return true;
      },
    );

    const reconcileInFlightHandoffs: RoomServiceShape["reconcileInFlightHandoffs"] = Effect.fn(
      "RoomService.reconcileInFlightHandoffs",
    )(function* () {
      const inFlight = yield* store
        .listSeatsWithHandoffInFlight()
        .pipe(Effect.orElseSucceed(() => []));
      let committed = 0;
      let released = 0;
      let pending = 0;
      let unknown = 0;
      const dirtyRooms = new Set<RoomId>();

      for (const { room, seat } of inFlight) {
        const expectedGen = seat.handoffInFlightGen;
        const clientRequestId = seat.handoffClientRequestId ?? undefined;
        const attemptId = seat.handoffAttemptId ?? undefined;
        if (expectedGen == null || clientRequestId === undefined) {
          unknown += 1;
          continue;
        }

        if (seat.environmentId !== localEnvironmentId) {
          if (Option.isNone(peerMcpOpt)) {
            unknown += 1;
            continue;
          }
          const remoteStateOpt = yield* peerMcpOpt.value
            .call({
              environmentId: seat.environmentId,
              tool: "t3_room_peer_seat_state",
              arguments: {
                threadId: seat.threadId,
                limit: 10,
                ...(seat.handoffRunId != null
                  ? { trackedRunId: seat.handoffRunId }
                  : { clientRequestId }),
              },
              limits: peerCallLimits(seat),
              success: RoomPeerSeatStateResult,
            })
            .pipe(Effect.timeoutOption(Duration.millis(2_500)), Effect.orElseSucceed(Option.none));
          if (Option.isNone(remoteStateOpt) || remoteStateOpt.value.trackedRun === null) {
            // Never release a remote handoff without definitive terminal receipt.
            unknown += 1;
            continue;
          }
          const tracked = remoteStateOpt.value.trackedRun;
          if (seat.handoffRunId == null) {
            yield* store
              .markSeatHandoffQueued({
                roomId: room.id,
                seatId: seat.seatId,
                clientRequestId,
                attemptId,
                runId: tracked.runId,
              })
              .pipe(Effect.ignore);
          }
          if (tracked.status === "completed") {
            yield* finalizeQueuedHandoffIfReady({
              room,
              seat: { ...seat, handoffRunId: tracked.runId },
              observedStatus: "completed",
              activeProviderThreadId: tracked.providerThreadId,
              turnOrdinal: remoteStateOpt.value.contextUsage?.turnOrdinal ?? null,
            }).pipe(Effect.orElseSucceed(() => false));
            committed += 1;
            dirtyRooms.add(room.id);
          } else if (
            tracked.status === "failed" ||
            tracked.status === "interrupted" ||
            tracked.status === "cancelled" ||
            tracked.status === "rolled_back"
          ) {
            yield* finalizeQueuedHandoffIfReady({
              room,
              seat: { ...seat, handoffRunId: tracked.runId },
              observedStatus: tracked.status,
              activeProviderThreadId: tracked.providerThreadId,
              turnOrdinal: null,
            }).pipe(Effect.orElseSucceed(() => false));
            released += 1;
            dirtyRooms.add(room.id);
          } else {
            pending += 1;
          }
          continue;
        }

        const records = yield* threads
          .getThreadRecords(seat.threadId, ["runs", "messages", "providerThreads", "providerTurns"])
          .pipe(Effect.orElseSucceed(() => null));
        if (records === null) {
          unknown += 1;
          continue;
        }
        const expectedMessageId = `${clientRequestId}:msg`;
        const matchedMessage = Array.isArray(records.messages)
          ? records.messages.find((m) => m.id === expectedMessageId)
          : undefined;
        const matchedRun =
          seat.handoffRunId != null
            ? records.runs.find((r) => r.id === seat.handoffRunId)
            : matchedMessage?.runId != null
              ? records.runs.find((r) => r.id === matchedMessage.runId)
              : records.runs.find((r) => r.userMessageId === expectedMessageId);

        if (matchedRun === undefined) {
          // Only release when CommandReceiptStoreV2 positively confirms rejection or non-acceptance
          // for a deterministic `room_handoff:` request; legacy random IDs stay locked as unknown.
          const isDeterministicRequest = clientRequestId.startsWith("room_handoff:");
          let confirmedNotAccepted = false;
          if (
            seat.handoffRunId == null &&
            isDeterministicRequest &&
            Option.isSome(commandReceiptsOpt)
          ) {
            const receiptOpt = yield* commandReceiptsOpt.value
              .getByCommandId(clientRequestId as CommandId)
              .pipe(Effect.orElseSucceed(() => null));
            if (receiptOpt !== null) {
              if (Option.isSome(receiptOpt)) {
                confirmedNotAccepted = receiptOpt.value.status === "rejected";
              } else if (Array.isArray(records.messages) && matchedMessage === undefined) {
                confirmedNotAccepted = true;
              }
            }
          }
          if (confirmedNotAccepted) {
            const now = yield* nowIso;
            yield* store
              .clearCleanMessage({ seatId: seat.seatId, messageId: expectedMessageId })
              .pipe(Effect.ignore);
            yield* store
              .releaseSeatHandoff({
                roomId: room.id,
                seatId: seat.seatId,
                clientRequestId,
                attemptId,
                clearPending: true,
              })
              .pipe(Effect.ignore);
            yield* store
              .appendEntry({
                roomId: room.id,
                kind: "system",
                fromSeatId: seat.seatId,
                fromHandle: seat.handle,
                toHandles: [],
                wokenHandles: [],
                visibility: "room",
                sourceThreadId: seat.threadId,
                injectToDelta: false,
                text: `@${seat.name || seat.handle} 重启对账：交棒预留确认未受理，已安全释放（保持 G${expectedGen}）。`,
                now,
              })
              .pipe(Effect.ignore);
            released += 1;
            dirtyRooms.add(room.id);
          } else {
            unknown += 1;
          }
          continue;
        }

        if (matchedRun.status === "completed") {
          const activePt = resolveActiveProviderThread(records);
          const ptTurns = activePt
            ? (records.providerTurns ?? []).filter((t) => t.providerThreadId === activePt.id)
            : [];
          const maxOrd = ptTurns.reduce((max, t) => Math.max(max, t.ordinal), -1);
          yield* finalizeQueuedHandoffIfReady({
            room,
            seat: { ...seat, handoffRunId: matchedRun.id },
            observedStatus: "completed",
            activeProviderThreadId: activePt?.id ?? null,
            turnOrdinal: maxOrd >= 0 ? maxOrd : null,
          }).pipe(Effect.orElseSucceed(() => false));
          committed += 1;
          dirtyRooms.add(room.id);
        } else if (
          matchedRun.status === "failed" ||
          matchedRun.status === "interrupted" ||
          matchedRun.status === "cancelled" ||
          matchedRun.status === "rolled_back"
        ) {
          yield* finalizeQueuedHandoffIfReady({
            room,
            seat: { ...seat, handoffRunId: matchedRun.id },
            observedStatus: matchedRun.status,
            activeProviderThreadId: null,
            turnOrdinal: null,
          }).pipe(Effect.orElseSucceed(() => false));
          released += 1;
          dirtyRooms.add(room.id);
        } else {
          if (seat.handoffRunId == null) {
            yield* store
              .markSeatHandoffQueued({
                roomId: room.id,
                seatId: seat.seatId,
                clientRequestId,
                attemptId,
                runId: matchedRun.id,
              })
              .pipe(Effect.ignore);
          }
          pending += 1;
        }
      }

      for (const roomId of dirtyRooms) {
        yield* publishUpdate(roomId);
      }
      return { committed, released, pending, unknown };
    });

    const recentMilestones = new Set<string>();
    // One durable line per dispatch round and phase, including after event replay.
    const recordMilestone = Effect.fn("RoomService.recordMilestone")(function* (
      room: ProjectRoom,
      seat: ProjectRoomSeat,
      parent: ThreadId,
      round: string,
      phase: "started" | "completed" | "failed" | "stopped" | "settled",
    ) {
      const label = {
        started: "已派出子代理",
        completed: "子代理已完成阶段任务",
        failed: "子代理执行失败",
        stopped: "子代理已停止",
        settled: "本批子代理已全部结束",
      }[phase];
      const key = [room.id, seat.seatId, seat.environmentId, parent, round]
        .map((part) => part.length + "-" + part)
        .join(":");
      const id = (ROOM_MILESTONE_PREFIX + phase + ":" + key) as ProjectRoomEntry["id"];
      if (recentMilestones.has(id)) return null;
      const inserted = yield* store
        .appendEntryIfAbsent({
          id,
          roomId: room.id,
          kind: "system",
          fromHandle: "system",
          toHandles: [],
          wokenHandles: [],
          visibility: "room",
          injectToDelta: false,
          text: "@" + seat.handle + " " + label,
          now: yield* nowIso,
        })
        .pipe(Effect.orElseSucceed(() => undefined));
      if (inserted !== undefined) {
        if (recentMilestones.size >= 512) recentMilestones.clear();
        recentMilestones.add(id);
      }
      return inserted;
    });

    const childMilestone = Effect.fn("RoomService.childMilestone")(function* (
      room: ProjectRoom,
      seat: ProjectRoomSeat,
      parent: ThreadId,
      child: OrchestrationV2Subagent,
    ) {
      if (child.status === "idle") return;
      const phase = milestonePhase(child.status);
      const round = child.runId ?? child.id;
      const inserted = yield* recordMilestone(room, seat, parent, round, phase);
      if (phase !== "started" && child.runId && parent === seat.threadId) {
        const batch = yield* threads
          .getThreadRecords(parent, ["subagents"], { subagentRunIds: [child.runId] })
          .pipe(Effect.orElseSucceed(() => null));
        const jobs = batch?.subagents?.filter((job) => job.runId === child.runId) ?? [];
        if (jobs.length > 1 && jobs.every((job) => !isOrchestrationV2WorkActive(job.status))) {
          yield* recordMilestone(room, seat, parent, round, "settled");
        }
      }
      return inserted;
    });

    const syncRemoteSeat = Effect.fn("RoomService.syncRemoteSeat")(function* (
      room: ProjectRoom,
      seat: ProjectRoomSeat,
    ): Effect.fn.Return<{ readonly changed: boolean; readonly cached: CachedRemoteSeatState }> {
      const peerInfo = yield* resolveRemotePeerInfo(seat.environmentId);
      const prev = remoteSeatCache.get(seat.seatId);
      const emptyWatermark = deriveSeatContextWatermark({
        contextGeneration: seat.contextGeneration ?? 1,
        providerThreads: [],
      });

      const nowMs = yield* Clock.currentTimeMillis;
      if (peerInfo.status !== "online" || Option.isNone(peerMcpOpt)) {
        const cached: CachedRemoteSeatState = {
          syncedAtMs: nowMs,
          reachable: false,
          readFailed: peerInfo.status === "online",
          threadTitle: prev?.threadTitle,
          modelSelection: prev?.modelSelection,
          runtimeMode: prev?.runtimeMode,
          interactionMode: prev?.interactionMode,
          worktreePath: prev?.worktreePath,
          branch: prev?.branch,
          state: "paused",
          activeRunSummary: peerInfo.status === "offline" ? "远端离线" : "远端连接中",
          pendingRefs: prev?.pendingRefs ?? [],
          contextWatermark: prev?.contextWatermark ?? emptyWatermark,
          activeProviderThreadId: prev?.activeProviderThreadId ?? null,
          contextTurnOrdinal: prev?.contextTurnOrdinal ?? null,
        };
        remoteSeatCache.set(seat.seatId, cached);
        if (prev?.state !== cached.state) summaryCache.delete(room.id);
        return { changed: prev?.reachable !== false, cached };
      }

      const [remoteDetailOpt, remoteStateOpt] = yield* Effect.all([
        peerMcpOpt.value
          .call({
            environmentId: seat.environmentId,
            tool: "t3_thread_read",
            arguments: { threadId: seat.threadId, limit: 1 },
            limits: peerCallLimits(seat),
            success: OrchestratorMcpThreadReadResult,
          })
          .pipe(Effect.timeoutOption(Duration.millis(2_500)), Effect.orElseSucceed(Option.none)),
        peerMcpOpt.value
          .call({
            environmentId: seat.environmentId,
            tool: "t3_room_peer_seat_state",
            arguments: {
              threadId: seat.threadId,
              afterCompletedAt: seat.remoteLastSyncedRunAt ?? seat.createdAt,
              limit: 20,
              ...(seat.handoffRunId ? { trackedRunId: seat.handoffRunId } : {}),
            },
            limits: peerCallLimits(seat),
            success: RoomPeerSeatStateResult,
          })
          .pipe(Effect.timeoutOption(Duration.millis(2_500)), Effect.orElseSucceed(Option.none)),
      ]);

      if (Option.isNone(remoteDetailOpt) && Option.isNone(remoteStateOpt)) {
        const cached: CachedRemoteSeatState = {
          syncedAtMs: nowMs,
          reachable: true,
          readFailed: true,
          threadTitle: prev?.threadTitle,
          modelSelection: prev?.modelSelection,
          runtimeMode: prev?.runtimeMode,
          interactionMode: prev?.interactionMode,
          worktreePath: prev?.worktreePath,
          branch: prev?.branch,
          state: "paused",
          activeRunSummary: "远端读取失败",
          pendingRefs: prev?.pendingRefs ?? [],
          contextWatermark: prev?.contextWatermark ?? emptyWatermark,
          activeProviderThreadId: prev?.activeProviderThreadId ?? null,
          contextTurnOrdinal: prev?.contextTurnOrdinal ?? null,
        };
        remoteSeatCache.set(seat.seatId, cached);
        if (prev?.state !== cached.state) summaryCache.delete(room.id);
        return { changed: prev?.readFailed !== true, cached };
      }

      let changed = false;
      const now = yield* nowIso;
      const pendingRefs: ProjectRoomPendingRequestRef[] = Option.isSome(remoteStateOpt)
        ? remoteStateOpt.value.pendingRequests.map((req) => ({
            environmentId: seat.environmentId,
            threadId: seat.threadId,
            requestId: req.requestId,
            seatId: seat.seatId,
            handle: seat.handle,
            name: seat.name,
            kind: req.kind,
            title: req.title,
          }))
        : [];
      if (
        (prev?.pendingRefs.length ?? 0) !== pendingRefs.length ||
        pendingRefs.some((r, idx) => prev?.pendingRefs[idx]?.requestId !== r.requestId)
      ) {
        changed = true;
      }

      const activePtId = Option.isSome(remoteStateOpt)
        ? remoteStateOpt.value.activeProviderThreadId
        : null;
      const usage = Option.isSome(remoteStateOpt) ? remoteStateOpt.value.contextUsage : null;
      const contextWatermark =
        usage !== null
          ? deriveSeatContextWatermark({
              contextGeneration: seat.contextGeneration ?? 1,
              activeProviderThreadId: activePtId ?? usage.providerThreadId,
              boundaryProviderThreadId: seat.contextBoundaryProviderThreadId,
              boundaryTurnOrdinal: seat.contextBoundaryTurnOrdinal,
              boundaryAt: seat.contextBoundaryAt,
              providerThreads: [
                {
                  id: usage.providerThreadId,
                  status: "open",
                  contextUsage: { usedTokens: usage.usedTokens, maxTokens: usage.maxTokens },
                },
              ],
              providerTurns:
                usage.turnOrdinal !== null
                  ? [
                      {
                        providerThreadId: usage.providerThreadId,
                        ordinal: usage.turnOrdinal,
                        tokenUsage: { usedTokens: usage.usedTokens, maxTokens: usage.maxTokens },
                      },
                    ]
                  : [],
            })
          : emptyWatermark;

      if (contextWatermark.level === "warn" || contextWatermark.level === "urgent") {
        const pct = contextWatermark.ratio === null ? 0 : Math.round(contextWatermark.ratio * 100);
        const text =
          contextWatermark.level === "urgent"
            ? `@${seat.name || seat.handle} 上下文水位偏高（${pct}%，G${contextWatermark.contextGeneration}），建议尽快轻装接棒。`
            : `@${seat.name || seat.handle} 上下文水位提醒（${pct}%，G${contextWatermark.contextGeneration}），可按需轻装接棒。`;
        const inserted = yield* store
          .recordWatermarkAlertOnce({
            roomId: room.id,
            seatId: seat.seatId,
            level: contextWatermark.level,
            generation: contextWatermark.contextGeneration,
            text,
            now,
          })
          .pipe(Effect.orElseSucceed(() => null));
        if (inserted !== null) {
          changed = true;
        }
      }

      const runsToProject: ReadonlyArray<{
        readonly runId: RunId;
        readonly status: "completed" | "failed" | "interrupted";
        readonly completedAt: IsoDateTime | null;
      }> = Option.isSome(remoteStateOpt)
        ? remoteStateOpt.value.completedRuns
        : Option.isSome(remoteDetailOpt)
          ? remoteDetailOpt.value.recentRuns
              .filter(
                (
                  r,
                ): r is typeof r & {
                  readonly status: "completed" | "failed" | "interrupted";
                } =>
                  r.status === "completed" || r.status === "failed" || r.status === "interrupted",
              )
              .map((r) => ({
                runId: r.runId,
                status: r.status,
                completedAt: r.completedAt ?? null,
              }))
          : [];

      const joinedMs = Date.parse(seat.createdAt);
      if (Option.isSome(remoteStateOpt)) {
        for (const { runId, phase } of remoteStateOpt.value.milestones ?? []) {
          if (yield* recordMilestone(room, seat, seat.threadId, runId, phase)) changed = true;
        }
      }
      let newestSyncedAt = seat.remoteLastSyncedRunAt ?? null;
      for (const run of runsToProject) {
        const completedMs = run.completedAt ? Date.parse(String(run.completedAt)) : NaN;
        if (Number.isFinite(completedMs) && Number.isFinite(joinedMs) && completedMs < joinedMs) {
          continue;
        }
        const inserted = yield* store
          .appendTurnSummaryOnce({
            roomId: room.id,
            fromSeatId: seat.seatId,
            fromHandle: seat.handle,
            toHandles: [],
            wokenHandles: [],
            visibility: "room",
            sourceEnvironmentId: seat.environmentId,
            sourceThreadId: seat.threadId,
            sourceRunId: run.runId,
            runStatus: run.status,
            text:
              run.status === "failed"
                ? "本轮失败（远端席位）"
                : run.status === "interrupted"
                  ? "本轮已中断（远端席位）"
                  : "本轮完成（远端席位，点开查看详情）",
            now,
          })
          .pipe(Effect.orElseSucceed(() => null));
        if (inserted !== null) {
          changed = true;
        }
        if (
          run.completedAt !== null &&
          (newestSyncedAt === null || run.completedAt > newestSyncedAt)
        ) {
          newestSyncedAt = run.completedAt;
        }
      }
      if (newestSyncedAt !== null && newestSyncedAt !== seat.remoteLastSyncedRunAt) {
        yield* store
          .setSeatRemoteSyncCursor({
            roomId: room.id,
            seatId: seat.seatId,
            syncedAt: newestSyncedAt,
          })
          .pipe(Effect.ignore);
      }

      if (
        seat.role !== "lead" &&
        room.pausedAt == null &&
        room.archivedAt === null &&
        room.wakePolicy === "assisted"
      ) {
        for (const run of runsToProject) {
          const completedMs = run.completedAt ? Date.parse(String(run.completedAt)) : NaN;
          if (Number.isFinite(completedMs) && Number.isFinite(joinedMs) && completedMs < joinedMs) {
            continue;
          }
          const summaryText =
            run.status === "failed"
              ? "本轮失败（远端席位）"
              : run.status === "interrupted"
                ? "本轮已中断（远端席位）"
                : "本轮完成（远端席位，点开查看详情）";
          const sent = yield* settleFallbackForRun({
            room,
            seat,
            runId: run.runId,
            runStatus: run.status,
            summaryText,
            now,
          });
          if (sent) {
            changed = true;
          }
        }
      }

      if (Option.isSome(remoteStateOpt) && remoteStateOpt.value.trackedRun !== null) {
        const finalized = yield* finalizeQueuedHandoffIfReady({
          room,
          seat,
          observedStatus: remoteStateOpt.value.trackedRun.status,
          activeProviderThreadId: remoteStateOpt.value.trackedRun.providerThreadId,
          turnOrdinal: usage?.turnOrdinal ?? null,
        }).pipe(Effect.orElseSucceed(() => false));
        if (finalized) {
          changed = true;
        }
      }

      const detailResult = Option.getOrUndefined(remoteDetailOpt);
      const peer = Option.getOrUndefined(remoteStateOpt);
      const activity = peer?.activity
        ? {
            ...peer.activity,
            activeSubagents: peer.activity.activeSubagents?.map((child) => ({
              ...child,
              isRemote: child.environmentId !== localEnvironmentId,
            })),
          }
        : legacyRemoteActivity(detailResult, seat.environmentId);
      const { state, activeRunSummary } = resolveSeatActivity(
        seat.role,
        peer?.runStatus ?? detailResult?.thread.status,
        activity,
        pendingRefs[0]?.title,
      );
      if (
        prev?.state !== state ||
        prev.readFailed ||
        !prev.reachable ||
        !Equal.equals(prev.activity, activity)
      )
        changed = true;
      let threadTitle = prev?.threadTitle;
      let modelSelection = prev?.modelSelection;
      let runtimeMode = prev?.runtimeMode;
      let interactionMode = prev?.interactionMode;
      let worktreePath = prev?.worktreePath;
      let branch = prev?.branch;

      if (Option.isSome(remoteDetailOpt)) {
        const detail = remoteDetailOpt.value.thread;
        threadTitle = detail.title;
        modelSelection = { instanceId: detail.providerInstanceId, model: detail.model };
        runtimeMode = detail.runtimeMode;
        interactionMode = detail.interactionMode;
        worktreePath = detail.worktreePath;
        branch = detail.branch;
      }

      const cached: CachedRemoteSeatState = {
        syncedAtMs: nowMs,
        reachable: true,
        readFailed: false,
        threadTitle,
        modelSelection,
        runtimeMode,
        interactionMode,
        worktreePath,
        branch,
        activity,
        state,
        activeRunSummary,
        pendingRefs,
        contextWatermark,
        activeProviderThreadId: activePtId,
        contextTurnOrdinal: usage?.turnOrdinal ?? null,
      };
      remoteSeatCache.set(seat.seatId, cached);
      if (changed) summaryCache.delete(room.id);
      return { changed, cached };
    });

    const resolveRemotePeerInfo = Effect.fn("RoomService.resolveRemotePeerInfo")(function* (
      environmentId: EnvironmentId,
    ): Effect.fn.Return<{ readonly label: string; readonly status: RoomEnvironmentStatus }> {
      if (Option.isNone(peerLinksOpt)) {
        return { label: String(environmentId).slice(0, 12), status: "offline" };
      }
      const links = peerLinksOpt.value;
      const storedOpt = yield* links.get(environmentId).pipe(Effect.orElseSucceed(Option.none));
      if (Option.isNone(storedOpt)) {
        return { label: String(environmentId).slice(0, 12), status: "offline" };
      }
      const stored = storedOpt.value;
      const resolved = yield* links
        .resolve(environmentId)
        .pipe(Effect.timeoutOption(Duration.millis(1_500)), Effect.orElseSucceed(Option.none));
      if (Option.isNone(resolved)) {
        return { label: stored.label, status: stored.lastError ? "offline" : "connecting" };
      }
      return { label: resolved.value.link.label, status: "online" };
    });

    const updates = makeRoomUpdates();
    const lastNotifyByRoom = new Map<RoomId, number>();
    const flushTimersByRoom = new Map<RoomId, Fiber.Fiber<void, never>>();
    let observerFiber: Fiber.Fiber<void, never> | null = null;
    let observerStarting = false;

    const cancelFlushTimer = (roomId: RoomId) => {
      const existing = flushTimersByRoom.get(roomId);
      if (existing !== undefined) {
        flushTimersByRoom.delete(roomId);
        return Fiber.interrupt(existing).pipe(Effect.ignore);
      }
      return Effect.void;
    };

    yield* Effect.addFinalizer(() =>
      Effect.gen(function* () {
        const fibers = [...flushTimersByRoom.values()];
        flushTimersByRoom.clear();
        for (const fiber of fibers) {
          yield* Fiber.interrupt(fiber).pipe(Effect.ignore);
        }
        if (observerFiber !== null) {
          const active = observerFiber;
          observerFiber = null;
          yield* Fiber.interrupt(active).pipe(Effect.ignore);
        }
      }),
    );

    const nextId = (prefix: string) =>
      random.uuidV4().pipe(
        Effect.orDie,
        Effect.map((uuid) => `${prefix}_${uuid}`),
      );

    const publishUpdate = Effect.fn("RoomService.publishUpdate")(function* (roomId: RoomId) {
      summaryCache.delete(roomId);
      const nowMs = yield* Clock.currentTimeMillis;
      lastNotifyByRoom.set(roomId, nowMs);
      yield* cancelFlushTimer(roomId);
      updates.publish(roomId);
    });

    // Throttles noisy progress events while guaranteeing a trailing flush for the final state.
    const scheduleThrottledUpdate = Effect.fn("RoomService.scheduleThrottledUpdate")(function* (
      roomId: RoomId,
    ) {
      const nowMs = yield* Clock.currentTimeMillis;
      const lastMs = lastNotifyByRoom.get(roomId) ?? 0;
      const elapsed = nowMs - lastMs;
      if (elapsed >= 400) {
        yield* publishUpdate(roomId);
        return;
      }
      if (flushTimersByRoom.has(roomId)) {
        return;
      }
      const delayMs = Math.max(10, 400 - elapsed);
      const timerFiber = yield* Effect.sleep(Duration.millis(delayMs)).pipe(
        Effect.andThen(
          Effect.suspend(() => {
            flushTimersByRoom.delete(roomId);
            return publishUpdate(roomId);
          }),
        ),
        Effect.forkIn(serviceScope),
      );
      flushTimersByRoom.set(roomId, timerFiber);
    });

    const resolveProjectTitle = (projectId: ProjectRoom["projectId"]) =>
      projects.getById(projectId, { includeDeleted: true }).pipe(
        Effect.map((opt) => Option.getOrUndefined(opt)?.title ?? String(projectId)),
        Effect.orElseSucceed(() => String(projectId)),
      );

    const inheritedActivity = Effect.fn("RoomService.inheritedActivity")(function* (
      seat: ProjectRoomSeat,
    ) {
      const inherited: OrchestrationV2Subagent[] = [];
      if (seat.role !== "lead" || Option.isNone(taskboard)) return inherited;
      for (const parent of yield* store.directorSources(localEnvironmentId, seat.threadId)) {
        const records = yield* threads
          .getThreadRecords(parent, ["subagents"], {
            subagentStatuses: seatStatusFilter.subagentStatuses,
          })
          .pipe(Effect.orElseSucceed(() => null));
        if (!records || records.thread.deletedAt != null) continue;
        for (const child of records.subagents ?? []) {
          const id = child.taskboardTaskId;
          if (
            child.origin !== "app_owned" ||
            !child.remoteChild ||
            child.result != null ||
            child.taskboardEnvironmentId !== localEnvironmentId ||
            id === undefined
          )
            continue;
          if (
            (yield* store.directorSources(localEnvironmentId, seat.threadId, id)).includes(
              parent,
            ) &&
            (yield* claimedCard(seat, id))
          )
            inherited.push(child);
        }
      }
      return inherited;
    });

    const localSeatStatus = Effect.fn("RoomService.localSeatStatus")(function* (
      room: ProjectRoom,
      seat: ProjectRoomSeat,
    ) {
      const records = yield* readActivityRecords(threads, seat.threadId);
      const pendingRefs: ProjectRoomPendingRequestRef[] = [];
      let contextWatermark = deriveSeatContextWatermark({
        contextGeneration: seat.contextGeneration ?? 1,
        providerThreads: [],
      });

      if (records !== null) {
        const prelimWatermark = deriveSeatContextWatermark({
          contextGeneration: seat.contextGeneration ?? 1,
          activeProviderThreadId: records.thread.activeProviderThreadId ?? null,
          boundaryProviderThreadId: seat.contextBoundaryProviderThreadId,
          boundaryTurnOrdinal: seat.contextBoundaryTurnOrdinal,
          boundaryAt: seat.contextBoundaryAt,
          providerThreads: records.providerThreads,
          providerTurns: records.providerTurns ?? [],
        });
        const nowMs = yield* Clock.currentTimeMillis;
        const policyThresholds = evaluateSeatContextLifecycle({
          roomPolicy: room.contextPolicy,
          seatPolicy: seat.contextPolicy,
          usedTokens: prelimWatermark.usedTokens,
          modelMaxTokens: prelimWatermark.maxTokens,
          lastActiveAt: seat.lastActiveAt,
          nowMs,
        });
        contextWatermark = deriveSeatContextWatermark({
          contextGeneration: seat.contextGeneration ?? 1,
          warnLimitTokens: policyThresholds.warnLimitTokens,
          hardLimitTokens: policyThresholds.hardLimitTokens,
          activeProviderThreadId: records.thread.activeProviderThreadId ?? null,
          boundaryProviderThreadId: seat.contextBoundaryProviderThreadId,
          boundaryTurnOrdinal: seat.contextBoundaryTurnOrdinal,
          boundaryAt: seat.contextBoundaryAt,
          providerThreads: records.providerThreads,
          providerTurns: records.providerTurns ?? [],
        });

        for (const req of records.runtimeRequests) {
          if (!isOwnerRequest(req)) continue;
          pendingRefs.push({
            environmentId: seat.environmentId,
            threadId: seat.threadId,
            requestId: req.id,
            seatId: seat.seatId,
            handle: seat.handle,
            name: seat.name,
            kind: req.kind === "user_input" ? "user_input" : "approval",
            title: requestTitle(req),
          });
        }
      }
      const projected = records
        ? yield* projectActivity(
            threads,
            records,
            localEnvironmentId,
            yield* inheritedActivity(seat),
          )
        : null;
      const activity = resolveSeatActivity(
        seat.role,
        projected?.status,
        projected?.activity ?? {},
        pendingRefs[0]?.title,
      );
      return { thread: records?.thread, pendingRefs, contextWatermark, activity };
    });

    const buildSeatView = Effect.fn("RoomService.buildSeatView")(function* (
      room: ProjectRoom,
      seat: ProjectRoomSeat,
      latestTurnSummary: ProjectRoomEntry | undefined,
    ) {
      const isRemote = seat.environmentId !== localEnvironmentId;
      if (isRemote) {
        const [peerInfo, unreadCount, synced] = yield* Effect.all([
          resolveRemotePeerInfo(seat.environmentId),
          store.countUnreadForSeat({ roomId: room.id, seat }),
          syncRemoteSeat(room, seat),
        ]);
        if (synced.changed) yield* scheduleThrottledUpdate(room.id);
        const cached = synced.cached;
        const environmentStatus: RoomEnvironmentStatus =
          peerInfo.status === "offline"
            ? "offline"
            : cached.readFailed
              ? "connecting"
              : peerInfo.status;
        return {
          view: {
            ...seat,
            threadTitle: cached.threadTitle ?? (seat.name || `@${seat.handle}`),
            projectTitle: String(seat.targetProjectId),
            modelSelection: cached.modelSelection ?? null,
            runtimeMode:
              cached.runtimeMode ??
              (seat.workspaceMode === "read_only" ? "approval-required" : "full-access"),
            interactionMode:
              cached.interactionMode ?? (seat.workspaceMode === "read_only" ? "plan" : "default"),
            ...cached.activity,
            state: cached.state,
            activeRunSummary: cached.activeRunSummary,
            unreadCount,
            worktreePath: cached.worktreePath ?? null,
            branch: cached.branch ?? null,
            latestTurnSummary: latestTurnSummary?.text ?? null,
            pendingRequestCount: cached.pendingRefs.length,
            contextWatermark: cached.contextWatermark,
            isRemote: true,
            environmentLabel: peerInfo.label,
            environmentStatus,
          } satisfies ProjectRoomSeatView,
          pendingRefs: [...cached.pendingRefs],
        };
      }

      const [{ thread, pendingRefs, contextWatermark, activity }, projectTitle, unreadCount] =
        yield* Effect.all([
          localSeatStatus(room, seat),
          resolveProjectTitle(seat.targetProjectId),
          store.countUnreadForSeat({ roomId: room.id, seat }),
        ]);
      return {
        view: {
          ...seat,
          threadTitle: thread?.title ?? (seat.name || `@${seat.handle}`),
          projectTitle,
          modelSelection: thread?.modelSelection ?? null,
          runtimeMode: thread?.runtimeMode,
          interactionMode: thread?.interactionMode,
          ...activity,
          unreadCount,
          worktreePath: thread?.worktreePath ?? null,
          branch: thread?.branch ?? null,
          latestTurnSummary: latestTurnSummary?.text ?? null,
          pendingRequestCount: pendingRefs.length,
          contextWatermark,
          isRemote: false,
          environmentStatus: "online",
        } satisfies ProjectRoomSeatView,
        pendingRefs,
      };
    });

    const buildSnapshot = Effect.fn("RoomService.buildSnapshot")(function* (
      roomId: RoomId,
      options?: {
        readonly afterSeq?: number | undefined;
        readonly beforeSeq?: number | undefined;
        readonly limit?: number | undefined;
      },
    ) {
      const room = yield* store.getRoom(roomId);
      if (room === null) {
        return yield* new ProjectRoomError({
          code: "not_found",
          message: `Project room ${roomId} not found.`,
        });
      }
      const rawSeatsInitial = yield* store.listSeats(roomId);
      const seatViews: ProjectRoomSeatView[] = [];
      const pendingRequests: ProjectRoomPendingRequestRef[] = [];
      const preLatestSummaries = yield* store.getLatestTurnSummaryBySeat(roomId);
      for (const seat of rawSeatsInitial) {
        const built = yield* buildSeatView(room, seat, preLatestSummaries.get(seat.threadId));
        seatViews.push(built.view);
        pendingRequests.push(...built.pendingRefs);
      }
      // Read entries/cursors AFTER remote sync so newly persisted summaries & watermarks are returned immediately.
      const [entries, latestSeq, ownerUnread] = yield* Effect.all([
        store.listEntries({
          roomId,
          afterSeq: options?.afterSeq ?? 0,
          beforeSeq: options?.beforeSeq,
          limit: options?.limit ?? 100,
          latest: options?.afterSeq === undefined,
        }),
        store.getLatestSeq(roomId),
        store.ownerUnreadWindow({ roomId, ownerLastReadSeq: room.ownerLastReadSeq }),
      ]);
      const seats = seatViews;

      const leadView = seats.find((s) => s.seatId === room.leadSeatId);
      return {
        room,
        seats,
        entries: [...entries],
        pendingRequests,
        latestSeq,
        ...ownerUnread,
        leadUnreadCount: leadView?.unreadCount ?? 0,
      };
    });

    const buildSummary = Effect.fn("RoomService.buildSummary")(function* (
      room: ProjectRoom,
      snapshot?: ProjectRoomSnapshot,
    ) {
      const cached = summaryCache.get(room.id);
      if (!snapshot && cached !== undefined && cached.room.updatedAt === room.updatedAt) {
        return cached;
      }
      const [seats, latestSeq, { ownerUnreadCount }] = snapshot
        ? ([snapshot.seats, snapshot.latestSeq, snapshot] as const)
        : yield* Effect.all([
            store.listSeats(room.id),
            store.getLatestSeq(room.id),
            store.ownerUnreadWindow({ roomId: room.id, ownerLastReadSeq: room.ownerLastReadSeq }),
          ]);
      let workingCount = 0;
      let attentionCount = 0;
      const seatSummaries: ProjectRoomSeatSummary[] = [];
      let activeSubagentCount = 0;
      let waitingOnChildrenCount = 0;
      for (const seat of seats) {
        const view = "state" in seat ? seat : undefined;
        const local =
          !view && seat.environmentId === localEnvironmentId
            ? yield* localSeatStatus(room, seat)
            : null;
        const remote =
          seat.environmentId === localEnvironmentId ? undefined : remoteSeatCache.get(seat.seatId);
        const activity = view ?? local?.activity ?? remote?.activity;
        const state = view?.state ?? local?.activity.state ?? remote?.state ?? "idle";
        const wm = view?.contextWatermark ?? local?.contextWatermark ?? remote?.contextWatermark;
        const count = activity?.activeSubagentCount ?? 0;
        const waitingOnChildren = activity?.waitingOnChildren ?? false;
        activeSubagentCount += count;
        if (waitingOnChildren) waitingOnChildrenCount++;
        if (state === "waiting_owner" || state === "error" || remote?.pendingRefs.length)
          attentionCount++;
        if (state === "working" || state === "cooking" || count > 0 || waitingOnChildren)
          workingCount++;
        seatSummaries.push({
          seatId: seat.seatId,
          handle: seat.handle,
          name: seat.name,
          role: seat.role,
          workspaceMode: seat.workspaceMode,
          state,
          activeSubagentCount: count,
          waitingOnChildren,
          contextGeneration: wm?.contextGeneration ?? seat.contextGeneration ?? 1,
          contextRatio: wm?.ratio ?? null,
          contextLevel: wm?.level ?? "ok",
          contextUsageUnknown: wm?.usedTokens == null,
        });
      }
      const summary: ProjectRoomSummary = {
        room,
        seatCount: seats.length,
        workingCount,
        activeSubagentCount,
        waitingOnChildrenCount,
        attentionCount,
        ownerUnreadCount,
        latestSeq,
        leadThreadId: room.leadThreadId,
        seatThreadIds: seats.map((s) => s.threadId),
        seatThreadRefs: seats.map((s) => ({
          environmentId: s.environmentId,
          threadId: s.threadId,
        })),
        seatSummaries,
      };
      summaryCache.set(room.id, summary);
      return summary;
    });

    const listRooms = Effect.fn("RoomService.listRooms")(function* (
      input: ProjectRoomListInput,
      detail?: ProjectRoomSnapshot | null,
    ) {
      const rooms = yield* store.listRooms({
        projectId: input.projectId,
        includeArchived: input.includeArchived,
      });
      const summaries = yield* Effect.forEach(rooms, (room) =>
        buildSummary(
          room,
          detail?.room.id === room.id &&
            detail.room.directoryVersion === room.directoryVersion &&
            detail.room.updatedAt === room.updatedAt
            ? detail
            : undefined,
        ),
      );
      return { rooms: summaries };
    });

    const getRoom: RoomServiceShape["getRoom"] = (input) =>
      buildSnapshot(input.roomId, {
        afterSeq: input.afterSeq,
        beforeSeq: input.beforeSeq,
        limit: input.limit,
      });

    const findForThread: RoomServiceShape["findForThread"] = Effect.fn("RoomService.findForThread")(
      function* (input) {
        const active = yield* store.findActiveSeatByThread(input.threadId, localEnvironmentId);
        if (active !== null) {
          return { room: yield* buildSummary(active.room), archivedRoom: null };
        }
        const archived = yield* store.findSeatByThread(input.threadId, {
          includeArchived: true,
          environmentId: localEnvironmentId,
        });
        if (archived !== null && archived.room.archivedAt !== null) {
          return { room: null, archivedRoom: yield* buildSummary(archived.room) };
        }
        return { room: null, archivedRoom: null };
      },
    );

    const ensureTopLevelThread = Effect.fn("RoomService.ensureTopLevelThread")(function* (
      threadId: ThreadId,
    ) {
      const records = yield* threads
        .getThreadRecords(threadId, [])
        .pipe(
          Effect.mapError((cause) =>
            toOrchestrationError(`Thread ${threadId} could not be loaded`, cause),
          ),
        );
      if (records.thread.deletedAt !== null) {
        return yield* new ProjectRoomError({
          code: "not_found",
          message: `Thread ${threadId} has been deleted.`,
        });
      }
      if (isDelegatedAppThread(records.thread)) {
        return yield* new ProjectRoomError({
          code: "policy_blocked",
          message:
            "Project room seats must be ordinary top-level threads, not delegated child tasks.",
        });
      }
      return records.thread;
    });

    const createSeatTopLevelThread = Effect.fn("RoomService.createSeatTopLevelThread")(
      function* (input: {
        readonly leadThreadId: ThreadId;
        readonly handle: RoomHandle;
        readonly displayName: string;
        readonly targetProjectId: ProjectRoom["projectId"];
        readonly workspaceMode: RoomWorkspaceMode;
        readonly modelSelection: ModelSelection;
        readonly initialPrompt?: string | undefined;
      }) {
        const leadThread = yield* ensureTopLevelThread(input.leadThreadId);
        const projectOpt = yield* projects
          .getById(input.targetProjectId)
          .pipe(
            Effect.mapError((cause) =>
              toOrchestrationError(
                `Target project ${input.targetProjectId} could not be loaded`,
                cause,
              ),
            ),
          );
        if (Option.isNone(projectOpt)) {
          return yield* new ProjectRoomError({
            code: "not_found",
            message: `Target project ${input.targetProjectId} not found.`,
          });
        }
        const targetProject = projectOpt.value;

        let workspaceStrategy: ThreadLaunchWorkspaceStrategy;
        if (input.workspaceMode === "worktree") {
          const defaultBranch = yield* resolveTaskDefaultBranch(
            git,
            targetProject.workspaceRoot,
          ).pipe(
            Effect.mapError((cause) =>
              toOrchestrationError(
                `Could not resolve default branch for worktree in ${targetProject.title}`,
                cause,
              ),
            ),
          );
          if (defaultBranch === null) {
            return yield* new ProjectRoomError({
              code: "invalid_input",
              message: `Project "${targetProject.title}" has no unique default branch to create a worktree from. Use read_only mode or configure a default branch.`,
            });
          }
          workspaceStrategy = {
            type: "worktree",
            baseRef: defaultBranch.remoteName
              ? `${defaultBranch.remoteName}/${defaultBranch.branch}`
              : defaultBranch.branch,
            startFromOrigin: defaultBranch.remoteName !== null,
          };
        } else if (input.workspaceMode === "local") {
          // `local` ALWAYS binds directly to the target project root; NEVER inherit the lead's worktree.
          workspaceStrategy = { type: "root" };
        } else if (targetProject.id === leadThread.projectId && leadThread.worktreePath !== null) {
          workspaceStrategy = {
            type: "existing_worktree",
            worktreePath: leadThread.worktreePath,
            ...(leadThread.branch === null ? {} : { branch: leadThread.branch }),
          };
        } else {
          workspaceStrategy = { type: "root" };
        }

        const commandId = (yield* nextId("cmd")) as CommandId;
        const threadId = (yield* nextId("room_seat")) as ThreadId;
        const messageId = (yield* nextId("msg")) as MessageId;

        // Launches an ordinary top-level thread (no delegatedFrom) so completionWake never interrupts the lead.
        const launched = yield* threadLaunch
          .launch({
            commandId,
            threadId,
            projectId: targetProject.id,
            title: `@${input.displayName} · ${targetProject.title}`,
            titleRenamed: true,
            modelSelection: input.modelSelection,
            // Read-only seats force approval-required + plan; local seats explicitly grant full-access + default.
            runtimeMode:
              input.workspaceMode === "read_only"
                ? "approval-required"
                : input.workspaceMode === "local"
                  ? "full-access"
                  : leadThread.runtimeMode,
            interactionMode:
              input.workspaceMode === "read_only"
                ? "plan"
                : input.workspaceMode === "local"
                  ? "default"
                  : leadThread.interactionMode,
            workspaceStrategy,
            ...(input.initialPrompt === undefined
              ? {}
              : {
                  initialMessage: {
                    messageId,
                    text: input.initialPrompt,
                    attachments: [],
                  },
                }),
            createdBy: "user",
            creationSource: "web",
          })
          .pipe(
            Effect.mapError((cause) =>
              toOrchestrationError(`Failed to create seat thread for @${input.handle}`, cause),
            ),
          );

        return launched.threadId;
      },
    );

    const createRoom: RoomServiceShape["createRoom"] = Effect.fn("RoomService.createRoom")(
      function* (input) {
        const existing = yield* store.findActiveSeatByThread(input.threadId, localEnvironmentId);
        if (existing !== null) {
          return yield* buildSnapshot(existing.room.id);
        }
        const leadThread = yield* ensureTopLevelThread(input.threadId);
        const environmentId = yield* envIdentity.getEnvironmentId;
        const now = yield* nowIso;
        const joinedEventSequence = yield* eventSink
          .latestSequence()
          .pipe(Effect.orElseSucceed(() => 0));
        const leadHandle = input.leadHandle ?? ("lead" as RoomHandle);
        const leadName = input.leadName?.trim() || leadHandle;
        const isAutoProduction = input.preset === "auto_production";
        const wakePolicy =
          input.wakePolicy ??
          (isAutoProduction ? ROOM_AUTO_PRODUCTION_PRESET.wakePolicy : "bench_only");
        const hopBudget =
          input.hopBudgetPerHumanTurn ??
          (isAutoProduction
            ? ROOM_AUTO_PRODUCTION_PRESET.hopBudgetPerHumanTurn
            : wakePolicy === "human_only"
              ? 0
              : 2);
        const whiteboard = input.whiteboard ?? "";
        if (whiteboard.length > ROOM_WHITEBOARD_MAX_CHARS) {
          return yield* new ProjectRoomError({
            code: "invalid_input",
            message: `Whiteboard exceeds maximum length of ${ROOM_WHITEBOARD_MAX_CHARS} characters.`,
          });
        }
        const title = input.title ?? `${leadThread.title} · Room`;

        const { room } = yield* store.createRoomWithLead({
          projectId: leadThread.projectId,
          title,
          whiteboard,
          rules: input.rules ?? DEFAULT_ROOM_RULES,
          wakePolicy,
          hopBudgetPerHumanTurn: hopBudget,
          ...(input.contextPolicy === undefined ? {} : { contextPolicy: input.contextPolicy }),
          leadSeat: {
            handle: leadHandle,
            name: leadName,
            responsibility: input.responsibility ?? "Room lead owning the main session.",
            environmentId,
            threadId: leadThread.id,
            workspaceMode: leadThread.worktreePath !== null ? "worktree" : "local",
            letCook: true,
            joinedEventSequence,
          },
          now,
        });

        yield* store.appendEntry({
          roomId: room.id,
          kind: "system",
          fromHandle: "system",
          toHandles: [],
          wokenHandles: [],
          visibility: "room",
          text: `项目群已建立，群主 @${leadHandle}（默认保护不打断）。`,
          now,
        });

        yield* publishUpdate(room.id);
        return yield* buildSnapshot(room.id);
      },
    );

    const addSeat: RoomServiceShape["addSeat"] = Effect.fn("RoomService.addSeat")(
      function* (input) {
        const room = yield* store.getRoom(input.roomId);
        if (room === null) {
          return yield* new ProjectRoomError({
            code: "not_found",
            message: `Project room ${input.roomId} not found.`,
          });
        }
        if (room.archivedAt !== null) {
          return yield* new ProjectRoomError({
            code: "policy_blocked",
            message: "Cannot add seats to an archived room. Restore the room first.",
          });
        }
        if (input.actor === "agent" && room.pausedAt != null && input.initialPrompt !== undefined) {
          return yield* new ProjectRoomError({
            code: "policy_blocked",
            message: "Room is paused; cannot add a seat with an initialPrompt until resumed.",
          });
        }

        const seats = yield* store.listSeats(room.id);
        const handle = normalizeRoomHandle(input.handle);
        if (seats.some((s) => s.handle.toLowerCase() === handle.toLowerCase())) {
          return yield* new ProjectRoomError({
            code: "conflict",
            message: `Seat handle @${handle} already exists in this room.`,
          });
        }

        const displayName = input.name?.trim() || handle;
        const targetProjectId = input.targetProjectId ?? room.projectId;
        const workspaceMode: RoomWorkspaceMode = input.workspaceMode ?? "read_only";
        const environmentId = input.environmentId ?? localEnvironmentId;
        const isRemote = environmentId !== localEnvironmentId;
        const now = yield* nowIso;

        let threadId: ThreadId;
        let actualProjectId = targetProjectId;
        let initialPromptSentOnCreate = false;
        if (isRemote) {
          const { links, mcp } = yield* requirePeerServices();
          yield* links
            .resolve(environmentId)
            .pipe(
              Effect.mapError((cause) =>
                toOrchestrationError("Remote environment is offline or unreachable", cause),
              ),
            );
          const limits: PeerMcpClient.PeerCallLimits = {
            runtimeMode: workspaceMode === "read_only" ? "approval-required" : "full-access",
            interactionMode: workspaceMode === "read_only" ? "plan" : "default",
          };
          if (input.threadId !== undefined) {
            const remoteRead = yield* mcp
              .call({
                environmentId,
                tool: "t3_thread_read",
                arguments: { threadId: input.threadId, limit: 1 },
                limits,
                success: OrchestratorMcpThreadReadResult,
              })
              .pipe(
                Effect.mapError((cause) =>
                  toOrchestrationError(`Failed to inspect remote thread ${input.threadId}`, cause),
                ),
              );
            if (
              remoteRead.thread.parentThreadId !== null ||
              remoteRead.thread.relationshipToParent === "subagent"
            ) {
              return yield* new ProjectRoomError({
                code: "policy_blocked",
                message: "Room seats must be ordinary top-level threads, not delegated subagents.",
              });
            }
            if (
              workspaceMode === "read_only" &&
              (remoteRead.thread.runtimeMode !== "approval-required" ||
                remoteRead.thread.interactionMode !== "plan")
            ) {
              return yield* new ProjectRoomError({
                code: "policy_blocked",
                message: `Remote thread ${input.threadId} must use runtimeMode "approval-required" and interactionMode "plan" for a read_only seat.`,
              });
            }
            if (workspaceMode === "local" && remoteRead.thread.worktreePath !== null) {
              return yield* new ProjectRoomError({
                code: "policy_blocked",
                message: `Remote thread ${input.threadId} is bound to a worktree (${remoteRead.thread.worktreePath}) and cannot be attached as local mode.`,
              });
            }
            if (workspaceMode === "worktree" && remoteRead.thread.worktreePath === null) {
              return yield* new ProjectRoomError({
                code: "policy_blocked",
                message: `Remote thread ${input.threadId} is on the project root and cannot be attached as worktree mode.`,
              });
            }
            const alreadyInRoom = yield* store.findActiveSeatByThread(
              remoteRead.thread.threadId,
              environmentId,
            );
            if (alreadyInRoom !== null) {
              return yield* new ProjectRoomError({
                code: "conflict",
                message: `Thread ${input.threadId} already belongs to active room "${alreadyInRoom.room.title}".`,
              });
            }
            threadId = remoteRead.thread.threadId;
            actualProjectId = remoteRead.thread.projectId;
          } else {
            if (input.targetProjectId === undefined) {
              return yield* new ProjectRoomError({
                code: "invalid_input",
                message: "targetProjectId is required when creating a remote room seat.",
              });
            }
            const launched = yield* mcp
              .call({
                environmentId,
                tool: "t3_thread_launch",
                arguments: {
                  projectId: targetProjectId,
                  title: `@${displayName} · remote`,
                  runtimeMode: limits.runtimeMode,
                  interactionMode: limits.interactionMode,
                  workspaceStrategy:
                    workspaceMode === "worktree" ? { type: "worktree" } : { type: "root" },
                  ...(input.modelSelection === undefined
                    ? {}
                    : { modelSelection: input.modelSelection }),
                  ...(input.initialPrompt === undefined ? {} : { message: input.initialPrompt }),
                },
                limits,
                success: RemoteThreadLaunchSuccess,
              })
              .pipe(
                Effect.mapError((cause) =>
                  toOrchestrationError(`Failed to launch remote seat @${handle}`, cause),
                ),
              );
            threadId = launched.threadId;
            actualProjectId = launched.projectId;
            initialPromptSentOnCreate = input.initialPrompt !== undefined;
          }
        } else if (input.threadId !== undefined) {
          const existingThread = yield* ensureTopLevelThread(input.threadId);
          if (
            workspaceMode === "read_only" &&
            (existingThread.runtimeMode !== "approval-required" ||
              existingThread.interactionMode !== "plan")
          ) {
            return yield* new ProjectRoomError({
              code: "policy_blocked",
              message: `Existing thread ${existingThread.id} must use runtimeMode "approval-required" and interactionMode "plan" for a read_only seat.`,
            });
          }
          if (workspaceMode === "local" && existingThread.worktreePath !== null) {
            return yield* new ProjectRoomError({
              code: "policy_blocked",
              message: `Existing thread ${existingThread.id} is bound to a worktree (${existingThread.worktreePath}) and cannot be attached as local mode.`,
            });
          }
          if (workspaceMode === "worktree" && existingThread.worktreePath === null) {
            return yield* new ProjectRoomError({
              code: "policy_blocked",
              message: `Existing thread ${existingThread.id} is on the project root and cannot be attached as worktree mode.`,
            });
          }
          const alreadyInRoom = yield* store.findActiveSeatByThread(
            existingThread.id,
            environmentId,
          );
          if (alreadyInRoom !== null) {
            return yield* new ProjectRoomError({
              code: "conflict",
              message: `Thread ${existingThread.id} already belongs to active room "${alreadyInRoom.room.title}".`,
            });
          }
          threadId = existingThread.id;
          actualProjectId = existingThread.projectId;
        } else {
          if (input.modelSelection === undefined) {
            return yield* new ProjectRoomError({
              code: "invalid_input",
              message: "Either modelSelection or an existing top-level threadId is required.",
            });
          }
          threadId = yield* createSeatTopLevelThread({
            leadThreadId: room.leadThreadId,
            handle,
            displayName,
            targetProjectId,
            workspaceMode,
            modelSelection: input.modelSelection,
            initialPrompt: input.initialPrompt,
          });
          initialPromptSentOnCreate = input.initialPrompt !== undefined;
        }

        const leadSeat = seats.find((s) => s.seatId === room.leadSeatId);
        const leadHandle = leadSeat?.handle ?? "lead";
        const provisionalSeatId = `seat_${yield* nextId("remote")}` as RoomSeatId;
        // Register the remote seat binding BEFORE inserting locally or running any turn (fail-closed TaskBoard guard).
        if (isRemote) {
          yield* bindRemoteSeatOnPeer({
            room,
            seat: {
              seatId: provisionalSeatId,
              environmentId,
              threadId,
              role: "seat",
              handle,
              workspaceMode,
            },
            leadHandle,
          });
        }

        const latestSeq = yield* store.getLatestSeq(room.id);
        const joinedEventSequence = yield* eventSink
          .latestSequence()
          .pipe(Effect.orElseSucceed(() => 0));
        const { seat } = yield* store.addSeat({
          ...(isRemote ? { seatId: provisionalSeatId } : {}),
          roomId: room.id,
          handle,
          name: displayName,
          responsibility: input.responsibility ?? "",
          role: "seat",
          targetProjectId: actualProjectId,
          environmentId,
          threadId,
          workspaceMode,
          writeScopePath: input.writeScopePath ?? null,
          letCook: input.letCook ?? false,
          lastSeenSeq: latestSeq,
          joinedEventSequence,
          now,
        });

        const entry = yield* store.appendEntry({
          roomId: room.id,
          kind: "system",
          fromSeatId: seat.seatId,
          fromHandle: "system",
          toHandles: [handle],
          wokenHandles: [],
          visibility: "room",
          injectToDelta: false,
          text: `@${handle} 入席（${isRemote ? "远端 · " : ""}${
            workspaceMode === "read_only"
              ? "只读共享"
              : workspaceMode === "local"
                ? "本地主目录"
                : "独立 worktree"
          }）${seat.responsibility ? `：${seat.responsibility}` : ""}。`,
          now,
        });

        // Confirm initial prompt delivery before recording `handle` as woken.
        if (input.threadId !== undefined && input.initialPrompt !== undefined) {
          yield* deliverToSeat({
            seat,
            text: input.initialPrompt,
            mode: "auto",
            createdBy: "user",
            creationSource: "web",
          }).pipe(
            Effect.tap(() =>
              store.updateEntryWokenHandles({ entryId: entry.id, wokenHandles: [handle] }),
            ),
          );
        } else if (initialPromptSentOnCreate) {
          yield* store.updateEntryWokenHandles({ entryId: entry.id, wokenHandles: [handle] });
        }

        yield* publishUpdate(room.id);
        return yield* buildSnapshot(room.id);
      },
    );

    const notifyInheritedWork = Effect.fn("RoomService.notifyInheritedWork")(function* (
      parent: ThreadId,
      child: OrchestrationV2Subagent,
    ) {
      const remote = child.remoteChild;
      if (
        !remote ||
        child.taskboardEnvironmentId !== localEnvironmentId ||
        child.taskboardTaskId === undefined
      )
        return;
      const id = child.taskboardTaskId;
      const room = yield* store.retiredDirector(localEnvironmentId, parent, id);
      if (room) {
        const lead = (yield* store.listSeats(room.id)).find(
          (seat) => seat.seatId === room.leadSeatId,
        );
        if (lead && (yield* claimedCard(lead, id))) {
          yield* childMilestone(room, lead, parent, child);
          yield* scheduleThrottledUpdate(room.id);
          if (child.result == null && !remote.waitingForInput && !remote.pendingRequests?.length)
            return;
          const requests = child.result == null ? remote.pendingRequests : undefined;
          const fallbackQuestionKey =
            child.result == null ? ":legacy:" + DateTime.formatIso(child.updatedAt) : "";
          for (const request of requests?.length ? requests : [undefined]) {
            const inserted = yield* store.appendEntryIfAbsent({
              id: ((child.result == null ? "director-question:" : "director-result:") +
                room.id +
                ":" +
                parent +
                ":" +
                child.id +
                (request
                  ? ":" + request.kind + ":" + request.requestId
                  : fallbackQuestionKey)) as ProjectRoomEntry["id"],
              roomId: room.id,
              kind: "system",
              fromHandle: "system",
              toHandles: [lead.handle],
              wokenHandles: [],
              visibility: "private",
              injectToDelta: true,
              sourceThreadId: parent,
              text:
                "#" +
                id +
                (child.result == null
                  ? request?.kind === "approval"
                    ? " 远端任务待审批，请由有权限的审批人在执行端处理。"
                    : " 远端任务等待答复，请查看执行会话。"
                  : " 远端任务已返回（" + child.status + "），请在看板核验。") +
                " task_status " +
                child.id,
              now: yield* nowIso,
            });
            if (inserted) yield* publishUpdate(room.id);
          }
        }
      }
    });

    // A worker may already be waiting when the transfer commits, with no further event until answered.
    const backfillDirectorQuestions = Effect.fn("RoomService.backfillDirectorQuestions")(function* (
      current: ThreadId,
    ) {
      for (const parent of yield* store.directorSources(localEnvironmentId, current)) {
        const records = yield* threads
          .getThreadRecords(parent, ["subagents"])
          .pipe(
            Effect.catch((cause) =>
              Effect.logWarning("Cannot read inherited Director work", cause).pipe(Effect.as(null)),
            ),
          );
        if (!records || records.thread.deletedAt !== null) continue;
        for (const child of records.subagents) {
          if (
            child.threadId === parent &&
            child.origin === "app_owned" &&
            child.childThreadId === null &&
            child.result == null &&
            isOrchestrationV2WorkActive(child.status)
          ) {
            yield* notifyInheritedWork(parent, child);
          }
        }
      }
    });

    const transferDirector = Effect.fn("RoomService.transferDirector")(function* (
      input: Parameters<RoomServiceShape["updateSeat"]>[0],
    ) {
      const change = input.takeover!;
      if (Object.keys(input).some((key) => !["takeover", "roomId", "seatId"].includes(key))) {
        return yield* new ProjectRoomError({
          code: "invalid_input",
          message: "Transfer the Director separately from other seat edits.",
        });
      }
      const room = yield* store.getRoom(input.roomId);
      if (
        !room ||
        room.leadSeatId !== input.seatId ||
        room.leadThreadId !== change.expectedThreadId ||
        room.directoryVersion !== change.expectedDirectoryVersion
      ) {
        return yield* new ProjectRoomError({
          code: "conflict",
          message: "Room changed. Refresh before transferring the Director.",
        });
      }
      const source = yield* ensureTopLevelThread(change.expectedThreadId);
      const target = yield* ensureTopLevelThread(change.threadId);
      if (
        target.id === source.id ||
        target.projectId !== room.projectId ||
        source.projectId !== room.projectId ||
        target.worktreePath !== source.worktreePath ||
        target.lineage.parentThreadId !== null ||
        target.archivedAt != null
      ) {
        return yield* new ProjectRoomError({
          code: "policy_blocked",
          message: "Choose a different top-level thread in the same project and workspace.",
        });
      }
      const joinedEventSequence = yield* eventSink
        .latestSequence()
        .pipe(
          Effect.mapError((cause) =>
            toOrchestrationError("Cannot establish Director boundary", cause),
          ),
        );
      for (const id of [source.id, target.id]) {
        const records = yield* threads
          .getThreadRecords(id, ["runs", "runtimeRequests"], seatStatusFilter)
          .pipe(
            Effect.mapError((cause) =>
              toOrchestrationError("Cannot verify Director status", cause),
            ),
          );
        if (
          records.runtimeRequests.some((req) => req.status === "pending") ||
          records.runs.some(
            (run) => isRunLive(run) && !(id === source.id && run.status === "waiting"),
          )
        ) {
          return yield* new ProjectRoomError({
            code: "policy_blocked",
            message: "Finish pending approvals and active Director turns before transferring.",
          });
        }
      }
      yield* Effect.gen(function* () {
        yield* store.transferDirector({
          ...change,
          roomId: room.id,
          seatId: input.seatId,
          environmentId: localEnvironmentId,
          title: target.title,
          joinedEventSequence,
          now: yield* nowIso,
        });
        if (Option.isSome(taskboard) && taskboard.value.refresh) {
          yield* taskboard.value
            .refresh()
            .pipe(
              Effect.catch((cause) =>
                Effect.logWarning("Director transferred; taskboard refresh failed", cause),
              ),
            );
        }
        yield* backfillDirectorQuestions(target.id);
        yield* publishUpdate(room.id);
        const directoryVersion = room.directoryVersion + 1;
        yield* threads
          .dispatch({
            type: "thread.archive",
            commandId: CommandId.make(
              `room-director-archive:${room.id}:${directoryVersion}:${source.id}`,
            ),
            threadId: source.id,
          })
          .pipe(
            Effect.catch((cause) =>
              Effect.logWarning("Failed to archive former Director", {
                roomId: room.id,
                directoryVersion,
                threadId: source.id,
                cause,
              }),
            ),
          );
      }).pipe(Effect.uninterruptible);
      return yield* buildSnapshot(room.id);
    });

    const updateSeat: RoomServiceShape["updateSeat"] = Effect.fn("RoomService.updateSeat")(
      function* (input) {
        const now = yield* nowIso;
        if (input.takeover) return yield* transferDirector(input);
        let handoffCard: SeatHandoffCard | null | undefined = undefined;
        if (input.handoffCard !== undefined) {
          if (input.handoffCard === null) {
            handoffCard = null;
          } else {
            const seats = yield* store.listSeats(input.roomId);
            const target = seats.find((s) => s.seatId === input.seatId);
            handoffCard = buildBoundedSeatHandoffCard({
              card: input.handoffCard,
              generation: target?.contextGeneration ?? 1,
              now,
            });
          }
        }
        yield* store.updateSeat({
          roomId: input.roomId,
          seatId: input.seatId,
          handle: input.handle,
          name: input.name,
          responsibility: input.responsibility,
          writeScopePath: input.writeScopePath,
          letCook: input.letCook,
          contextPolicy: input.contextPolicy,
          handoffCard,
          now,
        });
        yield* publishUpdate(input.roomId);
        return yield* buildSnapshot(input.roomId);
      },
    );

    const removeSeat: RoomServiceShape["removeSeat"] = Effect.fn("RoomService.removeSeat")(
      function* (input) {
        const seats = yield* store.listSeats(input.roomId);
        const target = seats.find((s) => s.seatId === input.seatId);
        const now = yield* nowIso;
        yield* store.removeSeat({
          roomId: input.roomId,
          seatId: input.seatId,
          now,
        });
        yield* cancelTransfer(input.seatId);
        writeLocks.removeWaitersForSeat(input.seatId);
        yield* releaseWriteLock(input.seatId);
        if (target && target.environmentId !== localEnvironmentId) {
          yield* unbindRemoteSeatOnPeer(target);
          remoteSeatCache.delete(target.seatId);
        }
        yield* publishUpdate(input.roomId);
        return yield* buildSnapshot(input.roomId);
      },
    );

    const pauseRoom: RoomServiceShape["pauseRoom"] = Effect.fn("RoomService.pauseRoom")(
      function* (input) {
        const room = yield* store.getRoom(input.roomId);
        if (room === null) {
          return yield* new ProjectRoomError({
            code: "not_found",
            message: `Project room ${input.roomId} not found.`,
          });
        }
        const now = yield* nowIso;
        const reason = input.reason?.trim() || null;
        yield* store.updateRoom({
          roomId: input.roomId,
          pausedAt: room.pausedAt ?? now,
          pauseReason: reason,
          now,
        });
        invalidations.set(room.id, { reason: "paused" });
        yield* store.appendEntry({
          roomId: input.roomId,
          kind: "system",
          fromHandle: "system",
          toHandles: [],
          wokenHandles: [],
          visibility: "room",
          injectToDelta: false,
          text: reason ? `项目群已暂停：${reason}` : "项目群已暂停，新唤醒与 Workflow 启动已拦截。",
          now,
        });
        yield* publishUpdate(input.roomId);
        return yield* buildSnapshot(input.roomId);
      },
    );

    const resumeRoom: RoomServiceShape["resumeRoom"] = Effect.fn("RoomService.resumeRoom")(
      function* (input) {
        const room = yield* store.getRoom(input.roomId);
        if (room === null) {
          return yield* new ProjectRoomError({
            code: "not_found",
            message: `Project room ${input.roomId} not found.`,
          });
        }
        const now = yield* nowIso;
        yield* store.updateRoom({
          roomId: input.roomId,
          pausedAt: null,
          pauseReason: null,
          now,
        });
        yield* store.appendEntry({
          roomId: input.roomId,
          kind: "system",
          fromHandle: "system",
          toHandles: [],
          wokenHandles: [],
          visibility: "room",
          injectToDelta: false,
          text: "项目群已恢复运行（不会自动追认暂停期间未授权的动作）。",
          now,
        });
        yield* publishUpdate(input.roomId);
        return yield* buildSnapshot(input.roomId);
      },
    );

    const updateRoom: RoomServiceShape["updateRoom"] = Effect.fn("RoomService.updateRoom")(
      function* (input) {
        const now = yield* nowIso;
        const existing = yield* store.getRoom(input.roomId);
        if (existing === null) {
          return yield* new ProjectRoomError({
            code: "not_found",
            message: `Project room ${input.roomId} not found.`,
          });
        }
        if (input.whiteboard !== undefined && input.whiteboard.length > ROOM_WHITEBOARD_MAX_CHARS) {
          return yield* new ProjectRoomError({
            code: "invalid_input",
            message: `Whiteboard exceeds maximum length of ${ROOM_WHITEBOARD_MAX_CHARS} characters.`,
          });
        }
        const isAutoProduction = input.preset === "auto_production";
        const resolvedWakePolicy =
          input.wakePolicy ??
          (isAutoProduction ? ROOM_AUTO_PRODUCTION_PRESET.wakePolicy : undefined);
        const resolvedHopBudget =
          input.hopBudgetPerHumanTurn ??
          (isAutoProduction ? ROOM_AUTO_PRODUCTION_PRESET.hopBudgetPerHumanTurn : undefined);
        const pausedAtUpdate =
          input.paused === undefined ? undefined : input.paused ? (existing.pausedAt ?? now) : null;
        const pauseReasonUpdate =
          input.paused === false
            ? null
            : input.pauseReason !== undefined
              ? input.pauseReason?.trim() || null
              : undefined;
        yield* store.updateRoom({
          roomId: input.roomId,
          title: input.title,
          whiteboard: input.whiteboard,
          expectedWhiteboardVersion: input.expectedWhiteboardVersion,
          rules: input.rules,
          wakePolicy: resolvedWakePolicy,
          hopBudgetPerHumanTurn: resolvedHopBudget,
          contextPolicy: input.contextPolicy,
          pausedAt: pausedAtUpdate,
          pauseReason: pauseReasonUpdate,
          now,
        });
        if (input.paused) invalidations.set(input.roomId, { reason: "paused" });
        if (isAutoProduction) {
          yield* store
            .updateSeat({
              roomId: input.roomId,
              seatId: existing.leadSeatId,
              letCook: ROOM_AUTO_PRODUCTION_PRESET.leadLetCook,
              now,
            })
            .pipe(Effect.ignore);
        }
        if (input.paused === true && existing.pausedAt == null) {
          yield* store.appendEntry({
            roomId: input.roomId,
            kind: "system",
            fromHandle: "system",
            toHandles: [],
            wokenHandles: [],
            visibility: "room",
            injectToDelta: false,
            text:
              pauseReasonUpdate && pauseReasonUpdate.length > 0
                ? `项目群已暂停：${pauseReasonUpdate}`
                : "项目群已暂停，新唤醒与 Workflow 启动已拦截。",
            now,
          });
        } else if (input.paused === false && existing.pausedAt != null) {
          yield* store.appendEntry({
            roomId: input.roomId,
            kind: "system",
            fromHandle: "system",
            toHandles: [],
            wokenHandles: [],
            visibility: "room",
            injectToDelta: false,
            text: "项目群已恢复运行（不会自动追认暂停期间未授权的动作）。",
            now,
          });
        }
        yield* publishUpdate(input.roomId);
        return yield* buildSnapshot(input.roomId);
      },
    );

    const markOwnerRead: RoomServiceShape["markOwnerRead"] = Effect.fn("RoomService.markOwnerRead")(
      function* (input) {
        const now = yield* nowIso;
        yield* store.markOwnerRead({
          roomId: input.roomId,
          seq: input.seq,
          now,
        });
        yield* publishUpdate(input.roomId);
        return yield* buildSnapshot(input.roomId);
      },
    );

    const ownerRequestKey = (roomId: string, id: string) =>
      `direct:${roomId.length}:${roomId}:${id}`;
    const ownerLocks = new Map<string, { gate: Semaphore.Semaphore; users: number }>();
    function requestDigest(
      target: readonly string[],
      text: string,
      attachments: readonly ProjectRoomArtifactRef[],
    ) {
      return NodeCrypto.createHash("sha256")
        .update(
          JSON.stringify([
            target,
            text,
            attachments.map((a) => [a.attachmentId, a.label, a.mimeType, a.sizeBytes, a.type]),
          ]),
        )
        .digest("hex");
    }
    const mismatch = () =>
      new ProjectRoomError({
        code: "conflict",
        requestMismatch: true,
        message: "This request ID belongs to a different room message.",
      });
    const activeSeats = new Set<RoomSeatId>();
    const remoteSlots = yield* Semaphore.make(2);
    // A failed project lookup must not make an unrelated workspace wait on it.
    const unresolvedProjects = new Set<ProjectId>();
    let restored = false;
    const restoreHolders = writeLockSemaphore.withPermits(1)(
      Effect.gen(function* () {
        if (restored && !unresolvedProjects.size) return;
        const missing = new Set<ProjectId>();
        const dispatched = new Set(
          (yield* store.listDeliveries()).filter((d) => d.dispatched).map((d) => d.seatId),
        );
        for (const room of yield* store.listRooms({ includeArchived: true })) {
          for (const seat of yield* store.listSeats(room.id)) {
            if (seat.environmentId !== localEnvironmentId || seat.workspaceMode !== "local")
              continue;
            if (restored && !unresolvedProjects.has(seat.targetProjectId)) continue;
            const records = yield* threads
              .getThreadRecords(seat.threadId, ["runs"])
              .pipe(Effect.orElseSucceed(() => null));
            const run = records?.runs.find(isRunLive);
            if (dispatched.has(seat.seatId)) unconfirmed.add(seat.seatId);
            if (records && !run && !unconfirmed.has(seat.seatId)) continue;
            const project = yield* projects
              .getById(seat.targetProjectId, { includeDeleted: true })
              .pipe(Effect.orElseSucceed(Option.none));
            if (Option.isNone(project)) {
              missing.add(seat.targetProjectId);
              continue;
            }
            writeLocks.acquire({
              roomId: room.id,
              environmentId: localEnvironmentId,
              workspacePath: project.value.workspaceRoot,
              scopePath: seat.writeScopePath,
              seatId: seat.seatId,
              threadId: seat.threadId,
              runId: run?.id ?? null,
              nowMs: yield* Clock.currentTimeMillis,
            });
          }
        }
        unresolvedProjects.clear();
        for (const id of missing) unresolvedProjects.add(id);
        restored = true;
      }),
    );

    const deliverOwnerRecord = Effect.fn("RoomService.deliverOwnerRecord")(function* (
      row: RoomStore.DeliveryRow,
    ) {
      const wait = yield* RoomStore.decodeDelivery(row.payload);
      if (
        wait.entryId !== row.entryId ||
        wait.commandId !== row.key ||
        wait.seatId !== row.seatId ||
        wait.roomId !== row.roomId
      )
        return yield* toOrchestrationError("Mismatched room delivery", row.key);
      const local = wait.environmentId === localEnvironmentId;
      const settle = Effect.fn("RoomService.settle")(function* (
        runId: string | null,
        failure: string | null | undefined,
        attachmentFailure?: ProjectRoomError["attachmentFailure"],
      ) {
        yield* attachmentWrites.withPermits(1)(
          Effect.gen(function* () {
            const unused = yield* store.settleDelivery(
              row,
              wait,
              runId,
              failure,
              attachmentFailure,
            );
            unconfirmed.delete(row.seatId);
            if (Option.isSome(serverConfigOpt))
              for (const attachment of unused) {
                yield* Effect.try({
                  try: () =>
                    releaseRoomAttachment(serverConfigOpt.value.attachmentsDir, attachment),
                  catch: () =>
                    toOrchestrationError("Room attachment cleanup failed", attachment.id),
                }).pipe(Effect.catch(() => Effect.logWarning("Room attachment cleanup failed")));
              }
          }).pipe(Effect.uninterruptible),
        );
        if (failure !== null && local) {
          const records = yield* threads
            .getThreadRecords(wait.threadId, ["runs"])
            .pipe(Effect.orElseSucceed(() => null));
          if (records && !records.runs.some(isRunLive)) yield* releaseWriteLock(row.seatId);
        }
        if (failure === null)
          yield* store
            .touchSeatLastActive({ roomId: row.roomId, seatId: row.seatId, at: yield* nowIso })
            .pipe(Effect.ignore);
        yield* publishUpdate(row.roomId);
        return true;
      });
      if (wait.cancelled) return yield* settle(null, "Room paused. Message not sent.", "paused");
      const reconcile = Effect.gen(function* () {
        if (Option.isNone(commandReceiptsOpt)) return false;
        const receipt = yield* commandReceiptsOpt.value.getByCommandId(wait.commandId);
        if (Option.isSome(receipt)) {
          if (receipt.value.status !== "accepted" || receipt.value.threadId !== wait.threadId)
            return yield* settle(null, "Thread rejected this message.");
          const run = yield* threads
            .getThreadRecords(wait.threadId, ["runs"], { runForMessageId: wait.messageId })
            .pipe(Effect.orElseSucceed(() => null));
          return yield* settle(run?.runs[0]?.id ?? null, null);
        }
        return false;
      });
      const deadline = row.firstDispatch === null ? null : row.firstDispatch + confirmationWindowMs;
      const expired = deadline !== null && (yield* Clock.currentTimeMillis) >= deadline;
      const problem = yield* targetProblem(row.roomId, wait);
      if (local && row.dispatched) {
        if (Option.isNone(commandReceiptsOpt) && !expired && !problem)
          return yield* toOrchestrationError("Cannot verify command receipt", row.key);
        if (
          yield* reconcile.pipe(
            Effect.catchTags({
              CommandReceiptStoreReadError: (err) =>
                expired || problem ? Effect.succeed(false) : Effect.fail(err),
            }),
          )
        )
          return true;
      }
      if (expired || problem) return yield* settle(null, row.dispatched ? undefined : problem);
      const room = yield* store.getRoom(row.roomId);
      const seat = (yield* store.listSeats(row.roomId)).find((s) => s.seatId === row.seatId);
      if (!room || !seat) return yield* settle(null, row.dispatched ? undefined : "Seat removed.");
      if (local) {
        const shell = yield* threads.getThreadShell(wait.threadId);
        if (!shell || shell.archivedAt || shell.deletedAt) {
          if (row.dispatched)
            return yield* toOrchestrationError("Thread delivery unconfirmed", row.key);
          return yield* settle(null, "Thread archived or deleted.");
        }
        if (seat.workspaceMode === "local") {
          yield* restoreHolders;
          if (unresolvedProjects.has(seat.targetProjectId))
            return yield* toOrchestrationError(
              "Cannot restore workspace lock",
              seat.targetProjectId,
            );
        }
      }
      if (!row.dispatched) yield* maybeAutoRotateSeatIfNeeded(room, seat).pipe(Effect.ignore);
      const key =
        (wait.broadcast ?? wait.commandId.startsWith("room_post:"))
          ? wait.commandId
          : ownerRequestKey(row.roomId, wait.commandId);
      const previous = pendingReceipts.get(key);
      if (previous && !previous.pairingId) return yield* settle(previous.runId, null);
      const digest =
        previous?.digest ??
        wait.requestDigest ??
        requestDigest(
          ["direct", seat.seatId],
          wait.text,
          attachmentsToArtifactRefs(wait.attachments),
        );
      const attempt = deliverToSeat({
        receipt: local ? undefined : { key, digest },
        transfer: { claim: { keep: true }, epoch: invalidations.get(row.roomId) },
        seat,
        text: wait.text,
        attachments: wait.attachments,
        owner: { ...row, messageId: wait.messageId },
        clientRequestId: wait.commandId,
        mode: wait.mode,
        createdBy: "user",
        creationSource: "web",
      });
      const result = yield* Effect.result(
        !local && deadline !== null
          ? attempt.pipe(
              Effect.timeout(Math.max(1, deadline - (yield* Clock.currentTimeMillis))),
              Effect.catchTags({
                TimeoutError: () =>
                  Effect.fail(toOrchestrationError("Confirmation timed out", row.key)),
              }),
            )
          : attempt,
      );
      if (result._tag === "Success") {
        if (result.success.blocked) return false;
        if (!local && (yield* targetProblem(row.roomId, wait)))
          return yield* settle(null, undefined);
        return yield* settle(result.success.runId, null);
      }
      const error = result.failure;
      if (error.code === "storage_error") return yield* error;
      if (
        !local &&
        error.attachmentFailure === "offline" &&
        !wait.attachments.length &&
        wait.broadcast
      )
        return yield* error;
      if (local && !error.deliveryFailed && (yield* reconcile)) return true;
      const current = (yield* store.listDeliveries(row.seatId)).find(
        (d) => d.roomId === row.roomId && d.key === row.key,
      );
      if (current?.dispatched && (yield* targetProblem(row.roomId, wait)))
        return yield* settle(null, undefined);
      if (
        error.deliveryFailed ||
        (!current?.dispatched &&
          (!local || error.code === "policy_blocked" || error.attachmentFailure !== undefined))
      )
        return yield* settle(null, error.message, error.attachmentFailure);
      if (deadline !== null && (yield* Clock.currentTimeMillis) >= deadline)
        return yield* settle(null, undefined);
      return yield* error;
    });

    // FIFO is per seat. A second trigger must re-read after taking ownership, since
    // its scan may predate another worker's commit.
    const drainSeat = Effect.fn("RoomService.drainSeat")(function* (
      id: RoomSeatId,
      target?: ProjectRoomEntry,
    ) {
      yield* Effect.acquireUseRelease(
        Effect.sync(() => {
          if (activeSeats.has(id)) return false;
          activeSeats.add(id);
          return true;
        }),
        (acquired) =>
          Effect.gen(function* () {
            if (!acquired) return;
            while (true) {
              const row = (yield* store.listDeliveries(id))[0];
              if (!row) return;
              if (row.retryAt > (yield* Clock.currentTimeMillis) && row.entryId !== target?.id) {
                const wait = yield* RoomStore.decodeDelivery(row.payload).pipe(
                  Effect.orElseSucceed(() => null),
                );
                if (!wait || !(yield* targetProblem(row.roomId, wait))) return;
              }
              const done = yield* deliverOwnerRecord(row).pipe(
                Effect.catchCause((cause) =>
                  Effect.gen(function* () {
                    if (Cause.hasInterrupts(cause)) return yield* Effect.interrupt;
                    const retryAt =
                      (yield* Clock.currentTimeMillis) +
                      Math.min(60000, 1000 * 2 ** Math.min(row.attempts, 6));
                    yield* store
                      .deferDelivery(row, retryAt, Cause.pretty(cause))
                      .pipe(Effect.ignore);
                    yield* Effect.logWarning("Room delivery pending", {
                      seatId: id,
                      attempts: row.attempts + 1,
                    });
                    return false;
                  }),
                ),
              );
              if (!done) return;
            }
          }),
        (acquired) =>
          Effect.sync(() => {
            if (acquired) activeSeats.delete(id);
          }),
      );
    });
    const drainOwners = Effect.fn("RoomService.drainOwners")(function* (
      target: ProjectRoomEntry | undefined,
    ) {
      const rows = yield* store
        .listDeliveries()
        .pipe(
          Effect.catch(() => Effect.logWarning("Room delivery scan failed").pipe(Effect.as([]))),
        );
      const seats = new Map(
        rows.filter((row) => !target || row.entryId === target.id).map((row) => [row.seatId, row]),
      );
      const remote: Effect.Effect<void>[] = [];
      const local: Effect.Effect<void>[] = [];
      for (const [id, row] of seats) {
        if (activeSeats.has(id)) continue;
        const delivery = drainSeat(id, target).pipe(
          Effect.catch(() => Effect.logWarning("Room seat recovery failed", { seatId: id })),
        );
        const wait = yield* RoomStore.decodeDelivery(row.payload).pipe(
          Effect.orElseSucceed(() => null),
        );
        if (wait && wait.environmentId !== localEnvironmentId) {
          remote.push(remoteSlots.withPermits(1)(delivery));
        } else local.push(delivery);
      }
      const sending = Effect.all(remote, { concurrency: 2, discard: true });
      const localSending = Effect.all(local, { concurrency: 2, discard: true });
      if (target) yield* Effect.all([localSending, sending], { concurrency: 2 });
      else {
        if (remote.length) yield* sending.pipe(Effect.forkIn(serviceScope));
        yield* localSending;
      }
    });
    const drainWriteLockWaiters: Effect.Effect<void> = Effect.suspend(() =>
      Effect.andThen(drainAgentWaiters, drainOwners(undefined)),
    );
    const receiveOwner = Effect.fn("RoomService.receiveOwner")(function* (
      room: ProjectRoom,
      seats: readonly ProjectRoomSeat[],
      existing: ProjectRoomEntry | null,
      text: string,
      attachments: readonly ChatAttachment[],
      digest: string,
      clientRequestId: string | undefined,
      visibility: RoomVisibility,
      direct?: ProjectRoomSendSeatInput,
    ) {
      const entry =
        existing ??
        (yield* attachmentWrites.withPermits(1)(
          Effect.gen(function* () {
            const id = (yield* nextId("rent")) as RoomEntryId;
            const claim = yield* prepareAttachments(attachments);
            const retained = claim.attachments;
            const deliveries = seats.map((seat): RoomStore.OwnerDelivery => {
              const commandId = (
                direct && clientRequestId ? clientRequestId : `room_post:${id}:${seat.seatId}`
              ) as CommandId;
              return {
                broadcast: !direct,
                requestDigest: digest,
                seatId: seat.seatId,
                threadId: seat.threadId,
                environmentId: seat.environmentId,
                handle: seat.handle,
                mode: retained.length
                  ? "queue"
                  : (direct?.dispatchMode ?? (seat.letCook ? "queue" : "auto")),
                commandId,
                messageId: `${commandId}:msg` as MessageId,
                text,
                attachments: retained,
              };
            });
            const now = yield* nowIso;
            const created = yield* store.appendEntry({
              id,
              roomId: room.id,
              kind: "owner_message",
              fromHandle: "owner",
              toHandles: seats.map((s) => s.handle),
              wokenHandles: [],
              visibility,
              sourceThreadId: direct ? seats[0]!.threadId : null,
              injectToDelta: !direct,
              deliveries,
              ...(retained.length ? { artifactRefs: attachmentsToArtifactRefs(retained) } : {}),
              clientRequestId,
              requestDigest: clientRequestId ? digest : undefined,
              text,
              now,
            });
            claim.keep = true;
            return created;
          }).pipe(Effect.scoped, Effect.uninterruptible),
        ));
      if (entry.queuedHandles?.length) yield* drainOwners(entry);
      const current = yield* store.findEntryById(room.id, entry.id);
      if (!current)
        return yield* new ProjectRoomError({
          code: "not_found",
          message: "Room entry disappeared.",
        });
      yield* publishUpdate(room.id);
      if (direct && current.failedHandles?.length) {
        const reason = current.failures?.[0]?.attachmentFailure;
        return yield* new ProjectRoomError({
          code: "orchestration_error",
          ...(reason ? { attachmentFailure: reason } : {}),
          deliveryFailed: true,
          message: current.failures?.[0]?.message ?? "Delivery failed.",
        });
      }
      return current;
    });

    function serializeOwnerSend<A>(
      effect: Effect.Effect<A, ProjectRoomError>,
      input: ProjectRoomPostMessageInput | ProjectRoomSendSeatInput,
    ) {
      if (!input.text.trim() && !input.attachments?.length)
        return Effect.fail(
          new ProjectRoomError({
            code: "invalid_input",
            message: "Enter a message or attach a file.",
          }),
        );
      const id = input.clientRequestId?.trim();
      if (!id) return effect;
      const key = ownerRequestKey(input.roomId, id);
      return Effect.acquireUseRelease(
        Effect.sync(() => {
          const lock = ownerLocks.get(key) ?? { gate: Semaphore.makeUnsafe(1), users: 0 };
          lock.users++;
          ownerLocks.set(key, lock);
          return lock;
        }),
        (lock) => lock.gate.withPermits(1)(effect),
        (lock) =>
          Effect.sync(() => {
            if (--lock.users === 0) ownerLocks.delete(key);
          }),
      );
    }

    const postUserMessage: RoomServiceShape["postUserMessage"] = Effect.fn(
      "RoomService.postUserMessage",
    )(function* (input) {
      const text = input.text.trim();
      const room = yield* store.getRoom(input.roomId);
      if (room === null) {
        return yield* new ProjectRoomError({
          code: "not_found",
          message: `Project room ${input.roomId} not found.`,
        });
      }
      const seats = yield* store.listSeats(room.id);

      // Visibility != Wake: zero broadcast. Only explicit `toHandles` are woken.
      const clientRequestId = input.clientRequestId?.trim() || undefined;
      const existing = clientRequestId
        ? yield* store.findEntryByClientRequestId(room.id, clientRequestId)
        : null;
      if (clientRequestId && pendingReceipts.has(ownerRequestKey(room.id, clientRequestId)))
        return yield* mismatch();
      const requested = new Set((input.toHandles ?? []).map((h) => h.toLowerCase()));
      const targetSeats = seats.filter((s) => requested.has(s.handle.toLowerCase()));
      const visibility: RoomVisibility = input.visibility ?? "room";
      const attachments = input.attachments ?? [];
      const attachmentRefs = retainedRefs(attachments);
      const target = [
        "post",
        visibility,
        String(requested.size),
        ...[...requested].sort(),
        ...targetSeats.map((s) => s.seatId).sort(),
      ];
      const digest = requestDigest(target, text, attachmentsToArtifactRefs(input.attachments));
      // The first attachment release hashed retained ids instead of upload ids.
      const retainedDigest = requestDigest(target, text, attachmentRefs);
      if (
        existing &&
        (existing.sourceThreadId !== null ||
          existing.visibility !== visibility ||
          ![digest, retainedDigest].includes(
            existing.requestDigest ??
              requestDigest(
                [
                  "post",
                  visibility,
                  String(existing.toHandles.length),
                  ...existing.toHandles.map((h) => h.toLowerCase()).sort(),
                  ...targetSeats.map((s) => s.seatId).sort(),
                ],
                existing.text,
                existing.artifactRefs ?? [],
              ),
          ))
      )
        return yield* mismatch();
      // Pre-queue broadcasts may have a pairing receipt but no delivery row. A retry
      // may reconcile it against that pairing, never submit the message a second time.
      if (existing && !existing.queuedHandles?.length) {
        const wokenHandles = [...existing.wokenHandles];
        for (const seat of targetSeats) {
          if (wokenHandles.includes(seat.handle)) continue;
          const key = `room_post:${existing.id}:${seat.seatId}`;
          const receipt = pendingReceipts.get(key);
          if (!receipt || receipt.digest !== digest) continue;
          if (receipt.pairingId) {
            const confirmed = yield* deliverToSeat({
              seat,
              text,
              clientRequestId: key,
              receipt: { key, digest },
              mode: "queue",
              createdBy: "user",
              creationSource: "web",
            }).pipe(Effect.orElseSucceed(() => null));
            if (!confirmed) continue;
          }
          wokenHandles.push(seat.handle);
          if (yield* store.updateEntryWokenHandles({ entryId: existing.id, wokenHandles }))
            pendingReceipts.delete(key);
        }
      }
      const entry = yield* receiveOwner(
        room,
        targetSeats,
        existing,
        text,
        attachments,
        digest,
        clientRequestId,
        visibility,
      );
      const skippedHandles = entry.toHandles.filter(
        (handle) =>
          !entry.wokenHandles.includes(handle) &&
          (!entry.queuedHandles?.includes(handle) ||
            targetSeats.some(
              (seat) => seat.handle === handle && seat.environmentId !== localEnvironmentId,
            )),
      );
      const unconfirmedHandles = [
        ...(entry.unconfirmedHandles ?? []),
        ...targetSeats
          .filter(
            (seat) =>
              !entry.wokenHandles.includes(seat.handle) &&
              pendingReceipts.get(`room_post:${entry.id}:${seat.seatId}`)?.pairingId,
          )
          .map((seat) => seat.handle),
      ];
      const snapshot = yield* buildSnapshot(room.id);
      return {
        entry,
        ...(unconfirmedHandles.length ? { unconfirmedHandles } : {}),
        queuedHandles: entry.queuedHandles,
        failedHandles: entry.failedHandles,
        wokenHandles: entry.wokenHandles,
        skippedHandles,
        snapshot,
        ...(entry.failures ? { failures: entry.failures } : {}),
      };
    }, serializeOwnerSend);

    const feedLead: RoomServiceShape["feedLead"] = Effect.fn("RoomService.feedLead")(
      function* (input) {
        const room = yield* store.getRoom(input.roomId);
        if (room === null) {
          return yield* new ProjectRoomError({
            code: "not_found",
            message: `Project room ${input.roomId} not found.`,
          });
        }
        const seats = yield* store.listSeats(room.id);
        const lead = seats.find((s) => s.seatId === room.leadSeatId);
        if (!lead) {
          return yield* new ProjectRoomError({
            code: "not_found",
            message: `Room ${room.id} is missing its lead seat.`,
          });
        }
        const now = yield* nowIso;

        if (input.pinToWhiteboard === true || input.mode === "passive_pin") {
          yield* store.appendWhiteboardPin({
            roomId: room.id,
            entryText: input.summary,
            maxChars: ROOM_WHITEBOARD_MAX_CHARS,
            now,
          });
        }

        const wakesLead = input.mode === "queue_on_finish" || input.mode === "steer";
        const entry = yield* store.appendEntry({
          roomId: room.id,
          kind: "lead_feed",
          fromHandle: "owner",
          toHandles: [lead.handle],
          wokenHandles: [],
          visibility: "room",
          text: input.summary,
          now,
        });

        let persistedEntry = entry;
        if (wakesLead) {
          yield* threads
            .sendToThread({
              projectId: lead.targetProjectId,
              commandId: (yield* nextId("cmd")) as CommandId,
              threadId: lead.threadId,
              messageId: (yield* nextId("msg")) as MessageId,
              text: input.summary,
              attachments: [],
              mode: input.mode === "steer" ? "steer" : "queue",
              createdBy: "user",
              creationSource: "web",
            })
            .pipe(
              Effect.mapError((cause) =>
                toOrchestrationError(`Failed to deliver feed to room lead @${lead.handle}`, cause),
              ),
            );
          persistedEntry =
            (yield* store.updateEntryWokenHandles({
              entryId: entry.id,
              wokenHandles: [lead.handle],
            })) ?? entry;
        }

        yield* publishUpdate(room.id);
        const snapshot = yield* buildSnapshot(room.id);
        return { entry: persistedEntry, appliedMode: input.mode, snapshot };
      },
    );

    // Shared wake guardrail enforcing self-wake ban, wakePolicy, letCook, and atomic hop budget.
    // Protected leads (`letCook=true`) still accept `queue_on_finish` reports without mid-turn interruption.
    const checkAndReserveAgentWake = Effect.fn("RoomService.checkAndReserveAgentWake")(
      function* (input: {
        readonly room: ProjectRoom;
        readonly caller: ProjectRoomSeat;
        readonly target: ProjectRoomSeat;
        readonly now: IsoDateTime;
        readonly deliveryIntent?: "queue_on_finish" | "steer" | "direct" | undefined;
      }) {
        const recordBlock = (reason: string) =>
          store
            .updateRoom({ roomId: input.room.id, lastBlockReason: reason, now: input.now })
            .pipe(Effect.ignore);
        if (input.target.seatId === input.caller.seatId) {
          yield* recordBlock("self_wake");
          return { allowed: false as const, reason: "self_wake" as const };
        }
        if (input.room.pausedAt != null) {
          yield* recordBlock("room_paused");
          return { allowed: false as const, reason: "room_paused" as const };
        }
        if (input.room.wakePolicy === "human_only") {
          yield* recordBlock("human_only");
          return { allowed: false as const, reason: "human_only" as const };
        }
        const allowQueuedToProtectedLead =
          input.target.role === "lead" && input.deliveryIntent === "queue_on_finish";
        if (input.target.letCook && !allowQueuedToProtectedLead) {
          yield* recordBlock(`let_cook:@${input.target.handle}`);
          return { allowed: false as const, reason: "let_cook" as const };
        }
        if (input.room.wakePolicy === "bench_only" && input.target.role === "lead") {
          yield* recordBlock("bench_only");
          return { allowed: false as const, reason: "bench_only" as const };
        }
        const reserved = yield* store.reserveHopBudget({
          roomId: input.room.id,
          count: 1,
          now: input.now,
        });
        if (!reserved) {
          yield* recordBlock(`hop_budget:${input.room.hopBudgetPerHumanTurn}`);
          return { allowed: false as const, reason: "hop_budget" as const };
        }
        return { allowed: true as const, reason: null };
      },
    );

    const sourceRun = Effect.fn("RoomService.sourceRun")(function* (
      seat: ProjectRoomSeat,
      explicit: RunId | null | undefined,
    ) {
      if (explicit !== undefined || seat.environmentId !== localEnvironmentId)
        return explicit ?? null;
      const records = yield* threads
        .getThreadRecords(seat.threadId, ["runs"], { runStatuses: ["running"] })
        .pipe(Effect.orElseSucceed(() => null));
      const running = records?.runs.filter((run) => run.status === "running");
      return running?.length === 1 ? running[0]!.id : null;
    });

    const agentPost: RoomServiceShape["agentPost"] = Effect.fn("RoomService.agentPost")(
      function* (input) {
        const room = yield* store.getRoom(input.roomId);
        if (room === null) {
          return yield* new ProjectRoomError({
            code: "not_found",
            message: `Project room ${input.roomId} not found.`,
          });
        }
        const seats = yield* store.listSeats(room.id);
        const caller = seats.find(
          (s) =>
            s.threadId === input.callerThreadId &&
            s.environmentId === (input.callerEnvironmentId ?? localEnvironmentId),
        );
        if (!caller) {
          return yield* new ProjectRoomError({
            code: "not_found",
            message: `Calling thread ${input.callerThreadId} is not a seat in room ${room.id}.`,
          });
        }

        const now = yield* nowIso;
        const wakeMode: RoomAgentWakeMode = input.wakeMode ?? "none";
        const visibility: RoomVisibility = input.visibility ?? "room";
        const requested = new Set((input.toHandles ?? []).map((h) => h.toLowerCase()));
        const candidateSeats = seats.filter(
          (s) => s.seatId !== caller.seatId && requested.has(s.handle.toLowerCase()),
        );
        const leadSeat = seats.find((s) => s.seatId === room.leadSeatId);
        const explicitlyTargetsLead =
          leadSeat !== undefined &&
          caller.seatId !== leadSeat.seatId &&
          requested.has(leadSeat.handle.toLowerCase());

        const reservedTargets: ProjectRoomSeat[] = [];
        const proposed: ProjectRoomSeat[] = [];
        let policyNote = "Posted passively (woke nobody).";

        if (wakeMode === "propose" && candidateSeats.length > 0) {
          proposed.push(...candidateSeats);
          policyNote = `Proposed waking ${proposed.map((s) => `@${s.handle}`).join(", ")}.`;
        } else if (wakeMode === "respect_policy" && candidateSeats.length > 0) {
          for (const target of candidateSeats) {
            const guard = yield* checkAndReserveAgentWake({ room, caller, target, now });
            if (guard.allowed) {
              reservedTargets.push(target);
            } else {
              proposed.push(target);
            }
          }
        }

        // Write entry with empty wokenHandles first; only confirmed deliveries are recorded as woken.
        const entry = yield* store.appendEntry({
          roomId: room.id,
          kind:
            proposed.length > 0 && reservedTargets.length === 0 ? "handoff_proposal" : "agent_post",
          fromSeatId: caller.seatId,
          fromHandle: caller.handle,
          toHandles: candidateSeats.map((s) => s.handle),
          wokenHandles: [],
          proposedWakeHandles: proposed.map((s) => s.handle),
          visibility,
          sourceEnvironmentId: caller.environmentId,
          sourceThreadId: caller.threadId,
          sourceRunId: yield* sourceRun(caller, input.sourceRunId),
          artifactRefs: input.artifactRefs,
          text: input.text,
          now,
        });

        const wokenHandles: string[] = [];
        const failedHandles: string[] = [];
        for (const target of reservedTargets) {
          // Re-check pause state live before EACH target so a concurrent pause stops remaining wakes.
          const freshRoom = yield* store.getRoom(room.id);
          if (freshRoom === null || freshRoom.pausedAt != null) {
            yield* store.releaseHopBudget({ roomId: room.id, count: 1, now });
            proposed.push(target);
            continue;
          }
          yield* maybeAutoRotateSeatIfNeeded(freshRoom, target).pipe(
            Effect.orElseSucceed(() => false),
          );
          yield* deliverToSeat({
            seat: target,
            text: input.text,
            mode: "auto",
            createdBy: "agent",
            creationSource: "mcp",
          }).pipe(
            Effect.tap((delivered) =>
              Effect.gen(function* () {
                wokenHandles.push(target.handle);
                if (caller.role === "lead" && target.role !== "lead") {
                  yield* store
                    .recordDispatch({
                      roomId: room.id,
                      round: freshRoom.currentRound ?? 0,
                      seatId: target.seatId,
                      seatHandle: target.handle,
                      fromSeatId: caller.seatId,
                      fromHandle: caller.handle,
                      runId: delivered.runId,
                      now,
                    })
                    .pipe(Effect.ignore);
                }
              }),
            ),
            Effect.catch((cause) =>
              Effect.gen(function* () {
                failedHandles.push(target.handle);
                yield* store.releaseHopBudget({ roomId: room.id, count: 1, now });
                yield* Effect.logWarning("Failed to wake room seat from agentPost", {
                  roomId: room.id,
                  handle: target.handle,
                  cause,
                });
              }),
            ),
          );
        }

        const persistedEntry =
          wokenHandles.length > 0
            ? ((yield* store.updateEntryWokenHandles({
                entryId: entry.id,
                wokenHandles,
              })) ?? entry)
            : entry;

        if (explicitlyTargetsLead) {
          yield* store
            .markSeatDispatchesReported({
              roomId: room.id,
              seatId: caller.seatId,
              runId: persistedEntry.sourceRunId,
            })
            .pipe(Effect.ignore);
        }

        if (wakeMode === "respect_policy" && candidateSeats.length > 0) {
          const notes: string[] = [];
          if (wokenHandles.length > 0) {
            notes.push(`Woke ${wokenHandles.map((h) => `@${h}`).join(", ")}`);
          }
          if (proposed.length > 0) {
            notes.push(
              `held ${proposed.map((s) => `@${s.handle}`).join(", ")} (letCook/policy/budget)`,
            );
          }
          if (failedHandles.length > 0) {
            notes.push(`failed to deliver to ${failedHandles.map((h) => `@${h}`).join(", ")}`);
          }
          policyNote = notes.length > 0 ? `${notes.join("; ")}.` : policyNote;
        }

        yield* publishUpdate(room.id);
        return {
          entry: persistedEntry,
          wokenHandles,
          proposedHandles: proposed.map((s) => s.handle),
          policyNote,
        };
      },
    );

    const agentFeedLead: RoomServiceShape["agentFeedLead"] = Effect.fn("RoomService.agentFeedLead")(
      function* (input) {
        const room = yield* store.getRoom(input.roomId);
        if (room === null) {
          return yield* new ProjectRoomError({
            code: "not_found",
            message: `Project room ${input.roomId} not found.`,
          });
        }
        const seats = yield* store.listSeats(room.id);
        const caller = seats.find(
          (s) =>
            s.threadId === input.callerThreadId &&
            s.environmentId === (input.callerEnvironmentId ?? localEnvironmentId),
        );
        const lead = seats.find((s) => s.seatId === room.leadSeatId);
        if (!caller || !lead) {
          return yield* new ProjectRoomError({
            code: "not_found",
            message: "Caller or lead seat not found in room.",
          });
        }

        const now = yield* nowIso;
        // Agents can NEVER mid-turn steer a lead whose letCook protection is enabled.
        const effectiveMode: RoomFeedLeadMode =
          input.mode === "steer" && lead.letCook ? "queue_on_finish" : input.mode;

        if (input.pinToWhiteboard === true || effectiveMode === "passive_pin") {
          yield* store.appendWhiteboardPin({
            roomId: room.id,
            entryText: `[@${caller.handle}] ${input.summary.trim()}`,
            maxChars: ROOM_WHITEBOARD_MAX_CHARS,
            now,
          });
        }

        const guard =
          effectiveMode === "passive_pin"
            ? { allowed: false as const, reason: null }
            : yield* checkAndReserveAgentWake({
                room,
                caller,
                target: lead,
                now,
                deliveryIntent: effectiveMode === "queue_on_finish" ? "queue_on_finish" : "steer",
              });
        const requiresOwnerApproval = effectiveMode !== "passive_pin" && !guard.allowed;

        const entry = yield* store.appendEntry({
          roomId: room.id,
          kind: requiresOwnerApproval ? "handoff_proposal" : "lead_feed",
          fromSeatId: caller.seatId,
          fromHandle: caller.handle,
          toHandles: [lead.handle],
          wokenHandles: [],
          proposedWakeHandles: requiresOwnerApproval ? [lead.handle] : [],
          visibility: "room",
          sourceEnvironmentId: caller.environmentId,
          sourceThreadId: caller.threadId,
          sourceRunId: yield* sourceRun(caller, input.sourceRunId),
          artifactRefs: input.artifactRefs,
          text: input.summary,
          now,
        });

        let persistedEntry = entry;
        if (guard.allowed && effectiveMode !== "passive_pin") {
          const freshRoom = yield* store.getRoom(room.id);
          if (freshRoom === null || freshRoom.pausedAt != null) {
            yield* store.releaseHopBudget({ roomId: room.id, count: 1, now }).pipe(Effect.ignore);
          } else {
            yield* threads
              .sendToThread({
                projectId: lead.targetProjectId,
                commandId: (yield* nextId("cmd")) as CommandId,
                threadId: lead.threadId,
                messageId: (yield* nextId("msg")) as MessageId,
                text: input.summary,
                attachments: [],
                mode: effectiveMode === "steer" ? "steer" : "queue",
                createdBy: "agent",
                creationSource: "mcp",
              })
              .pipe(
                Effect.tapError(() =>
                  store.releaseHopBudget({ roomId: room.id, count: 1, now }).pipe(Effect.ignore),
                ),
                Effect.mapError((cause) =>
                  toOrchestrationError(
                    `Failed to deliver feed to room lead @${lead.handle}`,
                    cause,
                  ),
                ),
              );
            persistedEntry =
              (yield* store.updateEntryWokenHandles({
                entryId: entry.id,
                wokenHandles: [lead.handle],
              })) ?? entry;
          }
        }

        if (persistedEntry.wokenHandles.includes(lead.handle)) {
          yield* store
            .markSeatDispatchesReported({
              roomId: room.id,
              seatId: caller.seatId,
              runId: persistedEntry.sourceRunId,
            })
            .pipe(Effect.ignore);
        }

        yield* publishUpdate(room.id);
        const snapshot = yield* buildSnapshot(room.id);
        return { entry: persistedEntry, appliedMode: effectiveMode, snapshot };
      },
    );

    const agentSendSeat: RoomServiceShape["agentSendSeat"] = Effect.fn("RoomService.agentSendSeat")(
      function* (input) {
        const room = yield* store.getRoom(input.roomId);
        if (room === null) {
          return yield* new ProjectRoomError({
            code: "not_found",
            message: `Project room ${input.roomId} not found.`,
          });
        }
        const seats = yield* store.listSeats(room.id);
        const caller = seats.find(
          (s) =>
            s.threadId === input.callerThreadId &&
            s.environmentId === (input.callerEnvironmentId ?? localEnvironmentId),
        );
        const target = seats.find(
          (s) => s.handle.toLowerCase() === input.targetHandle.toLowerCase(),
        );
        if (!caller) {
          return yield* new ProjectRoomError({
            code: "not_found",
            message: `Calling thread ${input.callerThreadId} is not a seat in room ${room.id}.`,
          });
        }
        if (!target) {
          return yield* new ProjectRoomError({
            code: "not_found",
            message: `Seat @${input.targetHandle} not found in room.`,
          });
        }

        const assignment = input.assignment;
        const verifyAssignment =
          assignment &&
          Effect.gen(function* () {
            const card = yield* claimedCard(caller, assignment.taskboardTaskId);
            if (
              assignment.taskboardRevision !== undefined &&
              card?.revision !== assignment.taskboardRevision
            )
              return yield* new ProjectRoomError({
                code: "conflict",
                message: "Stale taskboard revision. Refresh before dispatch.",
              });
            if (card?.status !== "doing" || input.visibility === "room" || target.role === "lead") {
              return yield* new ProjectRoomError({
                code: "policy_blocked",
                message:
                  "A task brief requires a private delivery from the lead to a worker and a doing card claimed by this lead.",
              });
            }
            return card;
          });
        let text = input.text;
        if (assignment && verifyAssignment) {
          const card = yield* verifyAssignment;
          const { acceptance } = assignment;
          // Never forward board history, other workers' output or private notes.
          text = `[主持端 ${localEnvironmentId} 看板 #${card.id}]\n${input.text}\n验收要求：${acceptance}`;
        }
        const now = yield* nowIso;
        const guard = yield* checkAndReserveAgentWake({
          room,
          caller,
          target,
          now,
          deliveryIntent: "direct",
        });
        if (!guard.allowed) {
          const reasonMessage =
            guard.reason === "self_wake"
              ? "A seat cannot wake itself."
              : guard.reason === "room_paused"
                ? "Room is paused; agent wakes are blocked until resumed."
                : guard.reason === "human_only"
                  ? "Room wakePolicy is human_only; agents cannot wake seats directly."
                  : guard.reason === "bench_only"
                    ? "Room wakePolicy is bench_only; agents cannot wake the room lead directly. Use t3_room_feed_lead."
                    : guard.reason === "let_cook"
                      ? `Seat @${target.handle} has letCook protection enabled. Use t3_room_feed_lead or passive t3_room_post instead.`
                      : `Room hop budget (${room.hopBudgetPerHumanTurn}) exhausted since the last human message.`;
          return yield* new ProjectRoomError({
            code: "policy_blocked",
            message: reasonMessage,
          });
        }

        const entry = yield* store.appendEntry({
          roomId: room.id,
          kind: "agent_post",
          fromSeatId: caller.seatId,
          fromHandle: caller.handle,
          toHandles: [target.handle],
          wokenHandles: [],
          visibility: input.visibility ?? "private",
          injectToDelta: false,
          sourceThreadId: caller.threadId,
          text,
          now,
        });

        yield* maybeAutoRotateSeatIfNeeded(room, target).pipe(Effect.orElseSucceed(() => false));
        const delivered = yield* deliverToSeat({
          verifyAssignment,
          directorThreadId: caller.role === "lead" ? caller.threadId : undefined,
          seat: target,
          text,
          mode: input.deliveryMode ?? "auto",
          createdBy: "agent",
          creationSource: "mcp",
        }).pipe(
          Effect.tapError(() =>
            store.releaseHopBudget({ roomId: room.id, count: 1, now }).pipe(Effect.ignore),
          ),
        );

        if (caller.role === "lead" && target.role !== "lead") {
          yield* store
            .recordDispatch({
              roomId: room.id,
              round: room.currentRound ?? 0,
              seatId: target.seatId,
              seatHandle: target.handle,
              fromSeatId: caller.seatId,
              fromHandle: caller.handle,
              runId: delivered.runId,
              now,
            })
            .pipe(Effect.ignore);
        } else if (target.role === "lead" && caller.role !== "lead") {
          yield* store
            .markSeatDispatchesReported({
              roomId: room.id,
              seatId: caller.seatId,
            })
            .pipe(Effect.ignore);
        }

        const persistedEntry =
          (yield* store.updateEntryWokenHandles({
            entryId: entry.id,
            wokenHandles: [target.handle],
          })) ?? entry;

        yield* publishUpdate(room.id);
        return {
          entry: persistedEntry,
          targetHandle: target.handle,
          targetEnvironmentId: target.environmentId,
          targetThreadId: target.threadId,
          woken: true,
        };
      },
    );

    const stopRoom: RoomServiceShape["stopRoom"] = Effect.fn("RoomService.stopRoom")(
      function* (input) {
        const room = yield* store.getRoom(input.roomId);
        if (room === null) {
          return yield* new ProjectRoomError({
            code: "not_found",
            message: `Project room ${input.roomId} not found.`,
          });
        }
        const pauseNow = yield* nowIso;
        yield* store.updateRoom({
          roomId: room.id,
          pausedAt: room.pausedAt ?? pauseNow,
          pauseReason: room.pauseReason ?? "紧急全停",
          now: pauseNow,
        });
        invalidations.set(room.id, { reason: "paused" });
        const seats = yield* store.listSeats(room.id);
        const removedWaiters = writeLocks.removeWaitersForRoom(room.id);
        const removedWaiterCountBySeat = new Map<RoomSeatId, number>();
        for (const seatId of yield* store.cancelQueuedDeliveries(room.id)) {
          removedWaiterCountBySeat.set(seatId, (removedWaiterCountBySeat.get(seatId) ?? 0) + 1);
        }
        for (const w of removedWaiters) {
          removedWaiterCountBySeat.set(w.seatId, (removedWaiterCountBySeat.get(w.seatId) ?? 0) + 1);
        }
        const interruptedHandles: string[] = [];
        const results: ProjectRoomSeatStopResult[] = [];
        for (const seat of seats) {
          let outcome: ProjectRoomSeatStopResult["outcome"];
          let message: string | undefined;
          let cancelledQueuedCount = removedWaiterCountBySeat.get(seat.seatId) ?? 0;
          if (seat.environmentId !== localEnvironmentId) {
            const remoteOutcome = yield* Effect.gen(function* () {
              const { links, mcp } = yield* requirePeerServices();
              yield* links.resolve(seat.environmentId);
              const res = yield* mcp.call({
                environmentId: seat.environmentId,
                tool: "t3_thread_interrupt",
                arguments: { threadId: seat.threadId, stop: true },
                limits: peerCallLimits(seat),
                success: Schema.Unknown,
              });
              if (res != null && typeof res === "object") {
                const status =
                  "status" in res && typeof res.status === "string"
                    ? res.status
                    : "type" in res && typeof res.type === "string"
                      ? res.type
                      : "";
                const remoteQueued =
                  "cancelledQueuedCount" in res &&
                  typeof res.cancelledQueuedCount === "number" &&
                  Number.isFinite(res.cancelledQueuedCount)
                    ? Math.max(0, Math.floor(res.cancelledQueuedCount))
                    : 0;
                if (
                  status === "no_active_run" ||
                  status === "already_terminal" ||
                  status === "idle"
                ) {
                  return {
                    outcome: (remoteQueued > 0
                      ? "stopped"
                      : "idle") as ProjectRoomSeatStopResult["outcome"],
                    cancelledQueuedCount: remoteQueued,
                    message: undefined as string | undefined,
                  };
                }
                if (
                  status === "interrupt_requested" ||
                  status === "interrupted" ||
                  status === "cancelled" ||
                  status === "completed" ||
                  status === "failed" ||
                  status === "rolled_back"
                ) {
                  return {
                    outcome: "stopped" as ProjectRoomSeatStopResult["outcome"],
                    cancelledQueuedCount: remoteQueued,
                    message: undefined as string | undefined,
                  };
                }
              }
              return {
                outcome: "unknown" as ProjectRoomSeatStopResult["outcome"],
                cancelledQueuedCount: 0,
                message: "Unexpected remote stop response status.",
              };
            }).pipe(
              Effect.catch((cause) =>
                Effect.succeed({ ...classifyStopError(cause), cancelledQueuedCount: 0 }),
              ),
            );
            outcome = remoteOutcome.outcome;
            cancelledQueuedCount += remoteOutcome.cancelledQueuedCount;
            message = remoteOutcome.message;
          } else {
            const records = yield* threads
              .getThreadRecords(seat.threadId, ["runs"])
              .pipe(Effect.orElseSucceed(() => null));
            const queuedRuns = (records?.runs ?? []).filter((r) => r.status === "queued");
            const activeRuns = (records?.runs ?? []).filter(
              (r) => isRunLive(r) && r.status !== "queued",
            );
            let stoppedAny = false;
            let firstFailure: {
              readonly outcome: ProjectRoomSeatStopResult["outcome"];
              readonly message: string | undefined;
            } | null = null;
            for (const q of queuedRuns) {
              const qExit = yield* Effect.exit(
                threads.interruptThread({
                  projectId: seat.targetProjectId,
                  threadId: seat.threadId,
                  runId: q.id,
                  commandId: (yield* nextId("cmd")) as CommandId,
                  reason: "Project room emergency stopped by owner.",
                }),
              );
              if (Exit.isSuccess(qExit)) {
                if (qExit.value.type === "interrupt_requested") {
                  cancelledQueuedCount += 1;
                  stoppedAny = true;
                }
              } else {
                const classified = classifyStopError(qExit.cause);
                if (classified.outcome !== "idle" && firstFailure === null) {
                  firstFailure = classified;
                }
              }
            }
            if (activeRuns.length > 0) {
              for (const act of activeRuns) {
                const aExit = yield* Effect.exit(
                  threads.interruptThread({
                    projectId: seat.targetProjectId,
                    threadId: seat.threadId,
                    runId: act.id,
                    commandId: (yield* nextId("cmd")) as CommandId,
                    reason: "Project room emergency stopped by owner.",
                  }),
                );
                if (Exit.isSuccess(aExit)) {
                  if (aExit.value.type === "interrupt_requested") {
                    stoppedAny = true;
                  }
                } else {
                  const classified = classifyStopError(aExit.cause);
                  if (classified.outcome !== "idle" && firstFailure === null) {
                    firstFailure = classified;
                  }
                }
              }
            } else if (records === null) {
              const fallbackExit = yield* Effect.exit(
                threads.interruptThread({
                  projectId: seat.targetProjectId,
                  threadId: seat.threadId,
                  commandId: (yield* nextId("cmd")) as CommandId,
                  reason: "Project room emergency stopped by owner.",
                }),
              );
              if (Exit.isSuccess(fallbackExit)) {
                if (fallbackExit.value.type === "interrupt_requested") {
                  stoppedAny = true;
                }
              } else {
                const classified = classifyStopError(fallbackExit.cause);
                if (classified.outcome !== "idle" && firstFailure === null) {
                  firstFailure = classified;
                }
              }
            }
            if (firstFailure !== null) {
              outcome = firstFailure.outcome;
              message = firstFailure.message;
            } else if (stoppedAny || cancelledQueuedCount > 0) {
              outcome = "stopped";
              yield* releaseWriteLock(seat.seatId);
            } else {
              outcome = "idle";
              yield* releaseWriteLock(seat.seatId);
            }
          }
          if (outcome === "stopped") {
            interruptedHandles.push(seat.handle);
          }
          results.push({
            seatId: seat.seatId,
            handle: seat.handle,
            environmentId: seat.environmentId,
            threadId: seat.threadId,
            outcome,
            ...(cancelledQueuedCount > 0 ? { cancelledQueuedCount } : {}),
            ...(message === undefined ? {} : { message }),
          });
        }
        yield* drainWriteLockWaiters;
        const cancelledWorkflowRunIds: string[] = [];
        const failedWorkflowRunIds: string[] = [];
        const bridgeExit = yield* Effect.exit(
          makeOptionalRoomWorkflowBridge({
            roomStore: store,
            localEnvironmentId,
            threads,
          }),
        );
        if (Exit.isFailure(bridgeExit)) {
          failedWorkflowRunIds.push("workflow_bridge_unavailable");
        } else if (bridgeExit.value !== null) {
          const bridge = bridgeExit.value;
          const linkedExit = yield* Effect.exit(
            bridge.listWorkflows({
              roomId: room.id,
              includeAll: true,
              throwOnLookupError: true,
            }),
          );
          if (Exit.isFailure(linkedExit)) {
            failedWorkflowRunIds.push("workflow_list_failed");
          } else {
            for (const item of linkedExit.value) {
              if (item.lookupFailed) {
                failedWorkflowRunIds.push(item.link.workflowRunId);
                continue;
              }
              const st = item.run?.status;
              if (st === "running" || st === "waiting" || st === "paused") {
                const cancelExit = yield* Effect.exit(
                  bridge.cancelWorkflow({
                    roomId: room.id,
                    runId: item.link.workflowRunId,
                    reason: "Project room emergency stopped by owner.",
                  }),
                );
                if (Exit.isSuccess(cancelExit)) {
                  const verifiedStatus = cancelExit.value.run.status;
                  if (verifiedStatus === "cancelled" || verifiedStatus === "stopped") {
                    cancelledWorkflowRunIds.push(item.link.workflowRunId);
                  } else {
                    failedWorkflowRunIds.push(item.link.workflowRunId);
                  }
                } else {
                  failedWorkflowRunIds.push(item.link.workflowRunId);
                }
              }
            }
          }
        }
        const problemResults = results.filter(
          (r) => r.outcome === "failed" || r.outcome === "unknown",
        );
        const allStopped = problemResults.length === 0 && failedWorkflowRunIds.length === 0;
        const now = yield* nowIso;
        if (!allStopped) {
          const failureLabel =
            failedWorkflowRunIds.length > 0
              ? "部分席位或工作流停止失败/状态未知"
              : "部分席位停止失败或状态未知";
          yield* store.appendEntry({
            roomId: room.id,
            kind: "system",
            fromHandle: "system",
            toHandles: [],
            wokenHandles: [],
            visibility: "room",
            text: `${failureLabel}：${[
              ...problemResults.map(
                (r) => `@${r.handle}（${r.outcome === "unknown" ? "未知" : "失败"}）`,
              ),
              ...failedWorkflowRunIds.map((id) => `Workflow:${id}`),
            ].join("、")}。`,
            now,
          });
        } else {
          const parts: string[] = ["已紧急全停并冻结派发"];
          if (interruptedHandles.length > 0) {
            parts.push(`中断 ${interruptedHandles.map((h) => `@${h}`).join("、")}`);
          }
          if (cancelledWorkflowRunIds.length > 0) {
            parts.push(`取消工作流 ${cancelledWorkflowRunIds.length} 条`);
          }
          yield* store.appendEntry({
            roomId: room.id,
            kind: "system",
            fromHandle: "system",
            toHandles: [],
            wokenHandles: [],
            visibility: "room",
            text: `${parts.join("；")}。`,
            now,
          });
        }
        yield* publishUpdate(room.id);
        const snapshot = yield* buildSnapshot(room.id);
        return {
          interruptedHandles,
          results,
          cancelledWorkflowRunIds,
          failedWorkflowRunIds,
          allStopped,
          snapshot,
        };
      },
    );

    const archiveRoom: RoomServiceShape["archiveRoom"] = Effect.fn("RoomService.archiveRoom")(
      function* (input) {
        const room = yield* store.getRoom(input.roomId);
        if (room === null) {
          return yield* new ProjectRoomError({
            code: "not_found",
            message: `Project room ${input.roomId} not found.`,
          });
        }
        const seats = yield* store.listSeats(input.roomId);
        const remoteSeats = seats.filter((s) => s.environmentId !== localEnvironmentId);
        const leadHandle = seats.find((s) => s.seatId === room.leadSeatId)?.handle ?? "lead";
        // Restore MUST re-register remote bindings fail-closed before reactivating the room.
        if (!input.archived) {
          for (const remoteSeat of remoteSeats) {
            yield* bindRemoteSeatOnPeer({ room, seat: remoteSeat, leadHandle });
          }
        }
        const now = yield* nowIso;
        // Archive NEVER deletes worktrees and NEVER closes TaskBoard tasks.
        yield* store.updateRoom({
          roomId: input.roomId,
          archivedAt: input.archived ? now : null,
          now,
        });
        if (input.archived) invalidations.set(room.id, { reason: "archived" });
        if (input.archived) {
          for (const seat of remoteSeats) yield* cancelTransfer(seat.seatId);
          yield* drainWriteLockWaiters;
          for (const remoteSeat of remoteSeats) {
            yield* setRemoteSeatBindingActiveOnPeer({ seat: remoteSeat, isActive: false }).pipe(
              Effect.catch((cause) =>
                Effect.logWarning("Failed to deactivate remote seat binding on archive", {
                  roomId: room.id,
                  seatId: remoteSeat.seatId,
                  cause,
                }),
              ),
            );
          }
        } else {
          yield* reconcileInFlightHandoffs().pipe(Effect.ignore);
        }
        yield* publishUpdate(input.roomId);
        return yield* buildSnapshot(input.roomId);
      },
    );

    const sendSeatAttempt = Effect.fn("RoomService.sendSeat")(function* (
      input: ProjectRoomSendSeatInput,
      epoch: Invalidation | undefined,
    ) {
      const room = yield* store.getRoom(input.roomId);
      if (room === null) {
        return yield* new ProjectRoomError({
          code: "not_found",
          message: `Project room ${input.roomId} not found.`,
        });
      }
      const seats = yield* store.listSeats(room.id);
      const seat = seats.find((s) => s.seatId === input.seatId);
      if (seat === undefined) {
        return yield* new ProjectRoomError({
          code: "not_found",
          attachmentFailure: "removed",
          message: `Seat ${input.seatId} not found in room ${room.id}.`,
        });
      }
      const clientRequestId =
        input.clientRequestId !== undefined && input.clientRequestId.trim().length > 0
          ? input.clientRequestId.trim()
          : undefined;
      if (input.attachments?.length && seat.environmentId !== localEnvironmentId) {
        if (
          room.archivedAt ||
          (epoch !== invalidations.get(room.id) &&
            invalidations.get(room.id)?.reason === "archived")
        )
          return yield* attachmentError("archived", "Room archived.");
        if (room.pausedAt || epoch !== invalidations.get(room.id)) return yield* pausedError();
      }
      const target = ["direct", seat.seatId];
      const digest = requestDigest(
        target,
        input.text,
        attachmentsToArtifactRefs(input.attachments),
      );
      const existing = clientRequestId
        ? yield* store.findEntryByClientRequestId(room.id, clientRequestId)
        : null;
      if (
        existing &&
        (existing.sourceThreadId !== seat.threadId ||
          (existing.requestDigest ??
            (existing.sourceThreadId === seat.threadId && existing.toHandles.includes(seat.handle)
              ? requestDigest(target, existing.text, existing.artifactRefs ?? [])
              : null)) !== digest)
      )
        return yield* mismatch();
      const receipt = clientRequestId
        ? pendingReceipts.get(ownerRequestKey(room.id, clientRequestId))
        : undefined;
      if (receipt && !existing && receipt.digest !== digest) return yield* mismatch();
      if (receipt?.pairingId && Option.isSome(peerLinksOpt)) {
        const peer = yield* peerLinksOpt.value
          .resolve(seat.environmentId)
          .pipe(Effect.orElseSucceed(() => null));
        if (
          peer &&
          (peer.pairingId !== receipt.pairingId ||
            receipt.target !== requestDigest([seat.environmentId, seat.threadId], "", []))
        )
          return yield* linkAttachmentFailure("pairing_changed");
      }
      const entry = yield* receiveOwner(
        room,
        [seat],
        existing,
        input.text,
        input.attachments ?? [],
        digest,
        clientRequestId,
        "private",
        input,
      );
      return {
        seatId: seat.seatId,
        environmentId: seat.environmentId,
        threadId: seat.threadId,
        handle: seat.handle,
        delivered: entry.wokenHandles.includes(seat.handle),
        queued: entry.queuedHandles?.includes(seat.handle) ?? false,
        runId: entry.sourceRunId,
        entry,
      };
    }, Effect.scoped);
    // Concurrent copies of one request must observe stops that happen while waiting for its lock.
    const sendSeat: RoomServiceShape["sendSeat"] = (input) =>
      Effect.suspend(() =>
        serializeOwnerSend(sendSeatAttempt(input, invalidations.get(input.roomId)), input),
      );

    const handoffSeat: RoomServiceShape["handoffSeat"] = Effect.fn("RoomService.handoffSeat")(
      function* (input) {
        const room = yield* store.getRoom(input.roomId);
        if (room === null) {
          return yield* new ProjectRoomError({
            code: "not_found",
            message: `Project room ${input.roomId} not found.`,
          });
        }
        if (room.archivedAt !== null) {
          return yield* new ProjectRoomError({
            code: "policy_blocked",
            message: "Cannot hand off a seat in an archived room. Restore the room first.",
          });
        }
        if (input.actor === "agent" && room.pausedAt != null) {
          return yield* new ProjectRoomError({
            code: "policy_blocked",
            message: "Room is paused; agent handoff is blocked until resumed.",
          });
        }
        const seats = yield* store.listSeats(room.id);
        const seat = seats.find((s) => s.seatId === input.seatId);
        if (seat === undefined) {
          return yield* new ProjectRoomError({
            code: "not_found",
            message: `Seat ${input.seatId} not found in room ${room.id}.`,
          });
        }

        const expectedGeneration = seat.contextGeneration ?? 1;
        // Reject conflicting handoff requests BEFORE writing any handoff card or pending fields.
        if (seat.handoffInFlightGen != null) {
          return yield* new ProjectRoomError({
            code: "conflict",
            message: `Seat @${seat.handle} already has a handoff in flight (${seat.handoffClientRequestId ?? "pending"}).`,
          });
        }

        const policyDefault =
          seat.contextPolicy?.defaultDispatchContext ?? room.contextPolicy?.defaultDispatchContext;
        const contextMode: "handoff" | "clean" =
          input.contextMode ?? (policyDefault === "clean" ? "clean" : "handoff");
        const reserveNow = yield* nowIso;

        // Capture current provider thread/turn boundary and pending approval state BEFORE switching generation.
        let boundaryProviderThreadId: string | null = null;
        let boundaryTurnOrdinal: number | null = null;
        let hasPendingApproval = false;
        if (seat.environmentId === localEnvironmentId) {
          const preRecords = yield* threads
            .getThreadRecords(seat.threadId, [
              "providerThreads",
              "providerTurns",
              "runtimeRequests",
            ])
            .pipe(Effect.orElseSucceed(() => null));
          const activePt = resolveActiveProviderThread(preRecords);
          boundaryProviderThreadId = activePt?.id ?? null;
          if (activePt !== null && preRecords !== null) {
            const ptTurns = (preRecords.providerTurns ?? []).filter(
              (t) => t.providerThreadId === activePt.id,
            );
            const maxOrd = ptTurns.reduce((max, t) => Math.max(max, t.ordinal), -1);
            boundaryTurnOrdinal = maxOrd >= 0 ? maxOrd : null;
          }
          hasPendingApproval =
            preRecords?.runtimeRequests?.some((r) => r.status === "pending") ?? false;
        } else {
          const cached = remoteSeatCache.get(seat.seatId);
          boundaryProviderThreadId = cached?.activeProviderThreadId ?? null;
          boundaryTurnOrdinal = cached?.contextTurnOrdinal ?? null;
          hasPendingApproval = (cached?.pendingRefs.length ?? 0) > 0;
        }

        // Phase 1: Prepare structured SeatHandoffCard in memory first (written atomically inside reservation/defer txn).
        let persistedCard: SeatHandoffCard | null = null;
        let promptText: string;
        if (contextMode === "clean") {
          promptText = buildCleanDispatchPrompt({
            seat,
            task: input.note ?? "",
            artifactRefs: input.artifactRefs,
          });
        } else {
          const ownEntries = yield* store.listEntries({
            roomId: room.id,
            fromSeatId: seat.seatId,
            limit: 20,
            latest: true,
          });
          const rotationReason =
            input.rotationReason ?? (input.isAutoRotation === true ? input.note : undefined);
          persistedCard = input.handoffCard
            ? buildBoundedSeatHandoffCard({
                card: {
                  ...input.handoffCard,
                  ...(rotationReason === undefined ? {} : { rotationReason }),
                },
                generation: expectedGeneration,
                now: reserveNow,
              })
            : deriveFallbackSeatHandoffCard({
                seat,
                entries: ownEntries,
                note: input.isAutoRotation === true ? undefined : input.note,
                rotationReason,
                isAutoRotation: input.isAutoRotation,
                generation: expectedGeneration,
                now: reserveNow,
                artifactRefs: input.artifactRefs,
              });
          promptText = buildHandoffCapsuleV2({
            room,
            seat,
            card: persistedCard,
            directorWork: yield* directorWork(seat),
            note: input.isAutoRotation === true ? undefined : input.note,
          });
        }

        // Never force-clear a seat that has pending approvals; defer atomically preserving full original request.
        if (hasPendingApproval) {
          yield* store.deferSeatHandoff({
            roomId: room.id,
            seatId: seat.seatId,
            mode: contextMode,
            note: input.isAutoRotation === true ? null : (input.note ?? null),
            isAuto: input.isAutoRotation === true,
            rotationReason:
              input.rotationReason ?? (input.isAutoRotation === true ? (input.note ?? null) : null),
            handoffCard: contextMode === "handoff" ? persistedCard : undefined,
            pendingCardInput: input.handoffCard ?? null,
            artifactRefs: input.artifactRefs ?? null,
          });
          const deferredEntry = yield* store.appendEntry({
            roomId: room.id,
            kind: "system",
            fromSeatId: seat.seatId,
            fromHandle: seat.handle,
            toHandles: [],
            wokenHandles: [],
            visibility: "room",
            sourceThreadId: seat.threadId,
            injectToDelta: false,
            text: `@${seat.name || seat.handle} 存在待审批项，已记录待换班标记（G${expectedGeneration}，待空闲后执行）。`,
            now: reserveNow,
          });
          yield* publishUpdate(room.id);
          const snapshot = yield* buildSnapshot(room.id);
          return {
            seatId: seat.seatId,
            contextGeneration: expectedGeneration,
            status: "queued" as const,
            runId: null,
            contextMode,
            handoffCard: persistedCard,
            entry: deferredEntry,
            snapshot,
          };
        }

        const latestSeq = yield* store.getLatestSeq(room.id);
        const safeCursorSeq =
          contextMode === "clean"
            ? seat.lastSeenSeq
            : yield* store.computeSafeCursorSeq({
                roomId: room.id,
                seat,
                deliveredSeqs: [],
                upToSeq: latestSeq,
              });

        // Fresh attemptId per new attempt so retries after explicit failure/cancel never replay stale receipts.
        const attemptId = yield* nextId("att");
        const clientRequestId = `room_handoff:${room.id}:${seat.seatId}:g${expectedGeneration}:${attemptId}`;
        const expectedMessageId = `${clientRequestId}:msg`;

        // Atomically reserve + persist card + pending metadata in ONE SQLite transaction.
        yield* store.reserveSeatHandoff({
          roomId: room.id,
          seatId: seat.seatId,
          expectedGeneration,
          clientRequestId,
          attemptId,
          pendingSeq: safeCursorSeq,
          handoffCard: contextMode === "handoff" ? persistedCard : undefined,
          pendingMode: contextMode,
          pendingNote: input.note ?? null,
          pendingCardInput: input.handoffCard ?? null,
          pendingArtifactRefs: input.artifactRefs ?? null,
          now: reserveNow,
        });

        if (contextMode === "clean") {
          yield* store.registerCleanMessage({
            roomId: room.id,
            seatId: seat.seatId,
            messageId: expectedMessageId,
            now: reserveNow,
          });
        }

        const deliveryExit = yield* Effect.exit(
          deliverToSeat({
            seat,
            text: promptText,
            mode: "queue",
            freshContext: true,
            createdBy: input.actor === "agent" ? "agent" : "user",
            creationSource: input.actor === "agent" ? "mcp" : "web",
            clientRequestId,
          }),
        );
        if (Exit.isFailure(deliveryExit)) {
          const cause = deliveryExit.cause;
          const squashed =
            cause.reasons.length === 1 && cause.reasons[0]?._tag === "Fail"
              ? cause.reasons[0].error
              : cause;
          // Explicit failures release the reservation & clean marker immediately; unknown/timeout outcomes keep them for reconciliation.
          if (!isUnknownOutcomeError(squashed)) {
            if (contextMode === "clean") {
              yield* store
                .clearCleanMessage({ seatId: seat.seatId, messageId: expectedMessageId })
                .pipe(Effect.ignore);
            }
            yield* store
              .releaseSeatHandoff({
                roomId: room.id,
                seatId: seat.seatId,
                clientRequestId,
                attemptId,
                clearPending: true,
              })
              .pipe(Effect.ignore);
          }
          return yield* Effect.failCause(cause);
        }

        const delivered = deliveryExit.value;
        const now = yield* nowIso;
        yield* store
          .touchSeatLastActive({ roomId: room.id, seatId: seat.seatId, at: now })
          .pipe(Effect.ignore);

        if (delivered.runId !== null) {
          yield* store
            .markSeatHandoffQueued({
              roomId: room.id,
              seatId: seat.seatId,
              clientRequestId,
              attemptId,
              runId: delivered.runId,
              pendingSeq: safeCursorSeq,
            })
            .pipe(Effect.ignore);
          if (contextMode === "clean") {
            yield* store
              .bindCleanMessageRun({
                seatId: seat.seatId,
                messageId: expectedMessageId,
                runId: delivered.runId,
              })
              .pipe(Effect.ignore);
          }
        }

        // Immediately re-read local run status after binding runId to close the race where a run finishes
        // before markSeatHandoffQueued writes. NEVER commit new generation merely on delivery === "started".
        let immediateStatus: string | null = null;
        if (seat.environmentId === localEnvironmentId && delivered.runId !== null) {
          const postRecords = yield* threads
            .getThreadRecords(seat.threadId, ["runs", "providerThreads", "providerTurns"])
            .pipe(Effect.orElseSucceed(() => null));
          const boundRun = postRecords?.runs.find((r) => r.id === delivered.runId);
          if (boundRun !== undefined) {
            immediateStatus = boundRun.status;
            if (
              boundRun.status === "completed" ||
              boundRun.status === "failed" ||
              boundRun.status === "interrupted" ||
              boundRun.status === "cancelled" ||
              boundRun.status === "rolled_back"
            ) {
              const activePt = resolveActiveProviderThread(postRecords);
              const ptTurns =
                activePt && postRecords
                  ? (postRecords.providerTurns ?? []).filter(
                      (t) => t.providerThreadId === activePt.id,
                    )
                  : [];
              const maxOrd = ptTurns.reduce((max, t) => Math.max(max, t.ordinal), -1);
              const refreshedSeat = (yield* store.listSeats(room.id)).find(
                (s) => s.seatId === seat.seatId,
              );
              if (refreshedSeat !== undefined) {
                yield* finalizeQueuedHandoffIfReady({
                  room,
                  seat: refreshedSeat,
                  observedStatus: boundRun.status,
                  activeProviderThreadId: activePt?.id ?? boundaryProviderThreadId,
                  turnOrdinal: maxOrd >= 0 ? maxOrd : boundaryTurnOrdinal,
                });
              }
              if (boundRun.status === "completed") {
                const latestEntries = yield* store.listEntries({
                  roomId: room.id,
                  limit: 1,
                  latest: true,
                });
                const commitEntry = latestEntries.at(-1);
                yield* publishUpdate(room.id);
                const snapshot = yield* buildSnapshot(room.id);
                const updatedSeat = snapshot.seats.find((s) => s.seatId === seat.seatId);
                return {
                  seatId: seat.seatId,
                  contextGeneration: updatedSeat?.contextGeneration ?? expectedGeneration + 1,
                  status: "completed" as const,
                  runId: delivered.runId,
                  clientRequestId,
                  attemptId,
                  contextMode,
                  handoffCard: contextMode === "clean" ? null : persistedCard,
                  entry: commitEntry!,
                  snapshot,
                };
              }
              yield* publishUpdate(room.id);
              return yield* new ProjectRoomError({
                code: "orchestration_error",
                message: `Handoff run ${delivered.runId} ended with status "${boundRun.status}"; reservation released at G${expectedGeneration}.`,
              });
            }
          }
        }

        const honestStatus: "queued" | "started" =
          delivered.delivery === "queued" || immediateStatus === "queued" ? "queued" : "started";
        const inFlightEntry = yield* store.appendEntry({
          roomId: room.id,
          kind: "system",
          fromSeatId: seat.seatId,
          fromHandle: seat.handle,
          toHandles: [],
          wokenHandles: [],
          visibility: "room",
          sourceThreadId: seat.threadId,
          sourceRunId: delivered.runId as RunId | null,
          injectToDelta: false,
          text: `@${seat.name || seat.handle} ${contextMode === "clean" ? "纯净新会话" : "轻装接棒"}${honestStatus === "queued" ? "已排队" : "已启动"}（G${expectedGeneration}，待完成确认）。`,
          now,
        });
        yield* publishUpdate(room.id);
        const snapshot = yield* buildSnapshot(room.id);
        return {
          seatId: seat.seatId,
          contextGeneration: expectedGeneration,
          status: honestStatus,
          runId: delivered.runId,
          clientRequestId,
          attemptId,
          contextMode,
          handoffCard: persistedCard,
          entry: inFlightEntry,
          snapshot,
        };
      },
    );

    const maybeAutoRotateSeatIfNeeded = Effect.fn("RoomService.maybeAutoRotateSeatIfNeeded")(
      function* (
        room: ProjectRoom,
        seat: ProjectRoomSeat,
        options?: { readonly isBackgroundSweep?: boolean | undefined },
      ) {
        if (room.archivedAt !== null || room.pausedAt != null) return false;
        if (seat.handoffInFlightGen != null) return false;

        let hasActiveRun = false;
        let hasPendingApproval = false;
        let usedTokens: number | null = null;
        let modelMaxTokens: number | null = null;

        if (seat.environmentId === localEnvironmentId) {
          const status = yield* localSeatStatus(room, seat);
          if (!status.thread) return false;
          hasActiveRun = status.activity.state === "cooking" || status.activity.state === "working";
          hasPendingApproval = status.activity.state === "waiting_owner";
          const watermark = status.contextWatermark;
          usedTokens = watermark.usedTokens;
          modelMaxTokens = watermark.maxTokens;
        } else {
          const cached = remoteSeatCache.get(seat.seatId);
          if (cached === undefined) return false;
          hasActiveRun = cached.state === "working" || cached.state === "cooking";
          hasPendingApproval = cached.state === "waiting_owner" || cached.pendingRefs.length > 0;
          usedTokens = cached.contextWatermark.usedTokens;
          modelMaxTokens = cached.contextWatermark.maxTokens;
        }

        const nowMs = yield* Clock.currentTimeMillis;
        const lifecycle = evaluateSeatContextLifecycle({
          roomPolicy: room.contextPolicy,
          seatPolicy: seat.contextPolicy,
          usedTokens,
          modelMaxTokens,
          lastActiveAt: seat.lastActiveAt ?? seat.contextBoundaryAt ?? seat.createdAt,
          nowMs,
          includeNewLocalDay: options?.isBackgroundSweep !== true,
        });

        const hasExistingPending = seat.pendingHandoffMode != null;
        const shouldRotate = lifecycle.action === "rotate" || hasExistingPending;
        if (!shouldRotate) return false;

        // Preserve any explicit deferred request fields and auto-rotation semantics.
        const mode: "handoff" | "clean" = seat.pendingHandoffMode ?? "handoff";
        const isAutoRotation = hasExistingPending ? seat.pendingHandoffIsAuto === true : true;
        const reasonText = hasExistingPending
          ? isAutoRotation
            ? (seat.pendingHandoffRotationReason ?? seat.pendingHandoffNote ?? undefined)
            : (seat.pendingHandoffNote ?? undefined)
          : lifecycle.reason === "hard_tokens"
            ? `上下文触达硬上限（${usedTokens}/${lifecycle.hardLimitTokens} tokens）自动换班`
            : lifecycle.reason === "new_local_day"
              ? "跨本地自然日首次接单自动换班"
              : "满足空闲轮换条件自动换班";

        if (hasActiveRun || hasPendingApproval) {
          if (!hasExistingPending) {
            yield* store
              .setSeatPendingHandoff({
                roomId: room.id,
                seatId: seat.seatId,
                mode,
                note: null,
                isAuto: true,
                rotationReason: reasonText ?? null,
              })
              .pipe(Effect.ignore);
          }
          return false;
        }

        const exit = yield* Effect.exit(
          handoffSeat({
            roomId: room.id,
            seatId: seat.seatId,
            contextMode: mode,
            ...(isAutoRotation
              ? { rotationReason: reasonText, isAutoRotation: true }
              : reasonText === undefined
                ? {}
                : { note: reasonText }),
            ...(seat.pendingHandoffCard != null ? { handoffCard: seat.pendingHandoffCard } : {}),
            ...(seat.pendingHandoffArtifactRefs != null
              ? { artifactRefs: seat.pendingHandoffArtifactRefs }
              : {}),
          }),
        );
        return Exit.isSuccess(exit);
      },
    );

    const maybeRecordWatermarkAlert = Effect.fn("RoomService.maybeRecordWatermarkAlert")(function* (
      room: ProjectRoom,
      seat: ProjectRoomSeat,
    ) {
      if (seat.environmentId !== localEnvironmentId) return false;
      const records = yield* threads
        .getThreadRecords(seat.threadId, ["providerThreads", "providerTurns"])
        .pipe(Effect.orElseSucceed(() => null));
      if (records === null) return false;
      const prelim = deriveSeatContextWatermark({
        contextGeneration: seat.contextGeneration ?? 1,
        activeProviderThreadId: records.thread.activeProviderThreadId ?? null,
        boundaryProviderThreadId: seat.contextBoundaryProviderThreadId,
        boundaryTurnOrdinal: seat.contextBoundaryTurnOrdinal,
        boundaryAt: seat.contextBoundaryAt,
        providerThreads: records.providerThreads,
        providerTurns: records.providerTurns ?? [],
      });
      const nowMs = yield* Clock.currentTimeMillis;
      const thresholds = evaluateSeatContextLifecycle({
        roomPolicy: room.contextPolicy,
        seatPolicy: seat.contextPolicy,
        usedTokens: prelim.usedTokens,
        modelMaxTokens: prelim.maxTokens,
        lastActiveAt: seat.lastActiveAt,
        nowMs,
      });
      const watermark = deriveSeatContextWatermark({
        contextGeneration: seat.contextGeneration ?? 1,
        warnLimitTokens: thresholds.warnLimitTokens,
        hardLimitTokens: thresholds.hardLimitTokens,
        activeProviderThreadId: records.thread.activeProviderThreadId ?? null,
        boundaryProviderThreadId: seat.contextBoundaryProviderThreadId,
        boundaryTurnOrdinal: seat.contextBoundaryTurnOrdinal,
        boundaryAt: seat.contextBoundaryAt,
        providerThreads: records.providerThreads,
        providerTurns: records.providerTurns ?? [],
      });
      if (watermark.level !== "warn" && watermark.level !== "urgent") {
        return false;
      }
      const pct = watermark.ratio === null ? 0 : Math.round(watermark.ratio * 100);
      const text =
        watermark.level === "urgent"
          ? `@${seat.name || seat.handle} 上下文水位偏高（${pct}%，G${watermark.contextGeneration}），建议尽快轻装接棒。`
          : `@${seat.name || seat.handle} 上下文水位提醒（${pct}%，G${watermark.contextGeneration}），可按需轻装接棒。`;
      const now = yield* nowIso;
      const inserted = yield* store
        .recordWatermarkAlertOnce({
          roomId: room.id,
          seatId: seat.seatId,
          level: watermark.level,
          generation: watermark.contextGeneration,
          text,
          now,
        })
        .pipe(Effect.orElseSucceed(() => null));
      return inserted !== null;
    });

    const settleFallbackForRun = Effect.fn("RoomService.settleFallbackForRun")(function* (input: {
      readonly room: ProjectRoom;
      readonly seat: ProjectRoomSeat;
      readonly runId: RunId;
      readonly runStatus: "completed" | "failed" | "interrupted";
      readonly summaryText: string;
      readonly now: IsoDateTime;
    }) {
      if (
        input.seat.role === "lead" ||
        input.room.pausedAt != null ||
        input.room.archivedAt !== null ||
        input.room.wakePolicy !== "assisted"
      ) {
        return false;
      }
      const claimed = yield* store
        .claimFallbackDispatch({
          roomId: input.room.id,
          seatId: input.seat.seatId,
          runId: input.runId,
          completedAt: input.now,
        })
        .pipe(Effect.orElseSucceed(() => null));
      if (claimed === null) return false;

      const reserved = yield* store
        .reserveHopBudget({ roomId: input.room.id, count: 1, now: input.now })
        .pipe(Effect.orElseSucceed(() => false));
      if (!reserved) {
        yield* store.releaseFallbackDispatchClaim(claimed.id).pipe(Effect.ignore);
        yield* store
          .updateRoom({
            roomId: input.room.id,
            lastBlockReason: `fallback_hop_budget:${input.room.hopBudgetPerHumanTurn}`,
            now: input.now,
          })
          .pipe(Effect.ignore);
        return false;
      }

      const seats = yield* store.listSeats(input.room.id).pipe(Effect.orElseSucceed(() => []));
      const lead = seats.find((s) => s.seatId === input.room.leadSeatId);
      if (lead === undefined) {
        yield* store
          .releaseHopBudget({ roomId: input.room.id, count: 1, now: input.now })
          .pipe(Effect.ignore);
        yield* store.releaseFallbackDispatchClaim(claimed.id).pipe(Effect.ignore);
        return false;
      }

      const fallbackText = `[自动兜底回报 · @${input.seat.handle} · ${input.runStatus}]\n${input.summaryText}`;
      const fallbackEntryId = `fallback:${input.room.id}:${input.runId}` as ProjectRoomEntry["id"];
      const existingOrInserted =
        (yield* store
          .appendEntryIfAbsent({
            id: fallbackEntryId,
            roomId: input.room.id,
            kind: "lead_feed",
            fromSeatId: input.seat.seatId,
            fromHandle: input.seat.handle,
            toHandles: [lead.handle],
            wokenHandles: [],
            visibility: "room",
            sourceThreadId: input.seat.threadId,
            sourceRunId: input.runId,
            runStatus: input.runStatus,
            text: fallbackText,
            now: input.now,
          })
          .pipe(Effect.orElseSucceed(() => null))) ??
        (yield* store
          .findEntryById(input.room.id, fallbackEntryId)
          .pipe(Effect.orElseSucceed(() => null)));

      if (existingOrInserted === null) {
        yield* store
          .releaseHopBudget({ roomId: input.room.id, count: 1, now: input.now })
          .pipe(Effect.ignore);
        yield* store.releaseFallbackDispatchClaim(claimed.id).pipe(Effect.ignore);
        return false;
      }

      const sendExit = yield* Effect.exit(
        deliverToSeat({
          seat: lead,
          text: fallbackText,
          mode: "queue",
          createdBy: "agent",
          creationSource: "mcp",
        }),
      );
      if (Exit.isSuccess(sendExit)) {
        yield* store
          .markFallbackDispatchDelivered({ id: claimed.id, completedAt: input.now })
          .pipe(Effect.ignore);
        yield* store
          .updateEntryWokenHandles({
            entryId: existingOrInserted.id,
            wokenHandles: [lead.handle],
          })
          .pipe(Effect.ignore);
        return true;
      }
      yield* store
        .releaseHopBudget({ roomId: input.room.id, count: 1, now: input.now })
        .pipe(Effect.ignore);
      yield* store.releaseFallbackDispatchClaim(claimed.id).pipe(Effect.ignore);
      return false;
    });

    const tryProjectTurnSummary = Effect.fn("RoomService.tryProjectTurnSummary")(function* (input: {
      readonly room: ProjectRoom;
      readonly seat: ProjectRoomSeat;
      readonly eventSequence: number;
      readonly explicitRunId?: RunId | undefined;
      readonly explicitRunStatus?: "completed" | "failed" | "interrupted" | undefined;
    }) {
      if (input.eventSequence < (input.seat.joinedEventSequence ?? 0)) {
        return false;
      }

      const now = yield* nowIso;
      let anyFallbackSent = false;

      const unsettled =
        input.seat.role === "lead"
          ? []
          : yield* store
              .listUnsettledDispatchesForSeat({ roomId: input.room.id, seatId: input.seat.seatId })
              .pipe(Effect.orElseSucceed(() => []));
      const unsettledRunIds = unsettled
        .map((disp) => disp.runId)
        .filter((id): id is RunId => id !== null);

      const isFallbackHeldByPendingWork = Effect.fn("RoomService.isFallbackHeldByPendingWork")(
        function* (
          targetRun: OrchestrationV2Run,
          targetRunItems: ReadonlyArray<OrchestrationV2TurnItem>,
          hasActiveRun: boolean,
          allSortedRuns: ReadonlyArray<OrchestrationV2Run>,
        ) {
          const [ptRecords, activeBgRecords] = yield* Effect.all([
            threads
              .getThreadRecords(input.seat.threadId, ["providerThreads"], {
                providerThreadsWithPendingBackgroundTasksOnly: true,
              })
              .pipe(Effect.orElseSucceed(() => null)),
            threads
              .getThreadRecords(input.seat.threadId, ["turnItems"], {
                turnItemTypes: ["command_execution", "dynamic_tool", "subagent"],
                turnItemStatuses: ["pending", "running", "waiting"],
              })
              .pipe(Effect.orElseSucceed(() => null)),
          ]);
          const seenItemIds = new Set(targetRunItems.map((item) => item.id));
          const mergedTurnItems = [...targetRunItems];
          for (const item of activeBgRecords?.turnItems ?? []) {
            if (seenItemIds.has(item.id)) continue;
            seenItemIds.add(item.id);
            mergedTurnItems.push(item);
          }
          const pendingWork = derivePendingBackgroundWork({
            latestRun: targetRun,
            providerThreads: ptRecords?.providerThreads ?? [],
            turnItems: mergedTurnItems,
            hasActiveRun,
            runs: allSortedRuns,
            pullRequests: ptRecords?.thread.pullRequests,
          });
          if (backgroundWorkHoldsCompletion(pendingWork)) {
            return true;
          }
          const shell = yield* threads
            .getThreadShell(input.seat.threadId)
            .pipe(Effect.orElseSucceed(() => null));
          return shell !== null && monitorHoldsWakeCompletion(shell);
        },
      );

      const primaryRunRecords = yield* threads
        .getThreadRecords(
          input.seat.threadId,
          ["runs"],
          input.explicitRunId !== undefined
            ? { runIds: [input.explicitRunId] }
            : { latestRunLimit: 1, runStatuses: LIVE_RUN_STATUSES },
        )
        .pipe(Effect.orElseSucceed(() => null));
      if (primaryRunRecords === null) return false;

      const unsettledRunRecords =
        unsettledRunIds.length === 0
          ? null
          : yield* threads
              .getThreadRecords(input.seat.threadId, ["runs"], { runIds: unsettledRunIds })
              .pipe(Effect.orElseSucceed(() => null));

      const hasActiveRun =
        input.explicitRunId === undefined && primaryRunRecords.runs.some(isRunLive);
      const runsById = new Map<RunId, OrchestrationV2Run>();
      for (const r of primaryRunRecords.runs) runsById.set(r.id, r);
      for (const r of unsettledRunRecords?.runs ?? []) runsById.set(r.id, r);

      let targetRun: OrchestrationV2Run | undefined;
      if (input.explicitRunId !== undefined) {
        targetRun = runsById.get(input.explicitRunId);
      } else {
        const nonRolledBack = [...primaryRunRecords.runs]
          .filter((r) => r.status !== "rolled_back")
          .toSorted((a, b) => a.ordinal - b.ordinal);
        targetRun = nonRolledBack.at(-1);
        if (
          targetRun === undefined &&
          primaryRunRecords.runs.some((r) => r.status === "rolled_back")
        ) {
          const allRuns = yield* threads
            .getThreadRecords(input.seat.threadId, ["runs"])
            .pipe(Effect.orElseSucceed(() => null));
          targetRun = [...(allRuns?.runs ?? [])]
            .filter((r) => r.status !== "rolled_back")
            .toSorted((a, b) => a.ordinal - b.ordinal)
            .at(-1);
        }
      }

      let cachedTargetRunId: RunId | null = null;
      let cachedTargetItems: ReadonlyArray<OrchestrationV2TurnItem> = [];
      let cachedTargetSummary: string | null = null;
      const getItemsAndSummary = Effect.fn("RoomService.getItemsAndSummary")(function* (
        run: OrchestrationV2Run & { readonly status: "completed" | "failed" | "interrupted" },
      ) {
        if (cachedTargetRunId === run.id && cachedTargetSummary !== null) {
          return { items: cachedTargetItems, summary: cachedTargetSummary };
        }
        // Verify the status and read its output in one snapshot. A rollback can
        // otherwise leave a summary for a run no longer in the conversation.
        const snapshot = yield* threads
          .getThreadRecords(input.seat.threadId, ["runs", "turnItems"], {
            runIds: [run.id],
            turnItemRunIds: [run.id],
          })
          .pipe(Effect.orElseSucceed(() => null));
        if (
          !snapshot?.runs.some((current) => current.id === run.id && current.status === run.status)
        )
          return null;
        const items = snapshot.turnItems.filter((item) => item.runId === run.id);
        const summary = formatTurnCompleteSummary({ status: run.status, turnItems: items });
        cachedTargetRunId = run.id;
        cachedTargetItems = items;
        cachedTargetSummary = summary;
        return { items, summary };
      });

      const seatJoinedMs = Date.parse(input.seat.createdAt);
      const isEligibleTarget =
        targetRun !== undefined &&
        isTerminalSummaryRunStatus(targetRun.status) &&
        (input.explicitRunStatus === undefined || targetRun.status === input.explicitRunStatus) &&
        (() => {
          const targetCompletedMs =
            targetRun.completedAt !== null && targetRun.completedAt !== undefined
              ? DateTime.toEpochMillis(targetRun.completedAt)
              : NaN;
          return !(
            Number.isFinite(targetCompletedMs) &&
            Number.isFinite(seatJoinedMs) &&
            targetCompletedMs < seatJoinedMs
          );
        })();

      // Decouple recording turn_summary from background-work wake holds so intermediate
      // completed turns on non-lead seats are never dropped while subagents are still running.
      let entryCreated = false;
      if (
        isEligibleTarget &&
        targetRun !== undefined &&
        isTerminalSummaryRunStatus(targetRun.status)
      ) {
        const output = yield* getItemsAndSummary(
          targetRun as OrchestrationV2Run & {
            readonly status: "completed" | "failed" | "interrupted";
          },
        );
        if (!output) return false;
        const { summary } = output;
        // NEVER advance the authoring seat's cursor here; keep mid-run incoming messages visible.
        const entry = yield* store
          .appendTurnSummaryOnce({
            roomId: input.room.id,
            fromSeatId: input.seat.seatId,
            fromHandle: input.seat.handle,
            toHandles: [],
            wokenHandles: [],
            visibility: "room",
            sourceEnvironmentId: input.seat.environmentId,
            sourceThreadId: input.seat.threadId,
            sourceRunId: targetRun.id,
            runStatus: targetRun.status,
            text: summary,
            now,
          })
          .pipe(Effect.orElseSucceed(() => null));
        entryCreated = entry !== null;
      }

      // Keep background-work / monitor holds strictly on fallback lead wakes.
      if (unsettled.length > 0 && input.seat.role !== "lead") {
        const settledRuns = [...runsById.values()]
          .filter((r) => r.status !== "rolled_back")
          .toSorted((a, b) => a.ordinal - b.ordinal);
        for (const disp of unsettled) {
          if (disp.runId === null) continue;
          const dispRun = runsById.get(disp.runId);
          if (dispRun === undefined || !isTerminalSummaryRunStatus(dispRun.status)) {
            continue;
          }
          const output = yield* getItemsAndSummary(
            dispRun as OrchestrationV2Run & {
              readonly status: "completed" | "failed" | "interrupted";
            },
          );
          if (!output) continue;
          const { items: dispItems, summary: dispSummary } = output;
          const isHeld = yield* isFallbackHeldByPendingWork(
            dispRun,
            dispItems,
            hasActiveRun && dispRun.id === targetRun?.id,
            settledRuns,
          );
          if (isHeld) continue;
          const sent = yield* settleFallbackForRun({
            room: input.room,
            seat: input.seat,
            runId: dispRun.id,
            runStatus: dispRun.status,
            summaryText: dispSummary,
            now,
          });
          if (sent) anyFallbackSent = true;
        }
      }

      return entryCreated || anyFallbackSent;
    });

    // Lineage is immutable. Cache it, never a room binding that can be removed or transferred.
    const parents = new Map<ThreadId, ThreadId | null>();
    const refreshAncestor = Effect.fn("RoomService.refreshAncestor")(function* (
      threadId: ThreadId,
    ) {
      let id = threadId;
      const seen = new Set<ThreadId>();
      while (!seen.has(id)) {
        seen.add(id);
        let parent = parents.get(id);
        if (parent === undefined) {
          const record = yield* threads
            .getThreadRecords(id, [])
            .pipe(Effect.orElseSucceed(() => null));
          if (!record) return;
          const lineage = record.thread.lineage;
          parent = lineage?.relationshipToParent === "subagent" ? lineage.parentThreadId : null;
          if (parents.size >= 2048) parents.clear();
          parents.set(id, parent);
        }
        if (!parent) return;
        const found = yield* store
          .findActiveSeatByThread(parent, localEnvironmentId)
          .pipe(Effect.orElseSucceed(() => null));
        if (found) {
          yield* scheduleThrottledUpdate(found.room.id);
          return;
        }
        id = parent;
      }
    });

    const handleOrchestrationEvent = Effect.fn("RoomService.handleOrchestrationEvent")(function* (
      stored: OrchestrationV2StoredEvent,
    ) {
      const event = stored.event;
      if (event.type === "subagent.updated") {
        yield* notifyInheritedWork(event.threadId, event.payload);
      }
      const shouldCheckSettlement =
        (event.type === "run.updated" &&
          (event.payload.status === "completed" ||
            event.payload.status === "failed" ||
            event.payload.status === "interrupted")) ||
        event.type === "run.background-work-cancelled" ||
        event.type === "provider-session.detached" ||
        (event.type === "subagent.updated" && !isOrchestrationV2WorkActive(event.payload.status)) ||
        (event.type === "provider-thread.updated" &&
          !backgroundWorkHoldsCompletion(event.payload.pendingBackgroundTasks ?? [])) ||
        (event.type === "turn-item.updated" && turnItemUpdateCanEndBackgroundWork(event.payload)) ||
        (event.type === "provider-session.updated" &&
          event.payload.status !== "starting" &&
          event.payload.status !== "running");

      const isUrgentApproval = event.type === "runtime-request.updated";
      const shouldCheckWatermark =
        event.type === "provider-turn.updated" ||
        event.type === "provider-thread.updated" ||
        shouldCheckSettlement;
      const isOrdinaryProgress =
        event.type === "subagent.updated" ||
        event.type === "message.updated" ||
        event.type === "run.created" ||
        event.type === "run.updated" ||
        event.type === "turn-item.updated";

      if (shouldCheckSettlement || shouldCheckWatermark || isUrgentApproval || isOrdinaryProgress) {
        const found = yield* store
          .findActiveSeatByThread(event.threadId, localEnvironmentId)
          .pipe(Effect.orElseSucceed(() => null));
        if (found === null) yield* refreshAncestor(event.threadId);
        else {
          const { room, seat } = found;
          if (
            event.type === "subagent.updated" &&
            stored.sequence >= (seat.joinedEventSequence ?? 0)
          ) {
            yield* childMilestone(room, seat, event.threadId, event.payload);
          }
          const handoffConfirmed =
            seat.handoffRunId != null &&
            event.type === "run.updated" &&
            event.payload.id === seat.handoffRunId
              ? yield* finalizeQueuedHandoffIfReady({
                  room,
                  seat,
                  observedStatus: event.payload.status,
                  activeProviderThreadId: seat.contextBoundaryProviderThreadId ?? null,
                  turnOrdinal: seat.contextBoundaryTurnOrdinal ?? null,
                })
              : false;
          const createdWatermark = shouldCheckWatermark
            ? yield* maybeRecordWatermarkAlert(room, seat)
            : false;
          if (shouldCheckSettlement) {
            if (
              event.type === "run.updated" &&
              (event.payload.status === "completed" ||
                event.payload.status === "failed" ||
                event.payload.status === "interrupted")
            ) {
              const postRecords = yield* threads
                .getThreadRecords(seat.threadId, ["runs"], { runStatuses: LIVE_RUN_STATUSES })
                .pipe(Effect.orElseSucceed(() => null));
              if (
                !unconfirmed.has(seat.seatId) &&
                postRecords !== null &&
                !postRecords.runs.some(isRunLive)
              ) {
                yield* releaseWriteLock(seat.seatId);
              }
            }
            const now = yield* nowIso;
            yield* store
              .touchSeatLastActive({ roomId: room.id, seatId: seat.seatId, at: now })
              .pipe(Effect.ignore);
            const createdSummary = yield* tryProjectTurnSummary({
              room,
              seat,
              eventSequence: stored.sequence,
              ...(event.type === "run.updated" &&
              (event.payload.status === "completed" ||
                event.payload.status === "failed" ||
                event.payload.status === "interrupted")
                ? { explicitRunId: event.payload.id, explicitRunStatus: event.payload.status }
                : {}),
            });
            const autoRotated = yield* maybeAutoRotateSeatIfNeeded(room, seat).pipe(
              Effect.orElseSucceed(() => false),
            );
            if (
              createdSummary ||
              createdWatermark ||
              handoffConfirmed ||
              autoRotated ||
              isUrgentApproval
            ) {
              yield* publishUpdate(room.id);
            } else {
              yield* scheduleThrottledUpdate(room.id);
            }
          } else if (isUrgentApproval) {
            // Re-evaluate deferred handoffs as soon as an approval/question resolves.
            const autoRotated = yield* maybeAutoRotateSeatIfNeeded(room, seat).pipe(
              Effect.orElseSucceed(() => false),
            );
            void autoRotated;
            yield* publishUpdate(room.id);
          } else if (createdWatermark || handoffConfirmed) {
            // Handoff confirmations and new watermark alerts notify immediately without waking agents.
            yield* publishUpdate(room.id);
          } else {
            yield* scheduleThrottledUpdate(room.id);
          }
        }
      }

      yield* store.setObserverSequence(stored.sequence).pipe(Effect.ignore);
    });

    const startObserver: RoomServiceShape["startObserver"] = Effect.fn("RoomService.startObserver")(
      function* () {
        if (observerFiber !== null || observerStarting) return;
        observerStarting = true;
        yield* restoreHolders.pipe(
          Effect.catch(() => Effect.logWarning("Room lock recovery pending")),
        );
        yield* drainWriteLockWaiters;
        yield* reconcileInFlightHandoffs().pipe(Effect.ignore);
        const loop: Effect.Effect<void, never> = Effect.gen(function* () {
          const afterSequence = yield* store
            .getObserverSequence()
            .pipe(Effect.orElseSucceed(() => 0));
          yield* eventSink.stream({ afterSequence }).pipe(
            Stream.runForEach((event) => handleOrchestrationEvent(event)),
            Effect.catchCause((cause) =>
              Effect.logWarning("RoomService observer stream failed; retrying", { cause }).pipe(
                Effect.andThen(Effect.sleep(Duration.seconds(1))),
                Effect.andThen(loop),
              ),
            ),
          );
        });
        observerFiber = yield* loop.pipe(Effect.forkIn(serviceScope));
        // Periodic remote sync + bounded idle/pending rotation sweep scoped to service lifetime.
        const remoteSyncLoop: Effect.Effect<void, never> = Effect.gen(function* () {
          yield* drainWriteLockWaiters;
          const activeRemote = yield* store
            .findActiveRemoteSeats(localEnvironmentId)
            .pipe(Effect.orElseSucceed(() => []));
          const dirtyRooms = new Set<RoomId>();
          for (const { room, seat } of activeRemote) {
            const synced = yield* syncRemoteSeat(room, seat).pipe(Effect.orElseSucceed(() => null));
            if (synced?.changed) {
              dirtyRooms.add(room.id);
            }
            const rotated = yield* maybeAutoRotateSeatIfNeeded(room, seat, {
              isBackgroundSweep: true,
            }).pipe(Effect.orElseSucceed(() => false));
            if (rotated) dirtyRooms.add(room.id);
          }
          const activeRooms = yield* store
            .listRooms({ includeArchived: false })
            .pipe(Effect.orElseSucceed(() => []));
          for (const room of activeRooms) {
            if (room.pausedAt != null) continue;
            const roomSeats = yield* store.listSeats(room.id).pipe(Effect.orElseSucceed(() => []));
            // A failed reservation leaves the dispatch pending. Wait for a fresh
            // budget instead of re-reading the transcript and rewriting the block every sweep.
            const waitingForBudget =
              room.hopsUsedSinceHuman >= room.hopBudgetPerHumanTurn &&
              room.lastBlockReason === `fallback_hop_budget:${room.hopBudgetPerHumanTurn}`;
            const unsettled =
              room.wakePolicy === "assisted" && !waitingForBudget
                ? yield* store.listUnsettledDispatches(room.id).pipe(Effect.orElseSucceed(() => []))
                : [];
            if (unsettled.length > 0) {
              const seatById = new Map(roomSeats.map((s) => [s.seatId, s]));
              const nowSweep = yield* nowIso;
              for (const disp of unsettled) {
                const dispSeat = seatById.get(disp.seatId);
                if (!dispSeat || dispSeat.environmentId !== localEnvironmentId || !disp.runId) {
                  continue;
                }
                const dispRecords = yield* threads
                  .getThreadRecords(dispSeat.threadId, ["runs", "turnItems"], {
                    runIds: [disp.runId],
                    turnItemRunIds: [disp.runId],
                  })
                  .pipe(Effect.orElseSucceed(() => null));
                const dispRun = dispRecords?.runs.find((r) => r.id === disp.runId);
                if (dispRun !== undefined && isTerminalSummaryRunStatus(dispRun.status)) {
                  const dispItems = (dispRecords?.turnItems ?? []).filter(
                    (i) => i.runId === dispRun.id,
                  );
                  const sent = yield* settleFallbackForRun({
                    room,
                    seat: dispSeat,
                    runId: dispRun.id,
                    runStatus: dispRun.status,
                    summaryText: formatTurnCompleteSummary({
                      status: dispRun.status,
                      turnItems: dispItems,
                    }),
                    now: nowSweep,
                  });
                  if (sent) dirtyRooms.add(room.id);
                }
              }
            }
            for (const seat of roomSeats) {
              if (seat.environmentId !== localEnvironmentId) continue;
              const idlePolicy =
                seat.contextPolicy?.idleRotateAfterMs ?? room.contextPolicy?.idleRotateAfterMs;
              if (seat.pendingHandoffMode == null && idlePolicy == null) continue;
              const rotated = yield* maybeAutoRotateSeatIfNeeded(room, seat, {
                isBackgroundSweep: true,
              }).pipe(Effect.orElseSucceed(() => false));
              if (rotated) dirtyRooms.add(room.id);
            }
          }
          for (const roomId of dirtyRooms) {
            yield* publishUpdate(roomId);
          }
        }).pipe(Effect.andThen(Effect.sleep(Duration.seconds(10))), Effect.forever);
        yield* remoteSyncLoop.pipe(Effect.forkIn(serviceScope));
        observerStarting = false;
      },
    );

    const resolveTargetRoomForSubscribe = Effect.fn("RoomService.resolveTargetRoomForSubscribe")(
      function* (input: ProjectRoomSubscribeInput) {
        if (input.roomId !== undefined) {
          return { activeRoomId: input.roomId, archivedRoom: null as ProjectRoomSummary | null };
        }
        if (input.threadId !== undefined) {
          const active = yield* store.findActiveSeatByThread(input.threadId, localEnvironmentId);
          if (active !== null) {
            return {
              activeRoomId: active.room.id,
              archivedRoom: null as ProjectRoomSummary | null,
            };
          }
          const archived = yield* store.findSeatByThread(input.threadId, {
            includeArchived: true,
            environmentId: localEnvironmentId,
          });
          if (archived !== null && archived.room.archivedAt !== null) {
            return {
              activeRoomId: null as RoomId | null,
              archivedRoom: yield* buildSummary(archived.room),
            };
          }
        }
        return {
          activeRoomId: null as RoomId | null,
          archivedRoom: null as ProjectRoomSummary | null,
        };
      },
    );

    const subscribe: RoomServiceShape["subscribe"] = (input) =>
      Stream.unwrap(
        Effect.gen(function* () {
          // Subscribe BEFORE reading initial snapshot so zero events are missed in the gap.
          const subscription = yield* updates.subscribe;
          const initialTarget = yield* resolveTargetRoomForSubscribe(input);
          const initialDetail =
            initialTarget.activeRoomId === null
              ? null
              : yield* buildSnapshot(initialTarget.activeRoomId).pipe(
                  Effect.orElseSucceed(() => null),
                );

          const initialList = yield* listRooms({}, initialDetail);
          const initialEvent: ProjectRoomStreamEvent = {
            type: "snapshot",
            rooms: [...initialList.rooms],
            detail: initialDetail,
            archivedRoom: initialTarget.archivedRoom,
          };

          const liveStream = subscription.pipe(
            Stream.filterEffect((updatedRoomId) =>
              Effect.gen(function* () {
                if (input.roomId !== undefined) {
                  return updatedRoomId === input.roomId;
                }
                if (input.threadId !== undefined) {
                  const found = yield* store.findSeatByThread(input.threadId, {
                    includeArchived: true,
                    environmentId: localEnvironmentId,
                  });
                  return found !== null && found.room.id === updatedRoomId;
                }
                return true;
              }),
            ),
            Stream.mapEffect((updatedRoomId) =>
              Effect.gen(function* () {
                const resolved = yield* resolveTargetRoomForSubscribe(input);
                const detail =
                  resolved.activeRoomId === null
                    ? null
                    : yield* buildSnapshot(resolved.activeRoomId).pipe(
                        Effect.orElseSucceed(() => null),
                      );
                const currentList = yield* listRooms({}, detail);
                return {
                  type: "room_updated" as const,
                  roomId: updatedRoomId,
                  rooms: [...currentList.rooms],
                  detail,
                  archivedRoom: resolved.archivedRoom,
                } satisfies ProjectRoomStreamEvent;
              }),
            ),
          );

          return Stream.concat(Stream.make(initialEvent), liveStream);
        }),
      );

    const listWorkflows: RoomServiceShape["listWorkflows"] = Effect.fn("RoomService.listWorkflows")(
      function* (input) {
        const room = yield* store.getRoom(input.roomId);
        if (room === null) {
          return yield* new ProjectRoomError({
            code: "not_found",
            message: `Project room ${input.roomId} not found.`,
          });
        }
        const bridge = yield* makeOptionalRoomWorkflowBridge({
          roomStore: store,
          localEnvironmentId,
          threads,
        });
        if (bridge === null) {
          return { roomId: input.roomId, workflows: [], available: false };
        }
        const items = yield* bridge.listWorkflows({
          roomId: input.roomId,
          status: input.status as never,
          limit: input.limit,
        });
        const workflows: ProjectRoomWorkflowSummary[] = items.map(({ link, run }) => ({
          workflowRunId: link.workflowRunId,
          workflowName: link.workflowName,
          idempotencyKey: link.idempotencyKey,
          status: run?.status ?? link.lastProjectedStatus ?? null,
          detail: run?.detail ?? null,
          pausedAt: link.pausedAt,
          pauseReason: link.pauseReason,
          createdAt: link.createdAt,
          updatedAt: link.updatedAt,
        }));
        return { roomId: input.roomId, workflows, available: true };
      },
    );

    const triggerScheduledRun: RoomServiceShape["triggerScheduledRun"] = Effect.fn(
      "RoomService.triggerScheduledRun",
    )(function* (input) {
      const room = yield* store.getRoom(input.roomId);
      if (room === null) {
        return yield* new ProjectRoomError({
          code: "not_found",
          message: `Project room ${input.roomId} not found.`,
        });
      }
      if (room.archivedAt !== null) {
        return { status: "skipped" as const, reason: "room_archived" as const };
      }
      if (room.pausedAt != null) {
        return { status: "skipped" as const, reason: "room_paused" as const };
      }
      const seats = yield* store.listSeats(room.id);
      const lead = seats.find((s) => s.seatId === room.leadSeatId);
      if (!lead) {
        return { status: "skipped" as const, reason: "lead_missing" as const };
      }
      for (const seat of seats) {
        if (seat.handoffInFlightGen != null) {
          return { status: "skipped" as const, reason: "previous_round_active" as const };
        }
        if (seat.environmentId === localEnvironmentId) {
          const records = yield* threads
            .getThreadRecords(seat.threadId, ["runs"])
            .pipe(Effect.orElseSucceed(() => null));
          if (records !== null && records.runs.some(isRunLive)) {
            return { status: "skipped" as const, reason: "previous_round_active" as const };
          }
        } else {
          const cached = remoteSeatCache.get(seat.seatId);
          if (cached !== undefined && (cached.state === "working" || cached.state === "cooking")) {
            return { status: "skipped" as const, reason: "previous_round_active" as const };
          }
        }
      }

      const now = yield* nowIso;
      const nowMs = yield* Clock.currentTimeMillis;
      const staleBeforeIso = IsoDateTime.make(
        DateTime.formatIso(DateTime.makeUnsafe(nowMs - 2 * 60 * 1000)),
      );
      const reservation = yield* store.reserveScheduledRound({
        roomId: room.id,
        commandId: input.commandId,
        now,
        staleBeforeIso,
      });
      if (reservation.status === "already_triggered") {
        return {
          status: "triggered" as const,
          round: reservation.round,
          runId: reservation.runId,
          leadThreadId: lead.threadId,
        };
      }
      if (reservation.status === "already_reserved" || reservation.status === "busy") {
        return { status: "skipped" as const, reason: "previous_round_active" as const };
      }
      const updatedRoom = reservation.room;
      const round = reservation.round;

      const contextMode = input.contextMode;
      const messageIdStr = `${input.commandId}:msg`;
      let promptText = input.prompt;
      let freshContext = false;

      if (contextMode === "clean") {
        promptText = buildCleanDispatchPrompt({ seat: lead, task: input.prompt });
        freshContext = true;
        // Register clean message BEFORE sending so `<t3_room_delta>` is strictly suppressed.
        yield* store.registerCleanMessage({
          roomId: room.id,
          seatId: lead.seatId,
          messageId: messageIdStr,
          now,
        });
      } else if (contextMode === "handoff") {
        const ownEntries = yield* store.listEntries({
          roomId: room.id,
          fromSeatId: lead.seatId,
          limit: 20,
          latest: true,
        });
        const card = deriveFallbackSeatHandoffCard({
          seat: lead,
          entries: ownEntries,
          generation: lead.contextGeneration ?? 1,
          now,
        });
        promptText = buildHandoffCapsuleV2({
          room: updatedRoom,
          seat: lead,
          card,
          directorWork: yield* directorWork(lead),
          mandatoryTask: input.prompt,
        });
        freshContext = true;
      }

      const sendExit = yield* Effect.exit(
        deliverToSeat({
          seat: lead,
          text: promptText,
          mode: contextMode === "continue" ? (lead.letCook ? "queue" : "auto") : "queue",
          freshContext,
          createdBy: "user",
          creationSource: "web",
          clientRequestId: input.commandId,
        }),
      );
      if (Exit.isFailure(sendExit)) {
        if (contextMode === "clean") {
          yield* store
            .clearCleanMessage({ seatId: lead.seatId, messageId: messageIdStr })
            .pipe(Effect.ignore);
        }
        yield* store
          .releaseScheduledRound({
            roomId: room.id,
            commandId: input.commandId,
            now: yield* nowIso,
          })
          .pipe(Effect.ignore);
        return yield* Effect.failCause(sendExit.cause);
      }

      const delivered = sendExit.value;
      yield* store
        .finalizeScheduledRound({
          roomId: room.id,
          commandId: input.commandId,
          runId: delivered.runId,
          now: yield* nowIso,
        })
        .pipe(Effect.ignore);
      if (contextMode === "clean" && delivered.runId !== null) {
        yield* store
          .bindCleanMessageRun({
            seatId: lead.seatId,
            messageId: messageIdStr,
            runId: delivered.runId,
          })
          .pipe(Effect.ignore);
      }
      yield* store
        .touchSeatLastActive({ roomId: room.id, seatId: lead.seatId, at: now })
        .pipe(Effect.ignore);
      yield* store.appendEntry({
        roomId: room.id,
        kind: "system",
        fromHandle: "schedule",
        toHandles: [lead.handle],
        wokenHandles: [lead.handle],
        visibility: "room",
        sourceThreadId: lead.threadId,
        sourceRunId: delivered.runId as RunId | null,
        injectToDelta: false,
        text: `定时任务「${input.title}」启动第 ${round} 轮（${contextMode}）。`,
        now,
      });
      yield* publishUpdate(room.id);
      return {
        status: "triggered" as const,
        round,
        runId: delivered.runId,
        leadThreadId: lead.threadId,
      };
    });

    return RoomService.of({
      inheritedRemoteTask,
      directorWork,
      listRooms,
      getRoom,
      findForThread,
      subscribe,
      createRoom,
      addSeat,
      updateSeat,
      removeSeat,
      updateRoom,
      markOwnerRead,
      postUserMessage,
      feedLead,
      stopRoom,
      archiveRoom,
      pauseRoom,
      resumeRoom,
      sendSeat,
      handoffSeat,
      listWorkflows,
      triggerScheduledRun,
      agentPost,
      agentFeedLead,
      agentSendSeat,
      reconcileInFlightHandoffs,
      notifyRoomUpdated: publishUpdate,
      startObserver,
    });
  }),
);
