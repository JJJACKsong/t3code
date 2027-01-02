import "~/index.css";
import { RegistryContext } from "@effect/atom-react";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { environmentThreadDetails } from "../state/threads";
import { useSessionTaskTree } from "./useSessionTaskTree";
import { emptyTaskboardLinkSummary, type TaskboardTask } from "@t3tools/contracts/taskboard";
import {
  EnvironmentId,
  GitRefName,
  NodeId,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type {
  OrchestrationV2Subagent,
  OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import type { ThreadPullRequestLink } from "@t3tools/contracts/threadPullRequest";
import * as Effect from "effect/Effect";
import * as DateTime from "effect/DateTime";
import { buildSessionTaskTree } from "@t3tools/client-runtime/taskboard";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { render } from "../../test/render";
import { ToastProvider } from "~/components/ui/toast";
import { QuickCloseCommandsContext } from "./TaskboardQuickCloseDialog";
import { ThreadTaskboardCapsuleContent } from "./ThreadTaskboardCapsule";
import { ThreadTaskCardPanelContent } from "./ThreadTaskCardPanel";
import { selectThreadPanelOpen, useRightPanelStore } from "~/rightPanelStore";
import type { ContextType } from "react";

const envId = EnvironmentId.make("env-local");
const threadId = ThreadId.make("thread-main");
const teamProjectId = ProjectId.make("proj-team");
const t3ProjectId = ProjectId.make("proj-t3code");

it("does not subscribe to a local draft when the task tree is disabled", async () => {
  const registry = AtomRegistry.make();
  const ref = { environmentId: envId, threadId: ThreadId.make("unsent") };
  const detail = environmentThreadDetails.quietThreadAtom(ref);
  function DraftTree() {
    const tree = useSessionTaskTree({ ...ref, enabled: false });
    return <span>{tree.isEmpty ? "empty" : "populated"}</span>;
  }
  await using screen = await render(
    <RegistryContext.Provider value={registry}>
      <DraftTree />
    </RegistryContext.Provider>,
  );
  await expect.element(screen.getByText("empty")).toBeVisible();
  expect(registry.getNodes().has(detail)).toBe(false);
});

const state = {
  tasks: [] as TaskboardTask[],
  subagents: [] as OrchestrationV2Subagent[],
  childThreads: [] as OrchestrationV2ThreadShell[],
  headCalls: 0,
  closeCalls: [] as unknown[],
  cleanupCalls: [] as unknown[],
  cleanupFails: false,
  cleanupResult: {
    cleaned: [] as ThreadId[],
    retained: [] as Array<{ threadId: ThreadId; branch: string | null; reason: string }>,
  },
};

const commands: ContextType<typeof QuickCloseCommandsContext> = {
  head: {
    label: "head",
    run: () =>
      Effect.sync(() => {
        state.headCalls += 1;
        return { commitSha: "abc1234deadbeef" };
      }),
  },
  close: {
    label: "close",
    run: (_, payload) =>
      Effect.sync(() => {
        state.closeCalls.push(payload);
      }),
  },
  cleanup: {
    label: "cleanup",
    run: (_, payload) =>
      Effect.suspend(() => {
        state.cleanupCalls.push(payload);
        return state.cleanupFails
          ? Effect.fail({ _tag: "CleanupRpcError", message: "Cleanup RPC failed" })
          : Effect.succeed(state.cleanupResult);
      }),
  },
};

/** The header capsule beside the task tree it points at, as a thread shows them. */
function ThreadTaskboardCapsule(props: {
  readonly activeThreadEnvironmentId: EnvironmentId;
  readonly activeThreadId: ThreadId;
  readonly activeThreadTitle: string;
  readonly activeProject: EnvironmentProject;
  readonly visiblePullRequests: ReadonlyArray<ThreadPullRequestLink>;
  readonly gitStatusCwd: string;
}) {
  const projects = [teamProject, t3Project];
  const tree = buildSessionTaskTree({
    environmentId: props.activeThreadEnvironmentId,
    threadId: props.activeThreadId,
    tasks: state.tasks,
    subagents: state.subagents,
    childThreads: state.childThreads,
    projects,
  });
  return (
    <QuickCloseCommandsContext value={commands}>
      <ThreadTaskboardCapsuleContent
        activeThreadEnvironmentId={props.activeThreadEnvironmentId}
        activeThreadId={props.activeThreadId}
        taskTree={tree}
      />
      <ThreadTaskCardPanelContent
        environmentId={props.activeThreadEnvironmentId}
        threadId={props.activeThreadId}
        threadTitle={props.activeThreadTitle}
        density="full"
        taskTree={tree}
        allTasks={state.tasks}
        parentThread={{ projectId: props.activeProject.id, worktreePath: null }}
        parentProject={props.activeProject}
        projects={projects}
        visiblePullRequests={props.visiblePullRequests}
        gitStatusCwd={props.gitStatusCwd}
        providersByEnvironment={new Map()}
        providerEntries={[]}
        operateDenied={false}
        interruptTurn={async () => ({ _tag: "Success" })}
      />
    </QuickCloseCommandsContext>
  );
}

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
  state.headCalls = 0;
  state.closeCalls = [];
  state.cleanupCalls = [];
  state.cleanupFails = false;
  state.cleanupResult = { cleaned: [], retained: [] };
}

it("shows status only, and every click opens the task tree at its task", async () => {
  resetState();
  state.tasks = [
    makeTask({ id: 67, title: "T3 Code Track C", updatedAt: "2026-12-01T10:05:00.000Z" }),
    makeTask({ id: 68, title: "Team Docs", updatedAt: "2026-12-01T10:00:00.000Z" }),
  ];
  state.subagents = [
    makeSubagent({
      id: NodeId.make("s1"),
      childThreadId: ThreadId.make("child-running"),
      taskboardTaskId: 67,
      status: "running",
    }),
    makeSubagent({
      id: NodeId.make("s2"),
      childThreadId: ThreadId.make("child-running-2"),
      taskboardTaskId: 68,
      status: "running",
    }),
  ];
  const threadRef = { environmentId: envId, threadId };
  const panelOpen = () =>
    selectThreadPanelOpen(
      useRightPanelStore.getState().threadPanelVisibilityByThreadKey,
      threadRef,
      "popover",
    );
  using _panel = {
    [Symbol.dispose]: () =>
      useRightPanelStore.getState().setThreadPanelOpen(threadRef, "popover", false),
  };

  await using screen = await render(
    <ToastProvider timeout={0}>
      <ThreadTaskboardCapsule
        activeThreadEnvironmentId={envId}
        activeThreadId={threadId}
        activeThreadTitle="Control thread"
        activeProject={t3Project}
        visiblePullRequests={[]}
        gitStatusCwd="/Users/dev/t3code"
      />
    </ToastProvider>,
    { router: "/env-local/thread-main" },
  );

  const capsule = screen.getByRole("button", { name: "Task #67 and 1 more task" });
  const badge = capsule.element().querySelector("[data-slot='capsule-agent-badge']");
  // Nothing waits on the user, so the badge counts running agents in a neutral tone.
  expect(badge?.getAttribute("data-tone")).toBe("running");
  expect(badge?.textContent).toBe("2");

  expect(panelOpen()).toBe(false);
  await capsule.click();
  expect(panelOpen()).toBe(true);
  const located = screen.container.querySelector("[aria-current='true']");
  expect(located?.textContent).toContain("T3 Code Track C");

  // A second click is the same action, not a toggle that hides what it just showed.
  await capsule.click();
  expect(panelOpen()).toBe(true);
});

it("counts agents that need the user ahead of running ones, in the warning tone", async () => {
  resetState();
  state.tasks = [makeTask({ id: 67, title: "T3 Code Track C" })];
  state.subagents = [
    makeSubagent({
      id: NodeId.make("s1"),
      childThreadId: ThreadId.make("child-running"),
      taskboardTaskId: 67,
      status: "running",
    }),
    makeSubagent({
      id: NodeId.make("s2"),
      childThreadId: ThreadId.make("child-running-2"),
      taskboardTaskId: 67,
      status: "running",
    }),
    makeSubagent({
      id: NodeId.make("s3"),
      childThreadId: ThreadId.make("child-waiting"),
      taskboardTaskId: 67,
      status: "waiting",
    }),
  ];

  await using screen = await render(
    <ToastProvider timeout={0}>
      <ThreadTaskboardCapsule
        activeThreadEnvironmentId={envId}
        activeThreadId={threadId}
        activeThreadTitle="Control thread"
        activeProject={t3Project}
        visiblePullRequests={[]}
        gitStatusCwd="/Users/dev/t3code"
      />
    </ToastProvider>,
    { router: "/env-local/thread-main" },
  );

  const badge = screen
    .getByRole("button", { name: "Task #67" })
    .element()
    .querySelector("[data-slot='capsule-agent-badge']");
  expect(badge?.getAttribute("data-tone")).toBe("attention");
  expect(badge?.textContent).toBe("1");
});

it("completes a task from the tree without cross-repo HEAD/PR prefill", async () => {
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

  await expect.element(screen.getByText("+1")).toBeVisible();

  // Close task #67 (t3code) from team thread -> must NOT prefill team's PR or HEAD!
  await screen.getByRole("button", { name: "Complete task #67…" }).click();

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

  await screen.getByRole("button", { name: "Complete task #67…" }).click();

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

  await screen.getByRole("button", { name: "Complete task #67…" }).click();
  await userEvent.type(page.getByLabelText("Completion summary"), "Done");
  await page.getByRole("button", { name: "Confirm close" }).click();

  await vi.waitFor(() => expect(state.cleanupCalls).toHaveLength(1));
  await expect.element(page.getByText("Task #67 closed")).toBeVisible();
  await expect
    .element(page.getByText("Task closed, but worktree cleanup check failed"))
    .toBeVisible();
});
