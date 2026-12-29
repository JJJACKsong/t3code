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
import { useReduceMotionEnabled } from "../../../lib/appState";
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
  const reduceMotion = useReduceMotionEnabled();
  const x = useSharedValue(0);
  const opacity = useSharedValue(1);
  const latest = useRef(selectedEnvironmentId);
  const shown = useRef(selectedEnvironmentId);
  const pendingDirectionRef = useRef<1 | -1 | null>(null);
  // The page moves out only once the parent commits a different environment.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- springs the committed page in from the side its machine lies on, however it was chosen
  useLayoutEffect(() => {
    const pendingDirection = pendingDirectionRef.current;
    pendingDirectionRef.current = null;
    latest.current = selectedEnvironmentId;
    const from = shown.current;
    if (from === selectedEnvironmentId) {
      if (pendingDirection !== null) {
        x.set(reduceMotion ? 0 : withSpring(0, FAST_SPRING));
        opacity.set(1);
      }
      return;
    }
    shown.current = selectedEnvironmentId;
    if (reduceMotion) {
      x.set(0);
      opacity.set(1);
      return;
    }
    const order = [null, ...environmentIds];
    const direction =
      pendingDirection ?? (order.indexOf(selectedEnvironmentId) > order.indexOf(from) ? 1 : -1);
    x.set(direction * ARRIVE_FROM);
    opacity.set(0);
    x.set(withSpring(0, SLOW_SPRING));
    opacity.set(withSpring(1, SLOW_SPRING));
  }, [environmentIds, opacity, reduceMotion, selectedEnvironmentId, x]);

  const commit = useEffectEvent((direction: 1 | -1) => {
    const next = props.isBlocked?.()
      ? undefined
      : stepEnvironmentScopeFromRef(latest, environmentIds, direction, withAll);
    if (next === undefined) {
      pendingDirectionRef.current = null;
      x.set(reduceMotion ? 0 : withSpring(0, FAST_SPRING));
      opacity.set(1);
      return;
    }
    // Keep the current page visible until the parent commits a different environment so A->B->A never leaves opacity at 0.
    pendingDirectionRef.current = direction;
    x.set(reduceMotion ? 0 : withSpring(0, FAST_SPRING));
    opacity.set(1);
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
        x.set(reduceMotion ? 0 : withSpring(0, FAST_SPRING));
        return;
      }
      // Check `isBlocked` and edge bounds on JS before hiding so blocked swipes never flash blank.
      runOnJS(commit)(direction);
    })
    .onFinalize((_event, success) => {
      "worklet";
      if (!success) x.set(reduceMotion ? 0 : withSpring(0, FAST_SPRING));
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
