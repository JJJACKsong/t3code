import { RoomId, type ProjectRoomSummary } from "@t3tools/contracts/room";
import * as Schema from "effect/Schema";
import appCss from "../index.css?inline";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import * as ThreadUndo from "@t3tools/client-runtime/state/thread-undo";
import { sortSettledThreads } from "@t3tools/client-runtime/state/thread-sort";
import * as shelfHooks from "../state/olderSettledShelf";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { IssueTrackerKind } from "@t3tools/contracts/issue";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import { resolveSidebarRowLayout } from "./sidebar/sidebarRowLayout";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { useState } from "react";

import { act, fakeTimers, render, stubGlobal } from "../../test/render";
import { openCommandPalette } from "../commandPaletteBus";
import { DraftId, useComposerDraftStore } from "../composerDraftStore";
import { makeThreadFixture } from "../test-fixtures";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { removeLocalStorageItem, writeLocalStorageValue } from "../hooks/useLocalStorage";
import { useNowMinute } from "../hooks/useNowMinute";
import { __setClientSettingsForTests, getClientSettings } from "../hooks/useSettings";
import { useThreadRouteTarget } from "../hooks/useThreadRouteTarget";
import { I18nProvider } from "../i18n/I18nProvider";
import {
  readEnvironmentServerConfigLoaded,
  readThreadShell,
  useHomeEnvironments,
  useProjects,
  useQuietThreadShells,
  useServerConfigEnvironmentIds,
} from "../state/entities";
import { appAtomRegistry, AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { projectFaviconUrlAtom } from "../state/assets";
import { roomsEnvironment, roomSummariesByEnvironmentAtom } from "../state/rooms";
import {
  useConnectedEnvironmentIds,
  useEnvironmentIdentities,
  usePrimaryEnvironmentId,
} from "../state/environments";
import { readEnvironmentScope, useEnvironmentScope } from "../state/session";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { useThreadRunningTerminalIds } from "../state/terminalSessions";
import { useTerminalUiStateStore } from "../terminalUiStateStore";
import { useThreadSelectionStore } from "../threadSelectionStore";
import { readLocalApi } from "../localApi";
import { useUiStateStore } from "../uiStateStore";
import type { Project } from "../types";
import Sidebar from "./Sidebar";
import { THREAD_CONTEXT_DROP_EVENT } from "./chat/threadContextDrag";
import { hybridProjectFolderExpansionKey } from "./sidebar/SidebarHybrid.logic";
import { SIDEBAR_ENVIRONMENT_SCOPE_STORAGE_KEY as SCOPE_KEY } from "./sidebar/sidebarFilters.logic";
import { THREAD_JUMP_HINT_SHOW_DELAY_MS } from "./Sidebar.logic";
import { SortableThreadRow } from "./sidebar/SidebarThreadRow";
import { SharedTooltipProvider } from "./ui/shared-tooltip";
import { SidebarProvider } from "./ui/sidebar";

vi.mock(import("../state/olderSettledShelf"), async (original) => {
  const actual = await original();
  return { ...actual, useOlderSettledShelf: vi.fn(actual.useOlderSettledShelf) };
});
vi.mock("../state/assets", { spy: true });
vi.mock("@t3tools/client-runtime/state/thread-sort", { spy: true });
vi.mock("../state/entities", { spy: true });
vi.mock("../state/environments", { spy: true });
vi.mock("../hooks/useHandleNewThread", { spy: true });
vi.mock("../hooks/useNowMinute", { spy: true });
vi.mock("../hooks/useThreadRouteTarget", { spy: true });
vi.mock("./sidebar/SidebarThreadRow", { spy: true });
vi.mock("../state/session", { spy: true });
vi.mock("../state/use-orchestration-command", { spy: true });
vi.mock("../localApi", { spy: true });
vi.mock("../state/terminalSessions", { spy: true });
vi.mock(import("../state/server"), async (original) => {
  const { Atom } = await import("effect/reactivity");
  const { compileResolvedKeybindingsConfig } = await import("@t3tools/shared/keybindings");
  // The desktop defaults: holding Mod alone already matches a thread jump.
  const keybindings = compileResolvedKeybindingsConfig([
    { key: "mod+1", command: "thread.jump.1" },
    { key: "mod+2", command: "thread.jump.2" },
    { key: "mod+shift+[", command: "thread.previous" },
  ]);
  return { ...(await original()), primaryServerKeybindingsAtom: Atom.make(keybindings) };
});
// Whether the lead's machine says that its thread is gone; null while it cannot say.
const leadGoneAtom = vi.hoisted(() => ({ current: null as unknown }));
vi.mock(import("../state/rooms"), async (original) => {
  const { Atom } = await import("effect/reactivity");
  const { createOpenableRoomsAtom } = await import("@t3tools/client-runtime/state/openable-rooms");
  const actual = await original();
  const roomsAtom = Atom.make<ReadonlyMap<EnvironmentId, readonly ProjectRoomSummary[]>>(
    new Map(),
  ).pipe(Atom.keepAlive);
  const threadGoneAtom = Atom.make<boolean | null>(false).pipe(Atom.keepAlive);
  leadGoneAtom.current = threadGoneAtom;
  const openable = createOpenableRoomsAtom({
    roomsAtom,
    threadGoneAtom: () => threadGoneAtom,
  });
  return {
    ...actual,
    roomSummariesByEnvironmentAtom: Atom.writable(
      (get) => get(openable),
      (ctx, rooms: ReadonlyMap<EnvironmentId, readonly ProjectRoomSummary[]>) =>
        ctx.set(roomsAtom, rooms),
    ),
  };
});
vi.mock("../commandPaletteBus", () => ({
  openCommandPalette: vi.fn(),
  isCommandPaletteOpen: () => false,
}));
vi.mock("./sidebar/SidebarChrome", () => ({
  SidebarChromeHeader: () => null,
  SidebarChromeFooter: () => null,
}));

const ORIGIN_KEY = "desktop.sidebar.origin";

function project(id: string): Project {
  return {
    id: ProjectId.make(id),
    environmentId: EnvironmentId.make("local"),
    title: id,
    workspaceRoot: `/projects/${id}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    scripts: [],
  };
}

describe("sidebar header new thread", () => {
  it.each([
    { mode: "normal", count: 2, shift: false, picker: true },
    { mode: "boring", count: 1, shift: false, picker: false },
  ] as const)("$mode sidebar, $count projects, shift=$shift: picker=$picker", async (scenario) => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      boringSidebarEnabled: scenario.mode === "boring",
    });
    const projects = [project("active"), project("idle")].slice(0, scenario.count);
    const currentProjectRef = {
      environmentId: projects[0]!.environmentId,
      projectId: projects[0]!.id,
    };
    const startThread = vi.fn().mockResolvedValue(null);
    vi.mocked(useProjects).mockReturnValue(projects);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: currentProjectRef,
      defaultProjectFallbackReady: true,
      handleNewThread: startThread,
      routeDraftId: null,
      routeThreadRef: null,
    });
    vi.mocked(openCommandPalette).mockClear();
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "New thread", exact: true }), {
      modifiers: scenario.shift ? ["Shift"] : [],
    });

    if (scenario.picker) {
      expect(openCommandPalette).toHaveBeenCalledExactlyOnceWith({ open: "new-thread-in" });
      expect(startThread).not.toHaveBeenCalled();
    } else {
      expect(openCommandPalette).not.toHaveBeenCalled();
      expect(startThread).toHaveBeenCalledExactlyOnceWith(currentProjectRef);
    }
  });
});

it("hides and restores an environment's threads and drafts from the environment bar", async () => {
  using stack = new DisposableStack();
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  stack.defer(() => style.remove());
  const ui = useUiStateStore.getState();
  const drafts = useComposerDraftStore.getState();
  stack.defer(() => useUiStateStore.setState(ui, true));
  stack.defer(() => useComposerDraftStore.setState(drafts, true));
  useUiStateStore.setState({ sidebarProjectScopeKeys: [] });
  const local = project("web");
  const remote = { ...project("api"), environmentId: EnvironmentId.make("remote") };
  vi.mocked(useEnvironmentIdentities).mockReturnValue([
    { environmentId: local.environmentId, label: "Laptop" },
    { environmentId: remote.environmentId, label: "Studio" },
  ]);
  vi.mocked(useProjects).mockReturnValue([local, remote]);
  vi.mocked(useQuietThreadShells).mockReturnValue([
    threadShell(local.id, 0),
    { ...threadShell(remote.id, 1), environmentId: remote.environmentId },
  ]);
  stack.defer(() => vi.mocked(useEnvironmentIdentities).mockRestore());
  stack.defer(() => vi.mocked(useProjects).mockRestore());
  stack.defer(() => vi.mocked(useQuietThreadShells).mockRestore());
  const draftId = DraftId.make("laptop-draft");
  drafts.setProjectDraftThreadId(scopeProjectRef(local.environmentId, local.id), draftId, {
    threadId: ThreadId.make("laptop-thread"),
  });
  drafts.setPrompt(draftId, "Unsent on Laptop");

  await using screen = await render(
    <SidebarProvider>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>,
  );
  const draft = screen.getByTestId("sidebar-draft-row");
  const localThread = screen.getByText("Thread 0").first();
  await expect.element(draft).toBeInTheDocument();
  await expect.element(localThread).toBeInTheDocument();
  const machines = screen.getByRole("group", { name: "Workspace environments" });
  await machines.getByRole("button", { name: /^Studio/ }).click();
  await expect.element(screen.getByText("Thread 1").first()).toBeInTheDocument();
  await expect.element(localThread).not.toBeInTheDocument();
  await expect.element(draft).not.toBeInTheDocument();
  await machines.getByRole("button", { name: "All" }).click();
  await expect.element(localThread).toBeInTheDocument();
  await expect.element(draft).toBeInTheDocument();
});

it("says how many threads the filters hide and shows them all in one click", async () => {
  using stack = new DisposableStack();
  const ui = useUiStateStore.getState();
  stack.defer(() => useUiStateStore.setState(ui, true));
  const local = project("web");
  const remote = { ...project("api"), environmentId: EnvironmentId.make("remote") };
  useUiStateStore.setState({ sidebarProjectScopeKeys: [] });
  writeLocalStorageValue(SCOPE_KEY, "remote", "all", Schema.String);
  stack.defer(() => removeLocalStorageItem(SCOPE_KEY));
  vi.mocked(useEnvironmentIdentities).mockReturnValue([
    { environmentId: local.environmentId, label: "Laptop" },
    { environmentId: remote.environmentId, label: "Studio" },
  ]);
  vi.mocked(useProjects).mockReturnValue([local, remote]);
  vi.mocked(useQuietThreadShells).mockReturnValue([
    threadShell(local.id, 0),
    threadShell(local.id, 1),
  ]);
  stack.defer(() => vi.mocked(useEnvironmentIdentities).mockRestore());
  stack.defer(() => vi.mocked(useProjects).mockRestore());
  stack.defer(() => vi.mocked(useQuietThreadShells).mockRestore());

  await using screen = await render(
    <SidebarProvider>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>,
  );
  await expect.element(screen.getByText("2 threads are hidden by filters")).toBeVisible();
  await screen.getByRole("button", { name: "Show all", exact: true }).click();
  await expect.element(screen.getByText("Thread 0").first()).toBeInTheDocument();
  await expect
    .element(screen.getByRole("button", { name: "All", exact: true }))
    .toHaveAttribute("aria-pressed", "true");
});

// regression: #38623 unsent drafts are listed above threads but mod+1..9 skipped them
describe("sidebar numbered jumps", () => {
  it("numbers the unsent draft at the top before the threads below it", async () => {
    const initial = useComposerDraftStore.getState();
    using stack = new DisposableStack();
    stack.defer(() => useComposerDraftStore.setState(initial, true));
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    const web = project("web");
    vi.mocked(useProjects).mockReturnValue([web]);
    const thread = threadShell(web.id, 0);
    vi.mocked(useQuietThreadShells).mockReturnValue([thread]);
    const threadRef = scopeThreadRef(thread.environmentId, thread.id);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: null,
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn(),
      routeDraftId: null,
      routeThreadRef: threadRef,
    });
    const draftId = DraftId.make("unsent-draft");
    initial.setProjectDraftThreadId(scopeProjectRef(web.environmentId, web.id), draftId, {
      threadId: ThreadId.make("unsent-draft-thread"),
      createdAt: "2026-01-02T00:00:00.000Z",
    });
    initial.setPrompt(draftId, "Unsent prompt");

    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const draftRow = screen.getByTestId("sidebar-draft-row");
    await expect.element(draftRow).toBeInTheDocument();
    await expect.element(screen.getByText("Thread 0").first()).toBeInTheDocument();
    await userEvent.keyboard("{Control>}");
    await expect.element(screen.getByText("Ctrl+1")).toBeVisible();
    await expect.element(draftRow.getByText("Ctrl+1")).toBeVisible();
    await expect.element(screen.getByText("Ctrl+2")).toBeVisible();
    await userEvent.keyboard("{/Control}");

    // Previous thread from the open thread steps up to the draft above it.
    await userEvent.keyboard("{Control>}{Shift>}{BracketLeft}{/Shift}{/Control}");
    await vi.waitFor(() =>
      expect(screen.router!.state.location.pathname).toBe(`/draft/${draftId}`),
    );
    await userEvent.keyboard("{Control>}2{/Control}");
    await vi.waitFor(() =>
      expect(screen.router!.state.location.pathname).not.toBe(`/draft/${draftId}`),
    );
    await userEvent.keyboard("{Control>}1{/Control}");
    await vi.waitFor(() =>
      expect(screen.router!.state.location.pathname).toBe(`/draft/${draftId}`),
    );
  });
});

function clientSettings(settings: ReturnType<typeof getClientSettings>): Disposable {
  const previous = getClientSettings();
  __setClientSettingsForTests(settings);
  return { [Symbol.dispose]: () => __setClientSettingsForTests(previous) };
}

function threadShell(projectId: ProjectId, index: number): EnvironmentThreadShell {
  return makeThreadFixture({
    environmentId: EnvironmentId.make("local"),
    id: ThreadId.make(`thread-${index}`),
    projectId,
    title: `Thread ${index}`,
  });
}

describe("sidebar render isolation", () => {
  // regression: #33100 Cmd+J re-rendered every sidebar row, which took hundreds of ms with many threads
  it("does not re-render thread rows when a quick Mod shortcut opens and focuses the terminal", async () => {
    using stack = new DisposableStack();
    const activeProject = project("active");
    const threads = Array.from({ length: 5 }, (_, index) => threadShell(activeProject.id, index));
    const routeThreadRef: ScopedThreadRef = {
      environmentId: activeProject.environmentId,
      threadId: threads[0]!.id,
    };
    threads.unshift(threadShell(activeProject.id, 100));
    // A real wall-clock minute tick mid-test re-renders every row and reads as a leak.
    vi.mocked(useNowMinute).mockReturnValue("2026-01-01T00:00");
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef: routeThreadRef });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: {
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
      },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef,
    });
    const terminal = document.createElement("div");
    terminal.dataset.terminalOwner = "drawer";
    const terminalInput = document.createElement("textarea");
    terminal.append(terminalInput);
    document.body.append(terminal);
    stack.defer(() => terminal.remove());
    stack.defer(() => useTerminalUiStateStore.getState().setTerminalOpen(routeThreadRef, false));
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    await expect.element(screen.getByText("Thread 4").first()).toBeInTheDocument();
    const rowRenders = () => vi.mocked(SortableThreadRow).mock.calls.length;

    using _timers = fakeTimers();
    const modifier = isMacPlatform(navigator.platform) ? "Meta" : "Control";
    const beforeShortcut = rowRenders();
    await userEvent.keyboard(`{${modifier}>}`);
    await act(() => useTerminalUiStateStore.getState().setTerminalOpen(routeThreadRef, true));
    await act(() => terminalInput.focus());
    await userEvent.keyboard(`{/${modifier}}`);
    await act(() => terminalInput.blur());
    expect(
      rowRenders() - beforeShortcut,
      "thread rows re-rendered while opening the terminal with a quick Mod shortcut",
    ).toBe(0);

    const jumpLabelsSince = (start: number) =>
      vi
        .mocked(SortableThreadRow)
        .mock.calls.slice(start)
        .map(([props]) => props.jumpLabel)
        .filter((label) => label !== null);
    const beforeHold = rowRenders();
    await userEvent.keyboard(`{${modifier}>}`);
    await act(() => vi.advanceTimersByTime(THREAD_JUMP_HINT_SHOW_DELAY_MS));
    expect(jumpLabelsSince(beforeHold), "holding Mod showed no jump hints").toHaveLength(2);
    expect(rowRenders() - beforeHold, "rows without a jump hint re-rendered").toBe(2);
    const beforeRelease = rowRenders();
    await userEvent.keyboard(`{/${modifier}}`);
    expect(rowRenders()).toBeGreaterThan(beforeRelease);
    expect(jumpLabelsSince(beforeRelease)).toEqual([]);
  });

  it("reuses the sorted Settled shelf while only an active thread changes", async () => {
    const activeProject = project("active");
    const active = threadShell(activeProject.id, 0);
    const settled = Array.from({ length: 40 }, (_, index) => ({
      ...threadShell(activeProject.id, index + 1),
      settledOverride: "settled" as const,
      settledAt: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(),
    }));
    vi.mocked(useNowMinute).mockReturnValue("2026-01-01T00:00");
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([active, ...settled]);
    await using _restore = {
      [Symbol.asyncDispose]: async () => {
        vi.mocked(useNowMinute).mockReset();
        vi.mocked(useProjects).mockReset();
        vi.mocked(useQuietThreadShells).mockReset();
      },
    };
    const ui = () => (
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>
    );
    await using screen = await render(ui());
    await expect.element(screen.getByText("Thread 0").first()).toBeInTheDocument();

    const sortsBefore = vi.mocked(sortSettledThreads).mock.calls.length;
    const readsBefore = vi.mocked(useQuietThreadShells).mock.calls.length;
    for (let tick = 1; tick <= 5; tick += 1) {
      vi.mocked(useQuietThreadShells).mockReturnValue([
        { ...active, runningSubagentCount: tick },
        ...settled,
      ]);
      await screen.rerender(ui());
    }
    expect(vi.mocked(useQuietThreadShells).mock.calls.length - readsBefore).toBeGreaterThan(4);
    expect(
      vi.mocked(sortSettledThreads).mock.calls.length - sortsBefore,
      "redundant settled sorts while only an active thread changed",
    ).toBe(0);

    const resettled = { ...settled[0]!, settledAt: "2026-01-02T00:00:00.000Z" };
    vi.mocked(useQuietThreadShells).mockReturnValue([active, resettled, ...settled.slice(1)]);
    await screen.rerender(ui());
    const resorts = vi.mocked(sortSettledThreads).mock.results.slice(sortsBefore);
    expect(resorts).toHaveLength(1);
    expect(resorts[0]?.value[0]).toBe(resettled);
  });

  it("virtualizes a large projects menu, isolates thread rows, and defers offscreen and flyby favicons", async () => {
    using stack = new DisposableStack();
    const style = document.createElement("style");
    style.textContent = appCss;
    document.head.append(style);
    stack.defer(() => style.remove());

    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, sidebarProjectSortOrder: "manual" });

    const previousScopeKeys = useUiStateStore.getState().sidebarProjectScopeKeys;
    useUiStateStore.getState().setSidebarProjectScopeKeys([]);
    stack.defer(() => useUiStateStore.getState().setSidebarProjectScopeKeys(previousScopeKeys));

    const projects = Array.from({ length: 120 }, (_, index) =>
      project(`project-${String(index).padStart(3, "0")}`),
    );
    const threads = Array.from({ length: 4 }, (_, index) => threadShell(projects[0]!.id, index));
    const routeThreadRef: ScopedThreadRef = {
      environmentId: projects[0]!.environmentId,
      threadId: threads[0]!.id,
    };

    vi.mocked(useNowMinute).mockReturnValue("2026-01-01T00:00");
    vi.mocked(useProjects).mockReturnValue(projects);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef: routeThreadRef });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: {
        environmentId: projects[0]!.environmentId,
        projectId: projects[0]!.id,
      },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef,
    });
    vi.mocked(projectFaviconUrlAtom).mockClear();
    stack.defer(() => {
      vi.mocked(useNowMinute).mockReset();
      vi.mocked(useProjects).mockReset();
      vi.mocked(useQuietThreadShells).mockReset();
      vi.mocked(useThreadRouteTarget).mockReset();
      vi.mocked(useHandleNewThread).mockReset();
    });

    await using screen = await render(
      <SidebarProvider>
        <div className="flex h-[640px] w-72 min-w-0 flex-col overflow-hidden">
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </div>
      </SidebarProvider>,
    );
    await expect.element(screen.getByText("Thread 3").first()).toBeInTheDocument();

    const requestedMenuProjectCwds = () =>
      new Set(
        vi
          .mocked(projectFaviconUrlAtom)
          .mock.calls.map(([target]) => target.cwd)
          .filter((cwd) => cwd !== projects[0]!.workspaceRoot),
      );
    expect(requestedMenuProjectCwds().size).toBe(0);

    const rowRenders = () => vi.mocked(SortableThreadRow).mock.calls.length;
    const beforeOpen = rowRenders();
    await userEvent.click(screen.getByRole("combobox", { name: "Projects", exact: true }));
    const searchInput = page.getByPlaceholder("Search projects...");
    await expect.element(searchInput).toBeVisible();

    await vi.waitFor(() => {
      const items = document.querySelectorAll('[data-slot="combobox-item"]');
      expect(items.length).toBeGreaterThan(0);
      expect(items.length).toBeLessThan(35);
      expect(requestedMenuProjectCwds().size).toBeGreaterThan(0);
    });
    expect(rowRenders() - beforeOpen, "opening Projects menu re-rendered thread rows").toBe(0);

    const mountedOnOpen = document.querySelectorAll('[data-slot="combobox-item"]');
    expect(mountedOnOpen[0]?.getAttribute("aria-setsize")).toBe("122");
    expect(requestedMenuProjectCwds().size).toBeLessThan(mountedOnOpen.length);

    // Highlight an early option via keyboard before manually scrolling far away;
    // aria-activedescendant must keep resolving to that same mounted option.
    const searchInputEl = searchInput.element() as HTMLInputElement;
    await userEvent.keyboard("{ArrowDown}");
    let activeIdBeforeScroll = "";
    await vi.waitFor(() => {
      const activeId = searchInputEl.getAttribute("aria-activedescendant");
      expect(activeId).toBeTruthy();
      const activeOption = document.getElementById(activeId!);
      expect(activeOption?.textContent).toContain("project-000");
      activeIdBeforeScroll = activeId!;
    });

    // Jumping past middle rows settles on the destination without fetching skipped rows.
    const listRoot = document.querySelector<HTMLElement>('[data-slot="combobox-list"]')!;
    const scrollEl = Array.from(listRoot.querySelectorAll<HTMLElement>("*")).find(
      (element) => element.scrollHeight > element.clientHeight,
    )!;
    await act(() => {
      scrollEl.scrollTop = 960;
      scrollEl.dispatchEvent(new Event("scroll"));
      scrollEl.scrollTop = 2560;
      scrollEl.dispatchEvent(new Event("scroll"));
    });

    await vi.waitFor(() => {
      const hasDeepLoaded = Array.from(requestedMenuProjectCwds()).some((cwd) => {
        const match = /^\/projects\/project-(\d+)$/.exec(cwd);
        return match !== null && Number(match[1]) >= 65;
      });
      expect(hasDeepLoaded).toBe(true);
    });
    expect(requestedMenuProjectCwds().has("/projects/project-030")).toBe(false);
    expect(searchInputEl.getAttribute("aria-activedescendant")).toBe(activeIdBeforeScroll);
    const activeOptionAfterScroll = document.getElementById(activeIdBeforeScroll);
    expect(activeOptionAfterScroll).not.toBeNull();
    expect(activeOptionAfterScroll?.textContent).toContain("project-000");
    // Only the active row stays pinned offscreen; neighboring top rows still unmount.
    expect(
      Array.from(document.querySelectorAll('[data-slot="combobox-item"]')).some((item) =>
        item.textContent?.includes("project-002"),
      ),
    ).toBe(false);

    // Search stays isolated from thread rows, commits via Enter, and deep reopen skips row 0..5.
    const beforeSearch = rowRenders();
    await userEvent.type(searchInput, "project-095");
    await expect.element(page.getByText("project-095")).toBeVisible();
    expect(rowRenders() - beforeSearch, "searching projects re-rendered thread rows").toBe(0);
    await userEvent.keyboard("{Enter}");
    await expect.element(searchInput).not.toBeInTheDocument();
    expect(useUiStateStore.getState().sidebarProjectScopeKeys).toEqual([
      "local:/projects/project-095",
    ]);

    vi.mocked(projectFaviconUrlAtom).mockClear();
    await userEvent.click(screen.getByRole("combobox", { name: "Projects: project-095" }));
    const reopenedSearch = page.getByPlaceholder("Search projects...");
    await expect.element(page.getByText("project-095")).toBeVisible();
    await vi.waitFor(() => expect(requestedMenuProjectCwds().size).toBeGreaterThan(0));
    expect(requestedMenuProjectCwds().has("/projects/project-002")).toBe(false);

    await userEvent.type(reopenedSearch, "project-001");
    await expect.element(page.getByText("project-001")).toBeVisible();
    await userEvent.clear(reopenedSearch);
    await expect.element(page.getByText("project-095")).toBeVisible();

    await userEvent.keyboard("{ArrowDown}{Shift>}{Enter}{/Shift}");
    await vi.waitFor(() =>
      expect(useUiStateStore.getState().sidebarProjectScopeKeys).toEqual([
        "local:/projects/project-095",
        "local:/projects/project-096",
      ]),
    );
    await expect.element(reopenedSearch).toBeVisible();
  });

  it("only re-renders affected thread rows when switching threads", async () => {
    // Keep visibility subscriptions fixed while counting route-driven renders.
    using _observer = stubGlobal("IntersectionObserver", undefined);
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, sidebarWorkingShelfEnabled: false });

    const activeProject = project("active");
    const threads = ["aa", "ba", "ca", "da"].map((activeOrderKey, index) => ({
      ...threadShell(activeProject.id, index),
      activeOrderKey,
    }));
    const keys = threads.map((thread) =>
      scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
    );
    const settledThread = threads[1]!;
    const selection = useThreadSelectionStore.getState();
    selection.clearSelection();
    stack.defer(() => selection.clearSelection());
    stack.defer(() => ThreadUndo.invalidate("settle", keys[1]!));

    const settle = vi.fn().mockResolvedValue(AsyncResult.success(undefined));
    vi.mocked(useNowMinute).mockReturnValue("2026-01-01T00:00");
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useThreadRouteTarget).mockReset();
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(
      new Set([activeProject.environmentId]),
    );
    vi.mocked(readEnvironmentServerConfigLoaded).mockReturnValue(true);
    vi.mocked(useOrchestrationCommand).mockReturnValue(settle);
    vi.mocked(readThreadShell).mockImplementation((ref) =>
      ref.threadId === settledThread.id && settle.mock.calls.length > 0
        ? { ...settledThread, settledOverride: "settled", settledAt: settledThread.createdAt }
        : (threads.find((thread) => thread.id === ref.threadId) ?? null),
    );
    stack.defer(() => {
      vi.mocked(useNowMinute).mockReset();
      vi.mocked(useProjects).mockReset();
      vi.mocked(useQuietThreadShells).mockReset();
      vi.mocked(useServerConfigEnvironmentIds).mockReset();
      vi.mocked(readEnvironmentServerConfigLoaded).mockReset();
      vi.mocked(useOrchestrationCommand).mockReset();
      vi.mocked(readThreadShell).mockReset();
    });

    const root = createRootRoute({
      component: () => (
        <SidebarProvider>
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </SidebarProvider>
      ),
    });
    const router = createRouter({
      routeTree: root.addChildren([
        createRoute({ getParentRoute: () => root, path: "/" }),
        createRoute({ getParentRoute: () => root, path: "/$environmentId/$threadId" }),
      ]),
      history: createMemoryHistory({ initialEntries: ["/local/thread-0"] }),
      disableGlobalCatchBoundary: true,
    });
    vi.mocked(useThreadRunningTerminalIds).mockClear();
    await using screen = await render(
      <I18nProvider>
        <RouterProvider router={router} />
      </I18nProvider>,
      {
        // The sidebar needs real route params for each navigation.
        router: false,
      },
    );
    const row = (index: number) =>
      page.elementLocator(screen.container.querySelector(`[data-sidebar-row="${keys[index]}"]`)!);
    const unaffectedRowRenders = () =>
      vi.mocked(useThreadRunningTerminalIds).mock.calls.filter(([ref]) => {
        return ref.threadId === threads[2]!.id || ref.threadId === threads[3]!.id;
      }).length;
    await expect.element(row(0)).toHaveAttribute("aria-current", "page");
    const beforeSwitch = unaffectedRowRenders();
    expect(beforeSwitch).toBeGreaterThan(0);

    await userEvent.click(screen.getByText("Thread 1", { exact: true }));
    await expect.element(row(1)).toHaveAttribute("aria-current", "page");
    expect(unaffectedRowRenders() - beforeSwitch, "unaffected row renders").toBe(0);

    const modifier = isMacPlatform(navigator.platform) ? "Meta" : "Control";
    await userEvent.click(screen.getByText("Thread 3", { exact: true }), { modifiers: [modifier] });
    expect(useThreadSelectionStore.getState().selectedThreadKeys).toEqual(
      new Set([keys[1], keys[3]]),
    );
    expect(router.state.location.pathname).toBe("/local/thread-1");

    await act(() => selection.clearSelection());
    await userEvent.click(row(1).getByRole("button", { name: "Settle thread", exact: true }));
    expect(settle).toHaveBeenCalledExactlyOnceWith({
      environmentId: settledThread.environmentId,
      input: { threadId: settledThread.id },
    });
    await expect.element(row(2)).toHaveAttribute("aria-current", "page");
  });

  it("only re-renders the search results whose highlight changes", async () => {
    // Keep visibility subscriptions fixed while counting highlight-driven renders.
    using _observer = stubGlobal("IntersectionObserver", undefined);
    using stack = new DisposableStack();
    const activeProject = project("active");
    const threads = Array.from({ length: 6 }, (_, index) => threadShell(activeProject.id, index));
    vi.mocked(useNowMinute).mockReturnValue("2026-01-01T00:00");
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    stack.defer(() => {
      vi.mocked(useNowMinute).mockReset();
      vi.mocked(useProjects).mockReset();
      vi.mocked(useQuietThreadShells).mockReset();
    });
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    using _timers = fakeTimers();
    const search = screen.getByRole("combobox", { name: "Search threads" });
    await userEvent.fill(search, "Threa");
    const results = screen
      .getByRole("listbox", { name: "Thread search results" })
      .getByRole("option");
    await expect.element(results).toHaveLength(6);
    await expect.element(results.nth(0)).toHaveAttribute("aria-selected", "true");
    // The message search debounce renders the sidebar once; polling assertions advance fake
    // timers, so finish it before counting.
    vi.advanceTimersByTime(1_000);
    const untouched = new Set(threads.slice(4).map((thread) => thread.id));
    const rendersOfUntouched = () =>
      vi
        .mocked(useThreadRunningTerminalIds)
        .mock.calls.filter(([ref]) => ref.threadId !== null && untouched.has(ref.threadId)).length;

    vi.mocked(useThreadRunningTerminalIds).mockClear();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(results.nth(1)).toHaveAttribute("aria-selected", "true");
    // The first move renders the sidebar once, to lock the message order.
    vi.mocked(useQuietThreadShells).mockClear();
    await userEvent.hover(results.nth(2));
    await expect.element(results.nth(2)).toHaveAttribute("aria-selected", "true");
    expect(
      rendersOfUntouched(),
      "redundant search result renders while the highlight moved between other rows",
    ).toBe(0);

    await userEvent.keyboard("{ArrowDown}");
    await expect.element(results.nth(3)).toHaveAttribute("aria-selected", "true");
    expect(useQuietThreadShells, "sidebar renders while the highlight moved").toHaveBeenCalledTimes(
      0,
    );

    vi.mocked(useThreadRunningTerminalIds).mockClear();
    await userEvent.fill(search, "Thread");
    await expect.element(results.nth(0)).toHaveAttribute("aria-selected", "true");
    expect(rendersOfUntouched(), "redundant search result renders while typing").toBe(0);
  });
});

describe("sidebar settle sweep", () => {
  // regression: #53960 dragging off the Settle button into the chat pane settled every row the cursor's y crossed
  it("settles nothing when the press is released outside the sidebar", async () => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, sidebarWorkingShelfEnabled: false });

    const activeProject = project("active");
    const threads = ["aa", "ba", "ca", "da"].map((activeOrderKey, index) => ({
      ...threadShell(activeProject.id, index),
      activeOrderKey,
    }));
    const keys = threads.map((thread) =>
      scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
    );
    stack.defer(() => {
      for (const key of keys) ThreadUndo.invalidate("settle", key);
    });
    const settle = vi.fn().mockResolvedValue(AsyncResult.success(undefined));
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(
      new Set([activeProject.environmentId]),
    );
    vi.mocked(readEnvironmentServerConfigLoaded).mockReturnValue(true);
    vi.mocked(useOrchestrationCommand).mockReturnValue(settle);
    stack.defer(() => {
      vi.mocked(useProjects).mockReset();
      vi.mocked(useQuietThreadShells).mockReset();
      vi.mocked(useServerConfigEnvironmentIds).mockReset();
      vi.mocked(readEnvironmentServerConfigLoaded).mockReset();
      vi.mocked(useOrchestrationCommand).mockReset();
    });

    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
      { router: "/" },
    );
    const rowAt = (index: number) =>
      screen.container.querySelector<HTMLElement>(`[data-sidebar-row="${keys[index]}"]`)!;
    await expect.element(page.elementLocator(rowAt(3))).toBeInTheDocument();
    const button = rowAt(0).querySelector<HTMLElement>('button[aria-label="Settle thread"]')!;
    const start = button.getBoundingClientRect();
    const outsideX = rowAt(0).getBoundingClientRect().right + 400;
    const pointer = (type: string, x: number, y: number, buttons: number) =>
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        isPrimary: true,
        pointerId: 1,
        button: 0,
        buttons,
        clientX: x,
        clientY: y,
      });

    await act(() => {
      button.dispatchEvent(pointer("pointerdown", start.x + 4, start.y + 4, 1));
      document.dispatchEvent(pointer("pointermove", outsideX, start.y + 4, 1));
      const below = rowAt(2).getBoundingClientRect();
      document.dispatchEvent(pointer("pointermove", outsideX, below.y + 10, 1));
      document.dispatchEvent(pointer("pointerup", outsideX, below.y + 10, 0));
    });

    expect(settle).not.toHaveBeenCalled();
  });
});

describe("a thread listed at the top and again in its open project", () => {
  const web = project("web");
  const [x, a, b, c] = ["aa", "ba", "ca", "da"].map((activeOrderKey, index) => ({
    ...threadShell(web.id, index),
    activeOrderKey,
  })) as [
    EnvironmentThreadShell,
    EnvironmentThreadShell,
    EnvironmentThreadShell,
    EnvironmentThreadShell,
  ];
  const keyOf = (thread: EnvironmentThreadShell) => `${thread.environmentId}:${thread.id}`;
  const top = (thread: EnvironmentThreadShell) => `attention:${keyOf(thread)}`;
  const finished: EnvironmentThreadShell = {
    ...a,
    lastVisitedAt: "2026-01-01T00:00:00.000Z",
    latestRun: {
      runId: RunId.make("run-a"),
      status: "completed",
      requestedAt: "2026-01-02T00:00:00.000Z",
      startedAt: "2026-01-02T00:00:00.000Z",
      completedAt: "2026-01-02T00:01:00.000Z",
      assistantMessageId: null,
    },
  };
  const modifier = isMacPlatform(navigator.platform) ? "Meta" : "Control";

  async function openList(
    stack: AsyncDisposableStack,
    listed = {
      threads: [x, finished, b, c],
      rows: [top(a), keyOf(x), keyOf(a), keyOf(b), keyOf(c)],
    },
  ) {
    stack.use(await useDesktopViewport());
    stack.use(clientSettings({ ...DEFAULT_CLIENT_SETTINGS, sidebarWorkingShelfEnabled: false }));
    const ui = useUiStateStore.getState();
    stack.defer(() => useUiStateStore.setState(ui, true));
    useUiStateStore.setState({
      projectExpandedById: { [hybridProjectFolderExpansionKey(web.environmentId, web.id)]: true },
    });
    const selection = useThreadSelectionStore.getState();
    selection.clearSelection();
    stack.defer(() => selection.clearSelection());
    const settle = vi.fn().mockResolvedValue(AsyncResult.success(undefined));
    const mocks = [
      vi.mocked(useProjects).mockReturnValue([web]),
      vi.mocked(useQuietThreadShells).mockReturnValue(listed.threads),
      vi
        .mocked(useHomeEnvironments)
        .mockReturnValue([{ environmentId: web.environmentId, link: "live" }]),
      vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(new Set([web.environmentId])),
      vi.mocked(readEnvironmentServerConfigLoaded).mockReturnValue(true),
      vi.mocked(useOrchestrationCommand).mockReturnValue(settle),
    ];
    stack.defer(() => {
      for (const mock of mocks) mock.mockReset();
      for (const thread of [x, a, b, c]) ThreadUndo.invalidate("settle", keyOf(thread));
    });
    vi.mocked(useThreadRouteTarget).mockReset();
    const sidebar = () => (
      <AppAtomRegistryProvider>
        <SidebarProvider>
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </SidebarProvider>
      </AppAtomRegistryProvider>
    );
    const root = createRootRoute({ component: sidebar });
    const router = createRouter({
      routeTree: root.addChildren([
        createRoute({ getParentRoute: () => root, path: "/" }),
        createRoute({ getParentRoute: () => root, path: "/$environmentId/$threadId" }),
      ]),
      history: createMemoryHistory({ initialEntries: ["/"] }),
      disableGlobalCatchBoundary: true,
    });
    const screen = stack.use(await render(<RouterProvider router={router} />, { router: false }));
    const row = (rowId: string) =>
      screen.container.querySelector<HTMLElement>(`[data-sidebar-row="${rowId}"]`)!;
    await vi.waitFor(() =>
      expect(
        [...screen.container.querySelectorAll<HTMLElement>("li[data-thread-item]")].map(
          (item) => item.querySelector<HTMLElement>("[data-sidebar-row]")!.dataset.sidebarRow,
        ),
      ).toEqual(listed.rows),
    );
    // The list drops presses on rows it moved within the last half second, the first layout included.
    const readClock = performance.now.bind(performance);
    stack.use(vi.spyOn(performance, "now").mockImplementation(() => readClock() + 1_000));
    const pointer = (type: string, y: number, buttons: number) =>
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        isPrimary: true,
        pointerId: 1,
        button: 0,
        buttons,
        clientX: row(listed.rows.at(-1)!).getBoundingClientRect().x + 20,
        clientY: y,
      });
    const middle = (rowId: string) => {
      const box = row(rowId).getBoundingClientRect();
      return box.y + box.height / 2;
    };
    return {
      row,
      path: () => router.state.location.pathname,
      click: (rowId: string, modifiers: ("Meta" | "Control" | "Shift")[] = []) =>
        userEvent.click(page.elementLocator(row(rowId)), { modifiers, position: { x: 40, y: 8 } }),
      press: (rowId: string) =>
        act(() => {
          row(rowId)
            .querySelector('button[aria-label="Settle thread"]')!
            .dispatchEvent(pointer("pointerdown", middle(rowId), 1));
        }),
      moveTo: (rowId: string) =>
        act(() => {
          document.dispatchEvent(pointer("pointermove", middle(rowId), 1));
        }),
      release: (rowId: string) =>
        act(() => {
          document.dispatchEvent(pointer("pointerup", middle(rowId), 0));
          // The browser follows every release with a click, which the drag swallows.
          document.body.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
        }),
      /** Drags a row past the sidebar's far edge and lets go there. */
      dragOut: async (rowId: string) => {
        screen.container.style.width = "300px";
        const box = row(rowId).getBoundingClientRect();
        const at = (type: string, x: number, buttons: number) =>
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            isPrimary: true,
            pointerId: 1,
            button: 0,
            buttons,
            clientX: x,
            clientY: box.y + box.height / 2,
          });
        const out = window.innerWidth - 10;
        await act(() => void row(rowId).dispatchEvent(at("pointerdown", box.x + 60, 1)));
        await act(() => void document.dispatchEvent(at("pointermove", box.x + 80, 1)));
        await act(() => void document.dispatchEvent(at("pointermove", out, 1)));
        await act(() => void document.dispatchEvent(at("pointerup", out, 0)));
      },
      settled: () => settle.mock.calls.map(([call]) => call.input.threadId),
      selected: () => [...useThreadSelectionStore.getState().selectedThreadKeys].toSorted(),
      /** The result is read, so its row at the top goes. */
      readResult: async () => {
        vi.mocked(useQuietThreadShells).mockReturnValue([
          x,
          { ...finished, lastVisitedAt: "2026-01-03T00:00:00.000Z" },
          b,
          c,
        ]);
        // The mocked shells do not notify, so a store the list reads renders it again.
        await act(() =>
          useUiStateStore.setState(({ projectExpandedById }) => ({
            projectExpandedById: { ...projectExpandedById },
          })),
        );
        await vi.waitFor(() => expect(row(top(a))).toBeNull());
      },
    };
  }

  it("sweeps Settle from the row it was pressed on", async () => {
    await using stack = new AsyncDisposableStack();
    const list = await openList(stack);
    await list.press(keyOf(a));
    await list.moveTo(keyOf(b));
    await list.release(keyOf(b));
    expect(list.settled()).toEqual([a.id, b.id]);
  });

  it("sweeps Settle from the top row over everything the pointer passed", async () => {
    await using stack = new AsyncDisposableStack();
    const list = await openList(stack);
    await list.press(top(a));
    await list.moveTo(keyOf(x));
    await list.release(keyOf(x));
    expect(list.settled()).toEqual([a.id, x.id]);
  });

  it("settles only the row under the pointer once the pressed row is gone", async () => {
    await using stack = new AsyncDisposableStack();
    const list = await openList(stack);
    await list.press(top(a));
    await list.moveTo(keyOf(x));
    await list.readResult();
    await list.moveTo(keyOf(c));
    await list.release(keyOf(c));
    expect(list.settled()).toEqual([c.id]);
  });

  it("settles every marked row when the last one's row is gone by the release", async () => {
    await using stack = new AsyncDisposableStack();
    const list = await openList(stack);
    await list.press(keyOf(x));
    await list.moveTo(top(a));
    await list.readResult();
    await list.release(keyOf(x));
    expect(list.settled()).toEqual([a.id, x.id]);
  });

  it("Shift-click selects from the row that was opened", async () => {
    await using stack = new AsyncDisposableStack();
    const list = await openList(stack);
    await list.click(keyOf(a));
    await expect.element(page.elementLocator(list.row(keyOf(a)))).toHaveAttribute("aria-current");
    await list.click(keyOf(b), ["Shift"]);
    expect(list.selected()).toEqual([keyOf(a), keyOf(b)]);

    await list.click(top(a));
    await list.click(keyOf(b), ["Shift"]);
    expect(list.selected()).toEqual([keyOf(x), keyOf(a), keyOf(b)]);
  });

  it("Shift-click adds one row when the row it would start from is gone", async () => {
    await using stack = new AsyncDisposableStack();
    const list = await openList(stack);
    await list.click(top(a), [modifier]);
    await list.readResult();
    await list.click(keyOf(c), ["Shift"]);
    expect(list.selected()).toEqual([keyOf(a), keyOf(c)]);
  });

  it("Shift-click adds one row when the row that was opened is gone", async () => {
    await using stack = new AsyncDisposableStack();
    const list = await openList(stack);
    await list.click(keyOf(a));
    await expect.element(page.elementLocator(list.row(keyOf(a)))).toHaveAttribute("aria-current");
    await act(() => useUiStateStore.setState({ projectExpandedById: {} }));
    await vi.waitFor(() => expect(list.row(keyOf(a))).toBeNull());
    await list.click(keyOf(b), ["Shift"]);
    expect(list.selected()).toEqual([keyOf(a), keyOf(b)]);
  });

  describe("with a project room", () => {
    const seatOn = (environmentId: EnvironmentId, threadId: ThreadId) => ({
      environmentId,
      threadId,
    });
    const elsewhere = seatOn(EnvironmentId.make("mini"), ThreadId.make("away"));
    const refs = [...[x, a, b].map((member) => seatOn(member.environmentId, member.id)), elsewhere];
    const summary = {
      room: {
        id: RoomId.make("covers"),
        projectId: web.id,
        title: "Covers",
        archivedAt: null,
        pausedAt: null,
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      ownerUnreadCount: 0,
      leadThreadId: x.id,
      seatThreadIds: [],
      seatThreadRefs: refs,
      seatSummaries: ["Lead", "Design", "Draw", "Export"].map((name) => ({
        seatId: name,
        handle: name,
        name,
        state: "idle",
      })),
    } as unknown as ProjectRoomSummary;
    const roomRow = "room:local:covers";
    const seatRow = (key: string) => `seat:local:covers:${key}`;

    // The lead and its members have no row of their own, also not in their open project.
    const listed = {
      threads: [x, a, { ...b, hasPendingApprovals: true }, c],
      rows: [roomRow, keyOf(c)],
    };

    async function openRoom(stack: AsyncDisposableStack, shown = listed, shownSummary = summary) {
      stack.defer(() => {
        appAtomRegistry.set(roomSummariesByEnvironmentAtom as never, new Map() as never);
        removeLocalStorageItem("t3code:sidebar:expanded-rooms");
      });
      appAtomRegistry.set(
        roomSummariesByEnvironmentAtom as never,
        new Map([[web.environmentId, [shownSummary]]]) as never,
      );
      // Hooks, so they are granted before the sidebar mounts.
      const scopes = [vi.mocked(useEnvironmentScope), vi.mocked(readEnvironmentScope)];
      for (const scope of scopes) scope.mockReturnValue(true);
      stack.defer(() => {
        for (const scope of scopes) scope.mockReset();
      });
      const list = await openList(stack, shown);
      const toggle = () =>
        list.row(roomRow).querySelector<HTMLElement>('button[aria-label="Members of Covers"]')!;
      return { ...list, toggle };
    }

    it("says who waits, and opens the room, its member, or the room for a member out of reach", async () => {
      await using stack = new AsyncDisposableStack();
      const list = await openRoom(stack);
      expect(list.row(roomRow).textContent).toContain("Draw needs approval");
      await list.click(roomRow);
      await vi.waitFor(() => expect(list.path()).toBe(`/local/${x.id}`));

      await userEvent.click(page.elementLocator(list.toggle()));
      await vi.waitFor(() => expect(list.row(seatRow(keyOf(b)))).not.toBeNull());
      expect(list.path()).toBe(`/local/${x.id}`);
      await list.click(seatRow(keyOf(b)));
      await vi.waitFor(() => expect(list.path()).toBe(`/local/${b.id}`));
      await list.click(seatRow(`mini:${elsewhere.threadId}`));
      await vi.waitFor(() => expect(list.path()).toBe(`/local/${x.id}`));
    });

    it("shows waitingOnChildren status, seat subagent badge, and clickable subagent child rows when expanded", async () => {
      await using stack = new AsyncDisposableStack();
      const childThreadId = ThreadId.make("sub-design-1");
      const summaryWithSubagents = {
        ...summary,
        activeSubagentCount: 2,
        waitingOnChildrenCount: 1,
        seatSummaries: [
          { seatId: "Lead", handle: "Lead", name: "Lead", state: "idle" },
          {
            seatId: "Design",
            handle: "Design",
            name: "Design",
            state: "idle",
            waitingOnChildren: true,
            activeSubagentCount: 2,
          },
          { seatId: "Draw", handle: "Draw", name: "Draw", state: "idle" },
          { seatId: "Export", handle: "Export", name: "Export", state: "idle" },
        ],
      } as unknown as ProjectRoomSummary;
      const { Atom } = await import("effect/reactivity");
      const subSpy = vi.spyOn(roomsEnvironment, "subscribe").mockReturnValue(
        Atom.make(
          AsyncResult.success({
            rooms: [summaryWithSubagents],
            detail: {
              room: summary.room,
              seats: [
                {
                  seatId: "Design",
                  environmentId: web.environmentId,
                  threadId: a.id,
                  waitingOnChildren: true,
                  activeSubagentCount: 2,
                  activeSubagents: [
                    {
                      id: "sub:1",
                      parentId: null,
                      title: "Palette Explorer",
                      role: "app_owned",
                      status: "running",
                      stepSummary: "Comparing contrast",
                      startedAt: "2026-01-01T00:00:00.000Z",
                      threadId: childThreadId,
                      environmentId: web.environmentId,
                      waitingForOwner: false,
                      isRemote: false,
                    },
                    {
                      id: "sub:2",
                      parentId: "sub:1",
                      title: "Icon Audit",
                      role: "provider_native",
                      status: "waiting",
                      stepSummary: null,
                      startedAt: "2026-01-01T00:00:05.000Z",
                      threadId: null,
                      environmentId: web.environmentId,
                      waitingForOwner: true,
                      requestKind: "approval",
                      isRemote: false,
                    },
                  ],
                },
              ],
              entries: [],
              pendingRequests: [],
              latestSeq: 0,
              ownerUnreadCount: 0,
              leadUnreadCount: 0,
            },
            archivedRoom: null,
          }),
        ) as never,
      );
      stack.defer(() => subSpy.mockRestore());

      const list = await openRoom(
        stack,
        { threads: [x, a, b, c], rows: [roomRow, keyOf(c)] },
        summaryWithSubagents,
      );
      expect(list.row(roomRow).textContent).toContain("Waiting for 2 subagents");
      await userEvent.click(page.elementLocator(list.toggle()));
      await vi.waitFor(() => expect(list.row(seatRow(keyOf(a)))).not.toBeNull());
      expect(list.row(seatRow(keyOf(a))).textContent).toContain("Waiting for 2 subagents");
      expect(
        list.row(seatRow(keyOf(a))).querySelector('[data-testid="sidebar-seat-subagents-badge"]')
          ?.textContent,
      ).toBe("2");
      await expect.element(page.getByText("Palette Explorer")).toBeVisible();
      await expect.element(page.getByText("Icon Audit")).toBeVisible();
      await expect.element(page.getByText("Needs approval")).toBeVisible();

      await userEvent.click(page.getByText("Palette Explorer"));
      await vi.waitFor(() => expect(list.path()).toBe(`/local/${childThreadId}`));
    });

    it("opens and closes with the arrow keys and keeps the open member in sight", async () => {
      await using stack = new AsyncDisposableStack();
      const list = await openRoom(stack);
      const focused = () => document.activeElement?.getAttribute("data-sidebar-row");
      list.row(roomRow).focus();
      await userEvent.keyboard("{ArrowRight}");
      await vi.waitFor(() => expect(list.row(seatRow(keyOf(a)))).not.toBeNull());
      await userEvent.keyboard("{ArrowDown}{ArrowDown}");
      expect(focused()).toBe(seatRow(keyOf(a)));
      await userEvent.keyboard("{Enter}");
      await vi.waitFor(() => expect(list.path()).toBe(`/local/${a.id}`));
      await userEvent.keyboard("{ArrowLeft}");
      expect(focused()).toBe(roomRow);
      await userEvent.keyboard("{ArrowLeft}");
      await vi.waitFor(() => expect(list.row(seatRow(keyOf(b)))).toBeNull());
      expect(list.row(seatRow(keyOf(a)))).not.toBeNull();
    });

    it("says that Archive and Delete take the lead's thread, and asks whatever the settings say", async () => {
      await using stack = new AsyncDisposableStack();
      const list = await openRoom(stack);
      stack.use(
        clientSettings({
          ...getClientSettings(),
          confirmThreadArchive: false,
          confirmThreadDelete: false,
        }),
      );
      const show = vi.fn();
      const confirm = vi.fn().mockResolvedValue(false);
      const localApi = vi
        .mocked(readLocalApi)
        .mockReturnValue({ contextMenu: { show }, dialogs: { confirm } } as never);
      stack.defer(() => void localApi.mockReset());
      const choose = async (rowId: string, action: string) => {
        show.mockReset().mockResolvedValue(action);
        confirm.mockClear();
        await userEvent.click(page.elementLocator(list.row(rowId)), {
          button: "right",
          position: { x: 40, y: 8 },
        });
        await vi.waitFor(() => expect(confirm).toHaveBeenCalledOnce());
        return confirm.mock.calls[0]![0] as string;
      };

      const archives = await choose(roomRow, "archive");
      expect(archives).toContain(`Archive the lead's thread "${x.title}"?`);
      expect(archives).toContain(
        "Restore this thread in Settings → Archive to bring the room back",
      );
      const labels = show.mock.calls[0]![0].map((item: { label: string }) => item.label);
      expect(labels.slice(-2)).toEqual(["Archive lead's thread…", "Delete lead's thread…"]);
      const deletes = await choose(roomRow, "delete");
      expect(deletes).toContain(`Delete the lead's thread "${x.title}"?`);
      expect(deletes).toContain('The room "Covers" leaves Rooms for good');

      await list.click(roomRow, [modifier]);
      await list.click(keyOf(c), [modifier]);
      expect(list.selected()).toEqual([keyOf(x), keyOf(c)].toSorted());
      expect(await choose(keyOf(c), "delete")).toContain("lead's thread of these rooms: Covers.");
      expect(list.settled()).toEqual([]);
    });

    it("selects and settles from a member's row without touching the rows around it", async () => {
      await using stack = new AsyncDisposableStack();
      const list = await openRoom(stack);
      await userEvent.click(page.elementLocator(list.toggle()));
      const [asks, idle] = [seatRow(keyOf(b)), seatRow(keyOf(a))];
      await vi.waitFor(() => expect(list.row(idle)).not.toBeNull());
      await list.click(asks);
      await list.click(idle, ["Shift"]);
      expect(list.selected()).toEqual([keyOf(a), keyOf(b)].toSorted());
      await list.press(asks);
      await list.moveTo(idle);
      await list.release(idle);
      expect(list.settled().toSorted()).toEqual([a.id, b.id].toSorted());
    });

    it("returns the members to the lists only while the lead's thread is known to be gone", async () => {
      await using stack = new AsyncDisposableStack();
      const list = await openRoom(stack);
      const leadGone = (gone: boolean | null) =>
        act(() => appAtomRegistry.set(leadGoneAtom.current as never, gone as never));
      stack.defer(() => void leadGone(false));
      const membersListed = () => [top(b), keyOf(a), keyOf(b)].map((id) => list.row(id) !== null);

      // The lead's machine went away, which says nothing about the thread.
      await leadGone(null);
      expect(list.row(roomRow)).not.toBeNull();
      expect(membersListed()).toEqual([false, false, false]);

      await leadGone(true);
      await vi.waitFor(() => expect(list.row(roomRow)).toBeNull());
      expect(membersListed()).toEqual([true, true, true]);

      await leadGone(null);
      expect(list.row(roomRow)).toBeNull();
      await leadGone(false);
      await vi.waitFor(() => expect(membersListed()).toEqual([false, false, false]));
      expect(list.row(roomRow)).not.toBeNull();
    });

    it("keeps a member out of what its thread group carries and unpins", async () => {
      await using stack = new AsyncDisposableStack();
      const inGroup = { group: { id: "g", name: "Launch" }, pinnedAt: "2026-01-01T00:00:00.000Z" };
      const d = { ...threadShell(web.id, 4), ...inGroup, pinnedOrderKey: "db" };
      const list = await openRoom(stack, {
        threads: [x, a, { ...b, ...inGroup }, { ...c, ...inGroup, pinnedOrderKey: "da" }, d],
        rows: [roomRow, keyOf(c), keyOf(d)],
      });
      await userEvent.click(page.elementLocator(list.toggle()));
      await vi.waitFor(() => expect(list.row(seatRow(keyOf(b)))).not.toBeNull());

      const composer = document.createElement("div");
      Object.assign(composer.style, { position: "fixed", inset: "0 0 0 auto", width: "40px" });
      composer.setAttribute("data-thread-context-drop", "true");
      document.body.append(composer);
      stack.defer(() => composer.remove());
      const dropped = vi.fn();
      composer.addEventListener(THREAD_CONTEXT_DROP_EVENT, (event) =>
        dropped((event as CustomEvent).detail),
      );
      await list.dragOut("group:pinned:g");
      expect(dropped).toHaveBeenCalledWith(
        [c, d].map((thread) => ({ environmentId: thread.environmentId, threadId: thread.id })),
      );

      const localApi = vi
        .mocked(readLocalApi)
        .mockReturnValue({ dialogs: { confirm: vi.fn().mockResolvedValue(true) } } as never);
      stack.defer(() => void localApi.mockReset());
      await userEvent.click(page.getByRole("button", { name: "Group actions for Launch" }));
      await userEvent.click(page.getByRole("menuitem", { name: "Unpin group" }));
      await vi.waitFor(() => expect(list.settled().toSorted()).toEqual([c.id, d.id].toSorted()));
    });

    it("renames a room, and nothing in place of a member it cannot name", async () => {
      await using stack = new AsyncDisposableStack();
      const list = await openRoom(stack, listed, { ...summary, seatSummaries: undefined });
      const show = vi.fn().mockResolvedValue(null);
      const localApi = vi.mocked(readLocalApi).mockReturnValue({ contextMenu: { show } } as never);
      stack.defer(() => void localApi.mockReset());
      const menuRenames = async (rowId: string) => {
        show.mockClear();
        await userEvent.click(page.elementLocator(list.row(rowId)), {
          button: "right",
          position: { x: 40, y: 8 },
        });
        await vi.waitFor(() => expect(show).toHaveBeenCalledOnce());
        const items = show.mock.calls[0]![0] as { id: string; disabled?: boolean }[];
        return !items.find(({ id }) => id === "rename")!.disabled;
      };
      await userEvent.click(page.elementLocator(list.toggle()));
      const member = seatRow(keyOf(a));
      await vi.waitFor(() => expect(list.row(member)).not.toBeNull());
      expect(await menuRenames(member)).toBe(false);
      list.row(member).focus();
      await userEvent.keyboard("{F2}");
      await userEvent.dblClick(page.elementLocator(list.row(member)), {
        position: { x: 40, y: 8 },
      });
      expect(page.getByRole("textbox", { name: /title|name/i }).elements()).toEqual([]);

      expect(await menuRenames(roomRow)).toBe(true);
      list.row(roomRow).focus();
      await userEvent.keyboard("{F2}");
      await expect.element(page.getByRole("textbox", { name: "Room title" })).toHaveValue("Covers");
      // The room is gone, so its editor must not carry on as the editor of the lead's thread.
      await act(() =>
        appAtomRegistry.set(roomSummariesByEnvironmentAtom as never, new Map() as never),
      );
      await vi.waitFor(() => expect(list.row(keyOf(x))).not.toBeNull());
      expect(page.getByRole("textbox", { name: /title|name/i }).elements()).toEqual([]);
    });

    it("lists a member's question again when its snooze ends on a machine out of scope", async () => {
      await using stack = new AsyncDisposableStack();
      stack.use(fakeTimers());
      vi.setSystemTime("2026-01-03T00:00:00.000Z");
      writeLocalStorageValue(SCOPE_KEY, "local", "all", Schema.String);
      stack.defer(() => removeLocalStorageItem(SCOPE_KEY));
      vi.mocked(usePrimaryEnvironmentId).mockReturnValue(web.environmentId);
      stack.defer(() => void vi.mocked(usePrimaryEnvironmentId).mockReset());
      vi.mocked(useEnvironmentIdentities).mockReturnValue([
        { environmentId: web.environmentId, label: "Laptop" },
        { environmentId: elsewhere.environmentId, label: "Mini" },
      ]);
      stack.defer(() => void vi.mocked(useEnvironmentIdentities).mockReset());
      const snoozed = {
        ...threadShell(web.id, 9),
        ...elsewhere,
        id: elsewhere.threadId,
        hasPendingUserInput: true,
        pendingUserInputAt: "2026-01-01T00:00:00.000Z",
        snoozedAt: "2026-01-02T00:00:00.000Z",
        snoozedUntil: "2026-01-03T00:00:30.000Z",
      };
      const list = await openRoom(stack, {
        threads: [x, a, b, c, snoozed],
        rows: [roomRow, keyOf(c)],
      });
      expect(list.row(roomRow).textContent).not.toContain("Export needs an answer");
      await act(() => void vi.advanceTimersByTime(30_000));
      expect(list.row(roomRow).textContent).toContain("Export needs an answer");
    });
  });
});

