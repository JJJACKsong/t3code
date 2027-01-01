import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
import { Keyboard, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useSuppressAndroidHomeFab } from "../../features/home/FabScrollContext";
import { useReduceMotionEnabled } from "../../lib/appState";
import { useHardwareBack } from "../../lib/backHandler";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { DISMISS_SPRING, usePhoneColors } from "./phoneTheme";

const TOP_GAP = 8;
/** How far the sheet reaches below the edge, so a spring that overshoots never lifts it off. */
const BLEED = 48;
/** Sheet-specific open spring: damping ratio 0.9, stiffness 380 so it settles calmly without bounce. */
const SHEET_OPEN_SPRING = {
  mass: 1,
  stiffness: 380,
  damping: 2 * 0.9 * Math.sqrt(380),
};
const DISMISS_DISTANCE_MIN = 48;
const DISMISS_DISTANCE_MAX = 110;
const DISMISS_DISTANCE_RATIO = 0.25;
const DISMISS_VELOCITY_Y = 650;
const UPWARD_RESISTANCE = 0.12;

/**
 * A sheet that springs up from the bottom edge, in the native sheets' shape. It stays in the page instead of a native modal, so
 * its height, the keyboard and the page behind it move together.
 */
interface PhoneSheetProps {
  readonly open: boolean;
  readonly label: string;
  readonly onClose: () => void;
  /** The sheet has left the screen. */
  readonly onClosed?: () => void;
  /** Skips exit slide/scrim when handing off straight into another sheet (e.g. More -> Filter). */
  readonly immediateExit?: boolean;
  /** For a sheet that is typed into: its keyboard leaves along with it. */
  readonly closesKeyboard?: boolean;
  readonly header?: ReactNode;
  readonly children: ReactNode;
}

export function PhoneSheet(props: PhoneSheetProps) {
  useHardwareBack(props.open, () => {
    props.onClose();
    return true;
  });
  return <PhoneSheetLayer {...props} />;
}

/** `PhoneSheet` for a place outside the navigator, whose owner handles back. */
export function PhoneSheetLayer(props: PhoneSheetProps) {
  const [mounted, setMounted] = useState(props.open);
  if (props.open && !mounted) setMounted(true);
  if (!props.open && props.immediateExit && mounted) setMounted(false);
  if (!mounted) return null;
  return (
    <SheetBody
      {...props}
      onClosed={() => {
        setMounted(false);
        props.onClosed?.();
      }}
    />
  );
}

/** Longer than `DISMISS_SPRING` takes. A timer, as an animation cut short never reports its end. */
const LEAVE_MS = 240;

