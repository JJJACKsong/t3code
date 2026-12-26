import { formatConjunctionList } from "@t3tools/client-runtime/list-format";
import type { HomeRequestKind } from "@t3tools/client-runtime/home-overview";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { textDirection } from "@t3tools/shared/textDirection";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useLocale, useMessages } from "gt-react";
import { WifiOffIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import type { SidebarAttentionRow } from "./sidebarAttention.logic";

const ROW_CLASS_NAME =
  "flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-left outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

/** Attention rows have ids of their own: an open project folder can list the same thread again. */
export function sidebarAttentionRowId(threadKey: string) {
  return `attention:${threadKey}`;
}

export function attentionRequestLabel(
  gt: ReturnType<typeof useGT>,
  request: HomeRequestKind | null,
): string {
  switch (request) {
    case "approval":
      return gt({ context: "sidebar row, a thread waits for the user" })`Needs approval`;
    case "input":
      return gt({ context: "sidebar row, a thread waits for the user" })`Needs an answer`;
    case "plan":
      return gt({ context: "sidebar row, a thread waits for the user" })`Confirm plan`;
    case "request":
      return gt({ context: "sidebar row, a thread waits for the user" })`Guest request`;
    case "action":
    case null:
      return gt({ context: "sidebar row, a thread waits for the user" })`Needs you`;
  }
}

export function SidebarAttentionDot(props: Pick<SidebarAttentionRow, "group" | "failed">) {
  return (
    <span aria-hidden className="flex size-4 shrink-0 items-center justify-center">
      <span
        className={cn(
          "size-2 rounded-full",
          props.failed
            ? "bg-destructive"
            : props.group === "waiting"
              ? "bg-warning"
              : props.group === "running"
                ? "bg-primary"
                : "bg-success",
        )}
      />
    </span>
  );
}

/** A room member on a machine this client has no threads from. It opens the room's chat. */
export function SidebarAttentionSeatRow(props: {
  readonly row: SidebarAttentionRow;
  readonly onOpen: (threadRef: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const { row, onOpen } = props;
  const { roomChat, roomTitle } = row;
  if (roomChat === null || roomTitle === null) return null;
  return (
    <li className="list-none">
      <button
        type="button"
        data-sidebar-row={sidebarAttentionRowId(row.key)}
        data-testid="sidebar-attention-seat"
        onClick={() => onOpen(roomChat)}
        className={cn(ROW_CLASS_NAME, "h-9")}
      >
        <SidebarAttentionDot group={row.group} failed={row.failed} />
        <span
          dir={textDirection(roomTitle)}
          className="min-w-0 flex-1 truncate text-sm font-medium text-sidebar-foreground"
        >
          {roomTitle}
        </span>
        <span className="shrink-0 text-xs text-warning-foreground">
          {attentionRequestLabel(gt, row.request)}
        </span>
      </button>
    </li>
  );
}

/** A dropped machine cannot report what it waits for, so an empty list must not read as all clear. */
export function SidebarUnreachableRow(props: { readonly labels: readonly string[] }) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const navigate = useNavigate();
  const machines = formatConjunctionList(props.labels, locale, messages);
  return (
    <li className="list-none">
      <button
        type="button"
        data-sidebar-row="attention:unreachable"
        data-testid="sidebar-attention-unreachable"
        onClick={() => void navigate({ to: "/settings/connections" })}
        className={cn(ROW_CLASS_NAME, "py-1.5 text-xs text-sidebar-muted-foreground")}
      >
        <WifiOffIcon aria-hidden className="size-4 shrink-0" />
        <span className="min-w-0 flex-1">
          {gt`Can't reach ${{ machines }}. Something there may be waiting for you.`}
        </span>
      </button>
    </li>
  );
}
