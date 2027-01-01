import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import { PierreEntryIcon } from "../PierreEntryIcon";
import { PhoneText } from "./PhoneText";
import { ROW_GAP, rowCorners, usePhoneColors } from "./phoneTheme";
import { StandingShape } from "./StandingShape";

const STEP = 14;
const DEEPEST_STEP = 4;

/** A file or a folder among others, set in as deep as it lies. */
export function PhoneTreeRow(props: {
  readonly path: string;
  /** Whether it is open, or null for a file. */
  readonly expanded: boolean | null;
  readonly depth: number;
  readonly first: boolean;
  readonly last: boolean;
  readonly selected?: boolean;
  readonly dimmed?: boolean;
  readonly accessibilityLabel: string;
  readonly trailing?: ReactNode;
  readonly onPressIn?: () => void;
  readonly onPress: () => void;
  readonly children: ReactNode;
}) {
  const colors = usePhoneColors();
  const { expanded, selected } = props;
  return (
    <View
      style={[
        rowCorners(props.first, props.last),
        {
          marginHorizontal: 16,
          marginBottom: ROW_GAP,
          overflow: "hidden",
          backgroundColor: selected ? colors.accent : colors.card,
        },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.accessibilityLabel}
        accessibilityState={{
          selected: selected === true,
          ...(expanded === null ? {} : { expanded }),
        }}
        android_ripple={{ color: `${colors.text}22` }}
        onPressIn={props.onPressIn}
        onPress={props.onPress}
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          minHeight: 56,
          paddingVertical: 8,
          paddingRight: 16,
          paddingLeft: 14 + Math.min(props.depth, DEEPEST_STEP) * STEP,
        }}
      >
        {expanded === null ? (
          <PierreEntryIcon path={props.path} kind="file" size={20} />
        ) : (
          <StandingShape tone="calm" icon={expanded ? "chevron.down" : "chevron.right"} size={34} />
        )}
        <PhoneText
          size={15.5}
          weight="semibold"
          numberOfLines={1}
          ellipsizeMode="middle"
          color={selected ? colors.onAccent : props.dimmed ? colors.textMuted : colors.text}
          style={{ flex: 1, minWidth: 0 }}
        >
          {props.children}
        </PhoneText>
        {props.trailing}
      </Pressable>
    </View>
  );
}
