import { useGT } from "gt-react-native";
import { View } from "react-native";

import { PhoneIconButton } from "../../../components/phone/PhoneIconButton";
import { PhoneRow } from "../../../components/phone/PhoneRow";
import { PhoneText } from "../../../components/phone/PhoneText";
import { usePhoneColors } from "../../../components/phone/phoneTheme";
import { RoomMark } from "../../../components/phone/RoomMark";
import { WorkspaceIcon } from "../../../components/phone/WorkspaceIcon";
import { RelativeTime } from "../../../components/RelativeTime";
import { AndroidAnchoredMenu } from "../../../components/ui/AndroidAnchoredMenu.android";
import type { LedRoom } from "../../../state/rooms";

export function ArchiveHeading(props: { readonly workspaceKey: string; readonly title: string }) {
  const colors = usePhoneColors();
  return (
    <View
      style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: 6, minHeight: 48 }}
    >
      <WorkspaceIcon workspaceKey={props.workspaceKey} title={props.title} size={30} />
      <PhoneText
        size={16}
        weight="bold"
        accessibilityRole="header"
        numberOfLines={1}
        color={colors.text}
        style={{ flexShrink: 1 }}
      >
        {props.title}
      </PhoneText>
    </View>
  );
}

const RESTORE = "restore";
const DELETE = "delete";

export function ArchiveRow(props: {
  readonly title: string;
  readonly detail: string;
  /** The room this is, or the one this conversation leads. */
  readonly room: Pick<LedRoom, "people"> | undefined;
  readonly archivedAt: string;
  readonly first: boolean;
  readonly last: boolean;
  readonly onPress?: () => void;
  /** Left out where this phone may not change it. */
  readonly actions?: { readonly onRestore: () => void; readonly onDelete?: () => void } | undefined;
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  const { actions } = props;
  return (
    <PhoneRow
      still
      onPress={props.onPress}
      leading={props.room ? <RoomMark people={props.room.people} /> : undefined}
      title={props.title}
      titleLines={2}
      detail={props.detail}
      detailLines={2}
      first={props.first}
      last={props.last}
      trailing={
        <>
          <PhoneText size={13} inControl color={colors.textMuted}>
            <RelativeTime timestamp={props.archivedAt} />
          </PhoneText>
          {actions ? (
            <AndroidAnchoredMenu
              title={props.title}
              actions={[
                {
                  id: RESTORE,
                  title: gt({ context: "verb, swipe action" })`Unarchive`,
                  image: "arrow.uturn.backward",
                },
                ...(actions.onDelete
                  ? [
                      {
                        id: DELETE,
                        title: gt({ context: "verb, thread action" })`Delete`,
                        image: "trash",
                        attributes: { destructive: true },
                      },
                    ]
                  : []),
              ]}
              onPressAction={({ nativeEvent }) =>
                nativeEvent.event === RESTORE ? actions.onRestore() : actions.onDelete?.()
              }
            >
              {(open) => (
                <PhoneIconButton
                  icon="ellipsis"
                  accessibilityLabel={gt`More for ${{ title: props.title }}`}
                  onPress={open}
                />
              )}
            </AndroidAnchoredMenu>
          ) : null}
        </>
      }
    />
  );
}
