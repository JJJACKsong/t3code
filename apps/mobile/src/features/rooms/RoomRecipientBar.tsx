import type { ProjectRoomSeatView, RoomSeatId } from "@t3tools/contracts/room";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { useHasRoomAttachments } from "../../state/use-composer-drafts";
import { AppText } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { formatMobileRecipientBadge, resolveRoomDirectSendTarget } from "./roomInboxModel";

export function RoomRecipientBar(props: {
  readonly draftKey: string | null;
  readonly activeEnvironmentId: EnvironmentId;
  readonly activeThreadId: ThreadId;
  readonly seats: ReadonlyArray<ProjectRoomSeatView>;
  readonly selectedSeatId: RoomSeatId | null;
  readonly onSelectSeatId: (seatId: RoomSeatId | null) => void;
  /** Stays put at the start of the line while the seats scroll. */
  readonly leading?: ReactNode;
}) {
  const gt = useGT();
  const attachments = useHasRoomAttachments(props.draftKey);
  if (props.seats.length <= 1 && props.selectedSeatId === null) return null;

  const activeTarget = resolveRoomDirectSendTarget({
    activeEnvironmentId: props.activeEnvironmentId,
    activeThreadId: props.activeThreadId,
    seats: props.seats,
    selectedSeatId: props.selectedSeatId,
  });
  const activeSeat =
    props.seats.find(
      (seat) =>
        seat.threadId === props.activeThreadId && seat.environmentId === props.activeEnvironmentId,
    ) ?? null;

  return (
    <View testID="mobile-room-recipient-bar" className="gap-1 pb-1.5">
      <View className="flex-row items-center">
        {props.leading ? <View className="shrink-0 pl-4">{props.leading}</View> : null}
        <ScrollView
          horizontal
          className="min-w-0 flex-1"
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            alignItems: "center",
            gap: 6,
            paddingLeft: props.leading ? 8 : 16,
            paddingRight: 16,
          }}
        >
          <AppText className="text-3xs font-t3-medium text-foreground-muted">{gt`Send to`}</AppText>
          {props.seats.map((seat) => {
            const isSelected = activeTarget?.seatId === seat.seatId;
            const isCurrentThread = seat === activeSeat;
            const isOffline = seat.environmentStatus === "offline";
            const label =
              seat.role === "lead"
                ? `@${seat.name || seat.handle}`
                : `@${seat.name || seat.handle}`;
            return (
              <Pressable
                key={seat.seatId}
                accessibilityRole="button"
                accessibilityState={{ selected: isSelected }}
                testID={`mobile-room-recipient-${seat.seatId}`}
                onPress={() => {
                  props.onSelectSeatId(isCurrentThread ? null : seat.seatId);
                }}
                hitSlop={4}
                className={cn(
                  "flex-row items-center gap-1 rounded-full border px-2.5 py-1 active:opacity-75",
                  isSelected
                    ? isOffline
                      ? "border-danger-border bg-danger"
                      : "border-primary bg-primary/10"
                    : "border-border-subtle bg-card",
                )}
              >
                <AppText
                  numberOfLines={1}
                  className={cn(
                    "text-xs font-t3-medium",
                    isSelected
                      ? isOffline
                        ? "text-danger-foreground"
                        : "text-foreground"
                      : "text-foreground-muted",
                  )}
                >
                  {label}
                  {seat.role === "lead" ? ` · ${gt`Lead`}` : ""}
                  {seat.isRemote && seat.environmentLabel ? ` · ${seat.environmentLabel}` : ""}
                </AppText>
                {seat.workspaceMode === "read_only" ? (
                  <AppText className="text-3xs text-foreground-muted">{gt`Read-only`}</AppText>
                ) : seat.workspaceMode === "local" ? (
                  <AppText className="text-3xs text-foreground-muted">{gt`Local`}</AppText>
                ) : null}
                {isOffline ? (
                  <AppText className="text-3xs text-danger-foreground">
                    {attachments ? gt`Unavailable` : gt`Offline`}
                  </AppText>
                ) : null}
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
      {activeTarget !== null && activeTarget.isRedirected ? (
        <AppText numberOfLines={1} className="px-4 text-3xs text-foreground-muted">
          {!attachments && activeTarget.environmentStatus === "offline"
            ? `${formatMobileRecipientBadge(activeTarget)} · ${gt`Target machine is offline; sending will fail and keep your draft`}`
            : activeSeat?.role === "lead"
              ? `${gt`Direct to`} ${formatMobileRecipientBadge(activeTarget)} (${gt`does not wake lead`})`
              : `${gt`Direct to`} ${formatMobileRecipientBadge(activeTarget)}`}
        </AppText>
      ) : null}
    </View>
  );
}
