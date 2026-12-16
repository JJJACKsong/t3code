import "~/index.css";
import {
  emptyTaskboardLinkSummary,
  EnvironmentId,
  GitRefName,
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  type OrchestrationV2Subagent,
  type OrchestrationV2ThreadShell,
  type TaskboardTask,
  type ThreadPullRequestLink,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { render } from "../../test/render";
import { ToastProvider } from "~/components/ui/toast";
import { makeThreadProjectionFixture } from "~/test-fixtures";

const envId = EnvironmentId.make("env-local");
const threadId = ThreadId.make("thread-main");
const teamProjectId = ProjectId.make("proj-team");
const t3ProjectId = ProjectId.make("proj-t3code");

const state = vi.hoisted(() => ({
  tasks: [] as TaskboardTask[],
  subagents: [] as OrchestrationV2Subagent[],
  childThreads: [] as OrchestrationV2ThreadShell[],
  activeProject: null as EnvironmentProject | null,
  headCalls: 0,
  closeCalls: [] as unknown[],
  cleanupCalls: [] as unknown[],
  cleanupFails: false,
  cleanupResult: {
    cleaned: [] as ThreadId[],
    retained: [] as Array<{ threadId: ThreadId; branch: string | null; reason: string }>,
  },
}));

vi.mock(import("~/taskboard/taskboardAtoms"), async (original) => {
  const actual = await original();
  const { Atom, AsyncResult } = await import("effect/reactivity");
  return {
    ...actual,
    taskboardEnvironment: {
      ...actual.taskboardEnvironment,
      snapshot: () =>
        Atom.make(
          AsyncResult.success({
            revision: 1,
            tasks: state.tasks,
            repos: [],
            counts: {
              todo: 0,
              doing: state.tasks.length,
              parked: 0,
              done: 0,
              active: state.tasks.length,
              all: state.tasks.length,
            },
          }),
        ) as never,
    },
  };
});

vi.mock(import("~/state/entities"), () => ({
  useQuietThreadShell: (() => null) as never,
  useQuietThreadProjection: (() => {
    const base = makeThreadProjectionFixture();
    return {
      projection: {
        ...base,
        thread: { ...base.thread, id: threadId },
        subagents: state.subagents,
      },
    };
  }) as never,
  useThreadRelationshipShells: (() => state.childThreads) as never,
  useProjects: (() => [teamProject, t3Project]) as never,
}));

vi.mock(import("~/lib/archivedThreadsState"), () => ({
  useArchivedThreadSnapshots: (() => ({ snapshots: [] })) as never,
}));

vi.mock(import("@t3tools/client-runtime/state/runtime"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    runAtomCommand: (async (
      _registry: unknown,
      _command: unknown,
      payload: unknown,
      opts?: { label?: string },
    ) => {
      if (opts?.label === "taskboard:capsule-head") {
        state.headCalls += 1;
        return AsyncResult.success({ commitSha: "abc1234deadbeef" });
      }
      if (opts?.label === "taskboard:capsule-close") {
        state.closeCalls.push(payload);
        return AsyncResult.success({});
      }
      if (opts?.label === "taskboard:cleanup-task-worktrees") {
        state.cleanupCalls.push(payload);
        if (state.cleanupFails) {
          return AsyncResult.failure(Cause.fail(new Error("Cleanup RPC failed")));
        }
        return AsyncResult.success(state.cleanupResult);
      }
      return AsyncResult.success({});
    }) as never,
  };
});

import { ThreadTaskboardCapsule } from "./ThreadTaskboardCapsule";

