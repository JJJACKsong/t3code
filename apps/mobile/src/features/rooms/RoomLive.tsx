import { useAtomValue } from "@effect/atom-react";
import { toServerClock } from "@t3tools/client-runtime/clock";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isRoomMilestone,
  selectRoomStreamingReply,
  type RoomTimelineItem,
} from "@t3tools/client-runtime/room-inbox";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ProjectRoomSeatView, ProjectRoomSnapshot } from "@t3tools/contracts/room";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { useGT, useMessages } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { ProgressWave } from "../../components/phone/PhoneRow";
import { AppText } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { cn } from "../../lib/cn";
import { environmentThreadDetails } from "../../state/threads";
import { useVisibleSecondClock } from "../threads/use-visible-second-clock";
import {
  childTarget,
  hasSeatReply,
  type roomActivity,
  seatStatus,
  subagentCountLabel,
} from "./roomActivity";

type Open = (target: ScopedThreadRef) => void;
type WorkProps = {
  activity: ReturnType<typeof roomActivity>;
  openThread: Open;
};

function Elapsed({
  start,
  environmentId,
}: {
  start: string | null | undefined;
  environmentId: EnvironmentId;
}) {
  const m = useMessages();
  const now = toServerClock(environmentId, useVisibleSecondClock(!!start));
  if (!start) return null;
  return (
    <AppText className="text-xs tabular-nums text-foreground-muted">
      {formatDuration(Math.max(0, now - Date.parse(start)), m)}
    </AppText>
  );
}

export function RoomChildren({
  seat,
  openThread,
}: {
  seat: ProjectRoomSeatView;
  openThread: Open;
}) {
  const gt = useGT();
  if (!seat.activeSubagents?.length) return null;
  return (
    <View className="ml-3 border-l border-border-subtle pl-3">
      {seat.activeSubagents.map((child) => {
        const attention = child.waitingForOwner;
        const alert = attention
          ? child.requestKind === "approval"
            ? gt`Awaiting approval`
            : gt`Waiting for you`
          : null;
        const step =
          [alert, child.stepSummary !== alert ? child.stepSummary : null]
            .filter(Boolean)
            .join(" · ") || child.status;
        return (
          <Pressable
            key={child.id}
            accessibilityRole="button"
            onPress={() => openThread(childTarget(seat, child))}
            className={cn(
              "min-h-12 flex-row items-center gap-2 py-1 active:opacity-60",
              child.parentId && "pl-3",
            )}
          >
            <SymbolView
              name="robot"
              size={14}
              tintColorClassName={
                attention ? "accent-warning-foreground" : "accent-foreground-muted"
              }
            />
            <View className="flex-1">
              <AppText numberOfLines={1} className="text-sm text-foreground">
                {child.title}
              </AppText>
              <AppText
                numberOfLines={1}
                className={cn(
                  "text-xs",
                  attention ? "text-warning-foreground" : "text-foreground-muted",
                )}
              >
                {step}
              </AppText>
            </View>
            <Elapsed start={child.startedAt} environmentId={child.environmentId} />
          </Pressable>
        );
      })}
    </View>
  );
}

