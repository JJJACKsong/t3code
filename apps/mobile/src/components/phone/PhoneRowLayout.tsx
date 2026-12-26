import { useWindowDimensions, View } from "react-native";

import { SymbolView } from "../ui/AppSymbol";
import type { ListRowLayoutProps } from "../ui/ListRowLayout.types";
import { PhoneText } from "./PhoneText";
import { usePhoneColors } from "./phoneTheme";

/** The content of one row in a list of blocks. A chosen row carries the accent as a whole. */
export function PhoneRowLayout(props: ListRowLayoutProps) {
  const colors = usePhoneColors();
  const { fontScale } = useWindowDimensions();
  const { detail, leading, selected } = props;
  const lines = props.oneLine ? 1 : undefined;
  const text = selected ? colors.onAccent : props.tone === "danger" ? colors.danger : colors.text;
  const muted = selected ? colors.onAccent : colors.textMuted;
  const below = detail !== undefined && detail !== "" && fontScale >= 1.3;
  return (
    <View
      style={{
        minHeight: 58,
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        paddingHorizontal: 16,
        paddingVertical: 9,
        opacity: props.disabled ? 0.45 : 1,
        ...(selected ? { backgroundColor: colors.accent } : {}),
      }}
    >
      {props.icon || leading ? (
        <View style={{ width: 24, minHeight: 24, alignItems: "center", justifyContent: "center" }}>
          {props.icon ? (
            <SymbolView name={props.icon} size={22} type="monochrome" tintColor={text} />
          ) : (
            leading
          )}
        </View>
      ) : null}
      <View style={{ flex: 1, minWidth: 0 }}>
        <PhoneText size={15.5} weight="semibold" color={text}>
          {props.label}
        </PhoneText>
        {props.description ? (
          <PhoneText size={13} color={muted} numberOfLines={lines}>
            {props.description}
          </PhoneText>
        ) : null}
        {props.problem ? (
          <PhoneText size={13} color={selected ? text : colors.danger} numberOfLines={lines}>
            {props.problem}
          </PhoneText>
        ) : null}
        {props.meta}
        {below ? (
          <PhoneText size={13} color={muted}>
            {detail}
          </PhoneText>
        ) : null}
      </View>
      {detail && !below ? (
        <PhoneText
          size={13}
          color={muted}
          numberOfLines={1}
          ellipsizeMode="middle"
          style={{ maxWidth: "45%", flexShrink: 1, textAlign: "right" }}
        >
          {detail}
        </PhoneText>
      ) : null}
      {props.accessory}
    </View>
  );
}
