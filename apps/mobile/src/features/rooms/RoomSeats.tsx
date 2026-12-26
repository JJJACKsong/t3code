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
import { useState } from "react";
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

export function SeatIdentity({
  seat,
  hasAttachments,
}: {
  seat: ProjectRoomSeatView;
  hasAttachments?: boolean;
}) {
  const gt = useGT();
  const labels = useSavedEnvironmentLabels();
  const name = seat.name || seat.handle;
  const status =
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
        <AppText className="text-xs text-foreground-muted">
          {seat.projectTitle} ·{" "}
          {seat.environmentLabel || labels.get(seat.environmentId) || seat.environmentId}
        </AppText>
        <AppText className="text-sm text-foreground-secondary">{status}</AppText>
      </View>
    </View>
  );
}

export function AddRoomSeat({
  detail,
  host,
  close,
}: {
  detail: ProjectRoomSnapshot;
  host: EnvironmentId;
  close: () => void;
}) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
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
  return (
    <View className="gap-3">
      <TextInput
        className="rounded-xl bg-card-alt p-3 text-foreground"
        placeholder={gt`Search threads`}
        value={query}
        onChangeText={(value) => {
          setQuery(value);
          setLimit(30);
        }}
      />
      {rows.slice(0, limit).map((row) => (
        <Pressable
          accessibilityRole="button"
          key={JSON.stringify([row.environmentId, row.threadId])}
          disabled={busy || !permitted}
          onPress={() => {
            Keyboard.dismiss();
            void Dialog.prompt({
              title: gt`Add seat`,
              message: [
                row.project,
                row.machine,
                row.mode === "read_only"
                  ? gt`Read-only`
                  : row.mode === "local"
                    ? gt`Local`
                    : gt`Worktree`,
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
                  setBusy(false);
                  if (result._tag === "Success") close();
                  else {
                    const cause = squashAtomCommandFailure(result);
                    Dialog.alert(
                      gt`Action failed`,
                      cause instanceof Error ? cause.message : gt`Please try again.`,
                    );
                  }
                });
              },
            });
          }}
        >
          <AppText className="font-t3-medium text-foreground">{row.title}</AppText>
          <AppText className="text-foreground-muted">
            {row.project} · {row.machine}
          </AppText>
        </Pressable>
      ))}
      {!rows.length ? <AppText>{gt`No matching threads`}</AppText> : null}
      {rows.length > limit ? (
        <Button label={gt`Show more`} onPress={() => setLimit(limit + 30)} />
      ) : null}
      <Button tone="secondary" label={gt`Cancel`} onPress={close} />
    </View>
  );
}
