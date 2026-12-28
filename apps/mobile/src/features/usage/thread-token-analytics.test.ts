import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type {
  OrchestrationV2ThreadTokenAnalytics,
  ThreadTokenAggregateSummary,
  ThreadTokenAnalyticsNode,
  ThreadTokenModelBreakdown,
  ThreadTokenTurnEntry,
  UsageTokenTotals,
} from "@t3tools/contracts/usage";
import { describe, expect, it } from "vite-plus/test";

import {
  buildContextWindowPillModel,
  collectVisibleTurns,
  computeSummaryCacheHitRate,
  computeTurnBarShares,
  contextUsageLabel,
  isThreadTokenAnalyticsEmpty,
  resolveContextUsagePercent,
  resolveContextUsageTone,
  resolveHeroContextCard,
  selectScopeSummary,
  sortMobileAnalyticsNodes,
  sortMobileModelBreakdown,
  totalInputTokens,
} from "./thread-token-analytics";

function makeTotals(overrides: Partial<UsageTokenTotals> = {}): UsageTokenTotals {
  return {
    uncachedInputTokens: 1_000,
    cachedInputTokens: 2_000,
    cacheCreationTokens: 0,
    outputTokens: 500,
    reasoningTokens: 0,
    ...overrides,
  };
}

function makeSummary(
  overrides: Partial<ThreadTokenAggregateSummary> = {},
): ThreadTokenAggregateSummary {
  const totals = overrides.totals ?? makeTotals();
  return {
    totals,
    otherInputTokens: 0,
    otherOutputTokens: 0,
    totalTokens: 3_500,
    cacheHitRate: 0.667,
    costUsd: 1.5,
    cacheSavingsUsd: 0.4,
    costSource: "modelPriced",
    turnCount: 2,
    measuredTurnCount: 2,
    durationMs: 4_000,
    contextPeakTokens: 42_000,
    contextMaxTokens: 200_000,
    ...overrides,
  };
}

function makeTurn(overrides: Partial<ThreadTokenTurnEntry> = {}): ThreadTokenTurnEntry {
  return {
    turnId: "turn-1",
    runId: null,
    runOrdinal: 1,
    ordinal: 1,
    status: "completed",
    driver: ProviderDriverKind.make("codex"),
    model: "gpt-5.4",
    startedAt: "2026-11-30T01:00:00.000Z",
    completedAt: "2026-11-30T01:00:02.000Z",
    durationMs: 2_000,
    totals: makeTotals(),
    otherInputTokens: 0,
    otherOutputTokens: 0,
    totalTokens: 3_500,
    contextUsedTokens: 42_000,
    contextMaxTokens: 200_000,
    costUsd: 0.75,
    cacheSavingsUsd: 0.2,
    costSource: "modelPriced",
    dataSource: "turn_usage",
    usageStatus: "complete",
    hasSubagents: false,
    ...overrides,
  };
}

function makeNode(overrides: Partial<ThreadTokenAnalyticsNode> = {}): ThreadTokenAnalyticsNode {
  return {
    nodeId: "node-root",
    kind: "root",
    origin: "root",
    depth: 0,
    parentNodeId: null,
    threadId: ThreadId.make("thread-main"),
    parentThreadId: null,
    title: "Main thread",
    driver: ProviderDriverKind.make("codex"),
    providerInstanceId: ProviderInstanceId.make("codex"),
    model: "gpt-5.4",
    status: "completed",
    startedAt: "2026-11-30T01:00:00.000Z",
    completedAt: "2026-11-30T01:00:05.000Z",
    durationMs: 5_000,
    contextWindow: {
      usedTokens: 42_000,
      maxTokens: 200_000,
      usedPercentage: 21,
      autoCompactThreshold: 170_000,
      updatedAt: "2026-11-30T01:00:05.000Z",
    },
    contextPeakTokens: 42_000,
    totals: makeTotals(),
    otherInputTokens: 0,
    otherOutputTokens: 0,
    totalTokens: 3_500,
    cacheHitRate: 0.667,
    costUsd: 1.5,
    cacheSavingsUsd: 0.4,
    costSource: "modelPriced",
    dataSource: "turn_usage",
    usageStatus: "complete",
    turnCount: 1,
    measuredTurnCount: 1,
    subtreeTotalTokens: 3_500,
    subtreeCostUsd: 1.5,
    turns: [makeTurn()],
    ...overrides,
  };
}

function makeAnalytics(
  overrides: Partial<OrchestrationV2ThreadTokenAnalytics> = {},
): OrchestrationV2ThreadTokenAnalytics {
  const self = makeSummary({ costUsd: 1.5, totalTokens: 3_500 });
  const subagents = makeSummary({ costUsd: 0.5, totalTokens: 1_200, turnCount: 1 });
  const total = makeSummary({ costUsd: 2.0, totalTokens: 4_700, turnCount: 3 });
  return {
    generatedAt: "2026-11-30T01:01:00.000Z",
    requestedThreadId: ThreadId.make("thread-main"),
    rootThreadId: ThreadId.make("thread-main"),
    parentThreadId: null,
    pricingStatus: {
      contractVersion: "1",
      currency: "USD",
      pricingTableVersion: "1",
      cached: true,
    } as never,
    summary: {
      self,
      subagents,
      total,
      subagentCount: 1,
      activeSubagentCount: 0,
    },
    byModel: [],
    nodes: [makeNode()],
    ...overrides,
  };
}

