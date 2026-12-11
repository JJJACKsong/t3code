import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { KanbanSquareIcon } from "lucide-react";
import { SidebarMenuButton, SidebarMenuItem, useSidebar } from "~/components/ui/sidebar";
import { Toggle } from "~/components/ui/toggle";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useActiveTaskboardCount, useDefaultTaskboardEnvironmentId } from "./taskboardAtoms";

export function SidebarTaskboardNavItem() {
  const navigate = useNavigate();
  const gt = useGT();
  const { isMobile, setOpenMobile } = useSidebar();
  const activeTaskboardEnvId = useDefaultTaskboardEnvironmentId();
  const activeTaskboardCount = useActiveTaskboardCount(activeTaskboardEnvId);

  if (!isMobile) return null;

  const label =
    activeTaskboardCount > 0
      ? gt("Taskboard ({count})", { count: activeTaskboardCount })
      : gt("Taskboard", { $context: "sidebar link to the taskboard" });

  const handleClick = () => {
    setOpenMobile(false);
    void navigate({ to: "/board" });
  };

  return (
    <SidebarMenuItem className="shrink-0">
      <Tooltip>
        <TooltipTrigger
          render={
            <SidebarMenuButton
              aria-label={label}
              onClick={handleClick}
              size="icon"
              className="relative overflow-visible @max-[13.75rem]/sidebar-footer:size-7"
            >
              <KanbanSquareIcon />
              {activeTaskboardCount > 0 ? (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-0.5 -right-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-primary px-1 text-3xs leading-none font-semibold text-primary-foreground tabular-nums ring-1 ring-sidebar"
                >
                  {activeTaskboardCount > 99 ? "99+" : activeTaskboardCount}
                </span>
              ) : null}
            </SidebarMenuButton>
          }
        />
        <TooltipPopup side="top">{label}</TooltipPopup>
      </Tooltip>
    </SidebarMenuItem>
  );
}

export function TitlebarTaskboardButton() {
  const navigate = useNavigate();
  const gt = useGT();
  const activeTaskboardEnvId = useDefaultTaskboardEnvironmentId();
  const activeTaskboardCount = useActiveTaskboardCount(activeTaskboardEnvId);

  const label =
    activeTaskboardCount > 0
      ? gt("Taskboard ({count})", { count: activeTaskboardCount })
      : gt("Taskboard", { $context: "sidebar link to the taskboard" });

  return (
    <Tooltip>
      <TooltipTrigger render={<span className="flex shrink-0" />}>
        <Toggle
          className="relative shrink-0 overflow-visible [-webkit-app-region:no-drag]"
          pressed={false}
          onPressedChange={() => {
            void navigate({ to: "/board" });
          }}
          aria-label={label}
          variant="ghost"
          size="sm"
        >
          <KanbanSquareIcon className="size-4" />
          {activeTaskboardCount > 0 ? (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute -top-0.5 -right-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-primary px-1 text-3xs leading-none font-semibold text-primary-foreground tabular-nums ring-1 ring-background"
            >
              {activeTaskboardCount > 99 ? "99+" : activeTaskboardCount}
            </span>
          ) : null}
        </Toggle>
      </TooltipTrigger>
      <TooltipPopup side="bottom">{label}</TooltipPopup>
    </Tooltip>
  );
}
