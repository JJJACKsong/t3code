import { useLocation, useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { KanbanSquareIcon } from "lucide-react";
import { SidebarHeaderIconButton } from "~/components/sidebar/SidebarThreadHeader";
import { useSidebar } from "~/components/ui/sidebar";
import { useDefaultTaskboardEnvironmentId, useTaskboardWaitingOnUserCount } from "./taskboardAtoms";

export function SidebarTaskboardHeaderButton() {
  const navigate = useNavigate();
  const isActive = useLocation({ select: (location) => location.pathname === "/board" });
  const gt = useGT();
  const { isMobile, setOpenMobile } = useSidebar();
  const activeTaskboardEnvId = useDefaultTaskboardEnvironmentId();
  const waitingCount = useTaskboardWaitingOnUserCount(activeTaskboardEnvId);

  const label =
    waitingCount === 0
      ? gt({ context: "sidebar link to the taskboard" })`Taskboard`
      : waitingCount === 1
        ? gt`Taskboard, 1 task is waiting for you`
        : gt`Taskboard, ${{ count: waitingCount }} tasks are waiting for you`;

  const handleClick = () => {
    if (isMobile) {
      setOpenMobile(false);
    }
    void navigate({ to: "/board" });
  };

  return (
    <SidebarHeaderIconButton
      label={label}
      isActive={isActive}
      onClick={handleClick}
      className="overflow-visible"
    >
      <KanbanSquareIcon className="size-4" />
      {waitingCount > 0 ? (
        <span
          aria-hidden="true"
          data-slot="taskboard-waiting-badge"
          className="pointer-events-none absolute -top-0.5 -right-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full border border-warning/60 bg-sidebar px-1 text-3xs leading-none font-semibold text-warning-foreground tabular-nums"
        >
          {waitingCount > 99 ? "99+" : waitingCount}
        </span>
      ) : null}
    </SidebarHeaderIconButton>
  );
}
