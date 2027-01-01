// oxlint-disable t3code/no-mock-soup-in-tests -- React Native primitives and navigation have no jsdom counterpart.
import { RegistryContext } from "@effect/atom-react";
import type {
  HomeFinishedEntry,
  HomeOverview,
  HomeRunningEntry,
} from "@t3tools/client-runtime/home-overview";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { RoomId } from "@t3tools/contracts/room";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { act, createElement, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import {
  beginThreadSelectionDelete,
  enterThreadSelection,
  exitThreadSelection,
} from "@t3tools/client-runtime/state/thread-selection";
import { NativeWorkspaceTabActivityContext } from "../../../native/v5-workspace-context";
import { FabScrollContext, FabSuppressionContext } from "../FabScrollContext";
import { PhoneSheet } from "../../../components/phone/PhoneSheet";
import { useThreadListSelection } from "../../threads/ThreadListSelectionBar";
import { AndroidWorkspaceNavigation } from "../../layout/workspace/AndroidWorkspaceNavigation.android";
import { usePendingWorkspaceSelection } from "../../layout/workspace/useAndroidWorkspaceTabSelection";
import { makeThreadShellFixture } from "../../../test-fixtures";

const mocks = vi.hoisted(() => ({
  reply: vi.fn(),
  ask: vi.fn(),
  query: "",
  setQuery: vi.fn<(next: string) => void>(),
  originValue: "user" as "user" | "agent" | "all",
  originChange: vi.fn(),
  envChange: vi.fn(),
  projectChange: vi.fn(),
  selectedEnvironmentId: null as EnvironmentId | null,
  selectedProjectKey: null as string | null,
  showRoomSeats: false,
  rememberQuery: vi.fn(),
  openThread: vi.fn(),
  startNewTask: vi.fn(),
  taskboardCount: 0,
  onFabScroll: vi.fn(),
  reduceMotion: true,
  fabSuppressions: 0,
  lastScrollViewProps: null as null | {
    onScroll?: (event: { nativeEvent: { contentOffset: { y: number } } }) => void;
    onScrollBeginDrag?: () => void;
    onScrollEndDrag?: () => void;
  },
  overview: null as unknown as HomeOverview,
  backHandlers: new Set<() => boolean>(),
  keyboard: false,
  hidden: [] as string[],
  rootRoutes: [{ name: "Home" }] as { name: string; params?: object }[],
  reset: vi.fn(),
  select: vi.fn(),
  projects: [] as ReadonlyArray<{ environmentId: EnvironmentId; id: string; title: string }>,
  lastQuickTask: null as null | {
    open: boolean;
    task: { flowKey: string; draftId: string | null } | null;
    onClose: () => void;
    onSent: (
      task: { flowKey: string; draftId: string | null },
      message: { environmentId: EnvironmentId; threadId: ThreadId },
    ) => void;
  },
  quickTaskSeq: 0,
}));

vi.mock("react-native", () => ({
  StyleSheet: { absoluteFill: {}, create: (styles: unknown) => styles },
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  Keyboard: {
    dismiss: () => {
      mocks.keyboard = false;
    },
    isVisible: () => mocks.keyboard,
  },
  BackHandler: {
    addEventListener: (_event: string, handler: () => boolean) => {
      mocks.backHandlers.add(handler);
      return { remove: () => mocks.backHandlers.delete(handler) };
    },
  },
  processColor: () => 0,
  useWindowDimensions: () => ({ width: 400, height: 800 }),
  Platform: { OS: "android", Version: "15" },
  Pressable: (props: {
    accessibilityLabel?: string;
    accessibilityRole?: string;
    disabled?: boolean;
    onPress?: () => void;
    children?: ReactNode;
  }) =>
    createElement(
      "button",
      {
        type: "button",
        role: props.accessibilityRole,
        "aria-label": props.accessibilityLabel,
        disabled: Boolean(props.disabled),
        onClick: props.disabled ? undefined : props.onPress,
      },
      props.children,
    ),
  ScrollView: (props: {
    children?: ReactNode;
    onScroll?: (event: { nativeEvent: { contentOffset: { y: number } } }) => void;
    onScrollBeginDrag?: () => void;
    onScrollEndDrag?: () => void;
  }) => {
    mocks.lastScrollViewProps = {
      onScroll: props.onScroll,
      onScrollBeginDrag: props.onScrollBeginDrag,
      onScrollEndDrag: props.onScrollEndDrag,
    };
    return createElement("div", null, props.children);
  },
  Text: (props: { children?: ReactNode }) => createElement("span", null, props.children),
  TextInput: (props: {
    accessibilityLabel?: string;
    placeholder?: string;
    value?: string;
    autoFocus?: boolean;
    onChangeText?: (value: string) => void;
    onSubmitEditing?: () => void;
  }) =>
    createElement("input", {
      "aria-label": props.accessibilityLabel,
      placeholder: props.placeholder,
      "data-autofocus": props.autoFocus ? "true" : "false",
      value: props.value ?? "",
      onChange: (event: { target: { value: string } }) => props.onChangeText?.(event.target.value),
    }),
  View: (props: {
    testID?: string;
    accessibilityLabel?: string;
    accessibilityRole?: string;
    children?: ReactNode;
  }) =>
    createElement(
      "div",
      {
        "aria-label": props.accessibilityLabel,
        role: props.accessibilityRole,
        "data-testid": props.testID,
      },
      props.children,
    ),
}));

vi.mock("react-native-reanimated", () => {
  const AnimatedView = (props: { children?: ReactNode; accessibilityLabel?: string }) =>
    createElement(
      props.accessibilityLabel ? "section" : "div",
      { "aria-label": props.accessibilityLabel },
      props.children,
    );
  return {
    LayoutAnimationConfig: (props: { children?: ReactNode }) =>
      createElement("div", null, props.children),
    default: {
      View: AnimatedView,
      createAnimatedComponent: <T,>(component: T) => component,
    },
    runOnJS: (fn: unknown) => fn,
    interpolate: (value: number) => value,
    useAnimatedProps: (fn: () => Record<string, unknown>) => fn(),
    useAnimatedStyle: (fn: () => Record<string, unknown>) => fn(),
    useSharedValue: <T,>(initial: T) => ({ get: () => initial, set: () => {} }),
    withSequence: (...values: unknown[]) => values.at(-1),
    withSpring: <T,>(value: T) => value,
    withTiming: <T,>(value: T) => value,
  };
});

vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));

vi.mock("react-native-svg", () => ({
  default: (props: { children?: ReactNode }) => createElement("svg", null, props.children),
  Path: () => null,
}));

vi.mock("@react-navigation/native", () => ({
  CommonActions: {
    reset: (payload: object) => ({ type: "RESET", payload }),
    replaceParams: (params: object) => ({ type: "REPLACE_PARAMS", payload: { params } }),
  },
  useIsFocused: () => true,
  useRoute: () => mocks.rootRoutes[0],
  useNavigation: () => ({
    dispatch: (action: { type: string; payload: { params: object } }) => {
      if (action.type === "RESET") mocks.reset(action);
      else if (action.type === "REPLACE_PARAMS")
        mocks.rootRoutes[0]!.params = action.payload.params;
    },
  }),
}));

vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  const sourceGT = await gt.getGT();
  return { ...gt, useGT: () => sourceGT, useMessages: () => gt.mSource };
});

vi.mock("../../../lib/appState", () => ({ useReduceMotionEnabled: () => mocks.reduceMotion }));
vi.mock("../../../components/ui/Pane", () => ({ usePaneRole: () => "screen" }));
vi.mock("expo", () => ({
  requireNativeView:
    () =>
    (props: {
      tabs: string[];
      onTabSelected: (event: { nativeEvent: { tab: string } }) => void;
    }) => (
      <nav>
        {props.tabs.map((tab) => (
          <button key={tab} onClick={() => props.onTabSelected({ nativeEvent: { tab } })}>
            {tab}
          </button>
        ))}
      </nav>
    ),
}));
vi.mock("../../../lib/rootNavigation", () => ({
  rootNavigationRef: {
    getRootState: () => ({
      key: "root",
      routes: mocks.rootRoutes,
      index: mocks.rootRoutes.length - 1,
    }),
  },
}));
vi.mock("../../../components/ui/useToolbarLayout", () => ({ useToolbarLayout: () => ({}) }));
vi.mock("../../../state/workspace", () => ({
  useWorkspaceConnectionState: () => ({ hasConnections: true }),
}));
vi.mock("../../layout/workspace/android-workspace-navigation-colors", () => ({
  androidWorkspaceNavigationColors: () => ({}),
}));
vi.mock("../../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeVariables: {} }),
}));
vi.mock("../../keyboard/useSoftKeyboardShowing", () => ({ useSoftKeyboardShowing: () => false }));
vi.mock("../../layout/workspace/AndroidWorkspaceTabsProvider", () => ({
  useAndroidWorkspaceRoot: () => ({ key: "root" }),
}));
vi.mock("../../layout/workspace/navigation-tabs", () => ({
  useNavigationTabOrder: () => ["threads", "usage"],
  useHiddenNavigationTabs: () => mocks.hidden,
}));
vi.mock("../../../components/phone/motion", () => ({
  landFrom: () => undefined,
  putAway: undefined,
  usePhoneMotion: () => ({ reduceMotion: false }),
  REFLOW: undefined,
  RESIZE: undefined,
  slideIn: () => undefined,
  useEntering: () => undefined,
}));
vi.mock("../../../components/phone/phoneTheme", () => ({
  DISMISS_SPRING: {},
  FAST_SPRING: {},
  MORPH_SPRING: {},
  ROW_GAP: 2,
  rowCorners: () => ({}),
  tapHaptic: () => {},
  usePhoneColors: () => ({
    accent: "#111",
    card: "#222",
    onAccent: "#fff",
    onPrimary: "#fff",
    onTertiary: "#fff",
    primary: "#00f",
    raised: "#333",
    surface: "#000",
    tertiary: "#444",
    text: "#fff",
    textMuted: "#aaa",
  }),
}));
vi.mock("../../../components/phone/PhoneText", () => ({
  PhoneText: (props: { children?: ReactNode }) => createElement("span", null, props.children),
}));
vi.mock("../../../components/phone/PressMorph", () => ({
  PressMorph: (props: {
    accessibilityLabel?: string;
    disabled?: boolean;
    onPress?: () => void;
    children?: ReactNode;
  }) =>
    createElement(
      "button",
      {
        type: "button",
        "aria-label": props.accessibilityLabel,
        disabled: Boolean(props.disabled),
        onClick: props.disabled ? undefined : props.onPress,
      },
      props.children,
    ),
}));
vi.mock("../../../components/phone/PhoneIconButton", () => ({
  PhoneIconButton: (props: {
    accessibilityLabel?: string;
    disabled?: boolean;
    onPress?: () => void;
  }) =>
    createElement("button", {
      type: "button",
      "aria-label": props.accessibilityLabel,
      disabled: Boolean(props.disabled),
      onClick: props.disabled ? undefined : props.onPress,
    }),
}));
vi.mock("../../../components/phone/RoomMark", () => ({
  RoomMark: () => createElement("span", { "data-testid": "room-mark" }),
  usePeopleLabel: () => (count: number) => `${count} people`,
  useRoomLabel: () => (count: number) => `Room, ${count} people`,
}));
vi.mock("../../../components/phone/WorkspaceIcon", () => ({
  WorkspaceIcon: () => null,
}));
vi.mock("../../../components/phone/PhoneChip", () => ({
  PhoneChip: (props: {
    label: string;
    accessibilityLabel?: string;
    selected?: boolean;
    onPress?: () => void;
  }) =>
    createElement(
      "button",
      {
        type: "button",
        "aria-label": props.accessibilityLabel ?? props.label,
        "aria-pressed": Boolean(props.selected),
        onClick: props.onPress,
      },
      props.label,
    ),
}));
vi.mock("react-native-keyboard-controller", () => ({
  useReanimatedKeyboardAnimation: () => ({ height: { get: () => 0 } }),
}));
vi.mock("react-native-gesture-handler", () => {
  const pan = {
    enabled: () => pan,
    activeOffsetY: () => pan,
    failOffsetX: () => pan,
    onUpdate: () => pan,
    onEnd: () => pan,
    onFinalize: () => pan,
  };
  return {
    Gesture: { Pan: () => pan },
    GestureDetector: ({ children }: { children: ReactNode }) => children,
  };
});
vi.mock("../../../components/phone/SheetAction", () => ({
  SheetTitle: (props: { children?: ReactNode }) => createElement("h2", null, props.children),
}));
vi.mock("../../../components/phone/SheetList", () => ({
  SheetScroll: (props: { children?: ReactNode }) => createElement("div", null, props.children),
  SheetList: (props: {
    rows: ReadonlyArray<{ key: string; title: string; selected?: boolean; onPress: () => void }>;
  }) =>
    createElement(
      "div",
      null,
      props.rows.map((row) =>
        createElement(
          "button",
          {
            key: row.key,
            type: "button",
            "aria-pressed": row.selected,
            onClick: row.onPress,
          },
          row.title,
        ),
      ),
    ),
}));
vi.mock("../../../components/ProjectFavicon", () => ({ ProjectFavicon: () => null }));
vi.mock("./AskCard", () => ({
  AskCard: (props: unknown) => {
    mocks.ask(props);
    return null;
  },
  entryName: () => "Entry",
  useWaitingLine: (name: string) => name,
  useWaitingQuestion: () => "Question",
}));
vi.mock("../../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../../components/ui/Menu", () => ({
  Menu: (props: { children?: ReactNode }) => createElement("div", null, props.children),
}));
vi.mock("../../../components/ui/useAndroidControlSizing", () => ({
  useAndroidControlSizing: () => ({ scale: 1, mediumIconSize: 16 }),
}));
vi.mock("../../layout/useAndroidPhone", () => ({
  useAndroidPhone: () => true,
  usePhoneScreen: () => true,
}));
vi.mock("../WorkspaceConnectionTitle", () => ({
  WorkspaceConnectionTitle: (props: { brand: ReactNode }) =>
    createElement("div", null, props.brand),
}));
vi.mock("../../layout/workspace/WorkspaceTabsContext", async () => {
  const { createContext } = await import("react");
  const workspace = { state: { selectedTab: "threads" }, dispatch: mocks.select };
  return {
    WorkspaceTabsContext: createContext(null),
    useWorkspaceTabs: () => workspace,
    useWorkspaceTabControls: () => workspace,
  };
});
vi.mock("../../layout/adaptive-workspace-context", () => ({
  useAdaptiveWorkspaceLayout: () => ({
    layout: { usesSplitView: false },
    setPrimarySidebarSearchQuery: mocks.setQuery,
  }),
  useWorkspacePaneState: () => ({ primarySidebarSearchQuery: mocks.query }),
}));
vi.mock("../../layout/workspace/useSelectWorkspaceDetail", () => ({
  useSelectWorkspaceDetail: () => vi.fn(),
}));
vi.mock("../../app-store/reviewPrompt", () => ({
  reviewPrompt: { threadListShown: () => undefined },
}));
vi.mock("../../keyboard/hardwareKeyboardCommands", () => ({
  useHardwareKeyboardCommand: () => {},
}));
vi.mock("../../settings/settings-navigation", () => ({
  openSettings: vi.fn(),
  pushSettingsPage: vi.fn(),
}));
vi.mock("../../../state/taskboard", () => ({
  useDefaultTaskboardEnvironmentId: () => ENV,
  useActiveTaskboardCount: () => mocks.taskboardCount,
}));
vi.mock("../../../lib/clock", () => ({ useNowMinuteMs: () => NOW_MS }));
vi.mock("../../../state/entities", () => ({ useThreadShells: () => [] }));
vi.mock("../../../state/query", () => ({ formatEnvironmentQueryError: vi.fn() }));
vi.mock("../../../components/phone/OfflineBar", () => ({}));
vi.mock("../../../components/ui/AppActivityIndicator", () => ({}));
vi.mock("../../../components/ui/EmptyState", () => ({ EmptyState: () => null }));
vi.mock("../../../components/ui/Notice", () => ({}));
vi.mock("../../../components/ui/RefreshControl", () => ({ RefreshControl: () => null }));
vi.mock("../../../components/ui/Toast", () => ({}));
vi.mock("../../taskboard/TaskboardDetailModal", () => ({}));
vi.mock("../../taskboard/useCreateTask", () => ({ useCreateTask: () => ({}) }));
vi.mock("../../taskboard/useTaskThreads", () => ({ useTaskThreads: () => ({}) }));
vi.mock("../../taskboard/phone/NewTaskSheet", () => ({ NewTaskSheet: () => null }));
vi.mock("../../taskboard/phone/TaskSections", () => ({}));
vi.mock("../../taskboard/phone/useTaskPlace", () => ({ useTaskPlace: () => () => "" }));
vi.mock("../../taskboard/phone/useMarkDone", () => ({ useMarkDone: () => ({}) }));
vi.mock("../../taskboard/phone/useTaskboards", () => ({
  useTaskboards: () => ({ boards: [], reached: [], strip: [], environmentId: null }),
  useBoardSnapshot: () => null,
}));
vi.mock("expo-haptics", () => ({}));
vi.mock("../../../components/ui/AppText", () => ({}));
vi.mock("../../../components/ui/Dialog", () => ({}));
vi.mock("../../../components/ui/GlassSurface", () => ({}));
vi.mock("../../../components/ui/useControlTheme", () => ({}));
vi.mock("../../../state/thread-row-permissions", () => ({}));
vi.mock("../../threads/CustomSnoozeSheet", () => ({}));
vi.mock("../../threads/use-thread-list-shelf-preferences", () => ({
  useThreadListShelfPreferences: () => ({
    showRoomSeats: mocks.showRoomSeats,
    toggleShowRoomSeats: vi.fn(),
  }),
}));
vi.mock("../home-route-visibility", () => ({
  useHomeRouteVisible: () => true,
  useAtomValueWhileVisible: () => [],
}));
vi.mock("../RecentSearchList", () => ({ RecentSearchList: () => null }));
vi.mock("../ThreadUndoNotice", () => ({ ThreadUndoNotice: () => null }));
vi.mock("../useThreadSearchHistory", () => ({
  useRememberThreadSearch: () => mocks.rememberQuery,
}));
vi.mock("../useHomeListSource", () => ({
  useHomeListSource: () => {
    const [selection, onSelectionChange] = useState(exitThreadSelection);
    return {
      list: {
        selectedEnvironmentId: mocks.selectedEnvironmentId,
        selectedProjectKey: mocks.selectedProjectKey,
        environments: [
          { environmentId: ENV, label: "Mac" },
          { environmentId: ENV_2, label: "Mini" },
        ],
        projects: mocks.projects,
        pendingTasks: [],
        catalogState: { hasConnections: true },
        selection,
        onSelectionChange,
        originFilter: {
          value: mocks.originValue,
          defaultValue: "user",
          change: mocks.originChange,
        },
        onEnvironmentChange: mocks.envChange,
        onProjectChange: mocks.projectChange,
        openThread: mocks.openThread,
        openPendingTask: vi.fn(),
        startNewTask: mocks.startNewTask,
        addConnection: vi.fn(),
      },
      filter: {
        items: [
          {
            id: "origin-agent",
            title: "Started by agents",
            selected: mocks.originValue === "agent",
            onPress: () => mocks.originChange("agent"),
          },
          {
            id: "room-seats",
            title: "Show room member threads",
            selected: mocks.showRoomSeats,
            onPress: vi.fn(),
          },
        ],
      },
    };
  },
}));
vi.mock("../../../lib/uuid", () => ({ uuidv4: () => "u1" }));
vi.mock("./homeRequests", () => ({ showHomeReply: () => {} }));
vi.mock("./useHomeOverview", () => ({
  useHomeOverview: () => ({
    overview: mocks.overview,
    rooms: [],
    environments: [
      { environmentId: ENV, link: "live" },
      { environmentId: ENV_2, link: "live" },
    ],
    nowMs: NOW_MS,
  }),
}));
vi.mock("./useHomeRequests", () => ({
  useHomeRequests: () => ({
    requests: new Map(mocks.overview.waiting.map((entry) => [entry.key, { request: null }])),
    states: new Map(),
    nods: new Map(),
    say: vi.fn(),
  }),
}));
vi.mock("./useHomeResults", () => ({
  useHomeResults: () => ({ leaving: new Set(), markSeen: vi.fn() }),
}));
vi.mock("../../../state/threads", () => ({
  useThreadListOnScreen: () => {},
  environmentThreadShells: { threadShellsAtom: {}, threadShellAtom: () => null },
}));
vi.mock("../../../state/workspaces", () => ({
  workspacesAtom: {},
  roomWorkspaceKey: () => "proj",
  threadWorkspaceKey: () => "proj",
}));
vi.mock("../../../state/use-workspace-names", () => ({
  useWorkspaceNames: () => ({ titleOf: () => "t3code", machineOf: () => "Mac" }),
}));
vi.mock("../../../state/use-composer-drafts", () => ({ getComposerDraftSnapshot: () => ({}) }));
vi.mock("../../../state/preferences", () => ({ mobilePreferencesAtom: {} }));
vi.mock("../../layout/workspace/useSelectWorkspaceTab", () => ({
  useSelectWorkspaceTab: () => vi.fn(),
}));
vi.mock("./EnvironmentPager", () => ({
  EnvironmentPager: (props: { children?: ReactNode }) => createElement("div", null, props.children),
}));
vi.mock("./ChatsPage", () => ({
  ChatsPage: ({
    list,
  }: {
    list: Pick<Parameters<typeof useThreadListSelection>[0], "selection" | "onSelectionChange">;
  }) => {
    const { selectionMode } = useThreadListSelection({
      ...list,
      active: true,
      visibleThreads: [],
      now: "",
      rowPermissionsByEnvironmentId: new Map(),
      resolvedSnoozePresets: new Map(),
      queuedThreadKeys: new Set(),
      listEnvironments: {
        settlementEnvironmentIds: new Set(),
        snoozeEnvironmentIds: new Set(),
        pinningEnvironmentIds: new Set(),
        titleRegenerationEnvironmentIds: new Set(),
        snoozePresetsByEnvironmentId: new Map(),
      },
      actions: {
        settleThreads: vi.fn(),
        unsettleThreads: vi.fn(),
        snoozeThreads: vi.fn(),
        unsnoozeThreads: vi.fn(),
        pinThreads: vi.fn(),
        unpinThreads: vi.fn(),
        regenerateThreadTitles: vi.fn(),
        markThreadsUnread: vi.fn(),
        archiveThreads: vi.fn(),
        confirmDeleteThreads: vi.fn(),
      },
    });
    return (
      <div data-testid="chats-page">
        <button onClick={() => list.onSelectionChange(enterThreadSelection())}>Select</button>
        {selectionMode && (
          <button
            onClick={() => list.onSelectionChange(beginThreadSelectionDelete(list.selection))}
          >
            Delete
          </button>
        )}
      </div>
    );
  },
}));
vi.mock("./QuickTaskSheet", () => ({
  QuickTaskSheet: (props: NonNullable<typeof mocks.lastQuickTask>) => {
    mocks.lastQuickTask = props;
    return (
      <PhoneSheet open={props.open} label="Quick task" onClose={props.onClose}>
        <div data-testid="quick-task-sheet">{props.task?.flowKey ?? ""}</div>
      </PhoneSheet>
    );
  },
}));
vi.mock("./ThreadProgress", () => ({ ThreadProgress: () => null }));
vi.mock("./ReplySheet", () => ({
  ReplySheet: (props: unknown) => {
    mocks.reply(props);
    return null;
  },
}));
vi.mock("../../../components/phone/FullTextSheet", () => ({ FullTextSheet: () => null }));
vi.mock("./quickTask", () => ({
  continueQuickTask: vi.fn((task: { flowKey: string; draftId: string | null }) => ({
    ...task,
    flowKey: `${task.flowKey}:continued`,
  })),
  openQuickTask: vi.fn(() => {
    mocks.quickTaskSeq += 1;
    return {
      flowKey: `quick-task:${mocks.quickTaskSeq}`,
      draftId: `draft-${mocks.quickTaskSeq}`,
    };
  }),
  openQuickTaskIn: vi.fn(),
}));
vi.mock("../../../lib/mobileTheme", () => ({
  themeColorWithAlpha: (color: string) => color,
}));
vi.mock("@effect/atom-react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@effect/atom-react")>();
  return {
    ...actual,
    useAtomValue: (atom: unknown) =>
      atom === phoneHomeCommandAtom || atom === phoneHomePageAtom
        ? actual.useAtomValue(atom as never)
        : { _tag: "Initial" },
  };
});

