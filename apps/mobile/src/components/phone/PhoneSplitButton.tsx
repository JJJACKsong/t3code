import { View } from "react-native";

import { AndroidAnchoredMenu } from "../ui/AndroidAnchoredMenu.android";
import type { SplitButtonProps } from "../ui/SplitButton.types";
import { SymbolView } from "../ui/AppSymbol";
import { PhoneButton } from "./PhoneButton";
import { PressMorph } from "./PressMorph";
import { usePhoneColors } from "./phoneTheme";

/** The page's main button, with the other ways to do it on a smaller button beside it. */
export function PhoneSplitButton(props: SplitButtonProps) {
  const colors = usePhoneColors();
  const menuEnabled = props.actions.some((action) => !action.attributes?.disabled);
  return (
    <View style={{ flexDirection: "row", gap: 4, width: "100%" }}>
      <View style={{ flex: 1 }}>
        <PhoneButton
          label={props.label}
          tone="primary"
          fullWidth
          onPress={props.onPress}
          {...(props.accessibilityLabel ? { accessibilityLabel: props.accessibilityLabel } : {})}
          {...(props.icon ? { icon: props.icon } : {})}
          {...(props.disabled === undefined ? {} : { disabled: props.disabled })}
          {...(props.loading === undefined ? {} : { loading: props.loading })}
        />
      </View>
      <AndroidAnchoredMenu
        title={props.menuTitle}
        actions={props.actions}
        onPressAction={({ nativeEvent }) => props.onPressAction(nativeEvent.event)}
      >
        {(open) => (
          <PressMorph
            accessibilityLabel={props.menuTitle}
            backgroundColor={colors.primary}
            radius={16}
            pressedRadius={24}
            disabled={!menuEnabled}
            onPress={open}
            contentStyle={{ width: 48, minHeight: 48 }}
          >
            <SymbolView name="chevron.down" size={18} tintColor={colors.onPrimary} />
          </PressMorph>
        )}
      </AndroidAnchoredMenu>
    </View>
  );
}
