import { useEffect, useRef } from "react";
import { View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import type { DailyTotals } from "@t3tools/shared/usageMerge";

import { useReduceMotionEnabled } from "../../lib/appState";
import { useAndroidPhone } from "../layout/useAndroidPhone";
import { buildChartDays, type UsageChartMetric } from "./usageChartData";
import { useProviderColors } from "./usageProviders";

const BAR_TIMING = { duration: 220, easing: Easing.out(Easing.cubic) };
const DENSE_TIMING = { duration: 180, easing: Easing.out(Easing.cubic) };
const DENSE_CHART_DAY_LIMIT = 31;
const DENSE_CHART_SEGMENT_LIMIT = 120;

export interface UsageDailyChartProps {
  readonly days: readonly string[];
  readonly daily: readonly DailyTotals[];
  readonly metric: UsageChartMetric;
  readonly height: number;
}

export function UsageDailyChart({ days, daily, metric, height }: UsageDailyChartProps) {
  const colors = useProviderColors();
  const phone = useAndroidPhone();
  const reduceMotion = useReduceMotionEnabled();
  const chartDays = buildChartDays(days, daily, metric);
  const max = chartDays.reduce((peak, day) => Math.max(peak, day.total), 0);
  const segmentCount = chartDays.reduce((sum, day) => sum + day.values.length, 0);
  const animateBars =
    phone && chartDays.length <= DENSE_CHART_DAY_LIMIT && segmentCount <= DENSE_CHART_SEGMENT_LIMIT;
  const denseOpacity = useSharedValue(1);
  const prevMetricRef = useRef(metric);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- uses a single GPU-only opacity pulse for dense 90-day charts to avoid per-frame layout work across hundreds of bars
  useEffect(() => {
    const previous = prevMetricRef.current;
    prevMetricRef.current = metric;
    if (previous === metric || !phone || animateBars || reduceMotion) {
      denseOpacity.set(1);
      return;
    }
    denseOpacity.set(0.78);
    denseOpacity.set(withTiming(1, DENSE_TIMING));
  }, [animateBars, denseOpacity, metric, phone, reduceMotion]);
  const denseStyle = useAnimatedStyle(() => ({ opacity: denseOpacity.get() }));

  const bars = chartDays.map((day) => {
    const barHeight = max === 0 ? 0 : (day.total / max) * height;
    if (animateBars) {
      return (
        <PhoneChartBar key={day.day} height={barHeight} reduceMotion={reduceMotion}>
          {day.values.map((entry) => (
            <PhoneChartSegment
              key={entry.provider}
              height={max === 0 ? 0 : (entry.value / max) * height}
              backgroundColor={colors[entry.provider]}
              reduceMotion={reduceMotion}
            />
          ))}
        </PhoneChartBar>
      );
    }
    return (
      <View
        key={day.day}
        style={{ height: barHeight }}
        className="flex-1 flex-col-reverse overflow-hidden rounded-t-sm"
      >
        {day.values.map((entry) => (
          <View
            key={entry.provider}
            style={{
              height: max === 0 ? 0 : (entry.value / max) * height,
              backgroundColor: colors[entry.provider],
            }}
          />
        ))}
      </View>
    );
  });

  if (phone && !animateBars) {
    return (
      <Animated.View style={[{ height }, denseStyle]} className="flex-row items-end gap-px">
        {/* Use column-reverse: provider values are bottom-first and Hermes lacks toReversed. */}
        {bars}
      </Animated.View>
    );
  }

  return (
    <View style={{ height }} className="flex-row items-end gap-px">
      {/* Use column-reverse: provider values are bottom-first and Hermes lacks toReversed. */}
      {bars}
    </View>
  );
}

function PhoneChartBar(props: {
  readonly height: number;
  readonly reduceMotion: boolean;
  readonly children: React.ReactNode;
}) {
  const height = useSharedValue(props.height);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- animates Android phone bar height on the UI thread across Cost/Token switches
  useEffect(() => {
    height.set(props.reduceMotion ? props.height : withTiming(props.height, BAR_TIMING));
  }, [height, props.height, props.reduceMotion]);
  const style = useAnimatedStyle(() => ({ height: height.get() }));
  return (
    <Animated.View style={style} className="flex-1 flex-col-reverse overflow-hidden rounded-t-sm">
      {props.children}
    </Animated.View>
  );
}

function PhoneChartSegment(props: {
  readonly height: number;
  readonly backgroundColor: string;
  readonly reduceMotion: boolean;
}) {
  const height = useSharedValue(props.height);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- animates Android phone stacked segment height on the UI thread across Cost/Token switches
  useEffect(() => {
    height.set(props.reduceMotion ? props.height : withTiming(props.height, BAR_TIMING));
  }, [height, props.height, props.reduceMotion]);
  const style = useAnimatedStyle(() => ({
    height: height.get(),
    backgroundColor: props.backgroundColor,
  }));
  return <Animated.View style={style} />;
}
