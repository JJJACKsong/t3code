import { AppActivityIndicator } from "../ui/AppActivityIndicator";
import { SymbolView } from "../ui/AppSymbol";
import type { ButtonProps } from "../ui/Button.types";
import { PhoneText } from "./PhoneText";
import { PressMorph } from "./PressMorph";
import { usePhoneColors } from "./phoneTheme";

/** One filled button per page carries the primary color; a dangerous one is told by its red words. */
export function PhoneButton(props: ButtonProps) {
  const colors = usePhoneColors();
  const tone = props.tone ?? "secondary";
  const filled = tone === "primary" || tone === "contrast";
  const disabled = Boolean(props.disabled || props.loading);
  const compact = props.size === "compact";
  const color = filled
    ? colors.onPrimary
    : tone === "danger"
      ? colors.danger
      : tone === "text"
        ? colors.primaryText
        : colors.text;
  return (
    <PressMorph
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      {...(props.accessibilityHint ? { accessibilityHint: props.accessibilityHint } : {})}
      accessibilityState={{ busy: Boolean(props.loading) }}
      backgroundColor={filled ? colors.primary : tone === "text" ? "transparent" : colors.raised}
      radius={compact ? 20 : 24}
      pressedRadius={compact ? 11 : 13}
      disabled={disabled}
      {...(compact ? { hitSlop: { top: 4, bottom: 4 } } : {})}
      onPress={props.onPress}
      style={props.fullWidth ? { width: "100%" } : { alignSelf: "flex-start", maxWidth: "100%" }}
      contentStyle={{
        flexDirection: "row",
        gap: 8,
        minWidth: 48,
        minHeight: compact ? 40 : 48,
        paddingHorizontal: tone === "text" ? 14 : compact ? 16 : 22,
        paddingVertical: 6,
      }}
    >
      {props.loading ? (
        <AppActivityIndicator size={20} color={color} />
      ) : (
        (props.leading ??
        (props.icon ? <SymbolView name={props.icon} size={18} tintColor={color} /> : null))
      )}
      <PhoneText
        size={compact ? 14 : 15}
        weight="bold"
        color={color}
        style={{ flexShrink: 1, textAlign: "center" }}
      >
        {props.label}
      </PhoneText>
    </PressMorph>
  );
}
