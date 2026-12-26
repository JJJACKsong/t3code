import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { emptyTaskboardLinkSummary, type TaskboardTask } from "@t3tools/contracts/taskboard";
import { describe, expect, it } from "vite-plus/test";
import { boardSearchForView, boardSearchFromUrl } from "./boardSearch";
import {
  matchesTaskboardSearch,
  toggleMarkdownChecklistLine,
  clearSubmittedTaskDraftOverrides,
  clearTaskDraftOverrides,
  applyOptimisticColumnMove,
  computeColumnReorder,
  countTasksWaitingOnUser,
  orderTaskboardTargetThreads,
  resolveDefaultTaskboardEnvironmentId,
  resolveShiftBeforeTaskId,
  resolveTaskDraftFields,
  updateTaskDraftOverride,
} from "./taskboard.logic";

function makeTask(overrides: Partial<TaskboardTask> = {}): TaskboardTask {
  return {
    id: 1,
    title: "Implement taskboard UI",
    description: "",
    status: "todo",
    repo: "",
    projectId: "",
    canvasId: null,
    parkReason: "",
    nextStep: "",
    currentThreadId: "",
    currentThreadTitle: "",
    closeSummary: "",
    prUrl: "",
    closeCommit: "",
    closedThreadId: "",
    sortOrder: 0,
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    closedAt: null,
    relayCount: 0,
    commitCount: 0,
    linkSummary: emptyTaskboardLinkSummary(),
    ...overrides,
  };
}

describe("computeColumnReorder", () => {
  const tasks = [
    makeTask({ id: 1, status: "todo", sortOrder: 0 }),
    makeTask({ id: 2, status: "todo", sortOrder: 10 }),
    makeTask({ id: 3, status: "doing", sortOrder: 0 }),
    makeTask({ id: 4, status: "doing", sortOrder: 10 }),
  ];

  it("keeps temporary priority out of saved order, including drops after regrouping", () => {
    const column = [1, 2, 3, 4].map((id) => makeTask({ id, sortOrder: id }));
    const move = (
      movingTaskId: number,
      beforeTaskId: number | null,
      waiting: number[],
      dropColumn?: readonly number[],
    ) =>
      computeColumnReorder({
        tasks: [...column, makeTask({ id: 5, status: "doing" })],
        movingTaskId,
        targetStatus: "todo",
        beforeTaskId,
        waitingIds: new Set(waiting),
        dropColumn,
      });
    expect(move(1, 4, [4])).toEqual({ orderedIds: [1, 2, 3, 4], changed: false });
    expect(move(4, 1, [4])).toEqual({ orderedIds: [1, 2, 3, 4], changed: false });
    expect(move(2, null, [2, 4], [2, 4, 1, 3]).changed).toBe(false);
    expect(move(5, 4, [4], [4, 2, 3]).orderedIds).toEqual([1, 5, 2, 3, 4]);
    expect(move(1, 99, [4]).changed).toBe(false);
    expect(move(4, 2, [2, 4]).orderedIds).toEqual([1, 4, 3, 2]);
    expect(move(2, null, [2, 4]).orderedIds).toEqual([1, 4, 3, 2]);
    expect(move(5, 4, [4]).orderedIds).toEqual([5, 1, 2, 3, 4]);
    expect(move(5, 1, [5, 4]).orderedIds).toEqual([1, 2, 3, 4, 5]);
    expect(move(1, 2, []).changed).toBe(false);
  });

  it("reorders within the same column before a target card", () => {
    expect(
      computeColumnReorder({
        tasks,
        movingTaskId: 2,
        targetStatus: "todo",
        beforeTaskId: 1,
      }),
    ).toEqual({ orderedIds: [2, 1], changed: true });
  });

  it("detects no-op drops in the same position", () => {
    expect(
      computeColumnReorder({
        tasks,
        movingTaskId: 1,
        targetStatus: "todo",
        beforeTaskId: 2,
      }),
    ).toEqual({ orderedIds: [1, 2], changed: false });
  });

  it("appends cross-column move to tail when beforeTaskId is null", () => {
    expect(
      computeColumnReorder({
        tasks,
        movingTaskId: 1,
        targetStatus: "doing",
        beforeTaskId: null,
      }),
    ).toEqual({ orderedIds: [3, 4, 1], changed: true });
  });
});

