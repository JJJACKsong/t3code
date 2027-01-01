import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

import { EnvironmentAuthorizationError } from "./auth.ts";
import {
  EnvironmentId,
  IsoDateTime,
  MessageId,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  RunId,
  ThreadId,
  TrimmedNonEmptyString,
  TrimmedString,
} from "./baseSchemas.ts";
import {
  ChatAttachment,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
} from "./chatAttachment.ts";
import { ModelSelection } from "./modelSelection.ts";
import { ProviderInteractionMode, RuntimeMode } from "./providerPolicy.ts";

export const RoomId = TrimmedNonEmptyString.pipe(Schema.brand("RoomId"));
export type RoomId = typeof RoomId.Type;

export const RoomSeatId = TrimmedNonEmptyString.pipe(Schema.brand("RoomSeatId"));
export type RoomSeatId = typeof RoomSeatId.Type;

export const RoomEntryId = TrimmedNonEmptyString.pipe(Schema.brand("RoomEntryId"));
export type RoomEntryId = typeof RoomEntryId.Type;

/** Supports ASCII slugs and CJK role handles (e.g. `导演`, `美术指导`, `reviewer-1`). */
export const RoomHandle = TrimmedNonEmptyString.check(
  Schema.isMaxLength(32),
  Schema.isPattern(/^[^\s@,:;!?()[\]{}"'`]+$/),
);
export type RoomHandle = typeof RoomHandle.Type;

export const RoomSeatRole = Schema.Literals(["lead", "seat"]);
export type RoomSeatRole = typeof RoomSeatRole.Type;

export const RoomWorkspaceMode = Schema.Literals(["read_only", "local", "worktree"]);
export type RoomWorkspaceMode = typeof RoomWorkspaceMode.Type;

export const RoomDispatchContextMode = Schema.Literals(["continue", "handoff", "clean"]);
export type RoomDispatchContextMode = typeof RoomDispatchContextMode.Type;

export const RoomWakePolicy = Schema.Literals(["human_only", "bench_only", "assisted"]);
export type RoomWakePolicy = typeof RoomWakePolicy.Type;

export const RoomVisibility = Schema.Literals(["room", "private"]);
export type RoomVisibility = typeof RoomVisibility.Type;

export const RoomAgentWakeMode = Schema.Literals(["none", "propose", "respect_policy"]);
export type RoomAgentWakeMode = typeof RoomAgentWakeMode.Type;

export const RoomFeedLeadMode = Schema.Literals(["passive_pin", "queue_on_finish", "steer"]);
export type RoomFeedLeadMode = typeof RoomFeedLeadMode.Type;

export const RoomEntryKind = Schema.Literals([
  "turn_summary",
  "agent_post",
  "lead_feed",
  "owner_message",
  "handoff_proposal",
  "whiteboard_update",
  "watermark",
  "system",
]);
export type RoomEntryKind = typeof RoomEntryKind.Type;

export const RoomContextWatermarkLevel = Schema.Literals(["ok", "warn", "urgent"]);
export type RoomContextWatermarkLevel = typeof RoomContextWatermarkLevel.Type;

export const RoomEnvironmentStatus = Schema.Literals(["online", "connecting", "offline"]);
export type RoomEnvironmentStatus = typeof RoomEnvironmentStatus.Type;

export const ROOM_WATERMARK_WARN_RATIO = 0.75;
export const ROOM_WATERMARK_URGENT_RATIO = 0.85;
export const ROOM_HANDOFF_CAPSULE_MAX_CHARS = 2_000;
export const ROOM_HANDOFF_CARD_MAX_CHARS = 1_500;
export const ROOM_DEFAULT_MAX_CONTEXT_TOKENS = 400_000;
export const ROOM_DEFAULT_WARN_CONTEXT_TOKENS = 350_000;
export const ROOM_HARD_CONTEXT_RATIO = 0.7;
export const ROOM_WARN_CONTEXT_RATIO = 0.6;

export const RoomPreset = Schema.Literals(["standard", "auto_production"]);
export type RoomPreset = typeof RoomPreset.Type;

export const ROOM_AUTO_PRODUCTION_PRESET = {
  wakePolicy: "assisted",
  hopBudgetPerHumanTurn: 24,
  leadLetCook: true,
} as const;

export const ROOM_WHITEBOARD_MAX_CHARS = 8_000;
const ROOM_RULES_MAX_CHARS = 4_000;
const ROOM_RESPONSIBILITY_MAX_CHARS = 2_000;
const ROOM_MESSAGE_MAX_CHARS = 40_000;
export const ROOM_DELTA_MAX_ITEMS = 5;
export const ROOM_DELTA_MAX_CHARS = 800;

export const ProjectRoomArtifactRef = Schema.Struct({
  path: TrimmedNonEmptyString,
  label: Schema.optional(Schema.String),
  type: Schema.optional(Schema.Literals(["image", "file", "artifact"])),
  attachmentId: Schema.optional(Schema.String),
  mimeType: Schema.optional(Schema.String),
  sizeBytes: Schema.optional(NonNegativeInt),
});
export type ProjectRoomArtifactRef = typeof ProjectRoomArtifactRef.Type;

export const SeatHandoffCard = Schema.Struct({
  completedAndDecisions: Schema.String,
  inProgressAndBlockers: Schema.String,
  artifactRefs: Schema.Array(Schema.String),
  constraints: Schema.String,
  rotationReason: Schema.optional(Schema.NullOr(Schema.String)),
  updatedAt: IsoDateTime,
  generation: PositiveInt,
  sourceRunId: Schema.NullOr(RunId),
});
export type SeatHandoffCard = typeof SeatHandoffCard.Type;

export const SeatHandoffCardInput = Schema.Struct({
  completedAndDecisions: Schema.optional(Schema.String),
  inProgressAndBlockers: Schema.optional(Schema.String),
  artifactRefs: Schema.optional(Schema.Array(Schema.String)),
  constraints: Schema.optional(Schema.String),
  rotationReason: Schema.optional(Schema.NullOr(Schema.String)),
  sourceRunId: Schema.optional(Schema.NullOr(RunId)),
});
export type SeatHandoffCardInput = typeof SeatHandoffCardInput.Type;

export const RoomContextPolicy = Schema.Struct({
  maxContextTokens: Schema.optional(PositiveInt),
  warnContextTokens: Schema.optional(PositiveInt),
  hardContextRatio: Schema.optional(Schema.Number),
  warnContextRatio: Schema.optional(Schema.Number),
  idleRotateAfterMs: Schema.optional(Schema.NullOr(PositiveInt)),
  rotateOnNewLocalDay: Schema.optional(Schema.Boolean),
  defaultDispatchContext: Schema.optional(RoomDispatchContextMode),
});
export type RoomContextPolicy = typeof RoomContextPolicy.Type;

export const ProjectRoomContextWatermark = Schema.Struct({
  usedTokens: Schema.NullOr(NonNegativeInt),
  maxTokens: Schema.NullOr(PositiveInt),
  ratio: Schema.NullOr(Schema.Number),
  level: RoomContextWatermarkLevel,
  contextGeneration: PositiveInt,
  usageUnknown: Schema.optional(Schema.Boolean),
});
export type ProjectRoomContextWatermark = typeof ProjectRoomContextWatermark.Type;

export const RoomRunStatus = Schema.Literals(["completed", "failed", "interrupted"]);
export type RoomRunStatus = typeof RoomRunStatus.Type;

export const RoomSeatState = Schema.Literals([
  "idle",
  "working",
  "cooking",
  "waiting_owner",
  "error",
  "paused",
]);
export type RoomSeatState = typeof RoomSeatState.Type;

export const ProjectRoom = Schema.Struct({
  id: RoomId,
  projectId: ProjectId,
  title: TrimmedNonEmptyString,
  leadSeatId: RoomSeatId,
  leadThreadId: ThreadId,
  directoryVersion: PositiveInt,
  whiteboardVersion: Schema.optional(PositiveInt),
  currentRound: Schema.optional(NonNegativeInt),
  /** Separate from the lead seat's `lastSeenSeq` so Owner reading never drops lead context. */
  ownerLastReadSeq: NonNegativeInt,
  whiteboard: Schema.String,
  rules: Schema.String,
  wakePolicy: RoomWakePolicy,
  hopBudgetPerHumanTurn: NonNegativeInt,
  hopsUsedSinceHuman: NonNegativeInt,
  lastBlockReason: Schema.optional(Schema.NullOr(Schema.String)),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  archivedAt: Schema.NullOr(IsoDateTime),
  pausedAt: Schema.optional(Schema.NullOr(IsoDateTime)),
  pauseReason: Schema.optional(Schema.NullOr(Schema.String)),
  contextPolicy: Schema.optional(Schema.NullOr(RoomContextPolicy)),
});
export type ProjectRoom = typeof ProjectRoom.Type;

export const ProjectRoomSeat = Schema.Struct({
  seatId: RoomSeatId,
  roomId: RoomId,
  handle: RoomHandle,
  name: Schema.String,
  responsibility: Schema.String,
  role: RoomSeatRole,
  targetProjectId: ProjectId,
  environmentId: EnvironmentId,
  threadId: ThreadId,
  workspaceMode: RoomWorkspaceMode,
  writeScopePath: Schema.optional(Schema.NullOr(Schema.String)),
  /** When true, other agents cannot wake or steer this seat (defaults to true for lead). */
  letCook: Schema.Boolean,
  lastSeenSeq: NonNegativeInt,
  directoryVersionSeen: NonNegativeInt,
  joinedEventSequence: Schema.optional(NonNegativeInt),
  contextGeneration: Schema.optional(PositiveInt),
  watermarkWarnedGen: Schema.optional(NonNegativeInt),
  watermarkUrgentGen: Schema.optional(NonNegativeInt),
  contextBoundaryProviderThreadId: Schema.optional(Schema.NullOr(Schema.String)),
  contextBoundaryTurnOrdinal: Schema.optional(Schema.NullOr(NonNegativeInt)),
  contextBoundaryAt: Schema.optional(Schema.NullOr(IsoDateTime)),
  handoffInFlightGen: Schema.optional(Schema.NullOr(PositiveInt)),
  handoffClientRequestId: Schema.optional(Schema.NullOr(Schema.String)),
  handoffAttemptId: Schema.optional(Schema.NullOr(Schema.String)),
  handoffRunId: Schema.optional(Schema.NullOr(Schema.String)),
  handoffPendingSeq: Schema.optional(Schema.NullOr(NonNegativeInt)),
  pendingHandoffMode: Schema.optional(Schema.NullOr(Schema.Literals(["handoff", "clean"]))),
  pendingHandoffNote: Schema.optional(Schema.NullOr(Schema.String)),
  pendingHandoffIsAuto: Schema.optional(Schema.Boolean),
  pendingHandoffRotationReason: Schema.optional(Schema.NullOr(Schema.String)),
  pendingHandoffCard: Schema.optional(Schema.NullOr(SeatHandoffCardInput)),
  pendingHandoffArtifactRefs: Schema.optional(Schema.NullOr(Schema.Array(ProjectRoomArtifactRef))),
  suppressNextDelta: Schema.optional(Schema.Boolean),
  lastActiveAt: Schema.optional(Schema.NullOr(IsoDateTime)),
  contextPolicy: Schema.optional(Schema.NullOr(RoomContextPolicy)),
  handoffCard: Schema.optional(Schema.NullOr(SeatHandoffCard)),
  remoteLastSyncedRunAt: Schema.optional(Schema.NullOr(IsoDateTime)),
  createdAt: IsoDateTime,
});
export type ProjectRoomSeat = typeof ProjectRoomSeat.Type;

export const ProjectRoomSeatSubagentView = Schema.Struct({
  id: Schema.String,
  parentId: Schema.NullOr(Schema.String),
  title: Schema.String,
  role: Schema.Literals(["app_owned", "provider_native", "background_task", "command", "monitor"]),
  status: Schema.String,
  stepSummary: Schema.NullOr(Schema.String),
  startedAt: Schema.NullOr(IsoDateTime),
  threadId: Schema.NullOr(ThreadId),
  environmentId: EnvironmentId,
  waitingForOwner: Schema.Boolean,
  requestKind: Schema.optional(Schema.Literals(["approval", "user_input"])),
  isRemote: Schema.Boolean,
});
export type ProjectRoomSeatSubagentView = typeof ProjectRoomSeatSubagentView.Type;

const activityCounts = {
  waitingOnChildren: Schema.optional(Schema.Boolean),
  activeSubagentCount: Schema.optional(NonNegativeInt),
};

export const ProjectRoomSeatActivity = Schema.Struct({
  ...activityCounts,
  activeStepSummary: Schema.optional(Schema.NullOr(Schema.String)),
  activeStartedAt: Schema.optional(Schema.NullOr(IsoDateTime)),
  activeRunId: Schema.optional(Schema.NullOr(RunId)),
  activeMessageId: Schema.optional(Schema.NullOr(MessageId)),
  activeSubagents: Schema.optional(
    Schema.Array(ProjectRoomSeatSubagentView).check(Schema.isMaxLength(20)),
  ),
});
export type ProjectRoomSeatActivity = typeof ProjectRoomSeatActivity.Type;

export const ROOM_MILESTONE_PREFIX = "room-milestone:";
export function isRoomMilestone(entry: Pick<ProjectRoomEntry, "kind" | "id">) {
  return entry.kind === "system" && entry.id.startsWith(ROOM_MILESTONE_PREFIX);
}

export const ProjectRoomSeatView = Schema.Struct({
  ...ProjectRoomSeat.fields,
  ...ProjectRoomSeatActivity.fields,
  threadTitle: Schema.String,
  projectTitle: Schema.String,
  modelSelection: Schema.NullOr(ModelSelection),
  runtimeMode: Schema.optional(RuntimeMode),
  interactionMode: Schema.optional(ProviderInteractionMode),
  state: RoomSeatState,
  activeRunSummary: Schema.NullOr(Schema.String),
  unreadCount: NonNegativeInt,
  worktreePath: Schema.NullOr(Schema.String),
  branch: Schema.NullOr(Schema.String),
  latestTurnSummary: Schema.NullOr(Schema.String),
  pendingRequestCount: NonNegativeInt,
  contextWatermark: Schema.optional(ProjectRoomContextWatermark),
  isRemote: Schema.optional(Schema.Boolean),
  environmentLabel: Schema.optional(Schema.String),
  environmentStatus: Schema.optional(RoomEnvironmentStatus),
});
export type ProjectRoomSeatView = typeof ProjectRoomSeatView.Type;

/** Native reference only — approvals and questions remain owned by runtime-request.respond. */
export const ProjectRoomPendingRequestRef = Schema.Struct({
  environmentId: EnvironmentId,
  threadId: ThreadId,
  requestId: Schema.String,
  seatId: RoomSeatId,
  handle: RoomHandle,
  name: Schema.String,
  kind: Schema.Literals(["approval", "user_input"]),
  title: Schema.String,
});
export type ProjectRoomPendingRequestRef = typeof ProjectRoomPendingRequestRef.Type;

const RoomAttachmentFailure = Schema.optionalKey(
  Schema.Literals([
    "paused",
    "archived",
    "removed",
    "changed",
    "missing",
    "limit",
    "offline",
    "pairing_changed",
    "pair_again",
    "links_disabled",
    "link_settings",
    "upgrade",
    "upload",
    "rejected",
    "unconfirmed",
    "thread_archived",
    "permission",
    "thread_missing",
    "accepted",
  ]),
);

export const ProjectRoomEntry = Schema.Struct({
  seq: PositiveInt,
  id: RoomEntryId,
  roomId: RoomId,
  kind: RoomEntryKind,
  fromSeatId: Schema.NullOr(RoomSeatId),
  fromHandle: Schema.String,
  toHandles: Schema.Array(Schema.String),
  unconfirmedHandles: Schema.optional(Schema.Array(Schema.String)),
  queuedHandles: Schema.optional(Schema.Array(Schema.String)),
  failures: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        handle: Schema.String,
        message: Schema.String,
        names: Schema.optional(Schema.Array(Schema.String)),
        attachmentFailure: RoomAttachmentFailure,
      }),
    ),
  ),
  failedHandles: Schema.optional(Schema.Array(Schema.String)),
  wokenHandles: Schema.Array(Schema.String),
  proposedWakeHandles: Schema.Array(Schema.String),
  proposalApprovedAt: Schema.NullOr(IsoDateTime),
  visibility: RoomVisibility,
  sourceEnvironmentId: Schema.optional(EnvironmentId),
  sourceThreadId: Schema.NullOr(ThreadId),
  sourceRunId: Schema.NullOr(RunId),
  runStatus: Schema.NullOr(RoomRunStatus),
  injectToDelta: Schema.optional(Schema.Boolean),
  artifactRefs: Schema.optional(Schema.Array(ProjectRoomArtifactRef)),
  text: Schema.String,
  createdAt: IsoDateTime,
});
export type ProjectRoomEntry = typeof ProjectRoomEntry.Type;

