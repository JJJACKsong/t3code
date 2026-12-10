import { describe, expect, it } from "vite-plus/test";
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
