import type { ReactNode } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useToolbarLayout } from "../ui/useToolbarLayout";
import { PhoneText } from "./PhoneText";
import { usePhoneColors } from "./phoneTheme";

export const BAR_GAP = 8;

export function PhoneBarTitle(props: {
  readonly title: string;
  readonly subtitle?: string | null | undefined;
  readonly subtitleStatus?: string | null | undefined;
  readonly subtitleAccent?: boolean | undefined;
}) {
  const colors = usePhoneColors();
  const subtitleColor = props.subtitleAccent ? colors.primaryText : colors.textMuted;
  return (
    <>
      <PhoneText
        size={18}
        weight="bold"
        accessibilityRole="header"
        numberOfLines={1}
        color={colors.text}
      >
        {props.title}
      </PhoneText>
      {props.subtitle || props.subtitleStatus ? (
        <View style={{ flexDirection: "row" }}>
          {props.subtitle ? (
            <PhoneText
              size={13}
              numberOfLines={1}
              color={props.subtitleStatus ? colors.textMuted : subtitleColor}
              style={{ flexShrink: 1 }}
            >
              {props.subtitle}
            </PhoneText>
          ) : null}
          {props.subtitleStatus ? (
            <PhoneText
              size={13}
              numberOfLines={1}
              color={subtitleColor}
              style={{ flexShrink: 0, maxWidth: "100%" }}
            >
              {props.subtitle ? ` · ${props.subtitleStatus}` : props.subtitleStatus}
            </PhoneText>
          ) : null}
        </View>
      ) : null}
    </>
  );
}

/** The bar of a page or a sheet: what leads, the title with what it belongs to, and the actions. */
export function PhoneBar(props: {
  readonly title: string;
  readonly titleContent?: ReactNode;
  readonly subtitle?: string | null | undefined;
  readonly subtitleStatus?: string | null | undefined;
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
