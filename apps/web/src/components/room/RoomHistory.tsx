import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProjectRoomEntry, ProjectRoomSnapshot } from "@t3tools/contracts/room";
import { roomUnreadBoundary, roomReadingWindow } from "@t3tools/client-runtime/room-inbox";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useGT } from "gt-react";
import {
  useEffectEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type Ref,
  type RefObject,
} from "react";
import { useStore } from "zustand";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { roomsEnvironment } from "../../state/rooms";
import { useAtomCommand } from "../../state/use-atom-command";
import { ThreadFindBar } from "../chat/ThreadFindBar";
import {
  CLOSED_THREAD_FIND,
  closeThreadFindIn,
  setThreadFindQuery,
  threadFindStoreOf,
} from "../chat/threadFindStore";
import { Button } from "../ui/button";
import { projectRoomTimeline, type RoomTimelineItem } from "./roomInbox.logic";

const PAGE_SIZE = 100;
type Scroller = RefObject<HTMLDivElement | null>;

export function useRoomHistory(
  environmentId: EnvironmentId,
  detail: ProjectRoomSnapshot,
  scroller: Scroller,
  background: boolean | undefined,
) {
  const getPage = useAtomCommand(roomsEnvironment.history, { reportFailure: false });
  const [history, setHistory] = useState({
    reading: roomReadingWindow(detail),
    live: detail.entries,
    entries: detail.entries as readonly ProjectRoomEntry[],
    reachedStart: false,
  });
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  const request = useRef<number | null>(null);
  const anchor = useRef<{ element: Element; top: number } | null>(null);
  // Keep entries that rolled off the subscription after a page was loaded. A
  // disjoint snapshot (reconnect) resets the cursor rather than hiding a gap.
  if (history.live !== detail.entries) {
    const reading = roomReadingWindow(detail, history.reading);
    const keepFrom = reading.firstUnread === undefined ? reading.read + 1 : reading.firstUnread;
    if (reading.generation !== history.reading.generation) setStatus("idle");
    const boundary = detail.entries[0]?.seq;
    const split = history.entries.findIndex((entry) => entry.seq === boundary);
    const retain =
      split >= 0 &&
      (history.reachedStart ||
        (keepFrom !== null &&
          boundary !== undefined &&
          boundary > keepFrom &&
          history.entries[0]!.seq <= keepFrom) ||
        history.entries.length > history.live.length ||
        status === "loading");
    setHistory({
      reading,
      live: detail.entries,
      entries: retain ? [...history.entries.slice(0, split), ...detail.entries] : detail.entries,
      reachedStart: retain && history.reachedStart,
    });
  }
  const { entries, reachedStart } = history;
  const first = entries[0]?.seq;
  const gt = useGT();
  // Pin the first visible message rather than the scrollbar: image heights and dedupe can change.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- preserve the viewport across a history prepend
  useLayoutEffect(() => {
    const pinned = anchor.current;
    anchor.current = null;
    if (!pinned?.element.isConnected || !scroller.current) return;
    scroller.current.scrollBy(0, pinned.element.getBoundingClientRect().top - pinned.top);
  });

  const { generation } = history.reading;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- invalidate the previous window before its request can update the new scroll anchor
  useLayoutEffect(
    () => () => {
      if (request.current === generation) request.current = null;
    },
    [generation],
  );
  const load = async () => {
    if (request.current === generation || first === undefined) return;
    request.current = generation;
    setStatus("loading");
    const result = await getPage({
      environmentId,
      input: { roomId: detail.room.id, beforeSeq: first, limit: PAGE_SIZE },
    });
    if (request.current !== generation) return;
    request.current = null;
    const el = scroller.current;
    if (!el) return;
    if (
      result._tag === "Failure" ||
      result.value.room.id !== detail.room.id ||
      result.value.entries.some((entry) => entry.roomId !== detail.room.id || entry.seq >= first)
    ) {
      setStatus("error");
      return;
    }
    const top = el.getBoundingClientRect().top;
    const visible = Array.from(el.querySelectorAll("[data-room-seq]")).find(
      (row) => row.getBoundingClientRect().bottom > top,
    );
    if (visible) anchor.current = { element: visible, top: visible.getBoundingClientRect().top };
    setHistory((current) =>
      current.entries[0]?.seq !== first
        ? current
        : {
            ...current,
            reachedStart: result.value.entries.length < PAGE_SIZE,
            entries: [...result.value.entries, ...current.entries],
          },
    );
    setStatus("idle");
  };
  const canLoad = !reachedStart && first !== undefined && first > 1 && entries.length >= PAGE_SIZE;
  const loadButton = canLoad ? (
    <Button
      type="button"
      size="xs"
      variant="ghost"
      className="shrink-0 self-center"
      disabled={status === "loading"}
      onClick={() => void load()}
    >
      {status === "loading"
        ? gt`Loading earlier turns…`
        : status === "error"
          ? gt`Could not load earlier turns. Try again.`
          : gt`Load earlier turns`}
    </Button>
  ) : null;
  const { latest: entryLatest } = history.reading;
  const items = projectRoomTimeline(entries);
  const { unread, missingHistory } = roomUnreadBoundary(
    items,
    history.reading,
    canLoad ? first : undefined,
  );
  const loadEarlier = useEffectEvent(load);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- page to the read cursor even when a user takes over scrolling
  useEffect(() => {
    const view = scroller.current?.ownerDocument.defaultView;
    if (!view || background || !missingHistory || status !== "idle" || first === undefined) return;
    const frame = view.requestAnimationFrame(() => void loadEarlier());
    return () => view.cancelAnimationFrame(frame);
  }, [background, missingHistory, status, first, scroller]);
  const ready =
    !background &&
    !missingHistory &&
    (entryLatest === 0 || (entries.at(-1)?.seq ?? 0) >= entryLatest);
  return { items, loadButton, unread, generation, ready };
}