import { useChatRowFace } from "./chatRows";
import { NowPage } from "./NowPage";
import { PhoneHome } from "./PhoneHome";
import {
  dismissPhoneHomeSheet,
  phoneHomeCommandAtom,
  phoneHomePageAtom,
  requestPhoneHomeTab,
  startPhoneHomeNewTask,
} from "./phoneHomeNavigation";

const ENV = EnvironmentId.make("env-1");
const ENV_2 = EnvironmentId.make("env-2");
const NOW_MS = Date.parse("2026-12-28T01:00:00.000Z");

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let registry: AtomRegistry.AtomRegistry;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  registry = AtomRegistry.make();
  mocks.query = "";
  mocks.originValue = "user";
  mocks.selectedEnvironmentId = null;
  mocks.selectedProjectKey = null;
  mocks.showRoomSeats = false;
  mocks.backHandlers.clear();
  mocks.keyboard = false;
  mocks.hidden = [];
  mocks.rootRoutes = [{ name: "Home" }];
  mocks.reset.mockReset();
  mocks.select.mockReset();
  mocks.projects = [];
  mocks.taskboardCount = 0;
  mocks.reduceMotion = true;
  mocks.fabSuppressions = 0;
  mocks.lastScrollViewProps = null;
  mocks.lastQuickTask = null;
  mocks.quickTaskSeq = 0;
  mocks.onFabScroll.mockReset();
  mocks.startNewTask.mockReset();
  mocks.setQuery.mockReset();
  mocks.originChange.mockReset();
  mocks.envChange.mockReset();
  mocks.projectChange.mockReset();
  mocks.overview = {
    standing: "clear",
    restStanding: "clear",
    waiting: [],
    running: [],
    finished: [],
    unreachableEnvironmentIds: [],
    attentionEnvironmentIds: new Set(),
  };
});

