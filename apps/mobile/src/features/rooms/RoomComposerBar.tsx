import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  ProjectRoomSeatView,
  ProjectRoomSnapshot,
  ProjectRoomSummary,
  RoomSeatId,
} from "@t3tools/contracts/room";
import { View } from "react-native";

import { useAdaptiveWorkspaceLayout } from "../layout/adaptive-workspace-context";
import { RoomHeaderPill } from "./RoomHeaderPill";
import { RoomRecipientBar } from "./RoomRecipientBar";

/** The room's inbox pill and its recipients: one line above a phone's composer, two beside a list. */
export function RoomComposerBar(props: {
  readonly draftKey: string | null;
  readonly environmentId: EnvironmentId;
  readonly activeThreadId: ThreadId;
  readonly detail: ProjectRoomSnapshot | null;
  readonly archivedRoom: ProjectRoomSummary | null;
  readonly seats: ReadonlyArray<ProjectRoomSeatView>;
  readonly selectedSeatId: RoomSeatId | null;
  readonly onSelectSeatId: (seatId: RoomSeatId | null) => void;
  readonly onOpenInbox: () => void;
}) {
  const { layout } = useAdaptiveWorkspaceLayout();
  if (props.detail === null && props.archivedRoom === null) return null;
  const pill = (
    <RoomHeaderPill
      environmentId={props.environmentId}
      detail={props.detail}
      archivedRoom={props.archivedRoom}
      onPress={props.onOpenInbox}
    />
  );
  const showsRecipients =
    props.detail !== null && (props.seats.length > 1 || props.selectedSeatId !== null);
  const inline = showsRecipients && !layout.usesSplitView;
  return (
    <>
      {inline ? null : <View className="px-4 pb-1.5">{pill}</View>}
      {showsRecipients ? (
        <RoomRecipientBar
          draftKey={props.draftKey}
          activeEnvironmentId={props.environmentId}
          activeThreadId={props.activeThreadId}
          seats={props.seats}
          selectedSeatId={props.selectedSeatId}
          onSelectSeatId={props.onSelectSeatId}
          leading={inline ? pill : undefined}
        />
      ) : null}
    </>
  );
}
