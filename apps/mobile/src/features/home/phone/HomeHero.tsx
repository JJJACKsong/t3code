import type { HomeStanding } from "@t3tools/client-runtime/home-overview";
import { useEffect, useRef } from "react";
import { Pressable, View } from "react-native";
import Animated, {
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";

import { useReduceMotionEnabled } from "../../../lib/appState";
import {
  BURST_SHAPE,
  CLEAR_SHAPE,
  shapePath,
  WAITING_SHAPE,
} from "../../../components/phone/expressiveShapes";
import { landFrom } from "../../../components/phone/motion";
import { PhoneText } from "../../../components/phone/PhoneText";
import { FAST_SPRING, MORPH_SPRING, usePhoneColors } from "../../../components/phone/phoneTheme";

const AnimatedPath = Animated.createAnimatedComponent(Path);
const SIZE = 108;
/** Room for the burst, which reaches past the shape at rest. */
const BLEED = 9;
const BURST_HOLD_MS = 480;

/** The one-look answer: a shape with what waits, and a line that says it. */
export function HomeHero(props: {
  readonly standing: HomeStanding;
  readonly mark: string;
  readonly title: string;
  readonly subtitle?: string | undefined;
  readonly detail: string;
  readonly warning?: boolean;
  /** Counts up each time the last thing waiting anywhere was dealt with. */
  readonly celebration: number;
  readonly onPress?: () => void;
}) {
  const colors = usePhoneColors();
  const still = useReduceMotionEnabled();
  const { celebration, mark, standing } = props;
  const round = standing === "clear" ? 1 : 0;
  // 0 is the waiting shape and 1 the cleared one; the burst is a third shape mixed on top.
  const clear = useSharedValue(round);
  const burst = useSharedValue(0);
  const bump = useSharedValue(1);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- springs the native shape to the state the page now shows
  useEffect(() => {
    clear.set(still ? round : withSpring(round, MORPH_SPRING));
  }, [clear, round, still]);
  const shownMark = useRef(mark);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pops the number natively when it changes, not when the page opens
  useEffect(() => {
    if (shownMark.current === mark) return;
    shownMark.current = mark;
    if (still) {
      bump.set(1);
      return;
    }
    bump.set(withSequence(withTiming(0.2, { duration: 0 }), withSpring(1, FAST_SPRING)));
  }, [bump, mark, still]);
  const celebrated = useRef(celebration);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- plays the one-off native burst when a celebration is due
  useEffect(() => {
    if (celebrated.current === celebration || still) return;
    celebrated.current = celebration;
    burst.set(withSpring(1, MORPH_SPRING));
    const settle = setTimeout(() => burst.set(withSpring(0, MORPH_SPRING)), BURST_HOLD_MS);
    return () => {
      clearTimeout(settle);
      burst.set(0);
    };
  }, [burst, celebration, still]);
  const shape = useAnimatedProps(() => {
    const cleared = clear.get();
    const burstAmount = burst.get();
    if (burstAmount === 0) return { d: shapePath(WAITING_SHAPE, CLEAR_SHAPE, cleared) };
    return { d: shapePath(CLEAR_SHAPE, BURST_SHAPE, burstAmount) };
  });
  const markStyle = useAnimatedStyle(() => ({ transform: [{ scale: bump.get() }] }));
  const alarmed = standing === "unreachable" || props.warning === true;
  return (
    <Pressable
      accessible
      accessibilityRole={props.onPress ? "button" : "header"}
      accessibilityLabel={[props.title, props.subtitle, props.detail].filter(Boolean).join(". ")}
      accessibilityLiveRegion="polite"
      disabled={!props.onPress}
      onPress={props.onPress}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 16,
        paddingTop: 10,
        paddingHorizontal: 6,
        paddingBottom: 14,
      }}
    >
      <View style={{ width: SIZE, height: SIZE, alignItems: "center", justifyContent: "center" }}>
        <Svg
          width={SIZE + BLEED * 2}
          height={SIZE + BLEED * 2}
          viewBox="-70 -70 140 140"
          style={{ position: "absolute", left: -BLEED, top: -BLEED }}
        >
          <AnimatedPath
            animatedProps={shape}
            fill={alarmed || standing === "syncing" ? colors.raised : colors.primary}
          />
        </Svg>
        <Animated.View style={markStyle}>
          <PhoneText
            size={mark.length > 2 ? 30 : 40}
            lineHeight={1.15}
            weight="extrabold"
            allowFontScaling={false}
            color={alarmed || standing === "syncing" ? colors.text : colors.onPrimary}
          >
            {mark}
          </PhoneText>
        </Animated.View>
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Animated.View key={props.title} entering={still ? undefined : landFrom(14, 1)}>
          <PhoneText size={22} lineHeight={1.3} weight="bold" color={colors.text}>
            {props.title}
          </PhoneText>
        </Animated.View>
        {props.subtitle ? (
          <PhoneText size={16} weight="semibold" numberOfLines={2} color={colors.text}>
            {props.subtitle}
          </PhoneText>
        ) : null}
        <PhoneText size={14} color={colors.textMuted} style={{ marginTop: 4 }}>
          {props.detail}
        </PhoneText>
      </View>
    </Pressable>
  );
}
