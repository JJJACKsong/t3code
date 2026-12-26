import { useGT } from "gt-react-native";
import type { RefObject } from "react";
import { View, type TextInputInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView, type AppSymbolName } from "../../../components/ui/AppSymbol";
import { SearchField } from "../../../components/ui/SearchField";
import { WorkspaceConnectionTitle } from "../WorkspaceConnectionTitle";
import { PhoneText } from "./PhoneText";
import { PressMorph } from "./PressMorph";
import { usePhoneColors } from "./phoneTheme";

const BUTTON = 42;

function HeaderButton(props: {
  readonly label: string;
  readonly icon: AppSymbolName;
  readonly highlighted?: boolean;
  readonly onPress: () => void;
}) {
  const colors = usePhoneColors();
  return (
    <PressMorph
      accessibilityLabel={props.label}
      backgroundColor={props.highlighted ? colors.accent : colors.raised}
      radius={15}
      pressedRadius={21}
      onPress={props.onPress}
      contentStyle={{ width: BUTTON, height: BUTTON }}
    >
      <SymbolView
        name={props.icon}
        size={20}
        tintColor={props.highlighted ? colors.onAccent : colors.text}
      />
    </PressMorph>
  );
}

export function MoreButton(props: { readonly onPress: () => void }) {
  const gt = useGT();
  return <HeaderButton label={gt`More`} icon="ellipsis" onPress={props.onPress} />;
}

export interface PhoneHeaderSearch {
  readonly open: boolean;
  readonly query: string;
  readonly inputRef: RefObject<TextInputInstance | null>;
  readonly onOpen: () => void;
  readonly onClose: () => void;
  readonly onChange: (query: string) => void;
  readonly onSubmit: () => void;
}

export function PhoneHeader(props: {
  readonly title: string;
  readonly onBack?: (() => void) | undefined;
  /** Set where the page has a list to search. */
  readonly search?: PhoneHeaderSearch | undefined;
  /** Set while a filter hides rows, so it shows and can be changed. */
  readonly onOpenFilter?: (() => void) | undefined;
  readonly onOpenMore: () => void;
  readonly onOpenEnvironments: () => void;
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  const insets = useSafeAreaInsets();
  const { search } = props;
  const searching = search?.open === true;
  const title = (
    <PhoneText
      size={29}
      weight="bold"
      lineHeight={1.25}
      accessibilityRole="header"
      numberOfLines={1}
      adjustsFontSizeToFit
      minimumFontScale={0.6}
      color={colors.text}
      style={{ flex: 1 }}
    >
      {props.title}
    </PhoneText>
  );
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        minHeight: 60,
        paddingTop: insets.top + 10,
        paddingBottom: 12,
        paddingLeft: insets.left + (props.onBack || searching ? 12 : 22),
        paddingRight: insets.right + 16,
      }}
    >
      {searching ? (
        <HeaderButton label={gt`Close search`} icon="chevron.left" onPress={search.onClose} />
      ) : props.onBack ? (
        <HeaderButton label={gt`Back`} icon="chevron.left" onPress={props.onBack} />
      ) : null}
      {searching ? (
        <SearchField
          inputRef={search.inputRef}
          accessibilityLabel={gt`Search chats`}
          clearAccessibilityLabel={gt`Clear search`}
          placeholder={gt({ context: "search field placeholder" })`Search`}
          value={search.query}
          onChangeText={search.onChange}
          onSubmit={search.onSubmit}
        />
      ) : search ? (
        <WorkspaceConnectionTitle
          grow
          size="pageTitle"
          brand={title}
          onPress={props.onOpenEnvironments}
        />
      ) : (
        title
      )}
      {props.onOpenFilter ? (
        <HeaderButton
          highlighted
          label={gt({
            context: "menu entry and sheet title, narrows the list of conversations",
          })`Filter`}
          icon="line.3.horizontal.decrease"
          onPress={props.onOpenFilter}
        />
      ) : null}
      {search && !searching ? (
        <HeaderButton label={gt`Search chats`} icon="magnifyingglass" onPress={search.onOpen} />
      ) : null}
      {searching ? null : <MoreButton onPress={props.onOpenMore} />}
    </View>
  );
}
