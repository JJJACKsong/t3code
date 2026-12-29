// oxlint-disable t3code/no-mock-soup-in-tests -- React Native component primitives require doubles in jsdom tests.
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2Subagent } from "@t3tools/contracts/orchestrationV2";
import type { TaskboardTask } from "@t3tools/contracts/taskboard";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const captures = vi.hoisted(() => ({
  phoneRowProps: null as null | Record<string, unknown>,
  treeRowProps: null as null | Record<string, unknown>,
  subagentMetaWrap: null as null | boolean,
}));

vi.mock("react-native", () => ({
  Modal: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
  Pressable: (props: { readonly children?: ReactNode; readonly onPress?: () => void }) => (
    <div onClick={props.onPress}>{props.children}</div>
  ),
  ScrollView: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
  StyleSheet: { hairlineWidth: 1 },
  View: (props: { readonly children?: ReactNode; readonly testID?: string }) => (
    <div data-testid={props.testID}>{props.children}</div>
  ),
}));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaProvider: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
  SafeAreaView: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock("@react-navigation/native", () => ({
  StackActions: { push: () => ({}), replace: () => ({}) },
  useNavigation: () => ({ navigate: () => {}, goBack: () => {}, dispatch: () => {} }),
}));
vi.mock("expo-haptics", () => ({ selectionAsync: async () => {} }));
vi.mock("@legendapp/list/react-native", () => ({
  LegendList: (props: {
    readonly data: ReadonlyArray<{ readonly key: string }>;
    readonly renderItem: (info: { readonly item: unknown }) => ReactNode;
  }) => (
    <div>
      {props.data.map((item) => (
        <div key={item.key}>{props.renderItem({ item })}</div>
      ))}
    </div>
  ),
}));
vi.mock("../../../components/phone/PhoneIconButton", () => ({
  PhoneIconButton: () => null,
}));
vi.mock("../../../components/phone/PhoneRow", () => ({
  PhoneRow: (props: Record<string, unknown>) => {
    captures.phoneRowProps = props;
    return <div>{String(props.title)}</div>;
  },
  ProgressWave: () => null,
}));
vi.mock("../../../components/phone/phoneTheme", () => ({
  usePhoneColors: () => ({ textMuted: "#666", onAccent: "#000" }),
}));
vi.mock("../../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: (props: { readonly numberOfLines?: number; readonly children?: ReactNode }) => (
    <span data-lines={props.numberOfLines ?? ""}>{props.children}</span>
  ),
  AppTextInput: () => null,
}));
vi.mock("../../../components/ui/AppBar", () => ({ AppBar: () => null }));
vi.mock("../../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => null,
}));
vi.mock("../../../components/ui/Button", () => ({ Button: () => null }));
vi.mock("../../../components/ui/ErrorBanner", () => ({ ErrorBanner: () => null }));
vi.mock("../../../components/ui/ListSection", () => ({ LIST_SECTION_RADIUS: 16 }));
vi.mock("../../../components/ui/ScreenContent", () => ({
  ScreenContent: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
}));
vi.mock("../../../components/ui/SheetHeader", () => ({ SheetHeader: () => null }));
vi.mock("../../../components/ui/SheetPane", () => ({
  SheetPane: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
}));
vi.mock("../../../components/ui/TreeRow", () => ({
  TreeBranch: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
  TreeRow: (props: {
    readonly title: string;
    readonly meta?: ReactNode;
    readonly footer?: ReactNode;
  }) => {
    captures.treeRowProps = props;
    return (
      <div data-tree-row="">
        <div data-meta="">{props.meta}</div>
        <div data-footer="">{props.footer}</div>
      </div>
    );
  },
}));
vi.mock("../../layout/useAndroidPhone", () => ({ useAndroidPhone: () => true }));
vi.mock("../../layout/workspace/ListFilterMenu", () => ({ ListFilterMenu: () => null }));
vi.mock("../../layout/workspace-inspector-sheet", async () => ({
  InspectorSheetContext: (await import("react")).createContext(null),
}));
vi.mock("../../../native/NativeScrollViewMarker", () => ({
  NativeScrollView: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
}));
vi.mock("../../../i18n/formattingLocale", () => ({ useFormattingLocale: () => "en-US" }));
vi.mock("../../../state/entities", () => ({
  useProjects: () => [],
  useEnvironmentServerConfig: () => null,
  useQuietThreadShell: () => null,
}));
vi.mock("../../../state/linkedThread", () => ({
  useLinkedThreadReach: () => ({ ownConnection: true, isLinked: () => false }),
}));
vi.mock("../../../state/taskboard", async () => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  return {
    taskboardEnvironment: {
      snapshot: () =>
        Atom.make(
          AsyncResult.success({
            tasks: [
              {
                id: 42,
                title: "A very long task title that should wrap cleanly across two lines on phone",
                status: "doing",
                envId: "env-1",
                currentThreadId: "thread-1",
                threadIds: ["thread-1"],
                repo: "",
                prUrl: "",
                closeSummary: "",
                closeCommit: "",
                linkSummary: { unresolvedBlockerIds: [] },
              } as unknown as TaskboardTask,
            ],
            repos: [],
            counts: {},
          }),
        ),
      close: { label: "close" },
    },
  };
});
vi.mock("../../../state/threads", async () => {
  const DateTime = await import("effect/DateTime");
  const { Atom, AsyncResult } = await import("effect/reactivity");
  const now = DateTime.makeUnsafe("2026-06-20T00:00:00.000Z");
  const subagent = {
    id: "sub-1",
    runId: "run-1",
    threadId: "thread-1",
    childThreadId: "child-1",
    providerInstanceId: "codex",
    driver: "codex",
    model: "gpt-6.3-astra",
    title: "Refactor worker",
    prompt: "Do work",
    status: "running",
    result: null,
    createdAt: now,
    updatedAt: now,
    startedAt: now,
    completedAt: null,
  } as unknown as OrchestrationV2Subagent;
  return {
    environmentThreadDetails: {
      subagentsSourceAtom: () => Atom.make({ runs: [], subagents: [subagent] }),
    },
    environmentThreadShells: {
      descendantSubagentsAtom: () => Atom.make([]),
    },
    threadFamilies: {
      mountAtom: () => Atom.make(null),
      familyAtom: () => Atom.make(AsyncResult.success(null)),
    },
  };
});
vi.mock("../../../state/vcs", () => ({ vcsEnvironment: { head: { label: "head" } } }));
vi.mock("./TaskMark", () => ({ TaskMark: () => null }));
vi.mock("../../threads/SubagentRow", () => ({
  buildSubagentProviderLookup: () => ({ byInstanceId: new Map() }),
  SubagentMetadataSegments: (props: { readonly wrap?: boolean }) => {
    captures.subagentMetaWrap = props.wrap ?? false;
    return <span data-provider-meta="">Codex · 6.3 Astra</span>;
  },
}));
vi.mock("../../threads/SubagentStatusDot", () => ({
  SUBAGENT_TONE_TEXT_CLASS: { running: "", done: "", failed: "", idle: "", paused: "" },
  SubagentStatusDot: () => null,
}));
vi.mock("../../threads/threadAgentsPresentation", () => ({
  resolveSubagentRowPresentation: () => ({
    title: "Refactor worker",
    statusLabel: "Working",
    tone: "running",
    detail: null,
    runsOn: null,
    canOpenThread: true,
  }),
}));
vi.mock("../../threads/use-visible-second-clock", () => ({
  useVisibleElapsedClock: () => 0,
}));
vi.mock("../../threads/useSubagentStop", () => ({ useSubagentStop: () => null }));
vi.mock("../../threads/ThreadWorkflowGroup", () => ({
  MetaSeparator: () => <span>·</span>,
  ThreadWorkflowGroup: () => null,
}));
vi.mock("../../threads/thread-inspector-navigation", () => ({
  useOpenThreadInspector: () => () => false,
}));
vi.mock("../../threads/useOpenLinkedThread", () => ({
  useOpenLinkedThreadRead: () => () => {},
}));