describe("sidebar thread click", () => {
  it("numbers rows in the order they are drawn when a project folder is open", async () => {
    using _settings = clientSettings(DEFAULT_CLIENT_SETTINGS);
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    using stack = new DisposableStack();
    const ui = useUiStateStore.getState();
    stack.defer(() => useUiStateStore.setState(ui, true));
    const [web, api] = [project("web"), project("api")];
    useUiStateStore.setState({
      projectExpandedById: { [hybridProjectFolderExpansionKey(web.environmentId, web.id)]: true },
    });
    vi.mocked(useProjects).mockReturnValue([web, api]);
    vi.mocked(useQuietThreadShells).mockReturnValue([
      threadShell(api.id, 0),
      threadShell(web.id, 1),
      threadShell(api.id, 2),
    ]);
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);
    vi.mocked(useEnvironmentScope).mockReturnValue(true);
    vi.mocked(useConnectedEnvironmentIds).mockReturnValue([web.environmentId]);
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(new Set([web.environmentId]));
    stack.defer(() => vi.mocked(useConnectedEnvironmentIds).mockReset());
    stack.defer(() => vi.mocked(useServerConfigEnvironmentIds).mockReset());
    stack.defer(() => vi.mocked(useEnvironmentScope).mockReset());
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: null,
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn(),
      routeDraftId: null,
      routeThreadRef: null,
    });
    await using screen = await render(
      <SidebarProvider>
        <div style={{ width: 256 }}>
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </div>
      </SidebarProvider>,
    );
    await expect.element(screen.getByText("Thread 1").first()).toBeVisible();
    const drawn = [...screen.container.querySelectorAll<HTMLElement>("[data-thread-item]")].map(
      (row) => row.dataset.threadItem,
    );
    // The open folder owns its thread, so "Recent activity" does not list it again.
    expect(drawn[0]).toBe("local:thread-1");
    expect(drawn.toSorted()).toEqual(["local:thread-0", "local:thread-1", "local:thread-2"]);
    // Its row keeps its place in the list and still drags out to the composer.
    const row = screen.container.querySelector<HTMLElement>('[data-sidebar-row="local:thread-1"]')!;
    const from = row.getBoundingClientRect();
    const composer = document.createElement("div");
    Object.assign(composer.style, { position: "fixed", inset: "0 0 0 auto", width: "40px" });
    composer.setAttribute("data-thread-context-drop", "true");
    document.body.append(composer);
    stack.defer(() => composer.remove());
    const dropped = vi.fn();
    composer.addEventListener(THREAD_CONTEXT_DROP_EVENT, (event) =>
      dropped((event as CustomEvent).detail),
    );
    const move = (type: string, x: number, buttons: number) =>
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        isPrimary: true,
        pointerId: 1,
        button: 0,
        buttons,
        clientX: x,
        clientY: from.y + 10,
      });
    await act(() => void row.dispatchEvent(move("pointerdown", from.x + 60, 1)));
    await act(() => void document.dispatchEvent(move("pointermove", from.x + 80, 1)));
    await act(() => void document.dispatchEvent(move("pointermove", window.innerWidth - 10, 1)));
    await act(() => void document.dispatchEvent(move("pointerup", window.innerWidth - 10, 0)));
    expect(dropped).toHaveBeenCalledWith([{ environmentId: "local", threadId: "thread-1" }]);
    await userEvent.keyboard("{Control>}1{/Control}");
    await vi.waitFor(() => expect(screen.router!.state.location.pathname).toBe("/local/thread-1"));
    await userEvent.keyboard("{Control>}2{/Control}");
    await vi.waitFor(() =>
      expect(screen.router!.state.location.pathname).toBe(`/${drawn[1]!.replace(":", "/")}`),
    );
  });

  // regression: #40715 macOS counts quick clicks on different rows, so the next row got detail 2 and was ignored
  it("opens another thread when the click arrives with a double-click count", async () => {
    const activeProject = project("active");
    const threads = [threadShell(activeProject.id, 0), threadShell(activeProject.id, 1)];
    const routeThreadRef: ScopedThreadRef = {
      environmentId: activeProject.environmentId,
      threadId: threads[0]!.id,
    };
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef: routeThreadRef });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: {
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
      },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef,
    });
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
      { router: "/local/thread-0" },
    );
    const navigate = vi.spyOn(screen.router!, "navigate").mockResolvedValue(undefined);

    const openRow = screen.getByText("Thread 0").first().element();
    await act(() => {
      openRow.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, detail: 2 }),
      );
    });
    expect(navigate).not.toHaveBeenCalled();

    const row = screen.getByText("Thread 1").first().element();
    await act(() => {
      row.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 2 }));
    });

    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({ params: expect.objectContaining({ threadId: "thread-1" }) }),
    );
  });
});

