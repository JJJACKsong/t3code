import type { FloatingActionButtonProps } from "./FloatingActionButton.types";
import { NativeThemeHost } from "./NativeThemeHost.android";
import { Box, ExtendedFloatingActionButton, Text } from "@expo/ui/jetpack-compose";
import { defaultMinSize, height, size } from "@expo/ui/jetpack-compose/modifiers";
import { View } from "react-native";
import { useAndroidControlSizing } from "./useAndroidControlSizing";
import { useAndroidPhone } from "../../features/layout/useAndroidPhone";
import { PhoneFab } from "../phone/PhoneFab";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { useScaledTextRole } from "../../features/settings/appearance/useScaledTextRole";
import { SymbolView } from "./AppSymbol";

export function FloatingActionButton(props: FloatingActionButtonProps) {
  return useAndroidPhone() ? <PhoneFab {...props} /> : <MaterialFab {...props} />;
}

function MaterialFab(props: FloatingActionButtonProps) {
  const { themeVariables: colors } = useAppearancePreferences();
  const typography = useScaledTextRole("footnote");
  const { iconSize, fabSize } = useAndroidControlSizing();
  return (
    <View
      accessible
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityActions={[{ name: "activate" }]}
      onAccessibilityAction={props.onPress}
      className={props.className}
      style={props.style}
    >
      <View importantForAccessibility="no-hide-descendants">
        <NativeThemeHost matchContents ignoreSafeAreaKeyboardInsets>
          <ExtendedFloatingActionButton
            modifiers={[defaultMinSize({ minWidth: fabSize }), height(fabSize)]}
            containerColor={colors["--color-primary"]}
            onClick={props.onPress}
          >
            <ExtendedFloatingActionButton.Icon>
              <Box modifiers={[size(iconSize, iconSize)]} />
            </ExtendedFloatingActionButton.Icon>
            <ExtendedFloatingActionButton.Text>
              <Text
                color={colors["--color-primary-foreground"]}
                style={{ ...typography, fontWeight: "500" }}
              >
                {props.label}
              </Text>
            </ExtendedFloatingActionButton.Text>
          </ExtendedFloatingActionButton>
        </NativeThemeHost>
      </View>
      {/* The RN icon stays outside Compose so it cannot intercept native button taps. */}
      <View pointerEvents="none" className="absolute inset-y-0 justify-center" style={{ left: 16 }}>
        <SymbolView
          name={props.icon}
          size={iconSize}
          tintColorClassName="accent-primary-foreground"
        />
      </View>
    </View>
  );
}
