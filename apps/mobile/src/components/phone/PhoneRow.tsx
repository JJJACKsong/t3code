import { useEffect, useRef, type ReactNode } from "react";
import { Pressable, View, type GestureResponderEvent } from "react-native";
import Animated, {
  useAnimatedProps,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
  type EntryExitAnimationFunction,
} from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";

import { useReduceMotionEnabled } from "../../lib/appState";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { WAVE_PERIOD, WAVE_WIDTH, wavePath } from "./expressiveShapes";
import { putAway, REFLOW, useEntering } from "./motion";
import { PhoneText } from "./PhoneText";
import { rowCorners, SLOW_SPRING, usePhoneColors } from "./phoneTheme";

export const ROW_MIN_HEIGHT = 58;
export const ROW_PADDING = { horizontal: 16, vertical: 9 } as const;

/** The workspace, the name and a sentence, one line each unless said otherwise. */
export function RowText(props: {
  readonly overline?: string | null | undefined;
  /** Stays whole where the overline before it is cut. */
  readonly overlineEnd?: string | undefined;
  readonly titleLines?: number | undefined;
  readonly detailLines?: number | undefined;
  readonly title: string;
  readonly detail: string;
  /** Takes the place of the sentence. */
  readonly excerpt?: ReactNode;
  readonly indicators?: ReactNode;
  readonly color: string;
  readonly mutedColor: string;
}) {
  return (
    <>
      {props.overline ? (
        <View style={{ flexDirection: "row", gap: 4 }}>
          <PhoneText
            size={12.5}
            weight="semibold"
            numberOfLines={1}
            color={props.mutedColor}
            style={{ flexShrink: 1 }}
          >
            {props.overline}
          </PhoneText>
          {props.overlineEnd ? (
            <PhoneText size={12.5} weight="semibold" color={props.mutedColor}>
              {props.overlineEnd}
            </PhoneText>
          ) : null}
        </View>
      ) : null}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <PhoneText
          size={15.5}
          weight="semibold"
          numberOfLines={props.titleLines ?? 1}
          color={props.color}
          style={{ flexShrink: 1 }}
        >
          {props.title}
        </PhoneText>
        {props.indicators}
      </View>
      {props.excerpt ??
        (props.detail ? (
          <PhoneText size={13} numberOfLines={props.detailLines ?? 1} color={props.mutedColor}>
            {props.detail}
          </PhoneText>
        ) : null)}
    </>
  );
}

/** One line of what goes on: a title, a sentence, and something at the end. */
export function PhoneRow(props: {
  /** A button of its own at the start, 48 wide with its drawing in the middle. */
  readonly control?: ReactNode;
  readonly leading?: ReactNode;
  readonly overline?: string | undefined;
  readonly overlineEnd?: string | undefined;
  readonly title: string;
  readonly titleLines?: number;
  readonly detail: string;
  readonly detailLines?: number;
  readonly tone?: "plain" | "accent" | "tertiary";
  readonly first: boolean;
  readonly last: boolean;
  readonly accessibilityLabel?: string;
  readonly entering?: false | EntryExitAnimationFunction;
  /** A list that reuses its rows moves them itself. */
  readonly still?: boolean;
  readonly disabled?: boolean;
  readonly onPress?: (event: GestureResponderEvent) => void;
  readonly onLongPress?: () => void;
  readonly trailing?: ReactNode;
}) {
  const colors = usePhoneColors();
  const reduceMotion = useReduceMotionEnabled();
  const entering = useEntering(props.entering);
  const { still } = props;
  const skipMotion = still || reduceMotion;
  const tone = props.tone ?? "plain";
  const fill = tone === "plain" ? colors.card : tone === "accent" ? colors.accent : colors.tertiary;
  const text =
    tone === "plain" ? colors.text : tone === "accent" ? colors.onAccent : colors.onTertiary;
  return (
    <Animated.View
      {...(skipMotion ? {} : { layout: REFLOW, entering, exiting: putAway })}
      style={[
        {
          flexDirection: "row",
          alignItems: "center",
          backgroundColor: fill,
          overflow: "hidden",
          minHeight: ROW_MIN_HEIGHT,
        },
        rowCorners(props.first, props.last),
      ]}
    >
      {props.control ? <View style={{ marginLeft: 9 }}>{props.control}</View> : null}
      <Pressable
        accessibilityRole={props.onPress ? "button" : undefined}
        accessibilityLabel={props.accessibilityLabel}
        android_ripple={{ color: `${text}22` }}
        disabled={!props.onPress || props.disabled === true}
        onPress={props.onPress}
        onLongPress={props.onLongPress}
        style={{
          flex: 1,
          minWidth: 0,
          alignSelf: "stretch",
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          paddingLeft: props.control ? 2 : ROW_PADDING.horizontal,
          paddingRight: props.trailing ? 8 : ROW_PADDING.horizontal,
          paddingVertical: ROW_PADDING.vertical,
        }}
      >
        {props.leading}
        <View style={{ flex: 1, minWidth: 0 }}>
          <RowText
            overline={props.overline}
            overlineEnd={props.overlineEnd}
            title={props.title}
            titleLines={props.titleLines}
            detail={props.detail}
            detailLines={props.detailLines}
            color={text}
            mutedColor={tone === "plain" ? colors.textMuted : themeColorWithAlpha(text, 0.85)}
          />
        </View>
      </Pressable>
      {props.trailing ? (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            paddingRight: 8,
          }}
        >
          {props.trailing}
        </View>
      ) : null}
    </Animated.View>
  );
}

const AnimatedPath = Animated.createAnimatedComponent(Path);

/** Rests, and rolls on by one wave when the work has something new to show. */
export function ProgressWave(props: { readonly progressKey: string }) {
  const colors = usePhoneColors();
  const reduceMotion = useReduceMotionEnabled();
  const { progressKey } = props;
  const shift = useSharedValue(0);
  const shown = useRef(progressKey);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- rolls the native wave once when the thread reports progress
  useEffect(() => {
    if (shown.current === progressKey) return;
    shown.current = progressKey;
    if (reduceMotion) return;
    shift.set(withSequence(withTiming(0, { duration: 0 }), withSpring(WAVE_PERIOD, SLOW_SPRING)));
  }, [progressKey, reduceMotion, shift]);
  const wave = useAnimatedProps(() => ({ d: wavePath(shift.get(), WAVE_WIDTH) }));
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Svg width={WAVE_WIDTH} height={14} viewBox={`0 0 ${WAVE_WIDTH} 14`}>
        <AnimatedPath
          animatedProps={wave}
          fill="none"
          stroke={colors.primary}
          strokeWidth={3}
          strokeLinecap="round"
        />
      </Svg>
    </View>
  );
}

export function SectionTitle(props: {
  readonly children: string;
  readonly entering?: false | EntryExitAnimationFunction;
}) {
  const colors = usePhoneColors();
  const reduceMotion = useReduceMotionEnabled();
  const entering = useEntering(props.entering);
  return (
    <Animated.View {...(reduceMotion ? {} : { layout: REFLOW, entering })}>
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
