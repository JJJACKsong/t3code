import { describe, expect, it } from "vite-plus/test";
import * as C from "./taskboard.ts";
import { EnvironmentId } from "./baseSchemas.ts";
import * as Schema from "effect/Schema";
import {
  TaskboardId,
  TaskboardCreateInput,
  TaskboardClaimInput,
  TaskboardReorderInput,
  parseTaskboardQuickEntry,
  taskboardRpcs,
} from "./taskboard.ts";

const isId = Schema.is(TaskboardId);
const isCreateInput = Schema.is(TaskboardCreateInput);
const isClaimInput = Schema.is(TaskboardClaimInput);
const isReorderInput = Schema.is(TaskboardReorderInput);
const isLinkMutation = Schema.is(C.TaskboardLinkMutationInput);
const decodeSnapshot = Schema.decodeUnknownSync(C.TaskboardSnapshot);
const decodeDetail = Schema.decodeUnknownSync(C.TaskboardDetail);
const decodeTask = Schema.decodeUnknownSync(C.TaskboardTask);

describe("taskboard contracts", () => {
  it("reads pre-canvas snapshots and details without weakening link validation", () => {
    const legacy = {
      id: 1,
      title: "Existing task",
      description: "",
      status: "todo",
      repo: "",
      projectId: "",
      parkReason: "",
      nextStep: "",
      currentThreadId: "",
      currentThreadTitle: "",
      closeSummary: "",
      prUrl: "",
      closeCommit: "",
      closedThreadId: "",
      sortOrder: 0,
      createdAt: "",
      updatedAt: "",
      closedAt: null,
      relayCount: 0,
      commitCount: 0,
    };
    const snapshot = decodeSnapshot({
      tasks: [legacy, { ...legacy, id: 2, canvasId: null }, { ...legacy, id: 3, canvasId: 7 }],
      revision: 1,
      counts: { todo: 3, doing: 0, parked: 0, done: 0, active: 3, all: 3 },
      repos: [],
    });
    expect(snapshot.tasks.map((task) => task.canvasId)).toEqual([null, null, 7]);
    expect(snapshot.tasks[0]?.linkSummary).toEqual(C.emptyTaskboardLinkSummary());
    const detail = decodeDetail({ task: legacy, events: [] });
    expect(detail.task.canvasId).toBeNull();
    expect(detail.task.linkSummary).toEqual(C.emptyTaskboardLinkSummary());
    expect(detail.links).toEqual([]);
    expect(() => decodeTask({ ...legacy, canvasId: 0 })).toThrow();
  });

  it("validates link mutation payloads and rejects invalid link kinds or IDs", () => {
    expect(isLinkMutation({ id: 1, targetId: 2, kind: "depends_on" })).toBe(true);
    expect(isLinkMutation({ id: 1, targetId: 2, kind: "mutual" })).toBe(true);
    expect(isLinkMutation({ id: 1, targetId: 2, kind: "related" })).toBe(true);
    expect(isLinkMutation({ id: 1, targetId: 0, kind: "related" })).toBe(false);
    expect(isLinkMutation({ id: 1, targetId: 2, kind: "blocks" })).toBe(false);
  });

  it("distinguishes edits that omit the link from explicit unlinking", () => {
    const decode = Schema.decodeUnknownSync(C.TaskboardUpdateInput);
    expect(decode({ id: 1, title: "Renamed" })).not.toHaveProperty("canvasId");
    expect(decode({ id: 1, canvasId: null }).canvasId).toBeNull();
  });

  it("parses quick entries and preserves explicit repos", () => {
    expect(parseTaskboardQuickEntry(" @t3code 修复看板 ")).toEqual({
      repo: "t3code",
      title: "修复看板",
    });
    expect(parseTaskboardQuickEntry("@a title", "b")).toEqual({ repo: "b", title: "title" });
    expect(parseTaskboardQuickEntry("ordinary title")).toEqual({
      repo: "",
      title: "ordinary title",
    });
    expect(() => parseTaskboardQuickEntry("@repo")).toThrow();
    expect(() => parseTaskboardQuickEntry(" ")).toThrow();
  });
  it("rejects invalid IDs, empty required fields, and unsupported creation/drag states", () => {
    for (const id of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, "1"]) expect(isId(id)).toBe(false);
    expect(isCreateInput({ title: " " })).toBe(false);
    expect(isCreateInput({ title: "task", status: "done" })).toBe(false);
    expect(isClaimInput({ id: 1, threadId: " " })).toBe(false);
    expect(isReorderInput({ id: 1, orderedIds: [1], status: "done" })).toBe(false);
    expect(isCreateInput({ title: "task", projectId: "project" })).toBe(true);
  });
  it("registers every RPC exactly once", () => {
    expect(taskboardRpcs.map((rpc) => rpc._tag)).toEqual(
      [
        "subscribe",
        "list",
        "activity",
        "get",
        "create",
        "update",
        "reorder",
        "claim",
        "commit",
        "note",
        "park",
        "close",
        "reopen",
        "delete",
        "linkAdd",
        "linkRemove",
      ].map((op) => `taskboard.${op}`),
    );
  });
});

const targetCases = (
  [
    [C.TaskboardListInput, {}],
    [C.TaskboardRef, { id: 1 }],
    [C.TaskboardCreateInput, { title: "task" }],
    [C.TaskboardUpdateInput, { id: 1 }],
    [C.TaskboardReorderInput, { id: 1, status: "todo", orderedIds: [1] }],
    [C.TaskboardClaimInput, { id: 1, threadId: "thread" }],
    [C.TaskboardCommitInput, { id: 1, message: "step" }],
    [C.TaskboardNoteInput, { id: 1, message: "note" }],
    [C.TaskboardParkInput, { id: 1 }],
    [C.TaskboardCloseInput, { id: 1, summary: "done" }],
    [C.TaskboardReopenInput, { id: 1 }],
    [C.TaskboardLinkMutationInput, { id: 1, targetId: 2, kind: "depends_on" }],
  ] as const
).map(([schema, input]) => ({ input, decode: Schema.decodeUnknownSync(schema) }));

it("retains a typed target on every unary taskboard payload", () => {
  const targetEnvironmentId = EnvironmentId.make("peer");
  for (const { decode, input } of targetCases) {
    expect(decode({ ...input, targetEnvironmentId })).toMatchObject({ targetEnvironmentId });
    expect(decode(input)).not.toHaveProperty("targetEnvironmentId");
    expect(() => decode({ ...input, targetEnvironmentId: 1 })).toThrow();
  }
});
