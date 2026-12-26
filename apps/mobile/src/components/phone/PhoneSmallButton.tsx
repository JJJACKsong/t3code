import type { ButtonProps } from "../ui/Button.types";
import { PhoneText } from "./PhoneText";
import { PressMorph } from "./PressMorph";
import { usePhoneColors } from "./phoneTheme";

/** Drawn at 32 on a line of 48, all of which it answers to. */
export function PhoneSmallButton(props: ButtonProps) {
  const colors = usePhoneColors();
  return (
    <PressMorph
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      {...(props.accessibilityHint ? { accessibilityHint: props.accessibilityHint } : {})}
      backgroundColor={colors.raised}
      radius={10}
      pressedRadius={16}
      disabled={props.disabled === true || props.loading === true}
      hitSlop={{ top: 8, bottom: 8 }}
      onPress={props.onPress}
      style={{ flexShrink: 0, maxWidth: 180, alignSelf: "center" }}
      contentStyle={{ minHeight: 32, minWidth: 48, paddingHorizontal: 11 }}
    >
      <PhoneText size={12.5} weight="semibold" inControl numberOfLines={1} color={colors.text}>
        {props.label}
      </PhoneText>
    </PressMorph>
  );
}
