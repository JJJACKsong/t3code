import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type {
  OrchestrationV2ThreadTokenAnalytics,
  ThreadTokenAggregateSummary,
  ThreadTokenAnalyticsNode,
  ThreadTokenModelBreakdown,
} from "@t3tools/contracts/usage";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { formatCount, formatPercent, formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import { msg, type Msg, useGT, useLocale, useMessages } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { ScreenScrollView, ScreenScrollViewSurface } from "../../components/ui/ScreenScrollView";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { cn } from "../../lib/cn";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentQuery } from "../../state/query";
import {
  collectVisibleTurns,
  computeSummaryCacheHitRate,
  computeTurnBarShares,
  isThreadTokenAnalyticsEmpty,
  resolveHeroContextCard,
  sortMobileAnalyticsNodes,
  sortMobileModelBreakdown,
  totalInputTokens,
  type ContextUsageTone,
  type HeroContextCardModel,
  type ThreadTokenAnalyticsScope,
  type VisibleTurnRow,
} from "./thread-token-analytics";
import { ProviderIcon } from "../../components/ProviderIcon";
import { useAndroidPhone } from "../layout/useAndroidPhone";
import { CompactContext } from "../threads/phone/CompactContext";
import {
  PROVIDER_LABEL,
  usageProviderDriver,
  usageProviderKind,
  useUsageMixColors,
} from "./usageProviders";

export type ThreadTokenAnalyticsParams = {
  readonly environmentId: string;
  readonly threadId: string;
  readonly threadTitle?: string;
};

const INITIAL_VISIBLE_TURNS = 10;

const SCOPE_OPTIONS = [
  { value: "all", label: msg({ context: "thread token analytics scope tab" })`Total` },
  { value: "self", label: msg({ context: "thread token analytics scope tab" })`Main` },
  { value: "subagents", label: msg({ context: "thread token analytics scope tab" })`Subagents` },
] as const satisfies readonly { value: ThreadTokenAnalyticsScope; label: string | Msg }[];

const TONE_FILL_CLASS: Record<ContextUsageTone, string> = {
  normal: "bg-primary",
  warning: "bg-warning-foreground",
  error: "bg-danger-foreground",
};

const TONE_TEXT_CLASS: Record<ContextUsageTone, string> = {
  normal: "text-foreground",
  warning: "text-warning-foreground",
  error: "text-danger-foreground",
};

const useCardClass = () =>
  useAndroidPhone()
    ? "gap-3 rounded-[28px] bg-card p-5"
    : "gap-3 rounded-xl border border-border-subtle bg-card p-4";

function MetricTile(props: {
  readonly label: string;
  readonly value: string;
  readonly detail: string;
}) {
  const lines = useAndroidPhone() ? 2 : 1;
  return (
    <View className="flex-1 rounded-lg border border-border-subtle bg-screen px-3 py-2.5">
      <Text className="text-xs text-foreground-muted" numberOfLines={lines}>
        {props.label}
      </Text>
      <Text
        className="mt-1 text-base font-t3-semibold tabular-nums text-foreground"
        numberOfLines={1}
      >
        {props.value}
      </Text>
      <Text className="mt-0.5 text-[11px] tabular-nums text-foreground-muted" numberOfLines={lines}>
        {props.detail}
      </Text>
    </View>
  );
}

