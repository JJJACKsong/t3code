import { useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { useWindowDimensions, View } from "react-native";

import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { PhoneText } from "./PhoneText";
import { PressMorph } from "./PressMorph";
import { usePhoneColors, usePhoneTextSize } from "./phoneTheme";

export function CardQuestion(props: { readonly children: string }) {
  const colors = usePhoneColors();
  return (
    <PhoneText
      size={18}
      weight="bold"
      color={colors.onAccent}
      style={{ marginTop: 3, marginBottom: 14 }}
    >
      {props.children}
    </PhoneText>
  );
}

/** Buttons side by side; one whose label no longer fits next to the others takes its own line. */
export function CardButtons(props: { readonly children: ReactNode }) {
  return <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>{props.children}</View>;
}

const LABEL_SIZE = 15;
const LABEL_PADDING = 6;

/** Room a label needs on one line, on the safe side: CJK characters are as wide as they are tall. */
function useLabelWidth(label: string) {
  const { fontScale } = useWindowDimensions();
  const { fontSize } = usePhoneTextSize()(LABEL_SIZE);
  const ems = [...label].reduce((sum, char) => sum + (char >= "\u2e80" ? 1 : 0.62), 0);
  return ems * fontSize * fontScale + 2 * LABEL_PADDING;
}

export function CardButton(props: {
  readonly label: string;
  readonly primary?: boolean;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  const colors = usePhoneColors();
  const minWidth = useLabelWidth(props.label);
  return (
    <PressMorph
      backgroundColor={props.primary ? colors.primary : themeColorWithAlpha(colors.onAccent, 0.13)}
      radius={25}
      pressedRadius={13}
      grow={props.primary ? [1.5, 2] : [1, 1.4]}
      disabled={props.disabled}
      onPress={props.onPress}
      style={{ minWidth, maxWidth: "100%" }}
      contentStyle={{ minHeight: 50, paddingHorizontal: LABEL_PADDING, paddingVertical: 6 }}
    >
      <PhoneText
        size={LABEL_SIZE}
        weight="bold"
        color={props.primary ? colors.onPrimary : colors.onAccent}
        style={{ textAlign: "center" }}
      >
        {props.label}
      </PhoneText>
    </PressMorph>
  );
}

export function useAnswerLabels() {
  const gt = useGT();
  return {
    yes: gt({ context: "button, lets the agent go on, this once" })`Go ahead`,
    startPlan: gt({ context: "button, starts the work the agent's plan describes" })`Do it`,
    no: gt({ context: "button, turns the agent's request down" })`Not now`,
    reply: gt({ context: "button, types an answer to the agent" })`Reply`,
    refuseAndTell: gt({
      context: "button, turns the agent's request down and types a message to it",
    })`Not this one, and tell it`,
    open: gt({ context: "button, opens the conversation that waits" })`Take a look`,
  };
}