describe("thread-token-analytics", () => {
  it("resolves context usage tones at <70%, 70-84.9%, and >=85% boundaries", () => {
    expect(resolveContextUsageTone(null)).toBe("normal");
    expect(resolveContextUsageTone(0)).toBe("normal");
    expect(resolveContextUsageTone(69.9)).toBe("normal");
    expect(resolveContextUsageTone(70)).toBe("warning");
    expect(resolveContextUsageTone(84.99)).toBe("warning");
    expect(resolveContextUsageTone(85)).toBe("error");
    expect(resolveContextUsageTone(100)).toBe("error");
  });

  it("builds pill model with thresholds and fallback when snapshot is missing", () => {
    expect(buildContextWindowPillModel(null)).toEqual({
      hasSnapshot: false,
      ringPercent: null,
      tone: "normal",
      usedTokens: null,
      maxTokens: null,
      remainingTokens: null,
      usedPercent: null,
      autoCompactThreshold: null,
      autoCompactPercent: null,
      compactLabel: null,
    });

    const normalSnapshot: ContextWindowSnapshot = {
      usedTokens: 42_000,
      maxTokens: 200_000,
      remainingTokens: 158_000,
      usedPercentage: 21,
      remainingPercentage: 79,
      autoCompactThreshold: 170_000,
      updatedAt: "2026-11-30T01:00:00.000Z",
    };
    const normalPill = buildContextWindowPillModel(normalSnapshot);
    expect(normalPill.hasSnapshot).toBe(true);
    expect(normalPill.tone).toBe("normal");
    expect(normalPill.usedPercent).toBe(21);
    expect(normalPill.autoCompactPercent).toBe(85);
    expect(normalPill.compactLabel).toBe("42K / 200K · 21%");

    const warnPill = buildContextWindowPillModel({
      ...normalSnapshot,
      usedTokens: 140_000,
    });
    expect(warnPill.tone).toBe("warning");
    expect(warnPill.usedPercent).toBe(70);

    const dangerPill = buildContextWindowPillModel({
      ...normalSnapshot,
      usedTokens: 170_000,
    });
    expect(dangerPill.tone).toBe("error");
    expect(dangerPill.usedPercent).toBe(85);
  });

  it.each([
    [84_000, 200_000, "42%/200K"],
    [420_000, 1_000_000, "42%/1M"],
    [420_000, 1_048_576, "40%/1M"],
    [750_000, 1_500_000, "50%/1.5M"],
    [100_000, 999_999, "10%/1M"],
    [1, 1_000_000, "1%/1M"],
    [0, 1_000_000, "--%/1M"],
    [84_000, null, undefined],
    [null, null, undefined],
  ])("names a context of %s in %s tokens %s", (usedTokens, maxTokens, text) => {
    const usedPercent = resolveContextUsagePercent(usedTokens, maxTokens);
    expect(contextUsageLabel({ usedPercent, usedTokens, maxTokens })?.text).toBe(text);
  });

  it("clamps context usage percentages and guards invalid denominators", () => {
    expect(resolveContextUsagePercent(500, 200)).toBe(100);
    expect(resolveContextUsagePercent(100, 0)).toBeNull();
    expect(resolveContextUsagePercent(-1, 100)).toBeNull();
  });

  it("selects scoped summary and computes cache hit rate and input totals", () => {
    const analytics = makeAnalytics();
    expect(selectScopeSummary(analytics, "all").costUsd).toBe(2.0);
    expect(selectScopeSummary(analytics, "self").costUsd).toBe(1.5);
    expect(selectScopeSummary(analytics, "subagents").costUsd).toBe(0.5);

    const computedRate = computeSummaryCacheHitRate({
      cacheHitRate: null,
      totals: makeTotals({
        uncachedInputTokens: 1_000,
        cachedInputTokens: 3_000,
        cacheCreationTokens: 0,
      }),
    });
    expect(computedRate).toBe(0.75);
    expect(
      totalInputTokens(
        makeTotals({ uncachedInputTokens: 100, cachedInputTokens: 200, cacheCreationTokens: 50 }),
      ),
    ).toBe(350);
  });

  it("detects empty analytics payloads vs populated context/turns", () => {
    const empty = makeAnalytics({
      summary: {
        self: makeSummary({ totalTokens: 0, costUsd: 0, turnCount: 0, contextPeakTokens: null }),
        subagents: makeSummary({
          totalTokens: 0,
          costUsd: 0,
          turnCount: 0,
          contextPeakTokens: null,
        }),
        total: makeSummary({ totalTokens: 0, costUsd: 0, turnCount: 0, contextPeakTokens: null }),
        subagentCount: 0,
        activeSubagentCount: 0,
      },
      nodes: [
        makeNode({
          turns: [],
          contextWindow: null,
          totalTokens: 0,
          costUsd: 0,
          turnCount: 0,
        }),
      ],
    });
    expect(isThreadTokenAnalyticsEmpty(empty)).toBe(true);
    expect(isThreadTokenAnalyticsEmpty(makeAnalytics())).toBe(false);
  });

  it("resolves hero card from live contextWindow and falls back to peak context for subagents", () => {
    const analytics = makeAnalytics({
      nodes: [
        makeNode(),
        makeNode({
          nodeId: "node-sub",
          parentNodeId: "node-root",
          threadId: ThreadId.make("thread-sub"),
          title: "Reviewer subagent",
          contextWindow: null,
          contextPeakTokens: 150_000,
        }),
      ],
    });

    const liveHero = resolveHeroContextCard(analytics, "all", null);
    expect(liveHero?.isPeakFallback).toBe(false);
    expect(liveHero?.usedTokens).toBe(42_000);
    expect(liveHero?.autoCompactPercent).toBe(85);

    const subHero = resolveHeroContextCard(analytics, "subagents", "node-sub");
    expect(subHero?.isPeakFallback).toBe(true);
    expect(subHero?.usedTokens).toBe(150_000);
    expect(subHero?.tone).toBe("warning");
  });

  it("sorts models and nodes and filters visible turns newest-first", () => {
    const models: ThreadTokenModelBreakdown[] = [
      {
        provider: ProviderDriverKind.make("codex"),
        model: "gpt-5.4-mini",
        selfTotals: makeTotals(),
        subagentTotals: makeTotals(),
        totalTotals: makeTotals(),
        otherInputTokens: 0,
        otherOutputTokens: 0,
        totalTokens: 1_000,
        cacheHitRate: 0.5,
        costUsd: 0.2,
        cacheSavingsUsd: 0.1,
        costSource: "modelPriced",
        turnCount: 1,
      },
      {
        provider: ProviderDriverKind.make("codex"),
        model: "gpt-5.4",
        selfTotals: makeTotals(),
        subagentTotals: makeTotals(),
        totalTotals: makeTotals(),
        otherInputTokens: 0,
        otherOutputTokens: 0,
        totalTokens: 9_000,
        cacheHitRate: 0.8,
        costUsd: 1.8,
        cacheSavingsUsd: 0.6,
        costSource: "modelPriced",
        turnCount: 2,
      },
    ];
    expect(sortMobileModelBreakdown(models).map((m) => m.model)).toEqual([
      "gpt-5.4",
      "gpt-5.4-mini",
    ]);

    const rootNode = makeNode({
      turns: [
        makeTurn({ turnId: "old", ordinal: 1, completedAt: "2026-11-30T01:00:01.000Z" }),
        makeTurn({ turnId: "new", ordinal: 2, completedAt: "2026-11-30T01:00:10.000Z" }),
      ],
    });
    const subNode = makeNode({
      nodeId: "node-sub",
      parentNodeId: "node-root",
      threadId: ThreadId.make("thread-sub"),
      title: "Code Reviewer",
      subtreeTotalTokens: 20_000,
      turns: [makeTurn({ turnId: "sub-1", ordinal: 1, completedAt: "2026-11-30T01:00:05.000Z" })],
    });

    const sortedNodes = sortMobileAnalyticsNodes([subNode, rootNode], "thread-main");
    expect(sortedNodes.map((n) => n.nodeId)).toEqual(["node-root", "node-sub"]);

    expect(collectVisibleTurns(sortedNodes, null).map((row) => row.turn.turnId)).toEqual([
      "new",
      "sub-1",
      "old",
    ]);
    expect(collectVisibleTurns(sortedNodes, "node-sub").map((row) => row.turn.turnId)).toEqual([
      "sub-1",
    ]);
  });

  it("computes normalized stacked bar shares for a turn", () => {
    const turn = makeTurn({
      totalTokens: 1_000,
      totals: {
        uncachedInputTokens: 200,
        cachedInputTokens: 500,
        cacheCreationTokens: 100,
        outputTokens: 200,
        reasoningTokens: 0,
      },
    });
    expect(computeTurnBarShares(turn, 2_000)).toEqual({
      totalRatio: 0.5,
      uncachedInputShare: 0.2,
      cachedInputShare: 0.5,
      cacheWriteShare: 0.1,
      outputShare: 0.2,
    });
    expect(computeTurnBarShares(makeTurn({ totalTokens: 0 }), 0).totalRatio).toBe(0);
    // Unused import guard for EnvironmentId if referenced in fixtures
    expect(EnvironmentId.make("env-1")).toBe("env-1");
  });
});
