import { MOBILE_SHAPE } from "../../lib/designTokens";
import { Children, Fragment, isValidElement, type ReactElement, type ReactNode } from "react";
import { Platform, StyleSheet, View } from "react-native";

import { useAndroidPhone } from "../../features/layout/useAndroidPhone";
import { cn } from "../../lib/cn";
import { ROW_GAP, usePhoneTextSize } from "../phone/phoneTheme";
import { AppText as Text } from "./AppText";
import type { ListSectionProps } from "./ListSection.types";
import { SectionProblem } from "./SectionProblem";

export const LIST_SECTION_RADIUS =
  Platform.OS === "android" ? MOBILE_SHAPE.group.android : MOBILE_SHAPE.group.ios;

const isFragment = (node: ReactNode): node is ReactElement<{ readonly children?: ReactNode }> =>
  isValidElement(node) && node.type === Fragment;

/** On a phone every row is a block of its own, and the group rounds the outermost corners. */
function rowsOf(
  children: ReactNode,
  phone: boolean,
  separated: boolean,
  movable = false,
): ReactNode {
  return Children.toArray(children).map((row, index) => (
    <Fragment key={isValidElement(row) ? row.key : index}>
      {separated && !phone && index > 0 ? (
        <View className="ml-4 bg-border-subtle" style={{ height: StyleSheet.hairlineWidth }} />
      ) : null}
      {isFragment(row) ? (
        rowsOf(row.props.children, phone, false, movable)
      ) : (
        <View
          className={phone && !movable ? "bg-grouped-card" : undefined}
          style={phone && !movable ? { borderRadius: 6, overflow: "hidden" } : undefined}
        >
          {row}
        </View>
      )}
    </Fragment>
  ));
}

/** The rows of one component, which its section would otherwise draw as a single row. */
export function ListRows(props: {
  readonly children: ReactNode;
  /** The card around them where no section draws it, by the look it has off a phone. */
  readonly card?: string;
  /** The rows draw their own card, so one being dragged shows over the others. */
  readonly movable?: boolean;
}) {
  const phone = useAndroidPhone();
  const { card } = props;
  return (
    <View
      collapsable={false}
      className={cn(card !== undefined && "overflow-hidden", phone ? "bg-screen" : card)}
      style={
        phone ? { gap: ROW_GAP, ...(card === undefined ? {} : { borderRadius: 22 }) } : undefined
      }
    >
      {rowsOf(props.children, phone, false, props.movable)}
    </View>
  );
}

/** Opening a foldable changes the look alone, so what is typed or open inside a row stays. */
export function ListSection(props: ListSectionProps) {
  const phone = useAndroidPhone();
  const phoneText = usePhoneTextSize();
  return (
    <View className={phone ? undefined : "gap-2"}>
      {props.title || (phone && props.trailing) ? (
        <View
          className="flex-row items-center justify-between gap-3"
          style={phone ? { minHeight: 28, marginHorizontal: 6, marginBottom: 6 } : undefined}
        >
          <View
            className={cn(
              "min-w-0 flex-1 flex-row items-center gap-2",
              !phone && (Platform.OS === "android" ? "px-4" : "px-2"),
            )}
          >
            {props.titleIcon}
            <Text
              textRole="footnote"
              accessibilityRole={phone ? "header" : undefined}
              className={cn(
                "shrink text-foreground-muted",
                phone ? "font-t3-bold" : "font-t3-medium",
              )}
              style={phone ? phoneText(14) : undefined}
            >
              {props.title}
            </Text>
          </View>
          {props.trailing}
        </View>
      ) : null}
      <View
        className={cn("overflow-hidden", !phone && "border-continuous bg-grouped-card")}
        style={phone ? { gap: ROW_GAP, borderRadius: 22 } : { borderRadius: LIST_SECTION_RADIUS }}
      >
        {rowsOf(props.children, phone, props.separated === true)}
      </View>
      {props.problem ? (
        <View style={phone ? { marginTop: 8 } : undefined}>
          <SectionProblem message={props.problem} />
        </View>
      ) : null}
      {props.footer ? (
        <Text
          textRole="footnote"
          className="px-4 text-foreground-muted"
          style={phone ? [phoneText(13), { marginTop: 8 }] : undefined}
        >
          {props.footer}
        </Text>
      ) : null}
    </View>
  );
}
