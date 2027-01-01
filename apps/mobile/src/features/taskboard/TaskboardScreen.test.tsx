// oxlint-disable t3code/no-mock-soup-in-tests -- React Native component primitives require doubles in jsdom tests.
import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId, ProjectId, ThreadId, NodeId } from "@t3tools/contracts/baseSchemas";
import {
  emptyTaskboardLinkSummary,
  type TaskboardDetail,
  type TaskboardSnapshot,
  type TaskboardTask,
} from "@t3tools/contracts/taskboard";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { act, createElement, useImperativeHandle, type ReactNode, type Ref } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

type MockView = {
  testID?: string;
  accessibilityLabel?: string;
  children?: ReactNode;
  onLayout?: (event: { nativeEvent: { layout: { y: number; height: number } } }) => void;
};
type MockScrollView = MockView & {
  ref?: Ref<{ scrollTo: (target: { y: number }) => void }>;
  refreshControl?: ReactNode;
  onContentSizeChange?: (width: number, height: number) => void;
  onScroll?: (event: { nativeEvent: { contentOffset: { y: number } } }) => void;
  onScrollBeginDrag?: () => void;
};

const mocks = vi.hoisted(() => ({
  snapshotResult: null as AsyncResult.AsyncResult<TaskboardSnapshot, unknown> | null,
  peerListQuery: {
    data: null as TaskboardSnapshot | null,
    error: null as string | null,
    isPending: false,
    refresh: vi.fn(),
  },
  detailQuery: {
    data: null as TaskboardDetail | null,
    error: null as string | null,
    isPending: false,
    refresh: vi.fn(),
  },
  peerHostsState: {
    directEnvironments: [{ environmentId: "env-1" as EnvironmentId, label: "Mac Studio" }],
    reconnectingDirectEnvironments: [] as Array<{
      readonly environmentId: EnvironmentId;
      readonly label: string;
    }>,
    peerHosts: [] as Array<{
      readonly hostEnvironmentId: EnvironmentId;
      readonly hostLabel: string;
      readonly links: ReadonlyArray<{
        readonly environmentId: EnvironmentId;
        readonly label: string;
        readonly access:
          | "read-only"
          | "auto"
          | "full-access"
          | "approval-required"
          | "auto-accept-edits";
        readonly status: "reachable" | "unreachable" | "expired";
      }>;
    }>,
    peerListsLoading: false,
  },
  projects: [
    {
      id: "proj-1" as ProjectId,
      environmentId: "env-1" as EnvironmentId,
      title: "t3code",
      workspaceRoot: "/Users/dev/t3code",
      scripts: [],
      isScratch: false,
    },
  ],
  threadShells: [] as ReadonlyArray<EnvironmentThreadShell>,
  runAtomCommand: vi.fn(),
  scrollTo: vi.fn(),
  detailScroll: {} as MockScrollView,
  sections: new Map<string, MockView>(),
  createNewTaskDraft: vi.fn(() => "draft-new-1"),
  setComposerDraftText: vi.fn(),
  waitForComposerDraftsLoaded: vi.fn(async () => {}),
  navDispatch: vi.fn(),
  navNavigate: vi.fn(),
  goBack: vi.fn(),
  openScratch: vi.fn(),
  dialogAlert: vi.fn(),
  phone: false,
  slot: (props: { children?: ReactNode }) => createElement("div", null, props.children),
  nothing: () => null,
}));

vi.mock("react-native", () => ({
  Keyboard: { dismiss: vi.fn() },
  Linking: { openURL: vi.fn(async () => {}) },
  Modal: (props: { visible?: boolean; children?: ReactNode }) =>
    props.visible !== false
      ? createElement("div", { "data-testid": "rn-modal" }, props.children)
      : null,
  Platform: { OS: "ios", Version: "18.0" },
  Pressable: (props: {
    testID?: string;
    onPress?: () => void;
    disabled?: boolean;
    children?: ReactNode;
    accessibilityLabel?: string;
    accessibilityState?: { selected?: boolean; disabled?: boolean };
  }) =>
    createElement(
      "button",
      {
        type: "button",
        "data-testid": props.testID,
        "aria-label": props.accessibilityLabel,
        "aria-pressed": props.accessibilityState?.selected,
        disabled: Boolean(props.disabled),
        onClick: props.disabled ? undefined : props.onPress,
      },
      props.children,
    ),
  ScrollView: (props: MockScrollView) => {
    useImperativeHandle(props.ref, () => ({ scrollTo: mocks.scrollTo }));
    if (props.testID === "taskboard-detail-scroll") mocks.detailScroll = props;
    return createElement("div", { "data-testid": props.testID }, props.children);
  },
  TextInput: (props: Record<string, unknown>) =>
    createElement("input", { "data-testid": props.testID as string | undefined }),
  View: (props: MockView) => {
    if (props.testID && props.onLayout) mocks.sections.set(props.testID, props);
    return createElement(
      "div",
      { "data-testid": props.testID, "aria-label": props.accessibilityLabel },
      props.children,
    );
  },
}));

vi.mock("@react-navigation/native", () => ({
  useIsFocused: () => true,
  StackActions: {
    push: (name: string, params?: object) => ({ type: "PUSH", payload: { name, params } }),
  },
  useNavigation: () => ({
    canGoBack: () => true,
    goBack: mocks.goBack,
    navigate: mocks.navNavigate,
    dispatch: mocks.navDispatch,
  }),
}));

vi.mock("react-native-safe-area-context", () => ({
  SafeAreaProvider: (props: { children?: ReactNode }) => createElement("div", null, props.children),
  SafeAreaView: (props: { children?: ReactNode }) => createElement("div", null, props.children),
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));

vi.mock("expo-clipboard", () => ({
  setStringAsync: vi.fn(async () => {}),
}));

vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  const sourceGT = await gt.getGT();
  return { ...gt, useGT: () => sourceGT, useMessages: () => gt.mSource };
});

vi.mock("../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => createElement("span", { "data-testid": "spinner" }, "loading"),
}));

vi.mock("react-native-gesture-handler", () => {
  const createPan = () => {
    const gesture = {
      enabled: () => gesture,
      hitSlop: () => gesture,
      activeOffsetX: () => gesture,
      failOffsetY: () => gesture,
      onUpdate: () => gesture,
      onEnd: () => gesture,
      onFinalize: () => gesture,
    };
    return gesture;
  };
  return {
    Gesture: { Pan: createPan },
    GestureDetector: (props: { children?: ReactNode }) =>
      createElement("div", null, props.children),
  };
});

vi.mock("react-native-reanimated", () => ({
  LayoutAnimationConfig: mocks.slot,
  default: {
    View: (props: { testID?: string; children?: ReactNode }) =>
      createElement("div", { "data-testid": props.testID }, props.children),
  },
  runOnJS: <T extends (...args: never[]) => unknown>(fn: T) => fn,
  useAnimatedStyle: (fn: () => Record<string, unknown>) => fn(),
  useSharedValue: <T,>(initial: T) => ({
    get: () => initial,
    set: () => {},
  }),
  withSpring: <T,>(value: T) => value,
}));

vi.mock("../../components/ui/FloatingActionButton", () => ({
  FloatingActionButton: (props: { label: string; onPress: () => void; disabled?: boolean }) =>
    createElement(
      "button",
      {
        type: "button",
        "aria-label": props.label,
        disabled: Boolean(props.disabled),
        onClick: props.disabled ? undefined : props.onPress,
      },
      props.label,
    ),
}));

vi.mock("../../components/ui/AppBar", () => ({
  AppBar: (props: {
    title: string;
    titleContent?: ReactNode;
    subtitle?: string | null;
    actions?: ReadonlyArray<{ accessibilityLabel: string; onPress: () => void }>;
    menus?: ReadonlyArray<{
      title: string;
      items: ReadonlyArray<{ id: string; title: string; selected?: boolean; onPress: () => void }>;
    }>;
    refresh?: { accessibilityLabel: string; disabled?: boolean; onPress: () => void };
    search?: { value: string; onChangeText: (value: string) => void; placeholder: string };
  }) =>
    createElement(
      "header",
      { "data-testid": "app-bar" },
      props.titleContent ?? createElement("span", null, props.title),
      props.subtitle ? createElement("span", null, ` - ${props.subtitle}`) : null,
      props.search
        ? createElement("input", {
            "data-testid": "appbar-search",
            value: props.search.value,
            placeholder: props.search.placeholder,
            onChange: (event: { target: { value: string } }) =>
              props.search?.onChangeText(event.target.value),
          })
        : null,
      ...(props.menus ?? []).map((menu) =>
        createElement(
          "div",
          { key: menu.title, "data-testid": "appbar-menu", "aria-label": menu.title },
          ...menu.items.map((item) =>
            createElement(
              "button",
              {
                key: item.id,
                type: "button",
                "data-menu-action-id": item.id,
                "aria-pressed": Boolean(item.selected),
                onClick: item.onPress,
              },
              item.title,
            ),
          ),
        ),
      ),
      props.refresh
        ? createElement(
            "button",
            {
              type: "button",
              "data-testid": "appbar-refresh",
              "aria-label": props.refresh.accessibilityLabel,
              disabled: Boolean(props.refresh.disabled),
              onClick: props.refresh.disabled ? undefined : props.refresh.onPress,
            },
            props.refresh.accessibilityLabel,
          )
        : null,
      ...(props.actions ?? []).map((action) =>
        createElement(
          "button",
          {
            key: action.accessibilityLabel,
            type: "button",
            "data-testid": "appbar-action",
            "aria-label": action.accessibilityLabel,
            onClick: action.onPress,
          },
          action.accessibilityLabel,
        ),
      ),
    ),
}));

vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: (props: { name: string }) => createElement("span", null, String(props.name)),
}));

vi.mock("../../components/ui/AppText", () => ({
  AppText: (props: { children?: ReactNode }) => createElement("span", null, props.children),
  AppTextInput: (props: {
    testID?: string;
    value?: string;
    editable?: boolean;
    placeholder?: string;
    onChangeText?: (value: string) => void;
    onSubmitEditing?: () => void;
  }) =>
    createElement("input", {
      "data-testid": props.testID,
      value: props.value ?? "",
      disabled: props.editable === false,
      placeholder: props.placeholder,
      onChange: (event: { target: { value: string } }) => props.onChangeText?.(event.target.value),
      onKeyDown: (event: { key: string }) => {
        if (event.key === "Enter") props.onSubmitEditing?.();
      },
    }),
}));

vi.mock("../../components/ui/Button", () => ({
  Button: (props: { testID?: string; label: string; disabled?: boolean; onPress: () => void }) =>
    createElement(
      "button",
      {
        type: "button",
        "data-testid": props.testID,
        disabled: Boolean(props.disabled),
        onClick: props.disabled ? undefined : props.onPress,
      },
      props.label,
    ),
}));

vi.mock("../../components/ui/Dialog", () => ({
  alert: mocks.dialogAlert,
}));

vi.mock("../../components/ui/EmptyState", () => ({
  EmptyState: (props: {
    title: string;
    detail: string;
    actionLabel?: string;
    onAction?: () => void;
  }) =>
    createElement(
      "div",
      { "data-testid": "empty-state" },
      createElement("strong", null, props.title),
      createElement("p", null, props.detail),
      props.actionLabel && props.onAction
        ? createElement("button", { type: "button", onClick: props.onAction }, props.actionLabel)
        : null,
    ),
}));

vi.mock("../../components/ui/ErrorBanner", () => ({
  ErrorBanner: (props: { message: string }) =>
    createElement("div", { "data-testid": "error-banner" }, props.message),
}));

vi.mock("../../components/ui/Notice", () => ({
  Notice: (props: { message: string }) =>
    createElement("div", { "data-testid": "notice" }, props.message),
}));

vi.mock("../../components/ui/RefreshControl", () => ({
  RefreshControl: (props: { refreshing: boolean; onRefresh?: () => void }) =>
    createElement("button", {
      type: "button",
      "data-testid": "taskboard-refresh-control",
      "data-refreshing": props.refreshing ? "true" : "false",
      onClick: props.onRefresh,
    }),
}));

vi.mock("../../components/ui/ScreenContent", () => ({
  ScreenContent: (props: { children?: ReactNode }) => createElement("div", null, props.children),
}));

vi.mock("../../components/ui/ScreenScrollView", () => ({
  ScreenScrollView: (props: MockScrollView) => {
    useImperativeHandle(props.ref, () => ({ scrollTo: mocks.scrollTo }));
    return createElement("div", null, props.refreshControl, props.children);
  },
  ScreenScrollViewSurface: (props: { children?: ReactNode }) =>
    createElement("div", null, props.children),
}));

vi.mock("../../components/ui/SegmentedControl", () => ({
  SegmentedControl: (props: {
    options: readonly { value: string; label: string }[];
    selected: string;
    onSelect: (value: string) => void;
  }) =>
    createElement(
      "div",
      { "data-testid": "segmented-control" },
      ...props.options.map((option) =>
        createElement(
          "button",
          {
            key: option.value,
            type: "button",
            "data-testid": `segment-${option.value}`,
            "aria-pressed": props.selected === option.value,
            onClick: () => props.onSelect(option.value),
          },
          option.label,
        ),
      ),
    ),
}));

vi.mock("../../components/ui/SheetHeader", () => ({
  SheetHeader: (props: {
    title: string;
    subtitle?: string;
    onClose?: () => void;
    trailing?: ReactNode;
  }) =>
    createElement(
      "div",
      { "data-testid": "sheet-header" },
      props.trailing,
      createElement("span", null, props.title),
      props.subtitle ? createElement("span", null, props.subtitle) : null,
      props.onClose
        ? createElement("button", { type: "button", onClick: props.onClose }, "Close")
        : null,
    ),
}));

vi.mock("../../lib/appState", () => ({ useReduceMotionEnabled: () => true }));
vi.mock("../../components/ui/useBarInset", () => ({ useBarOverlap: () => 0 }));

vi.mock("../../lib/clock", () => ({
  useNowMinuteMs: () => Date.parse("2026-12-11T10:00:00.000Z"),
}));

vi.mock("../../lib/uuid", () => ({
  uuidv4: () => "req-uuid-1",
}));

vi.mock("../../state/threads", async () => {
  const Atom = await import("effect/reactivity/Atom");
  return { environmentThreadShells: { threadShellsAtom: Atom.make(() => mocks.threadShells) } };
});
vi.mock("../../components/phone/PhoneRow", () => ({ ProgressWave: mocks.nothing }));
vi.mock("../../state/entities", () => ({
  useProjects: () => mocks.projects,
  useThreadShells: () => mocks.threadShells,
}));

vi.mock("../../components/phone/PhoneChip", () => ({ PhoneChip: () => null }));
vi.mock("../layout/useAndroidPhone", () => ({ useAndroidPhone: () => mocks.phone }));
vi.mock("../../components/phone/OfflineBar", () => ({
  OfflineBar: mocks.nothing,
  OfflinePage: mocks.nothing,
  TroubleBar: mocks.nothing,
}));
vi.mock("../../components/phone/PhoneIconButton", () => ({ PhoneIconButton: mocks.nothing }));
vi.mock("../../components/phone/PressMorph", () => ({ PressMorph: mocks.slot }));
vi.mock("../../components/phone/PhoneSheetWindow", () => ({
  PhoneSheetWindow: (props: { open: boolean; children?: ReactNode }) =>
    props.open ? mocks.slot(props) : null,
}));
vi.mock("../../components/phone/PhoneText", () => ({ PhoneText: mocks.slot }));
vi.mock("../../components/phone/PhoneTextArea", () => ({
  PhoneTextArea: (props: { value: string }) =>
    createElement("output", { "data-testid": "phone-new-task" }, props.value),
}));
vi.mock("../../components/phone/SheetAction", () => ({
  SheetAction: mocks.nothing,
  SheetError: mocks.nothing,
  SheetTitle: mocks.nothing,
}));
vi.mock("../../components/phone/SheetList", () => ({ SheetScroll: mocks.slot }));
vi.mock("../../components/phone/phoneTheme", () => ({ usePhoneColors: () => ({}) }));
vi.mock("../../components/ui/Toast", () => ({ Toast: mocks.nothing }));
vi.mock("../../lib/backHandler", () => ({ useHardwareBack: () => {} }));
vi.mock("../home/phone/EnvironmentPager", () => ({ EnvironmentPager: mocks.slot }));
vi.mock("../home/phone/EnvironmentStrip", () => ({ EnvironmentStrip: mocks.nothing }));
vi.mock("../home/phone/PhoneHeader", () => ({
  PhoneHeader: (props: { search: { query: string } }) =>
    createElement("output", { "data-testid": "phone-search" }, props.search.query),
}));
vi.mock("../home/phone/useHeldWhileTouched", () => ({
  useHeldWhileTouched: (value: unknown) => ({ value }),
}));
vi.mock("../settings/settings-navigation", () => ({ openSettings: () => {} }));
vi.mock("./phone/TaskSections", () => ({ TaskSections: mocks.nothing }));
vi.mock("./phone/useMarkDone", () => ({ useMarkDone: () => ({ notice: null }) }));
vi.mock("./phone/useTaskPlace", () => ({ useTaskPlace: () => () => "" }));
vi.mock("../../state/environments", () => ({
  useEnvironments: () => ({
    isReady: true,
    environments: [
      { environmentId: "env-1", label: "Mac Studio", connection: { phase: "connected" } },
    ],
  }),
}));
vi.mock("../../state/shell", () => ({
  environmentShell: { stateValueAtom: () => Atom.make({ status: "live" }) },
}));
vi.mock("../../state/projects", () => ({
  projectEnvironment: { openScratch: { label: "openScratch" } },
}));

vi.mock("../../state/vcs", () => ({
  vcsEnvironment: { head: { label: "vcs:head" } },
}));

vi.mock("../layout/workspace/ListFilterMenu", () => ({
  ListFilterMenu: (props: {
    label: string;
    accessibilityLabel: string;
    active?: boolean;
    actions: ReadonlyArray<{ id?: string; title: string; state?: "on" | "off" }>;
    onSelect: (id: string) => void;
  }) =>
    createElement(
      "div",
      {
        "data-testid": "list-filter-menu",
        "data-label": props.label,
        "data-active": props.active ? "true" : "false",
        "aria-label": props.accessibilityLabel,
      },
      createElement("span", null, props.label),
      ...props.actions.map((action) =>
        createElement(
          "button",
          {
            key: action.id ?? action.title,
            type: "button",
            "data-menu-action-id": action.id ?? action.title,
            "aria-pressed": action.state === "on",
            onClick: () => props.onSelect(action.id ?? action.title),
          },
          action.title,
        ),
      ),
    ),
}));

vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => mocks.openScratch,
}));

vi.mock("../../state/use-composer-drafts", () => ({
  createNewTaskDraft: mocks.createNewTaskDraft,
  setComposerDraftText: mocks.setComposerDraftText,
  waitForComposerDraftsLoaded: mocks.waitForComposerDraftsLoaded,
}));