/** A legacy post may lack an environment. A known peer must never mask another peer's reply. */
export function dedupeRoomEntriesBySourceRunId(entries: readonly ProjectRoomEntry[]) {
  const posted = new Map<string, Set<EnvironmentId | undefined>>();
  const key = (entry: ProjectRoomEntry) =>
    JSON.stringify([
      entry.roomId,
      entry.fromSeatId ?? entry.fromHandle.toLowerCase(),
      entry.sourceThreadId,
      entry.sourceRunId,
    ]);
  for (const entry of entries) {
    if (
      !entry.sourceRunId ||
      entry.fromHandle.toLowerCase() === "owner" ||
      (entry.kind !== "agent_post" && entry.kind !== "lead_feed")
    )
      continue;
    const id = key(entry);
    const environments = posted.get(id) ?? new Set<EnvironmentId | undefined>();
    environments.add(entry.sourceEnvironmentId);
    posted.set(id, environments);
  }
  return entries.filter((entry) => {
    if (
      entry.kind !== "turn_summary" ||
      !entry.sourceRunId ||
      entry.fromHandle.toLowerCase() === "owner"
    )
      return true;
    const matches = posted.get(key(entry));
    return (
      !matches ||
      (entry.sourceEnvironmentId !== undefined &&
        !matches.has(undefined) &&
        !matches.has(entry.sourceEnvironmentId))
    );
  });
}

