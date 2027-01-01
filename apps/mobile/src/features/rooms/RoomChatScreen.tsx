import { mountedApprovalDetail, useRoomApprovals } from "./PendingRoomRequestItem";
import { roomRequestStates } from "@t3tools/client-runtime/home-overview";
import { useDelayedStatus } from "../../lib/useDelayedStatus";
import { ThreadHints, type ThreadHint } from "../threads/phone/ThreadHints";
import { UnderBarHost } from "../threads/phone/UnderBar";
import { RoomFeed } from "./RoomFeed";
import { KeyboardAvoidingView, KeyboardStickyView } from "react-native-keyboard-controller";
import { useSharedValue } from "react-native-reanimated";
import { Keyboard } from "react-native";
import {
  roomChatPresentation,
  roomRequestKey,
  roomWaitingHint,
  roomEchoed,
  type RoomOutgoing,
  type RoomTimelineItem,
} from "@t3tools/client-runtime/room-inbox";
import { RoomChatComposer } from "./RoomChatComposer";
import { RoomInboxSheet, type HandoffDraft } from "./RoomInboxSheet";
import { requestThreadRunJump } from "../threads/threadMessageJump";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useAtomValue } from "@effect/atom-react";
import {
  StackActions,
  useIsFocused,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import { RoomLiveBar } from "./RoomLive";
import { roomActivity } from "./roomActivity";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { EnvironmentId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import { RoomId, type ProjectRoomSnapshot } from "@t3tools/contracts/room";
import { part, plural, useGT } from "gt-react-native";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppBar } from "../../components/ui/AppBar";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { COMPOSER_BOTTOM_GUTTER, useComposerBottomInset } from "../../components/ComposerSurface";
import { useBarOverlap } from "../../components/ui/useBarInset";
import { useAppActive } from "../../lib/appState";
import { environmentPresentations } from "../../state/presentation";
import { useEnvironmentQuery } from "../../state/query";
import { roomsEnvironment } from "../../state/rooms";
import { useEnvironmentScope } from "../../state/session";
import { unconfirmedEnvironmentAtom } from "../../state/threads";
import { BoxFooting } from "../../components/phone/BoxFooting";
import { OfflineBar, OfflinePage } from "../../components/phone/OfflineBar";
import { PhoneBarTitle } from "../../components/phone/PhoneBar";
import { usePhoneColors } from "../../components/phone/phoneTheme";
import { RoomMark } from "../../components/phone/RoomMark";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { EmptyState } from "../../components/ui/EmptyState";
import type { ReplyTarget } from "../home/phone/AskCard";
import { homeAnswers, homeSends, showHomeReply } from "../home/phone/homeRequests";
import { watchHomeReplies } from "../home/phone/homeReplySettlement";
import { ReplySheet } from "../home/phone/ReplySheet";
import { workspaceDetailIsBelow } from "../layout/workspace/workspace-detail-selection";
import { useAndroidPhone } from "../layout/useAndroidPhone";
import { RoomMoreSheet } from "./phone/RoomMoreSheet";
import { RoomNote } from "./phone/RoomNote";
type Params = { environmentId: string; roomId: string; title?: string };
type Target = { environmentId: EnvironmentId; threadId: ThreadId };
export function RoomChatScreen({ route }: StaticScreenProps<Params>) {
  const { params } = route;
  return <RoomChat key={JSON.stringify([params.environmentId, params.roomId])} {...params} />;
}

/** An answer to a member's request, typed over the room. Its text outlives the page. */
function RoomReply(props: {
  readonly reply: { readonly target: ReplyTarget; readonly open: boolean } | null;
  readonly onClose: () => void;
  readonly onOpenThread: (target: Target) => void;
}) {
  const states = useSyncExternalStore(homeSends.subscribe, homeSends.snapshot);
  const open = props.reply?.open === true;
  const target = props.reply?.target ?? null;
  const shown = useRef<ReplyTarget | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stored replies follow their machines for as long as a page that takes them is there
  useEffect(() => watchHomeReplies(), []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the store of typed answers which one is on screen, so it is not moved away while written
  useEffect(() => {
    shown.current = open ? target : null;
    showHomeReply(open && target ? target.request : null);
    return () => {
      shown.current = null;
      showHomeReply(null);
    };
  }, [open, target]);
  return (
    <ReplySheet
      target={target}
      open={open}
      requests={{ ...homeAnswers, states }}
      onClose={props.onClose}
      isShown={(item) => shown.current === item}
      onOpenThread={props.onOpenThread}
    />
  );
}

const NO_KEYS: ReadonlySet<string> = new Set();
/** The message box with one line in it and nothing attached, before it is measured. */
const ROOM_BOX_HEIGHT = 118;
const NO_HINTS: ReadonlyArray<ThreadHint> = [];

/** Phones: says over the message box that a member waits where the user is not looking. */
function useRoomWaitingHints(input: {
  readonly host: EnvironmentId;
  readonly detail: ProjectRoomSnapshot | null;
  readonly online: boolean;
  readonly inView: ReadonlySet<string>;
  readonly onShow: (key: string) => void;
}): ReadonlyArray<ThreadHint> {
  const gt = useGT();
  const phone = useAndroidPhone();
  const { detail, inView, online } = input;
  const answers = useSyncExternalStore(homeSends.subscribe, homeSends.snapshot);
  const requests = phone && detail && !detail.room.archivedAt ? detail.pendingRequests : [];
  const [known, setKnown] = useState<ReadonlySet<string> | null>(null);
  if (detail && known === null) {
    setKnown(new Set(detail.pendingRequests.map(roomRequestKey)));
  } else if (known && [...inView].some((key) => !known.has(key))) {
    setKnown(new Set([...known, ...inView]));
  }
  const hint = roomWaitingHint({
    requests,
    visible: inView,
    known: known ?? NO_KEYS,
    states: roomRequestStates(requests, answers),
    ...(online ? { detailFor: mountedApprovalDetail } : {}),
  });
  // The feed can be on its way to a new card by itself.
  const settled = useDelayedStatus(input.host, hint?.key ?? null);
  if (hint === null || settled !== hint.key) return NO_HINTS;
  const approval = hint.kind === "approval";
  return [
    {
      source: "asks",
      text: hint.failed
        ? gt`It did not go through. Try again.`
        : hint.isNew
          ? approval
            ? gt`Something new needs your approval`
            : gt`Something new needs your answer`
          : approval
            ? gt({ context: "the agent waits" })`Waiting for your approval`
            : gt({ context: "the agent waits" })`Waiting for your answer`,
      actions: [
        {
          label: gt({ context: "button, scrolls to what the agent asks" })`Go there`,
          onPress: () => input.onShow(hint.key),
        },
      ],
    },
  ];
}

function RoomChat(params: Params) {
  const gt = useGT();
  const phone = useAndroidPhone();
  const colors = usePhoneColors();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const top = useBarOverlap();
  const bottomInset = useComposerBottomInset();
  const boxHeight = useSharedValue(ROOM_BOX_HEIGHT + bottomInset);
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
  const [handoff, setHandoff] = useState<HandoffDraft | null>(null);
  const closeInfo = () => {
    setInfo(false);
    setHandoff(null);
  };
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
  const [showWaiting, setShowWaiting] = useState<{ times: number; key: string | null }>({
    times: 0,
    key: null,
  });
  const showRequest = (key: string | null) =>
    setShowWaiting(({ times }) => ({ times: times + 1, key }));
  const [inView, setInView] = useState<ReadonlySet<string>>(NO_KEYS);
  const waitingHints = useRoomWaitingHints({ host, detail, online, inView, onShow: showRequest });
  const [reply, setReply] = useState<{
    readonly target: ReplyTarget;
    readonly open: boolean;
  } | null>(null);
  const canSend = useAtomValue(roomsEnvironment.sendSeat.permissionAtom(host));
  const canManage = useEnvironmentScope(host, AuthOrchestrationOperateScope);
  const activity = roomActivity(detail ?? { seats: [], pendingRequests: [] });
  const running = activity.active;
  const lead = detail?.seats.find(
    (s) => s.role === "lead" && s.environmentId === host && s.threadId === detail.room.leadThreadId,
  );
  const openThread = (target: Target) => {
    const params = { environmentId: target.environmentId, threadId: target.threadId };
    if (workspaceDetailIsBelow(navigation.getState(), { name: "Thread", params })) {
      navigation.goBack();
    } else {
      navigation.dispatch(StackActions.push("Thread", params));
    }
  };
  const openTask = (target: { readonly environmentId: EnvironmentId; readonly taskId: number }) => {
    setInfo(false);
    navigation.navigate("Taskboard", target);
  };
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
  const openInfo = () => {
    Keyboard.dismiss();
    setInfo(true);
  };
  const roomTitle = detail?.room.title ?? params.title ?? gt`Group chat`;
  const members = detail?.seats.length ?? 0;
  const place = [
    lead?.projectTitle,
    detail
      ? gt`${plural({ count: members }, { one: part`${{ count: members }} member`, other: part`${{ count: members }} members` })}`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const retry =
    online && unavailable ? (
      <Button label={gt`Retry`} tone="secondary" onPress={query.refresh} />
    ) : null;
  const live =
    online &&
    !unavailable &&
    query.isSuccess &&
    !archived &&
    (!detail?.room.pausedAt || activity.attention.length > 0) &&
    activity.seats.length > 0;
  const bar = live ? <RoomLiveBar activity={activity} openThread={openThread} /> : null;
  const feed = detail ? (
    <RoomFeed
      host={host}
      detail={detail}
      activity={live && !detail.room.pausedAt ? activity : null}
      box={{ height: boxHeight, bottomInset }}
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
      showWaiting={showWaiting}
      inView={inView}
      onInViewChange={setInView}
      onReply={(target) => setReply({ target, open: true })}
    />
  ) : null;
  const composer =
    detail && !archived ? (
      <RoomChatComposer
        preview={setPreview}
        host={host}
        detail={detail}
        enabled={canSend && online && !unavailable && query.isSuccess && !detail.room.pausedAt}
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
    ) : null;
  return (
    <View
      className="flex-1 bg-screen"
      style={phone ? { backgroundColor: colors.surface } : undefined}
    >
      <AppBar
        {...(phone && (detail || archived)
          ? {
              actions: [
                ...(lead
                  ? [
                      {
                        accessibilityLabel: gt`The lead's own chat`,
                        icon: "bubble.left" as const,
                        onPress: () => {
                          Keyboard.dismiss();
                          openThread(lead);
                        },
                      },
                    ]
                  : []),
                {
                  accessibilityLabel: gt`This group`,
                  icon: "ellipsis" as const,
                  onPress: openInfo,
                },
              ],
            }
          : {})}
        title={roomTitle}
        nativeTitleContent={Boolean(detail || archived)}
        optionsVersion={[
          detail?.room.title,
          running.length,
          detail?.seats.length,
          archived,
          lead?.threadId,
        ]}
        titleContent={
          phone ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <RoomMark people={detail ? members : undefined} size={32} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <PhoneBarTitle title={roomTitle} subtitle={place} />
              </View>
            </View>
          ) : detail || archived ? (
            <Pressable accessibilityRole="button" onPress={openInfo} className="items-center">
              <AppText numberOfLines={1} className="font-t3-semibold text-foreground">
                {roomTitle} ▾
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
          lead && !phone ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => openThread(lead)}
              className="px-2 py-2 active:opacity-60"
            >
              <AppText className="font-t3-medium text-link">{gt`Process`}</AppText>
            </Pressable>
          ) : null
        }
      />
      {phone ? (
        <View style={{ flex: 1, marginTop: top }}>
          {detail ? (
            <OfflineBar environmentId={host} />
          ) : (
            <View style={{ flex: 1, justifyContent: "center" }}>
              {archived ? (
                <EmptyState
                  variant="plain"
                  icon="archivebox"
                  title={gt`This room is archived.`}
                  detail={gt`Archiving keeps all worktrees and threads intact. Restore to continue.`}
                  actionLabel={gt`Restore room`}
                  onAction={openInfo}
                />
              ) : phase === "offline" || phase === "error" ? (
                <OfflinePage environmentId={host} />
              ) : online && unavailable ? (
                <EmptyState
                  variant="plain"
                  tone="error"
                  title={gt`Could not load group chat.`}
                  detail={gt`Please try again.`}
                  actionLabel={gt`Retry`}
                  onAction={query.refresh}
                />
              ) : (
                <AppActivityIndicator size="large" accessibilityLabel={gt`Loading group chat…`} />
              )}
            </View>
          )}
          {detail && retry}
          {bar}
          {detail ? (
            <UnderBarHost>
              {feed}
              <KeyboardStickyView
                pointerEvents="box-none"
                style={{ position: "absolute", left: 0, right: 0, bottom: 0 }}
                offset={{ closed: 0, opened: bottomInset }}
              >
                <View
                  onLayout={(event) => boxHeight.set(event.nativeEvent.layout.height)}
                  style={{
                    paddingHorizontal: 12,
                    paddingBottom: bottomInset + COMPOSER_BOTTOM_GUTTER,
                  }}
                >
                  <BoxFooting bottomInset={bottomInset} />
                  {composer ?? (
                    <RoomNote
                      text={gt`This room is archived.`}
                      action={gt`Restore room`}
                      onPress={openInfo}
                    />
                  )}
                </View>
              </KeyboardStickyView>
              <ThreadHints floats hints={waitingHints} />
            </UnderBarHost>
          ) : null}
        </View>
      ) : (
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
            {retry}
            {bar}
            {feed}
            {composer ? (
              <View className="gap-2 border-t border-border-subtle px-4 pt-2">{composer}</View>
            ) : null}
          </View>
        </KeyboardAvoidingView>
      )}
      {phone ? (
        <>
          <RoomMoreSheet
            open={info}
            focused={focused && active}
            handoff={handoff}
            onHandoff={setHandoff}
            environmentId={host}
            detail={detail}
            archivedRoom={query.data?.archivedRoom ?? null}
            blocked={!canManage || !online || unavailable}
            onClose={() => setInfo(false)}
            onOpenThread={openThread}
            onOpenTask={openTask}
            onShowWaiting={() => showRequest(null)}
          />
          <RoomReply
            reply={reply}
            onClose={() => setReply((shown) => shown && { ...shown, open: false })}
            onOpenThread={openThread}
          />
        </>
      ) : info ? (
        <RoomInboxSheet
          {...page.info}
          handoff={handoff}
          onHandoff={setHandoff}
          environmentId={host}
          detail={detail}
          archivedRoom={query.data?.archivedRoom ?? null}
          onClose={closeInfo}
          onOpenThread={openThread}
          onOpenTask={openTask}
          blocked={!canManage || !online || unavailable}
        />
      ) : null}
      <FilePreviewModal source={preview} onRequestClose={() => setPreview(null)} />
    </View>
  );
}
