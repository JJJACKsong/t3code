import type { ReactNode } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../ui/AppSymbol";
import { useToolbarLayout } from "../ui/useToolbarLayout";
import { PhoneText } from "./PhoneText";
import { usePhoneColors } from "./phoneTheme";

export const BAR_GAP = 8;

/** `opens` marks a title that is also a menu. */
export function PhoneBarTitle(props: {
  readonly title: string;
  readonly subtitle?: string | null | undefined;
  readonly subtitleAccent?: boolean | undefined;
  readonly opens?: boolean;
}) {
  const colors = usePhoneColors();
  return (
    <>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <PhoneText
          size={18}
          weight="bold"
          accessibilityRole="header"
          numberOfLines={1}
          color={colors.text}
          style={{ flexShrink: 1 }}
        >
          {props.title}
        </PhoneText>
        {props.opens ? (
          <SymbolView name="chevron.down" size={12} tintColor={colors.textMuted} />
        ) : null}
      </View>
      {props.subtitle ? (
        <PhoneText
          size={13}
          numberOfLines={1}
          color={props.subtitleAccent ? colors.primaryText : colors.textMuted}
        >
          {props.subtitle}
        </PhoneText>
      ) : null}
    </>
  );
}

/** The bar of a page or a sheet: what leads, the title with what it belongs to, and the actions. */
export function PhoneBar(props: {
  readonly title: string;
  readonly titleContent?: ReactNode;
  readonly subtitle?: string | null | undefined;
  readonly subtitleAccent?: boolean | undefined;
  readonly leading?: ReactNode;
  readonly actions?: ReactNode;
  readonly inSheet: boolean;
}) {
  const colors = usePhoneColors();
  const insets = useSafeAreaInsets();
  const layout = useToolbarLayout(props.inSheet);
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: BAR_GAP,
        backgroundColor: colors.surface,
        minHeight: layout.paddingTop + layout.height + layout.paddingBottom,
        paddingTop: layout.paddingTop,
        paddingBottom: layout.paddingBottom,
        paddingLeft: insets.left + (props.leading ? 12 : 22),
        paddingRight: insets.right + 16,
      }}
    >
      {props.inSheet ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: 6,
            left: 0,
            right: 0,
            alignItems: "center",
          }}
        >
          <View
            style={{
              width: 32,
              height: 4,
              borderRadius: 2,
              backgroundColor: colors.textMuted,
              opacity: 0.4,
            }}
          />
        </View>
      ) : null}
      {props.leading}
      <View style={{ flex: 1, minWidth: 0 }}>
        {props.titleContent ?? <PhoneBarTitle {...props} />}
      </View>
      {props.actions}
    </View>
  );
}