describe("sidebar settled pagination", () => {
  it("retries a failed page without revealing another one", async () => {
    // Threads below `loaded` are listed; a page past them fails while `failing` is set.
    let loaded = 0;
    let failing = false;
    const originalShelf = vi.mocked(shelfHooks.useOlderSettledShelf).getMockImplementation()!;
    using _shelf = vi.spyOn(shelfHooks, "useOlderSettledShelf").mockImplementation((input) => {
      const [, setVersion] = useState(0);
      if (!failing) loaded = Math.max(loaded, input.visibleCount);
      return {
        ...originalShelf(input),
        isListed: (thread) => Number(thread.id.split("-")[1]) < loaded,
        failed: input.visibleCount > loaded,
        retry: () => {
          if (input.visibleCount <= loaded) return;
          failing = false;
          setVersion((version) => version + 1);
        },
      };
    });
    const activeProject = project("active");
    const threads = Array.from({ length: 70 }, (_, index) =>
      makeThreadFixture({
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
        id: ThreadId.make(`settled-${String(index).padStart(2, "0")}`),
        title: `Settled thread ${index}`,
        settledOverride: "settled",
        settledAt: "2026-01-01T00:00:00.000Z",
      }),
    );
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(
      new Set([activeProject.environmentId]),
    );
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const shelf = screen.container.querySelector<HTMLElement>(
      '[data-sidebar-row="shelf:settled"]',
    )!;
    if (shelf.getAttribute("aria-expanded") === "false") await act(() => shelf.click());
    const settledRows = () =>
      screen.container.querySelectorAll(
        '[data-sidebar-parent="shelf:settled"][data-sidebar-row]:not([data-sidebar-row="settled:more"])',
      ).length;
    const retryButton = screen.getByRole("button", {
      name: "Could not load older threads. Retry",
      exact: true,
    });
    const moreButton = screen.getByRole("button", { name: /^Show \d+ more$/ });

    await expect.element(moreButton).toBeInTheDocument();
    expect(settledRows()).toBe(10);

    failing = true;
    await act(() => (moreButton.element() as HTMLButtonElement).click());
    await expect.element(retryButton).toBeInTheDocument();
    expect(settledRows()).toBe(10);
    await act(() => (retryButton.element() as HTMLButtonElement).click());
    await expect.element(moreButton).toBeInTheDocument();
    expect(settledRows()).toBe(35);
  });

  // regression: #55393 one offline environment's failed page blocked revealing rows other environments already loaded
  it("reveals loaded rows while another environment's page has failed", async () => {
    const originalShelf = vi.mocked(shelfHooks.useOlderSettledShelf).getMockImplementation()!;
    using _shelf = vi.spyOn(shelfHooks, "useOlderSettledShelf").mockImplementation((input) => ({
      ...originalShelf(input),
      isListed: () => true,
      failed: true,
      retry: () => {},
    }));
    const activeProject = project("active");
    const threads = Array.from({ length: 70 }, (_, index) =>
      makeThreadFixture({
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
        id: ThreadId.make(`settled-${String(index).padStart(2, "0")}`),
        title: `Settled thread ${index}`,
        settledOverride: "settled",
        settledAt: "2026-01-01T00:00:00.000Z",
      }),
    );
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(
      new Set([activeProject.environmentId]),
    );
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const shelf = screen.container.querySelector<HTMLElement>(
      '[data-sidebar-row="shelf:settled"]',
    )!;
    if (shelf.getAttribute("aria-expanded") === "false") await act(() => shelf.click());
    const settledRows = () =>
      screen.container.querySelectorAll(
        '[data-sidebar-parent="shelf:settled"][data-sidebar-row]:not([data-sidebar-row="settled:more"])',
      ).length;
    const more = () =>
      screen.container.querySelector<HTMLButtonElement>('[data-sidebar-row="settled:more"]')!;
    await expect.poll(() => more()).not.toBeNull();
    expect(settledRows()).toBe(10);

    await act(() => more().click());

    await expect.poll(settledRows).toBe(35);
  });
});