function SheetBody(props: PhoneSheetProps & { readonly onClosed: () => void }) {
  useSuppressAndroidHomeFab(true);
  const gt = useGT();
  const colors = usePhoneColors();
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const reduceMotion = useReduceMotionEnabled();
  const { height: keyboardHeight } = useReanimatedKeyboardAnimation();
  const { closesKeyboard, immediateExit, open } = props;
  const leave = useEffectEvent(props.onClosed);
  const [dragRequest, setDragRequest] = useState(0);
  const closingByDrag = useSharedValue(false);
  const shown = useSharedValue(0);
  const dragY = useSharedValue(0);
  const height = useSharedValue(window.height);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives the native spring from the open flag and unmounts the sheet once it has left the screen
  useEffect(() => {
    if (open) {
      dragY.set(reduceMotion || dragRequest === 0 ? 0 : withSpring(0, SHEET_OPEN_SPRING));
      closingByDrag.set(false);
      shown.set(reduceMotion ? 1 : withSpring(1, SHEET_OPEN_SPRING));
      return;
    }
    if (closesKeyboard) Keyboard.dismiss();
    if (reduceMotion || immediateExit) {
      dragY.set(0);
      shown.set(0);
      leave();
      return;
    }
    shown.set(withSpring(0, DISMISS_SPRING));
    const timer = setTimeout(leave, LEAVE_MS);
    return () => clearTimeout(timer);
  }, [closesKeyboard, closingByDrag, dragRequest, dragY, immediateExit, open, reduceMotion, shown]);
  const dismissFromDrag = useEffectEvent(() => {
    if (!open) return;
    // Reconcile with the parent's committed open flag even if it declines dismissal.
    setDragRequest((request) => request + 1);
    props.onClose();
  });
  // oxlint-disable-next-line react/capitalized-calls -- Gesture.Pan is a gesture factory, not a React component.
  const pan = Gesture.Pan()
    .enabled(open)
    .activeOffsetY([-10, 10])
    .failOffsetX([-18, 18])
    .onUpdate((event) => {
      "worklet";
      if (closingByDrag.get()) return;
      dragY.set(
        event.translationY > 0 ? event.translationY : event.translationY * UPWARD_RESISTANCE,
      );
    })
    .onEnd((event, success) => {
      "worklet";
      if (!success || closingByDrag.get()) return;
      const sheetHeight = Math.max(1, height.get());
      const threshold = Math.max(
        DISMISS_DISTANCE_MIN,
        Math.min(DISMISS_DISTANCE_MAX, sheetHeight * DISMISS_DISTANCE_RATIO),
      );
      if (
        event.translationY > threshold ||
        (event.translationY > 0 && event.velocityY > DISMISS_VELOCITY_Y)
      ) {
        closingByDrag.set(true);
        runOnJS(dismissFromDrag)();
        return;
      }
      dragY.set(reduceMotion ? 0 : withSpring(0, SHEET_OPEN_SPRING));
    })
    .onFinalize((_event, success) => {
      "worklet";
      if (!success && !closingByDrag.get()) {
        dragY.set(reduceMotion ? 0 : withSpring(0, SHEET_OPEN_SPRING));
      }
    });
  const scrim = useAnimatedStyle(() => {
    const sheetHeight = Math.max(1, height.get());
    const dragFade = 1 - Math.min(1, Math.max(0, dragY.get()) / sheetHeight);
    return { opacity: Math.min(1, Math.max(0, shown.get() * dragFade)) };
  });
  const card = useAnimatedStyle(() => {
    const progress = shown.get();
    const baseTranslate = (1 - progress) * height.get();
    return {
      transform: [
        {
          translateY:
            baseTranslate +
            progress * Math.max(-24, dragY.get()) +
            Math.min(0, keyboardHeight.get() + insets.bottom),
        },
      ],
    };
  });
  return (
    <View
      style={[StyleSheet.absoluteFill, styles.layer]}
      accessibilityViewIsModal={open}
      importantForAccessibility={open ? "auto" : "no-hide-descendants"}
      accessibilityElementsHidden={!open}
      pointerEvents="auto"
    >
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }, scrim]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Close`}
          disabled={!open}
          style={StyleSheet.absoluteFill}
          onPress={open ? props.onClose : undefined}
        />
      </Animated.View>
      <Animated.View
        accessibilityLabel={props.label}
        pointerEvents={open ? "auto" : "none"}
        importantForAccessibility={open ? "auto" : "no-hide-descendants"}
        accessibilityElementsHidden={!open}
        onLayout={(event) => height.set(event.nativeEvent.layout.height)}
        style={[
          styles.card,
          {
            backgroundColor: colors.surface,
            left: insets.left,
            right: insets.right,
            paddingBottom: 16 + insets.bottom + BLEED,
            maxHeight: window.height - insets.top - TOP_GAP + BLEED,
          },
          card,
        ]}
      >
        <GestureDetector gesture={pan}>
          <View style={styles.dragArea}>
            <View
              accessible={false}
              importantForAccessibility="no-hide-descendants"
              style={styles.handleZone}
            >
              <View
                style={[
                  styles.handle,
                  { backgroundColor: themeColorWithAlpha(colors.textMuted, 0.36) },
                ]}
              />
            </View>
            {props.header}
          </View>
        </GestureDetector>
        {props.children}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  layer: { zIndex: 20 },
  card: {
    position: "absolute",
    bottom: -BLEED,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingTop: 4,
    paddingHorizontal: 16,
    overflow: "hidden",
  },
  dragArea: { minHeight: 44, marginHorizontal: -16, paddingHorizontal: 16 },
  handleZone: {
    alignItems: "center",
    justifyContent: "center",
    paddingTop: 8,
    paddingBottom: 10,
    marginHorizontal: -16,
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
  },
});
