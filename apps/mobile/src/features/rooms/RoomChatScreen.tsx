import { useRoomApprovals } from "./PendingRoomRequestItem";
import { RoomFeed } from "./RoomFeed";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { Keyboard } from "react-native";
import {
  roomChatPresentation,
  roomEchoed,
  selectRunningSeats,
  type RoomOutgoing,
  type RoomTimelineItem,
} from "@t3tools/client-runtime/room-inbox";
import { RoomChatComposer } from "./RoomChatComposer";
import { RoomInboxSheet } from "./RoomInboxSheet";
import { requestThreadRunJump } from "../threads/threadMessageJump";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useAtomValue } from "@effect/atom-react";
import {
  StackActions,
  useIsFocused,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import { toServerClock } from "@t3tools/client-runtime/clock";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { resolveThreadWorkingStartedAt } from "@t3tools/client-runtime/state/models";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { EnvironmentId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  RoomId,
  type ProjectRoomSeatView,
  type ProjectRoomSnapshot,
} from "@t3tools/contracts/room";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppBar } from "../../components/ui/AppBar";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { useBarOverlap } from "../../components/ui/useBarInset";
import { useAppActive } from "../../lib/appState";
import { environmentPresentations } from "../../state/presentation";
import { useEnvironmentQuery } from "../../state/query";
import { roomsEnvironment } from "../../state/rooms";
import { useEnvironmentScope } from "../../state/session";
import { environmentThreadShells, unconfirmedEnvironmentAtom } from "../../state/threads";
import { useVisibleSecondClock } from "../threads/use-visible-second-clock";
type Params = { environmentId: string; roomId: string; title?: string };
type Target = { environmentId: EnvironmentId; threadId: ThreadId };
export function RoomChatScreen({ route }: StaticScreenProps<Params>) {
  const { params } = route;
  return <RoomChat key={JSON.stringify([params.environmentId, params.roomId])} {...params} />;
}

function Working({ seat, count }: { seat: ProjectRoomSeatView; count: number }) {
  const gt = useGT();
  const m = useMessages();
  const thread = useAtomValue(
    environmentThreadShells.threadShellAtom(scopeThreadRef(seat.environmentId, seat.threadId)),
  );
  const start = thread && resolveThreadWorkingStartedAt(thread);
  const now = toServerClock(seat.environmentId, useVisibleSecondClock(Boolean(start)));
  const name = seat.name || seat.handle;
  const label =
    count === 1
      ? gt`${{ name }} is working`
      : gt`${{ name }} and others are working (${{ count }} total)`;
  return (
    <AppText
      numberOfLines={1}
      className="text-center text-sm tabular-nums text-foreground-secondary"
    >
      {start ? `${label} · ${formatDuration(now - Date.parse(start), m)}` : label}
    </AppText>
  );
}

