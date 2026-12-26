import { useAtomValue } from "@effect/atom-react";
import {
  roomOfflineMessage,
  roomAttachmentLimitMessage,
  roomAttachmentFailure,
  roomAttachmentState,
  roomTransferMessage,
  canReplyToRoomSeat,
  roomAddress,
  roomDraftBody,
  isRoomSending,
  subscribeRoomSends,
  roomChatKey,
  roomDestination,
  roomEntryTarget,
  roomReplyFor,
  type RoomOutgoing,
  type RoomTimelineItem,
} from "@t3tools/client-runtime/room-inbox";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProjectRoomSeatView, ProjectRoomSnapshot } from "@t3tools/contracts/room";
import * as Clipboard from "expo-clipboard";
import { useNavigation } from "@react-navigation/native";
import { ComposerAttachmentStrip } from "../../components/ComposerAttachmentStrip";
import { ComposerAttachmentButton } from "../threads/ComposerAttachmentButton";
import { useComposerAttachmentActions } from "../../state/use-composer-attachment-actions";
import { environmentServerConfigsAtom } from "../../state/server";
import type { FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { VideoPreviewModal, type VideoPreviewSource } from "../../components/ui/VideoPreviewModal";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState, useSyncExternalStore } from "react";
import {
  Keyboard,
  type TextInputInstance,
  Pressable,
  ScrollView,
  TextInput,
  View,
} from "react-native";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Sheet } from "../../components/ui/Sheet";
import { roomsEnvironment } from "../../state/rooms";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  composerDraftsLoadedAtom,
  getComposerDraftSnapshot,
  removeComposerDraftAttachment,
  sendRoomDraft,
  setComposerDraftText,
  setRoomSelection,
  useComposerDraft,
} from "../../state/use-composer-drafts";
import { SeatIdentity } from "./RoomSeats";

