import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import { GlobeIcon } from "lucide-react";
import { useEffect, useRef } from "react";

import { cn } from "~/lib/utils";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  resolveSidebarEnvironmentMenuValue,
  SIDEBAR_ENVIRONMENT_SCOPE_ALL,
  sidebarEnvironmentScopeValueFor,
  type SidebarEnvironmentOption,
  type SidebarEnvironmentScope,
} from "./sidebarFilters.logic";

export function SidebarEnvironmentBar({
  scope,
  options,
  waitingEnvironmentIds,
  localEnvironmentId,
  primaryEnvironmentId,
  onScopeChange,
}: {
  readonly scope: SidebarEnvironmentScope;
  readonly options: ReadonlyArray<SidebarEnvironmentOption>;
  /** Machines where something waits on the user. */
  readonly waitingEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly localEnvironmentId: EnvironmentId | null;
  readonly primaryEnvironmentId: EnvironmentId | null;
  readonly onScopeChange: (storedValue: string) => void;
}) {
  const gt = useGT();
  const buttonRefs = useRef(new Map<string, HTMLButtonElement>());
  const activeValue = resolveSidebarEnvironmentMenuValue(scope);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the newly active environment pill into horizontal view
  useEffect(() => {
    if (options.length < 2) return;
    const activeButton = buttonRefs.current.get(activeValue);
    if (activeButton && typeof activeButton.scrollIntoView === "function") {
      activeButton.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [activeValue, options.length]);

  if (options.length < 2) {
    return null;
  }

  const handleSelect = (value: string) => {
    if (value === activeValue) return;
    onScopeChange(sidebarEnvironmentScopeValueFor(value, localEnvironmentId, primaryEnvironmentId));
  };

  const setButtonRef = (key: string) => (node: HTMLButtonElement | null) => {
    if (node) buttonRefs.current.set(key, node);
    else buttonRefs.current.delete(key);
  };

  return (
    <div className="mt-1.5 w-full min-w-0">
      <div
        role="group"
        aria-label={gt`Workspace environments`}
        data-testid="sidebar-environment-bar"
        className="flex w-full min-w-0 items-center gap-1 overflow-x-auto overscroll-x-contain py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <button
          ref={setButtonRef(SIDEBAR_ENVIRONMENT_SCOPE_ALL)}
          type="button"
          aria-pressed={activeValue === SIDEBAR_ENVIRONMENT_SCOPE_ALL}
          onClick={() => handleSelect(SIDEBAR_ENVIRONMENT_SCOPE_ALL)}
          className={cn(
            "inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-full px-2 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            activeValue === SIDEBAR_ENVIRONMENT_SCOPE_ALL
              ? "bg-sidebar-row-active text-sidebar-foreground ring-1 ring-sidebar-border/80 ring-inset"
              : "bg-sidebar-control-surface/65 text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
          )}
        >
          <GlobeIcon aria-hidden className="size-3 shrink-0" />
          <span>{gt({ context: "sidebar environment filter" })`All`}</span>
        </button>
        {options.map((option) => {
          const isSelected = activeValue === option.environmentId;
          return (
            <Tooltip key={option.environmentId}>
              <TooltipTrigger
                render={
                  <button
                    ref={setButtonRef(option.environmentId)}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => handleSelect(option.environmentId)}
                    className={cn(
                      "inline-flex h-6 max-w-36 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-full px-2 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                      isSelected
                        ? "bg-sidebar-row-active text-sidebar-foreground ring-1 ring-sidebar-border/80 ring-inset"
                        : "bg-sidebar-control-surface/65 text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
                    )}
                  />
                }
              >
                <EnvironmentMachineIcon
                  aria-hidden
                  kind={option.machineKind}
                  className="size-3 shrink-0"
                />
                <span className="min-w-0 truncate">{option.label}</span>
                {/* The list below shows what waits on the machines it covers. */}
                {scope.environmentId !== null &&
                !isSelected &&
                waitingEnvironmentIds.has(option.environmentId) ? (
                  <span
                    role="img"
                    aria-label={gt({ context: "sidebar section" })`Waiting on you`}
                    data-testid="sidebar-environment-waiting"
                    className="size-1.5 shrink-0 rounded-full bg-warning"
                  />
                ) : null}
                {option.isConnected ? null : (
                  <span
                    aria-label={gt`Offline`}
                    className="size-1.5 shrink-0 rounded-full bg-sidebar-muted-foreground/50"
                  />
                )}
              </TooltipTrigger>
              <TooltipPopup side="bottom">{option.label}</TooltipPopup>
            </Tooltip>
          );
        })}
      </div>
    </div>
  );
}