function HeroContextCard(props: {
  readonly hero: HeroContextCardModel | null;
  readonly summary: ThreadTokenAggregateSummary;
  readonly hasFocusedNode: boolean;
  readonly locale: string | undefined;
  /** What the user can do about the context, below how full it is. */
  readonly action: ReactNode;
}) {
  const cardClass = useCardClass();
  const gt = useGT();
  const { hero, summary, locale } = props;
  const inputTotal = totalInputTokens(summary.totals);
  const cacheHitRate = computeSummaryCacheHitRate(summary);
  const fillPercent =
    hero === null || hero === undefined || hero.usedPercent === null ? 0 : hero.usedPercent;

  const contextHeadline = hero?.isPeakFallback ? gt`Peak context` : gt`Context window`;
  const contextValue = hero
    ? hero.maxTokens !== null
      ? `${formatTokens(hero.usedTokens)} / ${formatTokens(hero.maxTokens)}${
          hero.usedPercent !== null ? ` · ${Math.round(hero.usedPercent)}%` : ""
        }`
      : formatTokens(hero.usedTokens)
    : null;

  return (
    <View testID="thread-token-analytics-hero" className={cardClass}>
      {hero ? (
        <View className="gap-2">
          <View className="flex-row flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
            <View className="min-w-0 flex-1 flex-row items-center gap-1.5">
              <Text className="text-sm font-t3-semibold text-foreground" numberOfLines={1}>
                {contextHeadline}
              </Text>
              {props.hasFocusedNode && hero.title.length > 0 ? (
                <Text className="shrink text-xs text-foreground-muted" numberOfLines={1}>
                  · {hero.title}
                </Text>
              ) : null}
            </View>
            {contextValue ? (
              <Text
                className={cn("text-xs font-t3-semibold tabular-nums", TONE_TEXT_CLASS[hero.tone])}
              >
                {contextValue}
              </Text>
            ) : null}
          </View>
          <View className="relative h-2.5 w-full overflow-hidden rounded-full bg-subtle">
            <View
              className={cn("h-full rounded-full", TONE_FILL_CLASS[hero.tone])}
              style={{ width: `${fillPercent}%` }}
            />
            {hero.autoCompactPercent !== null ? (
              <View
                testID="thread-token-analytics-compact-marker"
                className="absolute top-0 bottom-0 w-0.5 bg-foreground"
                style={{ left: `${hero.autoCompactPercent}%` }}
              />
            ) : null}
          </View>
          {hero.autoCompactThreshold !== null ? (
            <Text className="text-[11px] text-foreground-muted">
              {gt`Auto-compacts near ${{ threshold: formatTokens(hero.autoCompactThreshold) }}`}
            </Text>
          ) : hero.isPeakFallback ? (
            <Text className="text-[11px] text-foreground-muted">
              {gt`Showing peak recorded context from turns.`}
            </Text>
          ) : null}
          {props.action}
        </View>
      ) : null}

      <View className="gap-2.5">
        <View className="flex-row gap-2.5">
          <MetricTile
            label={gt`Input tokens`}
            value={formatTokens(inputTotal)}
            detail={gt`${{ uncached: formatTokens(summary.totals.uncachedInputTokens) }} uncached`}
          />
          <MetricTile
            label={gt`Output tokens`}
            value={formatTokens(summary.totals.outputTokens)}
            detail={gt`${{ count: formatCount(summary.turnCount, locale) }} turns`}
          />
        </View>
        <View className="flex-row gap-2.5">
          <MetricTile
            label={gt`Cache hit`}
            value={formatPercent(cacheHitRate)}
            detail={gt`${{ cached: formatTokens(summary.totals.cachedInputTokens) }} cached`}
          />
          <MetricTile
            label={gt`Est. cost`}
            value={formatUsd(summary.costUsd, locale)}
            detail={
              summary.cacheSavingsUsd > 0
                ? gt`Saved ${{ amount: formatUsd(summary.cacheSavingsUsd, locale) }}`
                : gt`Estimated in USD`
            }
          />
        </View>
      </View>
    </View>
  );
}