vi.mock("../../state/query", () => ({
  formatEnvironmentQueryError: (cause: unknown) => String(cause),
  useEnvironmentQuery: (atom: { kind?: string } | null) => {
    if (!atom) {
      return {
        data: null,
        successResult: null,
        error: null,
        failure: null,
        isPending: false,
        isSuccess: false,
        refresh: vi.fn(),
      };
    }
    if (atom.kind === "get") {
      return {
        ...mocks.detailQuery,
        successResult: null,
        failure: null,
        isSuccess: mocks.detailQuery.data !== null,
      };
    }
    return {
      ...mocks.peerListQuery,
      successResult: null,
      failure: null,
      isSuccess: mocks.peerListQuery.data !== null,
    };
  },
}));

vi.mock("@t3tools/client-runtime/state/runtime", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@t3tools/client-runtime/state/runtime")>();
  return {
    ...actual,
    runAtomCommand: mocks.runAtomCommand,
  };
});

vi.mock("../../state/taskboard", () => {
  const snapshotAtom = Atom.make(
    () => mocks.snapshotResult ?? AsyncResult.initial<TaskboardSnapshot, unknown>(),
  );
  return {
    taskboardEnvironment: {
      snapshot: () => snapshotAtom,
      list: (args: unknown) => ({ kind: "list", args }),
      get: (args: unknown) => ({ kind: "get", args }),
      create: { label: "taskboard:create" },
      update: { label: "taskboard:update" },
      note: { label: "taskboard:note" },
      commit: { label: "taskboard:commit" },
      park: { label: "taskboard:park" },
      close: { label: "taskboard:close" },
      reopen: { label: "taskboard:reopen" },
      delete: { label: "taskboard:delete" },
    },
    useDefaultTaskboardEnvironmentId: () =>
      mocks.peerHostsState.directEnvironments[0]?.environmentId ?? null,
    useTaskboardPeerHosts: () => mocks.peerHostsState,
  };
});

import { TaskboardEntryButton } from "./TaskboardEntryButton";
import { TaskboardScreen } from "./TaskboardScreen";
import { TaskboardTimeline } from "./TaskboardTimeline";
import { ThreadTaskboardCapsule } from "./ThreadTaskboardCapsule";

function sampleTask(overrides: Partial<TaskboardTask> = {}): TaskboardTask {
  return {
    id: 101,
    title: "Add native mobile taskboard",
    description: "Reuse client-runtime taskboard atoms",
    status: "todo",
    repo: "t3code",
    projectId: "",
    canvasId: null,
    parkReason: "",
    nextStep: "Wire Stack route",
    currentThreadId: "",
    currentThreadTitle: "",
    closeSummary: "",
    prUrl: "",
    closeCommit: "",
    closedThreadId: "",
    sortOrder: 100,
    createdAt: "2026-12-11T08:00:00.000Z",
    updatedAt: "2026-12-11T09:30:00.000Z",
    closedAt: null,
    relayCount: 1,
    commitCount: 2,
    linkSummary: emptyTaskboardLinkSummary(),
    ...overrides,
  };
}

function sampleSnapshot(overrides: Partial<TaskboardSnapshot> = {}): TaskboardSnapshot {
  const tasks: TaskboardTask[] = [
    sampleTask({ id: 101, status: "todo", title: "Draft mobile taskboard" }),
    sampleTask({
      id: 102,
      status: "doing",
      title: "Build task timeline",
      currentThreadId: "thread-99",
      currentThreadTitle: "Timeline session",
    }),
    sampleTask({
      id: 103,
      status: "parked",
      title: "Offline sync queue",
      parkReason: "Waiting on server schema",
    }),
    sampleTask({
      id: 104,
      status: "done",
      title: "Add contracts",
      closeSummary: "Added RPCs and tests",
      closeCommit: "abc1234deadbeef",
      closedAt: "2026-12-11T09:00:00.000Z",
    }),
  ];
  return {
    tasks,
    revision: 4,
    counts: { todo: 1, doing: 1, parked: 1, done: 1, active: 3, all: 4 },
    repos: ["t3code"],
    ...overrides,
  };
}

function renderWithRegistry(renderNode: () => ReactNode) {
  const registry = AtomRegistry.make();
  const host = document.createElement("div");
  const root = createRoot(host);
  return {
    registry,
    host,
    render: async () => {
      await act(async () => {
        root.render(createElement(RegistryContext.Provider, { value: registry }, renderNode()));
      });
    },
    unmount: async () => {
      await act(async () => root.unmount());
    },
  };
}

