import type { ReactNode } from "react";
import { View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { SymbolView, type AppSymbolName } from "../ui/AppSymbol";
import { CLEAR_SHAPE, shapePath, WAITING_SHAPE } from "./expressiveShapes";
import { PhoneButton } from "./PhoneButton";
import { PhoneText } from "./PhoneText";
import { usePhoneColors } from "./phoneTheme";

const EMPTY_PATH = shapePath(CLEAR_SHAPE, CLEAR_SHAPE, 1);
const ERROR_PATH = shapePath(WAITING_SHAPE, WAITING_SHAPE, 1);

/** What a page shows when it has nothing to list: a shape, one sentence, and one thing to do. */
export function PhoneState(props: {
  readonly title: string;
  readonly detail: string;
  readonly tone?: "empty" | "error" | undefined;
  readonly icon?: AppSymbolName | undefined;
  readonly card?: boolean;
  readonly actionLabel?: string | undefined;
  readonly onAction?: (() => void) | undefined;
  readonly action?: ReactNode;
}) {
  const colors = usePhoneColors();
  const error = props.tone === "error";
  const size = props.card ? 64 : 84;
  return (
    <View
      style={{
        alignItems: "center",
        gap: 6,
        paddingTop: 26,
        paddingBottom: 30,
        paddingHorizontal: 20,
        ...(props.card ? { backgroundColor: colors.card, borderRadius: 28 } : {}),
      }}
    >
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}
      >
        <Svg
          width={size}
          height={size}
          viewBox="-60 -60 120 120"
          style={{ position: "absolute", left: 0, top: 0 }}
        >
          <Path
            d={error ? ERROR_PATH : EMPTY_PATH}
            fill={error ? colors.tertiary : colors.accent}
          />
        </Svg>
        <SymbolView
          name={props.icon ?? (error ? "exclamationmark.triangle" : "checkmark")}
          size={Math.round(size * 0.36)}
          type="monochrome"
          tintColor={error ? colors.onTertiary : colors.onAccent}
        />
      </View>
      <PhoneText
        size={20}
        weight="bold"
        accessibilityRole="header"
        color={colors.text}
        style={{ marginTop: 10, textAlign: "center" }}
      >
        {props.title}
      </PhoneText>
      <PhoneText size={14} color={colors.textMuted} style={{ textAlign: "center" }}>
        {props.detail}
      </PhoneText>
      {props.action || (props.actionLabel && props.onAction) ? (
        <View style={{ marginTop: 14, maxWidth: "100%" }}>
          {props.action ?? (
            <PhoneButton tone="primary" label={props.actionLabel!} onPress={props.onAction!} />
          )}
        </View>
      ) : null}
    </View>
  );
}