const teamProject: EnvironmentProject = {
  id: teamProjectId,
  environmentId: envId,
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
  defaultModelSelection: null,
  scripts: [],
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

const t3Project: EnvironmentProject = {
  id: t3ProjectId,
  environmentId: envId,
  title: "t3code",
  workspaceRoot: "/Users/dev/t3code",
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
};

const teamPr: ThreadPullRequestLink = {
  host: "github.com",
  repository: "studio/team",
  number: 42,
  url: "https://github.com/studio/team/pull/42",
  source: "manual",
  linkedAt: "2026-12-01T00:00:00.000Z",
  snapshot: null,
  stack: null,
};

function makeTask(overrides: Partial<TaskboardTask> = {}): TaskboardTask {
  return {
    id: 67,
    title: "Cross-repo feature",
    description: "",
    status: "doing",
    repo: "t3code",
    projectId: t3ProjectId,
    canvasId: null,
    parkReason: "",
    nextStep: "",
    currentThreadId: threadId,
    currentThreadTitle: "Main",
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

function makeSubagent(overrides: Partial<OrchestrationV2Subagent> = {}): OrchestrationV2Subagent {
  const now = DateTime.makeUnsafe("2026-12-01T10:00:00.000Z");
  return {
    id: NodeId.make("sub-1"),
    threadId,
    runId: null,
    parentNodeId: NodeId.make("root"),
    origin: "app_owned",
    createdBy: "agent",
    driver: ProviderDriverKind.make("codex"),
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerThreadId: null,
    childThreadId: ThreadId.make("child-wt-1"),
    nativeTaskRef: null,
    prompt: "Do work",
    title: "Worker",
    model: "gpt-5.4",
    status: "completed",
    result: null,
    startedAt: now,
    completedAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeShell(
  overrides: Partial<OrchestrationV2ThreadShell> = {},
): OrchestrationV2ThreadShell {
  const now = DateTime.makeUnsafe("2026-12-01T10:00:00.000Z");
  const id = overrides.id ?? ThreadId.make("child-wt-1");
  return {
    createdBy: "agent",
    creationSource: "mcp",
    id,
    projectId: t3ProjectId,
    title: "Worker thread",
    providerInstanceId: ProviderInstanceId.make("codex"),
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: GitRefName.make("feat/worker"),
    worktreePath: "/tmp/wt-worker",
    lineage: { parentThreadId: threadId, relationshipToParent: "subagent", rootThreadId: threadId },
    forkedFrom: null,
    activeProviderThreadId: null,
    latestRunId: null,
    activeRunId: null,
    status: "completed",
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    latestUserMessageAt: null,
    hasActionableProposedPlan: false,
    itemCount: 0,
    visibleItemCount: 0,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    deletedAt: null,
    ...overrides,
  };
}

function resetState() {
  state.tasks = [];
  state.subagents = [];
  state.childThreads = [];
  state.activeProject = teamProject;
  state.headCalls = 0;
  state.closeCalls = [];
  state.cleanupCalls = [];
  state.cleanupFails = false;
  state.cleanupResult = { cleaned: [], retained: [] };
}

it("shows multi-task capsule with +N and agent count, and avoids cross-repo HEAD/PR prefill", async () => {
  resetState();
  const childWt = ThreadId.make("child-wt-1");
  state.tasks = [
    makeTask({
      id: 67,
      title: "T3 Code Track C",
      repo: "t3code",
      projectId: t3ProjectId,
      updatedAt: "2026-12-01T10:05:00.000Z",
    }),
    makeTask({
      id: 68,
      title: "Team Docs",
      repo: "team",
      projectId: teamProjectId,
      updatedAt: "2026-12-01T10:00:00.000Z",
    }),
  ];
  state.subagents = [
    makeSubagent({
      id: NodeId.make("s1"),
      childThreadId: childWt,
      taskboardTaskId: 67,
      status: "completed",
    }),
    makeSubagent({
      id: NodeId.make("s2"),
      childThreadId: ThreadId.make("child-running"),
      taskboardTaskId: 68,
      status: "running",
    }),
  ];
  state.childThreads = [makeShell({ id: childWt, worktreePath: "/tmp/wt-worker" })];
  state.cleanupResult = { cleaned: [childWt], retained: [] };

  await using screen = await render(
    <ToastProvider timeout={0}>
      <ThreadTaskboardCapsule
        activeThreadEnvironmentId={envId}
        activeThreadId={threadId}
        activeThreadTitle="Control thread"
        activeProject={teamProject}
        visiblePullRequests={[teamPr]}
        gitStatusCwd="/Users/dev/team"
      />
    </ToastProvider>,
    { router: "/env-local/thread-main" },
  );

  await expect.element(screen.getByText("#67")).toBeVisible();
  await expect.element(screen.getByText("+1")).toBeVisible();
  await expect.element(screen.getByText("1")).toBeVisible();

  // Open multi-task dropdown and verify switching works
  await screen.getByRole("button", { name: /Task #67 and 1 more task/ }).click();
  await expect.element(page.getByText("Team Docs")).toBeVisible();

  // Close task #67 (t3code) from team thread -> must NOT prefill team's PR or HEAD!
  await page.getByRole("button", { name: "Close task #67" }).click();

  await expect.element(page.getByLabelText("Completion summary")).toBeVisible();
  expect(state.headCalls).toBe(0);
  await expect.element(page.getByLabelText("Pull request URL")).toHaveValue("");
  await expect.element(page.getByLabelText("Commit SHA")).toHaveValue("");

  await userEvent.type(page.getByLabelText("Completion summary"), "Merged Track C");
  await page.getByRole("button", { name: "Confirm close" }).click();

  await vi.waitFor(() => {
    expect(state.closeCalls).toHaveLength(1);
    expect(state.cleanupCalls).toHaveLength(1);
  });
  expect(state.closeCalls[0]).toMatchObject({
    environmentId: envId,
    input: {
      id: 67,
      summary: "Merged Track C",
      expectedCurrentThreadId: threadId,
    },
  });
  expect(state.cleanupCalls[0]).toEqual({
    environmentId: envId,
    input: { threadIds: [childWt] },
  });
  await expect.element(page.getByText("Task #67 closed")).toBeVisible();
  await expect.element(page.getByText("Cleaned up 1 merged worktree")).toBeVisible();
});

it("auto-fills HEAD and PR when task repository matches PR repository, and clears unedited defaults if repo match changes", async () => {
  resetState();
  state.tasks = [
    makeTask({ id: 67, title: "T3 Code Track C", repo: "t3code", projectId: t3ProjectId }),
  ];

  const matchingPr: ThreadPullRequestLink = {
    ...teamPr,
    repository: "acme/t3code",
    url: "https://github.com/acme/t3code/pull/99",
    number: 99,
  };

  await using screen = await render(
    <ToastProvider timeout={0}>
      <ThreadTaskboardCapsule
        activeThreadEnvironmentId={envId}
        activeThreadId={threadId}
        activeThreadTitle="T3 Code thread"
        activeProject={t3Project}
        visiblePullRequests={[matchingPr]}
        gitStatusCwd="/Users/dev/t3code"
      />
    </ToastProvider>,
    { router: "/env-local/thread-main" },
  );

  await screen.getByRole("button", { name: "Close" }).click();

  await vi.waitFor(() => expect(state.headCalls).toBe(1));
  await expect
    .element(page.getByLabelText("Pull request URL"))
    .toHaveValue("https://github.com/acme/t3code/pull/99");
  await expect.element(page.getByLabelText("Commit SHA")).toHaveValue("abc1234deadbeef");

  // While dialog is open, PR changes to another repository -> unedited PR URL clears
  await screen.rerender(
    <ToastProvider timeout={0}>
      <ThreadTaskboardCapsule
        activeThreadEnvironmentId={envId}
        activeThreadId={threadId}
        activeThreadTitle="T3 Code thread"
        activeProject={t3Project}
        visiblePullRequests={[
          { ...matchingPr, repository: "acme/api", url: "https://github.com/acme/api/pull/55" },
        ]}
        gitStatusCwd="/Users/dev/t3code"
      />
    </ToastProvider>,
  );

  await expect.element(page.getByLabelText("Pull request URL")).toHaveValue("");

  // Switching thread project to team while dialog is open -> unedited HEAD SHA clears too
  await screen.rerender(
    <ToastProvider timeout={0}>
      <ThreadTaskboardCapsule
        activeThreadEnvironmentId={envId}
        activeThreadId={threadId}
        activeThreadTitle="T3 Code thread"
        activeProject={teamProject}
        visiblePullRequests={[teamPr]}
        gitStatusCwd="/Users/dev/team"
      />
    </ToastProvider>,
  );

  await expect.element(page.getByLabelText("Commit SHA")).toHaveValue("");
  await expect.element(page.getByLabelText("Pull request URL")).toHaveValue("");
});

it("shows warning toast when cleanupTaskWorktrees fails after closing", async () => {
  resetState();
  const childWt = ThreadId.make("child-wt-1");
  state.tasks = [makeTask({ id: 67, title: "Team task", repo: "team", projectId: teamProjectId })];
  state.subagents = [
    makeSubagent({
      id: NodeId.make("s1"),
      childThreadId: childWt,
      taskboardTaskId: 67,
      status: "completed",
    }),
  ];
  state.childThreads = [
    makeShell({ id: childWt, projectId: teamProjectId, worktreePath: "/tmp/wt-worker" }),
  ];
  state.cleanupFails = true;

  await using screen = await render(
    <ToastProvider timeout={0}>
      <ThreadTaskboardCapsule
        activeThreadEnvironmentId={envId}
        activeThreadId={threadId}
        activeThreadTitle="Team thread"
        activeProject={teamProject}
        visiblePullRequests={[]}
        gitStatusCwd="/Users/dev/team"
      />
    </ToastProvider>,
    { router: "/env-local/thread-main" },
  );

  await screen.getByRole("button", { name: "Close" }).click();
  await userEvent.type(page.getByLabelText("Completion summary"), "Done");
  await page.getByRole("button", { name: "Confirm close" }).click();

  await vi.waitFor(() => expect(state.cleanupCalls).toHaveLength(1));
  await expect.element(page.getByText("Task #67 closed")).toBeVisible();
  await expect
    .element(page.getByText("Task closed, but worktree cleanup check failed"))
    .toBeVisible();
});
