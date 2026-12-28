import { useState, type Ref } from "react";
import type { TextInputInstance } from "react-native";

import { AppTextInput } from "../ui/AppText";
import { usePhoneColors, usePhoneTextSize } from "./phoneTheme";

export function PhoneTextArea({
  ref,
  value,
  placeholder,
  accessibilityLabel,
  autoFocus,
  editable = true,
  onChangeText,
}: {
  readonly ref?: Ref<TextInputInstance>;
  readonly value: string;
  readonly placeholder: string;
  readonly accessibilityLabel: string;
  readonly autoFocus?: boolean;
  readonly editable?: boolean;
  readonly onChangeText: (text: string) => void;
}) {
  const colors = usePhoneColors();
  const textSize = usePhoneTextSize();
  const [focused, setFocused] = useState(false);
  return (
    <AppTextInput
      ref={ref}
      multiline
      autoFocus={autoFocus}
      editable={editable}
      accessibilityLabel={accessibilityLabel}
      placeholder={placeholder}
      value={value}
      onChangeText={onChangeText}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      textAlignVertical="top"
      style={[
        textSize(16, 1.5),
        {
          minHeight: 112,
          maxHeight: 220,
          marginVertical: 10,
          // With the border the text sits 16 and 14 from the edge.
          paddingHorizontal: 14,
          paddingVertical: 12,
          borderRadius: 24,
          borderWidth: 2,
          borderColor: focused ? colors.primary : colors.card,
          backgroundColor: colors.card,
          color: colors.text,
        },
      ]}
    />
  );
}
