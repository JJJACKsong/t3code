import { useEffect, useEffectEvent, useRef, useState } from "react";
import { AppState, type GestureResponderEvent } from "react-native";

import { useHomeRouteVisible } from "../home-route-visibility";

const SCROLL_END_MS = 200;
/** The list takes a touch over with a cancel right before it says that a drag began. */
const TAKEN_OVER_MS = 50;
/** A touch whose end never arrives, because its view went away, must not hold the page for good. */
const LONGEST_HOLD_MS = 10_000;

/**
 * Keeps the last value while a finger is on the page or it still scrolls, so nothing moves under a
 * press. A tap lets go at once, so what it did shows right away. So does a page that is no longer
 * in front: a drag the system interrupts reports no end.
 */
export function useHeldWhileTouched<T>(value: T) {
  const inFront = useHomeRouteVisible();
  const [held, setHeld] = useState<{ readonly value: T } | null>(null);
  const gesture = useRef<{
    fingers: number;
    dragging: boolean;
    scrolled: boolean;
    timer: ReturnType<typeof setTimeout> | undefined;
  }>({ fingers: 0, dragging: false, scrolled: false, timer: undefined });
  const letGo = () => {
    clearTimeout(gesture.current.timer);
    gesture.current = { fingers: 0, dragging: false, scrolled: false, timer: undefined };
    setHeld(null);
  };
  const interrupted = useEffectEvent(letGo);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the system takes the finger away without telling the list, and only the app hears of it
  useEffect(() => {
    if (!inFront) return;
    // Android blurs the app under its notification shade and dialogs without pausing it.
    const subscriptions = [
      AppState.addEventListener("change", (state) => {
        if (state !== "active") interrupted();
      }),
      AppState.addEventListener("blur", () => interrupted()),
    ];
    return () => {
      for (const subscription of subscriptions) subscription.remove();
      interrupted();
    };
  }, [inFront]);
  const letGoAfter = (delayMs: number) => {
    clearTimeout(gesture.current.timer);
    gesture.current.timer = setTimeout(letGo, delayMs);
  };
  const hold = () => {
    letGoAfter(LONGEST_HOLD_MS);
    setHeld((current) => current ?? { value });
  };
  const release = () => {
    const { dragging, fingers, scrolled } = gesture.current;
    if (fingers > 0 || dragging) return;
    if (scrolled) return letGoAfter(SCROLL_END_MS);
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
        if (gesture.current.dragging) letGo();
        else letGoAfter(TAKEN_OVER_MS);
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
