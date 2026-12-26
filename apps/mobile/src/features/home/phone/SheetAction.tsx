import { PhoneText } from "./PhoneText";
import { PressMorph } from "./PressMorph";
import { usePhoneColors } from "./phoneTheme";

/** The one thing a sheet is there to do. */
export function SheetAction(props: {
  readonly label: string;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  const colors = usePhoneColors();
  return (
    <PressMorph
      backgroundColor={colors.primary}
      radius={27}
      pressedRadius={14}
      disabled={props.disabled}
      onPress={props.onPress}
      contentStyle={{ minHeight: 54, paddingHorizontal: 16 }}
    >
      <PhoneText size={16} weight="bold" color={colors.onPrimary}>
        {props.label}
      </PhoneText>
    </PressMorph>
  );
}

export function SheetTitle(props: { readonly children: string }) {
  const colors = usePhoneColors();
  return (
    <PhoneText
      size={18}
      weight="bold"
      accessibilityRole="header"
      color={colors.text}
      style={{ marginHorizontal: 6, marginBottom: 12 }}
    >
      {props.children}
    </PhoneText>
  );
}

export function SheetError(props: { readonly children: string }) {
  const colors = usePhoneColors();
  return (
    <PhoneText
      size={13}
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      color={colors.danger}
      style={{ marginHorizontal: 6, marginBottom: 10 }}
    >
      {props.children}
    </PhoneText>
  );
}
