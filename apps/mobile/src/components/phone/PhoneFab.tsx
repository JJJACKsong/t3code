import { View } from "react-native";

import { SymbolView } from "../ui/AppSymbol";
import type { FloatingActionButtonProps } from "../ui/FloatingActionButton.types";
import { PhoneText } from "./PhoneText";
import { PressMorph } from "./PressMorph";
import { usePhoneColors } from "./phoneTheme";

export function PhoneFab(props: FloatingActionButtonProps) {
  const colors = usePhoneColors();
  return (
    <View className={props.className} style={props.style}>
      <PressMorph
        accessibilityLabel={props.label}
        backgroundColor={colors.tertiary}
        radius={20}
        pressedRadius={30}
        onPress={props.onPress}
        style={{ boxShadow: colors.shadow }}
        contentStyle={{
          flexDirection: "row",
          gap: 10,
          minHeight: 60,
          paddingHorizontal: 20,
        }}
      >
        <SymbolView name={props.icon} size={24} tintColor={colors.onTertiary} />
        <PhoneText size={15} weight="bold" color={colors.onTertiary}>
          {props.label}
        </PhoneText>
      </PressMorph>
    </View>
  );
}