export const ProjectRoomSnapshot = Schema.Struct({
  room: ProjectRoom,
  seats: Schema.Array(ProjectRoomSeatView),
  entries: Schema.Array(ProjectRoomEntry),
  pendingRequests: Schema.Array(ProjectRoomPendingRequestRef),
  latestSeq: NonNegativeInt,
  ownerUnreadCount: NonNegativeInt,
  ownerFirstUnreadSeq: Schema.optional(NonNegativeInt),
  leadUnreadCount: NonNegativeInt,
});
export type ProjectRoomSnapshot = typeof ProjectRoomSnapshot.Type;

export const ProjectRoomSeatSummary = Schema.Struct({
  ...activityCounts,
  seatId: RoomSeatId,
  handle: RoomHandle,
  name: Schema.String,
  role: RoomSeatRole,
  workspaceMode: RoomWorkspaceMode,
  state: RoomSeatState,
  contextGeneration: PositiveInt,
  contextRatio: Schema.NullOr(Schema.Number),
  contextLevel: RoomContextWatermarkLevel,
  contextUsageUnknown: Schema.optional(Schema.Boolean),
});
export type ProjectRoomSeatSummary = typeof ProjectRoomSeatSummary.Type;

export const ProjectRoomSummary = Schema.Struct({
  room: ProjectRoom,
  seatCount: NonNegativeInt,
  workingCount: NonNegativeInt,
  activeSubagentCount: Schema.optional(NonNegativeInt),
  waitingOnChildrenCount: Schema.optional(NonNegativeInt),
  attentionCount: NonNegativeInt,
  ownerUnreadCount: NonNegativeInt,
  latestSeq: NonNegativeInt,
  leadThreadId: ThreadId,
  seatThreadIds: Schema.Array(ThreadId),
  seatThreadRefs: Schema.optional(
    Schema.Array(
      Schema.Struct({
        environmentId: EnvironmentId,
        threadId: ThreadId,
      }),
    ),
  ),
  seatSummaries: Schema.optional(Schema.Array(ProjectRoomSeatSummary)),
});
export type ProjectRoomSummary = typeof ProjectRoomSummary.Type;

