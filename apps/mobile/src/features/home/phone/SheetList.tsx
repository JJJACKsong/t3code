import type { ReactNode } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";
import { ScrollView } from "react-native-gesture-handler";
import Svg, { Path } from "react-native-svg";

import { ROW_GAP, rowCorners } from "./HomeRow";
import { PhoneText } from "./PhoneText";
import { tapHaptic, usePhoneColors } from "./phoneTheme";

export interface SheetListRow {
  readonly key: string;
  readonly title: string;
  readonly detail?: string | undefined;
  /** Set on rows that are one choice of several. */
  readonly selected?: boolean | undefined;
  readonly onPress: () => void;
}

/** The rows of a sheet, scrolling once they outgrow it. */
export function SheetScroll(props: { readonly children: ReactNode }) {
  const { height } = useWindowDimensions();
  return (
    <ScrollView
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      style={{ flexGrow: 0, maxHeight: height * 0.62, borderRadius: 22 }}
    >
      {props.children}
    </ScrollView>
  );
}

export function SheetList(props: {
  readonly rows: ReadonlyArray<SheetListRow>;
  /** Announces the rows as choices, of which one is taken. */
  readonly choices?: boolean;
}) {
  const colors = usePhoneColors();
  return (
    <View style={{ gap: ROW_GAP }}>
      {props.rows.map((row, index) => (
        <View
          key={row.key}
          style={[
            rowCorners(index === 0, index === props.rows.length - 1),
            {
              overflow: "hidden",
              backgroundColor: row.selected ? colors.accent : colors.card,
            },
          ]}
        >
          <Pressable
            accessibilityRole={props.choices ? "radio" : "button"}
            accessibilityState={props.choices ? { checked: row.selected === true } : undefined}
            android_ripple={{ color: `${colors.text}22` }}
            onPress={() => {
              tapHaptic();
              row.onPress();
            }}
            style={{
              minHeight: 56,
              flexDirection: "row",
              alignItems: "center",
              gap: 12,
              paddingHorizontal: 14,
              paddingVertical: 8,
            }}
          >
            <View style={{ flex: 1, minWidth: 0 }}>
              <PhoneText
                size={15}
                weight="semibold"
                numberOfLines={2}
                color={row.selected ? colors.onAccent : colors.text}
              >
                {row.title}
              </PhoneText>
              {row.detail ? (
                <PhoneText
                  size={13}
                  numberOfLines={1}
                  color={row.selected ? colors.onAccent : colors.textMuted}
                >
                  {row.detail}
                </PhoneText>
              ) : null}
            </View>
            {row.selected ? (
              <Svg width={20} height={20} viewBox="0 0 20 20">
                <Path
                  d="M4 10.5l4 4 8-9"
                  fill="none"
                  stroke={colors.onAccent}
                  strokeWidth={2.6}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </Svg>
            ) : null}
          </Pressable>
        </View>
      ))}
    </View>
  );
}
