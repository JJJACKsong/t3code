import { useEffect } from "react";
import { Pressable, View } from "react-native";
import Animated, {
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  type SharedValue,
} from "react-native-reanimated";

import type { SegmentedControlProps } from "../ui/SegmentedControl.types";
import { PhoneText } from "./PhoneText";
import { FAST_SPRING, tapHaptic, usePhoneColors } from "./phoneTheme";

const INNER = 8;
const TOUCH_SIZE = 48;

const corners = (shape: SharedValue<number>, start: number, end: number, round: number) => {
  "worklet";
  const left = Math.max(0, interpolate(shape.get(), [0, 1], [start, round]));
  const right = Math.max(0, interpolate(shape.get(), [0, 1], [end, round]));
  return {
    borderTopStartRadius: left,
    borderBottomStartRadius: left,
    borderTopEndRadius: right,
    borderBottomEndRadius: right,
  };
};

/** The choices of one setting as a row of buttons, of which the taken one is a full pill. */
export function PhoneSegments<Value extends string | number>(props: SegmentedControlProps<Value>) {
  return (
    <View className={props.className} style={{ flexDirection: "row", gap: 3 }}>
      {props.options.map((option, index) => (
        <Segment
          key={`${typeof option.value}:${option.value}`}
          option={option}
          role={props.role ?? "button"}
          height={props.size === "compact" ? 36 : 42}
          onCard={props.variant === "card"}
          first={index === 0}
          last={index === props.options.length - 1}
          selected={option.value === props.selected}
          onPress={() => props.onSelect(option.value)}
        />
      ))}
    </View>
  );
}

function Segment(props: {
  readonly option: SegmentedControlProps<string | number>["options"][number];
  readonly role: "tab" | "button";
  readonly height: number;
  readonly onCard: boolean;
  readonly first: boolean;
  readonly last: boolean;
  readonly selected: boolean;
  readonly onPress: () => void;
}) {
  const colors = usePhoneColors();
  const { height, option, selected } = props;
  const round = height / 2;
  const reach = (TOUCH_SIZE - height) / 2;
  const start = props.first ? round : INNER;
  const end = props.last ? round : INNER;
  const shape = useSharedValue(selected ? 1 : 0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- springs the segment's native corners when it is chosen or left
  useEffect(() => {
    shape.set(withSpring(selected ? 1 : 0, FAST_SPRING));
  }, [selected, shape]);
  const morph = useAnimatedStyle(() => corners(shape, start, end, round));
  const color = selected ? colors.onPrimary : colors.textMuted;
  const attention = option.badge?.tone === "attention" && !selected;
  return (
    <Animated.View
      style={[
        {
          flexGrow: 1,
          flexShrink: 1,
          minWidth: TOUCH_SIZE,
          backgroundColor: selected ? colors.primary : props.onCard ? colors.raised : colors.card,
        },
        morph,
      ]}
    >
      <Pressable
        accessibilityRole={props.role}
        accessibilityLabel={option.accessibilityLabel ?? option.label}
        accessibilityState={{ selected }}
        hitSlop={{ top: reach, bottom: reach }}
        onPress={() => {
          tapHaptic();
          props.onPress();
        }}
        style={{
          flexGrow: 1,
          minHeight: height,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 5,
          paddingHorizontal: 8,
          paddingVertical: 4,
        }}
      >
        <PhoneText
          size={14}
          weight="semibold"
          inControl
          numberOfLines={2}
          color={color}
          style={{ flexShrink: 1, textAlign: "center" }}
        >
          {option.label}
        </PhoneText>
        {option.badge ? (
          <PhoneText
            size={12}
            weight="bold"
            inControl
            className="tabular-nums"
            color={attention ? colors.primaryText : color}
          >
            {option.badge.label}
          </PhoneText>
        ) : null}
      </Pressable>
    </Animated.View>
  );
}
