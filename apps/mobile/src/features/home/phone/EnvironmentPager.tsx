import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useEffectEvent, useLayoutEffect, useRef, type ReactNode } from "react";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";

import {
  resolveEnvironmentSwipeDirection,
  stepEnvironmentScopeFromRef,
} from "../environment-swipe";
import { FAST_SPRING, SLOW_SPRING } from "../../../components/phone/phoneTheme";

const ARRIVE_FROM = 230;
const BACK_GESTURE_EDGE = 32;

/** A page that follows the finger sideways and lets the next machine's page spring in. */
export function EnvironmentPager(props: {
  readonly environmentIds: ReadonlyArray<EnvironmentId>;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly enabled: boolean;
  /** False where a page is always one machine's. */
  readonly withAll?: boolean;
  /** Read as a swipe ends: an open row keeps the page. */
  readonly isBlocked?: () => boolean;
  readonly onChange: (environmentId: EnvironmentId | null) => void;
  readonly children: ReactNode;
}) {
  const { environmentIds, selectedEnvironmentId, withAll = true } = props;
  const x = useSharedValue(0);
  const opacity = useSharedValue(1);
  const latest = useRef(selectedEnvironmentId);
  const shown = useRef(selectedEnvironmentId);
  // The page is out of sight from the end of the swipe until this commit has the next machine's.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- springs the committed page in from the side its machine lies on, however it was chosen
  useLayoutEffect(() => {
    latest.current = selectedEnvironmentId;
    const from = shown.current;
    if (from === selectedEnvironmentId) return;
    shown.current = selectedEnvironmentId;
    if (opacity.get() === 1) {
      const order = [null, ...environmentIds];
      const forward = order.indexOf(selectedEnvironmentId) > order.indexOf(from);
      x.set(forward ? ARRIVE_FROM : -ARRIVE_FROM);
      opacity.set(0);
    }
    x.set(withSpring(0, SLOW_SPRING));
    opacity.set(withSpring(1, SLOW_SPRING));
  }, [environmentIds, opacity, selectedEnvironmentId, x]);

  const commit = useEffectEvent((direction: 1 | -1) => {
    const next = props.isBlocked?.()
      ? undefined
      : stepEnvironmentScopeFromRef(latest, environmentIds, direction, withAll);
    if (next === undefined) {
      x.set(withSpring(0, FAST_SPRING));
      opacity.set(1);
      return;
    }
    props.onChange(next);
  });
  // oxlint-disable-next-line react/capitalized-calls -- Gesture.Pan is a gesture factory, not a React component.
  const pan = Gesture.Pan()
    .enabled(props.enabled && environmentIds.length >= 2)
    .hitSlop({ left: -BACK_GESTURE_EDGE, right: -BACK_GESTURE_EDGE })
    .activeOffsetX([-14, 14])
    .failOffsetY([-14, 14])
    .onUpdate((event) => {
      "worklet";
      x.set(event.translationX);
    })
    .onEnd((event, success) => {
      "worklet";
      const direction = resolveEnvironmentSwipeDirection(event, success);
      if (direction === null) {
        x.set(withSpring(0, FAST_SPRING));
        return;
      }
      x.set(direction * ARRIVE_FROM);
      opacity.set(0);
      runOnJS(commit)(direction);
    })
    .onFinalize((_event, success) => {
      "worklet";
      if (!success) x.set(withSpring(0, FAST_SPRING));
    });
  const page = useAnimatedStyle(() => ({
    opacity: Math.min(1, opacity.get()),
    transform: [{ translateX: x.get() }],
  }));
  return (
    <GestureDetector gesture={pan}>
      <Animated.View style={[{ flex: 1 }, page]}>{props.children}</Animated.View>
    </GestureDetector>
  );
}
