import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { StyleSheet, View, useWindowDimensions } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { useReduceMotionEnabled } from "../../../lib/appState";
import { NativeWorkspaceTabActivityContext } from "../../../native/v5-workspace-context";

const TAB_TRANSITION_MS = 240;
const TAB_SETTLE_MS = 260;
const TAB_EASING = Easing.bezier(0.05, 0.7, 0.1, 1);

/**
 * A tab mounts on first visit, then stays a live native view under the shown one, like iOS's
 * retained tabs. `display: none` (what `<Activity>` does) makes Fabric rebuild a pane's views on
 * every switch. Code that must act for the shown tab only reads `NativeWorkspaceTabActivityContext`.
 */
export function WorkspaceTabPanes<Tab extends string>(props: {
  readonly tabs: readonly Tab[];
  readonly selected: Tab;
  /** Enables opaque directional slide transitions (used on Android phones only). */
  readonly animate?: boolean;
  /** Opaque surface behind each transitioning pane so old text never bleeds through. */
  readonly backgroundColor?: string;
  readonly renderTab: (tab: Tab) => ReactNode;
}) {
  const reduceMotion = useReduceMotionEnabled();
  const windowWidth = useWindowDimensions().width;
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const paneWidth = measuredWidth > 0 ? measuredWidth : windowWidth > 0 ? windowWidth : 360;
  const shouldAnimate = props.animate === true && !reduceMotion;
  const [visited, setVisited] = useState<readonly Tab[]>(() => [props.selected]);
  if (!visited.includes(props.selected)) {
    setVisited([...visited, props.selected]);
  }
  const [transition, setTransition] = useState<{
    readonly selected: Tab;
    readonly outgoing: Tab | null;
    readonly direction: 1 | -1;
    readonly token: number;
    readonly interrupted: boolean;
  }>(() => ({
    selected: props.selected,
    outgoing: null,
    direction: 1,
    token: 0,
    interrupted: false,
  }));

  if (transition.selected !== props.selected) {
    const previous = transition.selected;
    const prevIndex = props.tabs.indexOf(previous);
    const nextIndex = props.tabs.indexOf(props.selected);
    const direction: 1 | -1 =
      prevIndex === -1 || nextIndex === -1 ? 1 : nextIndex >= prevIndex ? 1 : -1;
    setTransition({
      selected: props.selected,
      outgoing: shouldAnimate ? previous : null,
      direction,
      interrupted: transition.outgoing !== null && transition.outgoing !== props.selected,
      token: transition.token + 1,
    });
  } else if (!shouldAnimate && transition.outgoing !== null) {
    setTransition({ ...transition, outgoing: null });
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hides the outgoing pane after its opaque overlay slide finishes, or clears immediately on rapid tab switches
  useEffect(() => {
    if (transition.outgoing === null || !shouldAnimate) return;
    const token = transition.token;
    const timer = setTimeout(() => {
      setTransition((current) =>
        current.token === token ? { ...current, outgoing: null } : current,
      );
    }, TAB_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [shouldAnimate, transition.outgoing, transition.token]);

  return (
    <View
      className="flex-1 overflow-hidden"
      onLayout={(event) => {
        const nextWidth = event.nativeEvent.layout.width;
        if (nextWidth > 0 && nextWidth !== measuredWidth) setMeasuredWidth(nextWidth);
      }}
    >
      {props.tabs.map((tab) =>
        visited.includes(tab) ? (
          <WorkspaceTabPane
            key={tab}
            tab={tab}
            active={tab === props.selected}
            outgoing={shouldAnimate && tab === transition.outgoing}
            animate={shouldAnimate}
            direction={transition.direction}
            width={paneWidth}
            resetOutgoing={transition.interrupted && tab === transition.outgoing}
            transitionToken={transition.token}
            backgroundColor={props.backgroundColor}
            renderTab={props.renderTab}
          />
        ) : null,
      )}
    </View>
  );
}

// A component of its own so the compiler keeps each pane's element while its inputs hold: a
// selection change then re-renders only what reads the selection, not every mounted tab.
function WorkspaceTabPane<Tab extends string>(props: {
  readonly tab: Tab;
  readonly active: boolean;
  readonly outgoing: boolean;
  readonly animate: boolean;
  readonly direction: 1 | -1;
  readonly width: number;
  readonly resetOutgoing: boolean;
  readonly transitionToken: number;
  readonly backgroundColor: string | undefined;
  readonly renderTab: (tab: Tab) => ReactNode;
}) {
  // Whether this pane is the shown one, read by cleanups after the switch has committed.
  const activeRef = useRef(props.active);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the committed active flag to a ref that cleanups read after the tab switch commits
  useLayoutEffect(() => {
    activeRef.current = props.active;
  }, [props.active]);

  const isEnteringOnMount = props.active && props.animate && props.transitionToken > 0;
  const handledTokenRef = useRef(
    isEnteringOnMount ? props.transitionToken - 1 : props.transitionToken,
  );
  const offset = useSharedValue(isEnteringOnMount ? props.direction * props.width : 0);
  // Kept on the UI thread so an incoming pane stays hidden until its off-screen start offset is set.
  const shown = useSharedValue(isEnteringOnMount ? 0 : props.active ? 1 : 0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- consumes each transition token once for full-width UI-thread slides and avoids replaying settled panes when animate toggles
  useLayoutEffect(() => {
    if (!props.active && !props.outgoing) {
      handledTokenRef.current = props.transitionToken;
      shown.set(0);
      offset.set(0);
      return;
    }
    if (handledTokenRef.current === props.transitionToken) {
      if (!props.animate) {
        offset.set(0);
        shown.set(props.active ? 1 : 0);
      }
      return;
    }
    handledTokenRef.current = props.transitionToken;
    if (!props.animate) {
      offset.set(0);
      shown.set(props.active ? 1 : 0);
      return;
    }
    if (props.active) {
      if (shown.get() === 0) offset.set(props.direction * props.width);
      shown.set(1);
      offset.set(
        withTiming(0, {
          duration: TAB_TRANSITION_MS,
          easing: TAB_EASING,
        }),
      );
      return;
    }
    if (props.resetOutgoing) offset.set(0);
    shown.set(1);
    offset.set(
      withTiming(-props.direction * props.width, {
        duration: TAB_TRANSITION_MS,
        easing: TAB_EASING,
      }),
    );
  }, [
    offset,
    props.active,
    props.animate,
    props.direction,
    props.outgoing,
    props.resetOutgoing,
    props.transitionToken,
    props.width,
    shown,
  ]);

  const slideStyle = useAnimatedStyle(() => ({
    opacity: shown.get(),
    transform: [{ translateX: offset.get() }],
  }));

  const visible = props.active || props.outgoing;
  const activity = { active: props.active, isActive: () => activeRef.current };
  return (
    <NativeWorkspaceTabActivityContext value={activity}>
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          props.animate && props.backgroundColor
            ? { backgroundColor: props.backgroundColor }
            : null,
          visible ? (props.active ? styles.active : styles.outgoing) : styles.hidden,
          props.animate ? slideStyle : null,
        ]}
        pointerEvents={props.active ? "auto" : "none"}
        importantForAccessibility={props.active ? "auto" : "no-hide-descendants"}
        accessibilityElementsHidden={!props.active}
      >
        {props.renderTab(props.tab)}
      </Animated.View>
    </NativeWorkspaceTabActivityContext>
  );
}

const styles = StyleSheet.create({
  active: { opacity: 1, zIndex: 2 },
  outgoing: { opacity: 1, zIndex: 1 },
  hidden: { opacity: 0, zIndex: 0 },
});