function setInputValue(input: HTMLInputElement, value: string) {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
  descriptor?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("TaskboardScreen", () => {
  beforeEach(() => {
    mocks.snapshotResult = AsyncResult.initial();
    mocks.peerListQuery.data = null;
    mocks.peerListQuery.error = null;
    mocks.peerListQuery.isPending = false;
    mocks.peerListQuery.refresh.mockClear();
    mocks.detailQuery.data = null;
    mocks.detailQuery.error = null;
    mocks.detailQuery.isPending = false;
    mocks.detailQuery.refresh.mockClear();
    mocks.threadShells = [];
    mocks.peerHostsState = {
      directEnvironments: [{ environmentId: "env-1" as EnvironmentId, label: "Mac Studio" }],
      reconnectingDirectEnvironments: [],
      peerHosts: [],
      peerListsLoading: false,
    };
    mocks.scrollTo.mockClear();
    mocks.sections.clear();
    mocks.detailScroll = {};
    mocks.runAtomCommand.mockReset();
    mocks.runAtomCommand.mockResolvedValue({ _tag: "Success", value: {} });
    mocks.createNewTaskDraft.mockClear();
    mocks.setComposerDraftText.mockClear();
    mocks.waitForComposerDraftsLoaded.mockClear();
    mocks.navDispatch.mockClear();
    mocks.navNavigate.mockClear();
    mocks.dialogAlert.mockClear();
  });

  it("renders initial loading and empty states", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };

    const mounted = renderWithRegistry(() => (
      <TaskboardScreen route={{ key: "board", name: "Taskboard", params: undefined } as never} />
    ));
    await mounted.render();
    expect(mounted.host.querySelector('[data-testid="taskboard-loading"]')).not.toBeNull();

    mocks.peerHostsState = {
      directEnvironments: [],
      reconnectingDirectEnvironments: [],
      peerHosts: [],
      peerListsLoading: false,
    };
    await mounted.render();
    expect(mounted.host.querySelector('[data-testid="taskboard-no-environment"]')).not.toBeNull();
    await mounted.unmount();
  });

  it("renders grouped compact rows, live status aggregation, FAB quick create, click-to-thread, and done reopen", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };

    const snapshot = sampleSnapshot();
    mocks.snapshotResult = AsyncResult.success(snapshot);
    mocks.threadShells = [
      {
        environmentId: EnvironmentId.make("env-2"),
        id: ThreadId.make("thread-99"),
        projectId: ProjectId.make("proj-1"),
        title: "Timeline session",
        hasPendingApprovals: true,
        hasPendingUserInput: false,
        pendingSubagentRequest: null,
        pendingGuestMessageCount: 0,
        pendingBackgroundTasks: [],
        runningSubagentCount: 1,
        latestRun: null,
        runtime: null,
        lastVisitedAt: null,
        source: {},
      } as unknown as EnvironmentThreadShell,
    ];
    mocks.detailQuery.data = {
      task: snapshot.tasks[0]!,
      events: [
        {
          id: 1,
          taskId: 101,
          kind: "claim",
          actor: "agent",
          threadId: "thread-55",
          threadTitle: "Relay #1 session",
          envId: "env-1",
          repo: "t3code",
          commitSha: "",
          prUrl: "",
          message: "Claimed from board",
          signal: null,
          createdAt: "2026-12-11T09:10:00.000Z",
        },
      ],
      links: [],
    };

    const mounted = renderWithRegistry(() => (
      <TaskboardScreen
        route={{ key: "board", name: "Taskboard", params: { environmentId: "env-1" } } as never}
      />
    ));
    await mounted.render();

    // Overview strip is gone; active count badge and strictly consistent filter chips are shown.
    expect(mounted.host.textContent).not.toContain("25% done");
    expect(
      mounted.host.querySelector('[data-testid="taskboard-active-count-badge"]')?.textContent,
    ).toBe("3");
    expect(mounted.host.querySelector('[data-testid="taskboard-filter-all"]')?.textContent).toBe(
      "All 3",
    );
    expect(
      mounted.host.querySelector('[data-testid="taskboard-filter-attention"]')?.textContent,
    ).toBe("Needs you 1");
    expect(mounted.host.querySelector('[data-testid="taskboard-filter-doing"]')?.textContent).toBe(
      "In progress 0",
    );
    expect(mounted.host.querySelector('[data-testid="taskboard-filter-todo"]')?.textContent).toBe(
      "To do 1",
    );
    expect(mounted.host.querySelector('[data-testid="taskboard-filter-parked"]')?.textContent).toBe(
      "Parked 1",
    );

    // Attention task with pending approval is pinned top; parked task is collapsed by default.
    expect(
      mounted.host.querySelector('[data-testid="taskboard-section-attention"]'),
    ).not.toBeNull();
    expect(mounted.host.querySelector('[data-testid="taskboard-row-102"]')).not.toBeNull();
    expect(mounted.host.querySelector('[data-testid="taskboard-row-102"]')?.textContent).toContain(
      "Waiting for your approval",
    );
    expect(mounted.host.querySelector('[data-testid="taskboard-row-101"]')).not.toBeNull();
    expect(mounted.host.querySelector('[data-testid="taskboard-row-103"]')).toBeNull();

    // Expand parked section in All view
    await act(async () => {
      mounted.host
        .querySelector<HTMLButtonElement>('[data-testid="taskboard-section-toggle-parked"]')
        ?.click();
    });
    expect(mounted.host.querySelector('[data-testid="taskboard-row-103"]')).not.toBeNull();
    expect(mounted.host.textContent).toContain("Waiting on server schema");

    for (const hasPendingApprovals of [true, false]) {
      mocks.threadShells = mocks.threadShells.map((shell) => ({ ...shell, hasPendingApprovals }));
      await mounted.render();
      // Clicking active row with linked thread navigates directly to that thread.
      await act(async () => {
        mounted.host
          .querySelector<HTMLButtonElement>('[data-testid="taskboard-row-main-102"]')
          ?.click();
      });
      expect(mocks.navDispatch).toHaveBeenLastCalledWith(
        expect.objectContaining({
          type: "PUSH",
          payload: {
            name: "Thread",
            params: { environmentId: "env-2", threadId: "thread-99" },
          },
        }),
      );

      mocks.navDispatch.mockClear();
    }

    // Trailing ⋯ button on linked row opens full detail modal.
    await act(async () => {
      mounted.host
        .querySelector<HTMLButtonElement>('[data-testid="taskboard-row-details-102"]')
        ?.click();
    });
    expect(mounted.host.querySelector('[data-testid="taskboard-detail-modal"]')).not.toBeNull();
    await act(async () => {
      const closeBtn = Array.from(
        mounted.host.querySelectorAll<HTMLButtonElement>('[data-testid="sheet-header"] button'),
      ).find((button) => button.textContent === "Close");
      closeBtn?.click();
    });
    expect(mounted.host.querySelector('[data-testid="taskboard-detail-modal"]')).toBeNull();

    // Open Quick Create modal from bottom-right FAB and submit with #repo prefix
    await act(async () => {
      mounted.host
        .querySelector<HTMLButtonElement>('[data-testid="taskboard-fab"] button')
        ?.click();
    });
    expect(
      mounted.host.querySelector('[data-testid="taskboard-quick-create-modal"]'),
    ).not.toBeNull();
    const quickInput = mounted.host.querySelector<HTMLInputElement>(
      '[data-testid="taskboard-quick-entry-input"]',
    )!;
    await act(async () => {
      setInputValue(quickInput, "#mobile Fix swipe");
    });
    await act(async () => {
      mounted.host
        .querySelector<HTMLButtonElement>('[data-testid="taskboard-quick-entry-submit"] button')
        ?.click();
    });
    expect(mocks.runAtomCommand).toHaveBeenCalledWith(
      expect.anything(),
      { label: "taskboard:create" },
      expect.objectContaining({
        environmentId: "env-1",
        input: expect.objectContaining({
          title: "Fix swipe",
          repo: "mobile",
          status: "todo",
        }),
      }),
      expect.anything(),
    );

    // Launch todo task into pre-filled mobile draft via compact trailing ▶ button
    await act(async () => {
      mounted.host
        .querySelector<HTMLButtonElement>('[data-testid="taskboard-row-launch-101"]')
        ?.click();
    });
    expect(mocks.createNewTaskDraft).toHaveBeenCalledWith({
      environmentId: "env-1",
      projectId: "proj-1",
    });
    expect(mocks.setComposerDraftText).toHaveBeenCalledWith(
      "draft-new-1",
      expect.stringContaining("Task #101: Draft mobile taskboard"),
    );
    expect(mocks.navDispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "PUSH",
        payload: expect.objectContaining({
          name: "Thread",
          params: expect.objectContaining({
            draft: expect.objectContaining({
              draftId: "draft-new-1",
              environmentId: "env-1",
              projectId: "proj-1",
            }),
          }),
        }),
      }),
    );

    // Filter chips scroll back to top
    await act(async () => {
      mounted.host
        .querySelector<HTMLButtonElement>('[data-testid="taskboard-filter-parked"]')
        ?.click();
    });
    expect(mounted.host.querySelector('[data-testid="taskboard-row-103"]')).not.toBeNull();
    expect(mounted.host.querySelector('[data-testid="taskboard-row-101"]')).toBeNull();
    expect(mocks.scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ y: 0 }));

    // Open Done modal from AppBar action & reopen task
    await act(async () => {
      mounted.host.querySelector<HTMLButtonElement>('[data-testid="appbar-action"]')?.click();
    });
    expect(mounted.host.querySelector('[data-testid="taskboard-done-modal"]')).not.toBeNull();
    await act(async () => {
      mounted.host
        .querySelector<HTMLButtonElement>('[data-testid="taskboard-reopen-104"] button')
        ?.click();
    });
    expect(mocks.runAtomCommand).toHaveBeenCalledWith(
      expect.anything(),
      { label: "taskboard:reopen" },
      expect.objectContaining({
        environmentId: "env-1",
        input: expect.objectContaining({ id: 104, status: "todo" }),
      }),
      expect.anything(),
    );

    // Open task detail modal from Done modal -> close task form & timeline thread jump
    const doneCard = mounted.host.querySelector('[data-testid="taskboard-done-card-104"]')!;
    const openDoneTaskButton = Array.from(doneCard.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Add contracts"),
    )!;
    await act(async () => {
      openDoneTaskButton.click();
    });
    expect(mounted.host.querySelector('[data-testid="taskboard-detail-modal"]')).not.toBeNull();
    expect(mounted.host.textContent).toContain("Relay #1 · Main thread claimed");

    // Close task flow
    await act(async () => {
      mounted.host.querySelector<HTMLButtonElement>('[data-testid="detail-status-done"]')?.click();
    });
    const summaryInput = mounted.host.querySelector<HTMLInputElement>(
      '[data-testid="taskboard-close-summary-input"]',
    )!;
    await act(async () => {
      setInputValue(summaryInput, "All verified");
    });
    await act(async () => {
      mounted.host
        .querySelector<HTMLButtonElement>('[data-testid="taskboard-close-confirm"] button')
        ?.click();
    });
    expect(mocks.runAtomCommand).toHaveBeenCalledWith(
      expect.anything(),
      { label: "taskboard:close" },
      expect.objectContaining({
        input: expect.objectContaining({ id: 101, summary: "All verified" }),
      }),
      expect.anything(),
    );

    // Click timeline relay thread baton
    await act(async () => {
      mounted.host
        .querySelector<HTMLButtonElement>('[data-testid="timeline-open-thread-1"]')
        ?.click();
    });
    expect(mocks.navDispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "PUSH",
        payload: {
          name: "Thread",
          params: { environmentId: "env-1", threadId: "thread-55" },
        },
      }),
    );

    await mounted.unmount();
  });

  it("keeps the thread of a task whose summary is written later, and words typed while a note goes out", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
    mocks.snapshotResult = AsyncResult.success(sampleSnapshot());
    mocks.detailQuery.data = {
      task: sampleTask({ status: "done", closeSummary: "Done", closedThreadId: "thread-7" }),
      events: [],
      links: [],
    };
    const mounted = renderWithRegistry(() => (
      <TaskboardScreen
        route={{ key: "board", name: "Taskboard", params: { taskId: 101 } } as never}
      />
    ));
    await mounted.render();
    const find = (selector: string) => mounted.host.querySelector<HTMLElement>(selector)!;
    const press = (selector: string) => act(async () => find(selector).click());

    mocks.runAtomCommand.mockClear().mockResolvedValue({ _tag: "Success" });
    await press('[data-testid="detail-status-done"]');
    await press('[data-testid="taskboard-close-confirm"] button');
    expect(mocks.runAtomCommand.mock.calls[0]![2].input).toMatchObject({
      id: 101,
      summary: "Done",
      threadId: "thread-7",
    });

    let arrive = (_: unknown) => {};
    mocks.runAtomCommand.mockReturnValueOnce(new Promise((resolve) => (arrive = resolve)));
    const note = () => find('[data-testid="taskboard-append-message-input"]') as HTMLInputElement;
    await act(async () => setInputValue(note(), "First note"));
    await press('[data-testid="taskboard-append-submit"] button');
    await act(async () => setInputValue(note(), "First note and a second"));
    await act(async () => arrive({ _tag: "Success" }));
    expect(note().value).toBe("and a second");
    await mounted.unmount();
  });

  it("keeps what was typed when the phone is folded open and shut", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    using _globals = {
      [Symbol.dispose]: () => {
        mocks.phone = false;
        vi.unstubAllGlobals();
      },
    };
    mocks.phone = true;
    mocks.snapshotResult = AsyncResult.success(sampleSnapshot());
    mocks.detailQuery.data = { task: sampleTask(), events: [], links: [] };
    const mounted = renderWithRegistry(() => (
      <TaskboardScreen
        route={{ key: "board", name: "Taskboard", params: { taskId: 101 } } as never}
      />
    ));
    await mounted.render();
    const find = (id: string) => mounted.host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
    const type = (id: string, text: string) =>
      act(async () => setInputValue(find(id) as HTMLInputElement, text));
    const typed = (id: string) => (find(id) as HTMLInputElement | null)?.value;
    const fold = async (phone: boolean) => {
      mocks.phone = phone;
      await mounted.render();
    };

    await type("taskboard-detail-title-input", "Half a new title");
    await type("taskboard-append-message-input", "Half a note");
    await act(async () => find("segment-commit")!.click());
    await fold(false);
    expect(typed("taskboard-detail-title-input")).toBe("Half a new title");
    expect(typed("taskboard-append-message-input")).toBe("Half a note");
    await type("taskboard-append-sha-input", "abc12");
    await fold(true);
    expect(typed("taskboard-append-sha-input")).toBe("abc12");

    // Closed on purpose, it is gone, and the task the page came for stays closed.
    await act(async () =>
      [...mounted.host.querySelectorAll("button")]
        .find((button) => button.textContent === "Close")!
        .click(),
    );
    await fold(false);
    expect(find("taskboard-detail-modal")).toBeNull();

    await act(async () =>
      mounted.host.querySelector<HTMLElement>('[data-testid="taskboard-fab"] button')!.click(),
    );
    await type("taskboard-quick-entry-input", "Water the plants");
    await type("appbar-search", "plants");
    await fold(true);
    expect(find("phone-new-task")?.textContent).toBe("Water the plants");
    expect(find("phone-search")?.textContent).toBe("plants");
    await mounted.unmount();
  });

  it("reveals older events in batches without renumbering relays", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
    const events = Array.from({ length: 41 }, (_, index) => ({
      id: 41 - index,
      taskId: 101,
      kind: "handoff" as const,
      actor: "agent" as const,
      message: "",
      signal: null,
      createdAt: "2026-12-11T09:10:00.000Z",
      repo: "",
      commitSha: "",
      prUrl: "",
      envId: "env-1",
      threadId: `thread-${index}`,
      threadTitle: "",
    }));
    const navigate = vi.fn();
    const mounted = renderWithRegistry(() => (
      <TaskboardTimeline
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
        task={sampleTask()}
        events={events}
        environmentId={EnvironmentId.make("env-1")}
        nowMs={Date.parse("2026-12-11T10:00:00.000Z")}
        onNavigateThread={navigate}
      />
    ));
    await mounted.render();
    expect(mounted.host.textContent).toContain("412 tests passed");
    await act(async () =>
      mounted.host.querySelector<HTMLButtonElement>('[data-testid="remote-work-job-96"]')!.click(),
    );
    expect(navigate).toHaveBeenCalledWith("worker", "linux", "Build box");
    const relays = () =>
      Array.from(mounted.host.querySelectorAll('[data-testid^="timeline-open-thread-"]'));
    const earlier = () =>
      mounted.host.querySelector<HTMLButtonElement>('[data-testid="taskboard-load-earlier"]');
    expect(relays()).toHaveLength(20);
    expect(relays()[0]!.getAttribute("data-testid")).toBe("timeline-open-thread-22");
    expect(mounted.host.textContent).toContain("Relay #41 · Session handoff");
    await act(async () => earlier()!.click());
    expect(relays()).toHaveLength(40);
    await act(async () => earlier()!.click());
    expect(relays()).toHaveLength(41);
    expect(mounted.host.textContent).toContain("Relay #1 · Main thread claimed");
    expect(earlier()).toBeNull();
    await mounted.unmount();
  });

  it("tracks scrolling, follows layout changes and jumps to the latest event above the delete action", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
    mocks.snapshotResult = AsyncResult.success(sampleSnapshot());
    mocks.detailQuery.data = {
      task: sampleTask(),
      events: [
        {
          id: 1,
          taskId: 101,
          kind: "note",
          actor: "user",
          message: "Progress",
          signal: null,
          createdAt: "2026-12-11T09:10:00.000Z",
          repo: "",
          commitSha: "",
          prUrl: "",
          envId: "",
          threadId: "",
          threadTitle: "",
        },
      ],
      links: [],
    };
    const mounted = renderWithRegistry(() => (
      <TaskboardScreen
        route={{ key: "board", name: "Taskboard", params: { taskId: 101 } } as never}
      />
    ));
    await mounted.render();
    const jump = (section: string) =>
      mounted.host.querySelector<HTMLButtonElement>(`[data-testid="taskboard-jump-${section}"]`)!;
    const layout = (section: string, y: number, height: number) =>
      mocks.sections.get(`taskboard-section-${section}`)!.onLayout!({
        nativeEvent: { layout: { y, height } },
      });
    const scroll = (y: number) =>
      mocks.detailScroll.onScroll!({ nativeEvent: { contentOffset: { y } } });
    await act(async () => {
      mocks.detailScroll.onLayout!({ nativeEvent: { layout: { y: 0, height: 500 } } });
      mocks.detailScroll.onContentSizeChange!(360, 3000);
      layout("fields", 200, 480);
      layout("append", 700, 180);
      layout("timeline", 900, 1900);
      scroll(750);
    });
    expect(jump("append").getAttribute("aria-pressed")).toBe("true");
    await act(async () => {
      mocks.detailScroll.onContentSizeChange!(360, 3500);
      layout("append", 1200, 180);
      layout("timeline", 1400, 1900);
    });
    expect(jump("fields").getAttribute("aria-pressed")).toBe("true");
    await act(async () => jump("timeline").click());
    expect(mocks.scrollTo).toHaveBeenLastCalledWith({ y: 1392, animated: false });
    await act(async () => jump("latest").click());
    expect(mocks.scrollTo).toHaveBeenLastCalledWith({ y: 2808, animated: false });
    await act(async () => scroll(2808));
    expect(jump("timeline").getAttribute("aria-pressed")).toBe("true");
    await act(async () => jump("overview").click());
    expect(mocks.scrollTo).toHaveBeenLastCalledWith({ y: 0, animated: false });

    // Both the add form and timeline fit on the last screen.
    await act(async () => {
      scroll(0);
      layout("timeline", 1400, 100);
      mocks.detailScroll.onContentSizeChange!(360, 1600);
      jump("append").click();
      scroll(1100);
    });
    expect(jump("append").getAttribute("aria-pressed")).toBe("true");
    await act(async () => jump("timeline").click());
    expect(jump("timeline").getAttribute("aria-pressed")).toBe("true");
    await act(async () => {
      mocks.detailScroll.onScrollBeginDrag!();
      scroll(210);
    });
    expect(jump("fields").getAttribute("aria-pressed")).toBe("true");
    await act(async () => {
      mocks.detailScroll.onLayout!({ nativeEvent: { layout: { y: 0, height: 1700 } } });
    });
    expect(jump("overview")).toBeNull();
    await mounted.unmount();
  });

  it("keeps edits to a long background when collapsed and saves all drafts from the header", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
    const description = "Long task background. ".repeat(80);
    mocks.snapshotResult = AsyncResult.success(sampleSnapshot());
    mocks.detailQuery.data = { task: sampleTask({ description }), events: [], links: [] };
    const mounted = renderWithRegistry(() => (
      <TaskboardScreen
        route={{ key: "board", name: "Taskboard", params: { taskId: 101 } } as never}
      />
    ));
    await mounted.render();
    const field = (name: string) =>
      mounted.host.querySelector<HTMLInputElement>(
        `[data-testid="taskboard-detail-${name}-input"]`,
      );
    const toggle = () =>
      mounted.host
        .querySelector<HTMLButtonElement>('[data-testid="taskboard-detail-toggle-background"]')!
        .click();
    const save = () =>
      mounted.host.querySelector<HTMLButtonElement>(
        '[data-testid="sheet-header"] [data-testid="taskboard-detail-save-fields"] button',
      );
    expect(field("description")).toBeNull();
    expect(save()).toBeNull();
    await act(async () => toggle());
    const updated = description + "Keep this last sentence.";
    await act(async () => {
      setInputValue(field("description")!, updated);
      setInputValue(field("title")!, "A longer task title");
      setInputValue(field("next-step")!, "Keep the beginning and the end");
    });
    await act(async () => toggle());
    expect(field("description")).toBeNull();
    await act(async () => save()!.click());
    expect(mocks.runAtomCommand).toHaveBeenCalledWith(
      expect.anything(),
      { label: "taskboard:update" },
      expect.objectContaining({
        input: expect.objectContaining({
          id: 101,
          title: "A longer task title",
          nextStep: "Keep the beginning and the end",
          description: updated,
        }),
      }),
      expect.anything(),
    );
    expect(save()).toBeNull();
    await mounted.unmount();
  });

  it("handles read-only PeerLinks environment gracefully", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };

    mocks.peerHostsState = {
      directEnvironments: [{ environmentId: "env-host" as EnvironmentId, label: "Desktop" }],
      reconnectingDirectEnvironments: [],
      peerHosts: [
        {
          hostEnvironmentId: "env-host" as EnvironmentId,
          hostLabel: "Desktop",
          links: [
            {
              environmentId: "env-peer-ro" as EnvironmentId,
              label: "Build Box",
              access: "read-only",
              status: "reachable",
            },
          ],
        },
      ],
      peerListsLoading: false,
    };
    mocks.peerListQuery.data = sampleSnapshot();

    const mounted = renderWithRegistry(() => (
      <TaskboardScreen
        route={
          {
            key: "board",
            name: "Taskboard",
            params: { environmentId: "env-host", targetEnvironmentId: "env-peer-ro" },
          } as never
        }
      />
    ));
    await mounted.render();

    expect(mounted.host.querySelector('[data-testid="taskboard-readonly-notice"]')).not.toBeNull();
    expect(mounted.host.querySelector('[data-testid="taskboard-fab"]')).toBeNull();
    expect(mounted.host.querySelector('[data-testid="taskboard-row-launch-101"]')).toBeNull();
    mocks.detailQuery.data = { task: sampleTask(), events: [], links: [] };
    await act(async () => {
      mounted.host
        .querySelector<HTMLButtonElement>('[data-testid="taskboard-row-main-101"]')
        ?.click();
    });
    expect(mounted.host.querySelector('[data-testid="taskboard-jump-fields"]')).not.toBeNull();
    expect(mounted.host.querySelector('[data-testid="taskboard-jump-append"]')).toBeNull();
    expect(mounted.host.querySelector('[data-testid="taskboard-jump-latest"]')).toBeNull();

    await mounted.unmount();
  });

  it("renders TaskboardEntryButton with active count badge", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };

    const onPress = vi.fn();
    const mounted = renderWithRegistry(() => <TaskboardEntryButton count={7} onPress={onPress} />);
    await mounted.render();
    const button = mounted.host.querySelector<HTMLButtonElement>(
      '[data-testid="taskboard-entry-button"]',
    )!;
    expect(button.textContent).toContain("Taskboard");
    expect(button.textContent).toContain("7");
    await act(async () => {
      button.click();
    });
    expect(onPress).toHaveBeenCalledTimes(1);
    await mounted.unmount();
  });

  it("does not auto-open a deep-linked taskId when falling back to a different environment", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };

    mocks.peerHostsState = {
      directEnvironments: [{ environmentId: "env-b" as EnvironmentId, label: "Env B" }],
      reconnectingDirectEnvironments: [],
      peerHosts: [],
      peerListsLoading: false,
    };
    mocks.snapshotResult = AsyncResult.success(sampleSnapshot());

    const mismatched = renderWithRegistry(() => (
      <TaskboardScreen
        route={
          {
            key: "board",
            name: "Taskboard",
            params: { environmentId: "env-a-missing", taskId: 101 },
          } as never
        }
      />
    ));
    await mismatched.render();
    expect(mismatched.host.querySelector('[data-testid="taskboard-detail-modal"]')).toBeNull();
    await mismatched.unmount();

    const matched = renderWithRegistry(() => (
      <TaskboardScreen
        route={
          {
            key: "board",
            name: "Taskboard",
            params: { environmentId: "env-b", taskId: 101 },
          } as never
        }
      />
    ));
    await matched.render();
    expect(matched.host.querySelector('[data-testid="taskboard-detail-modal"]')).not.toBeNull();
    await matched.unmount();
  });

  it("filters tasks via the repository dropdown menu and clears the active filter", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };

    mocks.snapshotResult = AsyncResult.success(
      sampleSnapshot({
        repos: ["team", "gear-guide"],
        tasks: [
          sampleTask({ id: 101, status: "todo", repo: "team", title: "Team task" }),
          sampleTask({ id: 102, status: "todo", repo: "gear-guide", title: "Gear task" }),
          sampleTask({ id: 103, status: "done", repo: "team", title: "Done team task" }),
        ],
      }),
    );

    const mounted = renderWithRegistry(() => (
      <TaskboardScreen route={{ key: "board", name: "Taskboard", params: undefined } as never} />
    ));
    await mounted.render();

    const menu = mounted.host.querySelector('[data-testid="appbar-menu"]')!;
    expect(mounted.host.querySelector('[data-testid="taskboard-row-101"]')).not.toBeNull();
    expect(mounted.host.querySelector('[data-testid="taskboard-row-102"]')).not.toBeNull();

    const teamOption = menu.querySelector<HTMLButtonElement>(
      `[data-menu-action-id='${JSON.stringify("team")}']`,
    )!;
    expect(teamOption.textContent).toBe("team (1)");
    await act(async () => {
      teamOption.click();
    });

    expect(mocks.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ y: 0 }));
    expect(mounted.host.querySelector('[data-testid="taskboard-row-101"]')).not.toBeNull();
    expect(mounted.host.querySelector('[data-testid="taskboard-row-102"]')).toBeNull();

    const clearButton = mounted.host.querySelector<HTMLButtonElement>(
      '[data-testid="taskboard-repo-filter-clear"]',
    )!;
    await act(async () => {
      clearButton.click();
    });

    expect(mounted.host.querySelector('[data-testid="taskboard-row-102"]')).not.toBeNull();
    await mounted.unmount();
  });

  it.each([
    { repo: "org/repo", numbers: [88], choice: null, expected: 88 },
    { repo: "other/repo", numbers: [88], choice: null, expected: null },
    { repo: "", numbers: [88], choice: null, expected: null },
    { repo: "org/repo", numbers: [], choice: null, expected: null },
    { repo: "org/repo", numbers: [88, 89], choice: "__none__", expected: null },
    {
      repo: "org/repo",
      numbers: [88, 89],
      choice: "https://github.com/org/repo/pull/89",
      expected: 89,
    },
  ])(
    "closes the capsule for '$repo' with PRs $numbers and choice $choice",
    async ({ repo, numbers, choice, expected }) => {
      vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
      using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };

      mocks.snapshotResult = AsyncResult.success(
        sampleSnapshot({
          tasks: [
            sampleTask({
              id: 205,
              repo,
              projectId: "",
              status: "doing",
              title: "Sync Android capsule",
              currentThreadId: "thread-205",
              prUrl: "",
              closeCommit: "",
            }),
          ],
        }),
      );
      mocks.runAtomCommand.mockImplementation(async (_registry, command: { label?: string }) => {
        if (command.label === "vcs:head") {
          return { _tag: "Success", value: { commitSha: "abcdef1234567" } };
        }
        return { _tag: "Success", value: {} };
      });

      const mounted = renderWithRegistry(() => (
        <ThreadTaskboardCapsule
          environmentId={EnvironmentId.make("env-1")}
          threadId={ThreadId.make("thread-205")}
          threadTitle="Android capsule thread"
          visiblePullRequests={numbers.map((number) => ({
            url: `https://github.com/org/repo/pull/${number}`,
            host: "github.com",
            repository: "org/repo",
            number,
            snapshot: null,
            source: "manual" as const,
            linkedAt: "2026-12-01T10:00:00.000Z",
            stack: null,
          }))}
          gitStatusCwd="/Users/dev/t3code"
        />
      ));
      await mounted.render();

      const openBtn = mounted.host.querySelector<HTMLButtonElement>(
        '[data-testid="thread-taskboard-capsule-open"]',
      )!;
      expect(openBtn.textContent).toContain("#205");
      expect(openBtn.textContent).toContain("Sync Android capsule");

      await act(async () => {
        openBtn.click();
      });
      expect(mocks.navNavigate).toHaveBeenCalledWith("Taskboard", {
        environmentId: "env-1",
        taskId: 205,
      });

      const closeBtn = mounted.host.querySelector<HTMLButtonElement>(
        '[data-testid="thread-taskboard-capsule-close"]',
      )!;
      await act(async () => {
        closeBtn.click();
      });

      const prInput = mounted.host.querySelector<HTMLInputElement>(
        '[data-testid="thread-taskboard-close-pr"]',
      )!;
      const commitInput = mounted.host.querySelector<HTMLInputElement>(
        '[data-testid="thread-taskboard-close-commit"]',
      )!;
      expect(prInput.value).toBe(!choice && expected ? "https://github.com/org/repo/pull/88" : "");
      expect(commitInput.value).toBe("abcdef1234567");

      const summaryInput = mounted.host.querySelector<HTMLInputElement>(
        '[data-testid="thread-taskboard-close-summary"]',
      )!;
      await act(async () => {
        const valueSetter = Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        )!.set!;
        valueSetter.call(summaryInput, "Shipped mobile capsule");
        summaryInput.dispatchEvent(new Event("input", { bubbles: true }));
      });

      const confirmBtn = mounted.host.querySelector<HTMLButtonElement>(
        '[data-testid="thread-taskboard-close-confirm"] button',
      )!;
      await act(async () => {
        if (choice) {
          expect(confirmBtn.disabled).toBe(true);
          mounted.host
            .querySelector<HTMLButtonElement>(`[data-menu-action-id="${choice}"]`)!
            .click();
        }
      });
      expect(confirmBtn.disabled).toBe(false);
      await act(async () => {
        confirmBtn.click();
      });

      expect(mocks.runAtomCommand).toHaveBeenCalledWith(
        expect.anything(),
        { label: "taskboard:close" },
        expect.objectContaining({
          environmentId: "env-1",
          input: expect.objectContaining({
            id: 205,
            summary: "Shipped mobile capsule",
            ...(expected ? { prUrl: `https://github.com/org/repo/pull/${expected}` } : {}),
            commitSha: "abcdef1234567",
            threadId: "thread-205",
          }),
        }),
        expect.anything(),
      );
      if (!expected)
        expect(mocks.runAtomCommand.mock.lastCall?.[2].input).not.toHaveProperty("prUrl");
      await mounted.unmount();
    },
  );

  it("identifies the capsule as a task and matches screen reader labels on Android phones", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
    mocks.phone = true;
    using _phone = {
      [Symbol.dispose]: () => {
        mocks.phone = false;
      },
    };

    const longTitle = "Refactor narrow screen taskboard capsule status copy and truncation";
    mocks.snapshotResult = AsyncResult.success(
      sampleSnapshot({
        tasks: [
          sampleTask({
            id: 205,
            status: "doing",
            title: longTitle,
            currentThreadId: "thread-205",
            prUrl: "",
            closeCommit: "",
          }),
        ],
      }),
    );
    mocks.runAtomCommand.mockResolvedValue({ _tag: "Success", value: {} });

    const mounted = renderWithRegistry(() => (
      <ThreadTaskboardCapsule
        environmentId={EnvironmentId.make("env-1")}
        threadId={ThreadId.make("thread-205")}
        threadTitle="Android capsule thread"
      />
    ));
    await mounted.render();

    const openBtn = mounted.host.querySelector<HTMLButtonElement>(
      '[data-testid="thread-taskboard-capsule-open"]',
    )!;
    expect(openBtn.textContent).toContain("Task #205");
    expect(openBtn.textContent).toContain("In progress");
    expect(openBtn.textContent).toContain(longTitle);
    expect(openBtn.getAttribute("aria-label")).toBe(`Open task #205, ${longTitle}, In progress`);

    const completeBtn = mounted.host.querySelector<HTMLButtonElement>(
      '[data-testid="thread-taskboard-capsule-close"]',
    )!;
    expect(completeBtn.textContent).toContain("Complete task");
    expect(completeBtn.getAttribute("aria-label")).toBe("Complete task #205");

    await act(async () => {
      completeBtn.click();
    });

    const header = mounted.host.querySelector('[data-testid="sheet-header"]')!;
    expect(header.textContent).toContain("Complete task");
    expect(header.textContent).toContain(`Task #205 · ${longTitle}`);

    const confirmBtn = mounted.host.querySelector<HTMLButtonElement>(
      '[data-testid="thread-taskboard-close-confirm"] button',
    )!;
    expect(confirmBtn.textContent).toBe("Complete task");
    expect(confirmBtn.disabled).toBe(true);

    const summaryInput = mounted.host.querySelector<HTMLInputElement>(
      '[data-testid="thread-taskboard-close-summary"]',
    )!;
    await act(async () => {
      const valueSetter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!;
      valueSetter.call(summaryInput, "   ");
      summaryInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(confirmBtn.disabled).toBe(true);

    await act(async () => {
      const valueSetter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!;
      valueSetter.call(summaryInput, "Clarified task capsule copy");
      summaryInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(confirmBtn.disabled).toBe(false);
    await act(async () => {
      confirmBtn.click();
    });
    expect(mocks.runAtomCommand).toHaveBeenCalledWith(
      expect.anything(),
      { label: "taskboard:close" },
      expect.objectContaining({
        environmentId: "env-1",
        input: expect.objectContaining({
          id: 205,
          summary: "Clarified task capsule copy",
        }),
      }),
      expect.anything(),
    );
    await mounted.unmount();

    mocks.snapshotResult = AsyncResult.success(
      sampleSnapshot({
        tasks: [
          sampleTask({
            id: 205,
            status: "done",
            title: longTitle,
            closedThreadId: "thread-205",
          }),
        ],
      }),
    );
    const doneMounted = renderWithRegistry(() => (
      <ThreadTaskboardCapsule
        environmentId={EnvironmentId.make("env-1")}
        threadId={ThreadId.make("thread-205")}
        threadTitle="Android capsule thread"
      />
    ));
    await doneMounted.render();

    const doneOpenBtn = doneMounted.host.querySelector<HTMLButtonElement>(
      '[data-testid="thread-taskboard-capsule-open"]',
    )!;
    expect(doneOpenBtn.textContent).toContain("Task #205");
    expect(doneOpenBtn.getAttribute("aria-label")).toBe(`Open task #205, ${longTitle}, Completed`);
    expect(
      doneMounted.host.querySelector('[data-testid="thread-taskboard-capsule-close"]'),
    ).toBeNull();
    const doneBadge = doneMounted.host.querySelector(
      '[data-testid="thread-taskboard-capsule-done"]',
    )!;
    expect(doneBadge.textContent).toContain("Completed");
    expect(doneBadge.getAttribute("aria-label")).toBe("Task #205 completed");
    await doneMounted.unmount();
  });

  it("keeps RefreshControl idle on live direct subscriptions and settles manual refreshes reliably", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
    vi.useFakeTimers();
    using _timers = { [Symbol.dispose]: () => vi.useRealTimers() };

    const initialSnapshot = sampleSnapshot({ revision: 4 });
    mocks.snapshotResult = AsyncResult.success(initialSnapshot, { waiting: true });
    mocks.peerHostsState = {
      directEnvironments: [
        { environmentId: "env-1" as EnvironmentId, label: "Mac Studio" },
        { environmentId: "env-2" as EnvironmentId, label: "MacBook Air" },
      ],
      reconnectingDirectEnvironments: [],
      peerHosts: [],
      peerListsLoading: false,
    };

    const mounted = renderWithRegistry(() => (
      <TaskboardScreen
        route={{ key: "board", name: "Taskboard", params: { environmentId: "env-1" } } as never}
      />
    ));
    const refreshSpy = vi.spyOn(mounted.registry, "refresh");
    await mounted.render();

    const refreshControl = () =>
      mounted.host.querySelector<HTMLButtonElement>('[data-testid="taskboard-refresh-control"]');
    const appBarRefresh = () =>
      mounted.host.querySelector<HTMLButtonElement>('[data-testid="appbar-refresh"]');

    // Ongoing live subscription emits waiting:true permanently; neither control may stick.
    expect(refreshControl()?.getAttribute("data-refreshing")).toBe("false");
    expect(appBarRefresh()?.disabled).toBe(false);

    // Pull-to-refresh enters refreshing state and triggers subscription refresh.
    await act(async () => {
      refreshControl()?.click();
    });
    expect(refreshSpy).toHaveBeenCalledTimes(1);
    expect(refreshControl()?.getAttribute("data-refreshing")).toBe("true");
    expect(appBarRefresh()?.disabled).toBe(true);

    // Fresh snapshot from the restarted live stream (still waiting:true) clears refreshing.
    mocks.snapshotResult = AsyncResult.success(sampleSnapshot({ revision: 5 }), { waiting: true });
    await act(async () => {
      mounted.registry.refresh(refreshSpy.mock.calls[0]![0]!);
    });
    expect(refreshControl()?.getAttribute("data-refreshing")).toBe("false");
    expect(appBarRefresh()?.disabled).toBe(false);

    // Switching environments mid-refresh clears refreshing immediately.
    await act(async () => {
      appBarRefresh()?.click();
    });
    expect(refreshControl()?.getAttribute("data-refreshing")).toBe("true");
    await act(async () => {
      mounted.host
        .querySelector<HTMLButtonElement>('[data-testid="taskboard-env-pill-env-2"]')
        ?.click();
    });
    expect(refreshControl()?.getAttribute("data-refreshing")).toBe("false");

    // Stalled refresh that never emits a new snapshot clears via safety timeout.
    await act(async () => {
      refreshControl()?.click();
    });
    expect(refreshControl()?.getAttribute("data-refreshing")).toBe("true");
    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    expect(refreshControl()?.getAttribute("data-refreshing")).toBe("false");

    await mounted.unmount();
  });

  it("does not jump environments or drop detail modal when the active direct environment briefly reconnects", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };

    const snapshot = sampleSnapshot();
    mocks.snapshotResult = AsyncResult.success(snapshot, { waiting: true });
    mocks.detailQuery.data = { task: snapshot.tasks[0]!, events: [], links: [] };
    mocks.peerHostsState = {
      directEnvironments: [
        { environmentId: "env-1" as EnvironmentId, label: "Mac Studio" },
        { environmentId: "env-2" as EnvironmentId, label: "MacBook Air" },
      ],
      reconnectingDirectEnvironments: [],
      peerHosts: [],
      peerListsLoading: false,
    };

    const mounted = renderWithRegistry(() => (
      <TaskboardScreen route={{ key: "board", name: "Taskboard", params: undefined } as never} />
    ));
    await mounted.render();
    expect(
      mounted.host
        .querySelector('[data-testid="taskboard-env-pill-env-1"]')
        ?.getAttribute("aria-pressed"),
    ).toBe("true");

    // Open task detail modal before connection jitter.
    await act(async () => {
      mounted.host
        .querySelector<HTMLButtonElement>('[data-testid="taskboard-row-main-101"]')
        ?.click();
    });
    expect(mounted.host.querySelector('[data-testid="taskboard-detail-modal"]')).not.toBeNull();

    // Active direct environment briefly transitions from connected to reconnecting.
    mocks.peerHostsState = {
      directEnvironments: [{ environmentId: "env-2" as EnvironmentId, label: "MacBook Air" }],
      reconnectingDirectEnvironments: [
        { environmentId: "env-1" as EnvironmentId, label: "Mac Studio" },
      ],
      peerHosts: [],
      peerListsLoading: false,
    };
    await mounted.render();

    expect(
      mounted.host
        .querySelector('[data-testid="taskboard-env-pill-env-1"]')
        ?.getAttribute("aria-pressed"),
    ).toBe("true");
    expect(mounted.host.querySelector('[data-testid="taskboard-loading"]')).toBeNull();
    expect(mounted.host.querySelector('[data-testid="taskboard-no-environment"]')).toBeNull();
    expect(mounted.host.querySelector('[data-testid="taskboard-row-101"]')).not.toBeNull();
    expect(mounted.host.querySelector('[data-testid="taskboard-detail-modal"]')).not.toBeNull();

    await mounted.unmount();
  });

  it("only shows RefreshControl on peer environments during explicit user refresh", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };

    mocks.peerHostsState = {
      directEnvironments: [{ environmentId: "env-host" as EnvironmentId, label: "Studio" }],
      reconnectingDirectEnvironments: [],
      peerHosts: [
        {
          hostEnvironmentId: "env-host" as EnvironmentId,
          hostLabel: "Studio",
          links: [
            {
              environmentId: "env-peer" as EnvironmentId,
              label: "DESKTOP-M1U8AC",
              access: "auto",
              status: "reachable",
            },
          ],
        },
      ],
      peerListsLoading: false,
    };
    mocks.peerListQuery.data = sampleSnapshot();
    mocks.peerListQuery.isPending = true;

    const mounted = renderWithRegistry(() => (
      <TaskboardScreen
        route={
          {
            key: "board",
            name: "Taskboard",
            params: { environmentId: "env-host", targetEnvironmentId: "env-peer" },
          } as never
        }
      />
    ));
    await mounted.render();

    const refreshControl = () =>
      mounted.host.querySelector<HTMLButtonElement>('[data-testid="taskboard-refresh-control"]');

    // Background SWR revalidation must not pop out RefreshControl.
    expect(refreshControl()?.getAttribute("data-refreshing")).toBe("false");

    // User pull-to-refresh spins until the query settles.
    mocks.peerListQuery.isPending = false;
    await mounted.render();
    await act(async () => {
      refreshControl()?.click();
    });
    expect(mocks.peerListQuery.refresh).toHaveBeenCalledTimes(1);
    expect(refreshControl()?.getAttribute("data-refreshing")).toBe("true");

    mocks.peerListQuery.isPending = true;
    await mounted.render();
    expect(refreshControl()?.getAttribute("data-refreshing")).toBe("true");

    mocks.peerListQuery.isPending = false;
    await mounted.render();
    expect(refreshControl()?.getAttribute("data-refreshing")).toBe("false");

    await mounted.unmount();
  });

  it("surfaces blocker summary on compact rows and navigates between linked tasks in detail modal", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };

    const taskWithLinks = sampleTask({
      id: 101,
      status: "doing",
      title: "Primary task",
      linkSummary: {
        blockedByCount: 1,
        blocksCount: 0,
        mutualCount: 1,
        relatedCount: 2,
        unresolvedBlockerIds: [102],
        mutualIds: [103],
      },
    });
    const targetTask = sampleTask({ id: 102, title: "Blocker task", status: "doing" });
    mocks.snapshotResult = AsyncResult.success(
      sampleSnapshot({ tasks: [taskWithLinks, targetTask] }),
    );
    mocks.detailQuery.data = {
      task: taskWithLinks,
      events: [],
      links: [
        {
          taskId: 102,
          kind: "depends_on",
          direction: "outgoing",
          title: "Blocker task",
          status: "doing",
          repo: "t3code",
          createdAt: "2026-12-11T09:00:00.000Z",
        },
      ],
    };

    const mounted = renderWithRegistry(() => (
      <TaskboardScreen route={{ key: "board", name: "Taskboard", params: undefined } as never} />
    ));
    await mounted.render();

    // Link badges stay out of the compact list row, while unresolved blockers lift the row into Needs you.
    expect(mounted.host.querySelector('[data-testid="taskboard-card-links-101"]')).toBeNull();
    const attentionSection = mounted.host.querySelector(
      '[data-testid="taskboard-section-attention"]',
    );
    expect(attentionSection?.querySelector('[data-testid="taskboard-row-101"]')).not.toBeNull();
    expect(mounted.host.querySelector('[data-testid="taskboard-row-101"]')?.textContent).toContain(
      "Waiting on #102",
    );

    await act(async () => {
      mounted.host
        .querySelector<HTMLButtonElement>('[data-testid="taskboard-row-main-101"]')
        ?.click();
    });
    expect(mounted.host.querySelector('[data-testid="taskboard-detail-links"]')).not.toBeNull();

    mocks.detailQuery.data = { task: targetTask, events: [], links: [] };
    await act(async () => {
      mounted.host
        .querySelector<HTMLButtonElement>('[data-testid="taskboard-detail-link-102"]')
        ?.click();
    });
    expect(mounted.host.querySelector('[data-testid="sheet-header"]')?.textContent).toContain(
      "#102",
    );

    await mounted.unmount();
  });

  it("does not let an earlier quick create close a reopened modal", async () => {
    mocks.snapshotResult = AsyncResult.success(
      sampleSnapshot({ tasks: [sampleTask({ id: 101, title: "Existing", status: "todo" })] }),
    );
    let resolveFirst!: (value: unknown) => void;
    mocks.runAtomCommand.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve;
        }),
    );

    const mounted = renderWithRegistry(() => (
      <TaskboardScreen route={{ key: "board", name: "Taskboard", params: undefined } as never} />
    ));
    await mounted.render();

    const openModal = async () => {
      await act(async () => {
        mounted.host
          .querySelector<HTMLButtonElement>('[data-testid="taskboard-fab"] button')
          ?.click();
      });
    };

    await openModal();
    await act(async () => {
      setInputValue(
        mounted.host.querySelector<HTMLInputElement>(
          '[data-testid="taskboard-quick-entry-input"]',
        )!,
        "First task",
      );
    });
    const submitBtn = mounted.host.querySelector<HTMLButtonElement>(
      '[data-testid="taskboard-quick-entry-submit"] button',
    )!;
    await act(async () => {
      submitBtn.click();
      submitBtn.click();
    });
    expect(mocks.runAtomCommand).toHaveBeenCalledTimes(1);

    // Dismiss via header Close while first request is still pending, then reopen.
    await act(async () => {
      const closeBtn = Array.from(
        mounted.host.querySelectorAll<HTMLButtonElement>('[data-testid="sheet-header"] button'),
      ).find((button) => button.textContent === "Close");
      closeBtn?.click();
    });
    expect(mounted.host.querySelector('[data-testid="taskboard-quick-create-modal"]')).toBeNull();

    await openModal();
    await act(async () => {
      resolveFirst(
        AsyncResult.success({ task: sampleTask({ id: 999, title: "First task", status: "todo" }) }),
      );
    });
    expect(
      mounted.host.querySelector('[data-testid="taskboard-quick-create-modal"]'),
    ).not.toBeNull();
    expect(
      mounted.host.querySelector<HTMLInputElement>('[data-testid="taskboard-quick-entry-input"]')
        ?.disabled,
    ).toBe(false);

    await mounted.unmount();
  });

  it("releases quick create lock when switching environments and ignores late old settlement", async () => {
    mocks.peerHostsState = {
      directEnvironments: [
        { environmentId: "env-1" as EnvironmentId, label: "Mac mini" },
        { environmentId: "env-2" as EnvironmentId, label: "MacBook Air" },
      ],
      reconnectingDirectEnvironments: [],
      peerHosts: [],
      peerListsLoading: false,
    };
    mocks.snapshotResult = AsyncResult.success(
      sampleSnapshot({ tasks: [sampleTask({ id: 101, title: "Existing", status: "todo" })] }),
    );
    let resolveFirst!: (value: unknown) => void;
    let resolveSecond!: (value: unknown) => void;
    mocks.runAtomCommand
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecond = resolve;
          }),
      );

    const mounted = renderWithRegistry(() => (
      <TaskboardScreen route={{ key: "board", name: "Taskboard", params: undefined } as never} />
    ));
    await mounted.render();

    const openModal = async () => {
      await act(async () => {
        mounted.host
          .querySelector<HTMLButtonElement>('[data-testid="taskboard-fab"] button')
          ?.click();
      });
    };

    await openModal();
    await act(async () => {
      setInputValue(
        mounted.host.querySelector<HTMLInputElement>(
          '[data-testid="taskboard-quick-entry-input"]',
        )!,
        "First env task",
      );
    });
    const firstSubmit = mounted.host.querySelector<HTMLButtonElement>(
      '[data-testid="taskboard-quick-entry-submit"] button',
    )!;
    await act(async () => {
      firstSubmit.click();
      firstSubmit.click();
    });
    expect(mocks.runAtomCommand).toHaveBeenCalledTimes(1);

    // Close modal and switch environments (TaskboardScreen calls creation.forget()).
    await act(async () => {
      const closeBtn = Array.from(
        mounted.host.querySelectorAll<HTMLButtonElement>('[data-testid="sheet-header"] button'),
      ).find((button) => button.textContent === "Close");
      closeBtn?.click();
    });
    await act(async () => {
      mounted.host
        .querySelector<HTMLButtonElement>('[data-testid="taskboard-env-pill-env-2"]')
        ?.click();
    });

    await openModal();
    await act(async () => {
      setInputValue(
        mounted.host.querySelector<HTMLInputElement>(
          '[data-testid="taskboard-quick-entry-input"]',
        )!,
        "Second env task",
      );
    });
    const secondSubmit = mounted.host.querySelector<HTMLButtonElement>(
      '[data-testid="taskboard-quick-entry-submit"] button',
    )!;
    expect(secondSubmit.disabled).toBe(false);

    // Rapid double-tap on the new environment must submit once (not stay deadlocked, not send twice).
    await act(async () => {
      secondSubmit.click();
      secondSubmit.click();
    });
    expect(mocks.runAtomCommand).toHaveBeenCalledTimes(2);
    expect(mocks.runAtomCommand).toHaveBeenLastCalledWith(
      expect.anything(),
      { label: "taskboard:create" },
      expect.objectContaining({
        environmentId: "env-2",
        input: expect.objectContaining({ title: "Second env task" }),
      }),
      expect.anything(),
    );

    // Late resolution of the old env-1 request must neither close env-2 modal nor release its lock.
    await act(async () => {
      resolveFirst(
        AsyncResult.success({
          task: sampleTask({ id: 999, title: "First env task", status: "todo" }),
        }),
      );
    });
    expect(
      mounted.host.querySelector('[data-testid="taskboard-quick-create-modal"]'),
    ).not.toBeNull();
    expect(
      mounted.host.querySelector<HTMLInputElement>('[data-testid="taskboard-quick-entry-input"]')
        ?.value,
    ).toBe("Second env task");
    await act(async () => {
      secondSubmit.click();
    });
    expect(mocks.runAtomCommand).toHaveBeenCalledTimes(2);

    await act(async () => {
      resolveSecond(
        AsyncResult.success({
          task: sampleTask({ id: 1000, title: "Second env task", status: "todo" }),
        }),
      );
    });
    expect(mounted.host.querySelector('[data-testid="taskboard-quick-create-modal"]')).toBeNull();

    await mounted.unmount();
  });
});

void Effect;
