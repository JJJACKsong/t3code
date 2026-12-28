import type { ReactNode } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";
import { ScrollView } from "react-native-gesture-handler";
import { useKeyboardState } from "react-native-keyboard-controller";
import Svg, { Path } from "react-native-svg";

import { SymbolView, type AppSymbolName } from "../ui/AppSymbol";
import { PhoneText } from "./PhoneText";
import { ROW_GAP, rowCorners, tapHaptic, usePhoneColors } from "./phoneTheme";

export function CheckMark(props: { readonly color: string }) {
  return (
    <Svg width={20} height={20} viewBox="0 0 20 20">
      <Path
        d="M4 10.5l4 4 8-9"
        fill="none"
        stroke={props.color}
        strokeWidth={2.6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export interface SheetListRow {
  readonly key: string;
  readonly title: string;
  readonly detail?: string | undefined;
  readonly icon?: AppSymbolName | undefined;
  readonly iconColor?: string | undefined;
  /** In the icon's place, a mark with colors of its own. */
  readonly leading?: ReactNode;
  /** Set on rows that are one choice of several. */
  readonly selected?: boolean | undefined;
  readonly danger?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  /** Leads to more rows instead of doing something. */
  readonly opens?: boolean | undefined;
  readonly onPress: () => void;
}

/** Two rows, for a window with next to nothing left over its keyboard. */
const LEAST_HEIGHT = 119;

/** The rows of a sheet, scrolling once they outgrow it. */
export function SheetScroll(props: { readonly children: ReactNode }) {
  const { height } = useWindowDimensions();
  const keyboardHeight = useKeyboardState((state) => (state.isVisible ? state.height : 0));
  return (
    <ScrollView
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      style={{
        flexGrow: 0,
        maxHeight: Math.max(LEAST_HEIGHT, (height - keyboardHeight) * 0.62),
        borderRadius: 22,
      }}
    >
      {props.children}
    </ScrollView>
  );
}

export function SheetList(props: { readonly rows: ReadonlyArray<SheetListRow> }) {
  const colors = usePhoneColors();
  const textOf = (row: SheetListRow) =>
    row.selected ? colors.onAccent : row.danger ? colors.danger : colors.text;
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
            accessibilityRole={row.selected === undefined ? "button" : "radio"}
            accessibilityState={{
              disabled: row.disabled === true,
              ...(row.selected === undefined ? {} : { checked: row.selected }),
            }}
            disabled={row.disabled === true}
            android_ripple={{ color: `${colors.text}22` }}
            onPress={() => {
              tapHaptic();
              row.onPress();
            }}
            style={{
              minHeight: 58,
              flexDirection: "row",
              alignItems: "center",
              gap: 12,
              paddingHorizontal: 16,
              paddingVertical: 9,
              opacity: row.disabled ? 0.45 : 1,
            }}
          >
            {row.icon ? (
              <SymbolView
                name={row.icon}
                size={22}
                type="monochrome"
                tintColor={row.iconColor ?? textOf(row)}
              />
            ) : (
              row.leading
            )}
            <View style={{ flex: 1, minWidth: 0 }}>
              <PhoneText size={15} weight="semibold" numberOfLines={2} color={textOf(row)}>
                {row.title}
              </PhoneText>
              {row.detail ? (
                <PhoneText
                  size={13}
                  numberOfLines={2}
                  color={row.selected ? colors.onAccent : colors.textMuted}
                >
                  {row.detail}
                </PhoneText>
              ) : null}
            </View>
            {row.selected ? (
              <CheckMark color={colors.onAccent} />
            ) : row.opens ? (
              <SymbolView
                name="chevron.right"
                size={16}
                type="monochrome"
                tintColor={colors.textMuted}
              />
            ) : null}
          </Pressable>
        </View>
      ))}
    </View>
  );
}
