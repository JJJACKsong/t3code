import {
  CommandId,
  IsoDateTime,
  MessageId,
  OrchestratorMcpThreadReadResult,
  OrchestratorMcpThreadSendResult,
  ProjectId,
  ROOM_WATERMARK_URGENT_RATIO,
  ROOM_WATERMARK_WARN_RATIO,
  isDelegatedAppThread,
  isOrchestrationV2WorkActive,
  normalizeRoomHandle,
  type EnvironmentId,
  type ModelSelection,
  type ChatAttachment,
  type OrchestrationV2Run,
  type OrchestrationV2RuntimeRequest,
  type OrchestrationV2StoredEvent,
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
  type ProjectRoomMarkOwnerReadInput,
  type ProjectRoomPauseInput,
  type ProjectRoomPendingRequestRef,
  type ProjectRoomPostMessageInput,
  type ProjectRoomPostMessageResult,
  type ProjectRoomRemoveSeatInput,
  type ProjectRoomResumeInput,
  type ProjectRoomSeat,
  type ProjectRoomSeatStopResult,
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
  type RoomAgentWakeMode,
  type RoomContextWatermarkLevel,
  type RoomEnvironmentStatus,
  type RoomFeedLeadMode,
  type RoomHandle,
  type RoomId,
  type RoomSeatState,
  type RoomVisibility,
  type RoomWorkspaceMode,
  type RunId,
  type ProjectRoomArtifactRef,
  type SeatHandoffCard,
  ThreadId,
} from "@t3tools/contracts";
import {
  backgroundWorkHoldsCompletion,
  derivePendingBackgroundWork,
  monitorHoldsWakeCompletion,
  turnItemUpdateCanEndBackgroundWork,
} from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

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
import * as RoomStore from "./RoomStore.ts";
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
    input.activeProviderThreadId != null
      ? (input.providerThreads.find((pt) => pt.id === input.activeProviderThreadId) ?? null)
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
  };
}

function isRunLive(run: Pick<OrchestrationV2Run, "status">): boolean {
  return (
    run.status === "preparing" ||
    run.status === "queued" ||
    run.status === "starting" ||
    run.status === "running" ||
    run.status === "waiting"
  );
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
  readonly summary: string;
  readonly mode: RoomFeedLeadMode;
  readonly pinToWhiteboard?: boolean | undefined;
  readonly sourceRunId?: RunId | null | undefined;
  readonly artifactRefs?: ReadonlyArray<ProjectRoomArtifactRef> | undefined;
}

export interface AgentRoomSendSeatInput {
  readonly roomId: RoomId;
  readonly callerThreadId: ThreadId;
  readonly targetHandle: string;
  readonly text: string;
  readonly visibility?: RoomVisibility | undefined;
}

export interface AgentRoomSendSeatResult {
  readonly entry: ProjectRoomEntry;
  readonly targetHandle: string;
  readonly targetThreadId: ThreadId;
  readonly woken: boolean;
}

