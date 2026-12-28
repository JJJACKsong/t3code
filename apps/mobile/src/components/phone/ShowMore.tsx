import { part, plural, useGT } from "gt-react-native";
import { View } from "react-native";

import { PhoneText } from "./PhoneText";
import { PressMorph } from "./PressMorph";
import { usePhoneColors } from "./phoneTheme";

/** Ends a list that shows only its first rows. */
export function ShowMore(props: { readonly count: number; readonly onPress: () => void }) {
  const gt = useGT();
  const colors = usePhoneColors();
  return (
    <View style={{ alignItems: "center", marginTop: 8 }}>
      <PressMorph
        backgroundColor={colors.card}
        radius={20}
        pressedRadius={11}
        onPress={props.onPress}
        contentStyle={{ minHeight: 40, paddingHorizontal: 18 }}
      >
        <PhoneText size={13} weight="semibold" color={colors.textMuted}>
          {gt`${plural(
            { count: props.count },
            {
              one: part`Show ${{ count: props.count }} more`,
              other: part`Show ${{ count: props.count }} more`,
            },
          )}`}
        </PhoneText>
      </PressMorph>
    </View>
  );
}