afterEach(async () => {
  vi.useRealTimers();
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function suppressFab() {
  mocks.fabSuppressions++;
  return () => {
    mocks.fabSuppressions--;
  };
}

const render = (node: ReactNode) =>
  act(async () => {
    root.render(
      <RegistryContext value={registry}>
        <FabScrollContext value={mocks.onFabScroll}>
          <FabSuppressionContext value={suppressFab}>{node}</FabSuppressionContext>
        </FabScrollContext>
      </RegistryContext>,
    );
  });

const roomInfo = {
  environmentId: ENV,
  roomId: RoomId.make("room-1"),
  title: "Release Room",
  seatCount: 2,
};

function makeFinished(
  id: string,
  seatName: string,
  outcome: "completed" | "failed",
  finishedMs: number,
  replySummary: string,
): HomeFinishedEntry {
  return {
    key: `${ENV}:${id}`,
    environmentId: ENV,
    threadId: ThreadId.make(id),
    room: { ...roomInfo, seatName },
    outcome,
    finishedMs,
    thread: makeThreadShellFixture({
      environmentId: ENV,
      id: ThreadId.make(id),
      projectId: ProjectId.make("proj-1"),
      title: seatName,
      source: { replySummary, itemCount: 1 } as never,
    }),
  };
}

function makeRunning(id: string): HomeRunningEntry {
  return {
    key: `${ENV}:${id}`,
    environmentId: ENV,
    threadId: ThreadId.make(id),
    room: null,
    startedMs: NOW_MS - 10_000,
    thread: makeThreadShellFixture({
      environmentId: ENV,
      id: ThreadId.make(id),
      projectId: ProjectId.make("proj-1"),
      title: "Fix tests",
      source: { replySummary: null, itemCount: 2 } as never,
    }),
  };
}

it("surfaces an older failure in a multi-member room, marks the whole group read, and prevents All dealt with", async () => {
  const olderFailure = makeFinished(
    "seat-a",
    "Builder",
    "failed",
    NOW_MS - 60_000,
    "Old builder text",
  );
  const newerSuccess = makeFinished(
    "seat-b",
    "Reviewer",
    "completed",
    NOW_MS - 5_000,
    "Looks good",
  );
  const running = makeRunning("run-1");
  const onOpen = vi.fn();
  const onSeen = vi.fn();

  await render(
    <NowPage
      overview={{
        standing: "clear",
        restStanding: "clear",
        waiting: [],
        running: [running],
        // Newest first, just as projectHomeOverview sorts it.
        finished: [newerSuccess, olderFailure],
        unreachableEnvironmentIds: [],
        attentionEnvironmentIds: new Set(),
      }}
      requests={
        {
          requests: new Map(),
          states: new Map(),
          nods: new Map([[running.key, NOW_MS - 2_000]]),
        } as never
      }
      leaving={new Set()}
      unsent={[]}
      environmentId={null}
      machineName={() => "Mac"}
      machineLink={() => "live"}
      machineCount={1}
      names={{ titleOf: () => "t3code", machineOf: () => "Mac" } as never}
      workspaceOf={() => "proj-1"}
      nowMs={NOW_MS}
      arrival={null}
      celebration={0}
      launchedKey={null}
      paddingBottom={0}
      scrollerRef={{ current: null }}
      onOpen={onOpen}
      onOpenUnsent={vi.fn()}
      onOpenEnvironments={vi.fn()}
      onOpenThread={vi.fn()}
      onSeen={onSeen}
      onReply={vi.fn()}
      onShowText={vi.fn()}
    />,
  );

  const text = container.textContent ?? "";
  expect(text).not.toContain("All dealt with");
  expect(text).toContain("1 failed");
  expect(text).toContain("1 failed · 2 results");
  expect(text).toContain("Builder: Stopped with an error");
  expect(text).not.toContain("You just said yes, it is on it");
  expect(text).toContain("Got your answer, continuing");

  const markAllBtn = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Mark all 2 results in Release Room as read"]',
  )!;
  expect(markAllBtn).not.toBeNull();
  expect(markAllBtn.textContent).toBe("Mark all read");

  await act(async () => markAllBtn.click());
  expect(onSeen).toHaveBeenCalledTimes(1);
  expect(onSeen).toHaveBeenCalledWith([newerSuccess, olderFailure]);

  const rowBtn = Array.from(container.querySelectorAll("button")).find((button) =>
    button.textContent?.includes("Builder: Stopped with an error"),
  )!;
  await act(async () => rowBtn.click());
  expect(onOpen).toHaveBeenCalledWith(olderFailure);
  expect(onSeen).toHaveBeenLastCalledWith([newerSuccess, olderFailure], { quiet: true });
});

it("keeps failed and limited statuses ahead of an older reply summary in chat rows", async () => {
  function Probe(props: {
    readonly thread: ReturnType<typeof makeThreadShellFixture>;
    readonly statusLabel: string | null;
  }) {
    const face = useChatRowFace();
    return (
      <face.Content
        thread={props.thread}
        statusLabel={props.statusLabel}
        timeLabel=""
        snoozeWakeLabel={null}
        roomTitle={null}
        place={undefined}
        unread={false}
        dimmed={false}
        checkbox={null}
        searchExcerpt={null}
        indicators={null}
      />
    );
  }

  const failedThread = makeThreadShellFixture({
    environmentId: ENV,
    id: ThreadId.make("t-failed"),
    title: "Failed thread",
    runtime: { status: "failed", lastErrorClass: "runtime_error" } as never,
    source: { replySummary: "Old answer", itemCount: 1 } as never,
  });
  await render(<Probe thread={failedThread} statusLabel="Failed" />);
  expect(container.textContent).toContain("Failed · Old answer");
  expect((container.textContent ?? "").match(/Failed/g)?.length).toBe(2); // title + single status

  const limitedThread = makeThreadShellFixture({
    environmentId: ENV,
    id: ThreadId.make("t-limited"),
    title: "Quota thread",
    runtime: { status: "failed", lastErrorClass: "usage_limit" } as never,
    source: { replySummary: "Old answer", itemCount: 1 } as never,
  });
  await render(<Probe thread={limitedThread} statusLabel="Limited" />);
  expect(container.textContent).toContain("Limited · Old answer");
  expect((container.textContent ?? "").match(/Limited/g)?.length).toBe(1);

  const readyThread = makeThreadShellFixture({
    environmentId: ENV,
    id: ThreadId.make("t-ready"),
    title: "Ready thread",
    runtime: { status: "completed" } as never,
    source: { replySummary: "Done answer", itemCount: 1 } as never,
  });
  await render(<Probe thread={readyThread} statusLabel="Done" />);
  expect(container.textContent).toContain("Done answer");
  expect(container.textContent).not.toContain("Done · Done answer");
});

it("keeps failed status visible alongside a search excerpt in chat rows", async () => {
  function Probe(props: {
    readonly thread: ReturnType<typeof makeThreadShellFixture>;
    readonly statusLabel: string | null;
    readonly searchExcerpt: ReactNode;
  }) {
    const face = useChatRowFace();
    return (
      <face.Content
        thread={props.thread}
        statusLabel={props.statusLabel}
        timeLabel="2m"
        snoozeWakeLabel={null}
        roomTitle={null}
        place={undefined}
        unread={false}
        dimmed={false}
        checkbox={null}
        searchExcerpt={props.searchExcerpt}
        indicators={null}
      />
    );
  }

  const failedThread = makeThreadShellFixture({
    environmentId: ENV,
    id: ThreadId.make("t-failed-search"),
    title: "Build pipeline",
    runtime: { status: "failed", lastErrorClass: "runtime_error" } as never,
    source: { replySummary: "Old answer", itemCount: 1 } as never,
  });
  await render(
    <Probe thread={failedThread} statusLabel="Failed" searchExcerpt={<span>matched line</span>} />,
  );
  expect(container.textContent).toContain("matched line");
  expect(container.textContent).toContain("Failed");
});

it("shows unread room failures on the running or waiting room row when results are collapsed", async () => {
  const olderFailure = makeFinished("seat-fail", "Builder", "failed", NOW_MS - 60_000, "Crashed");
  const runningSeat: HomeRunningEntry = {
    key: `${ENV}:seat-run`,
    environmentId: ENV,
    threadId: ThreadId.make("seat-run"),
    room: { ...roomInfo, seatName: "Tester" },
    startedMs: NOW_MS - 10_000,
    thread: makeThreadShellFixture({
      environmentId: ENV,
      id: ThreadId.make("seat-run"),
      projectId: ProjectId.make("proj-1"),
      title: "Tester",
      source: { replySummary: null, itemCount: 2 } as never,
    }),
  };

  await render(
    <NowPage
      overview={{
        standing: "clear",
        restStanding: "clear",
        waiting: [],
        running: [runningSeat],
        finished: [olderFailure],
        unreachableEnvironmentIds: [],
        attentionEnvironmentIds: new Set(),
      }}
      requests={{ requests: new Map(), states: new Map(), nods: new Map() } as never}
      leaving={new Set()}
      unsent={[]}
      environmentId={null}
      machineName={() => "Mac"}
      machineLink={() => "live"}
      machineCount={1}
      names={{ titleOf: () => "t3code", machineOf: () => "Mac" } as never}
      workspaceOf={() => "proj-1"}
      nowMs={NOW_MS}
      arrival={null}
      celebration={0}
      launchedKey={null}
      paddingBottom={0}
      scrollerRef={{ current: null }}
      onOpen={vi.fn()}
      onOpenUnsent={vi.fn()}
      onOpenEnvironments={vi.fn()}
      onOpenThread={vi.fn()}
      onSeen={vi.fn()}
      onReply={vi.fn()}
      onShowText={vi.fn()}
    />,
  );
  const text = container.textContent ?? "";
  expect(text).toContain("Release Room");
  expect(text).toContain("1 failed");
  expect(text).not.toContain("All dealt with");
});

it("opens search from Now page, hides room-seats while query is non-empty, keeps query across filters, and returns to origin on close", async () => {
  mocks.setQuery.mockImplementation((next) => {
    mocks.query = next;
  });
  mocks.envChange.mockImplementation((next: EnvironmentId | null) => {
    mocks.selectedEnvironmentId = next;
  });
  mocks.originChange.mockImplementation((next: "user" | "agent" | "all") => {
    mocks.originValue = next;
  });
  mocks.showRoomSeats = true;
  await render(<PhoneHome />);
  const searchBtn = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Search chats"]',
  )!;
  expect(searchBtn).not.toBeNull();
  await act(async () => searchBtn.click());

  const input = container.querySelector<HTMLInputElement>('input[aria-label="Search chats"]')!;
  expect(input).not.toBeNull();
  expect(input.getAttribute("data-autofocus")).toBe("true");
  // Empty search still shows the room-seats chip.
  expect(container.textContent).toContain("Show room member threads");

  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(input, "alpha");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await render(<PhoneHome />);
  expect(input.value).toBe("alpha");
  // Non-empty search hides the ineffective permanent preference chip.
  expect(container.textContent).not.toContain("Show room member threads");

  const filterBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Filter"]')!;
  expect(filterBtn).not.toBeNull();
  await act(async () => filterBtn.click());

  const sheetText = container.querySelector('section[aria-label="Filter"]')?.textContent ?? "";
  expect(sheetText).not.toContain("Show room member threads");

  const agentFilterBtn = Array.from(
    container.querySelectorAll<HTMLButtonElement>('section[aria-label="Filter"] button'),
  ).find((button) => button.textContent === "Started by agents")!;
  await act(async () => agentFilterBtn.click());
  expect(mocks.originChange).toHaveBeenCalledWith("agent");
  expect(container.querySelector<HTMLInputElement>('input[aria-label="Search chats"]')!.value).toBe(
    "alpha",
  );

  const miniChip = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
    (button) => button.textContent === "Mini",
  )!;
  await act(async () => miniChip.click());
  await render(<PhoneHome />);
  expect(mocks.envChange).toHaveBeenCalledWith(ENV_2, { deferPersist: true });
  expect(container.querySelector<HTMLInputElement>('input[aria-label="Search chats"]')!.value).toBe(
    "alpha",
  );

  const closeSearchBtn = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Close search"]',
  )!;
  await act(async () => closeSearchBtn.click());
  expect(container.querySelector('input[aria-label="Search chats"]')).toBeNull();
  expect(mocks.query).toBe("");
  // Opened from Now -> returned to Now (ChatsPage unmounted).
  expect(container.querySelector('[data-testid="chats-page"]')).toBeNull();

  // Opened from Chats -> closing search stays on Chats.
  await act(async () => {
    requestPhoneHomeTab("chats", registry);
  });
  expect(container.querySelector('[data-testid="chats-page"]')).not.toBeNull();
  await act(async () =>
    container.querySelector<HTMLButtonElement>('button[aria-label="Search chats"]')!.click(),
  );
  await act(async () =>
    container.querySelector<HTMLButtonElement>('button[aria-label="Close search"]')!.click(),
  );
  expect(container.querySelector('[data-testid="chats-page"]')).not.toBeNull();
});

