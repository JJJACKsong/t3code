import { View } from "react-native";

import { SymbolView } from "../ui/AppSymbol";
import type { FloatingActionButtonProps } from "../ui/FloatingActionButton.types";
import { PhoneText } from "./PhoneText";
import { PressMorph } from "./PressMorph";
import { usePhoneColors } from "./phoneTheme";

export function PhoneFab(props: FloatingActionButtonProps) {
  const colors = usePhoneColors();
  const labeled = props.variant === "extended" && props.expanded !== false;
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
          minWidth: 60,
          minHeight: 60,
          paddingHorizontal: labeled ? 20 : 0,
        }}
      >
        <SymbolView name={props.icon} size={24} tintColor={colors.onTertiary} />
        {labeled ? (
          <PhoneText size={15} weight="bold" color={colors.onTertiary}>
            {props.label}
          </PhoneText>
        ) : null}
      </PressMorph>
    </View>
  );
}
