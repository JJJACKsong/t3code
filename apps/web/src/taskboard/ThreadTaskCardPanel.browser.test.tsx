import "~/index.css";
import {
  buildSessionTaskTree,
  type SessionTaskTreeProject,
} from "@t3tools/client-runtime/taskboard";
import {
  emptyTaskboardLinkSummary,
  type TaskboardActivityItem,
  type TaskboardTask,
} from "@t3tools/contracts/taskboard";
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
import * as DateTime from "effect/DateTime";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { ToastProvider } from "~/components/ui/toast";
import { render } from "../../test/render";

import {
  ThreadTaskCardPanelContent,
  type ThreadTaskCardPanelContentProps,
  type ThreadTaskCardPanelProps,
} from "./ThreadTaskCardPanel";

const stopCalls: unknown[] = [];
function ThreadTaskCardPanel(
  props: ThreadTaskCardPanelProps &
    Pick<ThreadTaskCardPanelContentProps, "activityItems" | "remoteSubagents" | "nowMs">,
) {
  return (
    <ThreadTaskCardPanelContent
      {...props}
      providersByEnvironment={new Map()}
      providerEntries={[]}
      operateDenied={false}
      interruptTurn={async (payload) => {
        stopCalls.push(payload);
        return { _tag: "Success" };
      }}
    />
  );
}

const environmentId = EnvironmentId.make("env-local");
const threadId = ThreadId.make("thread-main");
const teamProjectId = ProjectId.make("proj-team");
const t3ProjectId = ProjectId.make("proj-t3code");

const projects: ReadonlyArray<SessionTaskTreeProject> = [
  {
    id: teamProjectId,
    environmentId,
    title: "team",
    workspaceRoot: "/Users/dev/team",
    repositoryIdentity: null,
  },
  {
    id: t3ProjectId,
    environmentId,
    title: "t3code",
    workspaceRoot: "/Users/dev/t3code",
    repositoryIdentity: null,
  },
];

function makeTask(overrides: Partial<TaskboardTask> = {}): TaskboardTask {
  return {
    id: 67,
    title: "Track C UI",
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
    childThreadId: ThreadId.make("child-1"),
    nativeTaskRef: null,
    prompt: "Build tree",
    title: "Build task tree card",
    model: "gpt-5.4",
    status: "running",
    result: null,
    startedAt: now,
    completedAt: null,
    updatedAt: now,
    ...overrides,
  };
}

