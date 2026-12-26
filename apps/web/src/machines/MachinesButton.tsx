import { useLocation, useNavigate } from "@tanstack/react-router";
import { machineCopy } from "@t3tools/client-runtime/machine-monitor";
import { useMessages } from "gt-react";
import { ActivityIcon } from "lucide-react";
import { SidebarHeaderIconButton } from "~/components/sidebar/SidebarThreadHeader";
import { useSidebar } from "~/components/ui/sidebar";

export function MachinesButton() {
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebar();
  const active = useLocation({ select: (l) => l.pathname === "/machines" });
  const m = useMessages();
  return (
    <SidebarHeaderIconButton
      label={m(machineCopy.title)}
      isActive={active}
      onClick={() => {
        if (isMobile) setOpenMobile(false);
        void navigate({ to: "/machines" });
      }}
    >
      <ActivityIcon className="size-4" />
    </SidebarHeaderIconButton>
  );
}
