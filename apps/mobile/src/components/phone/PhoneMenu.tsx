import type { MenuAction } from "@react-native-menu/menu";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { ProviderIcon } from "../ProviderIcon";
import { isAppSymbolName } from "../ui/AppSymbol.android";
import { providerOfMenuImage } from "../ui/menuActionItems";
import { OverlayPortal } from "../ui/OverlayPortal";
import { PhoneIconButton } from "./PhoneIconButton";
import { SectionTitle } from "./PhoneRow";
import { PhoneSheetLayer } from "./PhoneSheet";
import { PhoneSheetWindow } from "./PhoneSheetWindow";
import { usePhoneColors } from "./phoneTheme";
import { SheetTitle } from "./SheetAction";
import { SheetList, SheetScroll, type SheetListRow } from "./SheetList";

const isShown = (action: MenuAction) => action.attributes?.hidden !== true;

/** The actions of a menu as rows; a group that belongs in the open keeps its rows under its name. */
function sectionsOf(actions: ReadonlyArray<MenuAction>) {
  const sections: Array<{ key: string; title: string; actions: MenuAction[] }> = [];
  let loose: MenuAction[] | null = null;
  for (const action of actions.filter(isShown)) {
    if (action.displayInline && action.subactions?.length) {
      loose = null;
      sections.push({
        key: action.id ?? action.title,
        title: action.title,
        actions: action.subactions.filter(isShown),
      });
      continue;
    }
    if (!loose) {
      loose = [];
      sections.push({ key: `loose-${sections.length}`, title: "", actions: loose });
    }
    loose.push(action);
  }
  return sections;
}

/** A menu as a sheet. `inPage` keeps the keyboard up, which a window of its own would close. */
export function PhoneMenu(props: {
  readonly open: boolean;
  readonly inPage: boolean;
  readonly title?: string | undefined;
  readonly actions: ReadonlyArray<MenuAction>;
  /** The group whose rows show instead of `actions`. */
  readonly parent: MenuAction | null;
  readonly onPress: (action: MenuAction) => void;
  readonly onBack: () => void;
  readonly onClose: () => void;
  readonly onClosed: () => void;
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  const { parent } = props;
  const title = parent?.title ?? props.title;
  const rowOf = (action: MenuAction, index: number): SheetListRow => {
    const provider = providerOfMenuImage(action.image);
    const chosen = action.subactions?.find((choice) => choice.state === "on");
    return {
      key: action.id ?? `${index}-${action.title}`,
      title: action.title,
      detail: action.subtitle ?? chosen?.title,
      icon: action.image && isAppSymbolName(action.image) ? action.image : undefined,
      leading:
        provider === null ? undefined : (
          <ProviderIcon
            provider={provider}
            size={22}
            color={action.state === "on" ? colors.onAccent : colors.text}
          />
        ),
      iconColor: typeof action.imageColor === "string" ? action.imageColor : undefined,
      selected: action.state === undefined ? undefined : action.state === "on",
      danger: action.attributes?.destructive === true,
      disabled: action.attributes?.disabled === true,
      opens: (action.subactions?.length ?? 0) > 0,
      onPress: () => props.onPress(action),
    };
  };
  const sheet = {
    open: props.open,
    label: title ?? gt`Menu`,
    onClose: props.onClose,
    onClosed: props.onClosed,
  };
  const content = (
    <>
      {parent ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 12 }}>
          <PhoneIconButton
            accessibilityLabel={gt`Back`}
            icon="chevron.left"
            variant="tonal"
            onPress={props.onBack}
          />
          <View style={{ flex: 1, marginBottom: -12 }}>
            <SheetTitle>{parent.title}</SheetTitle>
          </View>
        </View>
      ) : title ? (
        <SheetTitle>{title}</SheetTitle>
      ) : null}
      <SheetScroll>
        {sectionsOf(parent?.subactions ?? props.actions).map((section, index) => (
          <View key={section.key} style={{ marginTop: index > 0 && !section.title ? 12 : 0 }}>
            {section.title ? <SectionTitle>{section.title}</SectionTitle> : null}
            <SheetList rows={section.actions.map(rowOf)} />
          </View>
        ))}
      </SheetScroll>
    </>
  );
  if (props.inPage) {
    return (
      <OverlayPortal>
        <PhoneSheetLayer {...sheet}>{content}</PhoneSheetLayer>
      </OverlayPortal>
    );
  }
  return (
    <PhoneSheetWindow {...sheet} {...(parent ? { onBack: props.onBack } : {})}>
      {content}
    </PhoneSheetWindow>
  );
}
