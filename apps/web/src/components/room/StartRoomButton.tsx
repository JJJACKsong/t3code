import type { ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { UsersIcon } from "lucide-react";
import { useState } from "react";

import { roomsEnvironment } from "../../state/rooms";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";

/** Asks for the room's title first, so one stray click never turns a thread into a room. */
export function StartRoomButton(props: {
  readonly threadRef: ScopedThreadRef;
  readonly threadTitle: string;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const createRoom = useAtomCommand(roomsEnvironment.createRoom, { reportFailure: true });
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [creating, setCreating] = useState(false);

  const create = async () => {
    if (creating || props.disabled) return;
    setCreating(true);
    const result = await createRoom({
      environmentId: props.threadRef.environmentId,
      input: {
        threadId: props.threadRef.threadId,
        title: title.trim() || props.threadTitle,
        wakePolicy: "bench_only",
      },
    });
    setCreating(false);
    if (result._tag === "Success") setOpen(false);
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setTitle(props.threadTitle);
        setOpen(next);
      }}
    >
      <PopoverTrigger
        render={
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={props.disabled}
            title={gt`Create a project room with this thread as the lead`}
            className="shrink-0"
          />
        }
      >
        <UsersIcon aria-hidden className="size-3.5" />
        <span className="text-xs">
          <T>Start room</T>
        </span>
      </PopoverTrigger>
      <PopoverPopup align="end" className="w-72">
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void create();
          }}
        >
          <PopoverTitle>
            <T>Start a room with this thread as the lead</T>
          </PopoverTitle>
          <div className="flex items-center gap-1.5">
            <Input
              autoFocus
              value={title}
              aria-label={gt`Room title`}
              onFocus={(event) => event.currentTarget.select()}
              onChange={(event) => setTitle(event.target.value)}
            />
            <Button type="submit" size="sm" disabled={creating}>
              <T context="create the room">Start</T>
            </Button>
          </div>
        </form>
      </PopoverPopup>
    </Popover>
  );
}
