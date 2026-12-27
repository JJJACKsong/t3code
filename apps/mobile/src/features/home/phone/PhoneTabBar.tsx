import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";
import Animated, {
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";

import { RESIZE } from "../../../components/phone/motion";
import { PhoneText } from "../../../components/phone/PhoneText";
import { FAST_SPRING, tapHaptic, usePhoneColors } from "../../../components/phone/phoneTheme";

export type PhoneTab = "now" | "chats" | "tasks";
export const PHONE_TABS: ReadonlyArray<PhoneTab> = ["now", "chats", "tasks"];

const BAR_HEIGHT = 60;
const BAR_GAP = 20;

export function usePhoneTabBarBottom() {
  return Math.max(useSafeAreaInsets().bottom + 8, BAR_GAP);
}

/** How far above the bottom edge a list has to end to clear the bar. */
export function usePhoneTabBarClearance() {
  return usePhoneTabBarBottom() + BAR_HEIGHT + 16;
}

export function PhoneTabBar(props: {
  /** Null on a page that belongs to none of the tabs. */
  readonly selected: PhoneTab | null;
  readonly onSelect: (tab: PhoneTab) => void;
  readonly onNewTask: () => void;
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  const bottom = usePhoneTabBarBottom();
  const labels: Record<PhoneTab, string> = {
    now: gt({ context: "bottom tab: what needs you, runs and finished" })`Now`,
    chats: gt({ context: "bottom tab: rooms and threads" })`Chats`,
    tasks: gt({ context: "bottom tab: the taskboard" })`Tasks`,
  };
  const pressed = useSharedValue(0);
  const fab = useAnimatedStyle(() => ({
    borderRadius: interpolate(pressed.get(), [0, 1], [20, 34]),
    transform: [
      { scale: interpolate(pressed.get(), [0, 1], [1, 0.84]) },
      { rotate: `${pressed.get() * 45}deg` },
    ],
  }));
  return (
    <View
      pointerEvents="box-none"
      style={{
        position: "absolute",
        left: 8,
        right: 8,
        bottom,
        zIndex: 10,
        flexDirection: "row",
        justifyContent: "center",
        gap: 8,
      }}
    >
      <Animated.View
        layout={RESIZE}
        accessibilityRole="tablist"
        style={{
          flexShrink: 1,
          flexDirection: "row",
          gap: 4,
          padding: 7,
          borderRadius: 32,
          backgroundColor: colors.raised,
          boxShadow: colors.shadow,
        }}
      >
        {PHONE_TABS.map((tab) => {
          const selected = props.selected === tab;
          return (
            <Animated.View
              key={tab}
              layout={RESIZE}
              style={{
                flexShrink: 1,
                overflow: "hidden",
                borderRadius: 23,
                backgroundColor: selected ? colors.primary : "transparent",
              }}
            >
              <Pressable
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                onPress={() => {
                  tapHaptic();
                  props.onSelect(tab);
                }}
                style={{
                  height: BAR_HEIGHT - 14,
                  paddingHorizontal: selected ? 22 : 18,
                  justifyContent: "center",
                }}
              >
                <PhoneText
                  size={15}
                  weight="semibold"
                  inControl
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.6}
                  color={selected ? colors.onPrimary : colors.textMuted}
                >
                  {labels[tab]}
                </PhoneText>
              </Pressable>
            </Animated.View>
          );
        })}
      </Animated.View>
      <Animated.View
        layout={RESIZE}
        style={[
          { backgroundColor: colors.tertiary, borderRadius: 20, boxShadow: colors.shadow },
          fab,
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt({
            context: "button, hands a new piece of work to an agent",
          })`New task`}
          onPress={() => {
            tapHaptic();
            pressed.set(withSequence(withTiming(1, { duration: 0 }), withSpring(0, FAST_SPRING)));
            props.onNewTask();
          }}
          style={{
            width: BAR_HEIGHT,
            height: BAR_HEIGHT,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Svg width={26} height={26} viewBox="0 0 26 26">
            <Path
              d="M13 4v18M4 13h18"
              stroke={colors.onTertiary}
              strokeWidth={3}
              strokeLinecap="round"
            />
          </Svg>
        </Pressable>
      </Animated.View>
    </View>
  );
}
