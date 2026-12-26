import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { themeColorWithContrast } from "../../lib/mobileTheme";
import { AppActivityIndicator } from "../ui/AppActivityIndicator";
import { SymbolView } from "../ui/AppSymbol";
import type { ToastProps } from "../ui/Toast.types";
import { PhoneText } from "./PhoneText";
import { tapHaptic, usePhoneColors } from "./phoneTheme";

/** A passing message in the page's text color, so it stands off anything below it. */
export function PhoneSnackbar(props: ToastProps) {
  const gt = useGT();
  const colors = usePhoneColors();
  const { onCollapsedHeightChange } = props;
  const inverse = colors.surface;
  const link = themeColorWithContrast(colors.primary, colors.text, 4.5);
  const failed = props.tone === "danger" || props.tone === "warning";
  const message =
    props.singleLine && props.description
      ? `${props.message}: ${props.description}`
      : props.message;
  return (
    <View
      onLayout={
        onCollapsedHeightChange &&
        ((event) => onCollapsedHeightChange(event.nativeEvent.layout.height))
      }
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        minHeight: 52,
        paddingVertical: 6,
        paddingLeft: 20,
        paddingRight: props.action || (props.onDismiss && props.dismissMode !== "swipe") ? 6 : 20,
        borderRadius: 26,
        backgroundColor: colors.text,
        boxShadow: colors.shadow,
      }}
    >
      {props.busy ? (
        <AppActivityIndicator color={inverse} />
      ) : props.icon || failed ? (
        <SymbolView
          name={props.icon ?? "exclamationmark.triangle"}
          size={20}
          type="monochrome"
          tintColor={inverse}
        />
      ) : null}
      <View style={{ flex: 1, minWidth: 0 }} accessibilityLiveRegion="polite">
        <PhoneText
          size={14}
          weight="semibold"
          numberOfLines={props.singleLine ? 1 : undefined}
          color={inverse}
        >
          {message}
        </PhoneText>
        {props.description && !props.singleLine ? (
          <PhoneText size={13} color={inverse} style={{ opacity: 0.8 }}>
            {props.description}
          </PhoneText>
        ) : null}
      </View>
      {props.action ? (
        <Pressable
          accessibilityRole="button"
          android_ripple={{ color: `${inverse}33`, borderless: true }}
          onPress={() => {
            tapHaptic();
            props.action?.onPress();
          }}
          style={{ minWidth: 48, minHeight: 48, justifyContent: "center", paddingHorizontal: 14 }}
        >
          <PhoneText size={14} weight="bold" color={link}>
            {props.action.label}
          </PhoneText>
        </Pressable>
      ) : null}
      {props.onDismiss && props.dismissMode !== "swipe" ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Dismiss message`}
          onPress={props.onDismiss}
          style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center" }}
        >
          <SymbolView name="xmark" size={18} type="monochrome" tintColor={inverse} />
        </Pressable>
      ) : null}
    </View>
  );
}
