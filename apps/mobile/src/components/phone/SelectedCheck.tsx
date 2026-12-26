import { View } from "react-native";

import { CheckMark } from "./SheetList";
import { usePhoneColors } from "./phoneTheme";

/** Ends a chosen row; the row itself reports the state to the screen reader. */
export function SelectedCheck() {
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <CheckMark color={usePhoneColors().onAccent} />
    </View>
  );
}
