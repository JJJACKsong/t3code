import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  createMachineMonitorAtom,
  idleMachines,
  machineCopy as copy,
} from "@t3tools/client-runtime/machine-monitor";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { useMessages } from "gt-react";
import { useContext, useSyncExternalStore } from "react";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import {
  SIDEBAR_ENVIRONMENT_SCOPE_STORAGE_KEY,
  SIDEBAR_ENVIRONMENT_SCOPE_DEFAULT,
} from "~/components/sidebar/sidebarFilters.logic";
import { Button } from "~/components/ui/button";
import { SidebarInset } from "~/components/ui/sidebar";
import { environmentCatalog } from "~/connection/catalog";
import { connectionAtomRuntime } from "~/connection/runtime";
import { isElectron } from "~/env";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import {
  getLocalStorageItem,
  setLocalStorageItem,
  writeLocalStorageValue,
} from "~/hooks/useLocalStorage";
import { readVisibleThreadShells, useProjects } from "~/state/entities";
import { environmentPresentations } from "~/state/presentation";
import { MachineCard } from "./MachineCard";

const key = "t3.machines.last.v1";
const machines = createMachineMonitorAtom(
  connectionAtomRuntime,
  environmentPresentations.presentationsAtom,
  environmentCatalog.catalogValueAtom,
  {
    read: async () => getLocalStorageItem(key, Schema.String),
    save: async (data) => {
      setLocalStorageItem(key, data, Schema.String);
    },
  },
);
const subscribe = (listener: () => void) => {
  document.addEventListener("visibilitychange", listener);
  return () => document.removeEventListener("visibilitychange", listener);
};
export function MachinesPage() {
  const visible = useSyncExternalStore(subscribe, () => !document.hidden);
  const rows = useAtomValue(visible ? machines : idleMachines);
  const registry = useContext(RegistryContext);
  const navigate = useNavigate();
  const projects = useProjects();
  const create = useNewThreadHandler();
  const m = useMessages();
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      <WorkspacePageHeader electron={isElectron} reserveNativeControls>
        <h1 className="flex-1 text-sm font-medium">{m(copy.title)}</h1>
        <div className="[-webkit-app-region:no-drag]">
          <Button size="sm" variant="ghost" onClick={() => registry.refresh(machines)}>
            {m(copy.refresh)}
          </Button>
        </div>
      </WorkspacePageHeader>
      <main className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both px-4 py-5">
        <div className="mx-auto max-w-5xl space-y-3">
          {rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">{m(copy.empty)}</p>
          ) : null}
          {rows.map((row) => {
            const project = projects.find(
              (p) => p.environmentId === row.id && p.archivedAt == null,
            );
            const direct = row.direct?.connected;
            return (
              <MachineCard key={row.id} row={row}>
                {direct ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      writeLocalStorageValue(
                        SIDEBAR_ENVIRONMENT_SCOPE_STORAGE_KEY,
                        row.id,
                        SIDEBAR_ENVIRONMENT_SCOPE_DEFAULT,
                        Schema.String,
                      );
                      const thread = readVisibleThreadShells().find(
                        (t) => t.environmentId === row.id,
                      );
                      if (thread)
                        void navigate({
                          to: "/$environmentId/$threadId",
                          params: { environmentId: row.id, threadId: thread.id },
                        });
                      else if (project) void create(scopeProjectRef(row.id, project.id));
                      else void navigate({ to: "/board", search: { env: row.id } });
                    }}
                  >
                    {m(copy.open)}
                  </Button>
                ) : null}
                {direct || row.status === "online" ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      void navigate({
                        to: "/board",
                        search: {
                          env: row.id,
                          ...(!direct && row.source ? { via: row.source.id } : {}),
                        },
                      })
                    }
                  >
                    {m(copy.board)}
                  </Button>
                ) : null}
                {direct && project ? (
                  <Button
                    size="sm"
                    onClick={() => void create(scopeProjectRef(row.id, project.id))}
                  >
                    {m(copy.create)}
                  </Button>
                ) : null}
              </MachineCard>
            );
          })}
        </div>
      </main>
    </SidebarInset>
  );
}
