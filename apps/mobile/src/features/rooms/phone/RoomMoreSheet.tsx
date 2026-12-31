import { useAtomValue } from "@effect/atom-react";
import { roomEntryTarget } from "@t3tools/client-runtime/room-inbox";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type {
  ProjectRoomEntry,
  ProjectRoomSeatView,
  ProjectRoomSnapshot,
  ProjectRoomSummary,
} from "@t3tools/contracts/room";
import { messageSummary } from "@t3tools/shared/messageSummary";
import { useGT } from "gt-react-native";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { View, type TextInputInstance } from "react-native";
import Animated from "react-native-reanimated";

import { slideIn, useEntering } from "../../../components/phone/motion";

import { PhoneButton } from "../../../components/phone/PhoneButton";
import { PhoneSheetWindow } from "../../../components/phone/PhoneSheetWindow";
import { PhoneText } from "../../../components/phone/PhoneText";
import { PhoneTextArea } from "../../../components/phone/PhoneTextArea";
import { usePhoneColors } from "../../../components/phone/phoneTheme";
import { SheetAction, SheetTitle } from "../../../components/phone/SheetAction";
import { SheetList, SheetScroll, type SheetListRow } from "../../../components/phone/SheetList";
import * as Dialog from "../../../components/ui/Dialog";
import { SearchField } from "../../../components/ui/SearchField";
import { SelectableMarkdownText } from "../../../native/SelectableMarkdownText";
import { roomsEnvironment } from "../../../state/rooms";
import { useMarkdownPreviewStyles } from "../../files/FileMarkdownPreview";
import { formatEntryKindLabel, type HandoffDraft } from "../RoomInboxSheet";
import { formatWatermarkBadge, sortSeatsForOwner } from "../roomInboxModel";
import { useRoomTaskboards } from "../roomTaskboards";
import { RoomChildren } from "../RoomLive";
import { useAddSeat, useSeatWords } from "../RoomSeats";
import { useRoomActions } from "../useRoomActions";

type Page =
  | { readonly kind: "more" | "members" | "whiteboard" | "add" | "updates" }
  | { readonly kind: "member" | "handoff"; readonly seat: ProjectRoomSeatView }
  | { readonly kind: "update"; readonly entry: ProjectRoomEntry };

const MORE: Page = { kind: "more" };

type PendingCloseAction =
  | { readonly kind: "waiting"; readonly epoch: number }
  | { readonly kind: "thread"; readonly thread: ScopedThreadRef; readonly epoch: number };

function pageKey(page: Page): string {
  switch (page.kind) {
    case "member":
    case "handoff":
      return `${page.kind}:${page.seat.seatId}`;
    case "update":
      return `update:${page.entry.id}`;
    default:
      return page.kind;
  }
}

interface RoomMoreProps {
  readonly handoff: HandoffDraft | null;
  readonly onHandoff: (draft: HandoffDraft | null) => void;
  readonly environmentId: EnvironmentId;
  readonly detail: ProjectRoomSnapshot | null;
  readonly archivedRoom: ProjectRoomSummary | null;
  readonly blocked: boolean;
  /** Whether the hosting room screen is focused and app is active; suppresses stale deferred actions. */
  readonly focused?: boolean;
  readonly onClose: () => void;
  readonly onOpenThread: (thread: ScopedThreadRef) => void;
  readonly onOpenTask?:
    | ((target: { readonly environmentId: EnvironmentId; readonly taskId: number }) => void)
    | undefined;
  /** Leads to the first request in the room. */
  readonly onShowWaiting: () => void;
}