export interface RoomServiceShape {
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
    input: ProjectRoomHandoffSeatInput & { readonly actor?: "owner" | "agent" | undefined },
  ) => Effect.Effect<ProjectRoomHandoffSeatResult, ProjectRoomError>;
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
    const random = yield* SecureRandom.SecureRandom;
    const serviceScope = yield* Effect.scope;
    const localEnvironmentId = yield* envIdentity.getEnvironmentId;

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

    const remoteSeatCache = new Map<string, CachedRemoteSeatState>();
    const summaryCache = new Map<RoomId, ProjectRoomSummary>();

    const deliverToSeat = Effect.fn("RoomService.deliverToSeat")(function* (input: {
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
        readonly delivery: "started" | "queued" | "steered" | "restarted";
        readonly runId: string | null;
      },
      ProjectRoomError
    > {
      if (input.seat.environmentId !== localEnvironmentId) {
        if ((input.attachments?.length ?? 0) > 0) {
          return yield* new ProjectRoomError({
            code: "invalid_input",
            message:
              "Direct attachments to remote seats are not supported yet; open the remote seat thread to attach files.",
          });
        }
        const { links, mcp } = yield* requirePeerServices();
        yield* links
          .resolve(input.seat.environmentId)
          .pipe(
            Effect.mapError((cause) =>
              toOrchestrationError(
                `Remote environment for @${input.seat.handle} is offline`,
                cause,
              ),
            ),
          );
        const remoteResult = yield* mcp
          .call({
            environmentId: input.seat.environmentId,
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
              toOrchestrationError(
                `Failed to deliver message to remote seat @${input.seat.handle}`,
                cause,
              ),
            ),
          );
        return { delivery: remoteResult.delivery, runId: remoteResult.runId };
      }

      const commandId = (input.clientRequestId ?? (yield* nextId("cmd"))) as CommandId;
      const messageId = (
        input.clientRequestId !== undefined ? `${input.clientRequestId}:msg` : yield* nextId("msg")
      ) as MessageId;
      const localResult = yield* threads
        .sendToThread({
          projectId: input.seat.targetProjectId,
          commandId,
          threadId: input.seat.threadId,
          messageId,
          text: input.text,
          attachments: input.attachments ?? [],
          mode: input.mode,
          ...(input.freshContext === true ? { freshContext: true } : {}),
          createdBy: input.createdBy,
          creationSource: input.creationSource,
        })
        .pipe(
          Effect.mapError((cause) =>
            toOrchestrationError(`Failed to deliver message to @${input.seat.handle}`, cause),
          ),
        );
      const localRunId =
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
          const activePt =
            records.providerThreads.find((pt) => pt.status !== "closed") ??
            records.providerThreads.at(-1) ??
            null;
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

      let state: RoomSeatState = "idle";
      let activeRunSummary: string | null = null;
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
        if (pendingRefs.length > 0) {
          state = "waiting_owner";
          activeRunSummary = pendingRefs[0]!.title;
        } else if (detail.status === "running" || detail.status === "starting") {
          state = seat.role === "lead" ? "cooking" : "working";
          activeRunSummary = detail.status;
        } else if (detail.status === "waiting") {
          state = "waiting_owner";
        } else if (detail.status === "failed") {
          state = "error";
        } else if (detail.status === "interrupted") {
          state = "paused";
        }
      } else if (pendingRefs.length > 0) {
        state = "waiting_owner";
        activeRunSummary = pendingRefs[0]!.title;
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
        state,
        activeRunSummary,
        pendingRefs,
        contextWatermark,
        activeProviderThreadId: activePtId,
        contextTurnOrdinal: usage?.turnOrdinal ?? null,
      };
      remoteSeatCache.set(seat.seatId, cached);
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

    const updatesPubSub = yield* PubSub.unbounded<RoomId>();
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
      yield* PubSub.publish(updatesPubSub, roomId).pipe(Effect.asVoid);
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

      const [records, projectTitle, unreadCount] = yield* Effect.all([
        threads
          .getThreadRecords(seat.threadId, [
            "runs",
            "providerThreads",
            "providerTurns",
            "runtimeRequests",
          ])
          .pipe(Effect.orElseSucceed(() => null)),
        resolveProjectTitle(seat.targetProjectId),
        store.countUnreadForSeat({ roomId: room.id, seat }),
      ]);

      const pendingRefs: ProjectRoomPendingRequestRef[] = [];
      let state: RoomSeatState = "idle";
      let threadTitle = seat.name || `@${seat.handle}`;
      let modelSelection: ModelSelection | null = null;
      let runtimeMode: ProjectRoomSeatView["runtimeMode"];
      let interactionMode: ProjectRoomSeatView["interactionMode"];
      let worktreePath: string | null = null;
      let branch: string | null = null;
      let activeRunSummary: string | null = null;
      let contextWatermark = deriveSeatContextWatermark({
        contextGeneration: seat.contextGeneration ?? 1,
        providerThreads: [],
      });

      if (records !== null) {
        threadTitle = records.thread.title;
        modelSelection = records.thread.modelSelection;
        runtimeMode = records.thread.runtimeMode;
        interactionMode = records.thread.interactionMode;
        worktreePath = records.thread.worktreePath;
        branch = records.thread.branch;
        const prelimWatermark = deriveSeatContextWatermark({
          contextGeneration: seat.contextGeneration ?? 1,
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
          boundaryProviderThreadId: seat.contextBoundaryProviderThreadId,
          boundaryTurnOrdinal: seat.contextBoundaryTurnOrdinal,
          boundaryAt: seat.contextBoundaryAt,
          providerThreads: records.providerThreads,
          providerTurns: records.providerTurns ?? [],
        });

        for (const req of records.runtimeRequests) {
          if (req.status !== "pending") continue;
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

        const sortedRuns = [...records.runs].toSorted((a, b) => a.ordinal - b.ordinal);
        const liveRun = [...sortedRuns].reverse().find(isRunLive);
        const latestRun = sortedRuns.at(-1);

        if (pendingRefs.length > 0) {
          state = "waiting_owner";
          activeRunSummary = requestTitle(
            records.runtimeRequests.find((r) => r.status === "pending")!,
          );
        } else if (liveRun !== undefined) {
          state = seat.role === "lead" ? "cooking" : "working";
          activeRunSummary = `Run #${liveRun.ordinal} (${liveRun.status})`;
        } else if (latestRun?.status === "failed") {
          state = "error";
        } else if (latestRun?.status === "interrupted") {
          state = "paused";
        }
      }

      return {
        view: {
          ...seat,
          threadTitle,
          projectTitle,
          modelSelection,
          ...(runtimeMode === undefined ? {} : { runtimeMode }),
          ...(interactionMode === undefined ? {} : { interactionMode }),
          state,
          activeRunSummary,
          unreadCount,
          worktreePath,
          branch,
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
      options?: { readonly afterSeq?: number | undefined; readonly limit?: number | undefined },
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
      const [entries, latestSeq, ownerUnreadCount] = yield* Effect.all([
        store.listEntries({
          roomId,
          afterSeq: options?.afterSeq ?? 0,
          limit: options?.limit ?? 100,
          latest: options?.afterSeq === undefined,
        }),
        store.getLatestSeq(roomId),
        store.countUnreadForOwner({ roomId, ownerLastReadSeq: room.ownerLastReadSeq }),
      ]);
      const seats = seatViews;

      const leadView = seats.find((s) => s.seatId === room.leadSeatId);
      return {
        room,
        seats,
        entries: [...entries],
        pendingRequests,
        latestSeq,
        ownerUnreadCount,
        leadUnreadCount: leadView?.unreadCount ?? 0,
      };
    });

    const buildSummary = Effect.fn("RoomService.buildSummary")(function* (room: ProjectRoom) {
      const cached = summaryCache.get(room.id);
      if (cached !== undefined && cached.room.updatedAt === room.updatedAt) {
        return cached;
      }
      const [seats, latestSeq, ownerUnreadCount] = yield* Effect.all([
        store.listSeats(room.id),
        store.getLatestSeq(room.id),
        store.countUnreadForOwner({ roomId: room.id, ownerLastReadSeq: room.ownerLastReadSeq }),
      ]);
      let workingCount = 0;
      let attentionCount = 0;
      for (const seat of seats) {
        if (seat.environmentId !== localEnvironmentId) {
          const remoteCached = remoteSeatCache.get(seat.seatId);
          if (remoteCached === undefined) continue;
          if (
            remoteCached.pendingRefs.length > 0 ||
            remoteCached.state === "waiting_owner" ||
            remoteCached.state === "error"
          ) {
            attentionCount += 1;
          }
          if (remoteCached.state === "working" || remoteCached.state === "cooking") {
            workingCount += 1;
          }
          continue;
        }
        const records = yield* threads
          .getThreadRecords(seat.threadId, ["runs", "runtimeRequests"])
          .pipe(Effect.orElseSucceed(() => null));
        if (records === null) continue;
        if (records.runtimeRequests.some((r) => r.status === "pending")) {
          attentionCount += 1;
        }
        if (records.runs.some(isRunLive)) {
          workingCount += 1;
        } else {
          const latestRun = [...records.runs].toSorted((a, b) => a.ordinal - b.ordinal).at(-1);
          if (latestRun?.status === "failed") attentionCount += 1;
        }
      }
      const summary: ProjectRoomSummary = {
        room,
        seatCount: seats.length,
        workingCount,
        attentionCount,
        ownerUnreadCount,
        latestSeq,
        leadThreadId: room.leadThreadId,
        seatThreadIds: seats.map((s) => s.threadId),
        seatThreadRefs: seats.map((s) => ({
          environmentId: s.environmentId,
          threadId: s.threadId,
        })),
      };
      summaryCache.set(room.id, summary);
      return summary;
    });

    const listRooms: RoomServiceShape["listRooms"] = Effect.fn("RoomService.listRooms")(
      function* (input) {
        const rooms = yield* store.listRooms({
          projectId: input.projectId,
          includeArchived: input.includeArchived,
        });
        const summaries = yield* Effect.forEach(rooms, buildSummary);
        return { rooms: summaries };
      },
    );

    const getRoom: RoomServiceShape["getRoom"] = (input) =>
      buildSnapshot(input.roomId, { afterSeq: input.afterSeq, limit: input.limit });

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
        const wakePolicy = input.wakePolicy ?? "bench_only";
        const hopBudget = input.hopBudgetPerHumanTurn ?? (wakePolicy === "human_only" ? 0 : 2);
        const title = input.title ?? `${leadThread.title} · Room`;

        const { room } = yield* store.createRoomWithLead({
          projectId: leadThread.projectId,
          title,
          whiteboard: input.whiteboard ?? "",
          rules: input.rules ?? DEFAULT_ROOM_RULES,
          wakePolicy,
          hopBudgetPerHumanTurn: hopBudget,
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

    const updateSeat: RoomServiceShape["updateSeat"] = Effect.fn("RoomService.updateSeat")(
      function* (input) {
        const now = yield* nowIso;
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
          rules: input.rules,
          wakePolicy: input.wakePolicy,
          hopBudgetPerHumanTurn: input.hopBudgetPerHumanTurn,
          contextPolicy: input.contextPolicy,
          pausedAt: pausedAtUpdate,
          pauseReason: pauseReasonUpdate,
          now,
        });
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

    const postUserMessage: RoomServiceShape["postUserMessage"] = Effect.fn(
      "RoomService.postUserMessage",
    )(function* (input) {
      const room = yield* store.getRoom(input.roomId);
      if (room === null) {
        return yield* new ProjectRoomError({
          code: "not_found",
          message: `Project room ${input.roomId} not found.`,
        });
      }
      const seats = yield* store.listSeats(room.id);
      const now = yield* nowIso;

      // Visibility != Wake: zero broadcast. Only explicit `toHandles` are woken.
      const requested = new Set((input.toHandles ?? []).map((h) => h.toLowerCase()));
      const targetSeats = seats.filter((s) => requested.has(s.handle.toLowerCase()));
      const visibility: RoomVisibility = input.visibility ?? "room";

      yield* store.updateRoom({ roomId: room.id, hopsUsedSinceHuman: 0, now });
      const entry = yield* store.appendEntry({
        roomId: room.id,
        kind: "owner_message",
        fromHandle: "owner",
        toHandles: targetSeats.map((s) => s.handle),
        wokenHandles: [],
        visibility,
        injectToDelta: true,
        text: input.text,
        now,
      });

      const wokenHandles: string[] = [];
      const skippedHandles: string[] = [];
      for (const seat of targetSeats) {
        yield* maybeAutoRotateSeatIfNeeded(room, seat).pipe(Effect.orElseSucceed(() => false));
        yield* deliverToSeat({
          seat,
          text: input.text,
          mode: seat.letCook ? "queue" : "auto",
          createdBy: "user",
          creationSource: "web",
        }).pipe(
          Effect.tap(() => Effect.sync(() => wokenHandles.push(seat.handle))),
          Effect.catch((cause) =>
            Effect.logWarning("Failed to wake room seat from owner message", {
              roomId: room.id,
              handle: seat.handle,
              cause,
            }).pipe(Effect.andThen(Effect.sync(() => skippedHandles.push(seat.handle)))),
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

      yield* publishUpdate(room.id);
      const snapshot = yield* buildSnapshot(room.id);
      return { entry: persistedEntry, wokenHandles, skippedHandles, snapshot };
    });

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
          const nextBoard = room.whiteboard.trim()
            ? `${room.whiteboard.trim()}\n\n---\n${input.summary.trim()}`
            : input.summary.trim();
          yield* store.updateRoom({
            roomId: room.id,
            whiteboard: nextBoard.slice(-7_800),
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
    const checkAndReserveAgentWake = Effect.fn("RoomService.checkAndReserveAgentWake")(
      function* (input: {
        readonly room: ProjectRoom;
        readonly caller: ProjectRoomSeat;
        readonly target: ProjectRoomSeat;
        readonly now: IsoDateTime;
      }) {
        if (input.target.seatId === input.caller.seatId) {
          return { allowed: false as const, reason: "self_wake" as const };
        }
        if (input.room.pausedAt != null) {
          return { allowed: false as const, reason: "room_paused" as const };
        }
        if (input.room.wakePolicy === "human_only") {
          return { allowed: false as const, reason: "human_only" as const };
        }
        if (input.target.letCook) {
          return { allowed: false as const, reason: "let_cook" as const };
        }
        if (input.room.wakePolicy === "bench_only" && input.target.role === "lead") {
          return { allowed: false as const, reason: "bench_only" as const };
        }
        const reserved = yield* store.reserveHopBudget({
          roomId: input.room.id,
          count: 1,
          now: input.now,
        });
        if (!reserved) {
          return { allowed: false as const, reason: "hop_budget" as const };
        }
        return { allowed: true as const, reason: null };
      },
    );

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
        const caller = seats.find((s) => s.threadId === input.callerThreadId);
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
          sourceThreadId: caller.threadId,
          sourceRunId: input.sourceRunId ?? null,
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
            Effect.tap(() => Effect.sync(() => wokenHandles.push(target.handle))),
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
        const caller = seats.find((s) => s.threadId === input.callerThreadId);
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
          const nextBoard = room.whiteboard.trim()
            ? `${room.whiteboard.trim()}\n\n---\n[@${caller.handle}] ${input.summary.trim()}`
            : `[@${caller.handle}] ${input.summary.trim()}`;
          yield* store.updateRoom({
            roomId: room.id,
            whiteboard: nextBoard.slice(-7_800),
            now,
          });
        }

        const guard =
          effectiveMode === "passive_pin"
            ? { allowed: false as const, reason: null }
            : yield* checkAndReserveAgentWake({ room, caller, target: lead, now });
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
          sourceThreadId: caller.threadId,
          sourceRunId: input.sourceRunId ?? null,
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
        const caller = seats.find((s) => s.threadId === input.callerThreadId);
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

        const now = yield* nowIso;
        const guard = yield* checkAndReserveAgentWake({ room, caller, target, now });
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
          sourceThreadId: caller.threadId,
          text: input.text,
          now,
        });

        yield* maybeAutoRotateSeatIfNeeded(room, target).pipe(Effect.orElseSucceed(() => false));
        yield* deliverToSeat({
          seat: target,
          text: input.text,
          mode: "auto",
          createdBy: "agent",
          creationSource: "mcp",
        }).pipe(
          Effect.tapError(() =>
            store.releaseHopBudget({ roomId: room.id, count: 1, now }).pipe(Effect.ignore),
          ),
        );

        const persistedEntry =
          (yield* store.updateEntryWokenHandles({
            entryId: entry.id,
            wokenHandles: [target.handle],
          })) ?? entry;

        yield* publishUpdate(room.id);
        return {
          entry: persistedEntry,
          targetHandle: target.handle,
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
        const seats = yield* store.listSeats(room.id);
        const interruptedHandles: string[] = [];
        const results: ProjectRoomSeatStopResult[] = [];
        for (const seat of seats) {
          let outcome: ProjectRoomSeatStopResult["outcome"];
          let message: string | undefined;
          if (seat.environmentId !== localEnvironmentId) {
            const remoteOutcome = yield* Effect.gen(function* () {
              const { links, mcp } = yield* requirePeerServices();
              yield* links.resolve(seat.environmentId);
              yield* mcp.call({
                environmentId: seat.environmentId,
                tool: "t3_thread_interrupt",
                arguments: { threadId: seat.threadId, stop: true },
                limits: peerCallLimits(seat),
                success: Schema.Unknown,
              });
              return {
                outcome: "stopped" as ProjectRoomSeatStopResult["outcome"],
                message: undefined as string | undefined,
              };
            }).pipe(Effect.catch((cause) => Effect.succeed(classifyStopError(cause))));
            outcome = remoteOutcome.outcome;
            message = remoteOutcome.message;
          } else {
            const localOutcome = yield* threads
              .interruptThread({
                projectId: seat.targetProjectId,
                threadId: seat.threadId,
                commandId: (yield* nextId("cmd")) as CommandId,
                reason: "Project room stopped by owner.",
              })
              .pipe(
                Effect.as({
                  outcome: "stopped" as ProjectRoomSeatStopResult["outcome"],
                  message: undefined as string | undefined,
                }),
                Effect.catch((cause) => Effect.succeed(classifyStopError(cause))),
              );
            outcome = localOutcome.outcome;
            message = localOutcome.message;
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
            ...(message === undefined ? {} : { message }),
          });
        }
        const problemResults = results.filter(
          (r) => r.outcome === "failed" || r.outcome === "unknown",
        );
        const allStopped = problemResults.length === 0;
        const now = yield* nowIso;
        if (!allStopped) {
          yield* store.appendEntry({
            roomId: room.id,
            kind: "system",
            fromHandle: "system",
            toHandles: [],
            wokenHandles: [],
            visibility: "room",
            text: `部分席位停止失败或状态未知：${problemResults
              .map((r) => `@${r.handle}（${r.outcome === "unknown" ? "未知" : "失败"}）`)
              .join("、")}。`,
            now,
          });
        } else if (interruptedHandles.length > 0) {
          yield* store.appendEntry({
            roomId: room.id,
            kind: "system",
            fromHandle: "system",
            toHandles: [],
            wokenHandles: [],
            visibility: "room",
            text: `已停止全群运行（${interruptedHandles.map((h) => `@${h}`).join("、")}）。`,
            now,
          });
        }
        yield* publishUpdate(room.id);
        const snapshot = yield* buildSnapshot(room.id);
        return { interruptedHandles, results, allStopped, snapshot };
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
        if (input.archived) {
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

    const sendSeat: RoomServiceShape["sendSeat"] = Effect.fn("RoomService.sendSeat")(
      function* (input) {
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
            message: `Seat ${input.seatId} not found in room ${room.id}.`,
          });
        }
        const clientRequestId =
          input.clientRequestId !== undefined && input.clientRequestId.trim().length > 0
            ? input.clientRequestId.trim()
            : undefined;
        if (clientRequestId !== undefined) {
          const existingEntry = yield* store.findEntryByClientRequestId(room.id, clientRequestId);
          if (existingEntry !== null) {
            return {
              seatId: seat.seatId,
              environmentId: seat.environmentId,
              threadId: seat.threadId,
              handle: seat.handle,
              delivered: true,
              runId: existingEntry.sourceRunId,
              entry: existingEntry,
            };
          }
        }
        // Check idle/cross-day rotation BEFORE updating `lastActiveAt`.
        yield* maybeAutoRotateSeatIfNeeded(room, seat).pipe(Effect.orElseSucceed(() => false));
        const dispatchMode = input.dispatchMode ?? (seat.letCook ? "queue" : "auto");
        const delivered = yield* deliverToSeat({
          seat,
          text: input.text,
          mode: dispatchMode,
          attachments: input.attachments,
          createdBy: "user",
          creationSource: "web",
          ...(clientRequestId === undefined ? {} : { clientRequestId }),
        });
        const now = yield* nowIso;
        // Owner direct message resets hop budget and updates lastActiveAt after delivery.
        yield* store
          .updateRoom({ roomId: room.id, hopsUsedSinceHuman: 0, now })
          .pipe(Effect.ignore);
        yield* store
          .touchSeatLastActive({ roomId: room.id, seatId: seat.seatId, at: now })
          .pipe(Effect.ignore);
        const entry = yield* store.appendEntry({
          roomId: room.id,
          kind: "owner_message",
          fromHandle: "owner",
          toHandles: [seat.handle],
          wokenHandles: [seat.handle],
          visibility: "private",
          sourceThreadId: seat.threadId,
          sourceRunId: delivered.runId as RunId | null,
          injectToDelta: false,
          clientRequestId,
          text: input.text,
          now,
        });
        yield* publishUpdate(room.id);
        return {
          seatId: seat.seatId,
          environmentId: seat.environmentId,
          threadId: seat.threadId,
          handle: seat.handle,
          delivered: true,
          runId: delivered.runId,
          entry,
        };
      },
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
          const activePt =
            preRecords?.providerThreads.find((pt) => pt.status !== "closed") ??
            preRecords?.providerThreads.at(-1) ??
            null;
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
            limit: 50,
            latest: true,
          });
          persistedCard = input.handoffCard
            ? buildBoundedSeatHandoffCard({
                card: input.handoffCard,
                generation: expectedGeneration,
                now: reserveNow,
              })
            : deriveFallbackSeatHandoffCard({
                seat,
                entries: ownEntries,
                note: input.note,
                generation: expectedGeneration,
                now: reserveNow,
                artifactRefs: input.artifactRefs,
              });
          promptText = buildHandoffCapsuleV2({
            room,
            seat,
            card: persistedCard,
            note: input.note,
          });
        }

        // Never force-clear a seat that has pending approvals; defer atomically preserving full original request.
        if (hasPendingApproval) {
          yield* store.deferSeatHandoff({
            roomId: room.id,
            seatId: seat.seatId,
            mode: contextMode,
            note: input.note ?? null,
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
              const activePt =
                postRecords?.providerThreads.find((pt) => pt.status !== "closed") ??
                postRecords?.providerThreads.at(-1) ??
                null;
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
      function* (room: ProjectRoom, seat: ProjectRoomSeat) {
        if (room.archivedAt !== null || room.pausedAt != null) return false;
        if (seat.handoffInFlightGen != null) return false;

        let hasActiveRun = false;
        let hasPendingApproval = false;
        let usedTokens: number | null = null;
        let modelMaxTokens: number | null = null;

        if (seat.environmentId === localEnvironmentId) {
          const records = yield* threads
            .getThreadRecords(seat.threadId, [
              "runs",
              "providerThreads",
              "providerTurns",
              "runtimeRequests",
            ])
            .pipe(Effect.orElseSucceed(() => null));
          if (records === null) return false;
          hasActiveRun = records.runs.some(isRunLive);
          hasPendingApproval = records.runtimeRequests.some((r) => r.status === "pending");
          const watermark = deriveSeatContextWatermark({
            contextGeneration: seat.contextGeneration ?? 1,
            boundaryProviderThreadId: seat.contextBoundaryProviderThreadId,
            boundaryTurnOrdinal: seat.contextBoundaryTurnOrdinal,
            boundaryAt: seat.contextBoundaryAt,
            providerThreads: records.providerThreads,
            providerTurns: records.providerTurns ?? [],
          });
          usedTokens = watermark.usedTokens;
          modelMaxTokens = watermark.maxTokens;
        } else {
          const cached = remoteSeatCache.get(seat.seatId);
          if (cached === undefined) return false;
          hasActiveRun = cached.state === "working" || cached.state === "cooking";
          hasPendingApproval = cached.pendingRefs.length > 0;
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
        });

        const hasExistingPending = seat.pendingHandoffMode != null;
        const shouldRotate = lifecycle.action === "rotate" || hasExistingPending;
        if (!shouldRotate) return false;

        // Preserve any explicit deferred request fields instead of overwriting with auto-rotation reason.
        const mode: "handoff" | "clean" = seat.pendingHandoffMode ?? "handoff";
        const reasonText = hasExistingPending
          ? (seat.pendingHandoffNote ?? undefined)
          : lifecycle.reason === "hard_tokens"
            ? `上下文触达硬上限（${usedTokens}/${lifecycle.hardLimitTokens} tokens）自动换班`
            : "满足空闲/跨天轮换条件自动换班";

        if (hasActiveRun || hasPendingApproval) {
          if (!hasExistingPending) {
            yield* store
              .setSeatPendingHandoff({
                roomId: room.id,
                seatId: seat.seatId,
                mode,
                note: reasonText ?? null,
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
            ...(reasonText === undefined ? {} : { note: reasonText }),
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
      const records = yield* threads
        .getThreadRecords(input.seat.threadId, [
          "runs",
          "providerThreads",
          "turnItems",
          "runtimeRequests",
        ])
        .pipe(Effect.orElseSucceed(() => null));
      if (records === null) return false;

      const hasActiveRun = records.runs.some(isRunLive);
      if (hasActiveRun) {
        return false;
      }

      const sortedRuns = [...records.runs]
        .filter((r) => r.status !== "rolled_back")
        .toSorted((a, b) => a.ordinal - b.ordinal);
      const targetRun =
        input.explicitRunId !== undefined
          ? records.runs.find((r) => r.id === input.explicitRunId)
          : sortedRuns.at(-1);
      if (targetRun === undefined) return false;

      // Only project runs that are still in a valid terminal state (not rolled back / cancelled).
      if (
        targetRun.status !== "completed" &&
        targetRun.status !== "failed" &&
        targetRun.status !== "interrupted"
      ) {
        return false;
      }
      if (input.explicitRunStatus !== undefined && targetRun.status !== input.explicitRunStatus) {
        return false;
      }
      // Skip runs that completed before this seat joined the room (e.g. late
      // provider-session.detached / updated events on a pre-existing idle thread).
      const targetCompletedMs =
        targetRun.completedAt !== null && targetRun.completedAt !== undefined
          ? DateTime.toEpochMillis(targetRun.completedAt)
          : NaN;
      const seatJoinedMs = Date.parse(input.seat.createdAt);
      if (
        Number.isFinite(targetCompletedMs) &&
        Number.isFinite(seatJoinedMs) &&
        targetCompletedMs < seatJoinedMs
      ) {
        return false;
      }

      const pendingWork = derivePendingBackgroundWork({
        latestRun: targetRun,
        providerThreads: records.providerThreads,
        turnItems: records.turnItems,
        hasActiveRun,
        runs: sortedRuns,
        pullRequests: records.thread.pullRequests,
      });
      const shell = yield* threads
        .getThreadShell(input.seat.threadId)
        .pipe(Effect.orElseSucceed(() => null));
      if (
        backgroundWorkHoldsCompletion(pendingWork) ||
        (shell !== null && monitorHoldsWakeCompletion(shell))
      ) {
        return false;
      }

      const runItems = records.turnItems.filter((item) => item.runId === targetRun.id);
      const text = formatTurnCompleteSummary({ status: targetRun.status, turnItems: runItems });
      const now = yield* nowIso;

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
          text,
          now,
        })
        .pipe(Effect.orElseSucceed(() => null));

      return entry !== null;
    });

    const handleOrchestrationEvent = Effect.fn("RoomService.handleOrchestrationEvent")(function* (
      stored: OrchestrationV2StoredEvent,
    ) {
      const event = stored.event;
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
        event.type === "run.created" ||
        event.type === "run.updated" ||
        event.type === "turn-item.updated";

      if (shouldCheckSettlement || shouldCheckWatermark || isUrgentApproval || isOrdinaryProgress) {
        const found = yield* store
          .findActiveSeatByThread(event.threadId, localEnvironmentId)
          .pipe(Effect.orElseSucceed(() => null));
        if (found !== null) {
          const { room, seat } = found;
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
          const activeRemote = yield* store
            .findActiveRemoteSeats(localEnvironmentId)
            .pipe(Effect.orElseSucceed(() => []));
          const dirtyRooms = new Set<RoomId>();
          for (const { room, seat } of activeRemote) {
            const synced = yield* syncRemoteSeat(room, seat).pipe(Effect.orElseSucceed(() => null));
            if (synced?.changed) {
              dirtyRooms.add(room.id);
            }
            const rotated = yield* maybeAutoRotateSeatIfNeeded(room, seat).pipe(
              Effect.orElseSucceed(() => false),
            );
            if (rotated) dirtyRooms.add(room.id);
          }
          const activeRooms = yield* store
            .listRooms({ includeArchived: false })
            .pipe(Effect.orElseSucceed(() => []));
          for (const room of activeRooms) {
            if (room.pausedAt != null) continue;
            const roomSeats = yield* store.listSeats(room.id).pipe(Effect.orElseSucceed(() => []));
            for (const seat of roomSeats) {
              if (seat.environmentId !== localEnvironmentId) continue;
              const idlePolicy =
                seat.contextPolicy?.idleRotateAfterMs ?? room.contextPolicy?.idleRotateAfterMs;
              if (seat.pendingHandoffMode == null && idlePolicy == null) continue;
              const rotated = yield* maybeAutoRotateSeatIfNeeded(room, seat).pipe(
                Effect.orElseSucceed(() => false),
              );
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
          const subscription = yield* PubSub.subscribe(updatesPubSub);
          const initialList = yield* listRooms({});
          const initialTarget = yield* resolveTargetRoomForSubscribe(input);
          const initialDetail =
            initialTarget.activeRoomId === null
              ? null
              : yield* buildSnapshot(initialTarget.activeRoomId).pipe(
                  Effect.orElseSucceed(() => null),
                );

          const initialEvent: ProjectRoomStreamEvent = {
            type: "snapshot",
            rooms: [...initialList.rooms],
            detail: initialDetail,
            archivedRoom: initialTarget.archivedRoom,
          };

          const liveStream = Stream.fromSubscription(subscription).pipe(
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
                const currentList = yield* listRooms({});
                const resolved = yield* resolveTargetRoomForSubscribe(input);
                const detail =
                  resolved.activeRoomId === null
                    ? null
                    : yield* buildSnapshot(resolved.activeRoomId).pipe(
                        Effect.orElseSucceed(() => null),
                      );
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

    return RoomService.of({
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
      agentPost,
      agentFeedLead,
      agentSendSeat,
      reconcileInFlightHandoffs,
      notifyRoomUpdated: publishUpdate,
      startObserver,
    });
  }),
);