describe("sidebar settled placement", () => {
  // regression: #57384 a settled thread showed in Active while its environment's config was missing
  it("keeps a settled thread in Settled while its environment's config has not loaded", async () => {
    const activeProject = project("active");
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([
      makeThreadFixture({
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
        id: ThreadId.make("settled-thread"),
        title: "Settled thread",
        settledOverride: "settled",
        settledAt: "2026-01-01T00:00:00.000Z",
      }),
    ]);
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(new Set());
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const shelf = () =>
      screen.container.querySelector<HTMLElement>('[data-sidebar-row="shelf:settled"]');
    await expect.poll(shelf).not.toBeNull();
    if (shelf()!.getAttribute("aria-expanded") === "false") await act(() => shelf()!.click());

    await expect
      .poll(
        () =>
          screen.container.querySelectorAll(
            '[data-sidebar-parent="shelf:settled"][data-sidebar-row]:not([data-sidebar-row="settled:more"])',
          ).length,
      )
      .toBe(1);
  });

  // regression: #61399 Settled rows drew the project icon after the layout hid it
  it("hides the project icon on a settled row when the layout hides it", async () => {
    const previousSettings = getClientSettings();
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      sidebarRowLayout: { hidden: ["projectIcon"] },
    });
    const activeProject = project("active");
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([
      makeThreadFixture({
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
        id: ThreadId.make("settled-thread"),
        title: "Settled thread",
        settledOverride: "settled",
        settledAt: "2026-01-01T00:00:00.000Z",
      }),
    ]);
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    await using _restore = {
      [Symbol.asyncDispose]: async () => __setClientSettingsForTests(previousSettings),
    };
    const shelf = () =>
      screen.container.querySelector<HTMLElement>('[data-sidebar-row="shelf:settled"]');
    await expect.poll(shelf).not.toBeNull();
    if (shelf()!.getAttribute("aria-expanded") === "false") await act(() => shelf()!.click());
    const settledRow = () =>
      screen.container.querySelector<HTMLElement>(
        '[data-sidebar-parent="shelf:settled"][data-sidebar-row]:not([data-sidebar-row="settled:more"])',
      );
    await expect.poll(settledRow).not.toBeNull();

    expect(settledRow()!.querySelector('[data-slot="project-monogram"]')).toBeNull();
  });
});

