import { Pressable, View, type PressableProps } from "react-native";
import Animated from "react-native-reanimated";

import { SymbolView, type AppSymbolName } from "../ui/AppSymbol";
import { tapHaptic, usePhoneColors } from "./phoneTheme";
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
  const stops = props.icon === "stop";
  const press = usePressMorph(stops ? 22 : 16, stops ? 14 : 22);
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
          press.style,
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