export const ProjectRoomListInput = Schema.Struct({
  projectId: Schema.optional(ProjectId),
  includeArchived: Schema.optional(Schema.Boolean),
});
export type ProjectRoomListInput = typeof ProjectRoomListInput.Type;

export const ProjectRoomListResult = Schema.Struct({
  rooms: Schema.Array(ProjectRoomSummary),
});
export type ProjectRoomListResult = typeof ProjectRoomListResult.Type;

export const ProjectRoomGetInput = Schema.Struct({
  roomId: RoomId,
  /** Exclusive room history cursor. Sequence numbers are shared across rooms. */
  beforeSeq: Schema.optional(PositiveInt),
  afterSeq: Schema.optional(NonNegativeInt),
  limit: Schema.optional(PositiveInt),
});
export type ProjectRoomGetInput = typeof ProjectRoomGetInput.Type;

export const ProjectRoomForThreadInput = Schema.Struct({
  threadId: ThreadId,
});
export type ProjectRoomForThreadInput = typeof ProjectRoomForThreadInput.Type;

export const ProjectRoomForThreadResult = Schema.Struct({
  room: Schema.NullOr(ProjectRoomSummary),
  archivedRoom: Schema.optional(Schema.NullOr(ProjectRoomSummary)),
});
export type ProjectRoomForThreadResult = typeof ProjectRoomForThreadResult.Type;