async function useDesktopViewport() {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  // The event can trail the new size, and a resize cancels a press in progress.
  const resized =
    viewport.width === 1280 && viewport.height === 800
      ? null
      : new Promise((resolve) => window.addEventListener("resize", resolve, { once: true }));
  await page.viewport(1280, 800);
  await resized;
  return { [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height) };
}

/** Elements that poke out of the card, which would paint over the card next to it. */
function overflowingParts(card: HTMLElement) {
  const box = card.getBoundingClientRect();
  return [...card.querySelectorAll<HTMLElement>("*")].flatMap((node) => {
    const rect = node.getBoundingClientRect();
    const past = Math.max(
      rect.right - box.right,
      box.left - rect.left,
      rect.bottom - box.bottom,
      box.top - rect.top,
    );
    return rect.width > 0 && rect.height > 0 && past > 0.5
      ? [`${Math.round(past)}px ${node.outerHTML.slice(0, 60)}`]
      : [];
  });
}

describe("sidebar thread card layout", () => {
  const states = ["plain", "long", "linked", "working", "pinned"] as const;
  const RUNNING_TERMINALS = ["term-1"];
  // Heights per thread state, in the order above, including the li's py-0.5.
  it.each([
    { name: "default", layout: {}, heights: [82, 82, 82, 82, 82] },
    // Heights are measured back at the 16px default, so the card must scale with its contents.
    {
      name: "default, 20px interface font",
      layout: {},
      fontSize: 20,
      heights: [82, 82, 82, 82, 82],
    },
    {
      name: "everything on one line",
      layout: {
        top: [
          "projectIcon",
          "projectName",
          "title",
          "branch",
          "terminals",
          "pullRequest",
          "issues",
          "agents",
          "spacer",
          "time",
        ],
        middle: [],
        bottom: [],
        hidden: ["environment"],
      },
      heights: [40, 40, 40, 40, 40],
    },
    {
      name: "fixed height",
      layout: {
        top: ["projectIcon", "projectName", "spacer"],
        middle: ["title"],
        bottom: ["branch", "spacer", "agents"],
        // An older layout that kept only one line still means a fixed height.
        keep: ["bottom"],
      },
      heights: [82, 82, 82, 82, 82],
    },
    {
      // A kept line with nothing on it still folds.
      name: "fixed height, title on top, empty middle",
      layout: {
        top: ["projectIcon", "title", "time"],
        middle: [],
        bottom: ["branch", "spacer", "pullRequest", "agents"],
        hidden: ["projectName", "terminals", "issues"],
        keep: ["middle", "bottom"],
      },
      heights: [58, 58, 58, 58, 58],
    },
    {
      name: "fixed height with only the title",
      layout: {
        top: [],
        middle: ["title"],
        bottom: [],
        hidden: [
          "projectIcon",
          "projectName",
          "branch",
          "agents",
          "environment",
          "terminals",
          "subagents",
          "pullRequest",
          "issues",
        ],
        keep: ["middle", "bottom"],
      },
      heights: [64, 64, 64, 64, 64],
    },
    {
      name: "fixed height with only agents under the title",
      layout: {
        top: ["projectIcon", "projectName"],
        middle: ["title"],
        bottom: ["spacer", "agents"],
        hidden: ["branch", "terminals", "pullRequest", "issues", "time"],
        keep: ["middle", "bottom"],
      },
      heights: [82, 82, 82, 82, 82],
    },
    {
      // The time keeps a sparse card's last line, so that line never folds.
      name: "time on the bottom line",
      layout: {
        top: ["projectIcon", "projectName"],
        middle: ["title"],
        bottom: ["branch", "spacer", "time"],
      },
      heights: [82, 82, 82, 82, 82],
    },
    {
      // Under Fit, only the long title takes a second line; the hint stays at one line.
      name: "title wrapping onto two lines",
      layout: { middle: ["title:wrap"] },
      heights: [82, 102, 82, 82, 82],
      reserved: [82, 82, 82, 82, 82],
    },
    {
      // Same height reserves the second line on every card.
      name: "title wrapping, same height",
      layout: { middle: ["title:wrap"], keep: ["middle", "bottom"] },
      heights: [102, 102, 102, 102, 102],
    },
    {
      // On the top line hover controls narrow the title, so it reserves both lines to not jump.
      name: "title wrapping on the top line",
      layout: {
        top: ["projectIcon", "title:wrap", "time"],
        middle: [],
        bottom: ["environment:wide", "spacer", "pullRequest", "agents"],
        hidden: ["projectName"],
      },
      heights: [78, 78, 78, 78, 78],
    },
    {
      // With the time hidden, a status still shows, at the end of the top line.
      name: "time hidden",
      layout: {
        top: ["projectIcon", "projectName", "spacer"],
        middle: ["title"],
        bottom: ["branch", "spacer", "terminals", "pullRequest", "issues", "agents"],
        hidden: ["time"],
      },
      heights: [82, 82, 82, 82, 82],
    },
    {
      // A time that ends the top line sits in the status slot, even after agents fold into it.
      name: "title on top, agents folding into its line",
      layout: {
        top: ["projectIcon", "title", "time"],
        middle: [],
        bottom: ["branch", "agents"],
        hidden: ["projectName", "terminals", "pullRequest", "issues", "environment"],
      },
      heights: [40, 58, 58, 58, 58],
    },
    {
      name: "compact forms",
      layout: {
        top: ["projectIcon", "projectName", "branch:compact", "spacer", "time"],
        middle: ["title", "environment:compact"],
        bottom: ["terminals", "pullRequest", "issues", "spacer", "agents"],
      },
      heights: [64, 64, 82, 64, 64],
    },
    {
      name: "empty middle, title on the bottom line",
      layout: {
        top: ["projectIcon", "projectName", "spacer", "time"],
        middle: [],
        bottom: ["title", "branch", "pullRequest", "issues", "agents"],
      },
      heights: [62, 62, 62, 62, 62],
    },
    // Threads on two machines show the environment; the long thread lives on the second one.
    {
      name: "two environments, wide environment on the bottom line",
      layout: {
        top: ["projectIcon", "projectName", "spacer", "time"],
        middle: ["title"],
        bottom: ["environment:wide", "branch", "spacer", "pullRequest", "issues", "agents"],
      },
      heights: [82, 82, 82, 82, 82],
      environments: 2,
    },
    {
      name: "two environments, wide environment crowding the title's line",
      layout: {
        top: ["projectIcon", "title", "environment:wide", "spacer", "time"],
        middle: [],
        bottom: ["branch", "spacer", "pullRequest", "agents"],
      },
      heights: [40, 58, 58, 58, 58],
      environments: 2,
    },
  ])("$name: every card fits the height it reserves", async (row) => {
    const { layout, heights } = row;
    const environments = "environments" in row ? row.environments : 1;
    const scale = ("fontSize" in row ? row.fontSize : 16) / 16;
    await using _viewport = await useDesktopViewport();
    using stack = new DisposableStack();
    const root = document.documentElement;
    const previousFontSize = root.style.fontSize;
    root.style.fontSize = `${16 * scale}px`;
    stack.defer(() => {
      root.style.fontSize = previousFontSize;
    });
    const style = document.createElement("style");
    style.textContent = appCss;
    document.head.append(style);
    stack.defer(() => style.remove());
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, sidebarRowLayout: layout });
    const shortProject = project("web");
    const longName = "a-project-name-long-enough-to-crowd-any-line-it-is-placed-on";
    const remoteId = EnvironmentId.make("remote");
    const remoteLabel = "Studio Mac mini in the back office";
    const longProject = {
      ...project("long"),
      title: longName,
      ...(environments === 2 && { environmentId: remoteId }),
    };
    const environmentId = shortProject.environmentId;
    vi.mocked(useEnvironmentIdentities).mockReturnValue([
      { environmentId, label: "This Mac" },
      ...(environments === 2 ? [{ environmentId: remoteId, label: remoteLabel }] : []),
    ]);
    stack.defer(() => vi.mocked(useEnvironmentIdentities).mockRestore());
    const thread = (state: (typeof states)[number]) =>
      makeThreadFixture({
        environmentId: state === "long" ? longProject.environmentId : environmentId,
        id: ThreadId.make(`thread-${state}`),
        projectId: state === "long" ? longProject.id : shortProject.id,
        title:
          state === "long"
            ? "A thread title long enough that it can never fit on one sidebar line at all"
            : `Thread ${state}`,
        branch:
          state === "long"
            ? "feature/a-branch-name-long-enough-to-crowd-the-line-it-sits-on-too"
            : state === "plain"
              ? null
              : "fix/login",
        pinnedAt: state === "pinned" ? "2026-01-01T00:00:00.000Z" : null,
        ...(state === "working" && {
          runtime: {
            status: "running" as const,
            activeRunId: null,
            providerInstanceId: ProviderInstanceId.make("codex"),
            providerName: "Codex",
            lastError: null,
            updatedAt: "2026-01-01T00:00:00.000Z",
          },
        }),
        ...(state === "linked" && {
          pullRequests: [
            {
              host: "github.com",
              repository: "pingdotgg/t3code",
              number: 4242,
              url: "https://github.com/pingdotgg/t3code/pull/4242",
              source: "manual" as const,
              linkedAt: "2026-01-01T00:00:00.000Z",
              snapshot: null,
              stack: null,
            },
          ],
          issues: [
            {
              tracker: IssueTrackerKind.make("linear"),
              host: "linear.app",
              scope: "example",
              key: "ABCDE-1234",
              projectId: shortProject.id,
              url: "https://linear.app/example/issue/ABCDE-1234",
              source: "manual" as const,
              linkedAt: "2026-01-01T00:00:00.000Z",
              displayKey: "ABCDE-1234",
              title: "Login redirect loops",
            },
          ],
        }),
      });
    vi.mocked(useThreadRunningTerminalIds).mockImplementation(({ threadId }) =>
      threadId === ThreadId.make("thread-linked") ? RUNNING_TERMINALS : [],
    );
    stack.defer(() => vi.mocked(useThreadRunningTerminalIds).mockRestore());
    // No machine reports in here, so the Working shelf holds the running thread as a card.
    writeLocalStorageValue("t3code:sidebar:working-expanded", true, false, Schema.Boolean);
    stack.defer(() => removeLocalStorageItem("t3code:sidebar:working-expanded"));
    // A server config is what lets rows show linked pull requests and issues.
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(new Set([environmentId, remoteId]));
    vi.mocked(useProjects).mockReturnValue([shortProject, longProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(states.map(thread));
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: { environmentId, projectId: shortProject.id },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: null,
    });
    await using screen = await render(
      <SidebarProvider>
        {/* The app sidebar's width, so crowded lines have to fit it. */}
        <div className="flex w-64 min-w-0 flex-col overflow-hidden">
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </div>
      </SidebarProvider>,
    );
    for (const state of states) {
      await expect.element(screen.getByText(thread(state).title).first()).toBeVisible();
    }
    if (!("hidden" in layout && layout.hidden.includes("pullRequest"))) {
      await expect.element(screen.getByRole("link", { name: /PR #4242/ })).toBeInTheDocument();
    }
    for (const [index, state] of states.entries()) {
      const item = screen.container.querySelector<HTMLElement>(
        `[data-thread-item$="thread-${state}"]`,
      )!;
      const card = item.querySelector<HTMLElement>("[data-testid=sidebar-row-card] > div")!;
      const reserved =
        Number.parseFloat(getComputedStyle(item).containIntrinsicSize.replace("auto ", "")) / scale;
      expect(Math.round(item.getBoundingClientRect().height / scale), state).toBe(heights[index]);
      expect(reserved + 4, `${state} reserved`).toBe(
        ("reserved" in row ? row.reserved : heights)[index],
      );
      expect(overflowingParts(card), state).toEqual([]);
      const issueKey = card.querySelector<HTMLElement>(
        '[aria-label^="Issue ABCDE-1234"] span > span',
      );
      if (issueKey) {
        const button = issueKey.closest("button")!;
        const siblings = [...button.parentElement!.children].filter((child) => child !== button);
        // Past its old 64px cap (78px with the icon) the key takes only room the line's other
        // text leaves over.
        const grown = button.getBoundingClientRect().width / scale - 78;
        const clippedText = siblings.filter(
          (child) =>
            child.classList.contains("basis-0") &&
            [child, ...child.querySelectorAll("*")].some(
              (node) => node.scrollWidth > node.clientWidth,
            ),
        );
        if (clippedText.length > 0)
          expect(grown, `${state}: issue key took a label's room`).toBeLessThan(1.5);
        // And it is clipped only when it got at least the spacers' share of that room.
        if (issueKey.scrollWidth > issueKey.clientWidth) {
          const freeRoom = siblings
            .filter((child) => child.classList.contains("flex-1"))
            .reduce((sum, child) => sum + child.getBoundingClientRect().width / scale, 0);
          expect(freeRoom, `${state}: issue key clipped beside free room`).toBeLessThanOrEqual(
            Math.max(grown, 0) + 1,
          );
        }
      }
      if ("top" in layout && layout.top.at(-1) === "time") {
        const inlineTime = card.querySelector(":scope > div:first-child > .tabular-nums");
        expect(inlineTime, `${state}: time outside the status slot`).toBeNull();
      }
      if (state === "working") {
        // The status takes the time's place: on its line, or the top line when the time is hidden.
        const timeLine =
          (["middle", "bottom"] as const).find(
            (line) =>
              line in layout && (layout as Record<string, string[]>)[line]!.includes("time"),
          ) ?? "top";
        const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
        let working: Node | null = null;
        while (working === null && walker.nextNode()) {
          if (walker.currentNode.textContent === "Working") working = walker.currentNode;
        }
        const lines = [...card.children];
        const statusLine = lines.findIndex((line) => line.contains(working));
        expect(statusLine, "working: line holding the status").toBe(
          timeLine === "top" ? 0 : timeLine === "bottom" ? lines.length - 1 : 1,
        );
      }
      // The environment shows wherever the layout places it, as on main, even with one machine.
      const resolved = resolveSidebarRowLayout(layout);
      const placesEnvironment = (["top", "middle", "bottom"] as const).some((line) =>
        resolved[line].some((token) => token.id === "environment"),
      );
      const environmentLabel = state === "long" && environments === 2 ? remoteLabel : "This Mac";
      const showsEnvironment =
        card.querySelector(`[aria-label="${environmentLabel}"]`) !== null ||
        card.textContent?.includes(environmentLabel) === true;
      expect(showsEnvironment, `${state}: environment shown`).toBe(placesEnvironment);
      const title = screen.getByText(thread(state).title, { exact: true }).first().element();
      expect(title.getBoundingClientRect().width, state).toBeGreaterThan(0);
      // Hover swaps the status label for the row's controls.
      await userEvent.hover(card);
      expect(overflowingParts(card), `${state} hovered`).toEqual([]);
    }
  });

  it("shows the running subagents badge on a Working thread with no pending background tasks", async () => {
    await using _viewport = await useDesktopViewport();
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
    const proj = project("t3code");
    const workingWithSubagents = makeThreadFixture({
      environmentId: proj.environmentId,
      id: ThreadId.make("thread-working-subagents"),
      projectId: proj.id,
      title: "J: Three-Tier Telemetry Privacy Audit",
      runtime: {
        status: "running",
        activeRunId: RunId.make("run-active"),
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: "codex",
        lastError: null,
        updatedAt: "2026-06-20T00:05:00.000Z",
      },
      latestRun: {
        runId: RunId.make("run-active"),
        status: "running",
        requestedAt: "2026-06-20T00:00:00.000Z",
        startedAt: "2026-06-20T00:00:00.000Z",
        completedAt: null,
        assistantMessageId: null,
      },
      pendingBackgroundTasks: [],
      runningSubagentCount: 4,
    });
    const workingWithoutSubagents = makeThreadFixture({
      environmentId: proj.environmentId,
      id: ThreadId.make("thread-working-solo"),
      projectId: proj.id,
      title: "Solo working thread",
      runtime: {
        status: "running",
        activeRunId: RunId.make("run-solo"),
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: "codex",
        lastError: null,
        updatedAt: "2026-06-20T00:05:00.000Z",
      },
      latestRun: {
        runId: RunId.make("run-solo"),
        status: "running",
        requestedAt: "2026-06-20T00:00:00.000Z",
        startedAt: "2026-06-20T00:00:00.000Z",
        completedAt: null,
        assistantMessageId: null,
      },
      pendingBackgroundTasks: [],
    });

    vi.mocked(useProjects).mockReturnValue([proj]);
    vi.mocked(useQuietThreadShells).mockReturnValue([
      workingWithSubagents,
      workingWithoutSubagents,
    ]);
    vi.mocked(useHomeEnvironments).mockReturnValue([
      { environmentId: proj.environmentId, link: "live" },
    ]);
    stack.defer(() => vi.mocked(useHomeEnvironments).mockRestore());
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: { environmentId: proj.environmentId, projectId: proj.id },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: null,
    });

    await using screen = await render(
      <SidebarProvider>
        <div className="flex w-64 min-w-0 flex-col overflow-hidden">
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </div>
      </SidebarProvider>,
    );

    await expect.element(screen.getByTestId("sidebar-label-running")).toBeVisible();
    expect(screen.getByTestId("sidebar-row-attention").elements()).toHaveLength(2);
    await expect.element(screen.getByText(workingWithSubagents.title)).toBeVisible();
    await expect.element(screen.getByText(workingWithoutSubagents.title)).toBeVisible();

    const withBadgeRow = screen.container.querySelector<HTMLElement>(
      '[data-thread-item$="thread-working-subagents"]',
    )!;
    const withoutBadgeRow = screen.container.querySelector<HTMLElement>(
      '[data-thread-item$="thread-working-solo"]',
    )!;

    const badge = withBadgeRow.querySelector('[role="img"][aria-label="4 subagents running"]');
    expect(badge).not.toBeNull();
    expect(badge?.textContent).toBe("4");
    expect(withoutBadgeRow.querySelector('[role="img"][aria-label*="subagent"]')).toBeNull();
  });
});

