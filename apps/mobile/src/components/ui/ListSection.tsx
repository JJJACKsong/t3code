import { MOBILE_SHAPE } from "../../lib/designTokens";
import { Children, Fragment, isValidElement } from "react";
import { Platform, StyleSheet, View } from "react-native";

import { useAndroidPhone } from "../../features/layout/useAndroidPhone";
import { PhoneListSection } from "../phone/PhoneListSection";
import { AppText as Text } from "./AppText";
import type { ListSectionProps } from "./ListSection.types";
import { SectionProblem } from "./SectionProblem";

export const LIST_SECTION_RADIUS =
  Platform.OS === "android" ? MOBILE_SHAPE.group.android : MOBILE_SHAPE.group.ios;

export function ListSection(props: ListSectionProps) {
  return useAndroidPhone() ? <PhoneListSection {...props} /> : <GroupedSection {...props} />;
}

function GroupedSection(props: ListSectionProps) {
  return (
    <View className="gap-2">
      {props.title ? (
        <View className="flex-row items-center justify-between gap-3">
          <View
            className={
              Platform.OS === "android"
                ? "min-w-0 flex-1 flex-row items-center gap-2 px-4"
                : "min-w-0 flex-1 flex-row items-center gap-2 px-2"
            }
          >
            {props.titleIcon}
            <Text textRole="footnote" className="shrink font-t3-medium text-foreground-muted">
              {props.title}
            </Text>
          </View>
          {props.trailing}
        </View>
      ) : null}
      <View
        className="overflow-hidden border-continuous bg-grouped-card"
        style={{ borderRadius: LIST_SECTION_RADIUS }}
      >
        {props.separated
          ? Children.toArray(props.children).map((row, index) => (
              <Fragment key={isValidElement(row) ? row.key : index}>
                {index > 0 ? (
                  <View
                    className="ml-4 bg-border-subtle"
                    style={{ height: StyleSheet.hairlineWidth }}
                  />
                ) : null}
                {row}
              </Fragment>
            ))
          : props.children}
      </View>
      {props.problem ? <SectionProblem message={props.problem} /> : null}
      {props.footer ? (
        <Text textRole="footnote" className="px-4 text-foreground-muted">
          {props.footer}
        </Text>
      ) : null}
    </View>
  );
}
