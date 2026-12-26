import { PhoneSmallButton } from "../../../components/phone/PhoneSmallButton";
import { PhoneText } from "../../../components/phone/PhoneText";
import { usePhoneColors } from "../../../components/phone/phoneTheme";
import { View } from "react-native";

/** Stands where the message box would be, for a room that takes no messages. */
export function RoomNote(props: {
  readonly text: string;
  readonly action: string;
  readonly onPress: () => void;
}) {
  const colors = usePhoneColors();
  return (
    <View
      style={{
        minHeight: 58,
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        marginHorizontal: 12,
        paddingLeft: 18,
        paddingRight: 10,
        paddingVertical: 5,
        borderRadius: 30,
        backgroundColor: colors.card,
      }}
    >
      <PhoneText
        size={14}
        accessibilityLiveRegion="polite"
        color={colors.textMuted}
        style={{ flex: 1 }}
      >
        {props.text}
      </PhoneText>
      <PhoneSmallButton label={props.action} onPress={props.onPress} />
    </View>
  );
}