it("opens and keeps an agent's waiting thread that the origin filter hides elsewhere", async () => {
  await using _viewport = await useDesktopViewport();
  using stack = new DisposableStack();
  using _settings = clientSettings(DEFAULT_CLIENT_SETTINGS);
  using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
  writeLocalStorageValue(ORIGIN_KEY, "user", "all", Schema.String);
  stack.defer(() => removeLocalStorageItem(ORIGIN_KEY));
  const web = project("web");
  const own = threadShell(web.id, 0);
  const agent = threadShell(web.id, 1);
  const byAgent = { ...agent, source: { ...agent.source, createdBy: "agent" as const } };
  const show = (
    openThread: EnvironmentThreadShell,
    agentState: Partial<EnvironmentThreadShell>,
  ) => {
    const threadRef = scopeThreadRef(openThread.environmentId, openThread.id);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef });
    vi.mocked(useQuietThreadShells).mockReturnValue([own, { ...byAgent, ...agentState }]);
    // A new element, so the sidebar reads the mocks again.
    return (
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>
    );
  };
  vi.mocked(useProjects).mockReturnValue([web]);
  vi.mocked(useHomeEnvironments).mockReturnValue([
    { environmentId: web.environmentId, link: "live" },
  ]);
  stack.defer(() => vi.mocked(useHomeEnvironments).mockRestore());
  stack.defer(() => vi.mocked(useQuietThreadShells).mockRestore());
  stack.defer(() => vi.mocked(useThreadRouteTarget).mockRestore());
  const asks = { hasPendingApprovals: true };
  const runs = {
    runtime: {
      status: "running",
      activeRunId: RunId.make("run"),
      providerInstanceId: ProviderInstanceId.make("codex"),
      providerName: "codex",
      lastError: null,
      updatedAt: "2026-06-20T00:05:00.000Z",
    },
  } as const;

  await using screen = await render(show(own, asks));
  const row = screen.getByTestId("sidebar-row-attention");
  await expect.element(row.getByText(agent.title)).toBeVisible();
  // The keyboard steps from the thread below to the row past the filter.
  await userEvent.keyboard("{Control>}{Shift>}{BracketLeft}{/Shift}{/Control}");
  await vi.waitFor(() =>
    expect(screen.router!.state.location.pathname).toBe(`/${agent.environmentId}/${agent.id}`),
  );

  await screen.rerender(show(agent, asks));
  await expect.element(row).toHaveAttribute("aria-current", "page");
  // Answered: it runs on, and stays listed and selected while it is open.
  await screen.rerender(show(agent, runs));
  await expect.element(screen.getByTestId("sidebar-label-running")).toBeVisible();
  await expect.element(row).toHaveAttribute("aria-current", "page");
  await screen.rerender(show(own, runs));
  await expect.element(row).not.toBeInTheDocument();
});

