import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProjectRoomSnapshot, ProjectRoomSummary } from "@t3tools/contracts/room";
import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { buildMobileRoomPillModel } from "./roomInboxModel";

export function RoomHeaderPill(props: {
  readonly environmentId: EnvironmentId;
  readonly detail: ProjectRoomSnapshot | null;
  readonly archivedRoom: ProjectRoomSummary | null;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const model = buildMobileRoomPillModel({
    detail: props.detail,
    archivedRoom: props.archivedRoom,
  });
  if (!model.visible) return null;

  const badgeCount = model.pendingCount > 0 ? model.pendingCount : model.unreadCount;

  return (
    <Pressable
      testID="mobile-room-header-pill"
      accessibilityRole="button"
      accessibilityLabel={
        model.isArchived ? gt`Archived project room` : gt`Open project room inbox`
      }
      onPress={props.onPress}
      hitSlop={6}
      className={cn(
        "flex-row items-center gap-1.5 self-start rounded-full border px-2.5 py-1 active:opacity-75",
        model.isArchived
          ? "border-border-subtle bg-grouped-card"
          : model.hasAttention
            ? "border-warning-border bg-warning"
            : "border-border-subtle bg-card",
      )}
    >
      {model.hasAttention ? <View className="size-1.5 rounded-full bg-warning-foreground" /> : null}
      <AppText numberOfLines={1} className="text-xs font-t3-medium text-foreground tabular-nums">
        {model.isArchived ? gt`Archived room` : `${gt`Room`} · ${model.seatCount}`}
      </AppText>
      {badgeCount > 0 ? (
        <View
          className={cn(
            "min-w-4 items-center justify-center rounded-full px-1 py-px",
            model.pendingCount > 0 ? "bg-warning-foreground" : "bg-primary",
          )}
        >
          <AppText
            className={cn(
              "text-3xs font-t3-semibold tabular-nums",
              model.pendingCount > 0 ? "text-screen" : "text-primary-foreground",
            )}
          >
            {badgeCount}
          </AppText>
        </View>
      ) : null}
    </Pressable>
  );
}