function RoomWork({
  activity,
  seats,
  openThread,
}: WorkProps & { seats: readonly ProjectRoomSeatView[] }) {
  const m = useMessages();
  return seats.map((seat) => {
    const status = m(seatStatus(seat, false, activity.requests.get(seat.seatId)));
    const count = seat.activeSubagentCount ?? 0;
    return (
      <View key={seat.seatId}>
        <Pressable
          accessibilityRole="button"
          onPress={() => openThread(seat)}
          className="min-h-12 flex-row items-center gap-2 py-1 active:opacity-60"
        >
          <View className="min-w-0 flex-1">
            <AppText
              numberOfLines={1}
              className={cn(
                "text-sm font-t3-medium",
                activity.attention.includes(seat) ? "text-warning-foreground" : "text-foreground",
              )}
            >
              {[
                seat.name || seat.handle,
                status,
                count && !seat.waitingOnChildren ? m(subagentCountLabel(count)) : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </AppText>
            {seat.activeStepSummary && seat.activeStepSummary !== status ? (
              <AppText numberOfLines={1} className="text-xs text-foreground-muted">
                {seat.activeStepSummary}
              </AppText>
            ) : null}
          </View>
          <Elapsed start={seat.activeStartedAt} environmentId={seat.environmentId} />
          <SymbolView name="chevron.right" size={12} tintColorClassName="accent-foreground-muted" />
        </Pressable>
        <RoomChildren seat={seat} openThread={openThread} />
      </View>
    );
  });
}

export function RoomLiveBar({ activity, openThread }: WorkProps) {
  const [expanded, setExpanded] = useState(false);
  const m = useMessages();
  const { seats, attention } = activity;
  const first = seats[0];
  if (!first) return null;
  const label = seats
    .map((seat) =>
      [
        seat.name || seat.handle,
        m(seatStatus(seat, false, activity.requests.get(seat.seatId))),
        !seat.waitingOnChildren && seat.activeSubagentCount
          ? m(subagentCountLabel(seat.activeSubagentCount))
          : null,
      ]
        .filter(Boolean)
        .join(" · "),
    )
    .join(" · ");
  const progressKey = JSON.stringify(
    seats.map((s) => [
      s.seatId,
      s.activeStepSummary,
      s.activeSubagentCount,
      s.activeSubagents?.map((c) => [c.id, c.stepSummary]),
    ]),
  );
  return (
    <View
      className={cn(
        "mx-3 my-1 max-h-[40%] shrink overflow-hidden rounded-2xl border px-3",
        attention.length ? "border-warning-border bg-warning" : "border-border-subtle bg-card",
      )}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded(!expanded)}
        className="min-h-12 flex-row items-center gap-2 active:opacity-70"
      >
        {attention.length ? (
          <SymbolView
            name="exclamationmark.shield.fill"
            size={16}
            tintColorClassName="accent-warning-foreground"
          />
        ) : (
          <ProgressWave progressKey={progressKey} />
        )}
        <AppText
          numberOfLines={1}
          className={cn(
            "flex-1 text-sm font-t3-medium",
            attention.length ? "text-warning-foreground" : "text-foreground",
          )}
        >
          {label}
        </AppText>
        <Elapsed start={first.activeStartedAt} environmentId={first.environmentId} />
        <SymbolView
          name="chevron.down"
          size={14}
          tintColorClassName="accent-foreground-muted"
          style={{ transform: [{ rotate: expanded ? "180deg" : "0deg" }] }}
        />
      </Pressable>
      {expanded ? (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          style={{ flexGrow: 0 }}
          className="border-t border-border-subtle"
        >
          <RoomWork activity={activity} seats={seats} openThread={openThread} />
        </ScrollView>
      ) : null}
    </View>
  );
}

function StreamingReply({
  lead,
  host,
  entries,
}: {
  lead: ProjectRoomSeatView;
  host: EnvironmentId;
  entries: ProjectRoomSnapshot["entries"];
}) {
  const gt = useGT();
  const text = useAtomValue(
    environmentThreadDetails.threadAtom(scopeThreadRef(host, lead.threadId)),
    (thread) =>
      selectRoomStreamingReply(lead, host, thread?.projection.messages ?? [], entries)?.text,
  );
  if (!text) return null;
  return (
    <View className="mt-3 max-w-[88%] self-start rounded-2xl rounded-tl-md bg-card px-4 py-3">
      <AppText className="text-xs font-t3-medium text-foreground-muted">
        {[lead.name || lead.handle, gt`Replying…`].join(" · ")}
      </AppText>
      <AppText className="text-foreground">{text}</AppText>
    </View>
  );
}

export function RoomLiveFooter({
  activity,
  foreground,
  host,
  leadThreadId,
  entries,
  openThread,
}: WorkProps & {
  foreground: boolean;
  host: EnvironmentId;
  leadThreadId: ScopedThreadRef["threadId"];
  entries: ProjectRoomSnapshot["entries"];
}) {
  const gt = useGT();
  const pending = activity.active.filter((seat) => !hasSeatReply(seat, entries));
  const work = activity.active.filter(
    (seat) => pending.includes(seat) || seat.activeSubagentCount || seat.waitingOnChildren,
  );
  if (!work.length) return null;
  const lead = pending.find(
    (seat) =>
      seat.role === "lead" &&
      seat.environmentId === host &&
      seat.threadId === leadThreadId &&
      seat.activeRunId,
  );
  return (
    <>
      <View className="mt-2 rounded-2xl border border-border-subtle bg-card-alt px-3 py-1">
        <AppText className="pt-1 text-xs font-t3-medium text-foreground-muted">{gt`Live activity`}</AppText>
        <RoomWork activity={activity} seats={work} openThread={openThread} />
      </View>
      {lead && foreground ? <StreamingReply lead={lead} host={host} entries={entries} /> : null}
    </>
  );
}

export function RoomTimelineNode({
  item,
  time,
  children,
}: {
  item: RoomTimelineItem;
  time: string;
  children: ReactNode;
}) {
  if (!isRoomMilestone(item)) return children;
  return (
    <View className="my-2 flex-row items-center justify-center gap-2 px-3">
      <View className="size-1.5 rounded-full bg-foreground-tertiary" />
      <AppText className="shrink text-xs text-foreground-muted">{item.text}</AppText>
      <AppText className="text-3xs tabular-nums text-foreground-tertiary">{time}</AppText>
    </View>
  );
}
