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
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ComposerAttachmentStrip } from "../../components/ComposerAttachmentStrip";
import { useComposerTextStyle } from "../../components/ComposerSurface";
import { ComposerEditor, type ComposerEditorHandle } from "../../native/T3ComposerEditor";
import { ComposerAttachmentButton } from "../threads/ComposerAttachmentButton";
import { useSubmitAfterNativeImages } from "../threads/useSubmitAfterNativeImages";
import { useComposerTextRole } from "../settings/appearance/useScaledTextRole";
import { mobilePreferencesAtom } from "../../state/preferences";
import { useComposerAttachmentActions } from "../../state/use-composer-attachment-actions";
import { environmentServerConfigsAtom } from "../../state/server";
import type { FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { VideoPreviewModal, type VideoPreviewSource } from "../../components/ui/VideoPreviewModal";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState, useSyncExternalStore } from "react";
import { Keyboard, Pressable, ScrollView, View } from "react-native";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Sheet } from "../../components/ui/Sheet";
import { roomsEnvironment } from "../../state/rooms";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  composerDraftsLoadedAtom,
  getComposerDraftSnapshot,
  insertComposerDraftText,
  rememberComposerDraftSelection,
  removeComposerDraftAttachment,
  sendRoomDraft,
  setComposerDraftText,
  setRoomSelection,
  useComposerDraft,
  useComposerDraftResetGeneration,
  useComposerDraftSelection,
} from "../../state/use-composer-drafts";
import { SeatIdentity } from "./RoomSeats";

const EDITOR_INSET = 8;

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
  const input = useRef<ComposerEditorHandle>(null);
  const [contentHeight, setContentHeight] = useState(0);
  const bodyText = useComposerTextRole();
  const textStyle = useComposerTextStyle(bodyText);
  const editorHeight = Math.max(
    bodyText.lineHeight,
    Math.min(bodyText.lineHeight * 4, draft.text ? contentHeight : 0),
  );
  const preferences = useAtomValue(mobilePreferencesAtom);
  const readResetGeneration = useComposerDraftResetGeneration(key);
  const caret = useComposerDraftSelection(key, draft.text) ?? {
    start: draft.text.length,
    end: draft.text.length,
  };
  const { picker, setPicker } = props;
  const sending = useSyncExternalStore(subscribeRoomSends, () => isRoomSending(key));
  const lead = seats.find(
    (s) => s.role === "lead" && s.environmentId === host && s.threadId === room.leadThreadId,
  );
  const selection = draft.roomSelection;
  const target = roomDestination(seats, lead, selection);
  const label =
    target === lead && target ? gt`Group lead` : target?.name || target?.handle || gt`Unavailable`;
  const attachments = draft.attachments.length > 0;
  const blocked =
    !target ||
    !canReplyToRoomSeat(target, attachments) ||
    (!selection && draft.roomSend && draft.roomSend.seatId !== target.seatId);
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
  const paste = useSubmitAfterNativeImages({
    draftKey: key,
    readResetGeneration,
    blocked: locked,
    onPasteImages: actions.onNativePasteImages,
    onSubmit: () => void submit(),
  });
  const submit = async () => {
    if (isRoomSending(key) || !target || blocked || locked || !props.enabled) return;
    // Native can accept a paste before the render that disables Send.
    if (paste.deferSend()) return;
    // The tap itself can commit an input method's text that JS has not received yet.
    const flushed = await input.current?.flushPendingInput();
    if (!flushed || isRoomSending(key) || paste.deferSend()) return;
    const latest = getComposerDraftSnapshot(key);
    const hasAttachments = latest.attachments.length > 0;
    if (roomAttachmentState(latest.attachments, host) !== "ready") return;
    if (!hasAttachments && !latest.text.trim()) return;
    if (!latest.roomSend)
      setRoomSelection(key, {
        ...(latest.roomSelection ?? { recipient: roomAddress(target) }),
        afterSeq: detail.latestSeq,
      });
    const pending = {
      text: roomDraftBody(latest.text, latest.roomSelection ?? {}),
      handle: target.handle,
      after: latest.roomSend
        ? (latest.roomSelection?.afterSeq ?? detail.latestSeq)
        : detail.latestSeq,
    };
    props.outgoing(pending);
    try {
      await sendRoomDraft(key, room.id, target.seatId, async (attempt) => {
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
        props.outgoing(result.value.entry ? { ...pending, entryId: result.value.entry.id } : null);
      });
    } catch (error) {
      const id = getComposerDraftSnapshot(key).roomSend?.id;
      if (id && hasAttachments) setFailure({ id, message: m(roomAttachmentFailure(error)) });
      props.outgoing(null);
    }
  };
  const editable = () => !locked && !isRoomSending(key);
  const pinLead = () => {
    if (!selection && lead && !draft.roomSend)
      setRoomSelection(key, { recipient: roomAddress(lead) });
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
          {!attachments && target?.environmentStatus === "offline"
            ? m(roomOfflineMessage)
            : gt`Choose an available recipient.`}
        </AppText>
      ) : draft.roomSend && !sending ? (
        <AppText accessibilityLiveRegion="polite" className="text-warning-foreground">
          {failure?.id === draft.roomSend.id
            ? failure.message
            : attachments
              ? m(roomAttachmentFailure(null))
              : gt`Delivery unconfirmed. Retry this message.`}
        </AppText>
      ) : null}
      <View className="rounded-xl bg-card-alt px-3">
        <ComposerEditor
          ref={input}
          plainText
          multiline
          readOnly={locked}
          value={draft.text}
          selection={caret}
          placeholder={gt`Message ${{ name: label }}`}
          contentInsetVertical={EDITOR_INSET}
          textStyle={textStyle}
          style={{ height: Math.ceil(editorHeight) + EDITOR_INSET * 2 }}
          onContentSizeChange={(size) => setContentHeight(size.height)}
          readResetGeneration={readResetGeneration}
          enterBehavior={
            AsyncResult.isSuccess(preferences) ? preferences.value.composerEnterBehavior : undefined
          }
          onSubmit={() => void submit()}
          onChangeText={(text) => {
            if (!editable()) return;
            if (text) pinLead();
            setComposerDraftText(key, text);
          }}
          onSelectionChange={(range) =>
            rememberComposerDraftSelection(key, getComposerDraftSnapshot(key).text, range)
          }
          onPasteImagesPending={paste.imagesPending}
          onPasteImages={(uris) => {
            if (editable()) void paste.pasteImages(uris);
          }}
          onPasteText={
            config?.environment.capabilities.fileAttachments
              ? (event) => {
                  if (!editable()) return;
                  const finish = paste.beginTextPaste();
                  void actions.onNativePasteText(event).then(finish, () => finish(false));
                }
              : undefined
          }
          onPasteContext={({ value, text, selection }) => {
            if (!editable()) return;
            pinLead();
            insertComposerDraftText(key, text, { text: value, ...selection });
          }}
        />
      </View>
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
          disabled={
            !props.enabled ||
            locked ||
            Boolean(blocked) ||
            !canSubmit ||
            paste.pendingImages > 0 ||
            paste.pendingText > 0
          }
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
                  accessibilityState={{
                    selected: s === target,
                    disabled: !canReplyToRoomSeat(s, attachments),
                  }}
                  disabled={!canReplyToRoomSeat(s, attachments)}
                  className="flex-row items-center gap-2"
                  onPress={() =>
                    close(() => {
                      if (s !== target || selection?.reply || blocked)
                        setRoomSelection(key, { recipient: roomAddress(s) });
                    })
                  }
                >
                  <SeatIdentity seat={s} hasAttachments={attachments} />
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
