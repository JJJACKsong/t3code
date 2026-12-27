import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import type {
  OrchestrationV2ThreadTokenAnalytics,
  ThreadTokenAggregateSummary,
  ThreadTokenAnalyticsNode,
  ThreadTokenModelBreakdown,
  ThreadTokenTurnEntry,
  UsageTokenTotals,
} from "@t3tools/contracts/usage";
import { formatTokens } from "@t3tools/shared/usageFormat";

export type ThreadTokenAnalyticsScope = "all" | "self" | "subagents";
export type ContextUsageTone = "normal" | "warning" | "error";

export interface MobileContextPillModel {
  readonly hasSnapshot: boolean;
  readonly ringPercent: number | null;
  readonly tone: ContextUsageTone;
  readonly usedTokens: number | null;
  readonly maxTokens: number | null;
  readonly remainingTokens: number | null;
  readonly usedPercent: number | null;
  readonly autoCompactThreshold: number | null;
  readonly autoCompactPercent: number | null;
  readonly compactLabel: string | null;
}

export interface HeroContextCardModel {
  readonly title: string;
  readonly usedTokens: number;
  readonly maxTokens: number | null;
  readonly usedPercent: number | null;
  readonly tone: ContextUsageTone;
  readonly autoCompactThreshold: number | null;
  readonly autoCompactPercent: number | null;
  readonly isPeakFallback: boolean;
}

export interface VisibleTurnRow {
  readonly key: string;
  readonly nodeId: string;
  readonly nodeTitle: string;
  readonly turn: ThreadTokenTurnEntry;
}

export interface TurnBarShares {
  readonly totalRatio: number;
  readonly uncachedInputShare: number;
  readonly cachedInputShare: number;
  readonly cacheWriteShare: number;
  readonly outputShare: number;
}

function nonNegativeFinite(value: number | null | undefined): number | null {
  return value !== null && value !== undefined && Number.isFinite(value) && value >= 0
    ? value
    : null;
}

function positiveFinite(value: number | null | undefined): number | null {
  return value !== null && value !== undefined && Number.isFinite(value) && value > 0
    ? value
    : null;
}

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, value));
}

export function resolveContextUsageTone(percent: number | null): ContextUsageTone {
  if (percent === null || !Number.isFinite(percent)) return "normal";
  if (percent >= 85) return "error";
  if (percent >= 70) return "warning";
  return "normal";
}

export function resolveContextUsagePercent(
  usedTokens: number | null | undefined,
  maxTokens: number | null | undefined,
): number | null {
  const used = nonNegativeFinite(usedTokens);
  const max = positiveFinite(maxTokens);
  if (used === null || max === null) return null;
  return clampPercent((used / max) * 100);
}

export function buildContextWindowPillModel(
  snapshot: ContextWindowSnapshot | null | undefined,
): MobileContextPillModel {
  if (snapshot === null || snapshot === undefined) {
    return {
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
    };
  }

  const usedTokens = nonNegativeFinite(snapshot.usedTokens) ?? 0;
  const maxTokens = positiveFinite(snapshot.maxTokens);
  const usedPercent = resolveContextUsagePercent(usedTokens, maxTokens);
  const remainingTokens = maxTokens === null ? null : Math.max(0, maxTokens - usedTokens);
  const autoCompactThreshold = positiveFinite(snapshot.autoCompactThreshold);
  const autoCompactPercent =
    autoCompactThreshold === null || maxTokens === null
      ? null
      : clampPercent((autoCompactThreshold / maxTokens) * 100);

  const compactLabel =
    maxTokens === null
      ? formatTokens(usedTokens)
      : `${formatTokens(usedTokens)} / ${formatTokens(maxTokens)}${
          usedPercent === null ? "" : ` · ${Math.round(usedPercent)}%`
        }`;

  return {
    hasSnapshot: true,
    ringPercent: usedPercent,
    tone: resolveContextUsageTone(usedPercent),
    usedTokens,
    maxTokens,
    remainingTokens,
    usedPercent,
    autoCompactThreshold,
    autoCompactPercent,
    compactLabel,
  };
}