it("ignores a stale quick-task send callback after closing A and reopening B, and passes immediateExit on More -> Filter", async () => {
  mocks.projects = [{ environmentId: ENV, id: "proj-1", title: "t3code" }];
  await render(<PhoneHome />);

  // Open task A, capture A's real onSent callback, close A, reopen task B.
  await act(async () => {
    expect(startPhoneHomeNewTask(registry)).toBe(true);
  });
  const taskA = mocks.lastQuickTask!.task!;
  const onSentA = mocks.lastQuickTask!.onSent;
  expect(taskA.flowKey).toBe("quick-task:1");
  expect(taskA.draftId).toBe("draft-1");
  await act(async () => mocks.lastQuickTask!.onClose());
  await act(async () => {
    expect(startPhoneHomeNewTask(registry)).toBe(true);
  });
  const taskB = mocks.lastQuickTask!.task!;
  const onSentB = mocks.lastQuickTask!.onSent;
  expect(taskB.flowKey).toBe("quick-task:2");
  expect(taskB.draftId).toBe("draft-2");
  expect(container.querySelector('[data-testid="quick-task-sheet"]')?.textContent).toBe(
    "quick-task:2",
  );

  // Late callback captured from A must NOT close B.
  await act(async () => onSentA(taskA, { environmentId: ENV, threadId: ThreadId.make("t-a") }));
  expect(container.querySelector('[data-testid="quick-task-sheet"]')?.textContent).toBe(
    "quick-task:2",
  );

  // Current callback from B DOES close B.
  await act(async () => onSentB(taskB, { environmentId: ENV, threadId: ThreadId.make("t-b") }));
  expect(container.querySelector('[data-testid="quick-task-sheet"]')).toBeNull();

  // More -> Filter sets immediateExit on MoreSheet so scrims do not stack.
  await act(async () =>
    container.querySelector<HTMLButtonElement>('button[aria-label="More"]')!.click(),
  );
  const moreText = container.querySelector('section[aria-label="More"]')?.textContent ?? "";
  expect(moreText).toContain("PR");
  expect(moreText).toContain("Issue");
  expect(moreText).toContain("Project folders");
  expect(moreText).toContain("Filter");
  expect(moreText).toContain("Archive");
  expect(moreText).not.toContain("Usage");
  expect(moreText).not.toContain("Settings");

  const filterRow = Array.from(
    container.querySelectorAll<HTMLButtonElement>('section[aria-label="More"] button'),
  ).find((button) => button.textContent === "Filter")!;
  await act(async () => filterRow.click());
  expect(mocks.fabSuppressions).toBe(1);
  expect(container.querySelector('section[aria-label="More"]')).toBeNull();
  // While FilterSheet is open after switching from Now to Chats, PhoneHome yields hardware Back to the sheet.
  expect(mocks.backHandlers.size).toBe(1);
  expect(container.querySelector('section[aria-label="Filter"]')).not.toBeNull();
});