describe("moving a card without waiting for the server", () => {
  const tasks = [
    makeTask({ id: 1, status: "todo", sortOrder: 0 }),
    makeTask({ id: 2, status: "todo", sortOrder: 10 }),
    makeTask({ id: 3, status: "doing", sortOrder: 0 }),
    makeTask({ id: 4, status: "doing", sortOrder: 10 }),
  ];
  const column = (list: ReadonlyArray<TaskboardTask>, status: TaskboardTask["status"]) =>
    list
      .filter((task) => task.status === status)
      .toSorted((a, b) => a.sortOrder - b.sortOrder || a.id - b.id)
      .map((task) => task.id);

  it("shows the card where it was dropped and leaves other columns alone", () => {
    const moved = applyOptimisticColumnMove(tasks, {
      taskId: 1,
      status: "doing",
      orderedIds: [3, 1, 4],
    });
    expect(column(moved, "doing")).toEqual([3, 1, 4]);
    expect(column(moved, "todo")).toEqual([2]);
    expect(moved.find((task) => task.id === 2)).toBe(tasks[1]);
  });

  it("steps a card past its neighbour, and nowhere at the ends of the column", () => {
    expect(resolveShiftBeforeTaskId([1, 2, 3], 2, -1)).toEqual({ beforeTaskId: 1 });
    expect(resolveShiftBeforeTaskId([1, 2, 3], 2, 1)).toEqual({ beforeTaskId: null });
    expect(resolveShiftBeforeTaskId([1, 2, 3], 1, 1)).toEqual({ beforeTaskId: 3 });
    expect(resolveShiftBeforeTaskId([1, 2, 3], 1, -1)).toBeNull();
    expect(resolveShiftBeforeTaskId([1, 2, 3], 3, 1)).toBeNull();
  });
});

describe("countTasksWaitingOnUser", () => {
  const thread = (id: string, waiting: boolean) => ({
    id,
    hasPendingApprovals: waiting,
    hasPendingUserInput: false,
  });

  it("counts only in-progress tasks whose thread stopped to ask", () => {
    const tasks = [
      makeTask({ id: 1, status: "doing", currentThreadId: "t-asks" }),
      makeTask({ id: 2, status: "doing", currentThreadId: "t-runs" }),
      makeTask({ id: 3, status: "parked", currentThreadId: "t-parked-asks" }),
      makeTask({ id: 4, status: "todo", currentThreadId: "" }),
    ];
    expect(
      countTasksWaitingOnUser(tasks, [
        thread("t-asks", true),
        thread("t-runs", false),
        thread("t-parked-asks", true),
        thread("t-unrelated", true),
      ]),
    ).toBe(1);
    expect(countTasksWaitingOnUser(tasks, [])).toBe(0);
  });
});

describe("default taskboard environment", () => {
  it("resolves default environment id cleanly", () => {
    const env1 = EnvironmentId.make("env-1");
    const env2 = EnvironmentId.make("env-2");
    expect(
      resolveDefaultTaskboardEnvironmentId({
        sidebarScopeEnvironmentId: env2,
        localEnvironmentId: env1,
        primaryEnvironmentId: env1,
        connectedEnvironmentIds: [env1, env2],
      }),
    ).toBe(env2);
    expect(
      resolveDefaultTaskboardEnvironmentId({
        sidebarScopeEnvironmentId: null,
        localEnvironmentId: env1,
        primaryEnvironmentId: null,
        connectedEnvironmentIds: [env2, env1],
      }),
    ).toBe(env1);
  });
});

