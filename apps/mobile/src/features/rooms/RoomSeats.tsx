import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import {
  activeRoomMembers,
  roomSeatMode,
  roomCandidates,
} from "@t3tools/client-runtime/room-inbox";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  normalizeRoomHandle,
  type ProjectRoomSeatView,
  type ProjectRoomSnapshot,
} from "@t3tools/contracts/room";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Keyboard, Pressable, TextInput, View } from "react-native";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { scopedProjectKey } from "../../lib/scopedEntities";
import { environmentProjects } from "../../state/projects";
import { roomsEnvironment, roomSummariesByEnvironmentAtom } from "../../state/rooms";
import { searchThreadShellsAtom } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useSavedEnvironmentLabels } from "../../state/use-remote-environment-registry";

/** What each member is doing, and where it does it. */
export function useSeatWords() {
  const gt = useGT();
  const labels = useSavedEnvironmentLabels();
  const status = (seat: ProjectRoomSeatView, hasAttachments?: boolean) =>
    seat.environmentStatus === "offline"
      ? hasAttachments
        ? gt`Unavailable`
        : gt`Offline`
      : seat.environmentStatus === "connecting"
        ? gt`Connecting`
        : seat.state === "paused"
          ? gt`Paused`
          : seat.state === "error"
            ? gt`Error`
            : seat.state === "waiting_owner" || seat.pendingRequestCount
              ? gt`Waiting for you`
              : seat.state === "working" || seat.state === "cooking"
                ? gt`Working, messages will queue`
                : seat.role === "lead"
                  ? gt`Idle, the lead will coordinate`
                  : gt`Idle`;
  const place = (seat: ProjectRoomSeatView) =>
    `${seat.projectTitle} · ${
      seat.environmentLabel || labels.get(seat.environmentId) || seat.environmentId
    }`;
  return { status, place };
}

export function SeatIdentity({
  seat,
  hasAttachments,
}: {
  seat: ProjectRoomSeatView;
  hasAttachments?: boolean;
}) {
  const gt = useGT();
  const words = useSeatWords();
  const name = seat.name || seat.handle;
  return (
    <View className="grow shrink flex-row items-center gap-3">
      <View className="size-9 items-center justify-center rounded-full bg-card-alt">
        <AppText numberOfLines={1} maxFontSizeMultiplier={1.5}>
          {Array.from(name)[0]}
        </AppText>
      </View>
      <View className="flex-1 gap-1">
        <AppText className="font-t3-semibold text-foreground">
          {name}
          {seat.role === "lead" ? " · " + gt`Group lead` : ""}
        </AppText>
        <AppText className="text-xs text-foreground-muted">{words.place(seat)}</AppText>
        <AppText className="text-sm text-foreground-secondary">
          {words.status(seat, hasAttachments)}
        </AppText>
      </View>
    </View>
  );
}

interface AddSeatProps {
  detail: ProjectRoomSnapshot;
  host: EnvironmentId;
  close: () => void;
}

/** The threads that can join the room, and the way to add one under a name. */
export function useAddSeat({ detail, host, close }: AddSeatProps) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const mountedRef = useRef(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ignore stale close and busy updates once the add-member view unmounts
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const threads = useAtomValue(searchThreadShellsAtom);
  const rooms = useAtomValue(roomSummariesByEnvironmentAtom);
  const projects = useAtomValue(environmentProjects.projectsAtom);
  const labels = useSavedEnvironmentLabels();
  const permitted = useAtomValue(roomsEnvironment.addSeat.permissionAtom(host));
  const add = useAtomCommand(roomsEnvironment.addSeat, { reportFailure: false });
  const titles = new Map(projects.map((p) => [scopedProjectKey(p.environmentId, p.id), p.title]));
  const rows = roomCandidates(
    threads.map((t) => ({
      environmentId: t.environmentId,
      mode: roomSeatMode(t),
      runtimeMode: t.runtimeMode,
      interactionMode: t.interactionMode,
      threadId: t.id,
      archivedAt: t.archivedAt,
      parentThreadId: t.lineage.parentThreadId,
      title: t.title,
      project: titles.get(scopedProjectKey(t.environmentId, t.projectId)) ?? t.projectId,
      machine: labels.get(t.environmentId) ?? t.environmentId,
    })),
    [...detail.seats, ...activeRoomMembers(rooms)],
    query,
  );
  const [limit, setLimit] = useState(30);
  const choose = (row: (typeof rows)[number]) => {
    Keyboard.dismiss();
    void Dialog.prompt({
      title: gt`Add seat`,
      message: [
        row.project,
        row.machine,
        row.mode === "read_only" ? gt`Read-only` : row.mode === "local" ? gt`Local` : gt`Worktree`,
        row.runtimeMode,
        row.interactionMode,
        gt`Thread permissions will stay the same.`,
      ].join(" · "),
      initialValue: row.title,
      confirmText: gt`Add`,
      onConfirm: (name) => {
        if (!name.trim()) return;
        const handle = normalizeRoomHandle(name);
        if (detail.seats.some((s) => s.handle.toLowerCase() === handle.toLowerCase())) {
          Dialog.alert(gt`Choose a different seat name.`);
          return;
        }
        setBusy(true);
        void add({
          environmentId: host,
          input: {
            roomId: detail.room.id,
            threadId: row.threadId,
            ...(host === row.environmentId ? {} : { environmentId: row.environmentId }),
            handle,
            name: name.trim(),
            workspaceMode: row.mode,
          },
        }).then((result) => {
          if (mountedRef.current) setBusy(false);
          if (result._tag === "Success") {
            if (mountedRef.current) close();
          } else {
            const cause = squashAtomCommandFailure(result);
            Dialog.alert(
              gt`Action failed`,
              cause instanceof Error ? cause.message : gt`Please try again.`,
            );
          }
        });
      },
    });
  };
  return {
    query,
    search: (value: string) => {
      setQuery(value);
      setLimit(30);
    },
    rows: rows.slice(0, limit),
    showMore: rows.length > limit ? () => setLimit(limit + 30) : null,
    disabled: busy || !permitted,
    choose,
  };
}

export function AddRoomSeat(props: AddSeatProps) {
  const gt = useGT();
  const adding = useAddSeat(props);
  return (
    <View className="gap-3">
      <TextInput
        className="rounded-xl bg-card-alt p-3 text-foreground"
        placeholder={gt`Search threads`}
        value={adding.query}
        onChangeText={adding.search}
      />
      {adding.rows.map((row) => (
        <Pressable
          accessibilityRole="button"
          key={JSON.stringify([row.environmentId, row.threadId])}
          disabled={adding.disabled}
          onPress={() => adding.choose(row)}
        >
          <AppText className="font-t3-medium text-foreground">{row.title}</AppText>
          <AppText className="text-foreground-muted">
            {row.project} · {row.machine}
          </AppText>
        </Pressable>
      ))}
      {!adding.rows.length ? <AppText>{gt`No matching threads`}</AppText> : null}
      {adding.showMore ? <Button label={gt`Show more`} onPress={adding.showMore} /> : null}
      <Button tone="secondary" label={gt`Cancel`} onPress={props.close} />
    </View>
  );
}
