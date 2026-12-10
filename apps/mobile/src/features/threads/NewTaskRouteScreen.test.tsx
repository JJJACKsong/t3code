import type { ReactNode } from "react";
import { act } from "react";
import * as React from "react";
import { createRoot } from "react-dom/client";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { retargetSavedNewTaskDraft } from "../../state/use-composer-drafts";

const environmentId = EnvironmentId.make("env-1");
const secondEnvironmentId = EnvironmentId.make("env-2");

function project(
  id: string,
  workspaceRoot: string,
  targetEnvironmentId: EnvironmentId = environmentId,
  title = id,
): EnvironmentProject {
  return {
    environmentId: targetEnvironmentId,
    id: ProjectId.make(id),
    title,
    workspaceRoot,
    repositoryIdentity: null,
    defaultModelSelection: null,
    defaultThreadEnvMode: "worktree",
    scripts: [],
    createdAt: "2026-10-26T00:00:00Z",
    updatedAt: "2026-10-26T00:00:00Z",
  };
}

const regular = project("app", "/repo/app");
const scratch = project("scratch", "/scratch");
const remoteApp = project("remote-app", "/srv/app", secondEnvironmentId, "app");

const harness = vi.hoisted(() => ({
  projects: null as ReadonlyArray<EnvironmentProject> | null,
  connectedEnvironments: null as ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly environmentLabel?: string;
    readonly connectionState: "connected";
  }> | null,
  selectedEnvironmentId: null as EnvironmentId | null,
  selectedProject: undefined as EnvironmentProject | null | undefined,
  hasExplicitProjectSelection: undefined as boolean | undefined,
  threads: null as ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId;
    readonly id: string;
  }> | null,
  routes: null as ReadonlyArray<{ readonly name: string; readonly params?: unknown }> | null,
  searchChange: null as ((value: string) => void) | null,
  setProject: vi.fn(),
  openScratch: vi.fn(),
  selectDetail: vi.fn(),
  navigation: {
    goBack: vi.fn(),
    getState: () => ({
      routeNames: ["Thread", "NewTaskProject"],
      index: (harness.routes?.length ?? 2) - 1,
      routes: harness.routes ?? [
        { name: "Thread", params: { draft: {} } },
        { name: "NewTaskProject" },
      ],
    }),
    getParent: () => undefined,
    canGoBack: () => true,
    dispatch: vi.fn(),
    navigate: vi.fn(),
  },
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Pressable: (props: {
    accessibilityLabel: string;
    disabled?: boolean;
    onPress: () => void;
    children?: ReactNode;
  }) => (
    <button aria-label={props.accessibilityLabel} disabled={props.disabled} onClick={props.onPress}>
      {props.children}
    </button>
  ),
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock("gt-react-native", () => ({
  msg: (text: string) => text,
  T: ({ children }: { children?: ReactNode }) => <>{children}</>,
  useGT: () => (text: string) => text,
  useMessages: () => (text: string) => text,
}));
vi.mock("@react-navigation/native", () => ({
  StackActions: { push: (name: string) => ({ type: "PUSH", name }) },
  useFocusEffect: (effect: () => () => void) => React.useEffect(effect, [effect]),
  useIsFocused: () => true,
  useNavigation: () => harness.navigation,
}));
vi.mock("../../components/ui/NavigationRow", () => ({
  NavigationRow: (props: { title: string; disabled?: boolean; onPress?: () => void }) => (
    <button aria-label={props.title} disabled={props.disabled === true} onClick={props.onPress}>
      {props.title}
    </button>
  ),
}));
vi.mock("../../components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("../../components/ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("../../components/ui/AppBar", () => ({
  AppBar: (props: { readonly search?: { readonly onChangeText: (value: string) => void } }) => {
    harness.searchChange = props.search?.onChangeText ?? null;
    return null;
  },
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/Button", () => ({ Button: () => null }));
vi.mock("../../components/ui/ScreenContent", () => ({
  ScreenContent: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));
vi.mock("../../components/ui/ScreenScrollView", () => ({
  ScreenScrollView: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ProjectFavicon", () => ({ ProjectFavicon: () => null }));
vi.mock("../connection/environmentStatusText", () => ({ runtimeConnectionErrorText: () => null }));
vi.mock("../../state/entities", () => ({
  useProjects: () => harness.projects ?? [regular, scratch],
  useServerConfigs: () =>
    new Map([
      [environmentId, { scratchWorkspaceRoot: "/scratch" }],
      [secondEnvironmentId, { scratchWorkspaceRoot: "/scratch-remote" }],
    ]),
  useThreadShells: () => harness.threads ?? [],
}));
vi.mock("../../state/preferences", () => ({ saveMobilePreferences: {} }));
vi.mock("../../state/projects", () => ({ projectEnvironment: { openScratch: {} } }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => harness.openScratch }));
vi.mock("../../state/use-composer-drafts", () => ({ retargetSavedNewTaskDraft: vi.fn() }));
vi.mock("../../state/use-remote-environment-registry", () => ({
  useRemoteConnectionStatus: () => ({
    connectedEnvironments: harness.connectedEnvironments ?? [
      { environmentId, environmentLabel: "Mac mini", connectionState: "connected" },
    ],
  }),
}));
vi.mock("../../state/workspace", () => ({
  useWorkspaceState: () => ({ state: { hasReadyEnvironment: true } }),
}));
vi.mock("../sharing/IncomingShareProvider", () => ({
  useIncomingShare: () => ({ getShare: () => null, releaseShareReservation: vi.fn() }),
}));
vi.mock("../layout/workspace/useSelectWorkspaceDetail", () => ({
  useSelectWorkspaceDetail: () => harness.selectDetail,
}));
vi.mock("./new-task-flow-provider", () => ({
  useNewTaskFlow: () => ({
    projectScopes: [
      {
        key: "app",
        title: "app",
        representative: regular,
        projects: [regular],
        projectRefs: [],
        pinned: false,
        archived: false,
      },
    ],
    environments: harness.connectedEnvironments?.map((env) => ({
      environmentId: env.environmentId,
      environmentLabel: env.environmentLabel ?? String(env.environmentId),
    })) ?? [{ environmentId, environmentLabel: "Mac mini" }],
    selectedEnvironmentId: harness.selectedEnvironmentId ?? environmentId,
    selectedProject: harness.selectedProject,
    hasExplicitProjectSelection: harness.hasExplicitProjectSelection,
    setProject: harness.setProject,
  }),
}));

import { NewTaskRouteScreen } from "./NewTaskRouteScreen";

it("keeps the project picked while No project was still opening", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const opening = Promise.withResolvers<unknown>();
  harness.openScratch.mockReturnValue(opening.promise);

  const container = document.createElement("div");
  const root = createRoot(container);
  using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
  act(() => root.render(<NewTaskRouteScreen route={{ params: undefined } as never} />));
  const row = (label: string) => container.querySelector<HTMLElement>(`[aria-label="${label}"]`)!;

  act(() => row("No project").click());
  await act(async () => row("app").click());
  await act(async () => opening.resolve({ _tag: "Success", value: scratch }));

  expect(harness.setProject.mock.calls).toEqual([[regular]]);
  expect(harness.navigation.goBack).toHaveBeenCalledTimes(1);
});

function renderWithSavedDraft() {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const opening = Promise.withResolvers<unknown>();
  const retargeting = Promise.withResolvers<boolean>();
  harness.openScratch.mockReturnValue(opening.promise);
  vi.mocked(retargetSavedNewTaskDraft)
    .mockReset()
    .mockImplementation((_draftId, target) =>
      target.projectId === scratch.id ? retargeting.promise : Promise.resolve(true),
    );
  harness.selectDetail.mockClear();

  const container = document.createElement("div");
  const root = createRoot(container);
  const route = { params: { draftId: "existing-draft" } } as never;
  act(() => root.render(<NewTaskRouteScreen key="first" route={route} />));
  return {
    opening,
    retargeting,
    root,
    route,
    row: (label: string) => container.querySelector<HTMLElement>(`[aria-label="${label}"]`)!,
    [Symbol.dispose]: () => act(() => root.unmount()),
  };
}

const appDraftSelection = [
  [
    {
      name: "Thread",
      params: { draft: { environmentId, projectId: regular.id, draftId: "existing-draft" } },
    },
  ],
];

it("keeps the picked project after backing out and reopening while No project is pending", async () => {
  using screen = renderWithSavedDraft();

  act(() => screen.row("No project").click());
  act(() => screen.root.render(null));
  act(() => screen.root.render(<NewTaskRouteScreen key="second" route={screen.route} />));
  await act(async () => screen.row("app").click());
  await act(async () => {
    screen.opening.resolve({ _tag: "Success", value: scratch });
    screen.retargeting.resolve(true);
  });

  expect(harness.selectDetail.mock.calls).toEqual(appDraftSelection);
});

it("cancels the No project draft retarget when another project is picked", async () => {
  using screen = renderWithSavedDraft();

  act(() => screen.row("No project").click());
  await act(async () => screen.opening.resolve({ _tag: "Success", value: scratch }));
  const scratchSignal = vi
    .mocked(retargetSavedNewTaskDraft)
    .mock.calls.find(([, target]) => target.projectId === scratch.id)?.[2];
  expect(scratchSignal?.aborted).toBe(false);
  await act(async () => screen.row("app").click());
  expect(scratchSignal?.aborted).toBe(true);
  await act(async () => screen.retargeting.resolve(true));

  expect(harness.selectDetail.mock.calls).toEqual(appDraftSelection);
});

it("renders Quick (No project + Current), per-environment sections, and multi-word search across envs", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  harness.projects = [regular, scratch, remoteApp];
  harness.connectedEnvironments = [
    { environmentId, environmentLabel: "Mac mini", connectionState: "connected" },
    {
      environmentId: secondEnvironmentId,
      environmentLabel: "Linux Server",
      connectionState: "connected",
    },
  ];
  harness.selectedEnvironmentId = secondEnvironmentId;
  harness.selectedProject = regular;
  using _reset = {
    [Symbol.dispose]: () => {
      harness.projects = null;
      harness.connectedEnvironments = null;
      harness.selectedEnvironmentId = null;
      harness.selectedProject = undefined;
    },
  };

  const container = document.createElement("div");
  const root = createRoot(container);
  using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
  act(() => root.render(<NewTaskRouteScreen route={{ params: undefined } as never} />));

  const labels = () =>
    [...container.querySelectorAll<HTMLElement>("button[aria-label]")].map((el) =>
      el.getAttribute("aria-label"),
    );

  // Quick shows No project + Current ("app" on Mac mini), while Linux Server keeps its own "app" copy and Mac mini omits the deduped copy.
  expect(container.textContent).toContain("Quick");
  expect(container.textContent).toContain("Current");
  expect(container.textContent).toContain("Linux Server");
  expect(labels()).toEqual(["No project", "app", "app"]);

  // Multi-word search combining environment label + project title filters down to only that env copy.
  act(() => harness.searchChange?.("mini app"));
  expect(labels()).toEqual(["app"]);
  expect(container.textContent).toContain("Mac mini");
  expect(container.textContent).not.toContain("Linux Server");
});

it("prefers the real active thread route project over provider fallback and omits unchosen fallback", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const serverRepo = project("server-repo", "/srv/server-repo", secondEnvironmentId, "server-repo");
  harness.projects = [regular, scratch, serverRepo];
  harness.connectedEnvironments = [
    { environmentId, environmentLabel: "Mac mini", connectionState: "connected" },
    {
      environmentId: secondEnvironmentId,
      environmentLabel: "Server B",
      connectionState: "connected",
    },
  ];
  // Simulate provider falling back to mini/regular when no explicit draft selection was made.
  harness.selectedEnvironmentId = environmentId;
  harness.selectedProject = regular;
  harness.hasExplicitProjectSelection = false;
  harness.threads = [
    {
      environmentId: secondEnvironmentId,
      projectId: serverRepo.id,
      id: "thread-server-1",
    },
  ];
  harness.routes = [
    {
      name: "Thread",
      params: { environmentId: secondEnvironmentId, threadId: "thread-server-1" },
    },
    { name: "NewTaskProject" },
  ];
  using _reset = {
    [Symbol.dispose]: () => {
      harness.projects = null;
      harness.connectedEnvironments = null;
      harness.selectedEnvironmentId = null;
      harness.selectedProject = undefined;
      harness.hasExplicitProjectSelection = undefined;
      harness.threads = null;
      harness.routes = null;
    },
  };

  const container = document.createElement("div");
  const root = createRoot(container);
  using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
  act(() => root.render(<NewTaskRouteScreen route={{ params: undefined } as never} />));

  const labels = () =>
    [...container.querySelectorAll<HTMLElement>("button[aria-label]")].map((el) =>
      el.getAttribute("aria-label"),
    );

  // Quick lists No project first and real current thread's server-repo second (marked Current);
  // fallback mini/app must NOT be marked Current, and mini sits after Server B.
  expect(labels()).toEqual(["No project", "server-repo", "app"]);
  expect(container.textContent).toContain("Current");
  const text = container.textContent ?? "";
  expect(text.indexOf("Server B")).toBeLessThan(text.indexOf("Mac mini"));

  // When there is no real thread route and provider only falls back (hasExplicitProjectSelection=false),
  // nothing is marked Current.
  harness.routes = [{ name: "NewTaskProject" }];
  act(() => root.render(<NewTaskRouteScreen route={{ params: undefined } as never} />));
  expect(container.textContent).not.toContain("Current");
  expect(labels()).toEqual(["No project", "app", "server-repo"]);
});
