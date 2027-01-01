import { useGT } from "gt-react-native";
import type { ReactNode, RefObject } from "react";
import { View, type TextInputInstance } from "react-native";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useEntering } from "../../../components/phone/motion";
import { SearchField } from "../../../components/ui/SearchField";
import { WorkspaceConnectionTitle } from "../WorkspaceConnectionTitle";
import { PhoneText } from "../../../components/phone/PhoneText";
import { PhoneIconButton } from "../../../components/phone/PhoneIconButton";
import { usePhoneColors } from "../../../components/phone/phoneTheme";

function MoreButton(props: { readonly onPress: () => void }) {
  const gt = useGT();
  return (
    <PhoneIconButton
      variant="tonal"
      accessibilityLabel={gt`More`}
      icon="ellipsis"
      onPress={props.onPress}
    />
  );
}

export interface PhoneHeaderSearch {
  readonly open: boolean;
  /** Names what is searched. */
  readonly label: string;
  readonly query: string;
  readonly inputRef: RefObject<TextInputInstance | null>;
  readonly onOpen: () => void;
  readonly onClose: () => void;
  readonly onChange: (query: string) => void;
  readonly onSubmit: () => void;
  /** Allows adjusting filters without clearing or closing search. */
  readonly onOpenFilter?: (() => void) | undefined;
}

export function PhoneHeader(props: {
  readonly title: string;
  readonly onBack?: (() => void) | undefined;
  /** Set where the page has a list to search. */
  readonly search?: PhoneHeaderSearch | undefined;
  readonly actions?: ReactNode;
  readonly onOpenMore?: (() => void) | undefined;
  readonly onOpenEnvironments: () => void;
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  const insets = useSafeAreaInsets();
  const { search } = props;
  const searching = search?.open === true;
  const searchEntering = useEntering();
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
        paddingRight: insets.right + 22,
      }}
    >
      {searching ? (
        <PhoneIconButton
          variant="tonal"
          accessibilityLabel={gt`Close search`}
          icon="chevron.left"
          onPress={search.onClose}
        />
      ) : props.onBack ? (
        <PhoneIconButton
          variant="tonal"
          accessibilityLabel={gt`Back`}
          icon="chevron.left"
          onPress={props.onBack}
        />
      ) : null}
      {searching ? (
        <Animated.View entering={searchEntering} style={{ flex: 1, minWidth: 0 }}>
          <SearchField
            inputRef={search.inputRef}
            accessibilityLabel={search.label}
            clearAccessibilityLabel={gt`Clear search`}
            placeholder={gt({ context: "search field placeholder" })`Search`}
            value={search.query}
            onChangeText={search.onChange}
            onSubmit={search.onSubmit}
          />
        </Animated.View>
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
      {search && !searching ? (
        <PhoneIconButton
          variant="tonal"
          accessibilityLabel={search.label}
          icon="magnifyingglass"
          onPress={search.onOpen}
        />
      ) : null}
      {searching && search.onOpenFilter ? (
        <PhoneIconButton
          variant="tonal"
          accessibilityLabel={gt({
            context: "menu entry and sheet title, narrows the list of conversations",
          })`Filter`}
          icon="line.3.horizontal.decrease"
          onPress={search.onOpenFilter}
        />
      ) : null}
      {searching ? null : props.actions}
      {searching || !props.onOpenMore ? null : <MoreButton onPress={props.onOpenMore} />}
    </View>
  );
}
