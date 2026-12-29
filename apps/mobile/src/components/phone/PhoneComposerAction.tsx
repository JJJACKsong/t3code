import { useEffect } from "react";
import { Pressable, View, type PressableProps } from "react-native";
import Animated, {
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";

import { useReduceMotionEnabled } from "../../lib/appState";
import { SymbolView, type AppSymbolName } from "../ui/AppSymbol";
import { FAST_SPRING, tapHaptic, usePhoneColors } from "./phoneTheme";
import { usePressMorph } from "./usePressMorph";

/** The one button of a message box. What stops the work is round and dark, not another send. */
export function PhoneComposerAction(
  props: Pick<PressableProps, "onLongPress" | "android_disableSound"> & {
    readonly accessibilityLabel: string;
    readonly icon: AppSymbolName | "stop";
    readonly disabled?: boolean;
    readonly onPress: PressableProps["onPress"];
  },
) {
  const colors = usePhoneColors();
  const reduceMotion = useReduceMotionEnabled();
  const stops = props.icon === "stop";
  const press = usePressMorph(stops ? 22 : 16, stops ? 14 : 22);
  const mode = useSharedValue(stops ? 1 : 0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- morphs the resting corner shape between send and stop modes
  useEffect(() => {
    const target = stops ? 1 : 0;
    mode.set(reduceMotion ? target : withSpring(target, FAST_SPRING));
  }, [mode, reduceMotion, stops]);
  const shapeStyle = useAnimatedStyle(() => {
    const restRadius = interpolate(mode.get(), [0, 1], [16, 22]);
    const pressedRadius = interpolate(mode.get(), [0, 1], [22, 14]);
    return {
      borderRadius: Math.max(
        0,
        interpolate(press.pressed.get(), [0, 1], [restRadius, pressedRadius]),
      ),
    };
  });
  return (
    <Pressable
      accessibilityLabel={props.accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ disabled: props.disabled === true }}
      android_disableSound={props.android_disableSound}
      disabled={props.disabled}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      onLongPress={props.onLongPress}
      onPress={(event) => {
        tapHaptic();
        props.onPress?.(event);
      }}
      style={{
        width: 48,
        height: 48,
        flexShrink: 0,
        alignItems: "center",
        justifyContent: "center",
        opacity: props.disabled ? 0.45 : 1,
      }}
    >
      <Animated.View
        style={[
          {
            width: 44,
            height: 44,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: stops ? colors.text : colors.primary,
          },
          shapeStyle,
        ]}
      >
        {props.icon === "stop" ? (
          <View
            style={{ width: 14, height: 14, borderRadius: 4, backgroundColor: colors.surface }}
          />
        ) : (
          <SymbolView
            name={props.icon}
            size={20}
            weight="semibold"
            type="monochrome"
            tintColor={colors.onPrimary}
          />
        )}
      </Animated.View>
    </Pressable>
  );
}