import { ThreadTaskboardCapsule } from "../ThreadTaskboardCapsule";
import { TaskRow } from "./TaskRow";
import type { TaskboardRow } from "../taskboard-mobile";
import { ThreadAgentsSheet } from "../../threads/ThreadAgentsSheet";

let host: HTMLElement;
let unmount = () => {};

const mount = (node: ReactNode) => {
  const root = createRoot(host);
  unmount = () => act(() => root.unmount());
  act(() => root.render(node));
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  captures.phoneRowProps = null;
  captures.treeRowProps = null;
  captures.subagentMetaWrap = null;
  host = document.createElement("div");
});

afterEach(() => {
  unmount();
  vi.unstubAllGlobals();
});

it("passes two-line title and detail limits to PhoneRow in TaskRow", () => {
  const row = {
    key: "env-1:1",
    board: { environmentId: "env-1" as EnvironmentId, permissions: null },
    task: {
      id: 1,
      title: "Long task title",
      status: "doing",
      updatedAt: "2026-06-20T00:00:00.000Z",
      closeSummary: "",
      currentThreadId: "",
      currentThreadTitle: "",
      threadId: null,
      parkReason: "",
      nextStep: "",
      linkSummary: { unresolvedBlockerIds: [] },
    },
    live: {
      visualState: "idle",
      needsAttention: false,
      subagentCount: 0,
      elapsedLabel: null,
    },
  } as unknown as TaskboardRow;
  mount(
    <TaskRow
      row={row}
      place="repo"
      done={false}
      offline={false}
      launching={false}
      threadGone={false}
      progress=""
      nowMs={0}
      first
      last
      onMark={() => {}}
      onOpenThread={() => {}}
      onOpenDetails={() => {}}
      onLaunch={() => {}}
    />,
  );
  expect(captures.phoneRowProps?.titleLines).toBe(2);
  expect(captures.phoneRowProps?.detailLines).toBe(2);
});

it("allows two lines for the task title in ThreadTaskboardCapsule on phone", () => {
  mount(
    <ThreadTaskboardCapsule
      environmentId={"env-1" as EnvironmentId}
      threadId={"thread-1" as ThreadId}
      threadTitle="Thread"
    />,
  );
  const titleSpan = [...host.querySelectorAll("span")].find((span) =>
    span.textContent?.includes("A very long task title"),
  );
  expect(titleSpan?.getAttribute("data-lines")).toBe("2");
});

it("separates subagent provider/model metadata onto the footer line with wrap enabled", () => {
  mount(
    <ThreadAgentsSheet
      route={
        {
          key: "agents",
          name: "ThreadAgents",
          params: {
            environmentId: "env-1" as EnvironmentId,
            threadId: "thread-1" as ThreadId,
            projectId: "proj-1" as ProjectId,
          },
        } as never
      }
    />,
  );
  const meta = host.querySelector("[data-meta='']");
  const footer = host.querySelector("[data-footer='']");
  expect(meta?.textContent).toContain("Working");
  expect(meta?.querySelector("[data-provider-meta='']")).toBeNull();
  expect(footer?.querySelector("[data-provider-meta='']")?.textContent).toBe("Codex · 6.3 Astra");
  expect(captures.subagentMetaWrap).toBe(true);
});
