import "~/index.css";
import {
  emptyTaskboardLinkSummary,
  type TaskboardActiveStatus,
  type TaskboardTask,
} from "@t3tools/contracts/taskboard";
import { useNavigateToTaskThread } from "./useLaunchTaskThread";
import { TaskboardTimeline } from "./TaskboardTimeline";
import { EnvironmentId, ThreadId, NodeId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { installFakeEnvironment } from "../../test/fakeEnvironment";
import { openApp } from "../../test/openApp";
import { cdp, userEvent, page } from "vite-plus/test/browser";

import { ToastProvider } from "~/components/ui/toast";
import { render } from "../../test/render";
import { taskboardEnvironment } from "./taskboardAtoms";
import { TaskThreadLinkView } from "./TaskboardCard";
import { TaskboardColumn } from "./TaskboardColumn";
import { useTaskMove } from "./useTaskMove";

const environmentId = EnvironmentId.make("environment-board");
const COLUMNS: ReadonlyArray<typeof TaskboardActiveStatus.Type> = ["todo", "doing", "parked"];

function makeTask(overrides: Partial<TaskboardTask>): TaskboardTask {
  return {
    id: 1,
    title: "Task",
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

const tasks = [
  makeTask({ id: 1, title: "Write the spec", sortOrder: 0 }),
  makeTask({ id: 2, title: "Ship it", sortOrder: 10 }),
  makeTask({
    id: 3,
    title: "Fix the build",
    status: "doing",
    currentThreadId: "thread-build",
    currentThreadTitle: "Build thread",
    commitCount: 2,
    prUrl: "https://github.com/example/repo/pull/42",
  }),
];

const ignore = () => {};

class BoardLocked extends Schema.TaggedError<BoardLocked>()("BoardLocked", {
  message: Schema.String,
}) {}

/** The board's columns over the real move hook, with the server's board held in state. */
function Board({ priority = false }: { priority?: boolean }) {
  const [revision, setRevision] = useState(1);
  const waitingIds = new Set(priority ? [4] : []);
  const boardTasks = priority
    ? [
        tasks[0]!,
        tasks[1]!,
        makeTask({ id: 3, sortOrder: 20 }),
        makeTask({ id: 4, sortOrder: 30, currentThreadId: "pending" }),
        { ...tasks[2]!, id: 6 },
      ]
    : tasks;
  const { tasks: shown, moveTask } = useTaskMove(
    environmentId,
    { tasks: boardTasks, revision },
    waitingIds,
  );
  return (
    <div className="flex flex-col gap-3">
      {COLUMNS.map((status) => (
        <TaskboardColumn
          key={status}
          status={status}
          waitingIds={waitingIds}
          taskThreads={
            priority
              ? (new Map([
                  ["pending", { hasPendingApprovals: true }],
                  [
                    "thread-build",
                    {
                      hasPendingUserInput: true,
                      pendingBackgroundTasks: [{ needsUserAction: true }],
                    },
                  ],
                ]) as never)
              : new Map()
          }
          tasks={shown
            .filter((task) => task.status === status)
            .toSorted(
              (a, b) =>
                Number(waitingIds.has(b.id)) - Number(waitingIds.has(a.id)) ||
                a.sortOrder - b.sortOrder ||
                a.id - b.id,
            )}
          canvasTitleById={new Map()}
          onOpenCanvas={ignore}
          onQuickAction={async () => {}}
          environmentId={environmentId}
          draggingTaskId={null}
          dropTargetStatus={null}
          dropBeforeTaskId={null}
          launchingTaskId={null}
          onOpenTask={ignore}
          onLaunchTask={ignore}
          onNavigateThread={ignore}
          onMoveTask={(taskId, next, beforeId) => void moveTask(taskId, next, beforeId)}
          onDragStartCard={ignore}
          onDragOverCard={ignore}
          onDragOverColumn={ignore}
          onDragLeaveColumn={ignore}
          onDropColumn={(target, event) => {
            const before = (event.target as Element)
              .closest("[data-task-id]")
              ?.getAttribute("data-task-id");
            void moveTask(
              Number(event.dataTransfer.getData("text/plain")),
              target,
              before ? Number(before) : null,
            );
          }}
          onDragEndCard={ignore}
        />
      ))}
      <button type="button" onClick={() => setRevision(revision + 1)}>
        Server answers
      </button>
    </div>
  );
}

function cardIds(container: HTMLElement, status: string): ReadonlyArray<string> {
  return Array.from(
    container.querySelectorAll(`[data-column-status="${status}"] [data-task-id]`),
    (card) => card.getAttribute("data-task-id") ?? "",
  );
}

function renderBoard() {
  return render(
    <ToastProvider timeout={0}>
      <Board />
    </ToastProvider>,
  );
}

it("disables shifts at group edges and keeps the existing waiting indicator for user actions", async () => {
  using reorder = vi.spyOn(taskboardEnvironment.reorder, "run").mockReturnValue(Effect.never);
  await using screen = await render(
    <ToastProvider timeout={0}>
      <Board priority />
    </ToastProvider>,
  );
  await screen.getByRole("button", { name: "Actions for task #1" }).click();
  await expect.element(page.getByRole("menuitem", { name: "Move up" })).toBeDisabled();
  await userEvent.keyboard("{Escape}");
  await screen.getByRole("button", { name: "Actions for task #4" }).click();
  await expect.element(page.getByRole("menuitem", { name: "Move down" })).toBeDisabled();
  await userEvent.keyboard("{Escape}");
  const dataTransfer = new DataTransfer();
  dataTransfer.setData("text/plain", "1");
  screen
    .getByRole("article", { name: /#4 Task/ })
    .element()
    .dispatchEvent(new DragEvent("drop", { bubbles: true, dataTransfer }));
  expect(cardIds(screen.container, "todo")).toEqual(["4", "1", "2", "3"]);
  expect(reorder).not.toHaveBeenCalled();
  await expect
    .element(screen.getByRole("article", { name: /#6 Fix the build/ }).getByText("Waiting for you"))
    .toBeVisible();
});

it("moves a card to another column from its menu and shows it there before the server answers", async () => {
  using reorder = vi.spyOn(taskboardEnvironment.reorder, "run").mockReturnValue(Effect.never);
  await using screen = await renderBoard();

  await screen.getByRole("button", { name: "Actions for task #1" }).click();
  await page.getByRole("menuitem", { name: "In progress" }).click();

  await vi.waitFor(() => expect(cardIds(screen.container, "doing")).toEqual(["3", "1"]));
  expect(cardIds(screen.container, "todo")).toEqual(["2"]);
  expect(reorder.mock.calls[0]?.[1]).toMatchObject({
    environmentId,
    input: { id: 1, status: "doing", orderedIds: [3, 1] },
  });

  // The server's own board replaces the guess, whatever it says.
  await screen.getByRole("button", { name: "Server answers" }).click();
  await vi.waitFor(() => expect(cardIds(screen.container, "doing")).toEqual(["3"]));
});

it("reorders within a column from the menu and puts the card back when the move fails", async () => {
  using reorder = vi
    .spyOn(taskboardEnvironment.reorder, "run")
    .mockReturnValue(Effect.fail(new BoardLocked({ message: "Board is locked" })) as never);
  await using screen = await renderBoard();

  await screen.getByRole("button", { name: "Actions for task #1" }).click();
  await expect.element(page.getByRole("menuitem", { name: "Move up" })).toBeDisabled();
  await page.getByRole("menuitem", { name: "Move down" }).click();

  await vi.waitFor(() => expect(reorder).toHaveBeenCalledOnce());
  expect(reorder.mock.calls[0]?.[1]).toMatchObject({
    input: { id: 1, status: "todo", orderedIds: [2, 1] },
  });
  await vi.waitFor(() => expect(cardIds(screen.container, "todo")).toEqual(["1", "2"]));
  await expect.element(page.getByText("Board is locked")).toBeVisible();
});

it("keeps cards to a title, one line of facts that are not zero, and a quiet Start", async () => {
  await using screen = await renderBoard();

  const todo = screen.getByRole("article", { name: "#1 Write the spec" });
  await expect.element(todo).toBeVisible();
  expect(todo.element().textContent).not.toMatch(/relays|commits/);
  // Start sits on the card without a filled button of its own.
  const start = todo.getByRole("button", { name: "Start" }).element();
  expect(getComputedStyle(start).backgroundColor).toBe("rgba(0, 0, 0, 0)");

  const doing = screen.getByRole("article", { name: "#3 Fix the build" });
  await expect.element(doing.getByText("2 commits")).toBeVisible();
  const pr = doing.getByRole("link", { name: "PR" }).element();
  expect(pr.getAttribute("href")).toBe("https://github.com/example/repo/pull/42");
  const drag = new DragEvent("dragstart", { bubbles: true, cancelable: true });
  expect(pr.dispatchEvent(drag)).toBe(false);
  expect(doing.element().textContent).not.toContain("relays");
  await expect
    .element(doing.getByRole("button", { name: "Status unknown Build thread" }))
    .toBeVisible();
});

it("shows a running thread as a still dot with its run time, not a pulse", async () => {
  await using screen = await render(
    <TaskThreadLinkView
      title="Build thread"
      state="running"
      runStartedAtMs={Date.parse("2026-12-01T12:00:00.000Z")}
      onOpen={ignore}
    />,
  );

  await expect.element(screen.getByRole("img", { name: "Running" })).toBeVisible();
  // The run time ticks by writing its own text, so no ancestor re-renders with it.
  await vi.waitFor(() =>
    expect(screen.getByRole("button").element().lastElementChild?.textContent).toMatch(/\d/),
  );
  expect(screen.container.querySelector("[class*='animate-']")).toBeNull();
});

it("preserves Chinese composition, rapid edits and the caret through board search navigation", async () => {
  using _environment = installFakeEnvironment([]);
  await using app = await openApp("/board?q=ab");
  const field = page.getByRole("textbox", { name: "Search tasks" });
  await expect.element(field).toHaveValue("ab");
  await userEvent.click(field);
  const input = field.element() as HTMLInputElement;
  input.setSelectionRange(1, 1);
  for (const text of ["z", "zhong", "中文"])
    await cdp().send("Input.imeSetComposition", {
      text,
      selectionStart: text.length,
      selectionEnd: text.length,
    });
  await cdp().send("Input.insertText", { text: "中文" });
  await userEvent.keyboard("12345");
  await expect.element(field).toHaveValue("a中文12345b");
  expect(input.selectionStart).toBe(8);
  await app.router.navigate({ to: "/board", search: { q: "elsewhere" } });
  await expect.element(field).toHaveValue("elsewhere");
  app.router.history.back();
  await expect.element(field).toHaveValue("a中文12345b");
});

it("opens the reporting environment from a returned result without a reverse board link", async () => {
  function Timeline() {
    const navigate = useNavigateToTaskThread(environmentId);
    return (
      <TaskboardTimeline
        task={makeTask({ status: "doing" })}
        events={[]}
        environmentId={environmentId}
        remoteWork={[
          {
            id: NodeId.make("job-96"),
            environmentId: EnvironmentId.make("linux"),
            threadId: ThreadId.make("worker"),
            label: "Build box",
            status: "completed",
            summary: "412 tests passed",
            updatedAt: "2026-12-11T09:10:00.000Z",
          },
        ]}
        onNavigateThread={navigate}
      />
    );
  }
  await using screen = await render(<Timeline />);
  const navigate = vi.spyOn(screen.router!, "navigate").mockResolvedValue(undefined);
  await expect.element(screen.getByText("412 tests passed")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: /Build box.*Result returned/ }));
  expect(navigate).toHaveBeenCalledWith({
    to: "/linked/$viaEnvironmentId/$linkedEnvironmentId/$linkedThreadId",
    params: {
      viaEnvironmentId: environmentId,
      linkedEnvironmentId: "linux",
      linkedThreadId: "worker",
    },
  });
});

it("compares latest and prior remote attempts with unstopped and pending request badges", async () => {
  function Timeline() {
    return (
      <TaskboardTimeline
        task={makeTask({ id: 9, status: "doing" })}
        events={[]}
        environmentId={environmentId}
        remoteWork={[
          {
            id: NodeId.make("attempt-new"),
            environmentId: EnvironmentId.make("linux"),
            threadId: ThreadId.make("worker-2"),
            label: "Second try",
            status: "waiting",
            summary: "New candidate ready for review",
            updatedAt: "2026-12-11T09:20:00.000Z",
            startedAt: "2026-12-11T09:15:00.000Z",
            stoppedThere: false,
            pendingRequests: [{ kind: "approval", requestId: "req-1" }],
          },
          {
            id: NodeId.make("attempt-old"),
            environmentId: EnvironmentId.make("linux"),
            threadId: ThreadId.make("worker-1"),
            label: "First try",
            status: "completed",
            summary: "Old draft superseded",
            updatedAt: "2026-12-11T09:05:00.000Z",
            startedAt: "2026-12-11T09:00:00.000Z",
            completedAt: "2026-12-11T09:05:00.000Z",
            stoppedThere: true,
          },
        ]}
        onNavigateThread={vi.fn()}
      />
    );
  }
  await using screen = await render(<Timeline />);
  await expect.element(screen.getByText(/Attempt comparison \(2\)/)).toBeVisible();
  await expect.element(screen.getByText("New candidate ready for review")).toBeVisible();
  await expect.element(screen.getByText("Old draft superseded")).toBeVisible();
  await expect.element(screen.getByText("Not confirmed stopped")).toBeVisible();
  await expect.element(screen.getByText("Approval pending")).toBeVisible();
});
