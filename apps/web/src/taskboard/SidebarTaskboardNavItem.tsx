import { useLocation, useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { KanbanSquareIcon } from "lucide-react";
import { SidebarHeaderIconButton } from "~/components/sidebar/SidebarThreadHeader";
import { useSidebar } from "~/components/ui/sidebar";
import { useActiveTaskboardCount, useDefaultTaskboardEnvironmentId } from "./taskboardAtoms";

export function SidebarTaskboardHeaderButton() {
  const navigate = useNavigate();
  const isActive = useLocation({ select: (location) => location.pathname === "/board" });
  const gt = useGT();
  const { isMobile, setOpenMobile } = useSidebar();
  const activeTaskboardEnvId = useDefaultTaskboardEnvironmentId();
  const activeTaskboardCount = useActiveTaskboardCount(activeTaskboardEnvId);

  const label =
    activeTaskboardCount > 0
      ? gt("Taskboard ({count})", { count: activeTaskboardCount })
      : gt("Taskboard", { $context: "sidebar link to the taskboard" });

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
      {activeTaskboardCount > 0 ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -top-0.5 -right-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-primary px-1 text-3xs leading-none font-semibold text-primary-foreground tabular-nums ring-1 ring-sidebar"
        >
          {activeTaskboardCount > 99 ? "99+" : activeTaskboardCount}
        </span>
      ) : null}
    </SidebarHeaderIconButton>
  );
}