/** Everything a room offers besides talking, behind one button. */
export function RoomMoreSheet(props: RoomMoreProps & { readonly open: boolean }) {
  const gt = useGT();
  const { open, onHandoff } = props;
  const focused = props.focused ?? true;
  // Keep room action busy/confirm state above the animated sub-page key so switching pages never remounts it.
  const actions = useRoomActions(props);
  const [nav, setNav] = useState<{
    readonly page: Page;
    readonly direction: -1 | 0 | 1;
    readonly visitId: number;
  }>(() => ({
    page: props.handoff ? { kind: "handoff", seat: props.handoff.seat } : MORE,
    direction: 0,
    visitId: 1,
  }));
  const { page, visitId } = nav;
  const openRef = useRef(open);
  const focusedRef = useRef(focused);
  const pageRef = useRef(page);
  const visitIdRef = useRef(visitId);
  const onHandoffRef = useRef(onHandoff);
  const closeEpochRef = useRef(0);
  const closingRef = useRef(false);
  const completedHandoffRef = useRef(false);
  const pendingActionRef = useRef<PendingCloseAction | null>(null);
  const goTo = (next: Page, direction: -1 | 1 = 1) => {
    const nextVisitId = visitIdRef.current + 1;
    pageRef.current = next;
    visitIdRef.current = nextVisitId;
    setNav({ page: next, direction, visitId: nextVisitId });
  };
  const resetToMore = useCallback(() => {
    const nextVisitId = visitIdRef.current + 1;
    pageRef.current = MORE;
    visitIdRef.current = nextVisitId;
    setNav({ page: MORE, direction: 0, visitId: nextVisitId });
  }, []);
  // Layout phase runs before PhoneSheet's passive useEffect, so reduceMotion immediate onClosed sees openRef === false.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sync open/focus/page refs before child passive close effects fire
  useLayoutEffect(() => {
    const wasOpen = openRef.current;
    openRef.current = open;
    focusedRef.current = focused;
    pageRef.current = page;
    visitIdRef.current = visitId;
    onHandoffRef.current = onHandoff;
    if (!wasOpen && open) {
      closeEpochRef.current += 1;
      pendingActionRef.current = null;
      closingRef.current = false;
      if (completedHandoffRef.current) {
        completedHandoffRef.current = false;
        resetToMore();
        onHandoff(null);
      }
    } else if (wasOpen && !open) {
      closingRef.current = true;
    }
    if (!focused) {
      pendingActionRef.current = null;
    }
  }, [focused, onHandoff, open, page, resetToMore, visitId]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drop deferred navigation callbacks on unmount and clear a closing handoff draft so it cannot leak across layouts
  useEffect(
    () => () => {
      pendingActionRef.current = null;
      if (!openRef.current) {
        completedHandoffRef.current = false;
        onHandoffRef.current(null);
      }
    },
    [],
  );
  const requestClose = () => {
    if (closingRef.current || !openRef.current) return;
    closingRef.current = true;
    props.onClose();
  };
  const leaveToWaiting = () => {
    if (closingRef.current || !openRef.current) return;
    pendingActionRef.current = { kind: "waiting", epoch: closeEpochRef.current };
    closingRef.current = true;
    props.onClose();
  };
  const leaveToThread = (thread: ScopedThreadRef) => {
    if (closingRef.current || !openRef.current) return;
    pendingActionRef.current = { kind: "thread", thread, epoch: closeEpochRef.current };
    closingRef.current = true;
    props.onClose();
  };
  const closePageIfCurrent = (sourceVisitId: number, next: Page, direction: -1 | 1 = -1) => {
    if (!openRef.current || closingRef.current || visitIdRef.current !== sourceVisitId) return;
    goTo(next, direction);
  };
  const captureHandoffClose = (seatId: ProjectRoomSeatView["seatId"]) => {
    const epoch = closeEpochRef.current;
    const sourceVisitId = visitIdRef.current;
    return () => {
      if (
        !openRef.current ||
        !focusedRef.current ||
        closingRef.current ||
        closeEpochRef.current !== epoch ||
        visitIdRef.current !== sourceVisitId ||
        pageRef.current.kind !== "handoff" ||
        pageRef.current.seat.seatId !== seatId
      ) {
        return;
      }
      completedHandoffRef.current = true;
      closingRef.current = true;
      props.onClose();
    };
  };
  const handleClosed = () => {
    if (openRef.current) return;
    const action = pendingActionRef.current;
    const epoch = closeEpochRef.current;
    closingRef.current = false;
    completedHandoffRef.current = false;
    pendingActionRef.current = null;
    resetToMore();
    props.onHandoff(null);
    if (!action || action.epoch !== epoch || !focusedRef.current) return;
    if (action.kind === "waiting") props.onShowWaiting();
    else props.onOpenThread(action.thread);
  };
  const back: Page | null =
    page.kind === "more"
      ? null
      : page.kind === "member"
        ? { kind: "members" }
        : page.kind === "handoff"
          ? { kind: "member", seat: page.seat }
          : page.kind === "update"
            ? { kind: "updates" }
            : MORE;
  const slide = useEntering(slideIn(nav.direction === -1 ? -1 : 1, 0));
  const entering = nav.direction === 0 ? undefined : slide;
  return (
    <PhoneSheetWindow
      open={props.open}
      closesKeyboard
      label={gt`This group`}
      onClose={requestClose}
      {...(back
        ? {
            onBack: () => {
              if (closingRef.current) return;
              if (page.kind === "handoff") props.onHandoff(null);
              goTo(back, -1);
            },
          }
        : {})}
      onClosed={handleClosed}
    >
      <Animated.View key={pageKey(page)} entering={entering}>
        <RoomMore
          {...props}
          actions={actions}
          page={page}
          visitId={visitId}
          onPage={goTo}
          onClosePage={closePageIfCurrent}
          openThread={leaveToThread}
          showWaiting={leaveToWaiting}
          captureHandoffClose={captureHandoffClose}
        />
      </Animated.View>
    </PhoneSheetWindow>
  );
}

function RoomMore(
  props: RoomMoreProps & {
    readonly actions: ReturnType<typeof useRoomActions>;
    readonly page: Page;
    readonly visitId: number;
    readonly onPage: (page: Page, direction?: -1 | 1) => void;
    readonly onClosePage: (sourceVisitId: number, page: Page, direction?: -1 | 1) => void;
    readonly openThread: (thread: ScopedThreadRef) => void;
    readonly showWaiting: () => void;
    readonly captureHandoffClose: (seatId: ProjectRoomSeatView["seatId"]) => () => void;
  },
) {
  const { detail, page } = props;
  // The member as the room has it now, not as it was when its row was pressed.
  const seat =
    "seat" in page
      ? (detail?.seats.find((item) => item.seatId === page.seat.seatId) ?? page.seat)
      : null;
  const shared = props;
  if (detail === null) return <More {...shared} />;
  const inRoom = { ...shared, detail };
  switch (page.kind) {
    case "more":
      return <More {...shared} />;
    case "members":
      return <Members {...inRoom} />;
    case "member":
      return <Member {...inRoom} seat={seat!} />;
    case "handoff":
      return <Handoff {...inRoom} seat={seat!} />;
    case "whiteboard":
      return <Whiteboard {...inRoom} />;
    case "add":
      return <AddMember {...inRoom} />;
    case "updates":
      return <Updates {...inRoom} />;
    case "update":
      return <Update {...inRoom} entry={page.entry} />;
  }
}

type Shared = Parameters<typeof RoomMore>[0];
type InRoom = Shared & { readonly detail: ProjectRoomSnapshot };

function More(props: Shared) {
  const gt = useGT();
  const colors = usePhoneColors();
  const { actions, detail } = props;
  const roomBoards = useRoomTaskboards(props.environmentId, detail?.seats ?? []);
  const words = useSeatWords(props.detail?.pendingRequests);
  const mayAdd = useAtomValue(roomsEnvironment.addSeat.permissionAtom(props.environmentId));
  const lead = detail?.seats.find(
    (seat) =>
      seat.role === "lead" &&
      seat.environmentId === props.environmentId &&
      seat.threadId === detail.room.leadThreadId,
  );
  const waiting = detail?.pendingRequests.length ?? 0;
  const look: ReadonlyArray<SheetListRow> = detail
    ? [
        {
          key: "members",
          icon: "person.2",
          title: gt`Members`,
          detail: detail.seats.map((seat) => seat.name || seat.handle).join(", "),
          opens: true,
          onPress: () => props.onPage({ kind: "members" }),
        },
        {
          key: "whiteboard",
          icon: "doc.text",
          title: gt`Whiteboard`,
          detail: detail.room.whiteboard || gt`Empty`,
          opens: true,
          onPress: () => props.onPage({ kind: "whiteboard" }),
        },
        {
          key: "waiting",
          icon: "questionmark.circle.fill",
          title: gt`Waiting for me`,
          detail:
            waiting === 0
              ? gt({ context: "how many things wait for the user" })`Nothing`
              : String(waiting),
          disabled: waiting === 0,
          onPress: props.showWaiting,
        },
        {
          key: "updates",
          icon: "bell.badge",
          title: gt`Updates & alerts`,
          detail:
            actions.unreadCount > 0
              ? gt`${{ count: actions.unreadCount }} new`
              : String(actions.summaryCards.length),
          opens: true,
          onPress: () => props.onPage({ kind: "updates" }),
        },
        ...(lead
          ? [
              {
                key: "lead",
                icon: "list.bullet.indent",
                title: gt`The lead's own chat`,
                detail: words.status(lead),
                onPress: () => props.openThread(lead),
              } as const,
            ]
          : []),
      ]
    : [];
  const act: ReadonlyArray<SheetListRow> = actions.isArchived
    ? [
        {
          key: "restore",
          icon: "arrow.uturn.backward",
          title: gt`Restore room`,
          detail: gt`Archiving keeps all worktrees and threads intact. Restore to continue.`,
          disabled: actions.busy,
          onPress: () => void actions.setArchived(false),
        },
      ]
    : detail
      ? [
          {
            key: "add",
            icon: "plus",
            title: gt`Add a member`,
            disabled: actions.busy || !mayAdd,
            opens: true,
            onPress: () => props.onPage({ kind: "add" }),
          },
          actions.isPaused
            ? {
                key: "resume",
                icon: "play",
                title: gt`Let everyone go on`,
                detail:
                  detail.room.pauseReason ??
                  gt`New agent wakes and workflow starts are blocked until resumed.`,
                disabled: actions.busy,
                onPress: () => void actions.setPaused(false),
              }
            : {
                key: "pause",
                icon: "pause",
                title: gt`Have everyone take a break`,
                detail: gt`What runs now goes on, and nothing new starts.`,
                disabled: actions.busy,
                onPress: () =>
                  void Dialog.confirm({
                    title: gt`Have everyone take a break?`,
                    message: gt`What runs now goes on to its end. After that nobody starts anything, and nothing can be written here, until you let everyone go on.`,
                    confirmText: gt`Have everyone take a break`,
                    onConfirm: () => void actions.setPaused(true),
                  }),
              },
          {
            key: "stop",
            icon: "stop.fill",
            title: gt`Stop all work`,
            danger: true,
            disabled: actions.busy,
            onPress: () =>
              void Dialog.confirm({
                title: gt`Stop all work in this room?`,
                message: gt`Everyone stops at once, also those who wait for you, and what is queued for them is dropped. The group then takes a break until you let everyone go on.`,
                confirmText: gt`Stop all work`,
                destructive: true,
                onConfirm: () => void actions.stopAll(),
              }),
          },
          {
            key: "archive",
            icon: "archivebox",
            title: gt`Archive this group`,
            danger: true,
            disabled: actions.busy,
            onPress: () =>
              void Dialog.confirm({
                title: gt`Archive this group?`,
                message: gt`All worktrees and conversations stay, and you can restore it later.`,
                confirmText: gt({ context: "button, puts a group chat into the archive" })`Archive`,
                destructive: true,
                onConfirm: () => void actions.setArchived(true),
              }),
          },
        ]
      : [];
  const inFlightRows: ReadonlyArray<SheetListRow> = roomBoards.inFlight.slice(0, 5).map((entry) => {
    const showEnv =
      entry.environmentId !== props.environmentId || roomBoards.hasCrossEnvSameId(entry.task.id);
    const envText = showEnv ? (entry.environmentLabel ?? entry.environmentId) : null;
    return {
      key: entry.key,
      icon: "square.grid.2x2" as const,
      title: `#${entry.task.id} ${entry.task.title}`,
      detail: [envText, entry.task.repo.trim() || null].filter(Boolean).join(" · ") || undefined,
      opens: Boolean(props.onOpenTask),
      disabled: !props.onOpenTask,
      onPress: () => {
        props.onOpenTask?.({ environmentId: entry.environmentId, taskId: entry.task.id });
        props.onClose();
      },
    };
  });
  return (
    <>
      <SheetTitle>{actions.room?.title ?? gt`This group`}</SheetTitle>
      <SheetScroll>
        <View style={{ gap: 14 }}>
          {look.length > 0 ? <SheetList rows={look} /> : null}
          {inFlightRows.length > 0 || roomBoards.unsupportedEnvs.length > 0 ? (
            <View testID="phone-room-inflight-tasks" style={{ gap: 6 }}>
              <PhoneText size={12.5} weight="bold" color={colors.textMuted}>
                {`${gt`In-flight tasks`} (${roomBoards.inFlight.length})`}
              </PhoneText>
              {roomBoards.unsupportedEnvs.length > 0 ? (
                <PhoneText size={12.5} color={colors.textMuted}>
                  {gt`Taskboard is unavailable on one or more linked environments. Group chat continues normally.`}
                </PhoneText>
              ) : null}
              {inFlightRows.length > 0 ? <SheetList rows={inFlightRows} /> : null}
            </View>
          ) : null}
          {act.length > 0 ? <SheetList rows={act} /> : null}
        </View>
      </SheetScroll>
    </>
  );
}

function Members(props: InRoom) {
  const gt = useGT();
  const words = useSeatWords(props.detail?.pendingRequests);
  return (
    <>
      <SheetTitle>{gt`Members`}</SheetTitle>
      <SheetScroll>
        <View style={{ gap: 6 }}>
          {sortSeatsForOwner(props.detail.seats).map((seat) => (
            <View key={seat.seatId}>
              <SheetList
                rows={[
                  {
                    key: seat.seatId,
                    title: [seat.name || seat.handle, seat.role === "lead" ? gt`Group lead` : null]
                      .filter(Boolean)
                      .join(" · "),
                    detail: [words.status(seat), seat.activeStepSummary, words.place(seat)]
                      .filter(Boolean)
                      .join(" · "),
                    opens: true,
                    onPress: () => props.onPage({ kind: "member", seat }),
                  },
                ]}
              />
              <RoomChildren seat={seat} openThread={props.openThread} />
            </View>
          ))}
        </View>
      </SheetScroll>
    </>
  );
}

function Member(props: InRoom & { readonly seat: ProjectRoomSeatView }) {
  const gt = useGT();
  const colors = usePhoneColors();
  const words = useSeatWords(props.detail?.pendingRequests);
  const { seat } = props;
  const watermark = formatWatermarkBadge(seat.contextWatermark);
  const level = seat.contextWatermark?.level ?? "ok";
  const facts = [
    words.status(seat),
    seat.activeStepSummary,
    words.place(seat),
    seat.workspaceMode === "worktree"
      ? gt`Worktree`
      : seat.workspaceMode === "local"
        ? gt`Local`
        : gt`Read-only`,
  ];
  return (
    <>
      <SheetTitle>{seat.name || seat.handle}</SheetTitle>
      <View style={{ gap: 3, marginHorizontal: 6, marginBottom: 14 }}>
        <PhoneText size={14} color={colors.text}>
          {seat.responsibility || seat.threadTitle}
        </PhoneText>
        <PhoneText size={13} color={colors.textMuted}>
          {facts.filter(Boolean).join(" · ")}
        </PhoneText>
        {watermark === null ? null : (
          <PhoneText
            size={13}
            weight={level === "ok" ? "regular" : "bold"}
            color={level === "urgent" ? colors.danger : colors.textMuted}
          >
            {`${gt`Context level`} ${watermark}`}
          </PhoneText>
        )}
      </View>
      <SheetScroll>
        <SheetList
          rows={[
            {
              key: "open",
              icon: "bubble.left",
              title: gt`See what it is doing`,
              onPress: () => props.openThread(seat),
            },
            {
              key: "handoff",
              icon: "arrow.triangle.2.circlepath",
              title: gt`Hand off to a fresh context`,
              detail: gt`Start a fresh context on the same seat thread while keeping role, branch, and permissions.`,
              disabled:
                props.actions.busy ||
                props.actions.isArchived ||
                seat.environmentStatus === "offline",
              opens: true,
              onPress: () => {
                props.onHandoff({ seat, mode: "handoff", note: "" });
                props.onPage({ kind: "handoff", seat });
              },
            },
          ]}
        />
        <RoomChildren seat={seat} openThread={props.openThread} />
      </SheetScroll>
    </>
  );
}

function Handoff(props: InRoom & { readonly seat: ProjectRoomSeatView }) {
  const gt = useGT();
  const { actions, seat } = props;
  const { mode, note } = props.handoff ?? { mode: "handoff", note: "" };
  const change = (next: Partial<HandoffDraft>) => props.onHandoff({ seat, mode, note, ...next });
  return (
    <>
      <SheetTitle>{gt`Hand off ${{ name: seat.name || seat.handle }}`}</SheetTitle>
      <View style={{ marginBottom: 12 }}>
        <SheetList
          rows={[
            {
              key: "handoff",
              title: gt`Handoff card`,
              selected: mode === "handoff",
              onPress: () => change({ mode: "handoff" }),
            },
            {
              key: "clean",
              title: gt`Clean start`,
              selected: mode === "clean",
              onPress: () => change({ mode: "clean" }),
            },
          ]}
        />
      </View>
      <PhoneTextArea
        value={note}
        placeholder={gt`Optional handoff note`}
        accessibilityLabel={gt`Optional handoff note`}
        onChangeText={(note) => change({ note })}
      />
      <SheetAction
        label={gt`Confirm handoff`}
        disabled={actions.busy}
        onPress={() => {
          const finish = props.captureHandoffClose(seat.seatId);
          void actions.handOff(seat.seatId, mode, note).then((handed) => {
            if (handed) finish();
          });
        }}
      />
    </>
  );
}

function Whiteboard(props: InRoom) {
  const gt = useGT();
  const colors = usePhoneColors();
  return (
    <>
      <SheetTitle>{gt`Whiteboard`}</SheetTitle>
      <SheetScroll>
        <View style={{ padding: 16, backgroundColor: colors.card }}>
          <PhoneText selectable size={15} color={colors.text}>
            {props.detail.room.whiteboard || gt`Empty`}
          </PhoneText>
        </View>
      </SheetScroll>
    </>
  );
}

function AddMember(props: InRoom) {
  const gt = useGT();
  const colors = usePhoneColors();
  const input = useRef<TextInputInstance>(null);
  const { visitId, onClosePage } = props;
  const adding = useAddSeat({
    detail: props.detail,
    host: props.environmentId,
    close: () => onClosePage(visitId, { kind: "members" }, -1),
  });
  return (
    <>
      <SheetTitle>{gt`Add a member`}</SheetTitle>
      <View style={{ flexDirection: "row", marginBottom: 12 }}>
        <SearchField
          autoFocus={false}
          inputRef={input}
          accessibilityLabel={gt`Search threads`}
          clearAccessibilityLabel={gt`Clear search`}
          placeholder={gt`Search threads`}
          value={adding.query}
          onChangeText={adding.search}
        />
      </View>
      <SheetScroll>
        <SheetList
          rows={adding.rows.map((row) => ({
            key: JSON.stringify([row.environmentId, row.threadId]),
            title: row.title,
            detail: `${row.project} · ${row.machine}`,
            disabled: adding.disabled || props.blocked,
            onPress: () => adding.choose(row),
          }))}
        />
        {adding.rows.length === 0 ? (
          <PhoneText size={14} color={colors.textMuted} style={{ margin: 12 }}>
            {gt`No matching threads`}
          </PhoneText>
        ) : null}
        {adding.showMore ? (
          <View style={{ marginTop: 10 }}>
            <PhoneButton label={gt`Show more`} onPress={adding.showMore} />
          </View>
        ) : null}
      </SheetScroll>
    </>
  );
}

function Updates(props: InRoom) {
  const gt = useGT();
  const colors = usePhoneColors();
  const { actions, detail } = props;
  return (
    <>
      <SheetTitle>{gt`Updates & alerts`}</SheetTitle>
      {actions.unreadCount > 0 ? (
        <View style={{ marginBottom: 10 }}>
          <PhoneButton
            label={`${gt`Mark all read`} (${actions.unreadCount})`}
            disabled={actions.busy}
            onPress={() => void actions.markRead()}
          />
        </View>
      ) : null}
      <SheetScroll>
        {actions.summaryCards.length === 0 ? (
          <PhoneText size={14} color={colors.textMuted} style={{ margin: 12 }}>
            {gt`No updates yet.`}
          </PhoneText>
        ) : (
          <SheetList
            rows={actions.summaryCards.map((entry) => {
              return {
                key: entry.id,
                title: messageSummary(entry.text) ?? entry.text,
                detail: `@${entry.fromHandle} · ${formatEntryKindLabel(entry.kind, gt)}`,
                ...(entry.seq > detail.room.ownerLastReadSeq
                  ? { icon: "circle.fill" as const, iconColor: colors.primary }
                  : {}),
                opens: true,
                onPress: () => props.onPage({ kind: "update", entry }),
              };
            })}
          />
        )}
      </SheetScroll>
    </>
  );
}

function Update(props: InRoom & { readonly entry: ProjectRoomEntry }) {
  const gt = useGT();
  const colors = usePhoneColors();
  const styles = useMarkdownPreviewStyles();
  const { entry } = props;
  const target = roomEntryTarget(entry, props.detail.seats);
  return (
    <>
      <SheetTitle>{`@${entry.fromHandle} · ${formatEntryKindLabel(entry.kind, gt)}`}</SheetTitle>
      <SheetScroll>
        <View style={{ padding: 16, backgroundColor: colors.card }}>
          <SelectableMarkdownText
            markdown={entry.text}
            textStyle={styles.nativeTextStyle}
            preserveSoftBreaks
          />
        </View>
      </SheetScroll>
      {target ? (
        <SheetAction
          label={gt({
            context: "button, opens the conversation it came from",
          })`Open the conversation`}
          onPress={() => props.openThread(target)}
        />
      ) : null}
    </>
  );
}
