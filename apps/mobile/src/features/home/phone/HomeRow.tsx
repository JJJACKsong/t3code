import { useEffect, useRef, type ReactNode } from "react";
import { Pressable, View, type ViewStyle } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
  type EntryExitAnimationFunction,
} from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";

import { WAVE_PERIOD, wavePath } from "./expressiveShapes";
import { APPEAR, putAway, REFLOW } from "./motion";
import { PhoneText } from "./PhoneText";
import { SLOW_SPRING, usePhoneColors } from "./phoneTheme";

export const ROW_GAP = 3;
const INNER_RADIUS = 6;
const OUTER_RADIUS = 22;

export function rowCorners(first: boolean, last: boolean): ViewStyle {
  const top = first ? OUTER_RADIUS : INNER_RADIUS;
  const bottom = last ? OUTER_RADIUS : INNER_RADIUS;
  return {
    borderTopLeftRadius: top,
    borderTopRightRadius: top,
    borderBottomLeftRadius: bottom,
    borderBottomRightRadius: bottom,
  };
}

/** One line of what goes on: a title, a sentence, and something at the end. */
export function HomeRow(props: {
  readonly title: string;
  readonly detail: string;
  readonly tone?: "plain" | "accent" | "tertiary";
  readonly first: boolean;
  readonly last: boolean;
  readonly accessibilityLabel?: string;
  readonly entering?: EntryExitAnimationFunction;
  readonly onPress?: () => void;
  readonly trailing?: ReactNode;
}) {
  const colors = usePhoneColors();
  const tone = props.tone ?? "plain";
  const fill = tone === "plain" ? colors.card : tone === "accent" ? colors.accent : colors.tertiary;
  const text =
    tone === "plain" ? colors.text : tone === "accent" ? colors.onAccent : colors.onTertiary;
  return (
    <Animated.View
      layout={REFLOW}
      entering={props.entering ?? APPEAR}
      exiting={putAway}
      style={[
        {
          flexDirection: "row",
          alignItems: "center",
          backgroundColor: fill,
          overflow: "hidden",
          minHeight: 56,
        },
        rowCorners(props.first, props.last),
      ]}
    >
      <Pressable
        accessibilityRole={props.onPress ? "button" : undefined}
        accessibilityLabel={props.accessibilityLabel}
        android_ripple={{ color: `${text}22` }}
        disabled={!props.onPress}
        onPress={props.onPress}
        style={{
          flex: 1,
          minWidth: 0,
          alignSelf: "stretch",
          justifyContent: "center",
          paddingLeft: 14,
          paddingRight: props.trailing ? 12 : 14,
          paddingVertical: 8,
        }}
      >
        <PhoneText size={15} weight="semibold" numberOfLines={1} color={text}>
          {props.title}
        </PhoneText>
        {props.detail ? (
          <PhoneText
            size={13}
            numberOfLines={1}
            color={tone === "plain" ? colors.textMuted : text}
            style={tone === "plain" ? undefined : { opacity: 0.85 }}
          >
            {props.detail}
          </PhoneText>
        ) : null}
      </Pressable>
      {props.trailing ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingRight: 14 }}>
          {props.trailing}
        </View>
      ) : null}
    </Animated.View>
  );
}

const WAVE_WIDTH = 52;
const WAVE_PATH = wavePath(WAVE_WIDTH);

/** Rests, and rolls on by one wave when the work has something new to show. */
export function ProgressWave(props: { readonly progressKey: string }) {
  const colors = usePhoneColors();
  const { progressKey } = props;
  const x = useSharedValue(0);
  const shown = useRef(progressKey);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- rolls the native wave once when the thread reports progress
  useEffect(() => {
    if (shown.current === progressKey) return;
    shown.current = progressKey;
    x.set(withSequence(withTiming(0, { duration: 0 }), withSpring(-WAVE_PERIOD, SLOW_SPRING)));
  }, [progressKey, x]);
  const roll = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: WAVE_WIDTH, height: 14, overflow: "hidden" }}
    >
      <Animated.View style={[{ width: WAVE_WIDTH * 2, height: 14 }, roll]}>
        <Svg width={WAVE_WIDTH * 2} height={14}>
          <Path
            d={WAVE_PATH}
            fill="none"
            stroke={colors.primary}
            strokeWidth={3.5}
            strokeLinecap="round"
          />
        </Svg>
      </Animated.View>
    </View>
  );
}

export function SectionTitle(props: {
  readonly children: string;
  readonly entering?: EntryExitAnimationFunction;
}) {
  const colors = usePhoneColors();
  return (
    <Animated.View layout={REFLOW} entering={props.entering ?? APPEAR}>
      <PhoneText
        size={14}
        weight="bold"
        accessibilityRole="header"
        color={colors.textMuted}
        style={{ marginTop: 15, marginHorizontal: 6, marginBottom: 8 }}
      >
        {props.children}
      </PhoneText>
    </Animated.View>
  );
}
