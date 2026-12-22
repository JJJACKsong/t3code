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
  type ProjectRoomPendingRequestRef,
  type ProjectRoomPostMessageInput,
  type ProjectRoomPostMessageResult,
  type ProjectRoomRemoveSeatInput,
  type ProjectRoomSeat,
  type ProjectRoomSeatView,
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
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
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
import { buildHandoffCapsule, formatTurnCompleteSummary } from "./RoomDeltaBuilder.ts";
import * as RoomStore from "./RoomStore.ts";
import * as SecureRandom from "effect/crypto/SecureRandom";

const RemoteThreadLaunchSuccess = Schema.Struct({
  threadId: ThreadId,
  projectId: ProjectId,
  modelSelection: Schema.Unknown,
  runId: Schema.NullOr(Schema.String),
  status: Schema.NullOr(Schema.String),
});

function deriveSeatContextWatermark(input: {
  readonly contextGeneration: number;
  readonly providerThreads: ReadonlyArray<{
    readonly contextUsage?:
      | {
          readonly usedTokens?: number | null | undefined;
          readonly maxTokens?: number | null | undefined;
        }
      | null
      | undefined;
  }>;
  readonly providerTurns?: ReadonlyArray<{
    readonly tokenUsage?:
      | {
          readonly usedTokens?: number | null | undefined;
          readonly maxTokens?: number | null | undefined;
        }
      | null
      | undefined;
  }>;
}): ProjectRoomContextWatermark {
  let usedTokens: number | null = null;
  let maxTokens: number | null = null;

  const latestTurnWithUsage = input.providerTurns
    ? [...input.providerTurns].reverse().find((turn) => turn.tokenUsage?.usedTokens !== undefined)
    : undefined;
  if (
    latestTurnWithUsage?.tokenUsage?.usedTokens !== undefined &&
    latestTurnWithUsage.tokenUsage.usedTokens !== null
  ) {
    usedTokens = Math.max(0, Math.round(latestTurnWithUsage.tokenUsage.usedTokens));
    if (
      typeof latestTurnWithUsage.tokenUsage.maxTokens === "number" &&
      latestTurnWithUsage.tokenUsage.maxTokens > 0
    ) {
      maxTokens = Math.round(latestTurnWithUsage.tokenUsage.maxTokens);
    }
  }

  if (usedTokens === null || maxTokens === null) {
    const threadWithUsage = [...input.providerThreads]
      .reverse()
      .find((pt) => pt.contextUsage != null);
    if (threadWithUsage?.contextUsage != null) {
      if (usedTokens === null && typeof threadWithUsage.contextUsage.usedTokens === "number") {
        usedTokens = Math.max(0, Math.round(threadWithUsage.contextUsage.usedTokens));
      }
      if (
        maxTokens === null &&
        typeof threadWithUsage.contextUsage.maxTokens === "number" &&
        threadWithUsage.contextUsage.maxTokens > 0
      ) {
        maxTokens = Math.round(threadWithUsage.contextUsage.maxTokens);
      }
    }
  }

  const ratio =
    usedTokens !== null && maxTokens !== null && maxTokens > 0 ? usedTokens / maxTokens : null;
  const level: RoomContextWatermarkLevel =
    ratio !== null && ratio >= ROOM_WATERMARK_URGENT_RATIO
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
    input: ProjectRoomAddSeatInput,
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
  readonly sendSeat: (
    input: ProjectRoomSendSeatInput,
  ) => Effect.Effect<ProjectRoomSendSeatResult, ProjectRoomError>;
  readonly handoffSeat: (
    input: ProjectRoomHandoffSeatInput,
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
        const [peerInfo, unreadCount] = yield* Effect.all([
          resolveRemotePeerInfo(seat.environmentId),
          store.countUnreadForSeat({ roomId: room.id, seat }),
        ]);
        let state: RoomSeatState = peerInfo.status === "offline" ? "paused" : "idle";
        let threadTitle = seat.name || `@${seat.handle}`;
        let modelSelection: ModelSelection | null = null;
        let runtimeMode: ProjectRoomSeatView["runtimeMode"] =
          seat.workspaceMode === "read_only" ? "approval-required" : "full-access";
        let interactionMode: ProjectRoomSeatView["interactionMode"] =
          seat.workspaceMode === "read_only" ? "plan" : "default";
        let worktreePath: string | null = null;
        let branch: string | null = null;
        let activeRunSummary: string | null = null;

        if (peerInfo.status === "online" && Option.isSome(peerMcpOpt)) {
          const remoteDetail = yield* peerMcpOpt.value
            .call({
              environmentId: seat.environmentId,
              tool: "t3_thread_read",
              arguments: { threadId: seat.threadId, limit: 1 },
              limits: peerCallLimits(seat),
              success: OrchestratorMcpThreadReadResult,
            })
            .pipe(Effect.timeoutOption(Duration.millis(2_500)), Effect.orElseSucceed(Option.none));
          if (Option.isSome(remoteDetail)) {
            const detail = remoteDetail.value.thread;
            threadTitle = detail.title;
            modelSelection = {
              instanceId: detail.providerInstanceId,
              model: detail.model,
            };
            runtimeMode = detail.runtimeMode;
            interactionMode = detail.interactionMode;
            worktreePath = detail.worktreePath;
            branch = detail.branch;
            if (detail.status === "running" || detail.status === "starting") {
              state = seat.role === "lead" ? "cooking" : "working";
              activeRunSummary = detail.status;
            } else if (detail.status === "waiting") {
              state = "waiting_owner";
            } else if (detail.status === "failed") {
              state = "error";
            } else if (detail.status === "interrupted") {
              state = "paused";
            }
            const latestRemoteRun = [...remoteDetail.value.recentRuns].at(-1);
            if (
              latestRemoteRun &&
              (latestRemoteRun.status === "completed" ||
                latestRemoteRun.status === "failed" ||
                latestRemoteRun.status === "interrupted")
            ) {
              const completedMs = latestRemoteRun.completedAt
                ? Date.parse(String(latestRemoteRun.completedAt))
                : NaN;
              const joinedMs = Date.parse(seat.createdAt);
              // Enforce the same pre-join history filter for remote seats.
              if (
                !Number.isFinite(completedMs) ||
                !Number.isFinite(joinedMs) ||
                completedMs >= joinedMs
              ) {
                const now = yield* nowIso;
                yield* store
                  .appendTurnSummaryOnce({
                    roomId: room.id,
                    fromSeatId: seat.seatId,
                    fromHandle: seat.handle,
                    toHandles: [],
                    wokenHandles: [],
                    visibility: "room",
                    sourceThreadId: seat.threadId,
                    sourceRunId: latestRemoteRun.runId,
                    runStatus: latestRemoteRun.status,
                    text:
                      latestRemoteRun.status === "failed"
                        ? "本轮失败（远端席位）"
                        : latestRemoteRun.status === "interrupted"
                          ? "本轮已中断（远端席位）"
                          : "本轮完成（远端席位，点开查看详情）",
                    now,
                  })
                  .pipe(Effect.ignore);
              }
            }
          }
        }

        const contextWatermark = deriveSeatContextWatermark({
          contextGeneration: seat.contextGeneration ?? 1,
          providerThreads: [],
        });

        return {
          view: {
            ...seat,
            threadTitle,
            projectTitle: String(seat.targetProjectId),
            modelSelection,
            runtimeMode,
            interactionMode,
            state,
            activeRunSummary,
            unreadCount,
            worktreePath,
            branch,
            latestTurnSummary: latestTurnSummary?.text ?? null,
            pendingRequestCount: 0,
            contextWatermark,
            isRemote: true,
            environmentLabel: peerInfo.label,
            environmentStatus: peerInfo.status,
          } satisfies ProjectRoomSeatView,
          pendingRefs: [] as ProjectRoomPendingRequestRef[],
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
        contextWatermark = deriveSeatContextWatermark({
          contextGeneration: seat.contextGeneration ?? 1,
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
      const [rawSeats, latestSummaries, entries, latestSeq, ownerUnreadCount] = yield* Effect.all([
        store.listSeats(roomId),
        store.getLatestTurnSummaryBySeat(roomId),
        store.listEntries({
          roomId,
          afterSeq: options?.afterSeq ?? 0,
          limit: options?.limit ?? 100,
          latest: options?.afterSeq === undefined,
        }),
        store.getLatestSeq(roomId),
        store.countUnreadForOwner({ roomId, ownerLastReadSeq: room.ownerLastReadSeq }),
      ]);

      const seats: ProjectRoomSeatView[] = [];
      const pendingRequests: ProjectRoomPendingRequestRef[] = [];
      for (const seat of rawSeats) {
        const built = yield* buildSeatView(room, seat, latestSummaries.get(seat.threadId));
        seats.push(built.view);
        pendingRequests.push(...built.pendingRefs);
      }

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
      const [seats, latestSeq, ownerUnreadCount] = yield* Effect.all([
        store.listSeats(room.id),
        store.getLatestSeq(room.id),
        store.countUnreadForOwner({ roomId: room.id, ownerLastReadSeq: room.ownerLastReadSeq }),
      ]);
      let workingCount = 0;
      let attentionCount = 0;
      for (const seat of seats) {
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
      return {
        room,
        seatCount: seats.length,
        workingCount,
        attentionCount,
        ownerUnreadCount,
        latestSeq,
        leadThreadId: room.leadThreadId,
        seatThreadIds: seats.map((s) => s.threadId),
      } satisfies ProjectRoomSummary;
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
        const active = yield* store.findActiveSeatByThread(input.threadId);
        if (active !== null) {
          return { room: yield* buildSummary(active.room), archivedRoom: null };
        }
        const archived = yield* store.findSeatByThread(input.threadId, { includeArchived: true });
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
            // Read-only seats must enforce read-only sandbox defaults instead of inheriting lead full-access.
            runtimeMode:
              input.workspaceMode === "read_only" ? "approval-required" : leadThread.runtimeMode,
            interactionMode:
              input.workspaceMode === "read_only" ? "plan" : leadThread.interactionMode,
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
        const existing = yield* store.findActiveSeatByThread(input.threadId);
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
              remoteRead.thread.runtimeMode !== "approval-required"
            ) {
              return yield* new ProjectRoomError({
                code: "policy_blocked",
                message: `Remote thread ${input.threadId} has runtimeMode "${remoteRead.thread.runtimeMode}" which grants write access.`,
              });
            }
            const alreadyInRoom = yield* store.findActiveSeatByThread(remoteRead.thread.threadId);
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
          if (workspaceMode === "read_only" && existingThread.runtimeMode !== "approval-required") {
            return yield* new ProjectRoomError({
              code: "policy_blocked",
              message: `Existing thread ${existingThread.id} has runtimeMode "${existingThread.runtimeMode}" which grants write access. Switch it to approval-required or attach with workspaceMode "worktree".`,
            });
          }
          const alreadyInRoom = yield* store.findActiveSeatByThread(existingThread.id);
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

        const latestSeq = yield* store.getLatestSeq(room.id);
        const joinedEventSequence = yield* eventSink
          .latestSequence()
          .pipe(Effect.orElseSucceed(() => 0));
        const { seat } = yield* store.addSeat({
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
          text: `@${handle} 入席（${isRemote ? "远端 · " : ""}${workspaceMode === "read_only" ? "只读共享" : "独立 worktree"}）${seat.responsibility ? `：${seat.responsibility}` : ""}。`,
          now,
        });

        // Confirm initial prompt delivery before recording `handle` as woken.
        if (input.threadId !== undefined && input.initialPrompt !== undefined) {
          if (isRemote) {
            const { mcp } = yield* requirePeerServices();
            yield* mcp
              .call({
                environmentId,
                tool: "t3_thread_send",
                arguments: { threadId, message: input.initialPrompt, mode: "auto" },
                limits: peerCallLimits(seat),
                success: OrchestratorMcpThreadSendResult,
              })
              .pipe(
                Effect.tap(() =>
                  store.updateEntryWokenHandles({ entryId: entry.id, wokenHandles: [handle] }),
                ),
                Effect.mapError((cause) =>
                  toOrchestrationError(`Failed to deliver initial prompt to @${handle}`, cause),
                ),
              );
          } else {
            yield* threads
              .sendToThread({
                projectId: actualProjectId,
                commandId: (yield* nextId("cmd")) as CommandId,
                threadId,
                messageId: (yield* nextId("msg")) as MessageId,
                text: input.initialPrompt,
                attachments: [],
                mode: "auto",
                createdBy: "user",
                creationSource: "web",
              })
              .pipe(
                Effect.tap(() =>
                  store.updateEntryWokenHandles({ entryId: entry.id, wokenHandles: [handle] }),
                ),
                Effect.mapError((cause) =>
                  toOrchestrationError(`Failed to deliver initial prompt to @${handle}`, cause),
                ),
              );
          }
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
        yield* store.updateSeat({
          roomId: input.roomId,
          seatId: input.seatId,
          handle: input.handle,
          name: input.name,
          responsibility: input.responsibility,
          letCook: input.letCook,
          now,
        });
        yield* publishUpdate(input.roomId);
        return yield* buildSnapshot(input.roomId);
      },
    );

    const removeSeat: RoomServiceShape["removeSeat"] = Effect.fn("RoomService.removeSeat")(
      function* (input) {
        const now = yield* nowIso;
        yield* store.removeSeat({
          roomId: input.roomId,
          seatId: input.seatId,
          now,
        });
        yield* publishUpdate(input.roomId);
        return yield* buildSnapshot(input.roomId);
      },
    );

    const updateRoom: RoomServiceShape["updateRoom"] = Effect.fn("RoomService.updateRoom")(
      function* (input) {
        const now = yield* nowIso;
        yield* store.updateRoom({
          roomId: input.roomId,
          title: input.title,
          whiteboard: input.whiteboard,
          rules: input.rules,
          wakePolicy: input.wakePolicy,
          hopBudgetPerHumanTurn: input.hopBudgetPerHumanTurn,
          now,
        });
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
        kind: "agent_post",
        fromHandle: "owner",
        toHandles: targetSeats.map((s) => s.handle),
        wokenHandles: [],
        visibility,
        text: input.text,
        now,
      });

      const wokenHandles: string[] = [];
      const skippedHandles: string[] = [];
      for (const seat of targetSeats) {
        yield* threads
          .sendToThread({
            projectId: seat.targetProjectId,
            commandId: (yield* nextId("cmd")) as CommandId,
            threadId: seat.threadId,
            messageId: (yield* nextId("msg")) as MessageId,
            text: input.text,
            attachments: [],
            mode: seat.letCook ? "queue" : "auto",
            createdBy: "user",
            creationSource: "web",
          })
          .pipe(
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
          text: input.text,
          now,
        });

        const wokenHandles: string[] = [];
        const failedHandles: string[] = [];
        for (const target of reservedTargets) {
          yield* threads
            .sendToThread({
              projectId: target.targetProjectId,
              commandId: (yield* nextId("cmd")) as CommandId,
              threadId: target.threadId,
              messageId: (yield* nextId("msg")) as MessageId,
              text: input.text,
              attachments: [],
              mode: "auto",
              createdBy: "agent",
              creationSource: "mcp",
            })
            .pipe(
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
          text: input.summary,
          now,
        });

        let persistedEntry = entry;
        if (guard.allowed && effectiveMode !== "passive_pin") {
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

        const sendResult =
          target.environmentId !== localEnvironmentId
            ? yield* Effect.gen(function* () {
                const { mcp } = yield* requirePeerServices();
                return yield* mcp.call({
                  environmentId: target.environmentId,
                  tool: "t3_thread_send",
                  arguments: { threadId: target.threadId, message: input.text, mode: "auto" },
                  limits: peerCallLimits(target),
                  success: OrchestratorMcpThreadSendResult,
                });
              }).pipe(
                Effect.tapError(() =>
                  store.releaseHopBudget({ roomId: room.id, count: 1, now }).pipe(Effect.ignore),
                ),
                Effect.mapError((cause) =>
                  toOrchestrationError(`Failed to deliver message to @${target.handle}`, cause),
                ),
              )
            : yield* threads
                .sendToThread({
                  projectId: target.targetProjectId,
                  commandId: (yield* nextId("cmd")) as CommandId,
                  threadId: target.threadId,
                  messageId: (yield* nextId("msg")) as MessageId,
                  text: input.text,
                  attachments: [],
                  mode: "auto",
                  createdBy: "agent",
                  creationSource: "mcp",
                })
                .pipe(
                  Effect.tapError(() =>
                    store.releaseHopBudget({ roomId: room.id, count: 1, now }).pipe(Effect.ignore),
                  ),
                  Effect.mapError((cause) =>
                    toOrchestrationError(`Failed to deliver message to @${target.handle}`, cause),
                  ),
                );
        void sendResult;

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
        for (const seat of seats) {
          const interrupted =
            seat.environmentId !== localEnvironmentId
              ? yield* Effect.gen(function* () {
                  const { mcp } = yield* requirePeerServices();
                  yield* mcp.call({
                    environmentId: seat.environmentId,
                    tool: "t3_thread_interrupt",
                    arguments: { threadId: seat.threadId },
                    limits: peerCallLimits(seat),
                    success: Schema.Unknown,
                  });
                  return true;
                }).pipe(Effect.orElseSucceed(() => false))
              : yield* threads
                  .interruptThread({
                    projectId: seat.targetProjectId,
                    threadId: seat.threadId,
                    commandId: (yield* nextId("cmd")) as CommandId,
                    reason: "Project room stopped by owner.",
                  })
                  .pipe(
                    Effect.as(true),
                    Effect.orElseSucceed(() => false),
                  );
          if (interrupted) {
            interruptedHandles.push(seat.handle);
          }
        }
        if (interruptedHandles.length > 0) {
          const now = yield* nowIso;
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
        return { interruptedHandles, snapshot };
      },
    );

    const archiveRoom: RoomServiceShape["archiveRoom"] = Effect.fn("RoomService.archiveRoom")(
      function* (input) {
        const now = yield* nowIso;
        // Archive NEVER deletes worktrees and NEVER closes TaskBoard tasks.
        yield* store.updateRoom({
          roomId: input.roomId,
          archivedAt: input.archived ? now : null,
          now,
        });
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
        const dispatchMode = input.dispatchMode ?? (seat.letCook ? "queue" : "auto");
        if (seat.environmentId !== localEnvironmentId) {
          const { links, mcp } = yield* requirePeerServices();
          yield* links
            .resolve(seat.environmentId)
            .pipe(
              Effect.mapError((cause) =>
                toOrchestrationError(`Remote environment for @${seat.handle} is offline`, cause),
              ),
            );
          if ((input.attachments?.length ?? 0) > 0) {
            return yield* new ProjectRoomError({
              code: "invalid_input",
              message:
                "Direct attachments to remote seats are not supported yet; open the remote seat thread to attach files.",
            });
          }
          yield* mcp
            .call({
              environmentId: seat.environmentId,
              tool: "t3_thread_send",
              arguments: {
                threadId: seat.threadId,
                message: input.text,
                mode: dispatchMode,
              },
              limits: peerCallLimits(seat),
              success: OrchestratorMcpThreadSendResult,
            })
            .pipe(
              Effect.mapError((cause) =>
                toOrchestrationError(
                  `Failed to deliver message to remote seat @${seat.handle}`,
                  cause,
                ),
              ),
            );
        } else {
          yield* threads
            .sendToThread({
              projectId: seat.targetProjectId,
              commandId: (yield* nextId("cmd")) as CommandId,
              threadId: seat.threadId,
              messageId: (yield* nextId("msg")) as MessageId,
              text: input.text,
              attachments: input.attachments ?? [],
              mode: dispatchMode,
              createdBy: "user",
              creationSource: "web",
            })
            .pipe(
              Effect.mapError((cause) =>
                toOrchestrationError(`Failed to deliver message to @${seat.handle}`, cause),
              ),
            );
        }
        return {
          seatId: seat.seatId,
          environmentId: seat.environmentId,
          threadId: seat.threadId,
          handle: seat.handle,
          delivered: true,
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
        const seats = yield* store.listSeats(room.id);
        const seat = seats.find((s) => s.seatId === input.seatId);
        if (seat === undefined) {
          return yield* new ProjectRoomError({
            code: "not_found",
            message: `Seat ${input.seatId} not found in room ${room.id}.`,
          });
        }
        const expectedGeneration = seat.contextGeneration ?? 1;
        const recentEntries = yield* store.listEntries({
          roomId: room.id,
          limit: 20,
          latest: true,
        });
        const capsule = buildHandoffCapsule({
          room,
          seat,
          recentEntries,
          note: input.note,
        });
        const latestSeq = yield* store.getLatestSeq(room.id);

        // Strictly require accepted `freshContext: true` delivery BEFORE advancing generation or cursor.
        if (seat.environmentId !== localEnvironmentId) {
          const { links, mcp } = yield* requirePeerServices();
          yield* links
            .resolve(seat.environmentId)
            .pipe(
              Effect.mapError((cause) =>
                toOrchestrationError(`Remote environment for @${seat.handle} is offline`, cause),
              ),
            );
          yield* mcp
            .call({
              environmentId: seat.environmentId,
              tool: "t3_thread_send",
              arguments: {
                threadId: seat.threadId,
                message: capsule,
                mode: "queue",
                freshContext: true,
              },
              limits: peerCallLimits(seat),
              success: OrchestratorMcpThreadSendResult,
            })
            .pipe(
              Effect.mapError((cause) =>
                toOrchestrationError(`Failed to hand off remote seat @${seat.handle}`, cause),
              ),
            );
        } else {
          yield* threads
            .sendToThread({
              projectId: seat.targetProjectId,
              commandId: (yield* nextId("cmd")) as CommandId,
              threadId: seat.threadId,
              messageId: (yield* nextId("msg")) as MessageId,
              text: capsule,
              attachments: [],
              mode: "queue",
              freshContext: true,
              createdBy: "user",
              creationSource: "web",
            })
            .pipe(
              Effect.mapError((cause) =>
                toOrchestrationError(`Failed to hand off @${seat.handle}`, cause),
              ),
            );
        }

        const now = yield* nowIso;
        const nextGeneration = expectedGeneration + 1;
        const committed = yield* store.commitSeatHandoff({
          roomId: room.id,
          seatId: seat.seatId,
          expectedGeneration,
          lastSeenSeq: latestSeq,
          directoryVersionSeen: room.directoryVersion,
          entryText: `@${seat.name || seat.handle} 已轻装接棒（G${expectedGeneration} → G${nextGeneration}）。`,
          now,
        });

        yield* publishUpdate(room.id);
        const snapshot = yield* buildSnapshot(room.id);
        return {
          seatId: committed.seat.seatId,
          contextGeneration: committed.seat.contextGeneration ?? nextGeneration,
          entry: committed.entry,
          snapshot,
        };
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
      const watermark = deriveSeatContextWatermark({
        contextGeneration: seat.contextGeneration ?? 1,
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
          .findActiveSeatByThread(event.threadId)
          .pipe(Effect.orElseSucceed(() => null));
        if (found !== null) {
          const { room, seat } = found;
          const createdWatermark = shouldCheckWatermark
            ? yield* maybeRecordWatermarkAlert(room, seat)
            : false;
          if (shouldCheckSettlement) {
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
            if (createdSummary || createdWatermark || isUrgentApproval) {
              yield* publishUpdate(room.id);
            } else {
              yield* scheduleThrottledUpdate(room.id);
            }
          } else if (createdWatermark || isUrgentApproval) {
            // Approvals and new watermark alerts notify immediately without waking agents.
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
        observerStarting = false;
      },
    );

    const resolveTargetRoomForSubscribe = Effect.fn("RoomService.resolveTargetRoomForSubscribe")(
      function* (input: ProjectRoomSubscribeInput) {
        if (input.roomId !== undefined) {
          return { activeRoomId: input.roomId, archivedRoom: null as ProjectRoomSummary | null };
        }
        if (input.threadId !== undefined) {
          const active = yield* store.findActiveSeatByThread(input.threadId);
          if (active !== null) {
            return {
              activeRoomId: active.room.id,
              archivedRoom: null as ProjectRoomSummary | null,
            };
          }
          const archived = yield* store.findSeatByThread(input.threadId, { includeArchived: true });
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
      sendSeat,
      handoffSeat,
      agentPost,
      agentFeedLead,
      agentSendSeat,
      startObserver,
    });
  }),
);
