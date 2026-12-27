import { useEffect } from "react";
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

  return (
    <View style={{ height }} className="flex-row items-end gap-px">
      {/* Use column-reverse: provider values are bottom-first and Hermes lacks toReversed. */}
      {chartDays.map((day) => {
        const barHeight = max === 0 ? 0 : (day.total / max) * height;
        if (phone) {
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
      })}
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
