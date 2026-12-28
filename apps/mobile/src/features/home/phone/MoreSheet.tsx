import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import type { AppBarMenuItem } from "../../../components/ui/AppBar.types";
import { mobilePreferencesAtom } from "../../../state/preferences";
import {
  resolveHiddenNavigationTabs,
  type NavigationTab,
} from "../../layout/workspace/navigation-tab-order";
import { useSelectWorkspaceTab } from "../../layout/workspace/useSelectWorkspaceTab";
import { pushSettingsPage } from "../../settings/settings-navigation";
import { PhoneSheet } from "../../../components/phone/PhoneSheet";
import { PhoneText } from "../../../components/phone/PhoneText";
import { usePhoneColors } from "../../../components/phone/phoneTheme";
import { SheetTitle } from "../../../components/phone/SheetAction";
import { SheetList, SheetScroll, type SheetListRow } from "../../../components/phone/SheetList";

/** Everything that has no place in the bar. */
export function MoreSheet(props: {
  readonly open: boolean;
  readonly immediateExit?: boolean;
  readonly onClose: () => void;
  readonly onOpenFolders: () => void;
  readonly onOpenFilter: () => void;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const selectTab = useSelectWorkspaceTab();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const hidden = resolveHiddenNavigationTabs(
    AsyncResult.isSuccess(preferences) ? preferences.value.hiddenNavigationTabs : undefined,
  );
  const go = (action: () => void) => () => {
    props.onClose();
    action();
  };
  const pages: ReadonlyArray<SheetListRow & { readonly key: NavigationTab }> = [
    {
      key: "pullRequests",
      title: gt({ context: "short menu entry for pull requests" })`PR`,
      onPress: go(() => selectTab("pullRequests")),
    },
    {
      key: "issues",
      title: gt({ context: "short menu entry for issues" })`Issue`,
      onPress: go(() => selectTab("issues")),
    },
    {
      key: "usage",
      title: gt({ context: "navigation tab, provider usage limits" })`Usage`,
      onPress: go(() => selectTab("usage")),
    },
  ];
  return (
    <PhoneSheet
      open={props.open}
      immediateExit={props.immediateExit}
      label={gt`More`}
      onClose={props.onClose}
    >
      <SheetTitle>{gt`More`}</SheetTitle>
      <SheetScroll>
        <SheetList
          rows={[
            ...pages.filter((page) => !hidden.includes(page.key)),
            { key: "folders", title: gt`Project folders`, onPress: go(props.onOpenFolders) },
            {
              key: "filter",
              title: gt({
                context: "menu entry and sheet title, narrows the list of conversations",
              })`Filter`,
              onPress: go(props.onOpenFilter),
            },
            {
              key: "archive",
              title: gt({ context: "menu entry, archived threads" })`Archive`,
              onPress: go(() => pushSettingsPage(navigation, "SettingsArchive")),
            },
            {
              key: "settings",
              title: gt({ context: "menu entry, app settings" })`Settings`,
              onPress: go(() => selectTab("settings")),
            },
          ]}
        />
      </SheetScroll>
    </PhoneSheet>
  );
}

/** The filters of the conversation list. A choice shows behind the sheet at once. */
export function FilterSheet(props: {
  readonly open: boolean;
  readonly items: ReadonlyArray<AppBarMenuItem>;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  const rowOf = (item: AppBarMenuItem): ReadonlyArray<SheetListRow> =>
    "items" in item
      ? []
      : [
          {
            key: item.id,
            title: item.title,
            selected: item.selected,
            onPress: () => {
              item.onPress();
              if (item.selected === undefined) props.onClose();
            },
          },
        ];
  const single = props.items.flatMap(rowOf);
  return (
    <PhoneSheet
      open={props.open}
      label={gt({
        context: "menu entry and sheet title, narrows the list of conversations",
      })`Filter`}
      onClose={props.onClose}
    >
      <SheetTitle>{gt({
        context: "menu entry and sheet title, narrows the list of conversations",
      })`Filter`}</SheetTitle>
      <SheetScroll>
        {single.length > 0 ? <SheetList rows={single} /> : null}
        {props.items.map((group) =>
          "items" in group ? (
            <View key={group.id}>
              <PhoneText
                size={14}
                weight="bold"
                accessibilityRole="header"
                color={colors.textMuted}
                style={{ marginHorizontal: 6, marginTop: 15, marginBottom: 8 }}
              >
                {group.title}
              </PhoneText>
              <SheetList rows={group.items.flatMap(rowOf)} />
            </View>
          ) : null,
        )}
      </SheetScroll>
    </PhoneSheet>
  );
}