function pressBack() {
  return [...mocks.backHandlers].reverse().some((handler) => handler());
}

async function back() {
  await act(async () => {
    expect(pressBack()).toBe(true);
  });
}

function button(label: string) {
  return [...container.querySelectorAll("button")].find(
    (item) => item.getAttribute("aria-label") === label || item.textContent === label,
  );
}

const tap = (label: string) => act(async () => button(label)!.click());

it("closes the keyboard and search before leaving a reactivated taskboard", async () => {
  const pane = (active: boolean) =>
    render(
      <NativeWorkspaceTabActivityContext value={{ active, isActive: () => active }}>
        <PhoneHome />
      </NativeWorkspaceTabActivityContext>,
    );
  await pane(true);
  await tap("Taskboard");
  await tap("Search tasks");
  await pane(false);
  expect(pressBack()).toBe(false);
  await pane(true);
  mocks.keyboard = true;
  await back();
  expect(mocks.keyboard).toBe(false);
  expect(button("Close search")).toBeDefined();
  await back();
  expect(button("Close search")).toBeUndefined();
  expect(registry.get(phoneHomePageAtom)).toBe("tasks");
  await back();
  expect(registry.get(phoneHomePageAtom)).toBe("now");
});

it("keeps Back with chat selection after More closes and blocks it during deletion", async () => {
  requestPhoneHomeTab("chats", registry);
  await render(<PhoneHome />);
  await tap("Select");
  await tap("More");
  await back();
  expect(container.querySelector("section")).toBeNull();
  expect(button("Delete")).toBeDefined();
  await back();
  expect(button("Delete")).toBeUndefined();
  expect(registry.get(phoneHomePageAtom)).toBe("chats");
  await tap("Select");
  await tap("Delete");
  await back();
  expect(button("Delete")).toBeDefined();
  expect(registry.get(phoneHomePageAtom)).toBe("chats");
});