/** A context's size as its maker gives it: 1,048,576 tokens are "1M". */
function contextSize(tokens: number): string {
  const short = (amount: number) => String(Math.round(amount * 10) / 10);
  if (tokens < 1_000) return short(tokens);
  // Rounds up to 1M rather than to 1000K.
  return tokens < 999_950 ? `${short(tokens / 1_000)}K` : `${short(tokens / 1_000_000)}M`;
}

/** "42%/1M": how much of the context is used and how large it is, or null while neither is known. */
export function contextUsageLabel(
  model: Pick<MobileContextPillModel, "usedPercent" | "usedTokens" | "maxTokens">,
): { readonly text: string; readonly used: string | null; readonly size: string | null } | null {
  const used =
    model.usedPercent === null || !model.usedTokens
      ? null
      : `${Math.max(1, Math.round(model.usedPercent))}%`;
  const size = model.maxTokens === null ? null : contextSize(model.maxTokens);
  if (size === null) return used === null ? null : { text: used, used, size };
  return { text: `${used ?? "--%"}/${size}`, used, size };
}

export function selectScopeSummary(
  data: OrchestrationV2ThreadTokenAnalytics,
  scope: ThreadTokenAnalyticsScope,
): ThreadTokenAggregateSummary {
  if (scope === "self") return data.summary.self;
  if (scope === "subagents") return data.summary.subagents;
  return data.summary.total;
}

export function computeSummaryCacheHitRate(
  summary: Pick<ThreadTokenAggregateSummary, "totals" | "cacheHitRate">,
): number {
  if (
    summary.cacheHitRate !== null &&
    summary.cacheHitRate !== undefined &&
    Number.isFinite(summary.cacheHitRate)
  ) {
    return Math.min(1, Math.max(0, summary.cacheHitRate));
  }
  const totals = summary.totals;
  const inputDenominator =
    totals.uncachedInputTokens + totals.cachedInputTokens + totals.cacheCreationTokens;
  if (inputDenominator <= 0) return 0;
  return Math.min(1, Math.max(0, totals.cachedInputTokens / inputDenominator));
}

export function totalInputTokens(totals: UsageTokenTotals): number {
  return totals.uncachedInputTokens + totals.cachedInputTokens + totals.cacheCreationTokens;
}

export function isThreadTokenAnalyticsEmpty(data: OrchestrationV2ThreadTokenAnalytics): boolean {
  const { total } = data.summary;
  if (total.totalTokens > 0 || total.costUsd > 0 || total.turnCount > 0) return false;
  return data.nodes.every((node) => node.turns.length === 0 && node.contextWindow === null);
}

export function sortMobileModelBreakdown(
  byModel: ReadonlyArray<ThreadTokenModelBreakdown>,
): ThreadTokenModelBreakdown[] {
  return [...byModel].sort(
    (left, right) =>
      right.totalTokens - left.totalTokens ||
      right.costUsd - left.costUsd ||
      left.model.localeCompare(right.model),
  );
}

export function sortMobileAnalyticsNodes(
  nodes: ReadonlyArray<ThreadTokenAnalyticsNode>,
  requestedThreadId: string,
): ThreadTokenAnalyticsNode[] {
  return [...nodes].sort((left, right) => {
    const leftRoot = left.threadId === requestedThreadId || left.parentNodeId === null ? 1 : 0;
    const rightRoot = right.threadId === requestedThreadId || right.parentNodeId === null ? 1 : 0;
    if (leftRoot !== rightRoot) return rightRoot - leftRoot;
    return (
      right.subtreeTotalTokens - left.subtreeTotalTokens ||
      right.subtreeCostUsd - left.subtreeCostUsd ||
      left.title.localeCompare(right.title)
    );
  });
}

