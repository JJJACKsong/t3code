import { useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { View } from "react-native";

import { themeColorWithAlpha } from "../../../lib/mobileTheme";
import { PhoneText } from "./PhoneText";
import { PressMorph } from "./PressMorph";
import { usePhoneColors } from "./phoneTheme";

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

export function CardButtons(props: { readonly children: ReactNode }) {
  return <View style={{ flexDirection: "row", gap: 6 }}>{props.children}</View>;
}

export function CardButton(props: {
  readonly label: string;
  readonly primary?: boolean;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  const colors = usePhoneColors();
  return (
    <PressMorph
      backgroundColor={props.primary ? colors.primary : themeColorWithAlpha(colors.onAccent, 0.13)}
      radius={25}
      pressedRadius={13}
      grow={props.primary ? [1.5, 2] : [1, 1.4]}
      disabled={props.disabled}
      onPress={props.onPress}
      contentStyle={{ minHeight: 50, paddingHorizontal: 6 }}
    >
      <PhoneText
        size={15}
        weight="bold"
        inControl
        numberOfLines={1}
        color={props.primary ? colors.onPrimary : colors.onAccent}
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
    no: gt({ context: "button, turns the agent's request down" })`Not now`,
    reply: gt({ context: "button, types an answer to the agent" })`Reply`,
    open: gt({ context: "button, opens the conversation that waits" })`Take a look`,
  };
}