function ModelBreakdownCard(props: {
  readonly models: ReadonlyArray<ThreadTokenModelBreakdown>;
  readonly locale: string | undefined;
}) {
  const cardClass = useCardClass();
  const gt = useGT();
  const phone = useAndroidPhone();
  if (props.models.length === 0) return null;
  const maxTokens = Math.max(1, ...props.models.map((item) => item.totalTokens));

  return (
    <View testID="thread-token-analytics-models" className={cardClass}>
      <View className="flex-row items-center justify-between gap-2">
        <Text className="text-sm font-t3-semibold text-foreground">{gt`Models`}</Text>
        <Text className="text-xs tabular-nums text-foreground-muted">
          {formatCount(props.models.length, props.locale)}
        </Text>
      </View>
      <View className="gap-3">
        {props.models.map((item) => {
          const shareRatio = Math.min(1, Math.max(0, item.totalTokens / maxTokens));
          const kind = usageProviderKind(item.provider);
          const cacheHitRate = computeSummaryCacheHitRate({
            totals: item.totalTotals,
            cacheHitRate: item.cacheHitRate,
          });
          return (
            <View key={`${item.provider}:${item.model}`} className="gap-1.5">
              <View className="flex-row items-center justify-between gap-2">
                <Text
                  className="min-w-0 flex-1 text-sm font-t3-medium text-foreground"
                  numberOfLines={2}
                >
                  {item.model}
                </Text>
                <Text className="text-sm font-t3-semibold tabular-nums text-foreground">
                  {formatUsd(item.costUsd, props.locale)}
                </Text>
              </View>
              <View className="h-1.5 w-full overflow-hidden rounded-full bg-subtle">
                <View
                  className="h-full rounded-full bg-primary"
                  style={{ width: `${Math.round(shareRatio * 100)}%` }}
                />
              </View>
              <View className="flex-row items-center justify-between gap-2">
                {phone ? (
                  <ProviderIcon
                    provider={kind ? usageProviderDriver(kind) : item.provider}
                    size={16}
                  />
                ) : null}
                <Text
                  className="min-w-0 flex-1 text-xs text-foreground-muted"
                  numberOfLines={phone ? 2 : 1}
                >
                  {gt`${{ provider: kind ? PROVIDER_LABEL[kind] : item.provider }} · ${{ turns: formatCount(item.turnCount, props.locale) }} turns · ${{ cache: formatPercent(cacheHitRate) }} cache`}
                </Text>
                <Text className="text-xs tabular-nums text-foreground-muted">
                  {formatTokens(item.totalTokens)}
                </Text>
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );
}

function NodesBreakdownCard(props: {
  readonly nodes: ReadonlyArray<ThreadTokenAnalyticsNode>;
  readonly focusedNodeId: string | null;
  readonly onToggleNode: (nodeId: string) => void;
  readonly onClearFilter: () => void;
  readonly locale: string | undefined;
}) {
  const cardClass = useCardClass();
  const phone = useAndroidPhone();
  const gt = useGT();
  const resolve = useMessages();

  return (
    <View testID="thread-token-analytics-nodes" className={cardClass}>
      <View className="flex-row items-center justify-between gap-2">
        <Text className="text-sm font-t3-semibold text-foreground">{gt`Threads & subagents`}</Text>
        {props.focusedNodeId !== null ? (
          <Pressable
            accessibilityRole="button"
            onPress={props.onClearFilter}
            hitSlop={phone ? 10 : undefined}
            className={
              phone
                ? "min-h-8 justify-center rounded-full bg-subtle px-3 active:opacity-75"
                : "rounded-md bg-subtle px-2 py-1 active:opacity-75"
            }
          >
            <Text className="text-xs font-t3-medium text-foreground">{gt`Clear filter`}</Text>
          </Pressable>
        ) : (
          <Text className="text-xs text-foreground-muted">{gt`Tap to filter turns`}</Text>
        )}
      </View>
      <View className="gap-2">
        {props.nodes.map((node) => {
          const selected = props.focusedNodeId === node.nodeId;
          const durationText =
            node.durationMs !== null ? formatDuration(node.durationMs, resolve) : null;
          return (
            <Pressable
              key={node.nodeId}
              testID={`analytics-node-${node.nodeId}`}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() => props.onToggleNode(node.nodeId)}
              className={cn(
                "flex-row items-center justify-between gap-3 px-3 py-2.5 active:opacity-80",
                phone ? "rounded-2xl" : "rounded-lg border",
                phone
                  ? selected
                    ? "bg-subtle-strong"
                    : "bg-subtle"
                  : selected
                    ? "border-primary bg-subtle"
                    : "border-border-subtle bg-screen",
              )}
            >
              <View className="min-w-0 flex-1 gap-0.5">
                <Text className="text-sm font-t3-medium text-foreground" numberOfLines={2}>
                  {node.title}
                </Text>
                <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                  {durationText
                    ? gt`${{ turns: formatCount(node.turnCount, props.locale) }} turns · ${{ duration: durationText }}`
                    : gt`${{ turns: formatCount(node.turnCount, props.locale) }} turns`}
                </Text>
              </View>
              <View className="items-end">
                <Text className="text-sm font-t3-semibold tabular-nums text-foreground">
                  {formatUsd(node.costUsd, props.locale)}
                </Text>
                <Text className="text-xs tabular-nums text-foreground-muted">
                  {formatTokens(node.totalTokens)}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function TurnBreakdownCard(props: {
  readonly turns: ReadonlyArray<VisibleTurnRow>;
  readonly showAllTurns: boolean;
  readonly onToggleShowAll: () => void;
  readonly showNodeTitles: boolean;
  readonly locale: string | undefined;
}) {
  const cardClass = useCardClass();
  const gt = useGT();
  const resolve = useMessages();
  const mixColors = useUsageMixColors();

  if (props.turns.length === 0) return null;

  const visibleTurns = props.showAllTurns
    ? props.turns
    : props.turns.slice(0, INITIAL_VISIBLE_TURNS);
  const maxTurnTokens = Math.max(1, ...props.turns.map((row) => row.turn.totalTokens));
  const hasMoreTurns = props.turns.length > INITIAL_VISIBLE_TURNS;

  return (
    <View testID="thread-token-analytics-turns" className={cardClass}>
      <View className="flex-row items-center justify-between gap-2">
        <Text className="text-sm font-t3-semibold text-foreground">{gt`Turns`}</Text>
        <Text className="text-xs tabular-nums text-foreground-muted">
          {formatCount(props.turns.length, props.locale)}
        </Text>
      </View>

      <View className="flex-row flex-wrap items-center gap-x-3 gap-y-1">
        <View className="flex-row items-center gap-1.5">
          <View className="h-2 w-2 rounded-full" style={{ backgroundColor: mixColors.input }} />
          <Text className="text-[11px] text-foreground-muted">{gt({
            context: "input tokens",
          })`Input`}</Text>
        </View>
        <View className="flex-row items-center gap-1.5">
          <View className="h-2 w-2 rounded-full" style={{ backgroundColor: mixColors.cacheRead }} />
          <Text className="text-[11px] text-foreground-muted">{gt`Cache read`}</Text>
        </View>
        <View className="flex-row items-center gap-1.5">
          <View
            className="h-2 w-2 rounded-full"
            style={{ backgroundColor: mixColors.cacheWrite }}
          />
          <Text className="text-[11px] text-foreground-muted">{gt`Cache write`}</Text>
        </View>
        <View className="flex-row items-center gap-1.5">
          <View className="h-2 w-2 rounded-full" style={{ backgroundColor: mixColors.output }} />
          <Text className="text-[11px] text-foreground-muted">{gt({
            context: "output tokens",
          })`Output`}</Text>
        </View>
      </View>

      <View className="gap-3">
        {visibleTurns.map((row) => {
          const { turn } = row;
          const shares = computeTurnBarShares(turn, maxTurnTokens);
          const durationText =
            turn.durationMs !== null ? formatDuration(turn.durationMs, resolve) : null;
          const barWidthPercent = Math.round(shares.totalRatio * 100);
          return (
            <View
              key={row.key}
              className="gap-1.5 border-t border-border-subtle pt-3 first:border-t-0 first:pt-0"
            >
              <View className="flex-row items-center justify-between gap-2">
                <View className="min-w-0 flex-1 flex-row items-center gap-1.5">
                  <Text className="text-xs font-t3-semibold tabular-nums text-foreground">
                    #{turn.ordinal}
                  </Text>
                  {props.showNodeTitles && row.nodeTitle.length > 0 ? (
                    <Text className="shrink text-xs text-foreground-secondary" numberOfLines={1}>
                      {row.nodeTitle}
                    </Text>
                  ) : null}
                  {durationText ? (
                    <Text className="text-xs tabular-nums text-foreground-muted">
                      · {durationText}
                    </Text>
                  ) : null}
                </View>
                <View className="flex-row items-center gap-2">
                  <Text className="text-xs tabular-nums text-foreground-muted">
                    {formatTokens(turn.totalTokens)}
                  </Text>
                  <Text className="text-xs font-t3-semibold tabular-nums text-foreground">
                    {formatUsd(turn.costUsd, props.locale)}
                  </Text>
                </View>
              </View>

              <View className="h-2 w-full overflow-hidden rounded-full bg-subtle">
                {barWidthPercent > 0 ? (
                  <View className="h-full flex-row" style={{ width: `${barWidthPercent}%` }}>
                    {shares.uncachedInputShare > 0 ? (
                      <View
                        style={{
                          flex: shares.uncachedInputShare,
                          backgroundColor: mixColors.input,
                        }}
                      />
                    ) : null}
                    {shares.cachedInputShare > 0 ? (
                      <View
                        style={{
                          flex: shares.cachedInputShare,
                          backgroundColor: mixColors.cacheRead,
                        }}
                      />
                    ) : null}
                    {shares.cacheWriteShare > 0 ? (
                      <View
                        style={{
                          flex: shares.cacheWriteShare,
                          backgroundColor: mixColors.cacheWrite,
                        }}
                      />
                    ) : null}
                    {shares.outputShare > 0 ? (
                      <View
                        style={{
                          flex: shares.outputShare,
                          backgroundColor: mixColors.output,
                        }}
                      />
                    ) : null}
                  </View>
                ) : null}
              </View>

              <View className="flex-row flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
                <Text className="text-[11px] tabular-nums text-foreground-muted">
                  {gt`In ${{ input: formatTokens(turn.totals.uncachedInputTokens) }} · Cache ${{ cached: formatTokens(turn.totals.cachedInputTokens) }} · Out ${{ output: formatTokens(turn.totals.outputTokens) }}`}
                </Text>
                {turn.contextUsedTokens !== null ? (
                  <Text className="text-[11px] tabular-nums text-foreground-muted">
                    {gt`Context ${{ tokens: formatTokens(turn.contextUsedTokens) }}`}
                  </Text>
                ) : null}
              </View>
            </View>
          );
        })}
      </View>

      {hasMoreTurns ? (
        <Button
          tone="secondary"
          size="compact"
          label={
            props.showAllTurns
              ? gt`Show recent`
              : gt`Show all (${{ count: formatCount(props.turns.length, props.locale) }})`
          }
          onPress={props.onToggleShowAll}
        />
      ) : null}
    </View>
  );
}

function AnalyticsContentBody(props: {
  readonly threadRef: ScopedThreadRef;
  readonly data: OrchestrationV2ThreadTokenAnalytics;
  readonly scope: ThreadTokenAnalyticsScope;
  readonly onSelectScope: (scope: ThreadTokenAnalyticsScope) => void;
  readonly focusedNodeId: string | null;
  readonly onToggleNode: (nodeId: string) => void;
  readonly onClearFilter: () => void;
  readonly showAllTurns: boolean;
  readonly onToggleShowAll: () => void;
  readonly refreshError: string | null;
  readonly locale: string | undefined;
}) {
  const resolve = useMessages();
  const phone = useAndroidPhone();
  const { data } = props;
  const hasSubagents = data.summary.subagentCount > 0;
  const effectiveScope: ThreadTokenAnalyticsScope = hasSubagents ? props.scope : "all";
  const scopeOptions = SCOPE_OPTIONS.map((option) => ({
    ...option,
    label: resolve(option.label),
  }));

  const sortedNodes = sortMobileAnalyticsNodes(data.nodes, data.requestedThreadId);
  const effectiveFocusedNodeId =
    props.focusedNodeId !== null && sortedNodes.some((node) => node.nodeId === props.focusedNodeId)
      ? props.focusedNodeId
      : null;

  const focusedNode =
    effectiveFocusedNodeId !== null
      ? (sortedNodes.find((node) => node.nodeId === effectiveFocusedNodeId) ?? null)
      : null;

  const summaryForCards: ThreadTokenAggregateSummary = focusedNode
    ? {
        totals: focusedNode.totals,
        otherInputTokens: focusedNode.otherInputTokens,
        otherOutputTokens: focusedNode.otherOutputTokens,
        totalTokens: focusedNode.totalTokens,
        cacheHitRate: focusedNode.cacheHitRate,
        costUsd: focusedNode.costUsd,
        cacheSavingsUsd: focusedNode.cacheSavingsUsd,
        costSource: focusedNode.costSource,
        turnCount: focusedNode.turnCount,
        measuredTurnCount: focusedNode.measuredTurnCount,
        durationMs: focusedNode.durationMs ?? 0,
        contextPeakTokens: focusedNode.contextPeakTokens,
        contextMaxTokens:
          focusedNode.contextWindow?.maxTokens ?? data.summary.total.contextMaxTokens,
      }
    : effectiveScope === "self"
      ? data.summary.self
      : effectiveScope === "subagents"
        ? data.summary.subagents
        : data.summary.total;

  const hero = resolveHeroContextCard(data, effectiveScope, effectiveFocusedNodeId);
  const sortedModels = sortMobileModelBreakdown(data.byModel);
  const visibleTurns = collectVisibleTurns(sortedNodes, effectiveFocusedNodeId);
  const showNodesCard = sortedNodes.length > 1 || hasSubagents;

  return (
    <View className="gap-4">
      {props.refreshError ? (
        <View className="rounded-xl border border-danger-border bg-danger px-3.5 py-2.5">
          <Text className="text-xs text-danger-foreground">{props.refreshError}</Text>
        </View>
      ) : null}

      {hasSubagents ? (
        <SegmentedControl
          variant="card"
          size="compact"
          role="tab"
          options={scopeOptions}
          selected={effectiveScope}
          onSelect={props.onSelectScope}
        />
      ) : null}

      <HeroContextCard
        hero={hero}
        summary={summaryForCards}
        hasFocusedNode={effectiveFocusedNodeId !== null}
        locale={props.locale}
        action={
          phone && effectiveFocusedNodeId === null && effectiveScope !== "subagents" ? (
            <CompactContext threadRef={props.threadRef} />
          ) : null
        }
      />

      <ModelBreakdownCard models={sortedModels} locale={props.locale} />

      {showNodesCard ? (
        <NodesBreakdownCard
          nodes={sortedNodes}
          focusedNodeId={effectiveFocusedNodeId}
          onToggleNode={props.onToggleNode}
          onClearFilter={props.onClearFilter}
          locale={props.locale}
        />
      ) : null}

      <TurnBreakdownCard
        turns={visibleTurns}
        showAllTurns={props.showAllTurns}
        onToggleShowAll={props.onToggleShowAll}
        showNodeTitles={sortedNodes.length > 1 && effectiveFocusedNodeId === null}
        locale={props.locale}
      />
    </View>
  );
}

export function ThreadTokenAnalyticsScreen({
  route,
}: StaticScreenProps<ThreadTokenAnalyticsParams>) {
  const gt = useGT();
  const locale = useLocale();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const [scope, setScope] = useState<ThreadTokenAnalyticsScope>("all");
  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(null);
  const [showAllTurns, setShowAllTurns] = useState(false);

  const environmentId = EnvironmentId.make(route.params.environmentId);
  const threadId = ThreadId.make(route.params.threadId);
  const query = useEnvironmentQuery(
    orchestrationEnvironment.threadTokenAnalytics({
      environmentId,
      input: { threadId, includeSubagents: true },
    }),
  );

  const isRefreshing = query.isPending && query.data !== null;
  const isInitialLoading = query.isPending && query.data === null;
  const isEmpty = query.data !== null && isThreadTokenAnalyticsEmpty(query.data);

  return (
    <View className="flex-1 bg-screen">
      <AppBar
        title={gt`Token analytics`}
        subtitle={route.params.threadTitle ?? null}
        onBack={navigation.canGoBack() ? () => navigation.goBack() : undefined}
        refresh={{
          accessibilityLabel: gt`Refresh token analytics`,
          disabled: query.isPending,
          onPress: query.refresh,
        }}
        hideBottomBorder
      />
      <ScreenScrollViewSurface value="bg-screen">
        <ScreenContent surface="screen">
          {isInitialLoading ? (
            <View
              testID="thread-token-analytics-loading"
              className="flex-1 items-center justify-center gap-3 px-6 py-12"
            >
              <AppActivityIndicator />
              <Text className="text-sm text-foreground-muted">{gt`Loading token analytics…`}</Text>
            </View>
          ) : (
            <ScreenScrollView
              contentInsetAdjustmentBehavior="automatic"
              showsVerticalScrollIndicator={false}
              className="flex-1"
              contentContainerClassName="gap-4 px-4 pt-4"
              contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 20) + 16 }}
              refreshControl={
                <RefreshControl refreshing={isRefreshing} onRefresh={query.refresh} />
              }
            >
              {query.error !== null && query.data === null ? (
                <View testID="thread-token-analytics-error">
                  <EmptyState
                    variant="card"
                    title={gt`Could not load token analytics`}
                    detail={query.error}
                    actionLabel={gt`Retry`}
                    onAction={query.refresh}
                  />
                </View>
              ) : isEmpty || query.data === null ? (
                <View testID="thread-token-analytics-empty">
                  <EmptyState
                    variant="card"
                    title={gt`No token usage yet`}
                    detail={gt`Token counts and costs will appear here after the first turn runs.`}
                  />
                </View>
              ) : (
                <AnalyticsContentBody
                  threadRef={{ environmentId, threadId }}
                  data={query.data}
                  scope={scope}
                  onSelectScope={setScope}
                  focusedNodeId={focusedNodeId}
                  onToggleNode={(nodeId) =>
                    setFocusedNodeId((current) => (current === nodeId ? null : nodeId))
                  }
                  onClearFilter={() => setFocusedNodeId(null)}
                  showAllTurns={showAllTurns}
                  onToggleShowAll={() => setShowAllTurns((current) => !current)}
                  refreshError={query.error}
                  locale={locale}
                />
              )}
            </ScreenScrollView>
          )}
        </ScreenContent>
      </ScreenScrollViewSurface>
    </View>
  );
}
