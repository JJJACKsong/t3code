import { makeRoomOwnerReceipts } from "./RoomOwnerReceipts.ts";
import { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import * as NodeSqlite from "node:sqlite";

import {
  CommandId,
  MessageId,
  EnvironmentId,
  IsoDateTime,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import {
  ProjectRoom,
  type ProjectRoomArtifactRef,
  ProjectRoomEntry,
  ProjectRoomError,
  ProjectRoomSeat,
  type RoomContextPolicy,
  RoomEntryId,
  RoomEntryKind,
  RoomHandle,
  RoomId,
  RoomRunStatus,
  RoomSeatId,
  RoomSeatRole,
  RoomVisibility,
  RoomWakePolicy,
  RoomWorkspaceMode,
  type SeatHandoffCard,
  type SeatHandoffCardInput,
} from "@t3tools/contracts/room";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";

const ROOMS_DB_FILENAME = "rooms.sqlite";

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS project_rooms (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  title TEXT NOT NULL,
  lead_seat_id TEXT NOT NULL,
  lead_thread_id TEXT NOT NULL,
  directory_version INTEGER NOT NULL DEFAULT 1,
  whiteboard_version INTEGER NOT NULL DEFAULT 1,
  current_round INTEGER NOT NULL DEFAULT 0,
  owner_last_read_seq INTEGER NOT NULL DEFAULT 0,
  whiteboard TEXT NOT NULL DEFAULT '',
  rules TEXT NOT NULL DEFAULT '',
  wake_policy TEXT NOT NULL DEFAULT 'bench_only',
  hop_budget INTEGER NOT NULL DEFAULT 0,
  hops_used INTEGER NOT NULL DEFAULT 0,
  last_block_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT,
  paused_at TEXT,
  pause_reason TEXT,
  context_policy_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_project_rooms_project
  ON project_rooms(project_id, archived_at, updated_at DESC);

CREATE TABLE IF NOT EXISTS project_room_seats (
  seat_id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES project_rooms(id) ON DELETE CASCADE,
  handle TEXT NOT NULL COLLATE NOCASE,
  name TEXT NOT NULL,
  responsibility TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'seat',
  target_project_id TEXT NOT NULL,
  environment_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  workspace_mode TEXT NOT NULL DEFAULT 'read_only',
  write_scope_path TEXT,
  let_cook INTEGER NOT NULL DEFAULT 0,
  last_seen_seq INTEGER NOT NULL DEFAULT 0,
  directory_version_seen INTEGER NOT NULL DEFAULT 1,
  joined_event_sequence INTEGER NOT NULL DEFAULT 0,
  is_active_room INTEGER NOT NULL DEFAULT 1,
  context_generation INTEGER NOT NULL DEFAULT 1,
  watermark_warned_gen INTEGER NOT NULL DEFAULT 0,
  watermark_urgent_gen INTEGER NOT NULL DEFAULT 0,
  context_boundary_provider_thread_id TEXT,
  context_boundary_turn_ordinal INTEGER,
  context_boundary_at TEXT,
  handoff_in_flight_gen INTEGER,
  handoff_client_request_id TEXT,
  handoff_attempt_id TEXT,
  handoff_run_id TEXT,
  handoff_pending_seq INTEGER,
  pending_handoff_mode TEXT,
  pending_handoff_note TEXT,
  pending_handoff_is_auto INTEGER NOT NULL DEFAULT 0,
  pending_handoff_rotation_reason TEXT,
  pending_handoff_card_json TEXT,
  pending_handoff_artifact_refs_json TEXT,
  suppress_next_delta INTEGER NOT NULL DEFAULT 0,
  last_active_at TEXT,
  context_policy_json TEXT,
  handoff_card_json TEXT,
  remote_last_synced_run_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(room_id, handle),
  UNIQUE(room_id, environment_id, thread_id)
);

CREATE TABLE IF NOT EXISTS project_room_director_history (
  environment_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  room_id TEXT NOT NULL REFERENCES project_rooms(id) ON DELETE CASCADE,
  epoch INTEGER NOT NULL,
  task_ids_json TEXT NOT NULL,
  PRIMARY KEY(environment_id, thread_id, room_id)
);
CREATE INDEX IF NOT EXISTS director_history_room ON project_room_director_history(room_id, epoch);

CREATE TABLE IF NOT EXISTS project_room_remote_bindings (
  environment_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  owner_environment_id TEXT NOT NULL,
  room_id TEXT NOT NULL,
  seat_id TEXT NOT NULL,
  role TEXT NOT NULL,
  handle TEXT NOT NULL,
  lead_handle TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (environment_id, thread_id)
);

CREATE TABLE IF NOT EXISTS room_observer_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  last_event_sequence INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_project_room_seats_env_thread
  ON project_room_seats(environment_id, thread_id);
CREATE INDEX IF NOT EXISTS idx_project_room_seats_room
  ON project_room_seats(room_id, created_at ASC);

CREATE TABLE IF NOT EXISTS project_room_entries (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  room_id TEXT NOT NULL REFERENCES project_rooms(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  from_seat_id TEXT,
  from_handle TEXT NOT NULL,
  to_handles_json TEXT NOT NULL DEFAULT '[]',
  woken_handles_json TEXT NOT NULL DEFAULT '[]',
  proposed_wake_handles_json TEXT NOT NULL DEFAULT '[]',
  proposal_approved_at TEXT,
  visibility TEXT NOT NULL DEFAULT 'room',
  source_environment_id TEXT,
  source_thread_id TEXT,
  source_run_id TEXT,
  run_status TEXT,
  inject_to_delta INTEGER,
  artifact_refs_json TEXT,
  client_request_id TEXT,
  request_digest TEXT,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_project_room_entries_room_seq
  ON project_room_entries(room_id, seq ASC);

CREATE TABLE IF NOT EXISTS project_room_clean_messages (
  room_id TEXT NOT NULL,
  seat_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  run_id TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (seat_id, message_id)
);

CREATE INDEX IF NOT EXISTS idx_project_room_clean_messages_run
  ON project_room_clean_messages(seat_id, run_id)
  WHERE run_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS project_room_workflows (
  room_id TEXT NOT NULL REFERENCES project_rooms(id) ON DELETE CASCADE,
  workflow_run_id TEXT NOT NULL,
  workflow_name TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  paused_at TEXT,
  pause_reason TEXT,
  last_projected_status TEXT,
  last_projected_steps_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (room_id, workflow_run_id),
  UNIQUE (room_id, workflow_name, idempotency_key)
);

CREATE TABLE IF NOT EXISTS project_room_deliveries (
  room_id TEXT NOT NULL REFERENCES project_rooms(id) ON DELETE CASCADE,
  delivery_key TEXT NOT NULL,
  entry_id TEXT NOT NULL REFERENCES project_room_entries(id) ON DELETE CASCADE,
  wait_json TEXT NOT NULL,
  seat_id TEXT NOT NULL,
  dispatched INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  retry_at INTEGER NOT NULL DEFAULT 0,
  diagnostic TEXT,
  PRIMARY KEY(room_id, delivery_key)
);

CREATE TABLE IF NOT EXISTS project_room_dispatches (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES project_rooms(id) ON DELETE CASCADE,
  round INTEGER NOT NULL DEFAULT 0,
  seat_id TEXT NOT NULL,
  seat_handle TEXT NOT NULL,
  from_seat_id TEXT,
  from_handle TEXT NOT NULL,
  run_id TEXT,
  client_request_id TEXT,
  reported INTEGER NOT NULL DEFAULT 0,
  fallback_sent INTEGER NOT NULL DEFAULT 0,
  fallback_delivered INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE TABLE IF NOT EXISTS project_room_scheduled_triggers (
  room_id TEXT NOT NULL REFERENCES project_rooms(id) ON DELETE CASCADE,
  command_id TEXT NOT NULL,
  round INTEGER NOT NULL,
  status TEXT NOT NULL,
  run_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (room_id, command_id)
);

CREATE INDEX IF NOT EXISTS idx_project_room_scheduled_triggers_status
  ON project_room_scheduled_triggers(room_id, status, updated_at);

CREATE UNIQUE INDEX IF NOT EXISTS idx_project_room_dispatches_run_id
  ON project_room_dispatches(room_id, run_id)
  WHERE run_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_project_room_dispatches_seat
  ON project_room_dispatches(room_id, seat_id, reported, fallback_sent);
`;

interface RoomRow {
  readonly id: string;
  readonly project_id: string;
  readonly title: string;
  readonly lead_seat_id: string;
  readonly lead_thread_id: string;
  readonly directory_version: number;
  readonly whiteboard_version?: number | null;
  readonly current_round?: number | null;
  readonly owner_last_read_seq: number;
  readonly whiteboard: string;
  readonly rules: string;
  readonly wake_policy: string;
  readonly hop_budget: number;
  readonly hops_used: number;
  readonly last_block_reason?: string | null;
  readonly created_at: string;
  readonly updated_at: string;
  readonly archived_at: string | null;
  readonly paused_at?: string | null;
  readonly pause_reason?: string | null;
  readonly context_policy_json?: string | null;
}

interface SeatRow {
  readonly seat_id: string;
  readonly room_id: string;
  readonly handle: string;
  readonly name: string;
  readonly responsibility: string;
  readonly role: string;
  readonly target_project_id: string;
  readonly environment_id: string;
  readonly thread_id: string;
  readonly workspace_mode: string;
  readonly write_scope_path?: string | null;
  readonly let_cook: number;
  readonly last_seen_seq: number;
  readonly directory_version_seen: number;
  readonly joined_event_sequence: number;
  readonly is_active_room: number;
  readonly context_generation: number;
  readonly watermark_warned_gen: number;
  readonly watermark_urgent_gen: number;
  readonly context_boundary_provider_thread_id: string | null;
  readonly context_boundary_turn_ordinal: number | null;
  readonly context_boundary_at: string | null;
  readonly handoff_in_flight_gen: number | null;
  readonly handoff_client_request_id: string | null;
  readonly handoff_attempt_id?: string | null;
  readonly handoff_run_id: string | null;
  readonly handoff_pending_seq?: number | null;
  readonly pending_handoff_mode?: string | null;
  readonly pending_handoff_note?: string | null;
  readonly pending_handoff_is_auto?: number | null;
  readonly pending_handoff_rotation_reason?: string | null;
  readonly pending_handoff_card_json?: string | null;
  readonly pending_handoff_artifact_refs_json?: string | null;
  readonly suppress_next_delta?: number | null;
  readonly last_active_at?: string | null;
  readonly context_policy_json?: string | null;
  readonly handoff_card_json?: string | null;
  readonly remote_last_synced_run_at: string | null;
  readonly created_at: string;
}

interface RoomWorkflowRow {
  readonly room_id: string;
  readonly workflow_run_id: string;
  readonly workflow_name: string;
  readonly idempotency_key: string;
  readonly paused_at: string | null;
  readonly pause_reason: string | null;
  readonly last_projected_status: string | null;
  readonly last_projected_steps_json: string;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface RoomWorkflowLinkRecord {
  readonly roomId: RoomId;
  readonly workflowRunId: string;
  readonly workflowName: string;
  readonly idempotencyKey: string;
  readonly pausedAt: IsoDateTime | null;
  readonly pauseReason: string | null;
  readonly lastProjectedStatus: string | null;
  readonly lastProjectedSteps: Readonly<Record<string, string>>;
  readonly createdAt: IsoDateTime;
  readonly updatedAt: IsoDateTime;
}

interface RemoteBindingRow {
  readonly environment_id: string;
  readonly thread_id: string;
  readonly owner_environment_id: string;
  readonly room_id: string;
  readonly seat_id: string;
  readonly role: string;
  readonly handle: string;
  readonly lead_handle: string;
  readonly is_active: number;
  readonly updated_at: string;
}

export interface RemoteSeatBinding {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly ownerEnvironmentId: EnvironmentId;
  readonly roomId: RoomId;
  readonly seatId: RoomSeatId;
  readonly role: RoomSeatRole;
  readonly handle: string;
  readonly leadHandle: string;
  readonly isActive: boolean;
  readonly updatedAt: IsoDateTime;
}

interface EntryRow {
  readonly source_environment_id?: string | null;
  readonly request_digest?: string | null;
  readonly seq: number;
  readonly id: string;
  readonly room_id: string;
  readonly kind: string;
  readonly from_seat_id: string | null;
  readonly from_handle: string;
  readonly to_handles_json: string;
  readonly unconfirmed_handles_json: string;
  readonly queued_handles_json: string;
  readonly delivery_failures_json: string;
  readonly woken_handles_json: string;
  readonly proposed_wake_handles_json: string;
  readonly proposal_approved_at: string | null;
  readonly visibility: string;
  readonly source_thread_id: string | null;
  readonly source_run_id: string | null;
  readonly run_status: string | null;
  readonly inject_to_delta?: number | null;
  readonly artifact_refs_json?: string | null;
  readonly client_request_id?: string | null;
  readonly text: string;
  readonly created_at: string;
}

function parseJsonOrNull<T>(raw: string | null | undefined): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function parseStringRecord(raw: string | null | undefined): Record<string, string> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "string") out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
}

function mapRoomWorkflow(row: RoomWorkflowRow): RoomWorkflowLinkRecord {
  return {
    roomId: row.room_id as RoomId,
    workflowRunId: row.workflow_run_id,
    workflowName: row.workflow_name,
    idempotencyKey: row.idempotency_key,
    pausedAt: row.paused_at == null ? null : (row.paused_at as IsoDateTime),
    pauseReason: row.pause_reason ?? null,
    lastProjectedStatus: row.last_projected_status ?? null,
    lastProjectedSteps: parseStringRecord(row.last_projected_steps_json),
    createdAt: row.created_at as IsoDateTime,
    updatedAt: row.updated_at as IsoDateTime,
  };
}

function parseStringArray(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

interface RoomDispatchRow {
  readonly id: string;
  readonly room_id: string;
  readonly round: number;
  readonly seat_id: string;
  readonly seat_handle: string;
  readonly from_seat_id: string | null;
  readonly from_handle: string;
  readonly run_id: string | null;
  readonly client_request_id: string | null;
  readonly reported: number;
  readonly fallback_sent: number;
  readonly fallback_delivered?: number;
  readonly created_at: string;
  readonly completed_at: string | null;
}

export interface RoomDispatchRecord {
  readonly id: string;
  readonly roomId: RoomId;
  readonly round: number;
  readonly seatId: RoomSeatId;
  readonly seatHandle: string;
  readonly fromSeatId: RoomSeatId | null;
  readonly fromHandle: string;
  readonly runId: RunId | null;
  readonly clientRequestId: string | null;
  readonly reported: boolean;
  readonly fallbackSent: boolean;
  readonly fallbackDelivered: boolean;
  readonly createdAt: IsoDateTime;
  readonly completedAt: IsoDateTime | null;
}

function mapRoomDispatch(row: RoomDispatchRow): RoomDispatchRecord {
  return {
    id: row.id,
    roomId: row.room_id as RoomId,
    round: row.round,
    seatId: row.seat_id as RoomSeatId,
    seatHandle: row.seat_handle,
    fromSeatId: row.from_seat_id === null ? null : (row.from_seat_id as RoomSeatId),
    fromHandle: row.from_handle,
    runId: row.run_id === null ? null : (row.run_id as RunId),
    clientRequestId: row.client_request_id ?? null,
    reported: row.reported !== 0,
    fallbackSent: row.fallback_sent !== 0,
    fallbackDelivered: (row.fallback_delivered ?? 0) !== 0,
    createdAt: row.created_at as IsoDateTime,
    completedAt: row.completed_at === null ? null : (row.completed_at as IsoDateTime),
  };
}

function mapRoom(row: RoomRow): ProjectRoom {
  return {
    id: row.id as RoomId,
    projectId: row.project_id as ProjectId,
    title: row.title,
    leadSeatId: row.lead_seat_id as RoomSeatId,
    leadThreadId: row.lead_thread_id as ThreadId,
    directoryVersion: row.directory_version,
    whiteboardVersion: Math.max(1, row.whiteboard_version ?? 1),
    currentRound: Math.max(0, row.current_round ?? 0),
    ownerLastReadSeq: row.owner_last_read_seq,
    whiteboard: row.whiteboard,
    rules: row.rules,
    wakePolicy: row.wake_policy as RoomWakePolicy,
    hopBudgetPerHumanTurn: row.hop_budget,
    hopsUsedSinceHuman: row.hops_used,
    lastBlockReason: row.last_block_reason ?? null,
    createdAt: row.created_at as IsoDateTime,
    updatedAt: row.updated_at as IsoDateTime,
    archivedAt: row.archived_at === null ? null : (row.archived_at as IsoDateTime),
    pausedAt: row.paused_at == null ? null : (row.paused_at as IsoDateTime),
    pauseReason: row.pause_reason ?? null,
    contextPolicy: parseJsonOrNull<RoomContextPolicy>(row.context_policy_json),
  };
}

function mapSeat(row: SeatRow): ProjectRoomSeat {
  const pendingMode =
    row.pending_handoff_mode === "handoff" || row.pending_handoff_mode === "clean"
      ? row.pending_handoff_mode
      : null;
  return {
    seatId: row.seat_id as RoomSeatId,
    roomId: row.room_id as RoomId,
    handle: row.handle as RoomHandle,
    name: row.name,
    responsibility: row.responsibility,
    role: row.role as RoomSeatRole,
    targetProjectId: row.target_project_id as ProjectId,
    environmentId: row.environment_id as EnvironmentId,
    threadId: row.thread_id as ThreadId,
    workspaceMode: row.workspace_mode as RoomWorkspaceMode,
    writeScopePath: row.write_scope_path ?? null,
    letCook: row.let_cook !== 0,
    lastSeenSeq: row.last_seen_seq,
    directoryVersionSeen: row.directory_version_seen,
    joinedEventSequence: row.joined_event_sequence,
    contextGeneration: Math.max(1, row.context_generation ?? 1),
    watermarkWarnedGen: row.watermark_warned_gen ?? 0,
    watermarkUrgentGen: row.watermark_urgent_gen ?? 0,
    contextBoundaryProviderThreadId: row.context_boundary_provider_thread_id ?? null,
    contextBoundaryTurnOrdinal: row.context_boundary_turn_ordinal ?? null,
    contextBoundaryAt:
      row.context_boundary_at == null ? null : (row.context_boundary_at as IsoDateTime),
    handoffInFlightGen: row.handoff_in_flight_gen ?? null,
    handoffClientRequestId: row.handoff_client_request_id ?? null,
    handoffAttemptId: row.handoff_attempt_id ?? null,
    handoffRunId: row.handoff_run_id ?? null,
    handoffPendingSeq: row.handoff_pending_seq ?? null,
    pendingHandoffMode: pendingMode,
    pendingHandoffNote: row.pending_handoff_note ?? null,
    pendingHandoffIsAuto: (row.pending_handoff_is_auto ?? 0) !== 0,
    pendingHandoffRotationReason: row.pending_handoff_rotation_reason ?? null,
    pendingHandoffCard: parseJsonOrNull<SeatHandoffCardInput>(row.pending_handoff_card_json),
    pendingHandoffArtifactRefs: parseJsonOrNull<ProjectRoomArtifactRef[]>(
      row.pending_handoff_artifact_refs_json,
    ),
    suppressNextDelta: (row.suppress_next_delta ?? 0) !== 0,
    lastActiveAt: row.last_active_at == null ? null : (row.last_active_at as IsoDateTime),
    contextPolicy: parseJsonOrNull<RoomContextPolicy>(row.context_policy_json),
    handoffCard: parseJsonOrNull<SeatHandoffCard>(row.handoff_card_json),
    remoteLastSyncedRunAt:
      row.remote_last_synced_run_at == null ? null : (row.remote_last_synced_run_at as IsoDateTime),
    createdAt: row.created_at as IsoDateTime,
  };
}

function mapRemoteBinding(row: RemoteBindingRow): RemoteSeatBinding {
  return {
    environmentId: row.environment_id as EnvironmentId,
    threadId: row.thread_id as ThreadId,
    ownerEnvironmentId: row.owner_environment_id as EnvironmentId,
    roomId: row.room_id as RoomId,
    seatId: row.seat_id as RoomSeatId,
    role: row.role as RoomSeatRole,
    handle: row.handle,
    leadHandle: row.lead_handle,
    isActive: row.is_active !== 0,
    updatedAt: row.updated_at as IsoDateTime,
  };
}

function mapEntry(row: EntryRow): ProjectRoomEntry {
  const failures = parseJsonOrNull<{ handle: string; message: string }[]>(
    row.delivery_failures_json,
  );
  const artifactRefs = parseJsonOrNull<ProjectRoomArtifactRef[]>(row.artifact_refs_json);
  const injectToDelta =
    row.inject_to_delta === null || row.inject_to_delta === undefined
      ? row.kind !== "system" && row.kind !== "owner_message"
      : row.inject_to_delta !== 0;
  return {
    ...(failures?.length ? { failures, failedHandles: failures.map((f) => f.handle) } : {}),
    seq: row.seq,
    id: row.id as RoomEntryId,
    roomId: row.room_id as RoomId,
    kind: row.kind as RoomEntryKind,
    fromSeatId: row.from_seat_id === null ? null : (row.from_seat_id as RoomSeatId),
    fromHandle: row.from_handle,
    toHandles: parseStringArray(row.to_handles_json),
    ...(row.unconfirmed_handles_json && row.unconfirmed_handles_json !== "[]"
      ? { unconfirmedHandles: parseStringArray(row.unconfirmed_handles_json) }
      : {}),
    ...(row.queued_handles_json && row.queued_handles_json !== "[]"
      ? { queuedHandles: parseStringArray(row.queued_handles_json) }
      : {}),
    wokenHandles: parseStringArray(row.woken_handles_json),
    proposedWakeHandles: parseStringArray(row.proposed_wake_handles_json),
    proposalApprovedAt:
      row.proposal_approved_at === null ? null : (row.proposal_approved_at as IsoDateTime),
    visibility: row.visibility as RoomVisibility,
    ...(row.source_environment_id
      ? { sourceEnvironmentId: row.source_environment_id as EnvironmentId }
      : {}),
    sourceThreadId: row.source_thread_id === null ? null : (row.source_thread_id as ThreadId),
    sourceRunId: row.source_run_id === null ? null : (row.source_run_id as RunId),
    runStatus: row.run_status === null ? null : (row.run_status as RoomRunStatus),
    injectToDelta,
    ...(artifactRefs && artifactRefs.length > 0 ? { artifactRefs } : {}),
    text: row.text,
    createdAt: row.created_at as IsoDateTime,
  };
}

function toStorageError(operation: string, cause: unknown): ProjectRoomError {
  const detail = cause instanceof Error ? cause.message : String(cause);
  if (detail.includes("UNIQUE constraint failed")) {
    return new ProjectRoomError({ code: "conflict", message: `${operation}: ${detail}` });
  }
  return new ProjectRoomError({ code: "storage_error", message: `${operation}: ${detail}` });
}

export interface CreateRoomRecordInput {
  readonly id?: RoomId;
  readonly projectId: ProjectId;
  readonly title: string;
  readonly whiteboard: string;
  readonly rules: string;
  readonly wakePolicy: RoomWakePolicy;
  readonly hopBudgetPerHumanTurn: number;
  readonly contextPolicy?: RoomContextPolicy | null | undefined;
  readonly leadSeat: {
    readonly seatId?: RoomSeatId;
    readonly handle: RoomHandle;
    readonly name: string;
    readonly responsibility: string;
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly workspaceMode?: RoomWorkspaceMode | undefined;
    readonly letCook: boolean;
    readonly joinedEventSequence?: number | undefined;
  };
  readonly now: IsoDateTime;
}

export interface AddSeatRecordInput {
  readonly seatId?: RoomSeatId;
  readonly roomId: RoomId;
  readonly handle: RoomHandle;
  readonly name: string;
  readonly responsibility: string;
  readonly role: RoomSeatRole;
  readonly targetProjectId: ProjectId;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly workspaceMode: RoomWorkspaceMode;
  readonly writeScopePath?: string | null | undefined;
  readonly letCook: boolean;
  readonly lastSeenSeq: number;
  readonly joinedEventSequence?: number | undefined;
  readonly now: IsoDateTime;
}

const OwnerDelivery = Schema.Struct({
  broadcast: Schema.optional(Schema.Boolean),
  requestDigest: Schema.optional(Schema.String),
  cancelled: Schema.optional(Schema.Boolean),
  environmentId: EnvironmentId,
  seatId: RoomSeatId,
  threadId: ThreadId,
  handle: Schema.String,
  mode: Schema.Literals(["auto", "queue"]),
  commandId: CommandId,
  messageId: MessageId,
  attachments: Schema.Array(ChatAttachment),
  text: Schema.String,
});
export type OwnerDelivery = typeof OwnerDelivery.Type;
const StoredDelivery = Schema.Struct({
  ...OwnerDelivery.fields,
  roomId: RoomId,
  entryId: RoomEntryId,
});
type StoredDelivery = typeof StoredDelivery.Type;
export const decodeDelivery = Schema.decodeUnknownEffect(Schema.fromJsonString(StoredDelivery));
export interface DeliveryRow {
  roomId: RoomId;
  key: string;
  entryId: RoomEntryId;
  seatId: RoomSeatId;
  payload: string;
  dispatched: number;
  attempts: number;
  retryAt: number;
  firstDispatch: number | null;
}

export interface AppendRoomEntryInput {
  readonly deliveries?: readonly OwnerDelivery[];
  readonly id?: RoomEntryId;
  readonly roomId: RoomId;
  readonly kind: RoomEntryKind;
  readonly fromSeatId?: RoomSeatId | null;
  readonly fromHandle: string;
  readonly toHandles: ReadonlyArray<string>;
  readonly wokenHandles: ReadonlyArray<string>;
  readonly proposedWakeHandles?: ReadonlyArray<string>;
  readonly visibility: RoomVisibility;
  readonly sourceEnvironmentId?: EnvironmentId | undefined;
  readonly sourceThreadId?: ThreadId | null;
  readonly sourceRunId?: RunId | null;
  readonly runStatus?: RoomRunStatus | null;
  readonly injectToDelta?: boolean | undefined;
  readonly artifactRefs?: ReadonlyArray<ProjectRoomArtifactRef> | undefined;
  readonly requestDigest?: string | undefined;
  readonly clientRequestId?: string | undefined;
  readonly text: string;
  readonly now: IsoDateTime;
}

export interface RoomStoreShape {
  readonly ownerReceipts: ReturnType<typeof makeRoomOwnerReceipts>;
  readonly createRoomWithLead: (
    input: CreateRoomRecordInput,
  ) => Effect.Effect<
    { readonly room: ProjectRoom; readonly lead: ProjectRoomSeat },
    ProjectRoomError
  >;
  readonly listRooms: (input?: {
    readonly projectId?: ProjectId | undefined;
    readonly includeArchived?: boolean | undefined;
  }) => Effect.Effect<ReadonlyArray<ProjectRoom>, ProjectRoomError>;
  readonly getRoom: (roomId: RoomId) => Effect.Effect<ProjectRoom | null, ProjectRoomError>;
  readonly findSeatByThread: (
    threadId: ThreadId,
    options?: {
      readonly includeArchived?: boolean | undefined;
      readonly environmentId?: EnvironmentId | undefined;
    },
  ) => Effect.Effect<
    { readonly room: ProjectRoom; readonly seat: ProjectRoomSeat } | null,
    ProjectRoomError
  >;
  readonly findActiveSeatByThread: (
    threadId: ThreadId,
    environmentId?: EnvironmentId | undefined,
  ) => Effect.Effect<
    { readonly room: ProjectRoom; readonly seat: ProjectRoomSeat } | null,
    ProjectRoomError
  >;
  /** Returns non-null only when `(environmentId, threadId)` is a non-lead seat inside an active room (local or remote binding). */
  readonly findActiveNonLeadSeat: (
    threadId: ThreadId,
    environmentId?: EnvironmentId | undefined,
  ) => Effect.Effect<
    {
      readonly roomId: RoomId;
      readonly handle: string;
      readonly leadHandle: string;
      readonly isRemoteBinding: boolean;
      readonly room?: ProjectRoom | undefined;
      readonly seat?: ProjectRoomSeat | undefined;
    } | null,
    ProjectRoomError
  >;
  readonly findActiveRemoteSeats: (
    localEnvironmentId: EnvironmentId,
  ) => Effect.Effect<
    ReadonlyArray<{ readonly room: ProjectRoom; readonly seat: ProjectRoomSeat }>,
    ProjectRoomError
  >;
  readonly upsertRemoteBinding: (input: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly ownerEnvironmentId: EnvironmentId;
    readonly roomId: RoomId;
    readonly seatId: RoomSeatId;
    readonly role: RoomSeatRole;
    readonly handle: string;
    readonly leadHandle: string;
    readonly isActive?: boolean | undefined;
    readonly now: IsoDateTime;
  }) => Effect.Effect<RemoteSeatBinding, ProjectRoomError>;
  readonly setRemoteBindingActive: (input: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly isActive: boolean;
    readonly now: IsoDateTime;
  }) => Effect.Effect<boolean, ProjectRoomError>;
  readonly removeRemoteBinding: (input: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
  }) => Effect.Effect<void, ProjectRoomError>;
  readonly findActiveRemoteBinding: (
    environmentId: EnvironmentId,
    threadId: ThreadId,
  ) => Effect.Effect<RemoteSeatBinding | null, ProjectRoomError>;
  readonly listSeats: (
    roomId: RoomId,
  ) => Effect.Effect<ReadonlyArray<ProjectRoomSeat>, ProjectRoomError>;
  readonly addSeat: (
    input: AddSeatRecordInput,
  ) => Effect.Effect<
    { readonly seat: ProjectRoomSeat; readonly directoryVersion: number },
    ProjectRoomError
  >;
  readonly directorSources: (
    environmentId: EnvironmentId,
    current: ThreadId,
    taskId?: number,
  ) => Effect.Effect<readonly ThreadId[], ProjectRoomError>;
  readonly retiredDirector: (
    environmentId: EnvironmentId,
    threadId: ThreadId,
    taskId?: number,
  ) => Effect.Effect<ProjectRoom | null, ProjectRoomError>;
  readonly transferDirector: (input: {
    roomId: RoomId;
    seatId: RoomSeatId;
    environmentId: EnvironmentId;
    expectedThreadId: ThreadId;
    expectedDirectoryVersion: number;
    threadId: ThreadId;
    title: string;
    joinedEventSequence: number;
    now: IsoDateTime;
  }) => Effect.Effect<void, ProjectRoomError>;
  readonly updateSeat: (input: {
    readonly roomId: RoomId;
    readonly seatId: RoomSeatId;
    readonly handle?: RoomHandle | undefined;
    readonly name?: string | undefined;
    readonly responsibility?: string | undefined;
    readonly writeScopePath?: string | null | undefined;
    readonly letCook?: boolean | undefined;
    readonly contextPolicy?: RoomContextPolicy | null | undefined;
    readonly handoffCard?: SeatHandoffCard | null | undefined;
    readonly now: IsoDateTime;
  }) => Effect.Effect<ProjectRoomSeat, ProjectRoomError>;
  readonly removeSeat: (input: {
    readonly roomId: RoomId;
    readonly seatId: RoomSeatId;
    readonly now: IsoDateTime;
  }) => Effect.Effect<void, ProjectRoomError>;
  readonly updateRoom: (input: {
    readonly roomId: RoomId;
    readonly title?: string | undefined;
    readonly whiteboard?: string | undefined;
    readonly expectedWhiteboardVersion?: number | undefined;
    readonly rules?: string | undefined;
    readonly wakePolicy?: RoomWakePolicy | undefined;
    readonly hopBudgetPerHumanTurn?: number | undefined;
    readonly hopsUsedSinceHuman?: number | undefined;
    readonly currentRound?: number | undefined;
    readonly lastBlockReason?: string | null | undefined;
    readonly contextPolicy?: RoomContextPolicy | null | undefined;
    readonly pausedAt?: IsoDateTime | null | undefined;
    readonly pauseReason?: string | null | undefined;
    readonly archivedAt?: IsoDateTime | null | undefined;
    readonly now: IsoDateTime;
  }) => Effect.Effect<ProjectRoom, ProjectRoomError>;
  readonly appendWhiteboardPin: (input: {
    readonly roomId: RoomId;
    readonly entryText: string;
    readonly maxChars: number;
    readonly now: IsoDateTime;
  }) => Effect.Effect<ProjectRoom, ProjectRoomError>;
  readonly startNewScheduledRound: (input: {
    readonly roomId: RoomId;
    readonly now: IsoDateTime;
  }) => Effect.Effect<ProjectRoom, ProjectRoomError>;
  readonly reserveScheduledRound: (input: {
    readonly roomId: RoomId;
    readonly commandId: string;
    readonly now: IsoDateTime;
    readonly staleBeforeIso: IsoDateTime;
  }) => Effect.Effect<
    | { readonly status: "reserved"; readonly room: ProjectRoom; readonly round: number }
    | {
        readonly status: "already_triggered";
        readonly round: number;
        readonly runId: string | null;
      }
    | { readonly status: "already_reserved"; readonly round: number }
    | { readonly status: "busy" },
    ProjectRoomError
  >;
  readonly finalizeScheduledRound: (input: {
    readonly roomId: RoomId;
    readonly commandId: string;
    readonly runId: string | null;
    readonly now: IsoDateTime;
  }) => Effect.Effect<void, ProjectRoomError>;
  readonly releaseScheduledRound: (input: {
    readonly roomId: RoomId;
    readonly commandId: string;
    readonly now: IsoDateTime;
  }) => Effect.Effect<void, ProjectRoomError>;
  readonly findEntryById: (
    roomId: RoomId,
    entryId: RoomEntryId,
  ) => Effect.Effect<ProjectRoomEntry | null, ProjectRoomError>;
  readonly appendEntry: (
    input: AppendRoomEntryInput,
  ) => Effect.Effect<ProjectRoomEntry, ProjectRoomError>;
  /** Idempotent entry insert keyed by deterministic `id`; returns `null` if already persisted. */
  readonly appendEntryIfAbsent: (
    input: AppendRoomEntryInput & { readonly id: RoomEntryId },
  ) => Effect.Effect<ProjectRoomEntry | null, ProjectRoomError>;
  readonly listDeliveries: (seatId?: RoomSeatId) => Effect.Effect<DeliveryRow[], ProjectRoomError>;
  readonly cancelQueuedDeliveries: (
    roomId: RoomId,
  ) => Effect.Effect<readonly RoomSeatId[], ProjectRoomError>;
  readonly markDispatch: (row: DeliveryRow, now: number) => Effect.Effect<void, ProjectRoomError>;
  readonly deferDelivery: (
    row: DeliveryRow,
    retryAt: number,
    diagnostic: string,
  ) => Effect.Effect<void, ProjectRoomError>;
  readonly settleDelivery: (
    row: DeliveryRow,
    wait: StoredDelivery,
    runId: string | null,
    failure: string | null | undefined,
    attachmentFailure?: ProjectRoomError["attachmentFailure"],
  ) => Effect.Effect<readonly ChatAttachment[], ProjectRoomError>;
  readonly findEntryByClientRequestId: (
    roomId: RoomId,
    clientRequestId: string,
  ) => Effect.Effect<
    (ProjectRoomEntry & { requestDigest?: string | null | undefined }) | null,
    ProjectRoomError
  >;
  /** Idempotent write for `turn_summary` keyed by `(roomId, sourceEnvironmentId, sourceThreadId, sourceRunId)`. Returns `null` if duplicate. */
  readonly appendTurnSummaryOnce: (
    input: Omit<AppendRoomEntryInput, "kind"> & {
      readonly sourceThreadId: ThreadId;
      readonly sourceRunId: RunId;
      readonly runStatus: RoomRunStatus;
    },
  ) => Effect.Effect<ProjectRoomEntry | null, ProjectRoomError>;
  readonly updateEntryWokenHandles: (input: {
    readonly entryId: RoomEntryId;
    readonly wokenHandles: ReadonlyArray<string>;
    readonly proposedWakeHandles?: ReadonlyArray<string> | undefined;
    readonly kind?: RoomEntryKind | undefined;
  }) => Effect.Effect<ProjectRoomEntry | null, ProjectRoomError>;
  readonly listEntries: (input: {
    readonly roomId: RoomId;
    readonly beforeSeq?: number | undefined;
    readonly afterSeq?: number | undefined;
    readonly limit?: number | undefined;
    readonly latest?: boolean | undefined;
    readonly fromSeatId?: RoomSeatId | undefined;
  }) => Effect.Effect<ReadonlyArray<ProjectRoomEntry>, ProjectRoomError>;
  /** Returns the latest visible unread entries (chronological) plus the exact total visible unread count. */
  readonly getUnreadWindowForSeat: (input: {
    readonly directedOnly?: boolean;
    readonly throughSeq?: number;
    readonly roomId: RoomId;
    readonly seat: Pick<ProjectRoomSeat, "seatId" | "handle" | "lastSeenSeq">;
    readonly limit: number;
  }) => Effect.Effect<
    { readonly entries: ReadonlyArray<ProjectRoomEntry>; readonly totalVisibleCount: number },
    ProjectRoomError
  >;
  readonly getLatestSeq: (roomId: RoomId) => Effect.Effect<number, ProjectRoomError>;
  readonly getObserverSequence: () => Effect.Effect<number, ProjectRoomError>;
  readonly setObserverSequence: (sequence: number) => Effect.Effect<void, ProjectRoomError>;
  readonly countUnreadForSeat: (input: {
    readonly roomId: RoomId;
    readonly seat: Pick<ProjectRoomSeat, "seatId" | "handle" | "lastSeenSeq">;
  }) => Effect.Effect<number, ProjectRoomError>;
  readonly ownerUnreadWindow: (input: {
    readonly roomId: RoomId;
    readonly ownerLastReadSeq: number;
  }) => Effect.Effect<
    { readonly ownerUnreadCount: number; readonly ownerFirstUnreadSeq?: number },
    ProjectRoomError
  >;
  /** Advances ONLY `owner_last_read_seq`; never mutates any seat or lead cursor. */
  readonly markOwnerRead: (input: {
    readonly roomId: RoomId;
    readonly seq: number;
    readonly now: IsoDateTime;
  }) => Effect.Effect<ProjectRoom, ProjectRoomError>;
  /** Advances ONLY this seat's cursor and directory version; never mutates `owner_last_read_seq`. */
  readonly advanceSeatCursor: (input: {
    readonly roomId: RoomId;
    readonly seatId: RoomSeatId;
    readonly seq: number;
    readonly directoryVersionSeen?: number | undefined;
  }) => Effect.Effect<void, ProjectRoomError>;
  readonly getLatestTurnSummaryBySeat: (
    roomId: RoomId,
  ) => Effect.Effect<ReadonlyMap<ThreadId, ProjectRoomEntry>, ProjectRoomError>;
  readonly incrementHopsUsed: (input: {
    readonly roomId: RoomId;
    readonly delta: number;
    readonly now: IsoDateTime;
  }) => Effect.Effect<ProjectRoom, ProjectRoomError>;
  readonly reserveHopBudget: (input: {
    readonly roomId: RoomId;
    readonly count: number;
    readonly now: IsoDateTime;
  }) => Effect.Effect<boolean, ProjectRoomError>;
  readonly releaseHopBudget: (input: {
    readonly roomId: RoomId;
    readonly count: number;
    readonly now: IsoDateTime;
  }) => Effect.Effect<void, ProjectRoomError>;
  readonly recordWatermarkAlertOnce: (input: {
    readonly roomId: RoomId;
    readonly seatId: RoomSeatId;
    readonly level: "warn" | "urgent";
    readonly generation: number;
    readonly text: string;
    readonly now: IsoDateTime;
  }) => Effect.Effect<ProjectRoomEntry | null, ProjectRoomError>;
  readonly setSeatRemoteSyncCursor: (input: {
    readonly roomId: RoomId;
    readonly seatId: RoomSeatId;
    readonly syncedAt: IsoDateTime;
  }) => Effect.Effect<void, ProjectRoomError>;
  /** Returns the highest seq `<= upToSeq` that skips NO visible unread entry missing from `deliveredSeqs`. */
  readonly computeSafeCursorSeq: (input: {
    readonly roomId: RoomId;
    readonly seat: Pick<ProjectRoomSeat, "seatId" | "handle" | "lastSeenSeq">;
    readonly deliveredSeqs: ReadonlyArray<number>;
    readonly upToSeq: number;
  }) => Effect.Effect<number, ProjectRoomError>;
  readonly listSeatsWithHandoffInFlight: () => Effect.Effect<
    ReadonlyArray<{ readonly room: ProjectRoom; readonly seat: ProjectRoomSeat }>,
    ProjectRoomError
  >;
  readonly saveSeatHandoffCard: (input: {
    readonly roomId: RoomId;
    readonly seatId: RoomSeatId;
    readonly card: SeatHandoffCard;
  }) => Effect.Effect<ProjectRoomSeat, ProjectRoomError>;
  readonly setSeatPendingHandoff: (input: {
    readonly roomId: RoomId;
    readonly seatId: RoomSeatId;
    readonly mode: "handoff" | "clean" | null;
    readonly note?: string | null | undefined;
    readonly isAuto?: boolean | undefined;
    readonly rotationReason?: string | null | undefined;
    readonly handoffCard?: SeatHandoffCardInput | null | undefined;
    readonly artifactRefs?: ReadonlyArray<ProjectRoomArtifactRef> | null | undefined;
  }) => Effect.Effect<void, ProjectRoomError>;
  readonly deferSeatHandoff: (input: {
    readonly roomId: RoomId;
    readonly seatId: RoomSeatId;
    readonly mode: "handoff" | "clean";
    readonly note?: string | null | undefined;
    readonly isAuto?: boolean | undefined;
    readonly rotationReason?: string | null | undefined;
    readonly handoffCard?: SeatHandoffCard | null | undefined;
    readonly pendingCardInput?: SeatHandoffCardInput | null | undefined;
    readonly artifactRefs?: ReadonlyArray<ProjectRoomArtifactRef> | null | undefined;
  }) => Effect.Effect<ProjectRoomSeat, ProjectRoomError>;
  readonly setSeatSuppressNextDelta: (input: {
    readonly roomId: RoomId;
    readonly seatId: RoomSeatId;
    readonly suppress: boolean;
  }) => Effect.Effect<void, ProjectRoomError>;
  readonly clearSeatSuppressNextDelta: (input: {
    readonly roomId: RoomId;
    readonly seatId: RoomSeatId;
  }) => Effect.Effect<void, ProjectRoomError>;
  readonly registerCleanMessage: (input: {
    readonly roomId: RoomId;
    readonly seatId: RoomSeatId;
    readonly messageId: string;
    readonly now: IsoDateTime;
  }) => Effect.Effect<void, ProjectRoomError>;
  readonly bindCleanMessageRun: (input: {
    readonly seatId: RoomSeatId;
    readonly messageId: string;
    readonly runId: string;
  }) => Effect.Effect<void, ProjectRoomError>;
  readonly shouldSuppressDeltaForTurn: (input: {
    readonly roomId: RoomId;
    readonly seatId: RoomSeatId;
    readonly messageId?: string | undefined;
    readonly runId?: string | undefined;
  }) => Effect.Effect<boolean, ProjectRoomError>;
  readonly clearCleanMessage: (input: {
    readonly seatId: RoomSeatId;
    readonly messageId?: string | undefined;
    readonly runId?: string | undefined;
  }) => Effect.Effect<void, ProjectRoomError>;
  readonly touchSeatLastActive: (input: {
    readonly roomId: RoomId;
    readonly seatId: RoomSeatId;
    readonly at: IsoDateTime;
  }) => Effect.Effect<void, ProjectRoomError>;
  readonly reserveSeatHandoff: (input: {
    readonly roomId: RoomId;
    readonly seatId: RoomSeatId;
    readonly expectedGeneration: number;
    readonly clientRequestId: string;
    readonly attemptId?: string | undefined;
    readonly pendingSeq?: number | null | undefined;
    readonly handoffCard?: SeatHandoffCard | null | undefined;
    readonly pendingMode?: "handoff" | "clean" | null | undefined;
    readonly pendingNote?: string | null | undefined;
    readonly pendingCardInput?: SeatHandoffCardInput | null | undefined;
    readonly pendingArtifactRefs?: ReadonlyArray<ProjectRoomArtifactRef> | null | undefined;
    readonly now: IsoDateTime;
  }) => Effect.Effect<ProjectRoomSeat, ProjectRoomError>;
  readonly markSeatHandoffQueued: (input: {
    readonly roomId: RoomId;
    readonly seatId: RoomSeatId;
    readonly clientRequestId: string;
    readonly attemptId?: string | undefined;
    readonly runId: string;
    readonly pendingSeq?: number | null | undefined;
  }) => Effect.Effect<ProjectRoomSeat, ProjectRoomError>;
  readonly releaseSeatHandoff: (input: {
    readonly roomId: RoomId;
    readonly seatId: RoomSeatId;
    readonly clientRequestId: string;
    readonly attemptId?: string | undefined;
    readonly clearPending?: boolean | undefined;
  }) => Effect.Effect<void, ProjectRoomError>;
  readonly commitSeatHandoff: (input: {
    readonly roomId: RoomId;
    readonly seatId: RoomSeatId;
    readonly expectedGeneration: number;
    readonly clientRequestId?: string | undefined;
    readonly attemptId?: string | undefined;
    readonly lastSeenSeq: number;
    readonly directoryVersionSeen: number;
    readonly boundaryProviderThreadId?: string | null | undefined;
    readonly boundaryTurnOrdinal?: number | null | undefined;
    readonly handoffCard?: SeatHandoffCard | null | undefined;
    readonly entryText: string;
    readonly now: IsoDateTime;
  }) => Effect.Effect<
    { readonly seat: ProjectRoomSeat; readonly entry: ProjectRoomEntry },
    ProjectRoomError
  >;
  readonly reserveRoomWorkflowLink: (input: {
    readonly roomId: RoomId;
    readonly workflowName: string;
    readonly idempotencyKey: string;
    readonly now: IsoDateTime;
  }) => Effect.Effect<
    { readonly reserved: boolean; readonly link: RoomWorkflowLinkRecord },
    ProjectRoomError
  >;
  readonly finalizeRoomWorkflowLink: (input: {
    readonly roomId: RoomId;
    readonly workflowName: string;
    readonly idempotencyKey: string;
    readonly workflowRunId: string;
    readonly now: IsoDateTime;
  }) => Effect.Effect<RoomWorkflowLinkRecord, ProjectRoomError>;
  readonly deleteRoomWorkflowReservation: (input: {
    readonly roomId: RoomId;
    readonly workflowName: string;
    readonly idempotencyKey: string;
  }) => Effect.Effect<void, ProjectRoomError>;
  readonly getRoomWorkflowByKey: (input: {
    readonly roomId: RoomId;
    readonly workflowName: string;
    readonly idempotencyKey: string;
  }) => Effect.Effect<RoomWorkflowLinkRecord | null, ProjectRoomError>;
  readonly upsertRoomWorkflowLink: (input: {
    readonly roomId: RoomId;
    readonly workflowRunId: string;
    readonly workflowName: string;
    readonly idempotencyKey: string;
    readonly now: IsoDateTime;
  }) => Effect.Effect<RoomWorkflowLinkRecord, ProjectRoomError>;
  readonly getRoomWorkflowLink: (
    roomId: RoomId,
    workflowRunId: string,
  ) => Effect.Effect<RoomWorkflowLinkRecord | null, ProjectRoomError>;
  readonly listRoomWorkflowLinks: (
    roomId: RoomId,
  ) => Effect.Effect<ReadonlyArray<RoomWorkflowLinkRecord>, ProjectRoomError>;
  readonly updateRoomWorkflowState: (input: {
    readonly roomId: RoomId;
    readonly workflowRunId: string;
    readonly pausedAt?: IsoDateTime | null | undefined;
    readonly pauseReason?: string | null | undefined;
    readonly lastProjectedStatus?: string | null | undefined;
    readonly lastProjectedSteps?: Readonly<Record<string, string>> | undefined;
    readonly now: IsoDateTime;
  }) => Effect.Effect<RoomWorkflowLinkRecord | null, ProjectRoomError>;
  readonly recordDispatch: (input: {
    readonly id?: string;
    readonly roomId: RoomId;
    readonly round: number;
    readonly seatId: RoomSeatId;
    readonly seatHandle: string;
    readonly fromSeatId?: RoomSeatId | null;
    readonly fromHandle: string;
    readonly runId?: string | null;
    readonly clientRequestId?: string | null;
    readonly now: IsoDateTime;
  }) => Effect.Effect<RoomDispatchRecord, ProjectRoomError>;
  readonly bindDispatchRunId: (input: {
    readonly id: string;
    readonly runId: string;
  }) => Effect.Effect<void, ProjectRoomError>;
  readonly markSeatDispatchesReported: (input: {
    readonly roomId: RoomId;
    readonly seatId: RoomSeatId;
    readonly runId?: string | null | undefined;
  }) => Effect.Effect<number, ProjectRoomError>;
  readonly claimFallbackDispatch: (input: {
    readonly roomId: RoomId;
    readonly seatId: RoomSeatId;
    readonly runId: string;
    readonly completedAt: IsoDateTime;
  }) => Effect.Effect<RoomDispatchRecord | null, ProjectRoomError>;
  readonly markFallbackDispatchDelivered: (input: {
    readonly id: string;
    readonly completedAt: IsoDateTime;
  }) => Effect.Effect<void, ProjectRoomError>;
  readonly releaseFallbackDispatchClaim: (id: string) => Effect.Effect<void, ProjectRoomError>;
  readonly listUnsettledDispatchesForSeat: (input: {
    readonly roomId: RoomId;
    readonly seatId: RoomSeatId;
  }) => Effect.Effect<ReadonlyArray<RoomDispatchRecord>, ProjectRoomError>;
  readonly listUnsettledDispatches: (
    roomId: RoomId,
  ) => Effect.Effect<ReadonlyArray<RoomDispatchRecord>, ProjectRoomError>;
}

export class RoomStore extends Context.Service<RoomStore, RoomStoreShape>()("t3/room/RoomStore") {}

export function makeRoomStoreFromDatabase(
  db: NodeSqlite.DatabaseSync,
  options?: { readonly taskboardDbPath?: string; readonly uuidV4?: Effect.Effect<string> },
): RoomStoreShape {
  let fallbackCounter = 0;
  const resolveUuid = (provided?: string): Effect.Effect<string> =>
    provided !== undefined
      ? Effect.succeed(provided)
      : options?.uuidV4 !== undefined
        ? options.uuidV4
        : Effect.sync(() => {
            fallbackCounter += 1;
            return `fallback-${fallbackCounter.toString(36)}`;
          });
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");
  try {
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("PRAGMA synchronous = NORMAL;");
  } catch {
    // `:memory:` does not support WAL.
  }
  db.exec(SCHEMA_SQL);
  // Migrate pre-existing rooms.sqlite databases before creating partial unique indexes on new columns.
  const seatColumns = new Set(
    (
      db.prepare("PRAGMA table_info(project_room_seats)").all() as unknown as Array<{
        readonly name: string;
      }>
    ).map((col) => col.name),
  );
  if (!seatColumns.has("joined_event_sequence")) {
    db.exec(
      "ALTER TABLE project_room_seats ADD COLUMN joined_event_sequence INTEGER NOT NULL DEFAULT 0;",
    );
  }
  if (!seatColumns.has("is_active_room")) {
    db.exec("ALTER TABLE project_room_seats ADD COLUMN is_active_room INTEGER NOT NULL DEFAULT 1;");
    db.exec(
      `UPDATE project_room_seats
       SET is_active_room = CASE
         WHEN EXISTS (
           SELECT 1 FROM project_rooms r
           WHERE r.id = project_room_seats.room_id AND r.archived_at IS NULL
         ) THEN 1
         ELSE 0
       END;`,
    );
  }
  if (!seatColumns.has("context_generation")) {
    db.exec(
      "ALTER TABLE project_room_seats ADD COLUMN context_generation INTEGER NOT NULL DEFAULT 1;",
    );
  }
  if (!seatColumns.has("watermark_warned_gen")) {
    db.exec(
      "ALTER TABLE project_room_seats ADD COLUMN watermark_warned_gen INTEGER NOT NULL DEFAULT 0;",
    );
  }
  if (!seatColumns.has("watermark_urgent_gen")) {
    db.exec(
      "ALTER TABLE project_room_seats ADD COLUMN watermark_urgent_gen INTEGER NOT NULL DEFAULT 0;",
    );
  }
  if (!seatColumns.has("context_boundary_provider_thread_id")) {
    db.exec("ALTER TABLE project_room_seats ADD COLUMN context_boundary_provider_thread_id TEXT;");
  }
  if (!seatColumns.has("context_boundary_turn_ordinal")) {
    db.exec("ALTER TABLE project_room_seats ADD COLUMN context_boundary_turn_ordinal INTEGER;");
  }
  if (!seatColumns.has("context_boundary_at")) {
    db.exec("ALTER TABLE project_room_seats ADD COLUMN context_boundary_at TEXT;");
  }
  if (!seatColumns.has("handoff_in_flight_gen")) {
    db.exec("ALTER TABLE project_room_seats ADD COLUMN handoff_in_flight_gen INTEGER;");
  }
  if (!seatColumns.has("handoff_client_request_id")) {
    db.exec("ALTER TABLE project_room_seats ADD COLUMN handoff_client_request_id TEXT;");
  }
  if (!seatColumns.has("handoff_run_id")) {
    db.exec("ALTER TABLE project_room_seats ADD COLUMN handoff_run_id TEXT;");
  }
  if (!seatColumns.has("remote_last_synced_run_at")) {
    db.exec("ALTER TABLE project_room_seats ADD COLUMN remote_last_synced_run_at TEXT;");
  }
  if (!seatColumns.has("handoff_pending_seq")) {
    db.exec("ALTER TABLE project_room_seats ADD COLUMN handoff_pending_seq INTEGER;");
  }
  if (!seatColumns.has("pending_handoff_mode")) {
    db.exec("ALTER TABLE project_room_seats ADD COLUMN pending_handoff_mode TEXT;");
  }
  if (!seatColumns.has("pending_handoff_note")) {
    db.exec("ALTER TABLE project_room_seats ADD COLUMN pending_handoff_note TEXT;");
  }
  if (!seatColumns.has("pending_handoff_is_auto")) {
    db.exec(
      "ALTER TABLE project_room_seats ADD COLUMN pending_handoff_is_auto INTEGER NOT NULL DEFAULT 0;",
    );
  }
  if (!seatColumns.has("pending_handoff_rotation_reason")) {
    db.exec("ALTER TABLE project_room_seats ADD COLUMN pending_handoff_rotation_reason TEXT;");
  }
  const dispatchColumns = new Set(
    (
      db.prepare("PRAGMA table_info(project_room_dispatches)").all() as unknown as Array<{
        readonly name: string;
      }>
    ).map((col) => col.name),
  );
  if (!dispatchColumns.has("fallback_delivered")) {
    db.exec(
      "ALTER TABLE project_room_dispatches ADD COLUMN fallback_delivered INTEGER NOT NULL DEFAULT 0;",
    );
    db.exec("UPDATE project_room_dispatches SET fallback_delivered = 1 WHERE fallback_sent = 1;");
  }
  if (!seatColumns.has("suppress_next_delta")) {
    db.exec(
      "ALTER TABLE project_room_seats ADD COLUMN suppress_next_delta INTEGER NOT NULL DEFAULT 0;",
    );
  }
  if (!seatColumns.has("last_active_at")) {
    db.exec("ALTER TABLE project_room_seats ADD COLUMN last_active_at TEXT;");
  }
  if (!seatColumns.has("context_policy_json")) {
    db.exec("ALTER TABLE project_room_seats ADD COLUMN context_policy_json TEXT;");
  }
  if (!seatColumns.has("handoff_attempt_id")) {
    db.exec("ALTER TABLE project_room_seats ADD COLUMN handoff_attempt_id TEXT;");
  }
  if (!seatColumns.has("pending_handoff_card_json")) {
    db.exec("ALTER TABLE project_room_seats ADD COLUMN pending_handoff_card_json TEXT;");
  }
  if (!seatColumns.has("pending_handoff_artifact_refs_json")) {
    db.exec("ALTER TABLE project_room_seats ADD COLUMN pending_handoff_artifact_refs_json TEXT;");
  }
  if (!seatColumns.has("handoff_card_json")) {
    db.exec("ALTER TABLE project_room_seats ADD COLUMN handoff_card_json TEXT;");
  }
  if (!seatColumns.has("write_scope_path")) {
    db.exec("ALTER TABLE project_room_seats ADD COLUMN write_scope_path TEXT;");
  }
  const roomColumns = new Set(
    (
      db.prepare("PRAGMA table_info(project_rooms)").all() as unknown as Array<{
        readonly name: string;
      }>
    ).map((col) => col.name),
  );
  if (!roomColumns.has("paused_at")) {
    db.exec("ALTER TABLE project_rooms ADD COLUMN paused_at TEXT;");
  }
  if (!roomColumns.has("pause_reason")) {
    db.exec("ALTER TABLE project_rooms ADD COLUMN pause_reason TEXT;");
  }
  if (!roomColumns.has("context_policy_json")) {
    db.exec("ALTER TABLE project_rooms ADD COLUMN context_policy_json TEXT;");
  }
  if (!roomColumns.has("whiteboard_version")) {
    db.exec("ALTER TABLE project_rooms ADD COLUMN whiteboard_version INTEGER NOT NULL DEFAULT 1;");
  }
  if (!roomColumns.has("current_round")) {
    db.exec("ALTER TABLE project_rooms ADD COLUMN current_round INTEGER NOT NULL DEFAULT 0;");
  }
  if (!roomColumns.has("last_block_reason")) {
    db.exec("ALTER TABLE project_rooms ADD COLUMN last_block_reason TEXT;");
  }
  const entryColumns = new Set(
    (
      db.prepare("PRAGMA table_info(project_room_entries)").all() as unknown as Array<{
        readonly name: string;
      }>
    ).map((col) => col.name),
  );
  if (!entryColumns.has("source_environment_id")) {
    db.exec("ALTER TABLE project_room_entries ADD COLUMN source_environment_id TEXT;");
  }
  if (!entryColumns.has("inject_to_delta")) {
    db.exec("ALTER TABLE project_room_entries ADD COLUMN inject_to_delta INTEGER;");
  }
  if (!entryColumns.has("artifact_refs_json")) {
    db.exec("ALTER TABLE project_room_entries ADD COLUMN artifact_refs_json TEXT;");
  }
  for (const column of [
    "queued_handles_json",
    "delivery_failures_json",
    "unconfirmed_handles_json",
  ]) {
    if (!entryColumns.has(column))
      db.exec(`ALTER TABLE project_room_entries ADD COLUMN ${column} TEXT NOT NULL DEFAULT '[]'`);
  }
  if (
    !db
      .prepare("PRAGMA table_info(project_room_deliveries)")
      .all()
      .some((c) => c.name === "first_dispatch_ms")
  )
    db.exec("ALTER TABLE project_room_deliveries ADD COLUMN first_dispatch_ms INTEGER");
  db.exec(
    "UPDATE project_room_deliveries SET first_dispatch_ms=unixepoch()*1000 WHERE dispatched=1 AND first_dispatch_ms IS NULL",
  );
  if (!entryColumns.has("request_digest"))
    db.exec("ALTER TABLE project_room_entries ADD COLUMN request_digest TEXT;");
  if (!entryColumns.has("client_request_id")) {
    db.exec("ALTER TABLE project_room_entries ADD COLUMN client_request_id TEXT;");
  }
  const workflowsTableSql = (
    db
      .prepare(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'project_room_workflows'",
      )
      .get() as { readonly sql?: string } | undefined
  )?.sql;
  if (
    workflowsTableSql !== undefined &&
    workflowsTableSql.includes("UNIQUE (room_id, idempotency_key)")
  ) {
    db.exec(`
      BEGIN;
      CREATE TABLE project_room_workflows_v2 (
        room_id TEXT NOT NULL REFERENCES project_rooms(id) ON DELETE CASCADE,
        workflow_run_id TEXT NOT NULL,
        workflow_name TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        paused_at TEXT,
        pause_reason TEXT,
        last_projected_status TEXT,
        last_projected_steps_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (room_id, workflow_run_id),
        UNIQUE (room_id, workflow_name, idempotency_key)
      );
      INSERT INTO project_room_workflows_v2
        SELECT room_id, workflow_run_id, workflow_name, idempotency_key, paused_at,
               pause_reason, last_projected_status, last_projected_steps_json,
               created_at, updated_at
        FROM project_room_workflows;
      DROP TABLE project_room_workflows;
      ALTER TABLE project_room_workflows_v2 RENAME TO project_room_workflows;
      COMMIT;
    `);
  }
  db.exec(`
    DROP INDEX IF EXISTS idx_project_room_seats_active_thread;
    DROP INDEX IF EXISTS idx_project_room_seats_thread;
    DROP INDEX IF EXISTS idx_project_room_entries_turn_summary_dedupe;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_project_room_seats_active_env_thread
      ON project_room_seats(environment_id, thread_id)
      WHERE is_active_room = 1;
    CREATE INDEX IF NOT EXISTS idx_project_room_seats_env_thread
      ON project_room_seats(environment_id, thread_id);
    CREATE INDEX IF NOT EXISTS idx_project_room_explicit_run
      ON project_room_entries(room_id, source_run_id, source_thread_id)
      WHERE kind IN ('agent_post','lead_feed');
    CREATE UNIQUE INDEX IF NOT EXISTS idx_project_room_entries_turn_summary_dedupe
      ON project_room_entries(room_id, COALESCE(source_environment_id, ''), source_thread_id, source_run_id)
      WHERE kind = 'turn_summary' AND source_thread_id IS NOT NULL AND source_run_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_project_room_entries_client_request
      ON project_room_entries(room_id, client_request_id)
      WHERE client_request_id IS NOT NULL;
  `);
  db.exec("INSERT OR IGNORE INTO room_observer_state (id, last_event_sequence) VALUES (1, 0);");

  const isRoomError = Schema.is(ProjectRoomError);
  const runSync = <A>(operation: string, fn: () => A): Effect.Effect<A, ProjectRoomError> =>
    Effect.try({
      try: fn,
      catch: (cause) => (isRoomError(cause) ? cause : toStorageError(operation, cause)),
    });

  function transaction<A>(write: () => A): A {
    db.exec("BEGIN IMMEDIATE");
    try {
      const value = write();
      db.exec("COMMIT");
      return value;
    } catch (cause) {
      db.exec("ROLLBACK");
      throw cause;
    }
  }

  const readRoom = (roomId: RoomId): ProjectRoom | null => {
    const row = db.prepare("SELECT * FROM project_rooms WHERE id = ?").get(roomId) as
      | RoomRow
      | undefined;
    return row ? mapRoom(row) : null;
  };

  const readSeat = (roomId: RoomId, seatId: RoomSeatId): ProjectRoomSeat | null => {
    const row = db
      .prepare("SELECT * FROM project_room_seats WHERE room_id = ? AND seat_id = ?")
      .get(roomId, seatId) as SeatRow | undefined;
    return row ? mapSeat(row) : null;
  };

  // The MCP guard reserves retired Directors until their room is archived. Enforce
  // the same boundary on new seats and on restore so a new lead never starts locked out.
  const threadReservations = `SELECT room_id,environment_id,thread_id FROM project_room_seats
      UNION ALL SELECT room_id,environment_id,thread_id FROM project_room_director_history`;
  const assertNotRetired = (env: EnvironmentId, thread: ThreadId) => {
    if (
      db
        .prepare(`SELECT 1 FROM project_room_director_history h JOIN project_rooms r ON r.id=h.room_id
      WHERE h.environment_id=? AND h.thread_id=? AND r.archived_at IS NULL LIMIT 1`)
        .get(env, thread)
    ) {
      throw new ProjectRoomError({
        code: "conflict",
        message: "Thread is a former Director of an active room.",
      });
    }
  };

  const bumpDirectoryVersion = (roomId: RoomId, now: IsoDateTime): number => {
    const row = db
      .prepare(
        "UPDATE project_rooms SET directory_version = directory_version + 1, updated_at = ? WHERE id = ? RETURNING directory_version",
      )
      .get(now, roomId) as { readonly directory_version: number } | undefined;
    if (!row) {
      throw new ProjectRoomError({ code: "not_found", message: `Room ${roomId} not found.` });
    }
    return row.directory_version;
  };

  return {
    ownerReceipts: makeRoomOwnerReceipts(db),
    createRoomWithLead: Effect.fn("RoomStore.createRoomWithLead")(function* (input) {
      const roomId = (input.id ?? `room_${yield* resolveUuid()}`) as RoomId;
      const leadSeatId = (input.leadSeat.seatId ?? `seat_${yield* resolveUuid()}`) as RoomSeatId;
      return yield* runSync("createRoomWithLead", () => {
        db.exec("BEGIN");
        try {
          const activeExisting = db
            .prepare(
              `SELECT r.title FROM (${threadReservations}) s
               JOIN project_rooms r ON r.id = s.room_id
               WHERE s.environment_id = ? AND s.thread_id = ? AND r.archived_at IS NULL
               LIMIT 1`,
            )
            .get(input.leadSeat.environmentId, input.leadSeat.threadId) as
            | { readonly title: string }
            | undefined;
          if (activeExisting) {
            throw new ProjectRoomError({
              code: "conflict",
              message: `Thread ${input.leadSeat.threadId} already belongs to active room "${activeExisting.title}".`,
            });
          }
          db.prepare(
            `INSERT INTO project_rooms (
                id, project_id, title, lead_seat_id, lead_thread_id, directory_version,
                whiteboard_version, current_round,
                owner_last_read_seq, whiteboard, rules, wake_policy, hop_budget, hops_used,
                context_policy_json, created_at, updated_at, archived_at
              ) VALUES (?, ?, ?, ?, ?, 1, 1, 0, 0, ?, ?, ?, ?, 0, ?, ?, ?, NULL)`,
          ).run(
            roomId,
            input.projectId,
            input.title,
            leadSeatId,
            input.leadSeat.threadId,
            input.whiteboard,
            input.rules,
            input.wakePolicy,
            input.hopBudgetPerHumanTurn,
            input.contextPolicy == null ? null : JSON.stringify(input.contextPolicy),
            input.now,
            input.now,
          );
          db.prepare(
            `INSERT INTO project_room_seats (
                seat_id, room_id, handle, name, responsibility, role, target_project_id,
                environment_id, thread_id, workspace_mode, let_cook, last_seen_seq,
                directory_version_seen, joined_event_sequence, is_active_room, created_at
              ) VALUES (?, ?, ?, ?, ?, 'lead', ?, ?, ?, ?, ?, 0, 1, ?, 1, ?)`,
          ).run(
            leadSeatId,
            roomId,
            input.leadSeat.handle,
            input.leadSeat.name,
            input.leadSeat.responsibility,
            input.projectId,
            input.leadSeat.environmentId,
            input.leadSeat.threadId,
            input.leadSeat.workspaceMode ?? "local",
            input.leadSeat.letCook ? 1 : 0,
            input.leadSeat.joinedEventSequence ?? 0,
            input.now,
          );
          db.exec("COMMIT");
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
        return { room: readRoom(roomId)!, lead: readSeat(roomId, leadSeatId)! };
      });
    }),

    listRooms: (input) =>
      runSync("listRooms", () => {
        const clauses: string[] = [];
        const params: string[] = [];
        if (input?.projectId !== undefined) {
          clauses.push(
            "(project_id = ? OR EXISTS (SELECT 1 FROM project_room_seats s WHERE s.room_id = project_rooms.id AND s.target_project_id = ?))",
          );
          params.push(input.projectId, input.projectId);
        }
        if (input?.includeArchived !== true) {
          clauses.push("archived_at IS NULL");
        }
        const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
        const rows = db
          .prepare(`SELECT * FROM project_rooms ${where} ORDER BY updated_at DESC`)
          .all(...params) as unknown as RoomRow[];
        return rows.map(mapRoom);
      }),

    getRoom: (roomId) => runSync("getRoom", () => readRoom(roomId)),

    findSeatByThread: (threadId, options) =>
      runSync("findSeatByThread", () => {
        const archivedFilter = options?.includeArchived === true ? "" : "AND r.archived_at IS NULL";
        const envFilter = options?.environmentId !== undefined ? "AND s.environment_id = ?" : "";
        const params =
          options?.environmentId !== undefined ? [threadId, options.environmentId] : [threadId];
        const row = db
          .prepare(
            `SELECT s.* FROM project_room_seats s
             JOIN project_rooms r ON r.id = s.room_id
             WHERE s.thread_id = ? ${envFilter} ${archivedFilter}
             ORDER BY CASE WHEN r.archived_at IS NULL THEN 0 ELSE 1 END, r.updated_at DESC
             LIMIT 1`,
          )
          .get(...params) as SeatRow | undefined;
        if (!row) return null;
        const room = readRoom(row.room_id as RoomId);
        if (!room) return null;
        return { room, seat: mapSeat(row) };
      }),

    findActiveSeatByThread: (threadId, environmentId) =>
      runSync("findActiveSeatByThread", () => {
        const envFilter = environmentId !== undefined ? "AND s.environment_id = ?" : "";
        const params = environmentId !== undefined ? [threadId, environmentId] : [threadId];
        const row = db
          .prepare(
            `SELECT s.* FROM project_room_seats s
             JOIN project_rooms r ON r.id = s.room_id
             WHERE s.thread_id = ? ${envFilter} AND r.archived_at IS NULL
             ORDER BY r.updated_at DESC
             LIMIT 1`,
          )
          .get(...params) as SeatRow | undefined;
        if (!row) return null;
        const room = readRoom(row.room_id as RoomId);
        if (!room) return null;
        return { room, seat: mapSeat(row) };
      }),

    findActiveNonLeadSeat: (threadId, environmentId) =>
      runSync("findActiveNonLeadSeat", () => {
        const envFilter = environmentId !== undefined ? "AND s.environment_id = ?" : "";
        const params = environmentId !== undefined ? [threadId, environmentId] : [threadId];
        const row = db
          .prepare(
            `SELECT s.* FROM project_room_seats s
             JOIN project_rooms r ON r.id = s.room_id
             WHERE s.thread_id = ? ${envFilter} AND r.archived_at IS NULL AND s.seat_id != r.lead_seat_id
             ORDER BY r.updated_at DESC
             LIMIT 1`,
          )
          .get(...params) as SeatRow | undefined;
        if (row) {
          const room = readRoom(row.room_id as RoomId);
          if (room) {
            const leadRow = db
              .prepare("SELECT handle FROM project_room_seats WHERE seat_id = ?")
              .get(room.leadSeatId) as { readonly handle: string } | undefined;
            return {
              roomId: room.id,
              handle: row.handle,
              leadHandle: leadRow?.handle ?? "lead",
              isRemoteBinding: false,
              room,
              seat: mapSeat(row),
            };
          }
        }
        const bindingRow =
          environmentId !== undefined
            ? (db
                .prepare(
                  `SELECT * FROM project_room_remote_bindings
                   WHERE environment_id = ? AND thread_id = ? AND is_active = 1 AND role != 'lead'
                   LIMIT 1`,
                )
                .get(environmentId, threadId) as RemoteBindingRow | undefined)
            : (db
                .prepare(
                  `SELECT * FROM project_room_remote_bindings
                   WHERE thread_id = ? AND is_active = 1 AND role != 'lead'
                   LIMIT 1`,
                )
                .get(threadId) as RemoteBindingRow | undefined);
        if (!bindingRow) return null;
        return {
          roomId: bindingRow.room_id as RoomId,
          handle: bindingRow.handle,
          leadHandle: bindingRow.lead_handle,
          isRemoteBinding: true,
        };
      }),

    findActiveRemoteSeats: (localEnvironmentId) =>
      runSync("findActiveRemoteSeats", () => {
        const rows = db
          .prepare(
            `SELECT s.* FROM project_room_seats s
             JOIN project_rooms r ON r.id = s.room_id
             WHERE s.environment_id != ? AND r.archived_at IS NULL
             ORDER BY r.updated_at DESC, s.created_at ASC`,
          )
          .all(localEnvironmentId) as unknown as SeatRow[];
        const results: Array<{ readonly room: ProjectRoom; readonly seat: ProjectRoomSeat }> = [];
        for (const row of rows) {
          const room = readRoom(row.room_id as RoomId);
          if (room) {
            results.push({ room, seat: mapSeat(row) });
          }
        }
        return results;
      }),

    upsertRemoteBinding: (input) =>
      runSync("upsertRemoteBinding", () => {
        if (input.isActive !== false) assertNotRetired(input.environmentId, input.threadId);
        db.prepare(
          `INSERT INTO project_room_remote_bindings (
             environment_id, thread_id, owner_environment_id, room_id, seat_id,
             role, handle, lead_handle, is_active, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(environment_id, thread_id) DO UPDATE SET
             owner_environment_id = excluded.owner_environment_id,
             room_id = excluded.room_id,
             seat_id = excluded.seat_id,
             role = excluded.role,
             handle = excluded.handle,
             lead_handle = excluded.lead_handle,
             is_active = excluded.is_active,
             updated_at = excluded.updated_at`,
        ).run(
          input.environmentId,
          input.threadId,
          input.ownerEnvironmentId,
          input.roomId,
          input.seatId,
          input.role,
          input.handle,
          input.leadHandle,
          input.isActive === false ? 0 : 1,
          input.now,
        );
        const row = db
          .prepare(
            "SELECT * FROM project_room_remote_bindings WHERE environment_id = ? AND thread_id = ?",
          )
          .get(input.environmentId, input.threadId) as unknown as RemoteBindingRow;
        return mapRemoteBinding(row);
      }),

    setRemoteBindingActive: (input) =>
      runSync("setRemoteBindingActive", () => {
        if (input.isActive) assertNotRetired(input.environmentId, input.threadId);
        const result = db
          .prepare(
            "UPDATE project_room_remote_bindings SET is_active = ?, updated_at = ? WHERE environment_id = ? AND thread_id = ?",
          )
          .run(input.isActive ? 1 : 0, input.now, input.environmentId, input.threadId);
        return Number(result.changes) > 0;
      }),

    removeRemoteBinding: (input) =>
      runSync("removeRemoteBinding", () => {
        db.prepare(
          "DELETE FROM project_room_remote_bindings WHERE environment_id = ? AND thread_id = ?",
        ).run(input.environmentId, input.threadId);
      }),

    findActiveRemoteBinding: (environmentId, threadId) =>
      runSync("findActiveRemoteBinding", () => {
        const row = db
          .prepare(
            `SELECT * FROM project_room_remote_bindings
             WHERE environment_id = ? AND thread_id = ? AND is_active = 1
             LIMIT 1`,
          )
          .get(environmentId, threadId) as RemoteBindingRow | undefined;
        return row ? mapRemoteBinding(row) : null;
      }),

    listSeats: (roomId) =>
      runSync("listSeats", () => {
        const rows = db
          .prepare(
            "SELECT * FROM project_room_seats WHERE room_id = ? ORDER BY CASE WHEN role = 'lead' THEN 0 ELSE 1 END, created_at ASC, rowid ASC",
          )
          .all(roomId) as unknown as SeatRow[];
        return rows.map(mapSeat);
      }),

    addSeat: Effect.fn("RoomStore.addSeat")(function* (input) {
      const seatId = (input.seatId ?? `seat_${yield* resolveUuid()}`) as RoomSeatId;
      return yield* runSync("addSeat", () => {
        db.exec("BEGIN");
        let directoryVersion: number;
        try {
          const room = readRoom(input.roomId);
          if (!room) {
            throw new ProjectRoomError({
              code: "not_found",
              message: `Room ${input.roomId} not found.`,
            });
          }
          if (room.archivedAt !== null) {
            throw new ProjectRoomError({
              code: "policy_blocked",
              message: "Cannot add seats to an archived room. Restore the room first.",
            });
          }
          const activeExisting = db
            .prepare(
              `SELECT r.title FROM (${threadReservations}) s
               JOIN project_rooms r ON r.id = s.room_id
               WHERE s.environment_id = ? AND s.thread_id = ? AND r.archived_at IS NULL
               LIMIT 1`,
            )
            .get(input.environmentId, input.threadId) as { readonly title: string } | undefined;
          if (activeExisting) {
            throw new ProjectRoomError({
              code: "conflict",
              message: `Thread ${input.threadId} already belongs to active room "${activeExisting.title}".`,
            });
          }
          directoryVersion = bumpDirectoryVersion(input.roomId, input.now);
          db.prepare(
            `INSERT INTO project_room_seats (
                seat_id, room_id, handle, name, responsibility, role, target_project_id,
                environment_id, thread_id, workspace_mode, write_scope_path, let_cook, last_seen_seq,
                directory_version_seen, joined_event_sequence, is_active_room, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
          ).run(
            seatId,
            input.roomId,
            input.handle,
            input.name,
            input.responsibility,
            input.role,
            input.targetProjectId,
            input.environmentId,
            input.threadId,
            input.workspaceMode,
            input.writeScopePath ?? null,
            input.letCook ? 1 : 0,
            input.lastSeenSeq,
            directoryVersion,
            input.joinedEventSequence ?? 0,
            input.now,
          );
          db.exec("COMMIT");
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
        return { seat: readSeat(input.roomId, seatId)!, directoryVersion };
      });
    }),

    directorSources: (env, current, taskId) =>
      runSync("directorSources", () => {
        const rows = db
          .prepare(`SELECT h.thread_id FROM project_room_director_history h
        JOIN project_rooms r ON r.id=h.room_id WHERE h.environment_id=? AND r.lead_thread_id=? AND r.archived_at IS NULL
        AND (? IS NULL OR EXISTS(SELECT 1 FROM json_each(h.task_ids_json) WHERE value=?)) ORDER BY h.epoch DESC`)
          .all(env, current, taskId ?? null, taskId ?? null);
        return rows.map((row) => row.thread_id as ThreadId);
      }),
    retiredDirector: (env, thread, taskId) =>
      runSync("retiredDirector", () => {
        const row = db
          .prepare(`SELECT r.* FROM project_room_director_history h
        JOIN project_rooms r ON r.id=h.room_id WHERE h.environment_id=? AND h.thread_id=? AND r.archived_at IS NULL
        AND (? IS NULL OR EXISTS(SELECT 1 FROM json_each(h.task_ids_json) WHERE value=?)) LIMIT 1`)
          .get(env, thread, taskId ?? null, taskId ?? null);
        return row ? readRoom(row.id as RoomId) : null;
      }),
    transferDirector: (input) =>
      runSync("transferDirector", () => {
        const {
          roomId,
          seatId,
          environmentId: env,
          threadId: next,
          expectedThreadId: previous,
          now,
        } = input;
        const path = options?.taskboardDbPath;
        // Keep both writes in one synchronous SQLite transaction. No worker or provider state moves.
        if (path) db.prepare("ATTACH DATABASE ? AS board").run(path);
        try {
          db.exec("BEGIN IMMEDIATE");
          try {
            const room = readRoom(roomId);
            const lead = readSeat(roomId, seatId);
            if (
              !room ||
              room.archivedAt !== null ||
              room.leadSeatId !== seatId ||
              room.directoryVersion !== input.expectedDirectoryVersion ||
              room.leadThreadId !== previous ||
              !lead ||
              lead.role !== "lead" ||
              lead.threadId !== previous ||
              lead.environmentId !== env ||
              db
                .prepare(`SELECT 1 FROM project_room_seats WHERE seat_id=? AND
                (handoff_in_flight_gen IS NOT NULL OR pending_handoff_mode IS NOT NULL OR handoff_pending_seq IS NOT NULL)`)
                .get(seatId)
            ) {
              throw new ProjectRoomError({
                code: "conflict",
                message: "Director changed or has a pending handoff. Refresh and retry.",
              });
            }
            if (
              db
                .prepare(`SELECT 1 FROM project_room_seats WHERE environment_id=? AND thread_id=? AND is_active_room=1
              UNION ALL SELECT 1 FROM project_room_remote_bindings WHERE environment_id=? AND thread_id=? AND is_active=1
              UNION ALL SELECT 1 FROM project_room_director_history h JOIN project_rooms r ON r.id=h.room_id
                WHERE h.environment_id=? AND h.thread_id=? AND r.archived_at IS NULL LIMIT 1`)
                .get(env, next, env, next, env, next)
            ) {
              throw new ProjectRoomError({
                code: "conflict",
                message: "Choose a free thread that has not already served as Director.",
              });
            }
            const version = bumpDirectoryVersion(roomId, now);
            db.prepare("UPDATE project_rooms SET lead_thread_id=? WHERE id=?").run(next, roomId);
            db.prepare(`UPDATE project_room_seats SET thread_id=?,context_generation=context_generation+1,
            joined_event_sequence=?,directory_version_seen=0,context_boundary_at=NULL,context_boundary_provider_thread_id=NULL,
            context_boundary_turn_ordinal=NULL,last_active_at=NULL,suppress_next_delta=0 WHERE seat_id=?`).run(
              next,
              input.joinedEventSequence,
              seatId,
            );
            const ids: number[] = [];
            if (path) {
              const cards = db
                .prepare(`SELECT t.id FROM board.tasks t JOIN board.task_events e
              ON e.id=(SELECT id FROM board.task_events WHERE task_id=t.id AND kind IN ('claim','handoff') ORDER BY id DESC LIMIT 1)
              WHERE t.status!='done' AND t.current_thread_id=? AND e.thread_id=? AND e.env_id=? ORDER BY t.updated_at DESC`)
                .all(previous, previous, env);
              const update = db.prepare(
                "UPDATE board.tasks SET current_thread_id=?,current_thread_title=?,updated_at=? WHERE id=?",
              );
              const event =
                db.prepare(`INSERT INTO board.task_events(task_id,kind,actor,thread_id,thread_title,env_id,message,created_at)
              VALUES (?,'handoff','user',?,?,?,?,?)`);
              for (const card of cards) {
                const id = Number(card.id);
                update.run(next, input.title, now, id);
                event.run(id, next, input.title, env, "Director takeover from " + previous, now);
                ids.push(id);
              }
              if (ids.length)
                db.exec("UPDATE board.taskboard_revision SET revision=revision+1 WHERE id=1");
            }
            db.prepare(
              "INSERT INTO project_room_director_history(environment_id,thread_id,room_id,epoch,task_ids_json) VALUES (?,?,?,?,?)",
            ).run(env, previous, roomId, version, JSON.stringify(ids));
            db.prepare(`INSERT INTO project_room_entries(id,room_id,kind,from_handle,to_handles_json,visibility,source_environment_id,source_thread_id,inject_to_delta,text,created_at)
            VALUES (?,?,'system','system',?,'private',?,?,1,?,?)`).run(
              "director:" + roomId + ":" + version,
              roomId,
              JSON.stringify([lead.handle]),
              env,
              previous,
              "Director 已交接。先读 t3_room_read(brief=true) 和白板，核对在途任务，勿重复派发。接管 " +
                ids.length +
                " 张卡 " +
                ids
                  .slice(0, 5)
                  .map((id) => "#" + id)
                  .join(" "),
              now,
            );
            db.exec("COMMIT");
          } catch (error) {
            db.exec("ROLLBACK");
            throw error;
          }
        } finally {
          if (path) db.exec("DETACH DATABASE board");
        }
      }),

    updateSeat: (input) =>
      runSync("updateSeat", () => {
        const existing = readSeat(input.roomId, input.seatId);
        if (!existing) {
          throw new ProjectRoomError({
            code: "not_found",
            message: `Seat ${input.seatId} not found in room ${input.roomId}.`,
          });
        }
        const sets: string[] = [];
        const params: (string | number | null)[] = [];
        let rosterChanged = false;
        if (input.handle !== undefined) {
          sets.push("handle = ?");
          params.push(input.handle);
          rosterChanged = true;
        }
        if (input.name !== undefined) {
          sets.push("name = ?");
          params.push(input.name);
          rosterChanged = true;
        }
        if (input.responsibility !== undefined) {
          sets.push("responsibility = ?");
          params.push(input.responsibility);
          rosterChanged = true;
        }
        if (input.writeScopePath !== undefined) {
          sets.push("write_scope_path = ?");
          params.push(input.writeScopePath);
        }
        if (input.letCook !== undefined) {
          sets.push("let_cook = ?");
          params.push(input.letCook ? 1 : 0);
        }
        if (input.contextPolicy !== undefined) {
          sets.push("context_policy_json = ?");
          params.push(input.contextPolicy === null ? null : JSON.stringify(input.contextPolicy));
        }
        if (input.handoffCard !== undefined) {
          sets.push("handoff_card_json = ?");
          params.push(input.handoffCard === null ? null : JSON.stringify(input.handoffCard));
        }
        if (sets.length === 0) return existing;
        db.exec("BEGIN");
        try {
          db.prepare(
            `UPDATE project_room_seats SET ${sets.join(", ")} WHERE room_id = ? AND seat_id = ?`,
          ).run(...params, input.roomId, input.seatId);
          if (rosterChanged) {
            bumpDirectoryVersion(input.roomId, input.now);
          } else {
            db.prepare("UPDATE project_rooms SET updated_at = ? WHERE id = ?").run(
              input.now,
              input.roomId,
            );
          }
          db.exec("COMMIT");
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
        return readSeat(input.roomId, input.seatId)!;
      }),

    removeSeat: (input) =>
      runSync("removeSeat", () => {
        const room = readRoom(input.roomId);
        if (!room) {
          throw new ProjectRoomError({
            code: "not_found",
            message: `Room ${input.roomId} not found.`,
          });
        }
        if (room.leadSeatId === input.seatId) {
          throw new ProjectRoomError({
            code: "policy_blocked",
            message: "Cannot remove the room lead seat. Archive the room instead.",
          });
        }
        db.exec("BEGIN");
        try {
          db.prepare("DELETE FROM project_room_seats WHERE room_id = ? AND seat_id = ?").run(
            input.roomId,
            input.seatId,
          );
          bumpDirectoryVersion(input.roomId, input.now);
          db.exec("COMMIT");
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      }),

    updateRoom: (input) =>
      runSync("updateRoom", () => {
        const existing = readRoom(input.roomId);
        if (!existing) {
          throw new ProjectRoomError({
            code: "not_found",
            message: `Room ${input.roomId} not found.`,
          });
        }
        const sets: string[] = ["updated_at = ?"];
        const params: (string | number | null)[] = [input.now];
        if (input.title !== undefined) {
          sets.push("title = ?");
          params.push(input.title);
        }
        if (input.whiteboard !== undefined) {
          sets.push("whiteboard = ?");
          params.push(input.whiteboard);
          sets.push("whiteboard_version = whiteboard_version + 1");
        }
        if (input.rules !== undefined) {
          sets.push("rules = ?");
          params.push(input.rules);
        }
        if (input.wakePolicy !== undefined) {
          sets.push("wake_policy = ?");
          params.push(input.wakePolicy);
        }
        if (input.hopBudgetPerHumanTurn !== undefined) {
          sets.push("hop_budget = ?");
          params.push(input.hopBudgetPerHumanTurn);
        }
        if (input.hopsUsedSinceHuman !== undefined) {
          sets.push("hops_used = ?");
          params.push(input.hopsUsedSinceHuman);
        }
        if (input.currentRound !== undefined) {
          sets.push("current_round = ?");
          params.push(input.currentRound);
        }
        if (input.lastBlockReason !== undefined) {
          sets.push("last_block_reason = ?");
          params.push(input.lastBlockReason);
        }
        if (input.contextPolicy !== undefined) {
          sets.push("context_policy_json = ?");
          params.push(input.contextPolicy === null ? null : JSON.stringify(input.contextPolicy));
        }
        if (input.pausedAt !== undefined) {
          sets.push("paused_at = ?");
          params.push(input.pausedAt);
        }
        if (input.pauseReason !== undefined) {
          sets.push("pause_reason = ?");
          params.push(input.pauseReason);
        }
        if (input.archivedAt !== undefined) {
          sets.push("archived_at = ?");
          params.push(input.archivedAt);
        }
        db.exec("BEGIN");
        try {
          if (input.archivedAt === null && existing.archivedAt !== null) {
            const conflicts = db
              .prepare(
                `WITH reservations AS (${threadReservations})
                 SELECT s.environment_id, s.thread_id, r.title FROM reservations mine
                 JOIN reservations s ON s.environment_id = mine.environment_id AND s.thread_id = mine.thread_id AND s.room_id != mine.room_id
                 JOIN project_rooms r ON r.id = s.room_id
                 WHERE mine.room_id = ? AND r.archived_at IS NULL
                 UNION ALL SELECT b.environment_id,b.thread_id,'linked room' FROM reservations mine
                 JOIN project_room_remote_bindings b ON b.environment_id=mine.environment_id AND b.thread_id=mine.thread_id
                 WHERE mine.room_id=? AND b.is_active=1
                 LIMIT 1`,
              )
              .get(input.roomId, input.roomId) as
              | {
                  readonly environment_id: string;
                  readonly thread_id: string;
                  readonly title: string;
                }
              | undefined;
            if (conflicts) {
              throw new ProjectRoomError({
                code: "conflict",
                message: `Cannot restore room: thread ${conflicts.environment_id}/${conflicts.thread_id} already belongs to active room "${conflicts.title}".`,
              });
            }
          }
          if (input.whiteboard !== undefined && input.expectedWhiteboardVersion !== undefined) {
            const currentVer = existing.whiteboardVersion ?? 1;
            if (currentVer !== input.expectedWhiteboardVersion) {
              throw new ProjectRoomError({
                code: "conflict",
                message: `Whiteboard version mismatch (expected v${input.expectedWhiteboardVersion}, current v${currentVer}). Refresh and retry.`,
              });
            }
          }
          const result =
            input.whiteboard !== undefined && input.expectedWhiteboardVersion !== undefined
              ? db
                  .prepare(
                    `UPDATE project_rooms SET ${sets.join(", ")} WHERE id = ? AND whiteboard_version = ?`,
                  )
                  .run(...params, input.roomId, input.expectedWhiteboardVersion)
              : db
                  .prepare(`UPDATE project_rooms SET ${sets.join(", ")} WHERE id = ?`)
                  .run(...params, input.roomId);
          if (
            input.whiteboard !== undefined &&
            input.expectedWhiteboardVersion !== undefined &&
            Number(result.changes) === 0
          ) {
            throw new ProjectRoomError({
              code: "conflict",
              message: "Whiteboard was modified concurrently. Refresh and retry.",
            });
          }
          if (input.archivedAt !== undefined) {
            db.prepare("UPDATE project_room_seats SET is_active_room = ? WHERE room_id = ?").run(
              input.archivedAt === null ? 1 : 0,
              input.roomId,
            );
          }
          db.exec("COMMIT");
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
        return readRoom(input.roomId)!;
      }),

    appendWhiteboardPin: (input) =>
      runSync("appendWhiteboardPin", () => {
        db.exec("BEGIN");
        try {
          const existing = readRoom(input.roomId);
          if (!existing) {
            throw new ProjectRoomError({
              code: "not_found",
              message: `Room ${input.roomId} not found.`,
            });
          }
          const separator = "\n\n---\n";
          const pinMarker = "[自动进度] ";
          const rawAddition = input.entryText.trim();
          const addition = rawAddition.startsWith(pinMarker)
            ? rawAddition
            : `${pinMarker}${rawAddition}`;
          const current = existing.whiteboard.trim();
          let nextBoard: string;
          if (!current) {
            if (addition.length > input.maxChars) {
              throw new ProjectRoomError({
                code: "invalid_input",
                message: `白板空间不足：单条进度超出 ${input.maxChars} 字符上限，已拒绝追加。`,
              });
            }
            nextBoard = addition;
          } else {
            const sections = current
              .split(separator)
              .map((s) => s.trim())
              .filter((s) => s.length > 0);
            const manualSections: string[] = [];
            const autoSections: string[] = [];
            for (const section of sections) {
              if (section.startsWith(pinMarker)) {
                autoSections.push(section);
              } else {
                manualSections.push(section);
              }
            }
            autoSections.push(addition);
            let combined = [...manualSections, ...autoSections].join(separator);
            while (combined.length > input.maxChars && autoSections.length > 1) {
              autoSections.shift();
              combined = [...manualSections, ...autoSections].join(separator);
            }
            if (combined.length > input.maxChars) {
              throw new ProjectRoomError({
                code: "invalid_input",
                message: `白板空间不足：保留人工正文后无法追加新进度（超过 ${input.maxChars} 字符上限），请先手动精简白板。`,
              });
            }
            nextBoard = combined;
          }
          db.prepare(
            `UPDATE project_rooms
             SET whiteboard = ?, whiteboard_version = whiteboard_version + 1, updated_at = ?
             WHERE id = ?`,
          ).run(nextBoard, input.now, input.roomId);
          const updated = readRoom(input.roomId)!;
          db.exec("COMMIT");
          return updated;
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      }),

    startNewScheduledRound: (input) =>
      runSync("startNewScheduledRound", () => {
        db.exec("BEGIN");
        try {
          const existing = readRoom(input.roomId);
          if (!existing) {
            throw new ProjectRoomError({
              code: "not_found",
              message: `Room ${input.roomId} not found.`,
            });
          }
          db.prepare(
            `UPDATE project_rooms
             SET hops_used = 0, current_round = current_round + 1, updated_at = ?
             WHERE id = ?`,
          ).run(input.now, input.roomId);
          const updated = readRoom(input.roomId)!;
          db.exec("COMMIT");
          return updated;
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      }),

    reserveScheduledRound: (input) =>
      runSync("reserveScheduledRound", () => {
        db.exec("BEGIN IMMEDIATE");
        try {
          const existing = readRoom(input.roomId);
          if (!existing) {
            throw new ProjectRoomError({
              code: "not_found",
              message: `Room ${input.roomId} not found.`,
            });
          }
          const sameTrigger = db
            .prepare(
              `SELECT round, status, run_id
               FROM project_room_scheduled_triggers
               WHERE room_id = ? AND command_id = ?`,
            )
            .get(input.roomId, input.commandId) as
            | { readonly round: number; readonly status: string; readonly run_id: string | null }
            | undefined;
          if (sameTrigger !== undefined) {
            if (sameTrigger.status === "triggered") {
              db.exec("COMMIT");
              return {
                status: "already_triggered" as const,
                round: sameTrigger.round,
                runId: sameTrigger.run_id ?? null,
              };
            }
            if (sameTrigger.status === "reserved") {
              db.exec("COMMIT");
              return {
                status: "already_reserved" as const,
                round: sameTrigger.round,
              };
            }
          }
          const activeReservation = db
            .prepare(
              `SELECT command_id
               FROM project_room_scheduled_triggers
               WHERE room_id = ? AND status = 'reserved' AND updated_at >= ?
               LIMIT 1`,
            )
            .get(input.roomId, input.staleBeforeIso) as { readonly command_id: string } | undefined;
          if (activeReservation !== undefined) {
            db.exec("COMMIT");
            return { status: "busy" as const };
          }
          db.prepare(
            `UPDATE project_rooms
             SET hops_used = 0, current_round = current_round + 1, updated_at = ?
             WHERE id = ?`,
          ).run(input.now, input.roomId);
          const updated = readRoom(input.roomId)!;
          const nextRound = updated.currentRound ?? 1;
          db.prepare(
            `INSERT INTO project_room_scheduled_triggers
               (room_id, command_id, round, status, run_id, created_at, updated_at)
             VALUES (?, ?, ?, 'reserved', NULL, ?, ?)
             ON CONFLICT(room_id, command_id)
             DO UPDATE SET round = excluded.round, status = 'reserved', run_id = NULL, updated_at = excluded.updated_at`,
          ).run(input.roomId, input.commandId, nextRound, input.now, input.now);
          db.exec("COMMIT");
          return { status: "reserved" as const, room: updated, round: nextRound };
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      }),

    finalizeScheduledRound: (input) =>
      runSync("finalizeScheduledRound", () => {
        db.prepare(
          `UPDATE project_room_scheduled_triggers
           SET status = 'triggered', run_id = ?, updated_at = ?
           WHERE room_id = ? AND command_id = ?`,
        ).run(input.runId, input.now, input.roomId, input.commandId);
      }),

    releaseScheduledRound: (input) =>
      runSync("releaseScheduledRound", () => {
        db.prepare(
          `UPDATE project_room_scheduled_triggers
           SET status = 'failed', updated_at = ?
           WHERE room_id = ? AND command_id = ? AND status = 'reserved'`,
        ).run(input.now, input.roomId, input.commandId);
      }),

    findEntryById: (roomId, entryId) =>
      runSync("findEntryById", () => {
        const row = db
          .prepare("SELECT * FROM project_room_entries WHERE room_id = ? AND id = ? LIMIT 1")
          .get(roomId, entryId) as EntryRow | undefined;
        return row ? mapEntry(row) : null;
      }),

    appendEntry: Effect.fn("RoomStore.appendEntry")(function* (input) {
      const id = (input.id ?? `rent_${yield* resolveUuid()}`) as RoomEntryId;
      const injectFlag =
        input.injectToDelta ?? (input.kind !== "system" && input.kind !== "owner_message");
      return yield* runSync("appendEntry", () =>
        transaction(() => {
          const row = db
            .prepare(
              `INSERT INTO project_room_entries (
                id, room_id, kind, from_seat_id, from_handle, to_handles_json,
                woken_handles_json, proposed_wake_handles_json, visibility,
                source_environment_id, source_thread_id, source_run_id, run_status, inject_to_delta,
                artifact_refs_json, client_request_id, request_digest, text, created_at,queued_handles_json
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              RETURNING *`,
            )
            .get(
              id,
              input.roomId,
              input.kind,
              input.fromSeatId ?? null,
              input.fromHandle,
              JSON.stringify(input.toHandles),
              JSON.stringify(input.wokenHandles),
              JSON.stringify(input.proposedWakeHandles ?? []),
              input.visibility,
              input.sourceEnvironmentId ?? null,
              input.sourceThreadId ?? null,
              input.sourceRunId ?? null,
              input.runStatus ?? null,
              injectFlag ? 1 : 0,
              input.artifactRefs && input.artifactRefs.length > 0
                ? JSON.stringify(input.artifactRefs)
                : null,
              input.clientRequestId ?? null,
              input.requestDigest ?? null,
              input.text,
              input.now,
              JSON.stringify(input.deliveries?.map((d) => d.handle) ?? []),
            ) as unknown as EntryRow;
          for (const delivery of input.deliveries ?? []) {
            const payload: StoredDelivery = { ...delivery, roomId: input.roomId, entryId: id };
            db.prepare(
              "INSERT INTO project_room_deliveries(room_id,delivery_key,entry_id,seat_id,wait_json) VALUES(?,?,?,?,?)",
            ).run(input.roomId, delivery.commandId, id, delivery.seatId, JSON.stringify(payload));
          }
          db.prepare(
            input.deliveries
              ? "UPDATE project_rooms SET updated_at=?,hops_used=0 WHERE id=?"
              : "UPDATE project_rooms SET updated_at = ? WHERE id = ?",
          ).run(input.now, input.roomId);
          return mapEntry(row);
        }),
      );
    }),

    appendEntryIfAbsent: (input) => {
      const injectFlag =
        input.injectToDelta ?? (input.kind !== "system" && input.kind !== "owner_message");
      return runSync("appendEntryIfAbsent", () => {
        const row = db
          .prepare(
            `INSERT OR IGNORE INTO project_room_entries (
                id, room_id, kind, from_seat_id, from_handle, to_handles_json,
                woken_handles_json, proposed_wake_handles_json, visibility,
                source_environment_id, source_thread_id, source_run_id, run_status, inject_to_delta,
                artifact_refs_json, client_request_id, text, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              RETURNING *`,
          )
          .get(
            input.id,
            input.roomId,
            input.kind,
            input.fromSeatId ?? null,
            input.fromHandle,
            JSON.stringify(input.toHandles),
            JSON.stringify(input.wokenHandles),
            JSON.stringify(input.proposedWakeHandles ?? []),
            input.visibility,
            input.sourceEnvironmentId ?? null,
            input.sourceThreadId ?? null,
            input.sourceRunId ?? null,
            input.runStatus ?? null,
            injectFlag ? 1 : 0,
            input.artifactRefs && input.artifactRefs.length > 0
              ? JSON.stringify(input.artifactRefs)
              : null,
            input.clientRequestId ?? null,
            input.text,
            input.now,
          ) as unknown as EntryRow | undefined;
        if (!row) return null;
        db.prepare("UPDATE project_rooms SET updated_at = ? WHERE id = ?").run(
          input.now,
          input.roomId,
        );
        return mapEntry(row);
      });
    },

    listDeliveries: (seatId) =>
      runSync(
        "listDeliveries",
        () =>
          db
            .prepare(
              "SELECT room_id AS roomId,delivery_key AS key,entry_id AS entryId,seat_id AS seatId,wait_json AS payload,dispatched,attempts,retry_at AS retryAt,first_dispatch_ms AS firstDispatch FROM project_room_deliveries WHERE ? IS NULL OR seat_id=? ORDER BY rowid",
            )
            .all(seatId ?? null, seatId ?? null) as unknown as DeliveryRow[],
      ),
    cancelQueuedDeliveries: (roomId) =>
      runSync("cancelQueuedDeliveries", () =>
        db
          .prepare(`UPDATE project_room_deliveries SET wait_json=json_set(wait_json,'$.cancelled',json('true')),retry_at=0
          WHERE room_id=? AND dispatched=0 AND json_extract(wait_json,'$.cancelled') IS NOT 1 RETURNING seat_id`)
          .all(roomId)
          .map((row) => row.seat_id as RoomSeatId),
      ),
    markDispatch: (row, now) =>
      runSync("markDispatch", () => {
        if (
          !db
            .prepare(
              "UPDATE project_room_deliveries SET dispatched=1,first_dispatch_ms=COALESCE(first_dispatch_ms,?) WHERE room_id=? AND delivery_key=? AND json_extract(wait_json,'$.cancelled') IS NOT 1",
            )
            .run(now, row.roomId, row.key).changes
        )
          throw new Error("Delivery no longer exists");
      }),
    deferDelivery: (row, retryAt, diagnostic) =>
      runSync("deferDelivery", () => {
        db.prepare(
          "UPDATE project_room_deliveries SET attempts=attempts+1,retry_at=?,diagnostic=? WHERE room_id=? AND delivery_key=?",
        ).run(retryAt, diagnostic.slice(0, 512), row.roomId, row.key);
      }),
    settleDelivery: (record, wait, runId, failure, attachmentFailure) =>
      runSync("settleDelivery", () =>
        transaction(() => {
          const row = db
            .prepare("SELECT * FROM project_room_entries WHERE id=? AND room_id=?")
            .get(wait.entryId, wait.roomId) as EntryRow | undefined;
          if (!row) throw new Error("Missing room delivery entry");
          const entry = mapEntry(row);
          const queued = entry.queuedHandles?.filter((h) => h !== wait.handle) ?? [];
          const unconfirmed = [
            ...(entry.unconfirmedHandles ?? []),
            ...(failure === undefined ? [wait.handle] : []),
          ];
          const failures = [
            ...(entry.failures ?? []),
            ...(failure
              ? [
                  {
                    handle: wait.handle,
                    message: failure,
                    attachmentFailure,
                    names: wait.attachments.map((a) => a.name),
                  },
                ]
              : []),
          ];
          const woken =
            failure !== null ? entry.wokenHandles : [...entry.wokenHandles, wait.handle];
          db.prepare(
            "UPDATE project_room_entries SET unconfirmed_handles_json=?,queued_handles_json=?,woken_handles_json=?,delivery_failures_json=?,source_run_id=CASE WHEN source_thread_id IS NOT NULL THEN ? ELSE source_run_id END,artifact_refs_json=CASE WHEN ? THEN NULL ELSE artifact_refs_json END WHERE id=?",
          ).run(
            JSON.stringify(unconfirmed),
            JSON.stringify(queued),
            JSON.stringify(woken),
            JSON.stringify(failures),
            runId,
            Number(Boolean(failure && entry.sourceThreadId)),
            entry.id,
          );
          db.prepare("DELETE FROM project_room_deliveries WHERE room_id=? AND delivery_key=?").run(
            record.roomId,
            record.key,
          );
          const receiptKey = entry.sourceThreadId
            ? `direct:${record.roomId.length}:${record.roomId}:${wait.commandId}`
            : wait.commandId;
          db.prepare("DELETE FROM room_owner_receipts WHERE request_key=?").run(receiptKey);
          if (!failure || !entry.sourceThreadId || !wait.attachments.length) return [];
          const referenced = db.prepare(
            "SELECT 1 FROM project_room_entries WHERE instr(artifact_refs_json,?)>0 LIMIT 1",
          );
          return wait.attachments.filter((a) => !referenced.get(a.id));
        }),
      ),
    findEntryByClientRequestId: (roomId, clientRequestId) =>
      runSync("findEntryByClientRequestId", () => {
        const row = db
          .prepare(
            "SELECT * FROM project_room_entries WHERE room_id = ? AND client_request_id = ? LIMIT 1",
          )
          .get(roomId, clientRequestId) as EntryRow | undefined;
        return row ? { ...mapEntry(row), requestDigest: row.request_digest } : null;
      }),

    appendTurnSummaryOnce: Effect.fn("RoomStore.appendTurnSummaryOnce")(function* (input) {
      const id = (input.id ?? `rent_${yield* resolveUuid()}`) as RoomEntryId;
      return yield* runSync("appendTurnSummaryOnce", () => {
        const row = db
          .prepare(
            `INSERT OR IGNORE INTO project_room_entries (
                id, room_id, kind, from_seat_id, from_handle, to_handles_json,
                woken_handles_json, proposed_wake_handles_json, visibility,
                source_environment_id, source_thread_id, source_run_id, run_status, text, created_at
              ) VALUES (?, ?, 'turn_summary', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              RETURNING *`,
          )
          .get(
            id,
            input.roomId,
            input.fromSeatId ?? null,
            input.fromHandle,
            JSON.stringify(input.toHandles),
            JSON.stringify(input.wokenHandles),
            JSON.stringify(input.proposedWakeHandles ?? []),
            input.visibility,
            input.sourceEnvironmentId ?? null,
            input.sourceThreadId,
            input.sourceRunId,
            input.runStatus,
            input.text,
            input.now,
          ) as unknown as EntryRow | undefined;
        if (!row) return null;
        db.prepare("UPDATE project_rooms SET updated_at = ? WHERE id = ?").run(
          input.now,
          input.roomId,
        );
        return mapEntry(row);
      });
    }),

    updateEntryWokenHandles: (input) =>
      runSync("updateEntryWokenHandles", () => {
        const sets = ["woken_handles_json = ?"];
        const params: string[] = [JSON.stringify(input.wokenHandles)];
        if (input.proposedWakeHandles !== undefined) {
          sets.push("proposed_wake_handles_json = ?");
          params.push(JSON.stringify(input.proposedWakeHandles));
        }
        if (input.kind !== undefined) {
          sets.push("kind = ?");
          params.push(input.kind);
        }
        const row = db
          .prepare(`UPDATE project_room_entries SET ${sets.join(", ")} WHERE id = ? RETURNING *`)
          .get(...params, input.entryId) as unknown as EntryRow | undefined;
        return row ? mapEntry(row) : null;
      }),

    listEntries: (input) =>
      runSync("listEntries", () => {
        const fromSeatClause = input.fromSeatId !== undefined ? "AND from_seat_id = ?" : "";
        const beforeClause = input.beforeSeq === undefined ? "" : "AND seq < ?";
        const params: (string | number)[] = [input.roomId, input.afterSeq ?? 0];
        if (input.beforeSeq !== undefined) params.push(input.beforeSeq);
        if (input.fromSeatId !== undefined) {
          params.push(input.fromSeatId);
        }
        params.push(input.limit ?? 100);
        if (input.latest === true || input.beforeSeq !== undefined) {
          const rows = db
            .prepare(
              `SELECT * FROM project_room_entries WHERE room_id = ? AND seq > ? ${beforeClause} ${fromSeatClause} ORDER BY seq DESC LIMIT ?`,
            )
            .all(...params) as unknown as EntryRow[];
          return rows.reverse().map(mapEntry);
        }
        const rows = db
          .prepare(
            `SELECT * FROM project_room_entries WHERE room_id = ? AND seq > ? ${fromSeatClause} ORDER BY seq ASC LIMIT ?`,
          )
          .all(...params) as unknown as EntryRow[];
        return rows.map(mapEntry);
      }),

    getUnreadWindowForSeat: (input) =>
      runSync("getUnreadWindowForSeat", () => {
        const rows = db
          .prepare(
            "SELECT * FROM project_room_entries WHERE room_id = ? AND seq > ? AND seq <= ? ORDER BY seq DESC",
          )
          .iterate(
            input.roomId,
            input.seat.lastSeenSeq,
            input.throughSeq ?? Number.MAX_SAFE_INTEGER,
          ) as unknown as Iterable<EntryRow>;
        const handleLower = input.seat.handle.toLowerCase();
        const picked: EntryRow[] = [];
        let totalVisibleCount = 0;
        for (const row of rows) {
          if (row.from_seat_id === input.seat.seatId) continue;
          const inject =
            row.inject_to_delta === null || row.inject_to_delta === undefined
              ? row.kind !== "system" && row.kind !== "owner_message"
              : row.inject_to_delta !== 0;
          if (!inject) continue;
          // Filter before the five-entry window. A later burst of chatter must not
          // displace an earlier assignment or consume the worker's prompt budget.
          if (
            input.directedOnly &&
            !parseStringArray(row.to_handles_json).some((h) => h.toLowerCase() === handleLower)
          )
            continue;
          const visible =
            row.visibility === "room" ||
            row.from_handle.toLowerCase() === handleLower ||
            parseStringArray(row.to_handles_json).some((h) => h.toLowerCase() === handleLower);
          if (!visible) continue;
          totalVisibleCount += 1;
          if (picked.length < input.limit) {
            picked.push(row);
          }
        }
        return {
          entries: picked.reverse().map(mapEntry),
          totalVisibleCount,
        };
      }),

    getLatestSeq: (roomId) =>
      runSync("getLatestSeq", () => {
        const row = db
          .prepare(
            "SELECT COALESCE(MAX(seq), 0) AS latest FROM project_room_entries WHERE room_id = ?",
          )
          .get(roomId) as { readonly latest: number };
        return row.latest;
      }),

    getObserverSequence: () =>
      runSync("getObserverSequence", () => {
        const row = db
          .prepare("SELECT last_event_sequence FROM room_observer_state WHERE id = 1")
          .get() as { readonly last_event_sequence: number } | undefined;
        return row?.last_event_sequence ?? 0;
      }),

    setObserverSequence: (sequence) =>
      runSync("setObserverSequence", () => {
        db.prepare(
          "UPDATE room_observer_state SET last_event_sequence = MAX(last_event_sequence, ?) WHERE id = 1",
        ).run(sequence);
      }),

    countUnreadForSeat: (input) =>
      runSync("countUnreadForSeat", () => {
        const rows = db
          .prepare(
            "SELECT from_seat_id, from_handle, to_handles_json, visibility FROM project_room_entries WHERE room_id = ? AND seq > ? AND id NOT GLOB 'room-milestone:*'",
          )
          .all(input.roomId, input.seat.lastSeenSeq) as unknown as Array<{
          readonly from_seat_id: string | null;
          readonly from_handle: string;
          readonly to_handles_json: string;
          readonly visibility: string;
        }>;
        const handleLower = input.seat.handle.toLowerCase();
        let count = 0;
        for (const row of rows) {
          if (row.from_seat_id === input.seat.seatId) continue;
          if (row.visibility === "room") {
            count += 1;
            continue;
          }
          const toHandles = parseStringArray(row.to_handles_json);
          if (
            row.from_handle.toLowerCase() === handleLower ||
            toHandles.some((h) => h.toLowerCase() === handleLower)
          ) {
            count += 1;
          }
        }
        return count;
      }),

    ownerUnreadWindow: (input) =>
      runSync("ownerUnreadWindow", () => {
        // Match projectRoomTimeline even when the explicit post is behind the read cursor.
        const row = db
          .prepare(`SELECT COUNT(*) AS cnt, MIN(e.seq) AS first_seq FROM project_room_entries AS e
             WHERE e.room_id = ? AND e.seq > ?
               AND e.kind NOT IN ('owner_message','system','watermark')
               AND lower(e.from_handle) <> 'owner'
               AND (trim(e.text, char(9,10,11,12,13,32)) <> '' OR json_array_length(e.artifact_refs_json) > 0)
               AND (e.kind <> 'turn_summary' OR e.source_run_id IS NULL OR NOT EXISTS (
                 SELECT 1 FROM project_room_entries AS post
                 WHERE post.room_id = e.room_id AND post.source_run_id = e.source_run_id
                   AND post.source_thread_id IS e.source_thread_id
                   AND (post.source_environment_id IS NULL OR e.source_environment_id IS NULL
                     OR post.source_environment_id = e.source_environment_id)
                   AND post.kind IN ('agent_post','lead_feed') AND lower(post.from_handle) <> 'owner'
                   AND coalesce(post.from_seat_id, lower(post.from_handle)) =
                       coalesce(e.from_seat_id, lower(e.from_handle))
               ))`)
          .get(input.roomId, input.ownerLastReadSeq) as {
          readonly cnt: number;
          readonly first_seq: number | null;
        };
        return {
          ownerUnreadCount: row.cnt,
          ...(row.first_seq === null ? {} : { ownerFirstUnreadSeq: row.first_seq }),
        };
      }),

    markOwnerRead: (input) =>
      runSync("markOwnerRead", () => {
        const existing = readRoom(input.roomId);
        if (!existing) {
          throw new ProjectRoomError({
            code: "not_found",
            message: `Room ${input.roomId} not found.`,
          });
        }
        db.prepare(
          "UPDATE project_rooms SET owner_last_read_seq = MAX(owner_last_read_seq, ?), updated_at = ? WHERE id = ?",
        ).run(input.seq, input.now, input.roomId);
        return readRoom(input.roomId)!;
      }),

    advanceSeatCursor: (input) =>
      runSync("advanceSeatCursor", () => {
        if (input.directoryVersionSeen !== undefined) {
          db.prepare(
            `UPDATE project_room_seats
             SET last_seen_seq = MAX(last_seen_seq, ?),
                 directory_version_seen = MAX(directory_version_seen, ?)
             WHERE room_id = ? AND seat_id = ?`,
          ).run(input.seq, input.directoryVersionSeen, input.roomId, input.seatId);
        } else {
          db.prepare(
            "UPDATE project_room_seats SET last_seen_seq = MAX(last_seen_seq, ?) WHERE room_id = ? AND seat_id = ?",
          ).run(input.seq, input.roomId, input.seatId);
        }
      }),

    getLatestTurnSummaryBySeat: (roomId) =>
      runSync("getLatestTurnSummaryBySeat", () => {
        const rows = db
          .prepare(
            `SELECT e.* FROM project_room_entries e
             JOIN (
               SELECT source_thread_id, MAX(seq) AS max_seq
               FROM project_room_entries
               WHERE room_id = ? AND kind = 'turn_summary' AND source_thread_id IS NOT NULL
               GROUP BY source_thread_id
             ) latest ON e.seq = latest.max_seq`,
          )
          .all(roomId) as unknown as EntryRow[];
        const map = new Map<ThreadId, ProjectRoomEntry>();
        for (const row of rows) {
          if (row.source_thread_id !== null) {
            map.set(row.source_thread_id as ThreadId, mapEntry(row));
          }
        }
        return map;
      }),

    incrementHopsUsed: (input) =>
      runSync("incrementHopsUsed", () => {
        const existing = readRoom(input.roomId);
        if (!existing) {
          throw new ProjectRoomError({
            code: "not_found",
            message: `Room ${input.roomId} not found.`,
          });
        }
        db.prepare(
          "UPDATE project_rooms SET hops_used = hops_used + ?, updated_at = ? WHERE id = ?",
        ).run(input.delta, input.now, input.roomId);
        return readRoom(input.roomId)!;
      }),

    reserveHopBudget: (input) =>
      runSync("reserveHopBudget", () => {
        if (input.count <= 0) return true;
        const result = db
          .prepare(
            "UPDATE project_rooms SET hops_used = hops_used + ?, updated_at = ? WHERE id = ? AND hops_used + ? <= hop_budget",
          )
          .run(input.count, input.now, input.roomId, input.count);
        return Number(result.changes) > 0;
      }),

    releaseHopBudget: (input) =>
      runSync("releaseHopBudget", () => {
        if (input.count <= 0) return;
        db.prepare(
          "UPDATE project_rooms SET hops_used = MAX(0, hops_used - ?), updated_at = ? WHERE id = ?",
        ).run(input.count, input.now, input.roomId);
      }),

    recordWatermarkAlertOnce: (input) =>
      Effect.flatMap(resolveUuid(), (rawId) =>
        runSync("recordWatermarkAlertOnce", () => {
          db.exec("BEGIN");
          try {
            const seat = readSeat(input.roomId, input.seatId);
            if (seat === null) {
              db.exec("COMMIT");
              return null;
            }
            const currentGen = seat.contextGeneration ?? 1;
            if (currentGen !== input.generation) {
              db.exec("COMMIT");
              return null;
            }
            const warnedGen = seat.watermarkWarnedGen ?? 0;
            const urgentGen = seat.watermarkUrgentGen ?? 0;
            if (input.level === "warn" && warnedGen >= input.generation) {
              db.exec("COMMIT");
              return null;
            }
            if (input.level === "urgent" && urgentGen >= input.generation) {
              db.exec("COMMIT");
              return null;
            }
            const column =
              input.level === "urgent" ? "watermark_urgent_gen" : "watermark_warned_gen";
            db.prepare(
              `UPDATE project_room_seats SET ${column} = ? WHERE room_id = ? AND seat_id = ?`,
            ).run(input.generation, input.roomId, input.seatId);
            const entryId = `entry_${rawId}` as RoomEntryId;
            const result = db
              .prepare(
                `INSERT INTO project_room_entries (
                  id, room_id, kind, from_seat_id, from_handle,
                  to_handles_json, woken_handles_json, proposed_wake_handles_json,
                  proposal_approved_at, visibility, source_thread_id, source_run_id,
                  run_status, text, created_at
                ) VALUES (?, ?, 'watermark', ?, ?, '[]', '[]', '[]', NULL, 'room', ?, NULL, NULL, ?, ?)`,
              )
              .run(
                entryId,
                input.roomId,
                seat.seatId,
                seat.handle,
                seat.threadId,
                input.text,
                input.now,
              );
            const seq = Number(result.lastInsertRowid);
            db.prepare("UPDATE project_rooms SET updated_at = ? WHERE id = ?").run(
              input.now,
              input.roomId,
            );
            const row = db
              .prepare("SELECT * FROM project_room_entries WHERE seq = ?")
              .get(seq) as unknown as EntryRow;
            db.exec("COMMIT");
            return mapEntry(row);
          } catch (error) {
            db.exec("ROLLBACK");
            throw error;
          }
        }),
      ),

    setSeatRemoteSyncCursor: (input) =>
      runSync("setSeatRemoteSyncCursor", () => {
        db.prepare(
          `UPDATE project_room_seats
           SET remote_last_synced_run_at = CASE
             WHEN remote_last_synced_run_at IS NULL OR remote_last_synced_run_at < ? THEN ?
             ELSE remote_last_synced_run_at
           END
           WHERE room_id = ? AND seat_id = ?`,
        ).run(input.syncedAt, input.syncedAt, input.roomId, input.seatId);
      }),

    computeSafeCursorSeq: (input) =>
      runSync("computeSafeCursorSeq", () => {
        const delivered = new Set(input.deliveredSeqs);
        const handleLower = input.seat.handle.toLowerCase();
        const rows = db
          .prepare(
            `SELECT * FROM project_room_entries
             WHERE room_id = ? AND seq > ? AND seq <= ? AND kind != 'watermark' AND id NOT GLOB 'room-milestone:*'
             ORDER BY seq ASC`,
          )
          .all(input.roomId, input.seat.lastSeenSeq, input.upToSeq) as unknown as EntryRow[];
        let safeSeq = input.seat.lastSeenSeq;
        for (const row of rows) {
          const toHandles = parseStringArray(row.to_handles_json);
          const visible =
            row.visibility === "room" ||
            row.from_seat_id === input.seat.seatId ||
            row.from_handle.toLowerCase() === handleLower ||
            toHandles.some((h) => h.toLowerCase() === handleLower);
          if (!visible) {
            safeSeq = row.seq;
            continue;
          }
          if (delivered.has(row.seq)) {
            safeSeq = row.seq;
            continue;
          }
          // Stop before the first unread visible entry that was NOT included in the handoff capsule.
          break;
        }
        return safeSeq;
      }),

    listSeatsWithHandoffInFlight: () =>
      runSync("listSeatsWithHandoffInFlight", () => {
        const rows = db
          .prepare(
            `SELECT s.* FROM project_room_seats s
             JOIN project_rooms r ON r.id = s.room_id
             WHERE s.handoff_in_flight_gen IS NOT NULL AND r.archived_at IS NULL
             ORDER BY r.updated_at DESC, s.created_at ASC`,
          )
          .all() as unknown as SeatRow[];
        const results: Array<{ readonly room: ProjectRoom; readonly seat: ProjectRoomSeat }> = [];
        for (const row of rows) {
          const room = readRoom(row.room_id as RoomId);
          if (room) results.push({ room, seat: mapSeat(row) });
        }
        return results;
      }),

    saveSeatHandoffCard: (input) =>
      runSync("saveSeatHandoffCard", () => {
        db.prepare(
          `UPDATE project_room_seats
           SET handoff_card_json = ?
           WHERE room_id = ? AND seat_id = ?`,
        ).run(JSON.stringify(input.card), input.roomId, input.seatId);
        const updated = readSeat(input.roomId, input.seatId);
        if (updated === null) {
          throw new ProjectRoomError({
            code: "not_found",
            message: `Seat ${input.seatId} not found in room ${input.roomId}.`,
          });
        }
        return updated;
      }),

    setSeatPendingHandoff: (input) =>
      runSync("setSeatPendingHandoff", () => {
        const sets: string[] = [
          "pending_handoff_mode = ?",
          "pending_handoff_note = ?",
          "pending_handoff_is_auto = ?",
          "pending_handoff_rotation_reason = ?",
        ];
        const params: (string | number | null)[] = [
          input.mode,
          input.mode === null ? null : (input.note ?? null),
          input.mode === null ? 0 : input.isAuto === true ? 1 : 0,
          input.mode === null ? null : (input.rotationReason ?? null),
        ];
        if (input.mode === null) {
          sets.push(
            "pending_handoff_card_json = NULL",
            "pending_handoff_artifact_refs_json = NULL",
          );
        } else {
          if (input.handoffCard !== undefined) {
            sets.push("pending_handoff_card_json = ?");
            params.push(input.handoffCard === null ? null : JSON.stringify(input.handoffCard));
          }
          if (input.artifactRefs !== undefined) {
            sets.push("pending_handoff_artifact_refs_json = ?");
            params.push(input.artifactRefs === null ? null : JSON.stringify(input.artifactRefs));
          }
        }
        db.prepare(
          `UPDATE project_room_seats SET ${sets.join(", ")} WHERE room_id = ? AND seat_id = ?`,
        ).run(...params, input.roomId, input.seatId);
      }),

    deferSeatHandoff: (input) =>
      runSync("deferSeatHandoff", () => {
        db.exec("BEGIN");
        try {
          const seat = readSeat(input.roomId, input.seatId);
          if (seat === null) {
            throw new ProjectRoomError({
              code: "not_found",
              message: `Seat ${input.seatId} not found in room ${input.roomId}.`,
            });
          }
          if (seat.handoffInFlightGen != null) {
            throw new ProjectRoomError({
              code: "conflict",
              message: `Seat @${seat.handle} already has a handoff in flight (${seat.handoffClientRequestId ?? "pending"}).`,
            });
          }
          const sets: string[] = [
            "pending_handoff_mode = ?",
            "pending_handoff_note = ?",
            "pending_handoff_is_auto = ?",
            "pending_handoff_rotation_reason = ?",
            "pending_handoff_card_json = ?",
            "pending_handoff_artifact_refs_json = ?",
          ];
          const params: (string | number | null)[] = [
            input.mode,
            input.note ?? null,
            input.isAuto === true ? 1 : 0,
            input.rotationReason ?? null,
            input.pendingCardInput == null ? null : JSON.stringify(input.pendingCardInput),
            input.artifactRefs == null ? null : JSON.stringify(input.artifactRefs),
          ];
          if (input.handoffCard !== undefined) {
            sets.push("handoff_card_json = ?");
            params.push(input.handoffCard === null ? null : JSON.stringify(input.handoffCard));
          }
          db.prepare(
            `UPDATE project_room_seats SET ${sets.join(", ")} WHERE room_id = ? AND seat_id = ?`,
          ).run(...params, input.roomId, input.seatId);
          const updated = readSeat(input.roomId, input.seatId)!;
          db.exec("COMMIT");
          return updated;
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      }),

    setSeatSuppressNextDelta: (input) =>
      runSync("setSeatSuppressNextDelta", () => {
        db.prepare(
          `UPDATE project_room_seats SET suppress_next_delta = ? WHERE room_id = ? AND seat_id = ?`,
        ).run(input.suppress ? 1 : 0, input.roomId, input.seatId);
      }),

    clearSeatSuppressNextDelta: (input) =>
      runSync("clearSeatSuppressNextDelta", () => {
        db.prepare(
          `UPDATE project_room_seats SET suppress_next_delta = 0 WHERE room_id = ? AND seat_id = ?`,
        ).run(input.roomId, input.seatId);
      }),

    registerCleanMessage: (input) =>
      runSync("registerCleanMessage", () => {
        db.prepare(
          `INSERT INTO project_room_clean_messages (room_id, seat_id, message_id, run_id, created_at)
           VALUES (?, ?, ?, NULL, ?)
           ON CONFLICT(seat_id, message_id) DO NOTHING`,
        ).run(input.roomId, input.seatId, input.messageId, input.now);
      }),

    bindCleanMessageRun: (input) =>
      runSync("bindCleanMessageRun", () => {
        db.prepare(
          `UPDATE project_room_clean_messages
           SET run_id = ?
           WHERE seat_id = ? AND message_id = ?`,
        ).run(input.runId, input.seatId, input.messageId);
      }),

    shouldSuppressDeltaForTurn: (input) =>
      runSync("shouldSuppressDeltaForTurn", () => {
        if (input.messageId !== undefined) {
          const byMsg = db
            .prepare(
              `SELECT 1 FROM project_room_clean_messages
               WHERE room_id = ? AND seat_id = ? AND message_id = ?
               LIMIT 1`,
            )
            .get(input.roomId, input.seatId, input.messageId);
          if (byMsg !== undefined) return true;
        }
        if (input.runId !== undefined) {
          const byRun = db
            .prepare(
              `SELECT 1 FROM project_room_clean_messages
               WHERE room_id = ? AND seat_id = ? AND run_id = ?
               LIMIT 1`,
            )
            .get(input.roomId, input.seatId, input.runId);
          if (byRun !== undefined) return true;
        }
        return false;
      }),

    clearCleanMessage: (input) =>
      runSync("clearCleanMessage", () => {
        if (input.messageId !== undefined && input.runId !== undefined) {
          db.prepare(
            `DELETE FROM project_room_clean_messages
             WHERE seat_id = ? AND (message_id = ? OR run_id = ?)`,
          ).run(input.seatId, input.messageId, input.runId);
        } else if (input.messageId !== undefined) {
          db.prepare(
            `DELETE FROM project_room_clean_messages WHERE seat_id = ? AND message_id = ?`,
          ).run(input.seatId, input.messageId);
        } else if (input.runId !== undefined) {
          db.prepare(
            `DELETE FROM project_room_clean_messages WHERE seat_id = ? AND run_id = ?`,
          ).run(input.seatId, input.runId);
        }
      }),

    touchSeatLastActive: (input) =>
      runSync("touchSeatLastActive", () => {
        db.prepare(
          `UPDATE project_room_seats
           SET last_active_at = CASE
             WHEN last_active_at IS NULL OR last_active_at < ? THEN ?
             ELSE last_active_at
           END
           WHERE room_id = ? AND seat_id = ?`,
        ).run(input.at, input.at, input.roomId, input.seatId);
      }),

    reserveSeatHandoff: (input) =>
      runSync("reserveSeatHandoff", () => {
        db.exec("BEGIN");
        try {
          const seat = readSeat(input.roomId, input.seatId);
          if (seat === null) {
            throw new ProjectRoomError({
              code: "not_found",
              message: `Seat ${input.seatId} not found in room ${input.roomId}.`,
            });
          }
          const currentGen = seat.contextGeneration ?? 1;
          if (currentGen !== input.expectedGeneration) {
            throw new ProjectRoomError({
              code: "conflict",
              message: `Seat @${seat.handle} context generation changed (${currentGen} != ${input.expectedGeneration}).`,
            });
          }
          if (seat.handoffInFlightGen != null) {
            throw new ProjectRoomError({
              code: "conflict",
              message: `Seat @${seat.handle} already has a handoff in flight (${seat.handoffClientRequestId ?? "pending"}).`,
            });
          }
          const sets: string[] = [
            "handoff_in_flight_gen = ?",
            "handoff_client_request_id = ?",
            "handoff_attempt_id = ?",
            "handoff_run_id = NULL",
            "handoff_pending_seq = ?",
          ];
          const params: (string | number | null)[] = [
            input.expectedGeneration,
            input.clientRequestId,
            input.attemptId ?? null,
            input.pendingSeq ?? null,
          ];
          if (input.handoffCard !== undefined) {
            sets.push("handoff_card_json = ?");
            params.push(input.handoffCard === null ? null : JSON.stringify(input.handoffCard));
          }
          if (input.pendingMode !== undefined) {
            sets.push("pending_handoff_mode = ?");
            params.push(input.pendingMode);
          }
          if (input.pendingNote !== undefined) {
            sets.push("pending_handoff_note = ?");
            params.push(input.pendingNote);
          }
          if (input.pendingCardInput !== undefined) {
            sets.push("pending_handoff_card_json = ?");
            params.push(
              input.pendingCardInput === null ? null : JSON.stringify(input.pendingCardInput),
            );
          }
          if (input.pendingArtifactRefs !== undefined) {
            sets.push("pending_handoff_artifact_refs_json = ?");
            params.push(
              input.pendingArtifactRefs === null ? null : JSON.stringify(input.pendingArtifactRefs),
            );
          }
          db.prepare(
            `UPDATE project_room_seats SET ${sets.join(", ")} WHERE room_id = ? AND seat_id = ?`,
          ).run(...params, input.roomId, input.seatId);
          const updated = readSeat(input.roomId, input.seatId)!;
          db.exec("COMMIT");
          return updated;
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      }),

    markSeatHandoffQueued: (input) =>
      runSync("markSeatHandoffQueued", () => {
        const clauses = ["room_id = ?", "seat_id = ?", "handoff_client_request_id = ?"];
        const whereParams: (string | null)[] = [input.roomId, input.seatId, input.clientRequestId];
        if (input.attemptId !== undefined) {
          clauses.push("(handoff_attempt_id IS NULL OR handoff_attempt_id = ?)");
          whereParams.push(input.attemptId);
        }
        if (input.pendingSeq !== undefined) {
          db.prepare(
            `UPDATE project_room_seats
             SET handoff_run_id = ?, handoff_pending_seq = ?
             WHERE ${clauses.join(" AND ")}`,
          ).run(input.runId, input.pendingSeq, ...whereParams);
        } else {
          db.prepare(
            `UPDATE project_room_seats
             SET handoff_run_id = ?
             WHERE ${clauses.join(" AND ")}`,
          ).run(input.runId, ...whereParams);
        }
        const updated = readSeat(input.roomId, input.seatId);
        if (updated === null) {
          throw new ProjectRoomError({
            code: "not_found",
            message: `Seat ${input.seatId} not found in room ${input.roomId}.`,
          });
        }
        return updated;
      }),

    releaseSeatHandoff: (input) =>
      runSync("releaseSeatHandoff", () => {
        const sets = [
          "handoff_in_flight_gen = NULL",
          "handoff_client_request_id = NULL",
          "handoff_attempt_id = NULL",
          "handoff_run_id = NULL",
          "handoff_pending_seq = NULL",
        ];
        if (input.clearPending === true) {
          sets.push(
            "pending_handoff_mode = NULL",
            "pending_handoff_note = NULL",
            "pending_handoff_is_auto = 0",
            "pending_handoff_rotation_reason = NULL",
            "pending_handoff_card_json = NULL",
            "pending_handoff_artifact_refs_json = NULL",
          );
        }
        const clauses = ["room_id = ?", "seat_id = ?", "handoff_client_request_id = ?"];
        const params: (string | null)[] = [input.roomId, input.seatId, input.clientRequestId];
        if (input.attemptId !== undefined) {
          clauses.push("(handoff_attempt_id IS NULL OR handoff_attempt_id = ?)");
          params.push(input.attemptId);
        }
        db.prepare(
          `UPDATE project_room_seats SET ${sets.join(", ")} WHERE ${clauses.join(" AND ")}`,
        ).run(...params);
      }),

    commitSeatHandoff: (input) =>
      Effect.flatMap(resolveUuid(), (rawId) =>
        runSync("commitSeatHandoff", () => {
          db.exec("BEGIN");
          try {
            const seat = readSeat(input.roomId, input.seatId);
            if (seat === null) {
              throw new ProjectRoomError({
                code: "not_found",
                message: `Seat ${input.seatId} not found in room ${input.roomId}.`,
              });
            }
            const currentGen = seat.contextGeneration ?? 1;
            if (currentGen !== input.expectedGeneration) {
              throw new ProjectRoomError({
                code: "conflict",
                message: `Seat @${seat.handle} context generation changed during handoff (${currentGen} != ${input.expectedGeneration}).`,
              });
            }
            if (
              input.clientRequestId !== undefined &&
              seat.handoffClientRequestId != null &&
              seat.handoffClientRequestId !== input.clientRequestId
            ) {
              throw new ProjectRoomError({
                code: "conflict",
                message: `Seat @${seat.handle} handoff reservation mismatch.`,
              });
            }
            if (
              input.attemptId !== undefined &&
              seat.handoffAttemptId != null &&
              seat.handoffAttemptId !== input.attemptId
            ) {
              throw new ProjectRoomError({
                code: "conflict",
                message: `Seat @${seat.handle} handoff attempt mismatch.`,
              });
            }
            const nextGen = currentGen + 1;
            const nextCardJson =
              input.handoffCard !== undefined
                ? input.handoffCard === null
                  ? null
                  : JSON.stringify(input.handoffCard)
                : undefined;
            if (nextCardJson !== undefined) {
              db.prepare(
                `UPDATE project_room_seats
                 SET context_generation = ?,
                     watermark_warned_gen = 0,
                     watermark_urgent_gen = 0,
                     context_boundary_provider_thread_id = ?,
                     context_boundary_turn_ordinal = ?,
                     context_boundary_at = ?,
                     handoff_in_flight_gen = NULL,
                     handoff_client_request_id = NULL,
                     handoff_attempt_id = NULL,
                     handoff_run_id = NULL,
                     handoff_pending_seq = NULL,
                     pending_handoff_mode = NULL,
                     pending_handoff_note = NULL,
                     pending_handoff_is_auto = 0,
                     pending_handoff_rotation_reason = NULL,
                     pending_handoff_card_json = NULL,
                     pending_handoff_artifact_refs_json = NULL,
                     handoff_card_json = ?,
                     last_active_at = ?,
                     last_seen_seq = MAX(last_seen_seq, ?),
                     directory_version_seen = MAX(directory_version_seen, ?)
                 WHERE room_id = ? AND seat_id = ?`,
              ).run(
                nextGen,
                input.boundaryProviderThreadId ?? null,
                input.boundaryTurnOrdinal ?? null,
                input.now,
                nextCardJson,
                input.now,
                input.lastSeenSeq,
                input.directoryVersionSeen,
                input.roomId,
                input.seatId,
              );
            } else {
              db.prepare(
                `UPDATE project_room_seats
                 SET context_generation = ?,
                     watermark_warned_gen = 0,
                     watermark_urgent_gen = 0,
                     context_boundary_provider_thread_id = ?,
                     context_boundary_turn_ordinal = ?,
                     context_boundary_at = ?,
                     handoff_in_flight_gen = NULL,
                     handoff_client_request_id = NULL,
                     handoff_attempt_id = NULL,
                     handoff_run_id = NULL,
                     handoff_pending_seq = NULL,
                     pending_handoff_mode = NULL,
                     pending_handoff_note = NULL,
                     pending_handoff_is_auto = 0,
                     pending_handoff_rotation_reason = NULL,
                     pending_handoff_card_json = NULL,
                     pending_handoff_artifact_refs_json = NULL,
                     last_active_at = ?,
                     last_seen_seq = MAX(last_seen_seq, ?),
                     directory_version_seen = MAX(directory_version_seen, ?)
                 WHERE room_id = ? AND seat_id = ?`,
              ).run(
                nextGen,
                input.boundaryProviderThreadId ?? null,
                input.boundaryTurnOrdinal ?? null,
                input.now,
                input.now,
                input.lastSeenSeq,
                input.directoryVersionSeen,
                input.roomId,
                input.seatId,
              );
            }
            const entryId = `entry_${rawId}` as RoomEntryId;
            const result = db
              .prepare(
                `INSERT INTO project_room_entries (
                  id, room_id, kind, from_seat_id, from_handle,
                  to_handles_json, woken_handles_json, proposed_wake_handles_json,
                  proposal_approved_at, visibility, source_thread_id, source_run_id,
                  run_status, inject_to_delta, text, created_at
                ) VALUES (?, ?, 'system', ?, ?, '[]', '[]', '[]', NULL, 'room', ?, NULL, NULL, 0, ?, ?)`,
              )
              .run(
                entryId,
                input.roomId,
                seat.seatId,
                seat.handle,
                seat.threadId,
                input.entryText,
                input.now,
              );
            const seq = Number(result.lastInsertRowid);
            db.prepare("UPDATE project_rooms SET updated_at = ? WHERE id = ?").run(
              input.now,
              input.roomId,
            );
            const updatedSeat = readSeat(input.roomId, input.seatId)!;
            const entryRow = db
              .prepare("SELECT * FROM project_room_entries WHERE seq = ?")
              .get(seq) as unknown as EntryRow;
            db.exec("COMMIT");
            return { seat: updatedSeat, entry: mapEntry(entryRow) };
          } catch (error) {
            db.exec("ROLLBACK");
            throw error;
          }
        }),
      ),

    reserveRoomWorkflowLink: (input) =>
      runSync("reserveRoomWorkflowLink", () => {
        const placeholderRunId = `pending:${input.workflowName}:${input.idempotencyKey}`;
        db.exec("BEGIN");
        try {
          const existing = db
            .prepare(
              `SELECT * FROM project_room_workflows
               WHERE room_id = ? AND workflow_name = ? AND idempotency_key = ?
               LIMIT 1`,
            )
            .get(input.roomId, input.workflowName, input.idempotencyKey) as
            | RoomWorkflowRow
            | undefined;
          if (existing) {
            db.exec("COMMIT");
            return { reserved: false, link: mapRoomWorkflow(existing) };
          }
          db.prepare(
            `INSERT INTO project_room_workflows (
               room_id, workflow_run_id, workflow_name, idempotency_key,
               paused_at, pause_reason, last_projected_status, last_projected_steps_json,
               created_at, updated_at
             ) VALUES (?, ?, ?, ?, NULL, NULL, NULL, '{}', ?, ?)`,
          ).run(
            input.roomId,
            placeholderRunId,
            input.workflowName,
            input.idempotencyKey,
            input.now,
            input.now,
          );
          const row = db
            .prepare(
              `SELECT * FROM project_room_workflows
               WHERE room_id = ? AND workflow_name = ? AND idempotency_key = ?
               LIMIT 1`,
            )
            .get(
              input.roomId,
              input.workflowName,
              input.idempotencyKey,
            ) as unknown as RoomWorkflowRow;
          db.exec("COMMIT");
          return { reserved: true, link: mapRoomWorkflow(row) };
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      }),

    finalizeRoomWorkflowLink: (input) =>
      runSync("finalizeRoomWorkflowLink", () => {
        db.exec("BEGIN");
        try {
          db.prepare(
            `UPDATE project_room_workflows
             SET workflow_run_id = ?, updated_at = ?
             WHERE room_id = ? AND workflow_name = ? AND idempotency_key = ?`,
          ).run(
            input.workflowRunId,
            input.now,
            input.roomId,
            input.workflowName,
            input.idempotencyKey,
          );
          const row = db
            .prepare(
              "SELECT * FROM project_room_workflows WHERE room_id = ? AND workflow_run_id = ?",
            )
            .get(input.roomId, input.workflowRunId) as unknown as RoomWorkflowRow;
          db.exec("COMMIT");
          return mapRoomWorkflow(row);
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      }),

    deleteRoomWorkflowReservation: (input) =>
      runSync("deleteRoomWorkflowReservation", () => {
        db.prepare(
          `DELETE FROM project_room_workflows
           WHERE room_id = ? AND workflow_name = ? AND idempotency_key = ?
             AND workflow_run_id LIKE 'pending:%'`,
        ).run(input.roomId, input.workflowName, input.idempotencyKey);
      }),

    getRoomWorkflowByKey: (input) =>
      runSync("getRoomWorkflowByKey", () => {
        const row = db
          .prepare(
            `SELECT * FROM project_room_workflows
             WHERE room_id = ? AND workflow_name = ? AND idempotency_key = ?
             LIMIT 1`,
          )
          .get(input.roomId, input.workflowName, input.idempotencyKey) as
          | RoomWorkflowRow
          | undefined;
        return row ? mapRoomWorkflow(row) : null;
      }),

    upsertRoomWorkflowLink: (input) =>
      runSync("upsertRoomWorkflowLink", () => {
        db.prepare(
          `INSERT INTO project_room_workflows (
             room_id, workflow_run_id, workflow_name, idempotency_key,
             paused_at, pause_reason, last_projected_status, last_projected_steps_json,
             created_at, updated_at
           ) VALUES (?, ?, ?, ?, NULL, NULL, NULL, '{}', ?, ?)
           ON CONFLICT(room_id, workflow_run_id) DO UPDATE SET
             updated_at = excluded.updated_at`,
        ).run(
          input.roomId,
          input.workflowRunId,
          input.workflowName,
          input.idempotencyKey,
          input.now,
          input.now,
        );
        const row = db
          .prepare("SELECT * FROM project_room_workflows WHERE room_id = ? AND workflow_run_id = ?")
          .get(input.roomId, input.workflowRunId) as unknown as RoomWorkflowRow;
        return mapRoomWorkflow(row);
      }),

    getRoomWorkflowLink: (roomId, workflowRunId) =>
      runSync("getRoomWorkflowLink", () => {
        const row = db
          .prepare("SELECT * FROM project_room_workflows WHERE room_id = ? AND workflow_run_id = ?")
          .get(roomId, workflowRunId) as RoomWorkflowRow | undefined;
        return row ? mapRoomWorkflow(row) : null;
      }),

    listRoomWorkflowLinks: (roomId) =>
      runSync("listRoomWorkflowLinks", () => {
        const rows = db
          .prepare(
            "SELECT * FROM project_room_workflows WHERE room_id = ? ORDER BY updated_at DESC, created_at DESC",
          )
          .all(roomId) as unknown as RoomWorkflowRow[];
        return rows.map(mapRoomWorkflow);
      }),

    updateRoomWorkflowState: (input) =>
      runSync("updateRoomWorkflowState", () => {
        const existing = db
          .prepare("SELECT * FROM project_room_workflows WHERE room_id = ? AND workflow_run_id = ?")
          .get(input.roomId, input.workflowRunId) as RoomWorkflowRow | undefined;
        if (!existing) return null;
        const sets: string[] = ["updated_at = ?"];
        const params: (string | null)[] = [input.now];
        if (input.pausedAt !== undefined) {
          sets.push("paused_at = ?");
          params.push(input.pausedAt);
        }
        if (input.pauseReason !== undefined) {
          sets.push("pause_reason = ?");
          params.push(input.pauseReason);
        }
        if (input.lastProjectedStatus !== undefined) {
          sets.push("last_projected_status = ?");
          params.push(input.lastProjectedStatus);
        }
        if (input.lastProjectedSteps !== undefined) {
          sets.push("last_projected_steps_json = ?");
          params.push(JSON.stringify(input.lastProjectedSteps));
        }
        db.prepare(
          `UPDATE project_room_workflows SET ${sets.join(", ")} WHERE room_id = ? AND workflow_run_id = ?`,
        ).run(...params, input.roomId, input.workflowRunId);
        const row = db
          .prepare("SELECT * FROM project_room_workflows WHERE room_id = ? AND workflow_run_id = ?")
          .get(input.roomId, input.workflowRunId) as unknown as RoomWorkflowRow;
        return mapRoomWorkflow(row);
      }),

    recordDispatch: Effect.fn("RoomStore.recordDispatch")(function* (input) {
      const id = input.id ?? `rdisp_${yield* resolveUuid()}`;
      return yield* runSync("recordDispatch", () => {
        const row = db
          .prepare(
            `INSERT INTO project_room_dispatches (
               id, room_id, round, seat_id, seat_handle, from_seat_id, from_handle,
               run_id, client_request_id, reported, fallback_sent, created_at, completed_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, NULL)
             RETURNING *`,
          )
          .get(
            id,
            input.roomId,
            input.round,
            input.seatId,
            input.seatHandle,
            input.fromSeatId ?? null,
            input.fromHandle,
            input.runId ?? null,
            input.clientRequestId ?? null,
            input.now,
          ) as unknown as RoomDispatchRow;
        return mapRoomDispatch(row);
      });
    }),

    bindDispatchRunId: (input) =>
      runSync("bindDispatchRunId", () => {
        db.prepare("UPDATE OR IGNORE project_room_dispatches SET run_id = ? WHERE id = ?").run(
          input.runId,
          input.id,
        );
      }),

    markSeatDispatchesReported: (input) =>
      runSync("markSeatDispatchesReported", () => {
        if (input.runId != null) {
          // Strict runId match: 0 changes means duplicate/already-reported; NEVER spill onto another dispatch.
          const byRun = db
            .prepare(
              `UPDATE project_room_dispatches
               SET reported = 1
               WHERE room_id = ? AND seat_id = ? AND run_id = ? AND reported = 0`,
            )
            .run(input.roomId, input.seatId, input.runId);
          return Number(byRun.changes);
        }
        const latest = db
          .prepare(
            `SELECT id FROM project_room_dispatches
             WHERE room_id = ? AND seat_id = ? AND run_id IS NULL AND reported = 0
             ORDER BY created_at DESC, rowid DESC
             LIMIT 1`,
          )
          .get(input.roomId, input.seatId) as { readonly id: string } | undefined;
        if (!latest) return 0;
        const res = db
          .prepare("UPDATE project_room_dispatches SET reported = 1 WHERE id = ?")
          .run(latest.id);
        return Number(res.changes);
      }),

    claimFallbackDispatch: (input) =>
      runSync("claimFallbackDispatch", () => {
        db.exec("BEGIN");
        try {
          let row = db
            .prepare(
              `SELECT * FROM project_room_dispatches
               WHERE room_id = ? AND run_id = ?
               LIMIT 1`,
            )
            .get(input.roomId, input.runId) as RoomDispatchRow | undefined;
          if (!row) {
            row = db
              .prepare(
                `SELECT * FROM project_room_dispatches
                 WHERE room_id = ? AND seat_id = ? AND run_id IS NULL AND reported = 0 AND fallback_sent = 0 AND fallback_delivered = 0
                 ORDER BY created_at DESC, rowid DESC
                 LIMIT 1`,
              )
              .get(input.roomId, input.seatId) as RoomDispatchRow | undefined;
            if (!row) {
              db.exec("COMMIT");
              return null;
            }
            db.prepare("UPDATE OR IGNORE project_room_dispatches SET run_id = ? WHERE id = ?").run(
              input.runId,
              row.id,
            );
          }
          const updated = db
            .prepare(
              `UPDATE project_room_dispatches
               SET fallback_sent = 1, completed_at = ?
               WHERE id = ? AND reported = 0 AND fallback_sent = 0 AND fallback_delivered = 0
               RETURNING *`,
            )
            .get(input.completedAt, row.id) as unknown as RoomDispatchRow | undefined;
          db.exec("COMMIT");
          return updated ? mapRoomDispatch(updated) : null;
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      }),

    markFallbackDispatchDelivered: (input) =>
      runSync("markFallbackDispatchDelivered", () => {
        db.prepare(
          `UPDATE project_room_dispatches
           SET fallback_sent = 1, fallback_delivered = 1, completed_at = COALESCE(completed_at, ?)
           WHERE id = ?`,
        ).run(input.completedAt, input.id);
      }),

    releaseFallbackDispatchClaim: (id) =>
      runSync("releaseFallbackDispatchClaim", () => {
        db.prepare(
          `UPDATE project_room_dispatches
           SET fallback_sent = 0, completed_at = NULL
           WHERE id = ? AND fallback_delivered = 0`,
        ).run(id);
      }),

    listUnsettledDispatchesForSeat: (input) =>
      runSync("listUnsettledDispatchesForSeat", () => {
        const rows = db
          .prepare(
            `SELECT * FROM project_room_dispatches
             WHERE room_id = ? AND seat_id = ? AND run_id IS NOT NULL AND reported = 0 AND fallback_delivered = 0
             ORDER BY created_at ASC, rowid ASC`,
          )
          .all(input.roomId, input.seatId) as unknown as RoomDispatchRow[];
        return rows.map(mapRoomDispatch);
      }),

    listUnsettledDispatches: (roomId) =>
      runSync("listUnsettledDispatches", () => {
        const rows = db
          .prepare(
            `SELECT * FROM project_room_dispatches
             WHERE room_id = ? AND run_id IS NOT NULL AND reported = 0 AND fallback_delivered = 0
             ORDER BY created_at ASC, rowid ASC`,
          )
          .all(roomId) as unknown as RoomDispatchRow[];
        return rows.map(mapRoomDispatch);
      }),
  };
}

export const layer: Layer.Layer<
  RoomStore,
  ProjectRoomError,
  ServerConfig.ServerConfig | FileSystem.FileSystem | Path.Path | SecureRandom.SecureRandom
> = Layer.effect(
  RoomStore,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const random = yield* SecureRandom.SecureRandom;
    const dbPath = path.join(config.stateDir, ROOMS_DB_FILENAME);
    yield* fs
      .makeDirectory(config.stateDir, { recursive: true })
      .pipe(Effect.mapError((cause) => toStorageError("mkdir rooms.sqlite stateDir", cause)));
    const db = yield* Effect.acquireRelease(
      Effect.try({
        try: () => new NodeSqlite.DatabaseSync(dbPath),
        catch: (cause) => toStorageError("open rooms.sqlite", cause),
      }),
      (opened) =>
        Effect.sync(() => {
          try {
            opened.close();
          } catch {
            // Ignore close errors during shutdown.
          }
        }),
    );
    return makeRoomStoreFromDatabase(db, {
      taskboardDbPath: config.taskboardDbPath,
      uuidV4: random.uuidV4().pipe(Effect.orDie),
    });
  }),
);
