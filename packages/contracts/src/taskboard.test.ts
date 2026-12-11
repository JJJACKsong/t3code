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

describe("taskboard contracts", () => {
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