export const ProjectRoomSubscribeInput = Schema.Struct({
  roomId: Schema.optional(RoomId),
  threadId: Schema.optional(ThreadId),
});
export type ProjectRoomSubscribeInput = typeof ProjectRoomSubscribeInput.Type;

export const ProjectRoomStreamEvent = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("snapshot"),
    rooms: Schema.Array(ProjectRoomSummary),
    detail: Schema.NullOr(ProjectRoomSnapshot),
    archivedRoom: Schema.optional(Schema.NullOr(ProjectRoomSummary)),
  }),
  Schema.Struct({
    type: Schema.Literal("room_updated"),
    roomId: RoomId,
    rooms: Schema.Array(ProjectRoomSummary),
    detail: Schema.NullOr(ProjectRoomSnapshot),
    archivedRoom: Schema.optional(Schema.NullOr(ProjectRoomSummary)),
  }),
]);
export type ProjectRoomStreamEvent = typeof ProjectRoomStreamEvent.Type;

export const ProjectRoomCreateInput = Schema.Struct({
  threadId: ThreadId,
  title: Schema.optional(TrimmedNonEmptyString),
  leadHandle: Schema.optional(RoomHandle),
  leadName: Schema.optional(Schema.String),
  responsibility: Schema.optional(
    Schema.String.check(Schema.isMaxLength(ROOM_RESPONSIBILITY_MAX_CHARS)),
  ),
  whiteboard: Schema.optional(Schema.String.check(Schema.isMaxLength(ROOM_WHITEBOARD_MAX_CHARS))),
  rules: Schema.optional(Schema.String.check(Schema.isMaxLength(ROOM_RULES_MAX_CHARS))),
  preset: Schema.optional(RoomPreset),
  wakePolicy: Schema.optional(RoomWakePolicy),
  hopBudgetPerHumanTurn: Schema.optional(NonNegativeInt),
  contextPolicy: Schema.optional(Schema.NullOr(RoomContextPolicy)),
});
export type ProjectRoomCreateInput = typeof ProjectRoomCreateInput.Type;

export const ProjectRoomAddSeatInput = Schema.Struct({
  roomId: RoomId,
  handle: RoomHandle,
  name: Schema.optional(Schema.String),
  responsibility: Schema.optional(
    Schema.String.check(Schema.isMaxLength(ROOM_RESPONSIBILITY_MAX_CHARS)),
  ),
  /** Supports any registered local repo or linked remote environment repo. */
  targetProjectId: Schema.optional(ProjectId),
  /** Optional linked remote environment ID; omit for local server environment. */
  environmentId: Schema.optional(EnvironmentId),
  workspaceMode: Schema.optional(RoomWorkspaceMode),
  writeScopePath: Schema.optional(Schema.NullOr(Schema.String)),
  modelSelection: Schema.optional(ModelSelection),
  /** Attach an existing ordinary top-level thread instead of creating a new one. */
  threadId: Schema.optional(ThreadId),
  letCook: Schema.optional(Schema.Boolean),
  initialPrompt: Schema.optional(
    TrimmedNonEmptyString.check(Schema.isMaxLength(ROOM_MESSAGE_MAX_CHARS)),
  ),
});
export type ProjectRoomAddSeatInput = typeof ProjectRoomAddSeatInput.Type;

export const ProjectRoomUpdateSeatInput = Schema.Struct({
  takeover: Schema.optional(
    Schema.Struct({
      expectedThreadId: ThreadId,
      expectedDirectoryVersion: PositiveInt,
      threadId: ThreadId,
    }),
  ),
  roomId: RoomId,
  seatId: RoomSeatId,
  handle: Schema.optional(RoomHandle),
  name: Schema.optional(Schema.String),
  responsibility: Schema.optional(
    Schema.String.check(Schema.isMaxLength(ROOM_RESPONSIBILITY_MAX_CHARS)),
  ),
  writeScopePath: Schema.optional(Schema.NullOr(Schema.String)),
  letCook: Schema.optional(Schema.Boolean),
  contextPolicy: Schema.optional(Schema.NullOr(RoomContextPolicy)),
  handoffCard: Schema.optional(Schema.NullOr(SeatHandoffCardInput)),
});
export type ProjectRoomUpdateSeatInput = typeof ProjectRoomUpdateSeatInput.Type;

export const ProjectRoomRemoveSeatInput = Schema.Struct({
  roomId: RoomId,
  seatId: RoomSeatId,
});
export type ProjectRoomRemoveSeatInput = typeof ProjectRoomRemoveSeatInput.Type;