it("returns from folders opened through More to the board, then to the original Chats page", async () => {
  requestPhoneHomeTab("chats", registry);
  await render(<PhoneHome />);
  await tap("Taskboard");
  await tap("More");
  await tap("Project folders");
  expect(registry.get(phoneHomePageAtom)).toBe("folders");
  await back();
  expect(registry.get(phoneHomePageAtom)).toBe("tasks");
  await back();
  expect(registry.get(phoneHomePageAtom)).toBe("chats");
});

function Workspace() {
  usePendingWorkspaceSelection();
  return (
    <>
      <PhoneHome />
      <AndroidWorkspaceNavigation onNewThread={vi.fn()} />
    </>
  );
}

it("removes hidden Usage from the phone bar and restores it when enabled", async () => {
  mocks.hidden = ["usage"];
  await render(<Workspace />);
  expect([...container.querySelectorAll("nav button")].map((item) => item.textContent)).toEqual([
    "reminders",
    "threads",
    "settings",
  ]);
  mocks.hidden = [];
  await render(<Workspace />);
  await tap("usage");
  expect(mocks.select).toHaveBeenCalledWith({ type: "select", tab: "usage" });
  expect(mocks.reset).not.toHaveBeenCalled();
});

it("applies a guarded tab press only when its reset reaches Home", async () => {
  const settings = [
    { name: "Home", params: { retained: true } },
    { name: "Settings" },
    { name: "SettingsProvider" },
  ];
  mocks.rootRoutes = settings;
  await render(<Workspace />);
  await tap("threads");
  expect(mocks.reset).toHaveBeenCalledOnce();
  expect(mocks.select).not.toHaveBeenCalled();
  expect(registry.get(phoneHomeCommandAtom)).toBeNull();

  // Keep editing, then go back independently of the blocked reset.
  mocks.rootRoutes = settings.slice(0, 1);
  await render(<Workspace />);
  expect(mocks.select).not.toHaveBeenCalled();
  expect(registry.get(phoneHomePageAtom)).toBe("now");

  // Discard changes replays the exact reset.
  mocks.rootRoutes = settings;
  await render(<Workspace />);
  await tap("threads");
  mocks.rootRoutes = mocks.reset.mock.lastCall![0].payload.routes;
  await render(<Workspace />);
  expect(registry.get(phoneHomePageAtom)).toBe("chats");
  await render(<Workspace />);
  expect(mocks.select).toHaveBeenCalledExactlyOnceWith({ type: "select", tab: "threads" });
  expect(mocks.rootRoutes).toEqual([settings[0]]);
});

it("opens Taskboard from Reminders or Chats header, returns to origin on Back, and leaves directly via bottom tabs", async () => {
  mocks.taskboardCount = 3;
  await render(<PhoneHome />);
  expect(registry.get(phoneHomePageAtom)).toBe("now");

  // Open Taskboard from Reminders ("now"), then return via header Back.
  const taskboardBtn = () =>
    container.querySelector<HTMLButtonElement>('button[aria-label="Taskboard (3)"]')!;
  expect(taskboardBtn()).not.toBeNull();
  await act(async () => taskboardBtn().click());
  expect(container.querySelector('[data-testid="phone-taskboard"]')).not.toBeNull();
  expect(registry.get(phoneHomePageAtom)).toBe("tasks");
  await act(async () =>
    container.querySelector<HTMLButtonElement>('button[aria-label="Back"]')!.click(),
  );
  expect(container.querySelector('[data-testid="phone-taskboard"]')).toBeNull();
  expect(registry.get(phoneHomePageAtom)).toBe("now");

  // Switch to Chats, open Taskboard, return via hardware Back to Chats.
  await act(async () => requestPhoneHomeTab("chats", registry));
  expect(registry.get(phoneHomePageAtom)).toBe("chats");
  await act(async () => taskboardBtn().click());
  expect(container.querySelector('[data-testid="phone-taskboard"]')).not.toBeNull();
  expect(mocks.backHandlers.size).toBe(1);
  await act(async () => {
    expect(pressBack()).toBe(true);
  });
  expect(container.querySelector('[data-testid="phone-taskboard"]')).toBeNull();
  expect(registry.get(phoneHomePageAtom)).toBe("chats");

  // Leave Taskboard directly by tapping Reminders on the bottom bar.
  await act(async () => taskboardBtn().click());
  expect(container.querySelector('[data-testid="phone-taskboard"]')).not.toBeNull();
  await act(async () => requestPhoneHomeTab("now", registry));
  expect(container.querySelector('[data-testid="phone-taskboard"]')).toBeNull();
  expect(registry.get(phoneHomePageAtom)).toBe("now");

  // Without projects, the FAB falls back to the full composer.
  await act(async () => {
    expect(startPhoneHomeNewTask(registry)).toBe(true);
  });
  expect(mocks.startNewTask).toHaveBeenCalledTimes(1);
});

