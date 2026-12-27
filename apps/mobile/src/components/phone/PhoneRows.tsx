import type { MenuAction } from "@react-native-menu/menu";
import type { ReactNode } from "react";
import { View } from "react-native";

import { AndroidAnchoredMenu } from "../ui/AndroidAnchoredMenu.android";
import { SymbolView } from "../ui/AppSymbol";
import { PhoneRow } from "./PhoneRow";
import { ROW_GAP, usePhoneColors } from "./phoneTheme";

export interface PhoneRowSpec {
  readonly key: string;
  readonly leading?: ReactNode;
  readonly overline?: string;
  readonly title: string;
  readonly detail: string;
  /** Neither this nor a menu: the row only says something. */
  readonly onPress?: () => void;
  readonly menu?: {
    readonly actions: ReadonlyArray<MenuAction>;
    readonly onPick: (id: string) => void;
  };
}

/** A group of rows that each lead on: to a page, or to a choice. */
export function PhoneRows(props: { readonly rows: ReadonlyArray<PhoneRowSpec> }) {
  return (
    <View style={{ gap: ROW_GAP }}>
      {props.rows.map((row, index) => (
        <LeadingRow
          key={row.key}
          row={row}
          first={index === 0}
          last={index === props.rows.length - 1}
        />
      ))}
    </View>
  );
}

function LeadingRow(props: {
  readonly row: PhoneRowSpec;
  readonly first: boolean;
  readonly last: boolean;
}) {
  const { row } = props;
  const { menu, onPress } = row;
  const colors = usePhoneColors();
  const draw = (press?: () => void) => (
    <PhoneRow
      still
      leading={row.leading}
      overline={row.overline}
      title={row.title}
      detail={row.detail}
      detailLines={2}
      first={props.first}
      last={props.last}
      accessibilityLabel={[row.overline, row.title, row.detail].filter(Boolean).join(", ")}
      {...(press
        ? {
            onPress: press,
            trailing: (
              <SymbolView
                name={menu ? "chevron.down" : "chevron.right"}
                size={13}
                tintColor={colors.textMuted}
              />
            ),
          }
        : {})}
    />
  );
  return menu ? (
    <AndroidAnchoredMenu
      title={row.title}
      actions={menu.actions}
      onPressAction={({ nativeEvent }) => menu.onPick(nativeEvent.event)}
    >
      {draw}
    </AndroidAnchoredMenu>
  ) : (
    draw(onPress)
  );
}