describe("taskboard draft preservation", () => {
  it("preserves dirty draft overrides while syncing untouched fields from live updates", () => {
    const initial = makeTask({
      title: "Original title",
      description: "Initial background",
      nextStep: "Old step",
      updatedAt: "2026-12-01T10:00:00.000Z",
    });

    let overrides = updateTaskDraftOverride(
      {},
      "description",
      "Unsaved local draft edits",
      initial.description,
    );
    overrides = updateTaskDraftOverride(
      overrides,
      "closeSummary",
      "Draft completion note",
      initial.closeSummary,
    );

    const serverPush = makeTask({
      title: "Updated from server",
      description: "Server touched description",
      nextStep: "Fresh next step from agent",
      updatedAt: "2026-12-01T10:05:00.000Z",
    });

    const resolved = resolveTaskDraftFields(serverPush, overrides);
    expect(resolved.description).toBe("Unsaved local draft edits");
    expect(resolved.closeSummary).toBe("Draft completion note");
    expect(resolved.title).toBe("Updated from server");
    expect(resolved.nextStep).toBe("Fresh next step from agent");

    const cleared = clearTaskDraftOverrides(overrides, ["description"]);
    expect(resolveTaskDraftFields(serverPush, cleared).description).toBe(
      "Server touched description",
    );

    // Mid-flight edit C after submitting B must not be cleared when B finishes
    const afterTypingB = updateTaskDraftOverride({}, "nextStep", "B", initial.nextStep);
    const afterTypingC = updateTaskDraftOverride(afterTypingB, "nextStep", "C", initial.nextStep);
    const afterSaveBCompletes = clearSubmittedTaskDraftOverrides(afterTypingC, {
      nextStep: "B",
    });
    expect(afterSaveBCompletes.nextStep).toBe("C");

    const afterSaveCCompletes = clearSubmittedTaskDraftOverrides(afterSaveBCompletes, {
      nextStep: "C",
    });
    expect(afterSaveCCompletes.nextStep).toBeUndefined();

    // Server=A -> submit B -> user reverts to A while B is in flight -> B resolves: A must stay preserved
    const afterDescB = updateTaskDraftOverride({}, "description", "B", "A", false);
    const afterRevertAInFlight = updateTaskDraftOverride(afterDescB, "description", "A", "A", true);
    expect(afterRevertAInFlight.description).toBe("A");
    const afterDescBCompletes = clearSubmittedTaskDraftOverrides(afterRevertAInFlight, {
      description: "B",
    });
    expect(afterDescBCompletes.description).toBe("A");
    const serverWithB = makeTask({ description: "B" });
    expect(resolveTaskDraftFields(serverWithB, afterDescBCompletes).description).toBe("A");
  });
});
describe("boardSearchFromUrl", () => {
  it("keeps filters across links and view changes, omitting cleared values", () => {
    const params = {
      q: "two words ",
      repo: "a/b",
      env: "peer",
      via: "host",
      view: "board",
      canvasId: "3",
      taskId: "4",
    };
    const parsed = boardSearchFromUrl(Object.fromEntries(new URLSearchParams(params)));
    expect(parsed).toEqual({ ...params, canvasId: 3, taskId: 4 });
    expect(boardSearchForView(parsed, "canvas")).toMatchObject({
      q: params.q,
      repo: params.repo,
      canvasId: 3,
    });
    expect(boardSearchFromUrl({ q: "", repo: "" })).toEqual({});
  });
  it("parses env, via, taskId, canvasId, and view safely", () => {
    expect(
      boardSearchFromUrl({
        view: "board",
        taskId: "42",
        env: " env-remote ",
        via: "env-host",
      }),
    ).toEqual({
      view: "board",
      taskId: 42,
      env: "env-remote",
      via: "env-host",
    });

    expect(boardSearchFromUrl({ env: "   ", via: 123, taskId: "0" })).toEqual({});
  });

  it("switches between the board and the canvas, keeping the environment and closing the task", () => {
    const onBoard = { view: "board", taskId: 42, env: "env-remote", via: "env-host" } as const;
    expect(boardSearchForView(onBoard, "canvas")).toEqual({
      view: "canvas",
      env: "env-remote",
      via: "env-host",
    });
    expect(boardSearchForView({ view: "canvas", canvasId: 7 }, "board")).toEqual({
      view: "board",
      canvasId: 7,
    });
  });
});

it("pins the claimed thread and orders other threads by recency without mutating the list", () => {
  const threads = [
    { id: "b", updatedAt: "2026-12-02" },
    { id: "a", updatedAt: "2026-12-01" },
    { id: "c", updatedAt: "2026-12-03" },
  ];
  expect(orderTaskboardTargetThreads(threads, "a").map((t) => t.id)).toEqual(["a", "c", "b"]);
  expect(orderTaskboardTargetThreads(threads, "missing").map((t) => t.id)).toEqual(["c", "b", "a"]);
  expect(threads.map((t) => t.id)).toEqual(["b", "a", "c"]);
});

it("searches exact task numbers and text fields", () => {
  const task = makeTask({ id: 42, title: "Build", description: "Notes", repo: "Web" });
  for (const q of ["#42", "42", " bui ", "NOTES", "WEB", ""])
    expect(matchesTaskboardSearch(task, q)).toBe(true);
  for (const q of ["#4", "4", "#420", "missing"])
    expect(matchesTaskboardSearch(task, q)).toBe(false);
});
it("toggles only the requested checklist line and preserves line endings", () => {
  const text = "- [ ] one\r\n  - [X] two\r\n- three";
  expect(toggleMarkdownChecklistLine(text, 0)).toBe(text.replace("[ ]", "[x]"));
  expect(toggleMarkdownChecklistLine(text, 1)).toBe(text.replace("[X]", "[ ]"));
  for (const i of [-1, 2, 3]) expect(toggleMarkdownChecklistLine(text, i)).toBe(text);
});
