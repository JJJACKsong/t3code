import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProjectRoomEntry, ProjectRoomSnapshot } from "@t3tools/contracts/room";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useGT } from "gt-react";
import { useEffect, useLayoutEffect, useRef, useState, type Ref, type RefObject } from "react";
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

const PAGE_SIZE = 100;
const MAX_LOADED_ENTRIES = 300;
type Scroller = RefObject<HTMLDivElement | null>;

export interface RoomFindItem {
  readonly key: string;
  readonly index: number;
  readonly text: string;
  readonly fromHandle: string;
  readonly artifactLabels?: ReadonlyArray<string>;
}

export function useRoomHistory(
  environmentId: EnvironmentId,
  detail: ProjectRoomSnapshot,
  scroller: Scroller,
) {
  const getPage = useAtomCommand(roomsEnvironment.history, { reportFailure: false });
  const [history, setHistory] = useState({
    live: detail.entries,
    entries: detail.entries as readonly ProjectRoomEntry[],
    reachedStart: false,
    hitLimit: false,
  });
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  const request = useRef(false);
  const anchor = useRef<{ element: Element; top: number } | null>(null);
  // Keep entries that rolled off the subscription after a page was loaded. A
  // disjoint snapshot (reconnect) resets the cursor rather than hiding a gap.
  if (history.live !== detail.entries) {
    const boundary = detail.entries[0]?.seq;
    const split = history.entries.findIndex((entry) => entry.seq === boundary);
    const retain =
      split >= 0 &&
      (history.reachedStart ||
        history.hitLimit ||
        history.entries.length > history.live.length ||
        status === "loading");
    setHistory({
      live: detail.entries,
      entries: retain ? [...history.entries.slice(0, split), ...detail.entries] : detail.entries,
      reachedStart: retain && history.reachedStart,
      hitLimit: retain && history.hitLimit,
    });
  }
  const { entries, reachedStart, hitLimit } = history;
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

  const load = async () => {
    if (request.current || first === undefined) return;
    request.current = true;
    setStatus("loading");
    const result = await getPage({
      environmentId,
      input: { roomId: detail.room.id, beforeSeq: first, limit: PAGE_SIZE },
    });
    request.current = false;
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
    setHistory((current) => {
      if (current.entries[0]?.seq !== first) return current;
      const merged = [...result.value.entries, ...current.entries];
      const nextReachedStart = result.value.entries.length < PAGE_SIZE;
      const nextHitLimit = !nextReachedStart && merged.length >= MAX_LOADED_ENTRIES;
      // Preserve the freshly fetched page instead of slicing it right back off.
      return {
        ...current,
        reachedStart: nextReachedStart,
        hitLimit: nextHitLimit,
        entries: merged,
      };
    });
    setStatus("idle");
  };
  const canLoad =
    !reachedStart &&
    !hitLimit &&
    first !== undefined &&
    first > 1 &&
    entries.length >= PAGE_SIZE &&
    entries.length < MAX_LOADED_ENTRIES;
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
  ) : hitLimit ? (
    <p
      data-testid="room-history-limit-notice"
      className="shrink-0 self-center px-3 py-1.5 text-center text-2xs text-muted-foreground"
    >
      {gt`Showing the most recent ${{ count: entries.length }} entries. Open the individual thread for full history.`}
    </p>
  ) : null;
  return { entries, loadButton };
}

export function useRoomFind(input: {
  environmentId: EnvironmentId;
  detail: ProjectRoomSnapshot;
  items: readonly RoomFindItem[];
  scroller: Scroller;
  onRevealIndex?: ((index: number) => void) | undefined;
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
          (item.artifactLabels ?? []).some((label) => label.toLowerCase().includes(query)),
      );
  const [selection, setSelection] = useState<{
    query: string;
    itemKey: string;
    step: number;
  } | null>(null);
  const index = Math.max(
    0,
    matches.findIndex((item) => selection?.query === query && item.key === selection.itemKey),
  );
  const selectedItem = matches[index];
  const selected = selectedItem?.key;
  if (selected !== undefined && (selection?.query !== query || selection.itemKey !== selected)) {
    setSelection({ query, itemKey: selected, step: 0 });
  }
  const { scroller, onRevealIndex } = input;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reveal the matching group message inside this pane only
  useEffect(() => {
    if (selectedItem === undefined || !selection || selection.itemKey !== selectedItem.key) return;
    if (onRevealIndex) {
      onRevealIndex(selectedItem.index);
      return;
    }
    const el = scroller.current;
    const target = el?.querySelector(`[data-room-item-key="${selectedItem.key}"]`);
    if (!el || !target) return;
    el.scrollBy(0, target.getBoundingClientRect().top - el.getBoundingClientRect().top - 8);
  }, [selectedItem, scroller, onRevealIndex, selection]);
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
            if (next) setSelection({ query, itemKey: next.key, step: (selection?.step ?? 0) + 1 });
          }}
        />
      </div>
    ) : null,
  };
}