export function useRoomFind(input: {
  environmentId: EnvironmentId;
  detail: ProjectRoomSnapshot;
  items: readonly RoomTimelineItem[];
  scroller: Scroller;
  stepRef?: Ref<(delta: 1 | -1) => void> | undefined;
  onClose?: (() => void) | undefined;
}) {
  const gt = useGT();
  const key = scopedThreadKey({
    environmentId: input.environmentId,
    threadId: input.detail.room.leadThreadId,
  });
  const state = useStore(threadFindStoreOf(useOwnerWindow()), (value) =>
    value.threadKey === key ? value : CLOSED_THREAD_FIND,
  );
  const query = state.query.trim().toLowerCase();
  const matches = !query
    ? []
    : input.items.filter(
        (item) =>
          item.text.toLowerCase().includes(query) ||
          ("@" + item.fromHandle).toLowerCase().includes(query) ||
          (item.type !== "system_line" &&
            item.artifactRefs.some((ref) => (ref.label || ref.path).toLowerCase().includes(query))),
      );
  const [selection, setSelection] = useState<{ query: string; seq: number; step: number } | null>(
    null,
  );
  const index = Math.max(
    0,
    matches.findIndex((item) => selection?.query === query && item.seq === selection.seq),
  );
  const selected = matches[index]?.seq;
  // A newly prepended page can contain an earlier matching message. Keep
  // the selected message by sequence instead of jumping to that earlier hit.
  if (selected !== undefined && (selection?.query !== query || selection.seq !== selected)) {
    setSelection({ query, seq: selected, step: 0 });
  }
  const { scroller } = input;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reveal the matching group message inside this pane only
  useEffect(() => {
    if (selected === undefined || !selection || selection.seq !== selected) return;
    const el = scroller.current;
    const target = el?.querySelector(`[data-room-seq="${selected}"]`);
    if (!el || !target) return;
    el.scrollBy(0, target.getBoundingClientRect().top - el.getBoundingClientRect().top - 8);
  }, [selected, scroller, selection]);
  const open = state.threadKey === key;
  return {
    open,
    key,
    selected,
    bar: open ? (
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-1 px-1 py-1 [&>[data-thread-find-bar]]:static [&>[data-thread-find-bar]]:max-w-full">
        <span className="mr-auto text-2xs text-muted-foreground">{gt`Search loaded room messages`}</span>
        <ThreadFindBar
          open
          query={state.query}
          matchCount={matches.length}
          activeIndex={index}
          navigationId={state.navigationId + (selection?.step ?? 0)}
          settled
          status={null}
          onRetry={() => {}}
          focusRequestId={state.focusRequestId}
          stepRef={input.stepRef ?? null}
          onQueryChange={(value) => {
            setSelection(null);
            setThreadFindQuery(key, value);
          }}
          onClose={() => {
            closeThreadFindIn(key);
            input.onClose?.();
          }}
          onStep={(delta) => {
            const next = matches[(index + delta + matches.length) % matches.length];
            if (next) setSelection({ query, seq: next.seq, step: (selection?.step ?? 0) + 1 });
          }}
        />
      </div>
    ) : null,
  };
}