export function resolveHeroContextCard(
  data: OrchestrationV2ThreadTokenAnalytics,
  scope: ThreadTokenAnalyticsScope,
  focusedNodeId: string | null,
): HeroContextCardModel | null {
  const focusedNode =
    focusedNodeId !== null
      ? (data.nodes.find((node) => node.nodeId === focusedNodeId) ?? null)
      : null;
  const selfNode =
    data.nodes.find((node) => node.threadId === data.requestedThreadId) ??
    data.nodes.find((node) => node.parentNodeId === null) ??
    data.nodes[0] ??
    null;
  const targetNode = focusedNode ?? (scope !== "subagents" ? selfNode : null);

  if (targetNode?.contextWindow) {
    const usedTokens = nonNegativeFinite(targetNode.contextWindow.usedTokens) ?? 0;
    const maxTokens = positiveFinite(targetNode.contextWindow.maxTokens);
    const usedPercent =
      resolveContextUsagePercent(usedTokens, maxTokens) ??
      (targetNode.contextWindow.usedPercentage !== null &&
      Number.isFinite(targetNode.contextWindow.usedPercentage)
        ? clampPercent(targetNode.contextWindow.usedPercentage)
        : null);
    const autoCompactThreshold = positiveFinite(targetNode.contextWindow.autoCompactThreshold);
    const autoCompactPercent =
      autoCompactThreshold === null || maxTokens === null
        ? null
        : clampPercent((autoCompactThreshold / maxTokens) * 100);
    return {
      title: targetNode.title,
      usedTokens,
      maxTokens,
      usedPercent,
      tone: resolveContextUsageTone(usedPercent),
      autoCompactThreshold,
      autoCompactPercent,
      isPeakFallback: false,
    };
  }

  const summary = selectScopeSummary(data, scope);
  const peakTokens = nonNegativeFinite(focusedNode?.contextPeakTokens ?? summary.contextPeakTokens);
  const peakMax = positiveFinite(summary.contextMaxTokens);
  if (peakTokens === null && peakMax === null) return null;
  const safePeak = peakTokens ?? 0;
  const usedPercent = resolveContextUsagePercent(safePeak, peakMax);
  return {
    title: focusedNode?.title ?? "",
    usedTokens: safePeak,
    maxTokens: peakMax,
    usedPercent,
    tone: resolveContextUsageTone(usedPercent),
    autoCompactThreshold: null,
    autoCompactPercent: null,
    isPeakFallback: true,
  };
}

function turnTimestampMs(turn: ThreadTokenTurnEntry): number {
  const raw = turn.completedAt ?? turn.startedAt;
  if (!raw) return 0;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function collectVisibleTurns(
  nodes: ReadonlyArray<ThreadTokenAnalyticsNode>,
  focusedNodeId: string | null,
): VisibleTurnRow[] {
  const selectedNodes =
    focusedNodeId === null ? nodes : nodes.filter((node) => node.nodeId === focusedNodeId);

  const rows: VisibleTurnRow[] = [];
  for (const node of selectedNodes) {
    for (const turn of node.turns) {
      rows.push({
        key: `${node.nodeId}:${turn.turnId}:${turn.ordinal}`,
        nodeId: node.nodeId,
        nodeTitle: node.title,
        turn,
      });
    }
  }

  rows.sort((left, right) => {
    const timeDiff = turnTimestampMs(right.turn) - turnTimestampMs(left.turn);
    if (timeDiff !== 0) return timeDiff;
    const runDiff = (right.turn.runOrdinal ?? 0) - (left.turn.runOrdinal ?? 0);
    if (runDiff !== 0) return runDiff;
    return right.turn.ordinal - left.turn.ordinal;
  });

  return rows;
}

export function computeTurnBarShares(
  turn: ThreadTokenTurnEntry,
  maxTurnTokens: number,
): TurnBarShares {
  const total = Math.max(0, turn.totalTokens);
  const safeMax = Number.isFinite(maxTurnTokens) && maxTurnTokens > 0 ? maxTurnTokens : 0;
  const totalRatio = safeMax === 0 || total === 0 ? 0 : Math.min(1, total / safeMax);
  if (total <= 0) {
    return {
      totalRatio: 0,
      uncachedInputShare: 0,
      cachedInputShare: 0,
      cacheWriteShare: 0,
      outputShare: 0,
    };
  }
  return {
    totalRatio,
    uncachedInputShare: Math.max(0, turn.totals.uncachedInputTokens) / total,
    cachedInputShare: Math.max(0, turn.totals.cachedInputTokens) / total,
    cacheWriteShare: Math.max(0, turn.totals.cacheCreationTokens) / total,
    outputShare: Math.max(0, turn.totals.outputTokens) / total,
  };
}
