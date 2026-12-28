import { useGT } from "gt-react-native";
import { useEffect, useRef } from "react";
import { Pressable } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";

import { lobedShape, shapePath } from "../../../components/phone/expressiveShapes";
import { FAST_SPRING, tapHaptic, usePhoneColors } from "../../../components/phone/phoneTheme";

const RING = lobedShape(8, 0, 48);
const RING_PATH = shapePath(RING, RING, 1);
const DONE = lobedShape(8, 0.09, 50);
const DONE_PATH = shapePath(DONE, DONE, 1);

/** The shape at the start of a task: a ring while it is open, filled once it is done. */
export function TaskMark(props: {
  readonly title: string;
  readonly done: boolean;
  /** Drawn on the colored row of a task that waits for the user. */
  readonly onAccent: boolean;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  const { done } = props;
  const scale = useSharedValue(1);
  const turn = useSharedValue(0);
  const shown = useRef(done);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- springs the native shape when the task is marked, here or by another client
  useEffect(() => {
    if (shown.current === done) return;
    shown.current = done;
    scale.set(withSequence(withTiming(0.4, { duration: 0 }), withSpring(1, FAST_SPRING)));
    turn.set(withSequence(withTiming(-60, { duration: 0 }), withSpring(0, FAST_SPRING)));
  }, [done, scale, turn]);
  const morph = useAnimatedStyle(() => ({
    transform: [{ scale: scale.get() }, { rotate: `${turn.get()}deg` }],
  }));
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={
        done ? gt`Reopen ${{ title: props.title }}` : gt`Mark ${{ title: props.title }} as done`
      }
      accessibilityState={{ checked: done, disabled: props.disabled }}
      disabled={props.disabled}
      onPress={() => {
        tapHaptic();
        props.onPress();
      }}
      style={{
        width: 48,
        height: 48,
        alignItems: "center",
        justifyContent: "center",
        opacity: props.disabled ? 0.45 : 1,
      }}
    >
      <Animated.View style={morph}>
        <Svg width={34} height={34} viewBox="-60 -60 120 120">
          {done ? (
            <>
              <Path d={DONE_PATH} fill={colors.primary} />
              <Path
                d="M-20 2L-6 17L22-15"
                fill="none"
                stroke={colors.onPrimary}
                strokeWidth={11}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </>
          ) : (
            <Path
              d={RING_PATH}
              fill="none"
              stroke={props.onAccent ? colors.onAccent : colors.textMuted}
              strokeWidth={7}
            />
          )}
        </Svg>
      </Animated.View>
    </Pressable>
  );
}
