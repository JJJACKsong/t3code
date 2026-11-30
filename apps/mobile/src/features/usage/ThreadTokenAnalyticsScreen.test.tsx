import {
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  type OrchestrationV2ThreadTokenAnalytics,
  type ThreadTokenAnalyticsNode,
} from "@t3tools/contracts";
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const queryState = vi.hoisted(() => ({
  data: null as OrchestrationV2ThreadTokenAnalytics | null,
  error: null as string | null,
  isPending: false,
  refresh: vi.fn(),
}));

const goBackMock = vi.hoisted(() => vi.fn());

vi.mock("react-native", () => ({
  Pressable: (props: {
    testID?: string;
    onPress?: () => void;
    children?: ReactNode;
    accessibilityState?: { selected?: boolean };
  }) =>
    createElement(
      "button",
      {
        type: "button",
        "data-testid": props.testID,
        "aria-pressed": props.accessibilityState?.selected,
        onClick: props.onPress,
      },
      props.children,
    ),
  View: (props: { testID?: string; children?: ReactNode }) =>
    createElement("div", { "data-testid": props.testID }, props.children),
}));

vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({
    canGoBack: () => true,
    goBack: goBackMock,
  }),
}));

vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));

vi.mock("gt-react-native", () => ({
  msg: (text: string) => text,
  useGT: () => (text: string, vars?: Record<string, string | number>) =>
    vars ? text.replace(/\{(\w+)\}/g, (_, key: string) => String(vars[key] ?? "")) : text,
  useLocale: () => "en-US",
  useMessages: () => (text: string, vars?: Record<string, string | number>) =>
    vars ? text.replace(/\{(\w+)\}/g, (_, key: string) => String(vars[key] ?? "")) : text,
}));

vi.mock("../../components/ui/AppBar", () => ({
  AppBar: (props: { title: string; subtitle?: string | null }) =>
    createElement(
      "header",
      { "data-testid": "app-bar" },
      props.title,
      props.subtitle ? ` - ${props.subtitle}` : null,
    ),
}));

vi.mock("../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => createElement("span", { "data-testid": "spinner" }, "loading"),
}));

vi.mock("../../components/ui/AppText", () => ({
  AppText: (props: { children?: ReactNode }) => createElement("span", null, props.children),
}));

