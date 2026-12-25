import "~/index.css";
import { emptyTaskboardLinkSummary, type TaskboardTask } from "@t3tools/contracts/taskboard";
import { EnvironmentId, NodeId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { OrchestrationV2Subagent } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import { buildSessionTaskTree } from "@t3tools/client-runtime/taskboard";
import { expect, it } from "vite-plus/test";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { render } from "../../test/render";
import { ToastProvider } from "~/components/ui/toast";
import { ThreadTaskboardCapsuleContent } from "./ThreadTaskboardCapsule";
import { ThreadTaskCardPanel } from "./ThreadTaskCardPanel";
import { selectThreadPanelOpen, useRightPanelStore } from "~/rightPanelStore";

const envId = EnvironmentId.make("env-local");
const threadId = ThreadId.make("thread-main");
const t3ProjectId = ProjectId.make("proj-t3code");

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

function makeTask(
  overrides: Partial<TaskboardTask> & { id: number; title: string },
): TaskboardTask {
  return {
    description: "",
    status: "doing",
    repo: "t3code",
    projectId: t3ProjectId,
    canvasId: null,
    parkReason: "",
    nextStep: "",
    currentThreadId: threadId,
    currentThreadTitle: "Control thread",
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

function makeSubagent(
  overrides: Partial<OrchestrationV2Subagent> & { id: NodeId },
): OrchestrationV2Subagent {
  return {
    threadId,
    runId: null,
    parentNodeId: NodeId.make("parent"),
    origin: "app_owned",
    createdBy: "agent",
    driver: ProviderDriverKind.make("codex"),
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerThreadId: null,
    childThreadId: null,
    nativeTaskRef: null,
    prompt: "work",
    title: "work",
    model: null,
    status: "running",
    result: null,
    startedAt: null,
    completedAt: null,
    updatedAt: DateTime.makeUnsafe("2026-12-01T10:00:00.000Z"),
    ...overrides,
  };
}

it("shows compact active count in capsule and opens the panel highlighting the task card", async () => {
  const tasks = [
    makeTask({
      id: 67,
      title: "T3 Code Track C",
      nextStep: "补齐回归测试",
      updatedAt: "2026-12-01T10:05:00.000Z",
    }),
    makeTask({
      id: 68,
      title: "Team Docs",
      status: "done",
      currentThreadId: threadId,
      closedThreadId: threadId,
      updatedAt: "2026-12-01T10:00:00.000Z",
    }),
  ];
  const subagents = [
    makeSubagent({ id: NodeId.make("s1"), taskboardTaskId: 67, status: "running" }),
  ];
  const tree = buildSessionTaskTree({
    environmentId: envId,
    threadId,
    tasks,
    subagents,
    childThreads: [],
    projects: [t3Project],
  });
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
      <ThreadTaskboardCapsuleContent
        activeThreadEnvironmentId={envId}
        activeThreadId={threadId}
        taskTree={tree}
      />
      <ThreadTaskCardPanel
        environmentId={envId}
        threadId={threadId}
        taskTree={{ ...tree, allTasks: tasks }}
        enabled={false}
      />
      <ThreadTaskCardPanel
        environmentId={envId}
        threadId={threadId}
        taskTree={{ ...tree, allTasks: tasks }}
      />
    </ToastProvider>,
    { router: "/env-local/thread-main" },
  );

  const capsule = screen.getByRole("button", { name: "Task #67 and 1 more task" });
  expect(capsule.element().textContent).toContain("Active 1");
  expect(screen.container.textContent).toContain("补齐回归测试");
  expect(screen.container.textContent).toContain("Done (1)");

  expect(panelOpen()).toBe(false);
  await capsule.click();
  expect(panelOpen()).toBe(true);
  expect(screen.container.querySelector("[aria-current='true']")?.textContent).toContain(
    "T3 Code Track C",
  );
});

it("shows 要你定 ahead of 在做 when agents need the user", async () => {
  const tasks = [makeTask({ id: 67, title: "T3 Code Track C" })];
  const subagents = [
    makeSubagent({ id: NodeId.make("s1"), taskboardTaskId: 67, status: "running" }),
    makeSubagent({ id: NodeId.make("s2"), taskboardTaskId: 67, status: "waiting" }),
  ];
  const tree = buildSessionTaskTree({
    environmentId: envId,
    threadId,
    tasks,
    subagents,
    childThreads: [],
    projects: [t3Project],
  });

  await using screen = await render(
    <ToastProvider timeout={0}>
      <ThreadTaskboardCapsuleContent
        activeThreadEnvironmentId={envId}
        activeThreadId={threadId}
        taskTree={tree}
      />
    </ToastProvider>,
    { router: "/env-local/thread-main" },
  );

  expect(screen.getByRole("button", { name: "Task #67" }).element().textContent).toBe(
    "Needs you 1 · Active 1",
  );
});
