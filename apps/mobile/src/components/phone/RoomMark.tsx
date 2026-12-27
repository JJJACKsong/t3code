import { part, plural, useGT } from "gt-react-native";
import { View } from "react-native";

import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { SymbolView } from "../ui/AppSymbol";
import { usePhoneColors } from "./phoneTheme";

/** How many take part in a room, the lead included. */
export function usePeopleLabel() {
  const gt = useGT();
  return (count: number) =>
    gt({ context: "how many agents take part in a group chat" })`${plural(
      { count },
      { one: part`${{ count }} person`, other: part`${{ count }} people` },
    )}`;
}

/** What a screen reader says of a room before its name. */
export function useRoomLabel() {
  const gt = useGT();
  const people = usePeopleLabel();
  return (count?: number) =>
    [gt`Group chat`, count === undefined ? null : people(count)].filter(Boolean).join(", ");
}

/** The one sign of a room, wherever it or something of it is listed. Single chats have none. */
export function RoomMark(props: {
  /** How many take part, where that is known. */
  readonly people?: number | undefined;
  readonly size?: number;
  /** The text color of a tinted row. */
  readonly color?: string | undefined;
}) {
  const colors = usePhoneColors();
  const label = useRoomLabel()(props.people);
  const { size = 36 } = props;
  const color = props.color ?? colors.primaryText;
  return (
    <View
      accessibilityLabel={label}
      style={{
        width: size,
        height: size,
        flexShrink: 0,
        borderRadius: size / 2,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: themeColorWithAlpha(color, 0.14),
      }}
    >
      <SymbolView name="person.2" size={Math.round(size * 0.56)} tintColor={color} />
    </View>
  );
}
