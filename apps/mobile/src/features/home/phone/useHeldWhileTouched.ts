import { useEffect, useRef, useState } from "react";
import type { GestureResponderEvent } from "react-native";

const SCROLL_END_MS = 200;
/** A touch whose end never arrives, because its view went away, must not hold the page for good. */
const LONGEST_HOLD_MS = 10_000;

/**
 * Keeps the last value while a finger is on the page or it still scrolls, so nothing moves under a
 * press. A tap lets go at once, so what it did shows right away.
 */
export function useHeldWhileTouched<T>(value: T) {
  const [held, setHeld] = useState<{ readonly value: T } | null>(null);
  const gesture = useRef<{
    fingers: number;
    dragging: boolean;
    scrolled: boolean;
    timer: ReturnType<typeof setTimeout> | undefined;
  }>({ fingers: 0, dragging: false, scrolled: false, timer: undefined });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the timer that lets go after a scroll
  useEffect(() => () => clearTimeout(gesture.current.timer), []);
  const letGo = () => {
    gesture.current = { fingers: 0, dragging: false, scrolled: false, timer: undefined };
    setHeld(null);
  };
  const letGoAfter = (delayMs: number) => {
    clearTimeout(gesture.current.timer);
    gesture.current.timer = setTimeout(letGo, delayMs);
  };
  const hold = () => {
    letGoAfter(LONGEST_HOLD_MS);
    setHeld((current) => current ?? { value });
  };
  const release = () => {
    const { dragging, fingers, scrolled, timer } = gesture.current;
    if (fingers > 0 || dragging) return;
    if (scrolled) return letGoAfter(SCROLL_END_MS);
    clearTimeout(timer);
    letGo();
  };
  return {
    value: held === null ? value : held.value,
    touchProps: {
      onTouchStart: (event: GestureResponderEvent) => {
        gesture.current.fingers = event.nativeEvent.touches.length;
        hold();
      },
      onTouchEnd: (event: GestureResponderEvent) => {
        gesture.current.fingers = event.nativeEvent.touches.length;
        release();
      },
      onTouchCancel: () => {
        gesture.current.fingers = 0;
        release();
      },
    },
    scrollProps: {
      onScrollBeginDrag: () => {
        gesture.current.dragging = true;
        gesture.current.scrolled = true;
        hold();
      },
      onScrollEndDrag: () => {
        gesture.current.dragging = false;
        release();
      },
      /** Each step of a scroll that a finger started puts off the end of it. */
      onScroll: () => {
        if (gesture.current.scrolled) release();
      },
    },
  };
}