export const ProjectRoomUpdateInput = Schema.Struct({
  roomId: RoomId,
  title: Schema.optional(TrimmedNonEmptyString),
  whiteboard: Schema.optional(Schema.String.check(Schema.isMaxLength(ROOM_WHITEBOARD_MAX_CHARS))),
  expectedWhiteboardVersion: Schema.optional(PositiveInt),
  rules: Schema.optional(Schema.String.check(Schema.isMaxLength(ROOM_RULES_MAX_CHARS))),
  preset: Schema.optional(RoomPreset),
  wakePolicy: Schema.optional(RoomWakePolicy),
  hopBudgetPerHumanTurn: Schema.optional(NonNegativeInt),
  contextPolicy: Schema.optional(Schema.NullOr(RoomContextPolicy)),
  paused: Schema.optional(Schema.Boolean),
  pauseReason: Schema.optional(Schema.NullOr(Schema.String)),
});
export type ProjectRoomUpdateInput = typeof ProjectRoomUpdateInput.Type;

export const ProjectRoomPauseInput = Schema.Struct({
  roomId: RoomId,
  reason: Schema.optional(Schema.NullOr(Schema.String)),
});
export type ProjectRoomPauseInput = typeof ProjectRoomPauseInput.Type;

export const ProjectRoomResumeInput = Schema.Struct({
  roomId: RoomId,
});
export type ProjectRoomResumeInput = typeof ProjectRoomResumeInput.Type;

export const ProjectRoomMarkOwnerReadInput = Schema.Struct({
  roomId: RoomId,
  seq: NonNegativeInt,
});
export type ProjectRoomMarkOwnerReadInput = typeof ProjectRoomMarkOwnerReadInput.Type;

export const ProjectRoomPostMessageInput = Schema.Struct({
  clientRequestId: Schema.optional(Schema.String),
  roomId: RoomId,
  text: TrimmedString.check(Schema.isMaxLength(ROOM_MESSAGE_MAX_CHARS)),
  attachments: Schema.optional(Schema.Array(ChatAttachment)),
  toHandles: Schema.optional(Schema.Array(RoomHandle)),
  visibility: Schema.optional(RoomVisibility),
});
export type ProjectRoomPostMessageInput = typeof ProjectRoomPostMessageInput.Type;

export const ProjectRoomPostMessageResult = Schema.Struct({
  failures: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        handle: Schema.String,
        message: Schema.String,
        names: Schema.optional(Schema.Array(Schema.String)),
        attachmentFailure: RoomAttachmentFailure,
      }),
    ),
  ),
  entry: ProjectRoomEntry,
  unconfirmedHandles: Schema.optional(Schema.Array(Schema.String)),
  queuedHandles: Schema.optional(Schema.Array(Schema.String)),
  failedHandles: Schema.optional(Schema.Array(Schema.String)),
  wokenHandles: Schema.Array(Schema.String),
  skippedHandles: Schema.Array(Schema.String),
  snapshot: ProjectRoomSnapshot,
});
export type ProjectRoomPostMessageResult = typeof ProjectRoomPostMessageResult.Type;

export const ProjectRoomFeedLeadInput = Schema.Struct({
  roomId: RoomId,
  summary: TrimmedNonEmptyString.check(Schema.isMaxLength(ROOM_MESSAGE_MAX_CHARS)),
  mode: RoomFeedLeadMode,
  pinToWhiteboard: Schema.optional(Schema.Boolean),
});
export type ProjectRoomFeedLeadInput = typeof ProjectRoomFeedLeadInput.Type;

export const ProjectRoomFeedLeadResult = Schema.Struct({
  entry: ProjectRoomEntry,
  appliedMode: RoomFeedLeadMode,
  snapshot: ProjectRoomSnapshot,
});
export type ProjectRoomFeedLeadResult = typeof ProjectRoomFeedLeadResult.Type;

export const ProjectRoomStopInput = Schema.Struct({
  roomId: RoomId,
});
export type ProjectRoomStopInput = typeof ProjectRoomStopInput.Type;

export const ProjectRoomSeatStopOutcome = Schema.Literals(["stopped", "idle", "failed", "unknown"]);
export type ProjectRoomSeatStopOutcome = typeof ProjectRoomSeatStopOutcome.Type;

export const ProjectRoomSeatStopResult = Schema.Struct({
  seatId: RoomSeatId,
  handle: Schema.String,
  environmentId: EnvironmentId,
  threadId: ThreadId,
  outcome: ProjectRoomSeatStopOutcome,
  cancelledQueuedCount: Schema.optional(NonNegativeInt),
  message: Schema.optional(Schema.String),
});
export type ProjectRoomSeatStopResult = typeof ProjectRoomSeatStopResult.Type;

export const ProjectRoomStopResult = Schema.Struct({
  interruptedHandles: Schema.Array(Schema.String),
  results: Schema.optional(Schema.Array(ProjectRoomSeatStopResult)),
  cancelledWorkflowRunIds: Schema.optional(Schema.Array(Schema.String)),
  failedWorkflowRunIds: Schema.optional(Schema.Array(Schema.String)),
  allStopped: Schema.optional(Schema.Boolean),
  snapshot: ProjectRoomSnapshot,
});
export type ProjectRoomStopResult = typeof ProjectRoomStopResult.Type;

