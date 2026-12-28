import { useAndroidPhone } from "../layout/useAndroidPhone";
import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import { useGT } from "gt-react-native";
import { Keyboard, Pressable, StyleSheet, View } from "react-native";
import Svg, { Circle } from "react-native-svg";
import { useResolveClassNames } from "uniwind";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import {
  buildContextWindowPillModel,
  type ContextUsageTone,
} from "../usage/thread-token-analytics";

const RING_SIZE = 14;
const RING_RADIUS = 5;
const RING_STROKE_WIDTH = 2;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

const LABEL_TONE_CLASS: Record<ContextUsageTone, string> = {
  normal: "text-foreground-secondary",
  warning: "text-warning-foreground",
  error: "text-danger-foreground",
};

function resolvedColor(style: ReturnType<typeof useResolveClassNames>): string {
  return String((StyleSheet.flatten(style) as Record<string, unknown>).color ?? "transparent");
}

export function ThreadContextWindowPill(props: {
  readonly contextWindow: ContextWindowSnapshot | null | undefined;
  readonly tps?: number | null;
  readonly subagentCount?: number;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const model = buildContextWindowPillModel(props.contextWindow);
  const subagentCount = props.subagentCount ?? 0;
  const phone = useAndroidPhone();

  const trackColor = resolvedColor(
    useResolveClassNames(phone ? "text-border" : "text-border-subtle"),
  );
  const normalColor = resolvedColor(useResolveClassNames("text-link"));
  const warningColor = resolvedColor(useResolveClassNames("text-warning-foreground"));
  const errorColor = resolvedColor(useResolveClassNames("text-danger-foreground"));
  const progressColor =
    model.tone === "error" ? errorColor : model.tone === "warning" ? warningColor : normalColor;

  const fillFraction =
    model.ringPercent === null ? 0 : Math.min(1, Math.max(0, model.ringPercent / 100));
  const strokeDashoffset = RING_CIRCUMFERENCE * (1 - fillFraction);

  const label = model.compactLabel
    ? gt`Context · ${{ usage: model.compactLabel }}`
    : gt`Token analytics`;

  return (
    <View className="flex-row justify-end px-4 pb-1.5">
      <Pressable
        testID="thread-context-window-pill"
        accessibilityRole="button"
        accessibilityLabel={
          model.compactLabel
            ? gt`Context window ${{ usage: model.compactLabel }}. Open token analytics.`
            : gt`Open thread token analytics`
        }
        onPress={() => {
          Keyboard.dismiss();
          props.onPress();
        }}
        hitSlop={6}
        className="max-w-full flex-row items-center gap-1.5 rounded-full border border-border-subtle bg-card px-2.5 py-1 active:opacity-75"
      >
        <View style={{ width: RING_SIZE, height: RING_SIZE }}>
          <Svg width={RING_SIZE} height={RING_SIZE} viewBox="0 0 14 14">
            <Circle
              cx={7}
              cy={7}
              r={RING_RADIUS}
              stroke={trackColor}
              strokeWidth={RING_STROKE_WIDTH}
              fill="none"
            />
            {fillFraction > 0 ? (
              <Circle
                cx={7}
                cy={7}
                r={RING_RADIUS}
                stroke={progressColor}
                strokeWidth={RING_STROKE_WIDTH}
                strokeLinecap="round"
                strokeDasharray={`${RING_CIRCUMFERENCE} ${RING_CIRCUMFERENCE}`}
                strokeDashoffset={strokeDashoffset}
                fill="none"
                transform="rotate(-90 7 7)"
              />
            ) : null}
          </Svg>
        </View>
        <AppText
          numberOfLines={1}
          className={cn("shrink text-xs font-t3-medium tabular-nums", LABEL_TONE_CLASS[model.tone])}
        >
          {label}
        </AppText>
        {props.tps != null ? (
          <AppText className="text-xs text-foreground-secondary tabular-nums">
            {props.tps.toFixed(1)} TPS
          </AppText>
        ) : null}
        {subagentCount > 0 ? (
          <View className="rounded-full bg-subtle px-1.5 py-0.5">
            <AppText className="text-[10px] font-t3-medium tabular-nums text-foreground-secondary">
              +{subagentCount}
            </AppText>
          </View>
        ) : null}
        <SymbolView
          name="chevron.right"
          size={10}
          tintColorClassName="accent-foreground-muted"
          type="monochrome"
        />
      </Pressable>
    </View>
  );
}
