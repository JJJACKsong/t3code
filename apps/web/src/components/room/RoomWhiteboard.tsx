import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProjectRoomSnapshot } from "@t3tools/contracts/room";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { T, useGT } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { useState } from "react";

import { roomsEnvironment } from "../../state/rooms";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";

/** The room's shared notes: one preview line until opened, so it costs the chat no height. */
export function RoomWhiteboard(props: {
  readonly environmentId: EnvironmentId;
  readonly room: Pick<ProjectRoomSnapshot["room"], "id" | "whiteboard" | "whiteboardVersion">;
  readonly canOperate: boolean;
}) {
  const { environmentId, room, canOperate } = props;
  const gt = useGT();
  const updateRoom = useAtomCommand(roomsEnvironment.updateRoom, { reportFailure: false });
  // The draft and its base version are frozen while open, so a member's later write
  // surfaces as a save conflict instead of silently replacing what the user typed over.
  const [edit, setEdit] = useState<{
    readonly roomId: string;
    readonly draft: string;
    readonly baseVersion: number | undefined;
  } | null>(null);
  const [saving, setSaving] = useState(false);

  const activeEdit = edit?.roomId === room.id ? edit : null;
  const preview = room.whiteboard.trim().split("\n")[0] ?? "";
  const openWith = (draft: string, baseVersion: number | undefined) =>
    setEdit({ roomId: room.id, draft, baseVersion });

  const handleSave = () => {
    if (activeEdit === null) return;
    setSaving(true);
    const frozen = activeEdit;
    void updateRoom({
      environmentId,
      input: {
        roomId: room.id,
        whiteboard: frozen.draft,
        ...(frozen.baseVersion !== undefined
          ? { expectedWhiteboardVersion: frozen.baseVersion }
          : {}),
      },
    }).then((result) => {
      setSaving(false);
      if (result._tag === "Success") {
        setEdit((current) => (current?.roomId === frozen.roomId ? null : current));
        return;
      }
      const failure = squashAtomCommandFailure(result);
      const message = failure instanceof Error ? failure.message : String(failure ?? "");
      const isConflict = /conflict|version|白板已被|版本/i.test(message);
      toastManager.add({
        type: "error",
        title: isConflict ? gt`Whiteboard was updated elsewhere` : gt`Failed to save whiteboard`,
        description: isConflict
          ? gt`Reload the latest whiteboard before saving again. Your draft is preserved.`
          : message || undefined,
      });
    });
  };

  return (
    <div data-testid="room-whiteboard" className="flex flex-col gap-1.5">
      <button
        type="button"
        aria-expanded={activeEdit !== null}
        onClick={() =>
          activeEdit === null ? openWith(room.whiteboard, room.whiteboardVersion) : setEdit(null)
        }
        className="flex min-w-0 cursor-pointer items-center gap-1 rounded-sm px-1 text-left text-3xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        {activeEdit !== null ? (
          <ChevronDownIcon aria-hidden className="size-3 shrink-0" />
        ) : (
          <ChevronRightIcon aria-hidden className="size-3 shrink-0" />
        )}
        <span className="shrink-0 font-medium">
          <T>Whiteboard</T>
        </span>
        {activeEdit === null ? (
          <span className="min-w-0 flex-1 truncate">
            {preview.length > 0 ? preview : gt`No whiteboard notes yet`}
          </span>
        ) : null}
      </button>
      {activeEdit !== null ? (
        <div className="flex flex-col gap-1.5 px-1">
          <Textarea
            value={activeEdit.draft}
            onChange={(event) => openWith(event.target.value, activeEdit.baseVersion)}
            rows={5}
            readOnly={!canOperate}
            aria-label={gt`Whiteboard`}
            placeholder={gt`Shared room goals, decisions, and handoff guidelines`}
          />
          {canOperate ? (
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="text-3xs text-muted-foreground tabular-nums">
                {activeEdit.draft.length}/8000
              </span>
              <div className="flex justify-end gap-1">
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => openWith(room.whiteboard, room.whiteboardVersion)}
                >
                  <T>Reload latest</T>
                </Button>
                <Button type="button" size="xs" disabled={saving} onClick={handleSave}>
                  <T>Save whiteboard</T>
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