vi.mock("../../components/ui/Button", () => ({
  Button: (props: { testID?: string; label: string; onPress: () => void }) =>
    createElement(
      "button",
      { type: "button", "data-testid": props.testID, onClick: props.onPress },
      props.label,
    ),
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

vi.mock("../../components/ui/RefreshControl", () => ({
  RefreshControl: () => null,
}));

vi.mock("../../components/ui/ScreenContent", () => ({
  ScreenContent: (props: { children?: ReactNode }) => createElement("div", null, props.children),
}));

vi.mock("../../components/ui/ScreenScrollView", () => ({
  ScreenScrollView: (props: { children?: ReactNode }) => createElement("div", null, props.children),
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
      { "data-testid": "scope-segmented-control" },
      ...props.options.map((option) =>
        createElement(
          "button",
          {
            key: option.value,
            type: "button",
            "data-testid": `scope-${option.value}`,
            "aria-pressed": props.selected === option.value,
            onClick: () => props.onSelect(option.value),
          },
          option.label,
        ),
      ),
    ),
}));

vi.mock("./usageProviders", () => ({
  PROVIDER_LABEL: { codex: "Codex", claude: "Claude Code" },
  usageProviderKind: (driver: string) => (driver === "claudeAgent" ? "claude" : driver),
  useUsageMixColors: () => ({
    input: "#737373",
    cacheRead: "#282828",
    cacheWrite: "#949494",
    output: "#e6e6e6",
  }),
}));

vi.mock("../../state/orchestration", () => ({
  orchestrationEnvironment: {
    threadTokenAnalytics: () => ({ kind: "threadTokenAnalytics" }),
  },
}));

vi.mock("../../state/query", () => ({
  useEnvironmentQuery: () => ({
    data: queryState.data,
    successResult: null,
    error: queryState.error,
    failure: null,
    isPending: queryState.isPending,
    isSuccess: queryState.data !== null,
    refresh: queryState.refresh,
  }),
}));

import { ThreadTokenAnalyticsScreen } from "./ThreadTokenAnalyticsScreen";

function sampleAnalytics(): OrchestrationV2ThreadTokenAnalytics {
  const rootNode: ThreadTokenAnalyticsNode = {
    nodeId: "node-main",
    kind: "root",
    origin: "root",
    depth: 0,
    parentNodeId: null,
    threadId: ThreadId.make("thread-1"),
    parentThreadId: null,
    title: "Implement mobile pill",
    driver: ProviderDriverKind.make("codex"),
    providerInstanceId: ProviderInstanceId.make("codex"),
    model: "gpt-5.4",
    status: "completed",
    startedAt: "2026-11-30T01:00:00.000Z",
    completedAt: "2026-11-30T01:00:12.000Z",
    durationMs: 12_000,
    contextWindow: {
      usedTokens: 42_000,
      maxTokens: 200_000,
      usedPercentage: 21,
      autoCompactThreshold: 170_000,
      updatedAt: "2026-11-30T01:00:12.000Z",
    },
    contextPeakTokens: 42_000,
    totals: {
      uncachedInputTokens: 10_000,
      cachedInputTokens: 30_000,
      cacheCreationTokens: 0,
      outputTokens: 2_000,
      reasoningTokens: 0,
    },
    otherInputTokens: 0,
    otherOutputTokens: 0,
    totalTokens: 42_000,
    cacheHitRate: 0.75,
    costUsd: 1,
    cacheSavingsUsd: 0.5,
    costSource: "modelPriced",
    dataSource: "turn_usage",
    usageStatus: "complete",
    turnCount: 1,
    measuredTurnCount: 1,
    subtreeTotalTokens: 52_000,
    subtreeCostUsd: 1.5,
    turns: [
      {
        turnId: "turn-main-1",
        runId: null,
        runOrdinal: 1,
        ordinal: 1,
        status: "completed",
        driver: ProviderDriverKind.make("codex"),
        model: "gpt-5.4",
        startedAt: "2026-11-30T01:00:00.000Z",
        completedAt: "2026-11-30T01:00:12.000Z",
        durationMs: 12_000,
        totals: {
          uncachedInputTokens: 10_000,
          cachedInputTokens: 30_000,
          cacheCreationTokens: 0,
          outputTokens: 2_000,
          reasoningTokens: 0,
        },
        otherInputTokens: 0,
        otherOutputTokens: 0,
        totalTokens: 42_000,
        contextUsedTokens: 42_000,
        contextMaxTokens: 200_000,
        costUsd: 1,
        cacheSavingsUsd: 0.5,
        costSource: "modelPriced",
        dataSource: "turn_usage",
        usageStatus: "complete",
        hasSubagents: true,
      },
    ],
  };

  const subNode: ThreadTokenAnalyticsNode = {
    ...rootNode,
    nodeId: "node-sub",
    kind: "subagent_thread",
    origin: "app_owned",
    depth: 1,
    parentNodeId: "node-main",
    threadId: ThreadId.make("thread-sub"),
    parentThreadId: ThreadId.make("thread-1"),
    title: "Code Reviewer",
    contextWindow: null,
    contextPeakTokens: 10_000,
    totals: {
      uncachedInputTokens: 4_000,
      cachedInputTokens: 5_000,
      cacheCreationTokens: 0,
      outputTokens: 1_000,
      reasoningTokens: 0,
    },
    totalTokens: 10_000,
    cacheHitRate: 0.556,
    costUsd: 0.5,
    cacheSavingsUsd: 0.1,
    subtreeTotalTokens: 10_000,
    subtreeCostUsd: 0.5,
    turns: [
      {
        ...rootNode.turns[0]!,
        turnId: "turn-sub-1",
        ordinal: 2,
        completedAt: "2026-11-30T01:00:20.000Z",
        totalTokens: 10_000,
        costUsd: 0.5,
        hasSubagents: false,
      },
    ],
  };

  return {
    generatedAt: "2026-11-30T01:01:00.000Z",
    requestedThreadId: ThreadId.make("thread-1"),
    rootThreadId: ThreadId.make("thread-1"),
    parentThreadId: null,
    pricingStatus: {
      contractVersion: "1",
      currency: "USD",
      pricingTableVersion: "1",
      cached: true,
    } as never,
    summary: {
      self: {
        totals: rootNode.totals,
        otherInputTokens: 0,
        otherOutputTokens: 0,
        totalTokens: 42_000,
        cacheHitRate: 0.75,
        costUsd: 1,
        cacheSavingsUsd: 0.5,
        costSource: "modelPriced",
        turnCount: 1,
        measuredTurnCount: 1,
        durationMs: 12_000,
        contextPeakTokens: 42_000,
        contextMaxTokens: 200_000,
      },
      subagents: {
        totals: subNode.totals,
        otherInputTokens: 0,
        otherOutputTokens: 0,
        totalTokens: 10_000,
        cacheHitRate: 0.556,
        costUsd: 0.5,
        cacheSavingsUsd: 0.1,
        costSource: "modelPriced",
        turnCount: 1,
        measuredTurnCount: 1,
        durationMs: 12_000,
        contextPeakTokens: 10_000,
        contextMaxTokens: 200_000,
      },
      total: {
        totals: {
          uncachedInputTokens: 14_000,
          cachedInputTokens: 35_000,
          cacheCreationTokens: 0,
          outputTokens: 3_000,
          reasoningTokens: 0,
        },
        otherInputTokens: 0,
        otherOutputTokens: 0,
        totalTokens: 52_000,
        cacheHitRate: 0.714,
        costUsd: 1.5,
        cacheSavingsUsd: 0.6,
        costSource: "modelPriced",
        turnCount: 2,
        measuredTurnCount: 2,
        durationMs: 24_000,
        contextPeakTokens: 42_000,
        contextMaxTokens: 200_000,
      },
      subagentCount: 1,
      activeSubagentCount: 0,
    },
    byModel: [
      {
        provider: ProviderDriverKind.make("codex"),
        model: "gpt-5.4",
        selfTotals: rootNode.totals,
        subagentTotals: subNode.totals,
        totalTotals: {
          uncachedInputTokens: 14_000,
          cachedInputTokens: 35_000,
          cacheCreationTokens: 0,
          outputTokens: 3_000,
          reasoningTokens: 0,
        },
        otherInputTokens: 0,
        otherOutputTokens: 0,
        totalTokens: 52_000,
        cacheHitRate: 0.714,
        costUsd: 1.5,
        cacheSavingsUsd: 0.6,
        costSource: "modelPriced",
        turnCount: 2,
      },
    ],
    nodes: [rootNode, subNode],
  };
}

describe("ThreadTokenAnalyticsScreen", () => {
  beforeEach(() => {
    queryState.data = null;
    queryState.error = null;
    queryState.isPending = false;
    queryState.refresh.mockClear();
  });

  it("renders loading state on initial fetch", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
    queryState.isPending = true;

    const host = document.createElement("div");
    const root = createRoot(host);
    await act(async () =>
      root.render(
        <ThreadTokenAnalyticsScreen
          route={
            {
              key: "analytics",
              name: "ThreadTokenAnalytics",
              params: { environmentId: "env-1", threadId: "thread-1", threadTitle: "Chat" },
            } as never
          }
        />,
      ),
    );

    expect(host.querySelector('[data-testid="thread-token-analytics-loading"]')).not.toBeNull();
    expect(host.textContent).toContain("Loading token analytics…");
    await act(async () => root.unmount());
  });

  it("renders error state and triggers refresh on retry", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
    queryState.error = "Environment offline";

    const host = document.createElement("div");
    const root = createRoot(host);
    await act(async () =>
      root.render(
        <ThreadTokenAnalyticsScreen
          route={
            {
              key: "analytics",
              name: "ThreadTokenAnalytics",
              params: { environmentId: "env-1", threadId: "thread-1" },
            } as never
          }
        />,
      ),
    );

    expect(host.querySelector('[data-testid="thread-token-analytics-error"]')).not.toBeNull();
    expect(host.textContent).toContain("Environment offline");
    const retryButton = Array.from(host.querySelectorAll("button")).find(
      (button) => button.textContent === "Retry",
    );
    expect(retryButton).toBeDefined();
    await act(async () => {
      retryButton?.click();
    });
    expect(queryState.refresh).toHaveBeenCalledTimes(1);
    await act(async () => root.unmount());
  });

  it("renders hero card, CNY cost, scope switch, and node turn filtering", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
    queryState.data = sampleAnalytics();

    const host = document.createElement("div");
    const root = createRoot(host);
    await act(async () =>
      root.render(
        <ThreadTokenAnalyticsScreen
          route={
            {
              key: "analytics",
              name: "ThreadTokenAnalytics",
              params: {
                environmentId: "env-1",
                threadId: "thread-1",
                threadTitle: "Implement mobile pill",
              },
            } as never
          }
        />,
      ),
    );

    // Total cost = 1.5 USD * 6.7096 = 10.06 CNY
    expect(host.textContent).toContain("CN¥10.06");
    expect(host.textContent).toContain("42K / 200K · 21%");
    expect(
      host.querySelector('[data-testid="thread-token-analytics-compact-marker"]'),
    ).not.toBeNull();
    expect(host.textContent).toContain("gpt-5.4");
    expect(host.textContent).toContain("#2");
    expect(host.textContent).toContain("#1");

    // Switch scope to Main (1.0 USD -> CN¥6.71)
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="scope-self"]')?.click();
    });
    expect(
      host.querySelector('[data-testid="thread-token-analytics-hero"]')?.textContent,
    ).toContain("CN¥6.71");

    // Filter turns by subagent node
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="analytics-node-node-sub"]')?.click();
    });
    const turnsText = host.querySelector(
      '[data-testid="thread-token-analytics-turns"]',
    )?.textContent;
    expect(turnsText).toContain("#2");
    expect(turnsText).not.toContain("#1");

    await act(async () => root.unmount());
  });
});
