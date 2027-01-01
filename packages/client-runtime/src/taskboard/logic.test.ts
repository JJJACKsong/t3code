import { mSource } from "gt-i18n";
import { EnvironmentId, NodeId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  emptyTaskboardLinkSummary,
  type TaskboardEvent,
  type TaskboardRemoteWork,
  type TaskboardTask,
} from "@t3tools/contracts/taskboard";
import type { PeerLinkSummary } from "@t3tools/contracts/peerLink";
import type { ThreadPullRequestLink } from "@t3tools/contracts/threadPullRequest";
import type { EnvironmentProject } from "../state/shell.ts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import {
  formatTaskRelativeTime,
  buildTaskRelayPrompt,
  buildTaskThreadTitle,
  computeTaskboardSummary,
  isSafeHttpUrl,
  isStaleDoingTask,
  isTaskboardRevisionConflictError,
  isTaskboardUnsupportedError,
  parseTaskCompositeKey,
  summarizeRemoteWorkAttempts,
  taskCompositeKey,
  matchTaskForThread,
  matchTasksForThread,
  mergeTaskboardEnvironmentOptions,
  parseMobileQuickEntry,
  parseQuickEntryInput,
  projectTaskTimeline,
  resolveActiveTaskboardEnvironment,
  resolveCloseCommitDefault,
  resolveClosePrUrlDefaults,
  resolveTargetProjectForTask,
} from "./logic.ts";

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

  it("uses the selected repository for an unprefixed title", () => {
    expect(parseMobileQuickEntry(" #mobile Fix swipe ")).toEqual(
      parseQuickEntryInput("@mobile Fix swipe"),
    );
    expect(parseMobileQuickEntry("#mobile")).toEqual({ ok: false });
    expect(parseMobileQuickEntry("Fix swipe", " mobile ")).toEqual({
      ok: true,
      repo: "mobile",
      title: "Fix swipe",
    });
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

  it("prefers titles over earlier directory matches and keeps the first tied project", () => {
    const titled = { ...projects[1]!, title: " Workbench " };
    const tied = { ...projects[0]!, title: "workbench" };
    const candidates = [...projects, titled, tied];
    expect(
      resolveTargetProjectForTask({ projectId: "", repo: "WORKBENCH" }, candidates, envA),
    ).toBe(titled);
    expect(
      resolveTargetProjectForTask({ projectId: "proj-a1", repo: "WORKBENCH" }, candidates, envA),
    ).toBe(projects[0]);
  });

  it("never leaks matches across environments", () => {
    expect(
      resolveTargetProjectForTask({ projectId: "proj-a1", repo: "t3code" }, projects, envB),
    ).toBeNull();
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
    expect(prompt).toBe(`Task #42: Polish drawer timeline alignment
Repo: t3code

Context:
Ensure nodes align with capsule buttons.

Next step: Verify mobile dark mode

Recent timeline:
- claim (th-1): Started

Record progress on taskboard task #42 with taskboard_commit / taskboard_note, and close it with taskboard_close when complete.`);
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
    const projection = projectTaskTimeline(task, [...events].reverse());
    expect(projection.ordered).toEqual(events);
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
  const task = makeTask({ parkReason: " Waiting for CI " });
  const events = [makeEvent({ message: "Started", commitSha: "abcdef12345" })];
  const original = buildTaskRelayPrompt(task, events);
  expect(buildTaskRelayPrompt(task, events, { extraInstruction: "  Run tests  " })).toBe(
    "Run tests\n\n" + original,
  );
  expect(buildTaskRelayPrompt(task, events, { extraInstruction: "  " })).toBe(original);
  expect(original).toContain("Parked reason: Waiting for CI");
  expect(original).toContain("[abcdef1]");
  const withLinks = buildTaskRelayPrompt(task, events, {
    links: [
      {
        taskId: 13,
        kind: "depends_on",
        direction: "incoming",
        title: "Client",
        status: "todo",
        repo: "t3code",
        createdAt: "2026-12-01T10:00:00.000Z",
      },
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
  expect(withLinks).toContain("Blocks #13 (todo): Client");
  expect(withLinks).toContain("Blocked by #10 (doing)");
  expect(withLinks).toContain("Mutual with #11 (todo)");
  expect(withLinks).toContain("Related #12 (done)");
});

it("formats relative task times", () => {
  const now = Date.parse("2026-12-10T06:00:00.000Z");
  expect(formatTaskRelativeTime("2026-12-10T05:59:30.000Z", now, mSource)).toBe("just now");
  expect(formatTaskRelativeTime("2026-12-10T05:50:00.000Z", now, mSource)).toBe("10m ago");
  expect(formatTaskRelativeTime("2026-12-10T03:00:00.000Z", now, mSource)).toBe("3h ago");
  expect(formatTaskRelativeTime("2026-12-08T06:00:00.000Z", now, mSource)).toBe("2d ago");
});

it("builds and parses composite task keys safely even when environmentId contains colons", () => {
  const key = taskCompositeKey("env:linux:primary", 42);
  expect(key).toBe("env:linux:primary:42");
  expect(parseTaskCompositeKey(key)).toEqual({
    environmentId: EnvironmentId.make("env:linux:primary"),
    taskId: 42,
  });
  expect(parseTaskCompositeKey("no-colon")).toBeNull();
  expect(parseTaskCompositeKey("env:0")).toBeNull();
  expect(parseTaskCompositeKey("env:abc")).toBeNull();
});

it("classifies unsupported taskboard errors and revision conflicts", () => {
  expect(
    isTaskboardUnsupportedError({ _tag: "TaskboardError", reason: "unsupported_remote_operation" }),
  ).toBe(true);
  expect(isTaskboardUnsupportedError(new Error("Unknown request tag: taskboard.list"))).toBe(true);
  expect(
    isTaskboardUnsupportedError(new Error("This taskboard operation is only available locally.")),
  ).toBe(true);
  expect(isTaskboardUnsupportedError(new Error("network offline"))).toBe(false);

  expect(
    isTaskboardRevisionConflictError({ _tag: "TaskboardError", reason: "revision_conflict" }),
  ).toBe(true);
  expect(
    isTaskboardRevisionConflictError(
      new Error("Taskboard revision conflict. Refresh before retrying."),
    ),
  ).toBe(true);
  expect(isTaskboardRevisionConflictError(new Error("invalid_input"))).toBe(false);
});

it("summarizes remote work attempt history with unstopped and pending request counts", () => {
  const attempts: ReadonlyArray<TaskboardRemoteWork> = [
    {
      id: NodeId.make("run-2"),
      environmentId: EnvironmentId.make("linux"),
      threadId: ThreadId.make("worker-2"),
      label: "Worker 2",
      status: "waiting",
      summary: "Needs approval to publish",
      updatedAt: "2026-12-10T06:00:00.000Z",
      startedAt: "2026-12-10T05:55:00.000Z",
      stoppedThere: false,
      pendingRequests: [{ kind: "approval", requestId: "req-1" }],
    },
    {
      id: NodeId.make("run-1"),
      environmentId: EnvironmentId.make("linux"),
      threadId: ThreadId.make("worker-1"),
      label: "Worker 1",
      status: "completed",
      summary: "First draft complete",
      updatedAt: "2026-12-10T05:30:00.000Z",
      startedAt: "2026-12-10T05:00:00.000Z",
      completedAt: "2026-12-10T05:30:00.000Z",
      stoppedThere: true,
    },
  ];
  const summary = summarizeRemoteWorkAttempts(attempts);
  expect(summary.hasHistory).toBe(true);
  expect(summary.latest?.id).toBe("run-2");
  expect(summary.previous).toHaveLength(1);
  expect(summary.activeCount).toBe(1);
  expect(summary.unstoppedCount).toBe(1);
  expect(summary.pendingRequestCount).toBe(1);
});
