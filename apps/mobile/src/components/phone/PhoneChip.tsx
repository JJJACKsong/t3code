import { useEffect, useRef, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import Animated, {
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import { useReduceMotionEnabled } from "../../lib/appState";
import { SymbolView, type AppSymbolName } from "../ui/AppSymbol";
import { PhoneText } from "./PhoneText";
import { FAST_SPRING, tapHaptic, usePhoneColors } from "./phoneTheme";

/** One of a few choices side by side. The chosen one is squarer as well as filled. */
export function PhoneChip(props: {
  readonly label: string;
  /** Said after the label, and whole where the label is cut. */
  readonly tail?: string | undefined;
  readonly accessibilityLabel?: string | undefined;
  readonly accessibilityHint?: string | undefined;
  readonly icon?: AppSymbolName | undefined;
  /** Drawn in the icon's place. */
  readonly leading?: ReactNode;
  readonly trailingIcon?: AppSymbolName | undefined;
  readonly selected?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  readonly dimmed?: boolean;
  readonly dot?: boolean;
  /** Left out where something around the chip takes the press. */
  readonly onPress?: (() => void) | undefined;
}) {
  const colors = usePhoneColors();
  const reduceMotion = useReduceMotionEnabled();
  const { onPress } = props;
  const selected = props.selected === true;
  const shape = useSharedValue(selected ? 1 : 0);
  const scale = useSharedValue(1);
  const aimedAt = useRef(selected);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- springs the pill's native shape when a tap or a swipe selects it
  useEffect(() => {
    if (aimedAt.current === selected) return;
    aimedAt.current = selected;
    if (reduceMotion) {
      shape.set(selected ? 1 : 0);
      scale.set(1);
      return;
    }
    shape.set(withSpring(selected ? 1 : 0, FAST_SPRING));
    if (selected) {
      scale.set(withSequence(withTiming(0.88, { duration: 0 }), withSpring(1, FAST_SPRING)));
    }
  }, [reduceMotion, scale, selected, shape]);
  const morph = useAnimatedStyle(() => ({
    borderRadius: interpolate(shape.get(), [0, 1], [18, 12]),
    transform: [{ scale: scale.get() }],
  }));
  const color = selected ? colors.onAccent : colors.textMuted;
  const content = (
    <>
      {props.leading}
      {props.icon ? <SymbolView name={props.icon} size={16} tintColor={color} /> : null}
      <PhoneText
        size={14}
        weight="semibold"
        inControl
        numberOfLines={1}
        color={color}
        style={{ flexShrink: 1, maxWidth: 180, opacity: props.dimmed && !selected ? 0.6 : 1 }}
      >
        {props.label}
      </PhoneText>
      {props.tail ? (
        <PhoneText size={14} weight="semibold" inControl color={color}>
          {props.tail}
        </PhoneText>
      ) : null}
      {props.trailingIcon ? (
        <SymbolView name={props.trailingIcon} size={12} tintColor={color} />
      ) : null}
    </>
  );
  const layout = {
    minWidth: 48,
    minHeight: 36,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    paddingHorizontal: 15,
    opacity: props.disabled ? 0.45 : 1,
  } as const;
  return (
    <View>
      <Animated.View style={[{ backgroundColor: selected ? colors.accent : colors.card }, morph]}>
        {onPress ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={props.accessibilityLabel}
            accessibilityHint={props.accessibilityHint}
            accessibilityState={{ selected, disabled: props.disabled === true }}
            disabled={props.disabled === true}
            hitSlop={{ top: 6, bottom: 6 }}
            onPress={() => {
              tapHaptic();
              onPress();
            }}
            style={layout}
          >
            {content}
          </Pressable>
        ) : (
          <View style={layout}>{content}</View>
        )}
      </Animated.View>
      {props.dot ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            right: 1,
            top: 0,
            width: 13,
            height: 13,
            borderRadius: 7,
            borderWidth: 2,
            borderColor: colors.surface,
            backgroundColor: colors.primary,
          }}
        />
      ) : null}
    </View>
  );
}