export const ProjectRoomListWorkflowsInput = Schema.Struct({
  roomId: RoomId,
  status: Schema.optional(Schema.String),
  limit: Schema.optional(PositiveInt),
});
export type ProjectRoomListWorkflowsInput = typeof ProjectRoomListWorkflowsInput.Type;

export const ProjectRoomWorkflowSummary = Schema.Struct({
  workflowRunId: Schema.String,
  workflowName: Schema.String,
  idempotencyKey: Schema.String,
  status: Schema.NullOr(Schema.String),
  detail: Schema.NullOr(Schema.String),
  pausedAt: Schema.NullOr(IsoDateTime),
  pauseReason: Schema.NullOr(Schema.String),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type ProjectRoomWorkflowSummary = typeof ProjectRoomWorkflowSummary.Type;

export const ProjectRoomListWorkflowsResult = Schema.Struct({
  roomId: RoomId,
  workflows: Schema.Array(ProjectRoomWorkflowSummary),
  available: Schema.Boolean,
});
export type ProjectRoomListWorkflowsResult = typeof ProjectRoomListWorkflowsResult.Type;

export const ProjectRoomArchiveInput = Schema.Struct({
  roomId: RoomId,
  archived: Schema.Boolean,
});
export type ProjectRoomArchiveInput = typeof ProjectRoomArchiveInput.Type;

export function roomAttachmentLimitExceeded(
  items: readonly { readonly type: string; readonly sizeBytes: number }[],
  existing = 0,
) {
  return (
    existing + items.length > 8 ||
    items.some(
      (a) =>
        a.sizeBytes >
        (a.type === "image"
          ? PROVIDER_SEND_TURN_MAX_IMAGE_BYTES
          : PROVIDER_SEND_TURN_MAX_FILE_BYTES),
    )
  );
}

export const ProjectRoomSendSeatInput = Schema.Struct({
  roomId: RoomId,
  seatId: RoomSeatId,
  text: Schema.String.check(Schema.isMaxLength(ROOM_MESSAGE_MAX_CHARS)),
  attachments: Schema.optional(Schema.Array(ChatAttachment)),
  dispatchMode: Schema.optional(Schema.Literals(["auto", "queue"])),
  clientRequestId: Schema.optional(Schema.String),
});
export type ProjectRoomSendSeatInput = typeof ProjectRoomSendSeatInput.Type;

export const ProjectRoomSendSeatResult = Schema.Struct({
  seatId: RoomSeatId,
  environmentId: EnvironmentId,
  threadId: ThreadId,
  handle: RoomHandle,
  queued: Schema.optional(Schema.Boolean),
  delivered: Schema.Boolean,
  runId: Schema.optional(Schema.NullOr(Schema.String)),
  entry: Schema.optional(ProjectRoomEntry),
});
export type ProjectRoomSendSeatResult = typeof ProjectRoomSendSeatResult.Type;

export const ProjectRoomHandoffSeatInput = Schema.Struct({
  roomId: RoomId,
  seatId: RoomSeatId,
  note: Schema.optional(Schema.String.check(Schema.isMaxLength(ROOM_RESPONSIBILITY_MAX_CHARS))),
  contextMode: Schema.optional(Schema.Literals(["handoff", "clean"])),
  handoffCard: Schema.optional(SeatHandoffCardInput),
  artifactRefs: Schema.optional(Schema.Array(ProjectRoomArtifactRef)),
});
export type ProjectRoomHandoffSeatInput = typeof ProjectRoomHandoffSeatInput.Type;

export const ProjectRoomHandoffSeatResult = Schema.Struct({
  seatId: RoomSeatId,
  contextGeneration: PositiveInt,
  status: Schema.optional(Schema.Literals(["completed", "queued", "started"])),
  runId: Schema.optional(Schema.NullOr(Schema.String)),
  clientRequestId: Schema.optional(Schema.String),
  attemptId: Schema.optional(Schema.String),
  contextMode: Schema.optional(Schema.Literals(["handoff", "clean"])),
  handoffCard: Schema.optional(Schema.NullOr(SeatHandoffCard)),
  entry: ProjectRoomEntry,
  snapshot: ProjectRoomSnapshot,
});
export type ProjectRoomHandoffSeatResult = typeof ProjectRoomHandoffSeatResult.Type;

export class ProjectRoomError extends Schema.TaggedError<ProjectRoomError>()("ProjectRoomError", {
  attachmentFailure: RoomAttachmentFailure,
  deliveryFailed: Schema.optional(Schema.Boolean),
  requestMismatch: Schema.optional(Schema.Boolean),
  code: Schema.Literals([
    "not_found",
    "conflict",
    "invalid_input",
    "policy_blocked",
    "orchestration_error",
    "storage_error",
  ]),
  message: Schema.String,
}) {}

export function normalizeRoomHandle(raw: string, fallback = "seat"): RoomHandle {
  const cleaned = raw
    .trim()
    .replace(/[\s@,:;!?()[\]{}"'`]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return (cleaned.length > 0 ? cleaned : fallback) as RoomHandle;
}

export const PROJECT_ROOM_WS_METHODS = {
  projectRoomList: "projectRoom.list",
  projectRoomGet: "projectRoom.get",
  projectRoomForThread: "projectRoom.forThread",
  projectRoomSubscribe: "projectRoom.subscribe",
  projectRoomCreate: "projectRoom.create",
  projectRoomAddSeat: "projectRoom.addSeat",
  projectRoomUpdateSeat: "projectRoom.updateSeat",
  projectRoomRemoveSeat: "projectRoom.removeSeat",
  projectRoomUpdate: "projectRoom.update",
  projectRoomMarkOwnerRead: "projectRoom.markOwnerRead",
  projectRoomPostMessage: "projectRoom.postMessage",
  projectRoomFeedLead: "projectRoom.feedLead",
  projectRoomStop: "projectRoom.stop",
  projectRoomArchive: "projectRoom.archive",
  projectRoomPause: "projectRoom.pause",
  projectRoomResume: "projectRoom.resume",
  projectRoomSendSeat: "projectRoom.sendSeat",
  projectRoomHandoffSeat: "projectRoom.handoffSeat",
  projectRoomListWorkflows: "projectRoom.listWorkflows",
} as const;

const roomRpcError = Schema.Union([ProjectRoomError, EnvironmentAuthorizationError]);

export const projectRoomRpcs = [
  Rpc.make(PROJECT_ROOM_WS_METHODS.projectRoomList, {
    payload: ProjectRoomListInput,
    success: ProjectRoomListResult,
    error: roomRpcError,
  }),
  Rpc.make(PROJECT_ROOM_WS_METHODS.projectRoomGet, {
    payload: ProjectRoomGetInput,
    success: ProjectRoomSnapshot,
    error: roomRpcError,
  }),
  Rpc.make(PROJECT_ROOM_WS_METHODS.projectRoomForThread, {
    payload: ProjectRoomForThreadInput,
    success: ProjectRoomForThreadResult,
    error: roomRpcError,
  }),
  Rpc.make(PROJECT_ROOM_WS_METHODS.projectRoomSubscribe, {
    payload: ProjectRoomSubscribeInput,
    success: ProjectRoomStreamEvent,
    error: roomRpcError,
    stream: true,
  }),
  Rpc.make(PROJECT_ROOM_WS_METHODS.projectRoomCreate, {
    payload: ProjectRoomCreateInput,
    success: ProjectRoomSnapshot,
    error: roomRpcError,
  }),
  Rpc.make(PROJECT_ROOM_WS_METHODS.projectRoomAddSeat, {
    payload: ProjectRoomAddSeatInput,
    success: ProjectRoomSnapshot,
    error: roomRpcError,
  }),
  Rpc.make(PROJECT_ROOM_WS_METHODS.projectRoomUpdateSeat, {
    payload: ProjectRoomUpdateSeatInput,
    success: ProjectRoomSnapshot,
    error: roomRpcError,
  }),
  Rpc.make(PROJECT_ROOM_WS_METHODS.projectRoomRemoveSeat, {
    payload: ProjectRoomRemoveSeatInput,
    success: ProjectRoomSnapshot,
    error: roomRpcError,
  }),
  Rpc.make(PROJECT_ROOM_WS_METHODS.projectRoomUpdate, {
    payload: ProjectRoomUpdateInput,
    success: ProjectRoomSnapshot,
    error: roomRpcError,
  }),
  Rpc.make(PROJECT_ROOM_WS_METHODS.projectRoomMarkOwnerRead, {
    payload: ProjectRoomMarkOwnerReadInput,
    success: ProjectRoomSnapshot,
    error: roomRpcError,
  }),
  Rpc.make(PROJECT_ROOM_WS_METHODS.projectRoomPostMessage, {
    payload: ProjectRoomPostMessageInput,
    success: ProjectRoomPostMessageResult,
    error: roomRpcError,
  }),
  Rpc.make(PROJECT_ROOM_WS_METHODS.projectRoomFeedLead, {
    payload: ProjectRoomFeedLeadInput,
    success: ProjectRoomFeedLeadResult,
    error: roomRpcError,
  }),
  Rpc.make(PROJECT_ROOM_WS_METHODS.projectRoomStop, {
    payload: ProjectRoomStopInput,
    success: ProjectRoomStopResult,
    error: roomRpcError,
  }),
  Rpc.make(PROJECT_ROOM_WS_METHODS.projectRoomArchive, {
    payload: ProjectRoomArchiveInput,
    success: ProjectRoomSnapshot,
    error: roomRpcError,
  }),
  Rpc.make(PROJECT_ROOM_WS_METHODS.projectRoomPause, {
    payload: ProjectRoomPauseInput,
    success: ProjectRoomSnapshot,
    error: roomRpcError,
  }),
  Rpc.make(PROJECT_ROOM_WS_METHODS.projectRoomResume, {
    payload: ProjectRoomResumeInput,
    success: ProjectRoomSnapshot,
    error: roomRpcError,
  }),
  Rpc.make(PROJECT_ROOM_WS_METHODS.projectRoomSendSeat, {
    payload: ProjectRoomSendSeatInput,
    success: ProjectRoomSendSeatResult,
    error: roomRpcError,
  }),
  Rpc.make(PROJECT_ROOM_WS_METHODS.projectRoomHandoffSeat, {
    payload: ProjectRoomHandoffSeatInput,
    success: ProjectRoomHandoffSeatResult,
    error: roomRpcError,
  }),
  Rpc.make(PROJECT_ROOM_WS_METHODS.projectRoomListWorkflows, {
    payload: ProjectRoomListWorkflowsInput,
    success: ProjectRoomListWorkflowsResult,
    error: roomRpcError,
  }),
] as const;
