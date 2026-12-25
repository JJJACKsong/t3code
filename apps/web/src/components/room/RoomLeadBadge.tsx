import { T } from "gt-react";

import { cn } from "~/lib/utils";

/** Shared lead-role badge rendered with theme tokens across group chat, header, composer, and right panel. */
export function RoomLeadBadge(props: { readonly className?: string | undefined }) {
  return (
    <span
      data-testid="room-lead-badge"
      className={cn(
        "inline-flex shrink-0 items-center rounded border border-primary/25 bg-primary/12 px-1.5 py-px text-3xs font-semibold leading-tight text-primary",
        props.className,
      )}
    >
      <T>Lead</T>
    </span>
  );
}
