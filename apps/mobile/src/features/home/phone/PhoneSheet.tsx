import { useGT } from "gt-react-native";
import { useEffect, useState, type ReactNode } from "react";
import { Keyboard, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useHardwareBack } from "../../../lib/backHandler";
import { DISMISS_SPRING, SLOW_SPRING, usePhoneColors } from "./phoneTheme";

const GAP = 8;

/**
 * A card that springs up from the bottom edge. It stays in the page instead of a native modal, so
 * its height, the keyboard and the page behind it move together.
 */
export function PhoneSheet(props: {
  readonly open: boolean;
  readonly label: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  const [mounted, setMounted] = useState(props.open);
  if (props.open && !mounted) setMounted(true);
  if (!mounted) return null;
  return <SheetBody {...props} onClosed={() => setMounted(false)} />;
}

function SheetBody(props: {
  readonly open: boolean;
  readonly label: string;
  readonly onClose: () => void;
  readonly onClosed: () => void;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const { height: keyboardHeight } = useReanimatedKeyboardAnimation();
  const { open, onClosed } = props;
  const shown = useSharedValue(0);
  const height = useSharedValue(window.height);
  const bottom = Math.max(insets.bottom, GAP);
  useHardwareBack(open, () => {
    props.onClose();
    return true;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives the native spring from the open flag and unmounts the sheet once it has left the screen
  useEffect(() => {
    if (open) {
      shown.set(withSpring(1, SLOW_SPRING));
      return;
    }
    Keyboard.dismiss();
    shown.set(
      withSpring(0, DISMISS_SPRING, (finished) => {
        "worklet";
        if (finished) runOnJS(onClosed)();
      }),
    );
  }, [open, onClosed, shown]);
  const scrim = useAnimatedStyle(() => ({ opacity: Math.min(1, Math.max(0, shown.get())) }));
  const card = useAnimatedStyle(() => {
    const progress = shown.get();
    return {
      transform: [
        {
          translateY:
            (1 - progress) * (height.get() + bottom) +
            Math.min(0, keyboardHeight.get() + bottom - GAP),
        },
        { scale: open ? 0.92 + 0.08 * Math.min(progress, 1) : 1 },
      ],
    };
  });
  return (
    <View
      style={[StyleSheet.absoluteFill, styles.layer]}
      accessibilityViewIsModal
      pointerEvents={open ? "auto" : "none"}
    >
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }, scrim]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Close`}
          style={StyleSheet.absoluteFill}
          onPress={props.onClose}
        />
      </Animated.View>
      <Animated.View
        accessibilityLabel={props.label}
        onLayout={(event) => height.set(event.nativeEvent.layout.height)}
        style={[
          styles.card,
          {
            backgroundColor: colors.surface,
            bottom,
            left: insets.left + GAP,
            right: insets.right + GAP,
            maxHeight: window.height - insets.top - bottom - GAP,
          },
          card,
        ]}
      >
        {props.children}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  layer: { zIndex: 20 },
  card: {
    position: "absolute",
    borderRadius: 36,
    paddingTop: 20,
    paddingHorizontal: 16,
    paddingBottom: 16,
    overflow: "hidden",
  },
});