function RoomChat(params: Params) {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const top = useBarOverlap();
  const host = EnvironmentId.make(params.environmentId);
  const roomId = RoomId.make(params.roomId);
  const phase = useAtomValue(environmentPresentations.connectionPhaseAtom(host));
  const unconfirmed = useAtomValue(unconfirmedEnvironmentAtom(host));
  const query = useEnvironmentQuery(
    roomsEnvironment.subscribe({ environmentId: host, input: { roomId } }),
  );
  const [cached, setCached] = useState<ProjectRoomSnapshot | null>(null);
  const current = query.data?.detail;
  if (current?.room.id === roomId && current !== cached) setCached(current);
  const detail = current?.room.id === roomId ? current : !query.data ? cached : null;
  const archived = Boolean(detail?.room.archivedAt || query.data?.archivedRoom?.room.id === roomId);
  const online = phase === "connected" && !unconfirmed;
  const focused = useIsFocused();
  const active = useAppActive();
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
  const [info, setInfo] = useState(false);
  const approvals = useRoomApprovals(detail?.pendingRequests ?? []);
  const [picker, setPicker] = useState(false);
  const [item, setItem] = useState<RoomTimelineItem | null>(null);
  const page = roomChatPresentation(approvals, focused && active, {
    preview: !!preview,
    info,
    message: !!item,
    picker,
  });
  const [sent, setSent] = useState<RoomOutgoing | null>(null);
  if (
    sent?.entryId &&
    detail &&
    (roomEchoed(detail.entries, sent) || detail.latestSeq > sent.after + detail.entries.length)
  )
    setSent(null);
  const [jump, setJump] = useState(0);
  const canSend = useAtomValue(roomsEnvironment.sendSeat.permissionAtom(host));
  const canManage = useEnvironmentScope(host, AuthOrchestrationOperateScope);
  const running = detail ? selectRunningSeats(detail.seats) : [];
  const lead = detail?.seats.find(
    (s) => s.role === "lead" && s.environmentId === host && s.threadId === detail.room.leadThreadId,
  );
  const openThread = (target: Target) =>
    navigation.dispatch(
      StackActions.push("Thread", {
        environmentId: target.environmentId,
        threadId: target.threadId,
      }),
    );
  const unavailable = Boolean(query.error || (query.data && !detail && !archived));
  const notice = !online
    ? gt`Disconnected. Waiting to reconnect…`
    : unavailable
      ? gt`Could not load group chat.`
      : archived
        ? gt`This room is archived.`
        : !detail
          ? gt`Loading group chat…`
          : detail.room.pausedAt
            ? gt`This room is paused.`
            : null;
  return (
    <View className="flex-1 bg-screen">
      <AppBar
        title={detail?.room.title ?? params.title ?? gt`Group chat`}
        nativeTitleContent={Boolean(detail || archived)}
        optionsVersion={[detail?.room.title, running.length, detail?.seats.length, archived]}
        titleContent={
          detail || archived ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                Keyboard.dismiss();
                setInfo(true);
              }}
              className="items-center"
            >
              <AppText numberOfLines={1} className="font-t3-semibold text-foreground">
                {detail?.room.title ?? params.title ?? gt`Group chat`} ▾
              </AppText>
              {detail ? (
                <AppText
                  numberOfLines={1}
                  className="text-xs text-foreground-secondary"
                >{gt`${{ seats: detail.seats.length }} seats · ${{ working: running.length }} working`}</AppText>
              ) : null}
            </Pressable>
          ) : undefined
        }
        trailing={
          lead ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => openThread(lead)}
              className="px-2 py-2 active:opacity-60"
            >
              <AppText className="font-t3-medium text-primary">{gt`Process`}</AppText>
            </Pressable>
          ) : null
        }
      />
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <View
          className="flex-1"
          style={{ marginTop: top, paddingBottom: Math.max(insets.bottom, 8) }}
        >
          {notice ? (
            <AppText
              accessibilityLiveRegion="polite"
              className="p-3 text-center text-foreground-muted"
            >
              {notice}
            </AppText>
          ) : null}
          {online && unavailable ? (
            <Button label={gt`Retry`} tone="secondary" onPress={query.refresh} />
          ) : null}
          {detail ? (
            <RoomFeed
              host={host}
              detail={detail}
              openThread={openThread}
              preview={setPreview}
              online={online && !unavailable && query.isSuccess}
              {...page.feed}
              actions={(message) => {
                Keyboard.dismiss();
                setItem(message);
              }}
              sent={sent && !roomEchoed(detail.entries, sent) ? sent : null}
              jump={jump}
            />
          ) : null}
          {detail && !archived ? (
            <View className="gap-2 border-t border-border-subtle px-4 pt-2">
              {running[0] && online && !detail?.room.pausedAt ? (
                <Working seat={running[0]} count={running.length} />
              ) : null}
              <RoomChatComposer
                preview={setPreview}
                host={host}
                detail={detail}
                enabled={
                  canSend && online && !unavailable && query.isSuccess && !detail.room.pausedAt
                }
                picker={picker}
                setPicker={setPicker}
                item={item}
                dismiss={() => setItem(null)}
                process={(seat, runId) => {
                  requestThreadRunJump(scopedThreadKey(seat.environmentId, seat.threadId), runId);
                  openThread(seat);
                }}
                outgoing={(message) => {
                  setSent(message);
                  if (message && !message.entryId) setJump((n) => n + 1);
                }}
              />
            </View>
          ) : null}
        </View>
      </KeyboardAvoidingView>
      {info ? (
        <RoomInboxSheet
          {...page.info}
          environmentId={host}
          detail={detail}
          archivedRoom={query.data?.archivedRoom ?? null}
          onClose={() => setInfo(false)}
          onOpenThread={openThread}
          blocked={!canManage || !online || unavailable}
        />
      ) : null}
      <FilePreviewModal source={preview} onRequestClose={() => setPreview(null)} />
    </View>
  );
}
