import "~/index.css";
import { emptyTaskboardLinkSummary, type TaskboardTask } from "@t3tools/contracts/taskboard";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { ToastProvider } from "~/components/ui/toast";
import { render } from "../../test/render";
import { taskboardEnvironment } from "./taskboardAtoms";
import { useTaskQuickAction } from "./useTaskQuickAction";

const environmentId = EnvironmentId.make("environment-board");
const parked: TaskboardTask = {
  id: 7,
  title: "Ship the board",
  description: "",
  status: "parked",
  repo: "",
  projectId: "",
  canvasId: null,
  parkReason: "Waiting for review",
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
};

function Board() {
  const [task, setTask] = useState(parked);
  const onQuickAction = useTaskQuickAction(environmentId, [task]);
  return (
    <>
      <output>{task.status}</output>
      <button
        type="button"
        onClick={() =>
          void onQuickAction(7, "done").then(() => setTask({ ...task, status: "done" }))
        }
      >
        Mark done
      </button>
      <button type="button" onClick={() => setTask({ ...task, status: "doing" })}>
        Agent reopens
      </button>
    </>
  );
}

it("marks a task done in one click and restores its exact state with Undo", async () => {
  using update = vi
    .spyOn(taskboardEnvironment.update, "run")
    .mockReturnValue(Effect.succeed({} as never));
  await using screen = await render(
    <ToastProvider timeout={0}>
      <Board />
    </ToastProvider>,
  );
  await screen.getByRole("button", { name: "Mark done" }).click();
  await expect.element(page.getByText("Task marked done")).toBeVisible();
  await expect.element(page.getByText("done", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => update.mock.calls.length).toBe(2);
  expect(update.mock.calls[1]![1]).toMatchObject({
    environmentId,
    input: { id: 7, status: "parked", parkReason: "Waiting for review", closeSummary: "" },
  });
});

it("does not undo over a later change", async () => {
  using update = vi
    .spyOn(taskboardEnvironment.update, "run")
    .mockReturnValue(Effect.succeed({} as never));
  await using screen = await render(
    <ToastProvider timeout={0}>
      <Board />
    </ToastProvider>,
  );
  await screen.getByRole("button", { name: "Mark done" }).click();
  await expect.element(page.getByText("done", { exact: true })).toBeVisible();
  await screen.getByRole("button", { name: "Agent reopens" }).click();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.element(page.getByText(/Task #7 has changed since/)).toBeVisible();
  expect(update).toHaveBeenCalledTimes(1);
});