it("suppresses FAB while a sheet is open, yields hardware Back to sheets, closes sheets on tab commands, and guards tasks/folders FAB", async () => {
  mocks.projects = [{ environmentId: ENV, id: "proj-1", title: "t3code" }];
  mocks.taskboardCount = 2;
  await render(<PhoneHome />);
  expect(mocks.fabSuppressions > 0).toBe(false);

  vi.useFakeTimers();
  mocks.reduceMotion = false;
  // Open More sheet -> FAB is suppressed and hardware Back belongs to the sheet; switching tab closes it and restores FAB.
  await act(async () =>
    container.querySelector<HTMLButtonElement>('button[aria-label="More"]')!.click(),
  );
  expect(container.querySelector('section[aria-label="More"]')).not.toBeNull();
  expect(mocks.fabSuppressions > 0).toBe(true);
  expect(mocks.backHandlers.size).toBe(1);

  await act(async () => requestPhoneHomeTab("chats", registry));
  expect(container.querySelector('section[aria-label="More"]')).not.toBeNull();
  expect(mocks.fabSuppressions).toBe(1);
  await act(async () => {
    vi.advanceTimersByTime(240);
  });
  mocks.reduceMotion = true;
  vi.useRealTimers();
  expect(container.querySelector('section[aria-label="More"]')).toBeNull();
  expect(mocks.fabSuppressions > 0).toBe(false);
  expect(registry.get(phoneHomePageAtom)).toBe("chats");
  expect(mocks.backHandlers.size).toBe(1);

  // Leaving PhoneHome via dismissPhoneHomeSheet closes an open sheet.
  await act(async () => {
    expect(startPhoneHomeNewTask(registry)).toBe(true);
  });
  expect(container.querySelector('[data-testid="quick-task-sheet"]')).not.toBeNull();
  expect(mocks.fabSuppressions > 0).toBe(true);
  await act(async () => dismissPhoneHomeSheet(registry));
  expect(container.querySelector('[data-testid="quick-task-sheet"]')).toBeNull();
  expect(mocks.fabSuppressions > 0).toBe(false);

  // On tasks and folders, startPhoneHomeNewTask returns false so the shell routes straight to startNewTask.
  await act(async () =>
    container.querySelector<HTMLButtonElement>('button[aria-label="Taskboard (2)"]')!.click(),
  );
  expect(registry.get(phoneHomePageAtom)).toBe("tasks");
  await act(async () => {
    expect(startPhoneHomeNewTask(registry)).toBe(false);
  });
  expect(container.querySelector('[data-testid="quick-task-sheet"]')).toBeNull();
  expect(mocks.startNewTask).toHaveBeenCalledTimes(0);

  await act(async () =>
    container.querySelector<HTMLButtonElement>('button[aria-label="Back"]')!.click(),
  );
  await act(async () =>
    container.querySelector<HTMLButtonElement>('button[aria-label="More"]')!.click(),
  );
  const foldersBtn = Array.from(
    container.querySelectorAll<HTMLButtonElement>('section[aria-label="More"] button'),
  ).find((button) => button.textContent === "Project folders")!;
  await act(async () => foldersBtn.click());
  expect(registry.get(phoneHomePageAtom)).toBe("folders");
  await act(async () => {
    expect(startPhoneHomeNewTask(registry)).toBe(false);
  });
  expect(container.querySelector('[data-testid="quick-task-sheet"]')).toBeNull();
  expect(mocks.startNewTask).toHaveBeenCalledTimes(0);
});

it("applies a selectTab command emitted before PhoneHome mounts once without replaying on remount", async () => {
  requestPhoneHomeTab("chats", registry);
  await render(<PhoneHome />);
  expect(registry.get(phoneHomePageAtom)).toBe("chats");
  expect(container.querySelector('[data-testid="chats-page"]')).not.toBeNull();

  // Remounting without a new command starts cleanly on Now instead of replaying the old Chats command.
  vi.useRealTimers();
  await act(async () => root.unmount());
  root = createRoot(container);
  await render(<PhoneHome />);
  expect(registry.get(phoneHomePageAtom)).toBe("now");
  expect(container.querySelector('[data-testid="chats-page"]')).toBeNull();
});

it("forwards NowPage scroll events to both held-while-touched and FAB scroll handlers", async () => {
  vi.useFakeTimers();
  try {
    const running = makeRunning("run-scroll");
    const renderNow = (overview: HomeOverview) =>
      render(
        <NowPage
          overview={overview}
          requests={{ requests: new Map(), states: new Map(), nods: new Map() } as never}
          leaving={new Set()}
          unsent={[]}
          environmentId={null}
          machineName={() => "long-host-name-开发环境.example.test"}
          machineLink={() => "live"}
          machineCount={1}
          names={{ titleOf: () => "t3code", machineOf: () => "Mac" } as never}
          workspaceOf={() => "proj-1"}
          nowMs={NOW_MS}
          arrival={null}
          celebration={0}
          launchedKey={null}
          paddingBottom={0}
          scrollerRef={{ current: null }}
          onOpen={vi.fn()}
          onOpenUnsent={vi.fn()}
          onOpenEnvironments={vi.fn()}
          onOpenThread={vi.fn()}
          onSeen={vi.fn()}
          onReply={vi.fn()}
          onShowText={vi.fn()}
        />,
      );

    await renderNow({
      standing: "unreachable",
      restStanding: "unreachable",
      waiting: [],
      running: [],
      finished: [],
      unreachableEnvironmentIds: [ENV],
      attentionEnvironmentIds: new Set(),
    });
    const hero = container.querySelector('button[aria-label^="Not connected."]')!;
    expect(hero.getAttribute("aria-label")).toContain("long-host-name-开发环境.example.test");
    expect([...hero.querySelectorAll("span")].map((span) => span.textContent)).toEqual(
      expect.arrayContaining(["Not connected", "long-host-name-开发环境.example.test"]),
    );

    await renderNow({
      standing: "clear",
      restStanding: "clear",
      waiting: [],
      running: [running],
      finished: [],
      unreachableEnvironmentIds: [],
      attentionEnvironmentIds: new Set(),
    });
    expect(container.textContent).toContain("Fix tests");

    const scrollEvent = { nativeEvent: { contentOffset: { y: 120 } } };
    await act(async () => {
      mocks.lastScrollViewProps?.onScrollBeginDrag?.();
      mocks.lastScrollViewProps?.onScrollEndDrag?.();
    });
    await act(async () => {
      vi.advanceTimersByTime(150);
      mocks.lastScrollViewProps?.onScroll?.(scrollEvent);
    });
    expect(mocks.onFabScroll).toHaveBeenCalledWith(scrollEvent);

    // Because held.scrollProps.onScroll extended the freeze window past 200ms, the update stays frozen.
    await renderNow({
      standing: "clear",
      restStanding: "clear",
      waiting: [],
      running: [],
      finished: [],
      unreachableEnvironmentIds: [],
      attentionEnvironmentIds: new Set(),
    });
    await act(async () => {
      vi.advanceTimersByTime(100);
    });
    expect(container.textContent).toContain("Fix tests");

    await act(async () => {
      vi.advanceTimersByTime(150);
    });
    expect(container.textContent).not.toContain("Fix tests");
  } finally {
    vi.useRealTimers();
  }
});

it("releases a closed reply without letting a late exit clear a newer opening", async () => {
  const entry = { ...makeRunning("question"), request: "approval" as const, sinceMs: NOW_MS };
  mocks.overview = { ...mocks.overview, waiting: [entry], standing: "waiting" };
  await render(<PhoneHome />);
  const first = { entry, request: { key: "one" } };
  const next = { ...first };
  const open = (target: typeof first) =>
    act(async () => mocks.ask.mock.lastCall![0].onReply(target));
  await open(first);
  const close = mocks.reply.mock.lastCall![0];
  await act(async () => close.onClose());
  expect(mocks.reply.mock.lastCall![0].target).toBe(first);
  await open(next);
  await act(async () => close.onClosed(first));
  expect(mocks.reply.mock.lastCall![0].target).toBe(next);
  await act(async () => mocks.reply.mock.lastCall![0].onClose());
  await act(async () => mocks.reply.mock.lastCall![0].onClosed(next));
  expect(mocks.reply.mock.lastCall![0].target).toBeNull();
});
