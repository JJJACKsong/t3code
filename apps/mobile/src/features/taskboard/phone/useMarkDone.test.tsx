// oxlint-disable t3code/no-mock-soup-in-tests -- the hook runs without a native module or a machine
import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { emptyTaskboardLinkSummary, type TaskboardTask } from "@t3tools/contracts/taskboard";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  run: vi.fn(),
  doneHaptic: vi.fn(),
  errorHaptic: vi.fn(),
}));

vi.mock("../../../components/phone/phoneTheme", () => ({
  doneHaptic: mocks.doneHaptic,
  errorHaptic: mocks.errorHaptic,
}));
vi.mock("../../../state/taskboard", () => ({
  taskboardEnvironment: {
    close: { label: "close" },
    update: { label: "update" },
    park: { label: "park" },
    reopen: { label: "reopen" },
  },
}));
vi.mock("@t3tools/client-runtime/state/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@t3tools/client-runtime/state/runtime")>()),
  runAtomCommand: mocks.run,
}));

import type { TaskboardRow } from "../taskboard-mobile";
import { useMarkDone } from "./useMarkDone";

const MAC = EnvironmentId.make("mac");
const task: TaskboardTask = {
  id: 7,
  title: "Water the plants",
  description: "",
  status: "doing",
  repo: "garden",
  projectId: "",
  canvasId: null,
  parkReason: "",
  nextStep: "",
  currentThreadId: "thread-1",
  currentThreadTitle: "Watering",
  closeSummary: "",
  prUrl: "",
  closeCommit: "",
  closedThreadId: "",
  sortOrder: 100,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T01:00:00.000Z",
  closedAt: null,
  relayCount: 0,
  commitCount: 0,
  linkSummary: emptyTaskboardLinkSummary(),
};
const row = {
  key: "mac:7",
  task,
  board: { kind: "direct", environmentId: MAC, label: "Mac" },
} as TaskboardRow;
const closedAt = "2026-01-01T02:00:00.000Z";
const answer = (updatedAt: string) => ({
  _tag: "Success",
  value: { task: { ...task, updatedAt }, events: [], links: [] },
});

function mountHook() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.run.mockReset();
  mocks.doneHaptic.mockReset();
  mocks.errorHaptic.mockReset();
  const page = {
    latest: task as TaskboardTask | undefined,
    onClose: vi.fn(),
    hook: null as unknown as ReturnType<typeof useMarkDone>,
  };
  function Page() {
    page.hook = useMarkDone({ latest: () => page.latest, onClose: page.onClose });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  act(() =>
    root.render(
      createElement(RegistryContext.Provider, { value: AtomRegistry.make() }, createElement(Page)),
    ),
  );
  return {
    page,
    unmount: () => act(() => root.unmount()),
    [Symbol.dispose]() {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    },
  };
}

it("marks a task done once and puts it back as it was", async () => {
  using mounted = mountHook();
  const { page } = mounted;
  let arrive = (_: unknown) => {};
  mocks.run.mockReturnValueOnce(new Promise((resolve) => (arrive = resolve)));
  await act(async () => {
    void page.hook.toggle(row);
    void page.hook.toggle(row);
  });
  expect(mocks.run).toHaveBeenCalledTimes(1);
  expect(mocks.run.mock.calls[0]![1].label).toBe("close");
  expect(mocks.run.mock.calls[0]![2].input).toMatchObject({
    id: 7,
    expectedCurrentThreadId: "thread-1",
  });
  expect(page.hook.isDone(row)).toBe(true);
  expect(page.hook.notice).toBeNull();

  await act(async () => arrive(answer(closedAt)));
  expect(page.hook.notice?.closed?.row).toBe(row);
  // The board has not said so yet, and the shape stays filled.
  expect(page.hook.isDone(row)).toBe(true);

  mocks.run.mockResolvedValueOnce(answer("2026-01-01T02:00:01.000Z"));
  await act(async () => void page.hook.undo());
  expect(mocks.run.mock.calls[1]![1].label).toBe("update");
  expect(mocks.run.mock.calls[1]![2].input).toMatchObject({
    id: 7,
    status: "doing",
    closeSummary: "",
    closedThreadId: "",
  });
  expect(page.hook.isDone(row)).toBe(false);
  expect(page.hook.notice).toBeNull();
});

