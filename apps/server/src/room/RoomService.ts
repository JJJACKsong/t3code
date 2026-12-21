import {
  CommandId,
  IsoDateTime,
  MessageId,
  isDelegatedAppThread,
  normalizeRoomHandle,
  type ModelSelection,
  type OrchestrationV2Run,
  type OrchestrationV2RuntimeRequest,
  type OrchestrationV2StoredEvent,
  type ProjectRoom,
  type ProjectRoomAddSeatInput,
  type ProjectRoomArchiveInput,
  type ProjectRoomCreateInput,
  type ProjectRoomEntry,
  ProjectRoomError,
  type ProjectRoomFeedLeadInput,
  type ProjectRoomFeedLeadResult,
  type ProjectRoomForThreadInput,
  type ProjectRoomForThreadResult,
  type ProjectRoomGetInput,
  type ProjectRoomListInput,
  type ProjectRoomListResult,
  type ProjectRoomMarkOwnerReadInput,
  type ProjectRoomPendingRequestRef,
  type ProjectRoomPostMessageInput,
  type ProjectRoomPostMessageResult,
  type ProjectRoomRemoveSeatInput,
  type ProjectRoomSeat,
  type ProjectRoomSeatView,
  type ProjectRoomSnapshot,
  type ProjectRoomStopInput,
  type ProjectRoomStopResult,
  type ProjectRoomStreamEvent,
  type ProjectRoomSubscribeInput,
  type ProjectRoomSummary,
  type ProjectRoomUpdateInput,
  type ProjectRoomUpdateSeatInput,
  type RoomAgentWakeMode,
  type RoomFeedLeadMode,
  type RoomHandle,
  type RoomId,
  type RoomSeatState,
  type RoomVisibility,
  type RoomWorkspaceMode,
  type ThreadId,
} from "@t3tools/contracts";
import {
  backgroundWorkHoldsCompletion,
  derivePendingBackgroundWork,
  monitorHoldsWakeCompletion,
} from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import {
  resolveTaskDefaultBranch,
  ThreadLaunchService,
  type ThreadLaunchWorkspaceStrategy,
} from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import { formatTurnCompleteSummary } from "./RoomDeltaBuilder.ts";
import * as RoomStore from "./RoomStore.ts";
import * as SecureRandom from "effect/crypto/SecureRandom";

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
    const random = yield* SecureRandom.SecureRandom;

    const updatesPubSub = yield* PubSub.unbounded<RoomId>();
    const lastNotifyByRoom = new Map<RoomId, number>();
    let observerFiber: Fiber.Fiber<void, unknown> | null = null;

    const nextId = (prefix: string) =>
      random.uuidV4().pipe(
        Effect.orDie,
        Effect.map((uuid) => `${prefix}_${uuid}`),
      );

    const publishUpdate = (roomId: RoomId) =>
      PubSub.publish(updatesPubSub, roomId).pipe(Effect.asVoid);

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
      const [records, projectTitle, unreadCount] = yield* Effect.all([
        threads
          .getThreadRecords(seat.threadId, ["runs", "runtimeRequests"])
          .pipe(Effect.orElseSucceed(() => null)),
        resolveProjectTitle(seat.targetProjectId),
        store.countUnreadForSeat({ roomId: room.id, seat }),
      ]);

      const pendingRefs: ProjectRoomPendingRequestRef[] = [];
      let state: RoomSeatState = "idle";
      let threadTitle = seat.name || `@${seat.handle}`;
      let modelSelection: ModelSelection | null = null;
      let worktreePath: string | null = null;
      let branch: string | null = null;
      let activeRunSummary: string | null = null;

      if (records !== null) {
        threadTitle = records.thread.title;
        modelSelection = records.thread.modelSelection;
        worktreePath = records.thread.worktreePath;
        branch = records.thread.branch;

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
          state,
          activeRunSummary,
          unreadCount,
          worktreePath,
          branch,
          latestTurnSummary: latestTurnSummary?.text ?? null,
          pendingRequestCount: pendingRefs.length,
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
        const found = yield* store.findActiveSeatByThread(input.threadId);
        if (found === null) return { room: null };
        return { room: yield* buildSummary(found.room) };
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
            runtimeMode: leadThread.runtimeMode,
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
        const environmentId = yield* envIdentity.getEnvironmentId;
        const now = yield* nowIso;

        let threadId: ThreadId;
        let actualProjectId = targetProjectId;
        if (input.threadId !== undefined) {
          const existingThread = yield* ensureTopLevelThread(input.threadId);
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
        }

        const latestSeq = yield* store.getLatestSeq(room.id);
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
          now,
        });

        yield* store.appendEntry({
          roomId: room.id,
          kind: "system",
          fromSeatId: seat.seatId,
          fromHandle: "system",
          toHandles: [handle],
          wokenHandles: input.initialPrompt ? [handle] : [],
          visibility: "room",
          text: `@${handle} 入席（${workspaceMode === "read_only" ? "只读共享" : "独立 worktree"}）${seat.responsibility ? `：${seat.responsibility}` : ""}。`,
          now,
        });

        // If attaching an existing thread with an initialPrompt, deliver directly to that seat only.
        if (input.threadId !== undefined && input.initialPrompt !== undefined) {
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
            .pipe(Effect.ignore);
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
        wokenHandles: targetSeats.map((s) => s.handle),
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
            Effect.catch(() => Effect.sync(() => skippedHandles.push(seat.handle))),
          );
      }

      yield* publishUpdate(room.id);
      const snapshot = yield* buildSnapshot(room.id);
      return { entry, wokenHandles, skippedHandles, snapshot };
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
          wokenHandles: wakesLead ? [lead.handle] : [],
          visibility: "room",
          text: input.summary,
          now,
        });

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
            .pipe(Effect.ignore);
        }

        yield* publishUpdate(room.id);
        const snapshot = yield* buildSnapshot(room.id);
        return { entry, appliedMode: input.mode, snapshot };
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

        const wakeMode: RoomAgentWakeMode = input.wakeMode ?? "none";
        const visibility: RoomVisibility = input.visibility ?? "room";
        const requested = new Set((input.toHandles ?? []).map((h) => h.toLowerCase()));
        const candidateSeats = seats.filter(
          (s) => s.seatId !== caller.seatId && requested.has(s.handle.toLowerCase()),
        );

        const allowed: ProjectRoomSeat[] = [];
        const proposed: ProjectRoomSeat[] = [];
        let policyNote = "Posted passively (woke nobody).";

        if (wakeMode === "propose" && candidateSeats.length > 0) {
          proposed.push(...candidateSeats);
          policyNote = `Proposed waking ${proposed.map((s) => `@${s.handle}`).join(", ")}.`;
        } else if (wakeMode === "respect_policy" && candidateSeats.length > 0) {
          let remaining = Math.max(0, room.hopBudgetPerHumanTurn - room.hopsUsedSinceHuman);
          for (const target of candidateSeats) {
            const blocked =
              room.wakePolicy === "human_only" ||
              target.letCook ||
              (room.wakePolicy === "bench_only" && target.role === "lead") ||
              remaining <= 0;
            if (blocked) {
              proposed.push(target);
            } else {
              allowed.push(target);
              remaining -= 1;
            }
          }
          if (allowed.length > 0 && proposed.length > 0) {
            policyNote = `Woke ${allowed.map((s) => `@${s.handle}`).join(", ")}; held ${proposed.map((s) => `@${s.handle}`).join(", ")} (letCook/policy/budget).`;
          } else if (allowed.length > 0) {
            policyNote = `Woke ${allowed.map((s) => `@${s.handle}`).join(", ")}.`;
          } else if (proposed.length > 0) {
            policyNote = `Held for owner approval (letCook/policy/budget): ${proposed.map((s) => `@${s.handle}`).join(", ")}.`;
          }
        }

        const now = yield* nowIso;
        const entry = yield* store.appendEntry({
          roomId: room.id,
          kind: proposed.length > 0 && allowed.length === 0 ? "handoff_proposal" : "agent_post",
          fromSeatId: caller.seatId,
          fromHandle: caller.handle,
          toHandles: candidateSeats.map((s) => s.handle),
          wokenHandles: allowed.map((s) => s.handle),
          proposedWakeHandles: proposed.map((s) => s.handle),
          visibility,
          sourceThreadId: caller.threadId,
          text: input.text,
          now,
        });

        yield* store.advanceSeatCursor({
          roomId: room.id,
          seatId: caller.seatId,
          seq: entry.seq,
          directoryVersionSeen: room.directoryVersion,
        });

        const wokenHandles: string[] = [];
        if (allowed.length > 0) {
          yield* store.incrementHopsUsed({ roomId: room.id, delta: allowed.length, now });
          for (const target of allowed) {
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
                Effect.ignore,
              );
          }
        }

        yield* publishUpdate(room.id);
        return {
          entry,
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

        const requiresOwnerApproval =
          effectiveMode !== "passive_pin" && (room.wakePolicy === "human_only" || lead.letCook);

        const entry = yield* store.appendEntry({
          roomId: room.id,
          kind: requiresOwnerApproval ? "handoff_proposal" : "lead_feed",
          fromSeatId: caller.seatId,
          fromHandle: caller.handle,
          toHandles: [lead.handle],
          wokenHandles:
            !requiresOwnerApproval && effectiveMode !== "passive_pin" ? [lead.handle] : [],
          proposedWakeHandles: requiresOwnerApproval ? [lead.handle] : [],
          visibility: "room",
          sourceThreadId: caller.threadId,
          text: input.summary,
          now,
        });

        if (!requiresOwnerApproval && effectiveMode !== "passive_pin") {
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
            .pipe(Effect.ignore);
        }

        yield* publishUpdate(room.id);
        const snapshot = yield* buildSnapshot(room.id);
        return { entry, appliedMode: effectiveMode, snapshot };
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
        if (target.letCook) {
          return yield* new ProjectRoomError({
            code: "policy_blocked",
            message: `Seat @${target.handle} has letCook protection enabled. Use t3_room_feed_lead or passive t3_room_post instead.`,
          });
        }

        const now = yield* nowIso;
        const entry = yield* store.appendEntry({
          roomId: room.id,
          kind: "agent_post",
          fromSeatId: caller.seatId,
          fromHandle: caller.handle,
          toHandles: [target.handle],
          wokenHandles: [target.handle],
          visibility: input.visibility ?? "private",
          sourceThreadId: caller.threadId,
          text: input.text,
          now,
        });

        let woken = false;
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
            Effect.tap(() =>
              Effect.sync(() => {
                woken = true;
              }),
            ),
            Effect.ignore,
          );

        yield* publishUpdate(room.id);
        return {
          entry,
          targetHandle: target.handle,
          targetThreadId: target.threadId,
          woken,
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
          yield* threads
            .interruptThread({
              projectId: seat.targetProjectId,
              threadId: seat.threadId,
              commandId: (yield* nextId("cmd")) as CommandId,
              reason: "Project room stopped by owner.",
            })
            .pipe(
              Effect.tap(() => Effect.sync(() => interruptedHandles.push(seat.handle))),
              Effect.catch(() => Effect.void),
            );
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

    const handleOrchestrationEvent = Effect.fn("RoomService.handleOrchestrationEvent")(function* (
      stored: OrchestrationV2StoredEvent,
    ) {
      const event = stored.event;
      if (
        event.type !== "run.updated" &&
        event.type !== "run.created" &&
        event.type !== "turn-item.updated" &&
        event.type !== "runtime-request.updated"
      ) {
        return;
      }

      const found = yield* store
        .findActiveSeatByThread(event.threadId)
        .pipe(Effect.orElseSucceed(() => null));
      if (found === null) return;
      const { room, seat } = found;

      if (
        event.type === "run.updated" &&
        (event.payload.status === "completed" ||
          event.payload.status === "failed" ||
          event.payload.status === "interrupted")
      ) {
        const runStatus = event.payload.status;
        const runId = event.payload.id;
        const records = yield* threads
          .getThreadRecords(seat.threadId, [
            "runs",
            "providerThreads",
            "turnItems",
            "runtimeRequests",
          ])
          .pipe(Effect.orElseSucceed(() => null));
        if (records === null) return;

        const hasActiveRun = records.runs.some(isRunLive);
        if (hasActiveRun) {
          yield* publishUpdate(room.id);
          return;
        }

        const latestRun = records.runs.find((r) => r.id === runId) ?? event.payload;
        const settledRuns = records.runs.filter((r) => r.status !== "rolled_back");
        const pendingWork = derivePendingBackgroundWork({
          latestRun,
          providerThreads: records.providerThreads,
          turnItems: records.turnItems,
          hasActiveRun,
          runs: settledRuns,
          pullRequests: records.thread.pullRequests,
        });
        const shell = yield* threads
          .getThreadShell(seat.threadId)
          .pipe(Effect.orElseSucceed(() => null));
        if (
          backgroundWorkHoldsCompletion(pendingWork) ||
          (shell !== null && monitorHoldsWakeCompletion(shell))
        ) {
          yield* publishUpdate(room.id);
          return;
        }

        const runItems = records.turnItems.filter((item) => item.runId === runId);
        const text = formatTurnCompleteSummary({ status: runStatus, turnItems: runItems });
        const now = yield* nowIso;

        const entry = yield* store
          .appendTurnSummaryOnce({
            roomId: room.id,
            fromSeatId: seat.seatId,
            fromHandle: seat.handle,
            toHandles: [],
            wokenHandles: [],
            visibility: "room",
            sourceThreadId: seat.threadId,
            sourceRunId: runId,
            runStatus,
            text,
            now,
          })
          .pipe(Effect.orElseSucceed(() => null));

        // Do NOT advance ownerLastReadSeq; advance only the authoring seat's own cursor.
        if (entry !== null) {
          yield* store
            .advanceSeatCursor({
              roomId: room.id,
              seatId: seat.seatId,
              seq: entry.seq,
            })
            .pipe(Effect.ignore);
        }

        yield* publishUpdate(room.id);
        return;
      }

      const nowMs = yield* Clock.currentTimeMillis;
      const lastMs = lastNotifyByRoom.get(room.id) ?? 0;
      if (nowMs - lastMs >= 400) {
        lastNotifyByRoom.set(room.id, nowMs);
        yield* publishUpdate(room.id);
      }
    });

    const startObserver: RoomServiceShape["startObserver"] = Effect.fn("RoomService.startObserver")(
      function* () {
        if (observerFiber !== null) return;
        observerFiber = yield* eventSink.stream().pipe(
          Stream.runForEach((event) => handleOrchestrationEvent(event)),
          Effect.ignore,
          Effect.forkDetach,
        );
      },
    );

    const resolveTargetRoomId = Effect.fn("RoomService.resolveTargetRoomId")(function* (
      input: ProjectRoomSubscribeInput,
    ) {
      if (input.roomId !== undefined) return input.roomId;
      if (input.threadId !== undefined) {
        const found = yield* store.findActiveSeatByThread(input.threadId);
        return found?.room.id ?? null;
      }
      return null;
    });

    const subscribe: RoomServiceShape["subscribe"] = (input) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const initialList = yield* listRooms({});
          const targetRoomId = yield* resolveTargetRoomId(input);
          const initialDetail =
            targetRoomId === null
              ? null
              : yield* buildSnapshot(targetRoomId).pipe(Effect.orElseSucceed(() => null));

          const initialEvent: ProjectRoomStreamEvent = {
            type: "snapshot",
            rooms: [...initialList.rooms],
            detail: initialDetail,
          };

          const liveStream = Stream.fromPubSub(updatesPubSub).pipe(
            Stream.mapEffect((updatedRoomId) =>
              Effect.gen(function* () {
                const currentList = yield* listRooms({});
                const resolvedId = yield* resolveTargetRoomId(input);
                const detail =
                  resolvedId === null
                    ? null
                    : yield* buildSnapshot(resolvedId).pipe(Effect.orElseSucceed(() => null));
                return {
                  type: "room_updated" as const,
                  roomId: updatedRoomId,
                  rooms: [...currentList.rooms],
                  detail,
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
      agentPost,
      agentFeedLead,
      agentSendSeat,
      startObserver,
    });
  }),
);
