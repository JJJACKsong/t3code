import { useGT, useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { subagentCountLabel } from "../rooms/roomActivity";
import { memberStatus, seatChildren, type HomeSeat } from "./homeRoomActivity";

export function RoomMemberRow({
  seat,
  offline = false,
  onOpenSeat,
}: {
  seat: HomeSeat;
  offline?: boolean;
  onOpenSeat: (seat: HomeSeat) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const count = seatChildren(seat);
  const status = m(memberStatus(seat, offline));
  return (
    <Pressable
      accessibilityRole="button"
      testID={`home-room-seat-${seat.key}`}
      onPress={() => onOpenSeat(seat)}
      className="bg-card-alt pl-6 pr-3 active:opacity-70"
    >
      <View className="min-h-12 flex-row items-center gap-2 border-l border-border pl-3 py-1">
        <View
          className={cn(
            "size-2 rounded-full",
            seat.isLead ? "bg-primary" : "bg-foreground-tertiary",
          )}
        />
        <View className="min-w-0 flex-1">
          <AppText numberOfLines={1} className="text-sm font-t3-medium text-foreground">
            {seat.name || gt`Room member`}
          </AppText>
          {seat.isLead || seat.projectTitle ? (
            <AppText numberOfLines={1} className="text-3xs text-foreground-muted">
              {[seat.isLead ? gt`Lead` : null, seat.projectTitle].filter(Boolean).join(" · ")}
            </AppText>
          ) : null}
        </View>
        <AppText
          numberOfLines={2}
          className={cn(
            "max-w-[46%] text-xs",
            !offline && seat.tone === "attention"
              ? "text-warning-foreground"
              : "text-foreground-secondary",
          )}
        >
          {status}
        </AppText>
        {count > 0 ? (
          <View className="flex-row items-center gap-1 rounded-full bg-card px-2 py-1">
            <SymbolView name="robot" size={12} tintColorClassName="accent-link" />
            <AppText
              accessibilityLabel={m(subagentCountLabel(count))}
              className="text-xs tabular-nums text-link"
            >
              {count}
            </AppText>
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}