describe("sidebar thread group collapse", () => {
  // regression: #51884 toggling a group in Snoozed collapsed the same group in Active above it
  it("expands a group in Snoozed without collapsing it in Active", async () => {
    using stack = new DisposableStack();
    for (const key of ["t3code:sidebar:collapsed-groups", "t3code:sidebar:snoozed-expanded"]) {
      const previous = window.localStorage.getItem(key);
      stack.defer(() =>
        previous === null
          ? window.localStorage.removeItem(key)
          : window.localStorage.setItem(key, previous),
      );
    }
    window.localStorage.removeItem("t3code:sidebar:collapsed-groups");
    window.localStorage.setItem("t3code:sidebar:snoozed-expanded", "true");

    const proj = project("t3code");
    const group = { id: "shared-group", name: "Shared Group" };
    const thread = (id: string, snoozed: boolean) =>
      makeThreadFixture({
        environmentId: proj.environmentId,
        id: ThreadId.make(id),
        projectId: proj.id,
        title: id,
        group,
        ...(snoozed
          ? { snoozedAt: "2026-01-01T00:00:00.000Z", snoozedUntil: "2099-01-01T00:00:00.000Z" }
          : {}),
      });

    vi.mocked(useProjects).mockReturnValue([proj]);
    vi.mocked(useQuietThreadShells).mockReturnValue([
      thread("active-1", false),
      thread("active-2", false),
      thread("snoozed-1", true),
      thread("snoozed-2", true),
    ]);
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(new Set([proj.environmentId]));
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: { environmentId: proj.environmentId, projectId: proj.id },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: null,
    });

    await using screen = await render(
      <SidebarProvider>
        <div className="flex w-64 min-w-0 flex-col overflow-hidden">
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </div>
      </SidebarProvider>,
    );

    const heading = (section: string) =>
      screen.container.querySelector<HTMLButtonElement>(
        `button[data-sidebar-row="group:${section}:shared-group"]`,
      )!;
    await expect.element(heading("snoozed")).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(heading("snoozed"));
    await expect.element(heading("snoozed")).toHaveAttribute("aria-expanded", "true");
    expect(heading("active").getAttribute("aria-expanded")).toBe("true");
  });
});

