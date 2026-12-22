import {
  ModelSelection,
  NonNegativeInt,
  OrchestratorMcpFailure,
  PositiveInt,
  ProjectId,
  RoomAgentWakeMode,
  RoomFeedLeadMode,
  RoomHandle,
  RoomId,
  RoomSeatId,
  RoomSeatRole,
  RoomVisibility,
  RoomWakePolicy,
  RoomWorkspaceMode,
  ThreadId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const baseDeps = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService.ThreadManagementService,
];

const RoomSeatSpec = Schema.Struct({
  handle: RoomHandle,
  name: Schema.optional(Schema.String),
  responsibility: Schema.optional(Schema.String),
  targetProjectId: Schema.optional(ProjectId),
  workspaceMode: Schema.optional(RoomWorkspaceMode),
  modelSelection: Schema.optional(ModelSelection),
  threadId: Schema.optional(ThreadId),
  initialPrompt: Schema.optional(TrimmedNonEmptyString),
});

const RoomManageTool = Tool.make("t3_room_manage", {
  description:
    "Create, inspect, configure, stop, or archive a project room, and add/remove top-level seats across repos (read_only or worktree).",
  parameters: Schema.Struct({
    leadThreadId: Schema.optional(ThreadId),
    title: Schema.optional(TrimmedNonEmptyString),
    whiteboard: Schema.optional(Schema.String),
    rules: Schema.optional(Schema.String),
    wakePolicy: Schema.optional(RoomWakePolicy),
    hopBudgetPerHumanTurn: Schema.optional(NonNegativeInt),
    addSeats: Schema.optional(Schema.Array(RoomSeatSpec)),
    removeHandle: Schema.optional(RoomHandle),
    stopRoom: Schema.optional(Schema.Boolean),
    archived: Schema.optional(Schema.Boolean),
  }),
  success: Schema.Struct({
    roomId: RoomId,
    title: Schema.String,
    archived: Schema.Boolean,
    directoryVersion: PositiveInt,
    wakePolicy: RoomWakePolicy,
    seats: Schema.Array(
      Schema.Struct({
        seatId: RoomSeatId,
        handle: Schema.String,
        name: Schema.String,
        responsibility: Schema.String,
        role: RoomSeatRole,
        targetProjectId: ProjectId,
        workspaceMode: RoomWorkspaceMode,
        threadId: Schema.String,
        link: Schema.String,
        letCook: Schema.Boolean,
      }),
    ),
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: baseDeps,
})
  .annotate(Tool.Title, "Manage a project room")
  .annotate(Tool.Destructive, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const RoomReadTool = Tool.make("t3_room_read", {
  description: "Read room seats, statuses, cursors, whiteboard, and recent entries.",
  parameters: Schema.Struct({
    afterSeq: Schema.optional(NonNegativeInt),
    limit: Schema.optional(PositiveInt),
  }),
  success: Schema.Struct({
    roomId: RoomId,
    title: Schema.String,
    yourHandle: Schema.String,
    directoryVersion: PositiveInt,
    ownerLastReadSeq: NonNegativeInt,
    wakePolicy: RoomWakePolicy,
    whiteboard: Schema.String,
    seats: Schema.Array(
      Schema.Struct({
        handle: Schema.String,
        name: Schema.String,
        role: RoomSeatRole,
        responsibility: Schema.String,
        targetProjectId: ProjectId,
        workspaceMode: RoomWorkspaceMode,
        state: Schema.String,
        threadId: Schema.String,
        letCook: Schema.Boolean,
        unreadCount: NonNegativeInt,
      }),
    ),
    entries: Schema.Array(
      Schema.Struct({
        seq: PositiveInt,
        kind: Schema.String,
        fromHandle: Schema.String,
        toHandles: Schema.Array(Schema.String),
        visibility: RoomVisibility,
        text: Schema.String,
        createdAt: Schema.String,
      }),
    ),
    latestSeq: NonNegativeInt,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: baseDeps,
})
  .annotate(Tool.Title, "Read project room")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenOutsideRoom);

const RoomPostTool = Tool.make("t3_room_post", {
  description: "Post to room ledger. Default wake='none' stays silent.",
  parameters: Schema.Struct({
    text: TrimmedNonEmptyString,
    toHandles: Schema.optional(Schema.Array(RoomHandle)),
    visibility: Schema.optional(RoomVisibility),
    wake: Schema.optional(RoomAgentWakeMode),
  }),
  success: Schema.Struct({
    seq: PositiveInt,
    wokenHandles: Schema.Array(Schema.String),
    proposedHandles: Schema.Array(Schema.String),
    policyNote: Schema.String,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: baseDeps,
})
  .annotate(Tool.Title, "Post to project room")
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenOutsideRoom);

const RoomFeedLeadTool = Tool.make("t3_room_feed_lead", {
  description: "Pin or queue findings for the room lead without interrupting letCook.",
  parameters: Schema.Struct({
    summary: TrimmedNonEmptyString,
    mode: RoomFeedLeadMode,
    pinToWhiteboard: Schema.optional(Schema.Boolean),
  }),
  success: Schema.Struct({
    seq: PositiveInt,
    appliedMode: RoomFeedLeadMode,
    wokenHandles: Schema.Array(Schema.String),
    proposedHandles: Schema.Array(Schema.String),
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: baseDeps,
})
  .annotate(Tool.Title, "Brief room lead")
  .annotate(Tool.Destructive, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenOutsideRoom);

const RoomSendSeatTool = Tool.make("t3_room_send_seat", {
  description: "Send a targeted message to one unlocked room seat without waking the lead.",
  parameters: Schema.Struct({
    targetHandle: RoomHandle,
    text: TrimmedNonEmptyString,
    visibility: Schema.optional(RoomVisibility),
  }),
  success: Schema.Struct({
    seq: PositiveInt,
    targetHandle: Schema.String,
    targetThreadId: Schema.String,
    woken: Schema.Boolean,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: baseDeps,
})
  .annotate(Tool.Title, "Message room seat")
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenOutsideRoom);

const RoomHandoffSeatTool = Tool.make("t3_room_handoff_seat", {
  description: "Reset one room seat with freshContext and a compact capsule. Lead only.",
  parameters: Schema.Struct({
    targetHandle: RoomHandle,
    note: Schema.optional(Schema.String),
  }),
  success: Schema.Struct({
    seatId: RoomSeatId,
    targetHandle: Schema.String,
    contextGeneration: PositiveInt,
    seq: PositiveInt,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: baseDeps,
})
  .annotate(Tool.Title, "Hand off room seat")
  .annotate(Tool.Destructive, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenOutsideRoom);

export const RoomToolkit = Toolkit.make(
  RoomManageTool,
  RoomReadTool,
  RoomPostTool,
  RoomFeedLeadTool,
  RoomSendSeatTool,
  RoomHandoffSeatTool,
);
