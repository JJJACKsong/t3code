import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, type ReactNode } from "react";
import { View } from "react-native";
import Animated, {
  FadeInDown,
  FadeOutDown,
  ReduceMotion,
  useAnimatedStyle,
  type SharedValue,
} from "react-native-reanimated";

import { usePhoneMotion } from "../../../components/phone/motion";
import { PhoneText } from "../../../components/phone/PhoneText";
import { PhoneSnackbar } from "../../../components/phone/PhoneSnackbar";
import { usePhoneColors } from "../../../components/phone/phoneTheme";
import { PressMorph } from "../../../components/phone/PressMorph";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { CONTROL_OVERLAY_OFFSET } from "../floating-working-control";

const OVER_BOX_ENTERING = FadeInDown.duration(180).reduceMotion(ReduceMotion.System);
const OVER_BOX_EXITING = FadeOutDown.duration(120).reduceMotion(ReduceMotion.System);
const NOTE_MS = 4_000;
const PILL_HEIGHT = 48;
const GAP = 8;

export function LiftedOverlay(props: {
  readonly lift: SharedValue<number>;
  readonly children: ReactNode;
}) {
  const { lift } = props;
  const { reduceMotion } = usePhoneMotion();
  const lifted = useAnimatedStyle(() => ({ transform: [{ translateY: -lift.value }] }));
  return (
    <Animated.View pointerEvents="box-none" style={[{ alignItems: "center" }, lifted]}>
      <Animated.View
        entering={reduceMotion ? undefined : OVER_BOX_ENTERING}
        exiting={reduceMotion ? undefined : OVER_BOX_EXITING}
      >
        {props.children}
      </Animated.View>
    </Animated.View>
  );
}

function OverMessageBox(props: {
  readonly lift: SharedValue<number>;
  readonly abovePill?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <View
      pointerEvents="box-none"
      style={{
        position: "absolute",
        zIndex: 20,
        // From its lower edge, so a second line grows away from the box.
        bottom: "100%",
        marginBottom:
          CONTROL_OVERLAY_OFFSET - PILL_HEIGHT + (props.abovePill ? PILL_HEIGHT + GAP : 0),
        left: 12,
        right: 12,
      }}
    >
      <LiftedOverlay lift={props.lift}>{props.children}</LiftedOverlay>
    </View>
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

/** Leads down the page, floating over it. */
export function JumpPill(props: {
  readonly label: string;
  readonly accessibilityLabel?: string;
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
      <SymbolView name="arrow.down" size={16} type="monochrome" tintColor={colors.onAccent} />
      <PhoneText size={14} weight="semibold" inControl color={colors.onAccent}>
        {props.label}
      </PhoneText>
    </PressMorph>
  );
}