function makeChildShell(
  overrides: Partial<OrchestrationV2ThreadShell> = {},
): OrchestrationV2ThreadShell {
  const now = DateTime.makeUnsafe("2026-12-01T10:00:00.000Z");
  const id = overrides.id ?? ThreadId.make("child-1");
  return {
    createdBy: "agent",
    creationSource: "mcp",
    id,
    projectId: t3ProjectId,
    title: "Child",
    providerInstanceId: ProviderInstanceId.make("codex"),
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: GitRefName.make("feat/task-tree"),
    worktreePath: "/tmp/wt-1",
    lineage: { parentThreadId: threadId, relationshipToParent: "subagent", rootThreadId: threadId },
    forkedFrom: null,
    activeProviderThreadId: null,
    latestRunId: null,
    activeRunId: null,
    status: "running",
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

it("renders unified task cards with nextStep, subagent trees, branch badges, recoveryCount, unbound dispatches, completed section, and today timeline", async () => {
  stopCalls.length = 0;
  const childMain = ThreadId.make("child-main");
  const childAdhoc = ThreadId.make("child-adhoc");
  const childDone = ThreadId.make("child-done");
  const localZone = DateTime.zoneMakeLocal();
  const todayMilestone = DateTime.makeZonedUnsafe(
    { year: 2026, month: 12, day: 25, hour: 9, minute: 30 },
    { timeZone: localZone, adjustForTimeZone: true },
  );
  const todayNow = DateTime.makeZonedUnsafe(
    { year: 2026, month: 12, day: 25, hour: 12, minute: 0 },
    { timeZone: localZone, adjustForTimeZone: true },
  );

  const tree = buildSessionTaskTree({
    environmentId,
    threadId,
    tasks: [
      makeTask({
        id: 67,
        title: "Track C UI",
        nextStep: "Run memory benchmark",
        linkSummary: {
          ...emptyTaskboardLinkSummary(),
          unresolvedBlockerIds: [66],
        },
      }),
      makeTask({
        id: 60,
        title: "Completed prelude",
        status: "done",
        currentThreadId: "",
        closedThreadId: threadId,
      }),
    ],
    subagents: [
      makeSubagent({
        id: NodeId.make("sub-main"),
        childThreadId: childMain,
        taskboardTaskId: 67,
        recoveryCount: 2,
        title: "Implement tree card",
        status: "running",
      }),
      makeSubagent({
        id: NodeId.make("sub-adhoc"),
        childThreadId: childAdhoc,
        title: "Investigate flaky test",
        status: "waiting",
      }),
      makeSubagent({
        id: NodeId.make("sub-done"),
        childThreadId: childDone,
        taskboardTaskId: 67,
        title: "Finished helper",
        status: "completed",
      }),
    ],
    childThreads: [
      makeChildShell({
        id: childMain,
        projectId: t3ProjectId,
        branch: GitRefName.make("feat/task-tree"),
        worktreePath: "/tmp/wt-main",
      }),
      makeChildShell({
        id: childAdhoc,
        projectId: teamProjectId,
        branch: null,
        worktreePath: null,
      }),
    ],
    projects,
  });

  const activities: ReadonlyArray<TaskboardActivityItem> = [
    {
      id: 901,
      taskId: 60,
      taskTitle: "Completed prelude",
      taskStatus: "done",
      kind: "close",
      actor: "agent",
      threadId: "",
      threadTitle: "",
      envId: "",
      repo: "t3code",
      commitSha: "",
      prUrl: "",
      message: "Shipped prelude",
      signal: "shipped",
      createdAt: DateTime.formatIso(todayMilestone),
    },
  ];

  await using screen = await render(
    <ToastProvider timeout={0}>
      <ThreadTaskCardPanel
        environmentId={environmentId}
        threadId={threadId}
        threadTitle="Main"
        density="full"
        taskTree={tree}
        parentThread={{ projectId: teamProjectId, worktreePath: null }}
        parentProject={projects[0]!}
        projects={projects}
        visiblePullRequests={[]}
        gitStatusCwd="/Users/dev/team"
        activityItems={activities}
        nowMs={DateTime.toEpochMillis(todayNow)}
      />
    </ToastProvider>,
    { router: "/env-local/thread-main" },
  );

  await expect.element(screen.getByTestId("thread-task-card-panel")).toBeVisible();
  await expect.element(screen.getByText("In progress")).toBeVisible();
  await expect.element(screen.getByText("2 running")).toBeVisible();
  await expect.element(screen.getByText("1 attention")).toBeVisible();
  await expect.element(screen.getByText("#67")).toBeVisible();
  await expect.element(screen.getByText("Track C UI")).toBeVisible();
  await expect.element(screen.getByText("Run memory benchmark")).toBeVisible();
  await expect.element(screen.getByText("Waiting on #66")).toBeVisible();
  await expect.element(screen.getByText("Implement tree card")).toBeVisible();
  await expect.element(screen.getByText("feat/task-tree")).toBeVisible();
  await expect.element(screen.getByText("Recovered 2x")).toBeVisible();
  await expect.element(screen.getByText("Ad-hoc dispatches")).toBeVisible();
  await expect.element(screen.getByText("Investigate flaky test")).toBeVisible();
  await expect.element(screen.getByText("Today")).toBeVisible();
  await expect.element(screen.getByText("Completed prelude")).toBeVisible();

  // Completed section starts collapsed (only today timeline shows Completed prelude above)
  const completedToggle = screen.getByRole("button", { name: /Completed \(2\)/ });
  await expect.element(completedToggle).toBeVisible();
  await expect.element(page.getByText("Finished helper")).not.toBeInTheDocument();

  await completedToggle.click();
  await expect.element(page.getByText("Finished helper")).toBeVisible();
});

it("allows stopping a running app_owned subagent directly from the unified task card", async () => {
  stopCalls.length = 0;
  const childMain = ThreadId.make("child-main");
  const tree = buildSessionTaskTree({
    environmentId,
    threadId,
    tasks: [makeTask({ id: 67, title: "Track C UI" })],
    subagents: [
      makeSubagent({
        id: NodeId.make("sub-main"),
        childThreadId: childMain,
        taskboardTaskId: 67,
        title: "Running worker",
        status: "running",
      }),
    ],
    childThreads: [makeChildShell({ id: childMain })],
    projects,
  });

  await using screen = await render(
    <ToastProvider timeout={0}>
      <ThreadTaskCardPanel
        environmentId={environmentId}
        threadId={threadId}
        threadTitle="Main"
        density="full"
        taskTree={tree}
        parentThread={{ projectId: teamProjectId, worktreePath: null }}
        parentProject={projects[0]!}
        projects={projects}
        visiblePullRequests={[]}
        gitStatusCwd={null}
      />
    </ToastProvider>,
  );

  await screen.getByRole("button", { name: "Stop subagent Running worker" }).click({ force: true });

  await vi.waitFor(() => {
    expect(stopCalls).toEqual([
      {
        environmentId,
        input: { threadId, subagentId: NodeId.make("sub-main") },
      },
    ]);
  });
});

it("blocks stale quick-close when task is reassigned or deleted while dialog is open", async () => {
  const initialTask = makeTask({ id: 67, title: "Track C UI" });
  const initialTree = buildSessionTaskTree({
    environmentId,
    threadId,
    tasks: [initialTask],
    subagents: [],
    projects,
  });

  await using screen = await render(
    <ToastProvider timeout={0}>
      <ThreadTaskCardPanel
        environmentId={environmentId}
        threadId={threadId}
        threadTitle="Main"
        density="full"
        taskTree={initialTree}
        allTasks={[initialTask]}
        parentThread={{ projectId: teamProjectId, worktreePath: null }}
        parentProject={projects[0]!}
        projects={projects}
        visiblePullRequests={[]}
        gitStatusCwd={null}
      />
    </ToastProvider>,
  );

  await screen.getByRole("button", { name: "Complete task #67…" }).click({ force: true });
  await expect.element(page.getByLabelText("Completion summary")).toBeVisible();
  await userEvent.type(page.getByLabelText("Completion summary"), "Done");
  await expect.element(page.getByRole("button", { name: "Confirm close" })).toBeEnabled();

  const reassignedTask = makeTask({
    id: 67,
    title: "Track C UI",
    currentThreadId: ThreadId.make("other-thread"),
  });
  const updatedTree = buildSessionTaskTree({
    environmentId,
    threadId,
    tasks: [reassignedTask],
    subagents: [],
    projects,
  });

  await screen.rerender(
    <ToastProvider timeout={0}>
      <ThreadTaskCardPanel
        environmentId={environmentId}
        threadId={threadId}
        threadTitle="Main"
        density="full"
        taskTree={updatedTree}
        allTasks={[reassignedTask]}
        parentThread={{ projectId: teamProjectId, worktreePath: null }}
        parentProject={projects[0]!}
        projects={projects}
        visiblePullRequests={[]}
        gitStatusCwd={null}
      />
    </ToastProvider>,
  );

  await expect
    .element(page.getByText("Task #67 is no longer claimed by this thread."))
    .toBeVisible();
  await expect.element(page.getByRole("button", { name: "Confirm close" })).toBeDisabled();

  await screen.rerender(
    <ToastProvider timeout={0}>
      <ThreadTaskCardPanel
        environmentId={environmentId}
        threadId={threadId}
        threadTitle="Main"
        density="full"
        taskTree={updatedTree}
        allTasks={[]}
        parentThread={{ projectId: teamProjectId, worktreePath: null }}
        parentProject={projects[0]!}
        projects={projects}
        visiblePullRequests={[]}
        gitStatusCwd={null}
      />
    </ToastProvider>,
  );

  await expect
    .element(page.getByText("Task #67 was deleted or is no longer available."))
    .toBeVisible();
  await expect.element(page.getByRole("button", { name: "Confirm close" })).toBeDisabled();
});

it("collapses to summary row in essential density", async () => {
  const tree = buildSessionTaskTree({
    environmentId,
    threadId,
    tasks: [makeTask({ id: 67, title: "Track C UI" })],
    subagents: [makeSubagent({ taskboardTaskId: 67, status: "running" })],
    projects,
  });

  await using screen = await render(
    <ThreadTaskCardPanel
      environmentId={environmentId}
      threadId={threadId}
      threadTitle="Main"
      density="essential"
      taskTree={tree}
      parentThread={{ projectId: teamProjectId, worktreePath: null }}
      parentProject={projects[0]!}
      projects={projects}
      visiblePullRequests={[]}
      gitStatusCwd={null}
    />,
  );

  await expect.element(screen.getByText("In progress")).toBeVisible();
  await expect.element(screen.getByText("1 running")).toBeVisible();
  await expect.element(page.getByText("Build task tree card")).not.toBeInTheDocument();
});
