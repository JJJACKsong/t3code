import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, type ReactNode } from "react";
import Animated, {
  FadeIn,
  FadeOut,
  ReduceMotion,
  useAnimatedStyle,
  type SharedValue,
} from "react-native-reanimated";

import { PhoneText } from "../../../components/phone/PhoneText";
import { PhoneSnackbar } from "../../../components/phone/PhoneSnackbar";
import { usePhoneColors } from "../../../components/phone/phoneTheme";
import { PressMorph } from "../../../components/phone/PressMorph";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { CONTROL_OVERLAY_OFFSET } from "../floating-working-control";

const ENTERING = FadeIn.duration(180).reduceMotion(ReduceMotion.System);
const EXITING = FadeOut.duration(120).reduceMotion(ReduceMotion.System);
const NOTE_MS = 4_000;
const PILL_HEIGHT = 48;
const GAP = 8;

function OverMessageBox(props: {
  readonly lift: SharedValue<number>;
  /** Leaves the place right over the box to the way back to the newest message. */
  readonly abovePill?: boolean;
  readonly children: ReactNode;
}) {
  const { lift } = props;
  const lifted = useAnimatedStyle(() => ({ transform: [{ translateY: -lift.value }] }));
  return (
    <Animated.View
      pointerEvents="box-none"
      entering={ENTERING}
      exiting={EXITING}
      style={{
        position: "absolute",
        zIndex: 20,
        // From its lower edge, so a second line grows away from the box.
        bottom: "100%",
        marginBottom:
          CONTROL_OVERLAY_OFFSET - PILL_HEIGHT + (props.abovePill ? PILL_HEIGHT + GAP : 0),
        left: 12,
        right: 12,
        alignItems: "center",
      }}
    >
      <Animated.View style={lifted}>{props.children}</Animated.View>
    </Animated.View>
  );
}

/** Says once that something was done, and goes by itself. */
export function PassingNote(props: {
  readonly lift: SharedValue<number>;
  readonly abovePill: boolean;
  readonly message: string;
  readonly onGone: () => void;
}) {
  const gone = useEffectEvent(props.onGone);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- times how long the note stays
  useEffect(() => {
    const timer = setTimeout(() => gone(), NOTE_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <OverMessageBox lift={props.lift} abovePill={props.abovePill}>
      <PhoneSnackbar message={props.message} />
    </OverMessageBox>
  );
}

/** Leads from further up in the conversation to its newest message. */
export function BackToLatest(props: {
  readonly lift: SharedValue<number>;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  return (
    <OverMessageBox lift={props.lift}>
      <JumpPill
        accessibilityLabel={gt`Scroll to end`}
        label={gt({ context: "button, scrolls a chat to its newest message" })`Back to latest`}
        onPress={props.onPress}
      />
    </OverMessageBox>
  );
}

/** Leads down the page, or up it, floating over it. */
export function JumpPill(props: {
  readonly label: string;
  readonly accessibilityLabel?: string;
  readonly up?: boolean;
  readonly onPress: () => void;
}) {
  const colors = usePhoneColors();
  return (
    <PressMorph
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      backgroundColor={colors.accent}
      radius={24}
      pressedRadius={14}
      onPress={props.onPress}
      style={{ boxShadow: colors.shadow }}
      contentStyle={{ minHeight: PILL_HEIGHT, flexDirection: "row", gap: 6, paddingHorizontal: 18 }}
    >
      <SymbolView
        name={props.up ? "arrow.up" : "arrow.down"}
        size={16}
        type="monochrome"
        tintColor={colors.onAccent}
      />
      <PhoneText size={14} weight="semibold" inControl color={colors.onAccent}>
        {props.label}
      </PhoneText>
    </PressMorph>
  );
}