export function RoomChatComposer(props: {
  preview: (source: FilePreviewSource) => void;
  host: EnvironmentId;
  detail: ProjectRoomSnapshot;
  enabled: boolean;
  picker: boolean;
  setPicker: (value: boolean) => void;
  item: RoomTimelineItem | null;
  dismiss: () => void;
  process: (seat: ProjectRoomSeatView, runId: string | null) => void;
  outgoing: (sent: RoomOutgoing | null) => void;
}) {
  const gt = useGT();
  const { host, detail, item } = props;
  const { room, seats } = detail;
  const key = roomChatKey(host, room.id);
  const draft = useComposerDraft(key);
  const loaded = useAtomValue(composerDraftsLoadedAtom);
  const send = useAtomCommand(roomsEnvironment.sendSeat, { reportFailure: false });
  const post = useAtomCommand(roomsEnvironment.postMessage, { reportFailure: false });
  const canPost = useAtomValue(roomsEnvironment.postMessage.permissionAtom(host));
  const [broadcastKey, setBroadcastKey] = useState<string | null>(null);
  const input = useRef<TextInputInstance>(null);
  const { picker, setPicker } = props;
  const sending = useSyncExternalStore(subscribeRoomSends, () => isRoomSending(key));
  const lead = seats.find(
    (s) => s.role === "lead" && s.environmentId === host && s.threadId === room.leadThreadId,
  );
  const selection = draft.roomSelection;
  const target = roomDestination(seats, lead, selection);
  const broadcastId = JSON.stringify([key, target?.seatId, draft.attachments[0]?.id]);
  const everyone = draft.roomSend
    ? Boolean(draft.roomSend.toHandles)
    : broadcastKey === broadcastId;
  const label = everyone
    ? gt`Everyone`
    : target === lead && target
      ? gt`Group lead`
      : target?.name || target?.handle || gt`Unavailable`;
  const blocked =
    !target ||
    !canReplyToRoomSeat(target) ||
    (!selection && draft.roomSend && draft.roomSend.seatId !== target.seatId);
  const attachments = draft.attachments.length > 0;
  const m = useMessages();
  const navigation = useNavigation();
  const [video, setVideo] = useState<VideoPreviewSource | null>(null);
  const [failure, setFailure] = useState<{ id: string; message: string } | null>(null);
  const locked = !loaded || sending;
  const config = useAtomValue(environmentServerConfigsAtom).get(host);
  const actions = useComposerAttachmentActions({
    draftKey: key,
    serverConfig: config,
    locked,
    room: true,
  });
  const state = roomAttachmentState(draft.attachments, host);
  const canSubmit = state === "ready" && (attachments || Boolean(draft.text.trim()));
  const submit = async () => {
    if (isRoomSending(key) || !target || blocked || locked || !props.enabled || !canSubmit) return;
    if (!draft.roomSend)
      setRoomSelection(key, {
        ...(selection ?? { recipient: roomAddress(target) }),
        afterSeq: detail.latestSeq,
      });
    const pending = {
      text: roomDraftBody(draft.text, selection ?? {}),
      handle: target.handle,
      after: draft.roomSend ? (selection?.afterSeq ?? detail.latestSeq) : detail.latestSeq,
    };
    const handles = everyone ? seats.map((s) => s.handle) : undefined;
    props.outgoing(pending);
    try {
      await sendRoomDraft(
        key,
        room.id,
        target.seatId,
        async (attempt) => {
          if (attempt.toHandles) {
            const result = await post({
              environmentId: host,
              input: {
                roomId: room.id,
                text: attempt.text,
                attachments: attempt.payload,
                toHandles: attempt.toHandles,
                clientRequestId: attempt.id,
              },
            });
            if (result._tag === "Failure") throw squashAtomCommandFailure(result);
            if (result.value.failures?.length) throw result.value.failures;
            props.outgoing(null);
            return;
          }
          const result = await send({
            environmentId: host,
            input: {
              roomId: room.id,
              seatId: attempt.seatId,
              text: attempt.text,
              attachments: attempt.payload,
              clientRequestId: attempt.id,
            },
          });
          if (result._tag === "Failure") throw squashAtomCommandFailure(result);
          if (!result.value.delivered) throw new Error("Missing room delivery receipt");
          props.outgoing(
            result.value.entry ? { ...pending, entryId: result.value.entry.id } : null,
          );
        },
        handles,
      );
    } catch (error) {
      const id = getComposerDraftSnapshot(key).roomSend?.id;
      if (id && attachments)
        setFailure({
          id,
          message: Array.isArray(error)
            ? error.map((f) => "@" + f.handle + " · " + m(roomAttachmentFailure(f))).join("\n")
            : m(roomAttachmentFailure(error)),
        });
      props.outgoing(null);
    }
  };
  const source =
    item && item.type !== "system_line"
      ? item.sourceThreadId
        ? roomEntryTarget(item, seats)
        : seats.find(
            (s) =>
              s.seatId === item.fromSeatId &&
              (!item.sourceEnvironmentId || s.environmentId === item.sourceEnvironmentId),
          )
      : undefined;
  const reply =
    item?.type === "member_bubble" &&
    item.kind !== "system" &&
    source &&
    source.seatId === item.fromSeatId
      ? roomReplyFor(item, seats)
      : null;
  const body =
    item?.text.trim() ||
    (item && item.type !== "system_line"
      ? item.artifactRefs.map((f) => f.label || f.path.split("/").pop()).join(", ")
      : "");
  const [closing, setClosing] = useState(false);
  const afterClose = useRef<() => void>(() => {});
  const close = (action: () => void) => {
    afterClose.current = action;
    setClosing(true);
  };
  return (
    <>
      {selection?.reply ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Cancel reply`}
          disabled={locked}
          onPress={() =>
            setRoomSelection(
              key,
              selection.recipient ? { recipient: selection.recipient } : undefined,
            )
          }
          className="flex-row items-center gap-2 bg-card-alt p-2"
        >
          <AppText numberOfLines={1} className="flex-1 text-foreground">
            {gt`Replying to ${{ name: selection.reply.name }}`} · {selection.reply.quote}
          </AppText>
          <AppText>×</AppText>
        </Pressable>
      ) : null}
      {canPost && attachments && seats.length > 1 && !selection?.reply ? (
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: everyone }}
          disabled={locked || !!draft.roomSend}
          onPress={() => setBroadcastKey(everyone ? null : broadcastId)}
          className="p-2"
        >
          <AppText>
            {everyone ? "☑ " : "☐ "}
            {gt`Everyone`}
          </AppText>
        </Pressable>
      ) : null}
      <ComposerAttachmentStrip
        environmentId={host}
        attachments={draft.attachments}
        onRemove={(id) => {
          if (!locked) removeComposerDraftAttachment(key, id);
        }}
        onPressPreview={props.preview}
        onPressVideo={(attachment, sourceIdentifier) =>
          setVideo({ type: "local", attachment, sourceIdentifier })
        }
        onPressDocument={(a) =>
          navigation.navigate("ThreadAttachment", {
            environmentId: host,
            draftKey: key,
            attachmentId: a.id,
            name: a.name,
            mimeType: a.mimeType,
            sizeBytes: String(a.sizeBytes),
          })
        }
      />
      <VideoPreviewModal source={video} onRequestClose={() => setVideo(null)} />
      {sending && attachments ? (
        <AppText accessibilityLiveRegion="polite">{m(roomTransferMessage(label))}</AppText>
      ) : state === "limit" ? (
        <AppText className="text-warning-foreground">{m(roomAttachmentLimitMessage)}</AppText>
      ) : blocked ? (
        <AppText className="text-danger-foreground">
          {target?.environmentStatus === "offline"
            ? m(roomOfflineMessage)
            : gt`Choose an available recipient.`}
        </AppText>
      ) : draft.roomSend && !sending ? (
        <AppText accessibilityLiveRegion="polite" className="text-warning-foreground">
          {failure?.id === draft.roomSend.id
            ? failure.message
            : gt`Delivery unconfirmed. Retry this message.`}
        </AppText>
      ) : null}
      <TextInput
        ref={input}
        multiline
        editable={!locked}
        value={draft.text}
        placeholder={gt`Message ${{ name: label }}`}
        className="max-h-28 rounded-xl bg-card-alt px-3 py-2 text-base text-foreground"
        onChangeText={(text) => {
          if (text && !selection && lead && !draft.roomSend)
            setRoomSelection(key, { recipient: roomAddress(lead) });
          setComposerDraftText(key, text);
        }}
      />
      <View className="flex-row items-center justify-between gap-2">
        <ComposerAttachmentButton
          disabled={locked}
          supportsFiles={Boolean(config?.environment.capabilities.fileAttachments)}
          onPickMedia={actions.onPickDraftMedia}
          onPickFiles={actions.onPickDraftFiles}
        />
        <Pressable
          accessibilityRole="button"
          disabled={locked}
          onPress={() => {
            Keyboard.dismiss();
            setPicker(true);
          }}
          className="min-h-11 flex-1 justify-center"
        >
          <AppText numberOfLines={1} className="text-primary">
            {gt`Send to ${{ name: label }}`} ▾
          </AppText>
        </Pressable>
        <Button
          disabled={!props.enabled || locked || Boolean(blocked) || !canSubmit}
          label={sending ? gt`Sending…` : draft.roomSend ? gt`Retry` : gt`Send`}
          onPress={() => void submit()}
        />
      </View>
      {picker || item ? (
        <Sheet
          title={picker ? gt`Send to` : gt`Message actions`}
          open={!closing}
          onClose={() => {
            setPicker(false);
            props.dismiss();
            setClosing(false);
            afterClose.current();
            afterClose.current = () => {};
          }}
        >
          <ScrollView
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={{ padding: 18, gap: 14 }}
          >
            {picker ? (
              seats.map((s) => (
                <Pressable
                  key={s.seatId}
                  accessibilityRole="button"
                  accessibilityState={{ selected: s === target, disabled: !canReplyToRoomSeat(s) }}
                  disabled={!canReplyToRoomSeat(s)}
                  className="flex-row items-center gap-2"
                  onPress={() =>
                    close(() => {
                      if (s !== target || selection?.reply || blocked)
                        setRoomSelection(key, { recipient: roomAddress(s) });
                    })
                  }
                >
                  <SeatIdentity seat={s} />
                  {s === target ? <AppText className="text-primary">✓</AppText> : null}
                </Pressable>
              ))
            ) : (
              <>
                <AppText numberOfLines={5} className="rounded-xl bg-card-alt p-3 text-foreground">
                  {body}
                </AppText>
                {reply && source && !locked ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() =>
                      close(() => {
                        setRoomSelection(key, {
                          ...selection,
                          reply: { ...roomAddress(source), ...reply },
                        });
                        input.current?.focus();
                      })
                    }
                  >
                    <AppText className="text-base text-primary">{gt`Reply`}</AppText>
                    <AppText className="text-foreground-muted">
                      {source.role === "lead"
                        ? gt`Group lead`
                        : gt`Send directly to ${{ name: reply.name }} without waking the lead.`}
                    </AppText>
                  </Pressable>
                ) : null}
                {body ? (
                  <Button
                    tone="secondary"
                    label={gt`Copy`}
                    onPress={() => close(() => void Clipboard.setStringAsync(body))}
                  />
                ) : null}
                {source && item && item.type !== "system_line" ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => close(() => props.process(source, item.sourceRunId))}
                  >
                    <AppText className="text-base text-primary">{gt`View process`}</AppText>
                    <AppText className="text-foreground-muted">{gt`Open ${{ name: source.name || source.handle }}’s thread`}</AppText>
                  </Pressable>
                ) : null}
              </>
            )}
          </ScrollView>
        </Sheet>
      ) : null}
    </>
  );
}
