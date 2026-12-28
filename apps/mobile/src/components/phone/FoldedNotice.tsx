import { useState } from "react";
import { Pressable } from "react-native";

import { SymbolView } from "../ui/AppSymbol";
import { PhoneText } from "./PhoneText";
import { usePhoneColors } from "./phoneTheme";

/** Something that went wrong beside a list that is there: one line, all of it when tapped. */
export function FoldedNotice(props: { readonly message: string }) {
  const colors = usePhoneColors();
  const [expanded, setExpanded] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.message}
      accessibilityState={{ expanded }}
      onPress={() => setExpanded((value) => !value)}
      // A long press selects the text; collapsing under that selection crashes Android's
      // smart-select animation, so it must not also count as a press.
      onLongPress={() => undefined}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        minHeight: 48,
        marginHorizontal: 16,
        marginBottom: 10,
        paddingHorizontal: 18,
        paddingVertical: 10,
        borderRadius: 22,
        backgroundColor: colors.tertiary,
      }}
    >
      <PhoneText
        size={14}
        selectable={expanded}
        numberOfLines={expanded ? undefined : 1}
        color={colors.onTertiary}
        style={{ flex: 1, minWidth: 0 }}
      >
        {props.message}
      </PhoneText>
      <SymbolView
        name={expanded ? "chevron.up" : "chevron.down"}
        size={14}
        type="monochrome"
        tintColor={colors.onTertiary}
      />
    </Pressable>
  );
}
