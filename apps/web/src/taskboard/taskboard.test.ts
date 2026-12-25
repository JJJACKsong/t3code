import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  emptyTaskboardLinkSummary,
  type TaskboardEvent,
  type TaskboardTask,
} from "@t3tools/contracts/taskboard";
import type { PeerLinkSummary } from "@t3tools/contracts/peerLink";
import type { ThreadPullRequestLink } from "@t3tools/contracts/threadPullRequest";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import { boardSearchForView, boardSearchFromUrl } from "./boardSearch";
import {
  matchesTaskboardSearch,
  toggleMarkdownChecklistLine,
  buildTaskRelayPrompt,
  buildTaskThreadTitle,
  clearSubmittedTaskDraftOverrides,
  clearTaskDraftOverrides,
  applyOptimisticColumnMove,
  computeColumnReorder,
  computeTaskboardSummary,
  countTasksWaitingOnUser,
  isSafeHttpUrl,
  isStaleDoingTask,
  matchTaskForThread,
  matchTasksForThread,
  mergeTaskboardEnvironmentOptions,
  orderTaskboardTargetThreads,
  parseQuickEntryInput,
  projectTaskTimeline,
  resolveActiveTaskboardEnvironment,
  resolveCloseCommitDefault,
  resolveClosePrUrlDefaults,
  resolveDefaultTaskboardEnvironmentId,
  resolveShiftBeforeTaskId,
  resolveTargetProjectForTask,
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

function makeProject(overrides: Partial<EnvironmentProject> = {}): EnvironmentProject {
  return {
    id: ProjectId.make("proj-1"),
    environmentId: EnvironmentId.make("env-local"),
    title: "t3code",
    workspaceRoot: "/Users/dev/Documents/t3code",
    repositoryIdentity: {
      canonicalKey: "github:acme/t3code",
      locator: {
        source: "git-remote",
        remoteName: "origin",
        remoteUrl: "https://github.com/acme/t3code",
      },
      owner: "acme",
      name: "t3code",
    },
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

function makeEvent(overrides: Partial<TaskboardEvent> = {}): TaskboardEvent {
  return {
    id: 1,
    taskId: 1,
    kind: "created",
    actor: "user",
    threadId: "",
    threadTitle: "",
    envId: "",
    repo: "",
    commitSha: "",
    prUrl: "",
    message: "created",
    signal: null,
    createdAt: "2026-12-01T10:00:00.000Z",
    ...overrides,
  };
}

describe("parseQuickEntryInput", () => {
  it("parses @repo prefix and trims whitespace", () => {
    expect(parseQuickEntryInput("  @workbench   Fix shortcut  ")).toEqual({
      ok: true,
      repo: "workbench",
      title: "Fix shortcut",
    });
  });

  it("rejects blank or repo-only inputs", () => {
    expect(parseQuickEntryInput("   ")).toEqual({ ok: false });
    expect(parseQuickEntryInput("@workbench   ")).toEqual({ ok: false });
  });

  it("keeps plain titles without @repo", () => {
    expect(parseQuickEntryInput("Audit dark mode contrast")).toEqual({
      ok: true,
      repo: "",
      title: "Audit dark mode contrast",
    });
  });
});

describe("resolveTargetProjectForTask", () => {
  const envA = EnvironmentId.make("env-a");
  const envB = EnvironmentId.make("env-b");
  const projects: EnvironmentProject[] = [
    makeProject({
      id: ProjectId.make("proj-a1"),
      environmentId: envA,
      title: "Workbench UI",
      workspaceRoot: "/code/workbench",
      repositoryIdentity: null,
    }),
    makeProject({
      id: ProjectId.make("proj-a2"),
      environmentId: envA,
      title: "T3 Code",
      workspaceRoot: "/code/t3code",
      repositoryIdentity: {
        canonicalKey: "github:t3tools/t3code",
        locator: {
          source: "git-remote",
          remoteName: "origin",
          remoteUrl: "https://github.com/t3tools/t3code",
        },
        owner: "t3tools",
        name: "t3code",
      },
    }),
    makeProject({
      id: ProjectId.make("proj-b1"),
      environmentId: envB,
      title: "workbench",
      workspaceRoot: "/remote/workbench",
      repositoryIdentity: null,
    }),
  ];

  it("prefers exact projectId in the target environment", () => {
    const matched = resolveTargetProjectForTask(
      { projectId: "proj-a2", repo: "workbench" },
      projects,
      envA,
    );
    expect(matched?.id).toBe("proj-a2");
  });

  it("matches by repo against workspaceRoot basename or repositoryIdentity", () => {
    expect(
      resolveTargetProjectForTask({ projectId: "", repo: "workbench" }, projects, envA)?.id,
    ).toBe("proj-a1");
    expect(
      resolveTargetProjectForTask({ projectId: "", repo: "t3tools/t3code" }, projects, envA)?.id,
    ).toBe("proj-a2");
    expect(
      resolveTargetProjectForTask({ projectId: "", repo: "missing" }, projects, envA),
    ).toBeNull();
  });

  it("never leaks matches across environments", () => {
    expect(
      resolveTargetProjectForTask({ projectId: "proj-a1", repo: "t3code" }, projects, envB),
    ).toBeNull();
  });
});

describe("computeColumnReorder", () => {
  const tasks = [
    makeTask({ id: 1, status: "todo", sortOrder: 0 }),
    makeTask({ id: 2, status: "todo", sortOrder: 10 }),
    makeTask({ id: 3, status: "doing", sortOrder: 0 }),
    makeTask({ id: 4, status: "doing", sortOrder: 10 }),
  ];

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

describe("buildTaskThreadTitle & buildTaskRelayPrompt", () => {
  it("builds stable thread title and structured prompt", () => {
    const task = makeTask({
      id: 42,
      title: "Polish drawer timeline alignment",
      repo: "t3code",
      description: "Ensure nodes align with capsule buttons.",
      nextStep: "Verify mobile dark mode",
    });
    expect(buildTaskThreadTitle(task)).toBe("#42 Polish drawer timeline alignment");
    const prompt = buildTaskRelayPrompt(task, [
      makeEvent({ id: 1, kind: "claim", threadId: "th-1", message: "Started" }),
    ]);
    expect(prompt).toContain("Task #42: Polish drawer timeline alignment");
    expect(prompt).toContain("Repo: t3code");
    expect(prompt).toContain("Next step: Verify mobile dark mode");
    expect(prompt).toContain("claim (th-1): Started");
    expect(prompt).toContain("taskboard_close");
  });
});

describe("projectTaskTimeline & helpers", () => {
  it("tracks relay rounds and dedupes thread summaries", () => {
    const task = makeTask({
      status: "doing",
      currentThreadId: "th-2",
      currentThreadTitle: "Updated Session Two",
    });
    const events: TaskboardEvent[] = [
      makeEvent({ id: 1, kind: "created" }),
      makeEvent({ id: 2, kind: "claim", threadId: "th-1", threadTitle: "First", envId: "env-1" }),
      makeEvent({ id: 3, kind: "commit", commitSha: "abcdef123456", message: "fix" }),
      makeEvent({ id: 4, kind: "handoff", threadId: "th-2", threadTitle: "", envId: "env-1" }),
    ];
    const projection = projectTaskTimeline(task, events);
    expect(projection.roundByEventId.get(2)).toBe(1);
    expect(projection.roundByEventId.get(4)).toBe(2);
    expect(projection.relays).toEqual([
      { round: 1, threadId: "th-1", threadTitle: "First", envId: "env-1" },
      { round: 2, threadId: "th-2", threadTitle: "Updated Session Two", envId: "env-1" },
    ]);
  });

  it("validates http/https URLs and stale doing threshold", () => {
    expect(isSafeHttpUrl("https://github.com/org/repo/pull/1")).toBe(true);
    expect(isSafeHttpUrl("javascript:alert(1)")).toBe(false);
    const now = Date.parse("2026-12-10T10:00:00.000Z");
    expect(isStaleDoingTask({ status: "doing", updatedAt: "2026-12-06T09:00:00.000Z" }, now)).toBe(
      true,
    );
    expect(isStaleDoingTask({ status: "doing", updatedAt: "2026-12-09T09:00:00.000Z" }, now)).toBe(
      false,
    );
  });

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

describe("taskboard draft preservation & summary metrics", () => {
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

  it("computes overview distribution counts and completion rate", () => {
    const summary = computeTaskboardSummary([
      makeTask({ id: 1, status: "done", relayCount: 2, commitCount: 3 }),
      makeTask({ id: 2, status: "doing", relayCount: 1, commitCount: 2 }),
      makeTask({ id: 3, status: "todo", relayCount: 0, commitCount: 0 }),
      makeTask({ id: 4, status: "parked", relayCount: 1, commitCount: 1 }),
    ]);

    expect(summary).toEqual({
      total: 4,
      todo: 1,
      doing: 1,
      parked: 1,
      done: 1,
      active: 3,
      completionRate: 25,
      donePct: 25,
      doingPct: 25,
      todoPct: 25,
      parkedPct: 25,
    });
    expect(computeTaskboardSummary([]).completionRate).toBe(0);
  });
});

function makePullRequest(
  overrides: Partial<ThreadPullRequestLink> & { readonly number: number; readonly url: string },
): ThreadPullRequestLink {
  return {
    host: "github.com",
    repository: "acme/t3code",
    source: "manual",
    linkedAt: "2026-12-01T10:00:00.000Z",
    snapshot: null,
    stack: null,
    ...overrides,
  };
}

function makePeerLink(
  overrides: Partial<PeerLinkSummary> & { readonly environmentId: EnvironmentId },
): PeerLinkSummary {
  const now = DateTime.makeUnsafe("2026-12-01T10:00:00.000Z");
  return {
    label: "Peer Machine",
    urls: ["https://peer.example.com"],
    access: "full-access",
    linkedAt: now,
    expiresAt: now,
    lastReachedAt: now,
    lastError: null,
    status: "reachable",
    ...overrides,
  };
}

describe("boardSearchFromUrl", () => {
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

describe("matchTaskForThread", () => {
  it("prefers active currentThreadId over closedThreadId and picks latest closed fallback", () => {
    const tasks = [
      makeTask({
        id: 1,
        status: "done",
        closedThreadId: "th-1",
        closedAt: "2026-12-01T08:00:00.000Z",
      }),
      makeTask({
        id: 2,
        status: "done",
        closedThreadId: "th-1",
        closedAt: "2026-12-01T12:00:00.000Z",
      }),
      makeTask({
        id: 3,
        status: "parked",
        currentThreadId: "th-1",
        updatedAt: "2026-12-01T09:00:00.000Z",
      }),
      makeTask({
        id: 4,
        status: "doing",
        currentThreadId: "th-1",
        updatedAt: "2026-12-01T07:00:00.000Z",
      }),
    ];

    expect(matchTasksForThread(tasks, "th-1").map((task) => task.id)).toEqual([4, 3, 2, 1]);
    expect(matchTaskForThread(tasks, "th-1")?.id).toBe(4);
    expect(
      matchTaskForThread(
        tasks.filter((task) => task.status === "done"),
        "th-1",
      )?.id,
    ).toBe(2);
    expect(matchTaskForThread(tasks, "th-missing")).toBeNull();
    expect(matchTaskForThread(tasks, "   ")).toBeNull();
  });
});

describe("close overlay auto-fill defaults", () => {
  it("preserves existing PR URL, auto-fills single PR, and requires explicit choice for multiple PRs", () => {
    const pr1 = makePullRequest({ number: 101, url: "https://github.com/acme/t3code/pull/101" });
    const pr2 = makePullRequest({ number: 102, url: "https://github.com/acme/t3code/pull/102" });

    expect(
      resolveClosePrUrlDefaults({
        taskPrUrl: "https://github.com/acme/t3code/pull/99",
        visiblePullRequests: [pr1, pr2],
      }),
    ).toMatchObject({
      initialPrUrl: "https://github.com/acme/t3code/pull/99",
      autoFilled: false,
      needsExplicitChoice: false,
    });

    expect(
      resolveClosePrUrlDefaults({
        taskPrUrl: "",
        visiblePullRequests: [pr1, pr1],
      }),
    ).toMatchObject({
      initialPrUrl: pr1.url,
      autoFilled: true,
      needsExplicitChoice: false,
    });

    const multi = resolveClosePrUrlDefaults({
      taskPrUrl: "",
      visiblePullRequests: [pr1, pr2],
    });
    expect(multi.initialPrUrl).toBe("");
    expect(multi.autoFilled).toBe(false);
    expect(multi.needsExplicitChoice).toBe(true);
    expect(multi.prOptions).toHaveLength(2);

    const foreignPr: ThreadPullRequestLink = {
      ...pr1,
      repository: "acme/api",
      number: 88,
      url: "https://github.com/acme/api/pull/88",
    };
    const teamProject = makeProject({
      title: "team",
      workspaceRoot: "/Users/dev/team",
      repositoryIdentity: {
        canonicalKey: "github:studio/team",
        locator: {
          source: "git-remote",
          remoteName: "origin",
          remoteUrl: "https://github.com/studio/team",
        },
        owner: "studio",
        name: "team",
      },
    });
    const mismatched = resolveClosePrUrlDefaults({
      taskPrUrl: "",
      visiblePullRequests: [foreignPr],
      targetRepository: { taskRepo: "studio/team", project: teamProject },
    });
    expect(mismatched.initialPrUrl).toBe("");
    expect(mismatched.autoFilled).toBe(false);
    expect(mismatched.prOptions).toEqual([]);

    const matchedPr: ThreadPullRequestLink = {
      ...pr1,
      repository: "studio/team",
      number: 42,
      url: "https://github.com/studio/team/pull/42",
    };
    const matched = resolveClosePrUrlDefaults({
      taskPrUrl: "",
      visiblePullRequests: [foreignPr, matchedPr],
      targetRepository: { taskRepo: "team", project: teamProject },
    });
    expect(matched.initialPrUrl).toBe(matchedPr.url);
    expect(matched.autoFilled).toBe(true);
    expect(matched.prOptions.map((option) => option.url)).toEqual([matchedPr.url]);
  });

  it("auto-fills HEAD SHA when empty and flags newer HEAD when task already has closeCommit", () => {
    expect(resolveCloseCommitDefault({ taskCloseCommit: "", headCommitSha: "abc1234" })).toEqual({
      commitSha: "abc1234",
      autoFilledFromHead: true,
      latestHeadSha: "abc1234",
      hasNewerHeadCandidate: false,
    });

    expect(
      resolveCloseCommitDefault({ taskCloseCommit: "1111111", headCommitSha: "2222222" }),
    ).toEqual({
      commitSha: "1111111",
      autoFilledFromHead: false,
      latestHeadSha: "2222222",
      hasNewerHeadCandidate: true,
    });

    expect(resolveCloseCommitDefault({ taskCloseCommit: "", headCommitSha: null })).toEqual({
      commitSha: "",
      autoFilledFromHead: false,
      latestHeadSha: null,
      hasNewerHeadCandidate: false,
    });
  });
});

describe("mergeTaskboardEnvironmentOptions & resolveActiveTaskboardEnvironment", () => {
  const localEnv = EnvironmentId.make("env-local");
  const directRemoteEnv = EnvironmentId.make("env-direct");
  const peerA = EnvironmentId.make("env-peer-a");
  const peerReadOnly = EnvironmentId.make("env-peer-ro");

  it("merges direct and PeerLinks options, deduplicates direct IDs, and prefers reachable writable routes", () => {
    const options = mergeTaskboardEnvironmentOptions({
      directEnvironments: [
        { environmentId: localEnv, label: "Local" },
        { environmentId: directRemoteEnv, label: "Direct Remote" },
      ],
      peerHosts: [
        {
          hostEnvironmentId: localEnv,
          hostLabel: "Local",
          links: [
            makePeerLink({ environmentId: directRemoteEnv, label: "Duplicate Direct" }),
            makePeerLink({
              environmentId: peerA,
              label: "Peer A via Local",
              status: "unreachable",
              access: "read-only",
            }),
            makePeerLink({
              environmentId: peerReadOnly,
              label: "Peer RO",
              status: "reachable",
              access: "read-only",
            }),
          ],
        },
        {
          hostEnvironmentId: directRemoteEnv,
          hostLabel: "Direct Remote",
          links: [
            makePeerLink({
              environmentId: peerA,
              label: "Peer A via Direct",
              status: "reachable",
              access: "full-access",
            }),
          ],
        },
      ],
    });

    expect(options.map((option) => option.environmentId)).toEqual([
      localEnv,
      directRemoteEnv,
      peerA,
      peerReadOnly,
    ]);
    const resolvedPeerA = options.find((option) => option.environmentId === peerA);
    expect(resolvedPeerA).toMatchObject({
      kind: "peer",
      hostEnvironmentId: directRemoteEnv,
      readOnly: false,
      supportsReorderAndDelete: false,
    });
    const resolvedPeerRo = options.find((option) => option.environmentId === peerReadOnly);
    expect(resolvedPeerRo).toMatchObject({
      kind: "peer",
      hostEnvironmentId: localEnv,
      readOnly: true,
      supportsReorderAndDelete: false,
    });
  });

  it("resolves ?env= deep links and defers fallback while peer lists are loading", () => {
    const options = mergeTaskboardEnvironmentOptions({
      directEnvironments: [{ environmentId: localEnv, label: "Local" }],
      peerHosts: [
        {
          hostEnvironmentId: localEnv,
          hostLabel: "Local",
          links: [makePeerLink({ environmentId: peerA, label: "Peer A" })],
        },
      ],
    });

    expect(
      resolveActiveTaskboardEnvironment({
        options,
        requestedEnv: peerA,
        defaultEnvironmentId: localEnv,
        peerListsLoading: false,
      }),
    ).toMatchObject({
      status: "resolved",
      option: { environmentId: peerA, kind: "peer" },
    });

    expect(
      resolveActiveTaskboardEnvironment({
        options: options.slice(0, 1),
        requestedEnv: peerA,
        defaultEnvironmentId: localEnv,
        peerListsLoading: true,
      }),
    ).toEqual({
      status: "resolving",
      option: null,
    });

    expect(
      resolveActiveTaskboardEnvironment({
        options: options.slice(0, 1),
        requestedEnv: peerA,
        defaultEnvironmentId: localEnv,
        peerListsLoading: false,
      }),
    ).toMatchObject({
      status: "fallback",
      option: { environmentId: localEnv, kind: "direct" },
    });
  });
});

it("prepends trimmed instructions without changing the default relay prompt", () => {
  const task = makeTask();
  const events = [makeEvent({ message: "Started" })];
  const original = buildTaskRelayPrompt(task, events);
  expect(buildTaskRelayPrompt(task, events, { extraInstruction: "  Run tests  " })).toBe(
    "Run tests\n\n" + original,
  );
  expect(buildTaskRelayPrompt(task, events, { extraInstruction: "  " })).toBe(original);
  const withLinks = buildTaskRelayPrompt(task, events, {
    links: [
      {
        taskId: 10,
        kind: "depends_on",
        direction: "outgoing",
        title: "Schema",
        status: "doing",
        repo: "t3code",
        createdAt: "2026-12-01T10:00:00.000Z",
      },
      {
        taskId: 11,
        kind: "mutual",
        direction: "symmetric",
        title: "Companion",
        status: "todo",
        repo: "t3code",
        createdAt: "2026-12-01T10:00:00.000Z",
      },
      {
        taskId: 12,
        kind: "related",
        direction: "symmetric",
        title: "Cleanup",
        status: "done",
        repo: "t3code",
        createdAt: "2026-12-01T10:00:00.000Z",
      },
    ],
  });
  expect(withLinks).toContain("Blocked by #10 (doing)");
  expect(withLinks).toContain("Mutual with #11 (todo)");
  expect(withLinks).toContain("Related #12 (done)");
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
