import type { ReactNode } from "react";
import { ScrollView } from "react-native";

/** Choices side by side over a page, which scroll on their own. */
export function ChipRow(props: {
  readonly accessibilityLabel?: string;
  readonly children: ReactNode;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      accessibilityLabel={props.accessibilityLabel}
      style={{ flexGrow: 0 }}
      contentContainerStyle={{
        gap: 6,
        paddingHorizontal: 16,
        paddingTop: 2,
        paddingBottom: 12,
      }}
    >
      {props.children}
    </ScrollView>
  );
}
