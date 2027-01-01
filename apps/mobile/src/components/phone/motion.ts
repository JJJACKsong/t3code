import {
  FadeIn,
  LinearTransition,
  withDelay,
  withSpring,
  type EntryExitAnimationFunction,
  type ExitAnimationsValues,
} from "react-native-reanimated";

import { useReduceMotionEnabled } from "../../lib/appState";
import { COLLAPSE_SPRING, DISMISS_SPRING, FAST_SPRING, SLOW_SPRING } from "./phoneTheme";

const transition = (spring: { mass: number; stiffness: number; damping: number }) =>
  LinearTransition.springify()
    .mass(spring.mass)
    .stiffness(spring.stiffness)
    .damping(spring.damping);

/** Rows closing the gap a card or row left. */
export const REFLOW = transition(COLLAPSE_SPRING);
export const RESIZE = transition(FAST_SPRING);
const APPEAR = FadeIn.duration(160);

/** How a block appears: its own way or a short fade, and at once when the system asks for less motion. */
export function useEntering(entering?: false | EntryExitAnimationFunction) {
  return usePhoneMotion(entering).entering;
}

export function usePhoneMotion(entering?: false | EntryExitAnimationFunction) {
  const reduceMotion = useReduceMotionEnabled();
  return {
    reduceMotion,
    entering: reduceMotion || entering === false ? undefined : (entering ?? APPEAR),
    reflow: reduceMotion ? undefined : REFLOW,
    collapse: reduceMotion ? undefined : collapse,
  };
}

const TAB_SHIFT = 24;
const TAB_STAGGER_MS = 16;
const TAB_MAX_STAGGER_STEPS = 6;

/** Content of a tab sliding in from the side it lies on, one block after another. */
export function slideIn(direction: 1 | -1, index: number): EntryExitAnimationFunction {
  return () => {
    "worklet";
    const delay = Math.min(index, TAB_MAX_STAGGER_STEPS) * TAB_STAGGER_MS;
    return {
      initialValues: { opacity: 0.25, transform: [{ translateX: direction * TAB_SHIFT }] },
      animations: {
        opacity: withDelay(delay, withSpring(1, SLOW_SPRING)),
        transform: [{ translateX: withDelay(delay, withSpring(0, SLOW_SPRING)) }],
      },
    };
  };
}

/** Work that just started lands from the card above it, or from the sheet below. */
export function landFrom(offset: number, fromScale = 0.7): EntryExitAnimationFunction {
  return () => {
    "worklet";
    return {
      initialValues: { opacity: 0, transform: [{ scale: fromScale }, { translateY: offset }] },
      animations: {
        opacity: withSpring(1, SLOW_SPRING),
        transform: [
          { scale: withSpring(1, SLOW_SPRING) },
          { translateY: withSpring(0, SLOW_SPRING) },
        ],
      },
    };
  };
}

export const collapse = (values: ExitAnimationsValues) => {
  "worklet";
  return {
    initialValues: {
      height: values.currentHeight,
      opacity: 1,
      transform: [{ scale: 1 }],
    },
    animations: {
      height: withSpring(0, COLLAPSE_SPRING),
      opacity: withSpring(0, COLLAPSE_SPRING),
      transform: [{ scale: withSpring(0.86, COLLAPSE_SPRING) }],
    },
  };
};

export const putAway: EntryExitAnimationFunction = () => {
  "worklet";
  return {
    initialValues: { opacity: 1, transform: [{ scale: 1 }] },
    animations: {
      opacity: withSpring(0, DISMISS_SPRING),
      transform: [{ scale: withSpring(0.7, DISMISS_SPRING) }],
    },
  };
};