it("takes a task back that is tapped again before its board shows it done", async () => {
  using mounted = mountHook();
  const { page } = mounted;
  mocks.run.mockResolvedValueOnce(answer(closedAt));
  await act(async () => void page.hook.toggle(row));
  mocks.run.mockResolvedValueOnce({ _tag: "Failure", cause: { reasons: [] } });
  await act(async () => void page.hook.toggle(row));
  // It did not get there, so the task is still done and the next tap tries again.
  expect(page.hook.isDone(row)).toBe(true);
  mocks.run.mockResolvedValueOnce(answer("2026-01-01T02:00:01.000Z"));
  await act(async () => void page.hook.toggle(row));
  expect(page.hook.isDone(row)).toBe(false);
  expect(mocks.run.mock.calls.map((call) => call[1].label)).toEqual(["close", "update", "update"]);
  expect(mocks.run.mock.calls[2]![2].input).toMatchObject({ id: 7, status: "doing" });
});

it("leaves a task alone that went on after it was marked done", async () => {
  using mounted = mountHook();
  const { page } = mounted;
  mocks.run.mockResolvedValueOnce(answer(closedAt));
  await act(async () => void page.hook.toggle(row));
  page.latest = { ...task, status: "doing", updatedAt: "2026-01-01T03:00:00.000Z" };
  await act(async () => void page.hook.undo());
  expect(mocks.run).toHaveBeenCalledTimes(1);
  expect(page.hook.notice?.closed).toBeUndefined();
  expect(page.hook.notice?.message).toContain("stays as it is now");
});

it("opens the shape again and says so when the task could not be marked", async () => {
  using mounted = mountHook();
  const { page } = mounted;
  mocks.run.mockResolvedValueOnce({ _tag: "Failure", cause: { reasons: [] } });
  await act(async () => void page.hook.toggle(row));
  expect(page.hook.isDone(row)).toBe(false);
  expect(page.hook.notice?.failed).toBe(true);
});

it("leaves closing a task of a linked machine to the user", async () => {
  using mounted = mountHook();
  const { page } = mounted;
  const linked = {
    ...row,
    board: {
      kind: "peer",
      environmentId: EnvironmentId.make("mini"),
      hostEnvironmentId: MAC,
      label: "Mini",
    },
  } as TaskboardRow;
  await act(async () => void page.hook.toggle(linked));
  expect(mocks.run).not.toHaveBeenCalled();
  expect(page.onClose).toHaveBeenCalledExactlyOnceWith(linked);
  expect(page.hook.isDone(linked)).toBe(false);
});

it("does not trigger haptics when an in-flight mark finishes after unmount", async () => {
  using mounted = mountHook();
  let finish = (_: unknown) => {};
  mocks.run.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
  await act(async () => void mounted.page.hook.toggle(row));
  mounted.unmount();
  await act(async () => finish({ _tag: "Failure", cause: { reasons: [] } }));
  expect(mocks.doneHaptic).not.toHaveBeenCalled();
  expect(mocks.errorHaptic).not.toHaveBeenCalled();
});

it("refuses to undo when the latest snapshot for the task is unavailable", async () => {
  using mounted = mountHook();
  mocks.run.mockResolvedValueOnce(answer(closedAt));
  await act(async () => void mounted.page.hook.toggle(row));
  mounted.page.latest = undefined;
  await act(async () => void mounted.page.hook.undo());
  expect(mocks.run).toHaveBeenCalledTimes(1);
  expect(mounted.page.hook.notice?.closed).toBeUndefined();
  expect(mounted.page.hook.notice?.message).toContain("stays as it is now");
});