describe("sidebar thread group rows", () => {
  // regression: #62559 grouped rows drew the project icon after the layout hid it
  it("hides the project icon on a grouped row when the layout hides it", async () => {
    const previousSettings = getClientSettings();
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      sidebarRowLayout: { hidden: ["projectIcon"] },
    });
    await using _restore = {
      [Symbol.asyncDispose]: async () => __setClientSettingsForTests(previousSettings),
    };
    const activeProject = project("active");
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([
      makeThreadFixture({
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
        id: ThreadId.make("grouped-thread"),
        title: "Grouped thread",
        group: { id: "icon-group", name: "Icon group" },
      }),
    ]);
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(
      new Set([activeProject.environmentId]),
    );
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const groupedRow = () =>
      screen.container.querySelector<HTMLElement>('[data-testid="sidebar-row-outline"]');
    await expect.poll(groupedRow).not.toBeNull();

    expect(groupedRow()!.querySelector('[data-slot="project-monogram"]')).toBeNull();
  });
});

describe("sidebar thread hover card", () => {
  it("lays a right-to-left machine name out right to left", async () => {
    using stack = new DisposableStack();
    const activeProject = project("active");
    const machineName = "حاسوب المكتب الرئيسي في الطابق الثاني";
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([threadShell(activeProject.id, 0)]);
    vi.mocked(useEnvironmentIdentities).mockReturnValue([
      { environmentId: activeProject.environmentId, label: machineName },
    ]);
    stack.defer(() => vi.mocked(useEnvironmentIdentities).mockRestore());
    await using screen = await render(
      <SharedTooltipProvider>
        <SidebarProvider>
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </SidebarProvider>
      </SharedTooltipProvider>,
    );

    await userEvent.hover(screen.getByText("Thread 0").first());

    const cardLine = () =>
      Array.from(document.querySelectorAll('[data-slot="tooltip-popup"] .truncate')).find(
        (element) => element.textContent === machineName,
      );
    await expect.poll(() => cardLine()?.getAttribute("dir")).toBe("rtl");
  });
});

describe("sidebar thread project name", () => {
  // regression: #57096 a thread in a repository's subfolder project showed the repository's name
  it("names a subfolder project, not its repository group, on the thread row", async () => {
    const repositoryIdentity = {
      canonicalKey: "github.com/example-org/demo-repo",
      locator: {
        source: "git-remote" as const,
        remoteName: "origin",
        remoteUrl: "https://github.com/example-org/demo-repo.git",
      },
      provider: SourceControlProviderKind.make("github"),
      owner: "example-org",
      name: "demo-repo",
      displayName: "example-org/demo-repo",
      rootPath: "/projects/demo-repo",
    };
    const root = {
      ...project("demo-repo"),
      workspaceRoot: "/projects/demo-repo",
      repositoryIdentity,
    };
    const storefront = {
      ...project("storefront"),
      workspaceRoot: "/projects/demo-repo/apps/storefront",
      repositoryIdentity,
    };
    vi.mocked(useProjects).mockReturnValue([root, storefront]);
    vi.mocked(useQuietThreadShells).mockReturnValue([threadShell(storefront.id, 0)]);
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);

    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );

    await expect.element(screen.getByText("Thread 0").first()).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Thread 0, storefront" }))
      .toBeInTheDocument();
  });
});
