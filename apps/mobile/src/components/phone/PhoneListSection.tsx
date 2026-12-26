import { Children, Fragment, isValidElement, type ReactElement, type ReactNode } from "react";
import { View } from "react-native";

import type { ListSectionProps } from "../ui/ListSection.types";
import { SectionProblem } from "../ui/SectionProblem";
import { PhoneText } from "./PhoneText";
import { ROW_GAP, usePhoneColors } from "./phoneTheme";

function rowsOf(children: ReactNode): ReadonlyArray<ReactNode> {
  return Children.toArray(children).flatMap((child) =>
    isValidElement(child) && child.type === Fragment
      ? rowsOf((child as ReactElement<{ readonly children?: ReactNode }>).props.children)
      : [child],
  );
}

/** Every row is a block of its own; the group rounds the outermost corners. */
export function PhoneListSection(props: ListSectionProps) {
  const colors = usePhoneColors();
  return (
    <View>
      {props.title || props.trailing ? (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            minHeight: 28,
            marginHorizontal: 6,
            marginBottom: 6,
          }}
        >
          <View
            style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 8 }}
          >
            {props.titleIcon}
            <PhoneText
              size={14}
              weight="bold"
              accessibilityRole="header"
              color={colors.textMuted}
              style={{ flexShrink: 1 }}
            >
              {props.title}
            </PhoneText>
          </View>
          {props.trailing}
        </View>
      ) : null}
      <View style={{ gap: ROW_GAP, borderRadius: 22, overflow: "hidden" }}>
        {rowsOf(props.children).map((row, index) => (
          <View
            key={isValidElement(row) ? row.key : index}
            style={{ borderRadius: 6, overflow: "hidden", backgroundColor: colors.card }}
          >
            {row}
          </View>
        ))}
      </View>
      {props.problem ? (
        <View style={{ marginTop: 8 }}>
          <SectionProblem message={props.problem} />
        </View>
      ) : null}
      {props.footer ? (
        <PhoneText
          size={13}
          color={colors.textMuted}
          style={{ marginTop: 8, marginHorizontal: 16 }}
        >
          {props.footer}
        </PhoneText>
      ) : null}
    </View>
  );
}
