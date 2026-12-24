import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  type SidebarProjectGroupingMode,
  DEFAULT_SIDEBAR_PROJECT_SORT_ORDER,
} from "@t3tools/contracts/settings";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useState,
  type PropsWithChildren,
} from "react";

import { Platform } from "react-native";
import type { ThreadListFilters } from "../../persistence/mobile-preferences";
import { saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import type { HomeProjectSortOrder } from "./homeThreadList";

export type ThreadOrigin = NonNullable<ThreadListFilters["origin"]>;

export { filterThreadOrigin } from "@t3tools/client-runtime/state/models";

export interface HomeListOptions {
  readonly origin: ThreadOrigin;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly selectedProjectKey: string | null;
  readonly projectSortOrder: HomeProjectSortOrder;
}

export interface ResolvedHomeListOptions extends HomeListOptions {
  readonly projectGroupingMode: SidebarProjectGroupingMode;
}

function defaultHomeListOptions(filters?: ThreadListFilters): HomeListOptions {
  return {
    origin: Platform.OS === "android" ? (filters?.origin ?? "user") : "all",
    selectedEnvironmentId: filters?.environmentId ?? null,
    selectedProjectKey: filters?.projectKey ?? null,
    projectSortOrder:
      DEFAULT_SIDEBAR_PROJECT_SORT_ORDER === "manual"
        ? "updated_at"
        : DEFAULT_SIDEBAR_PROJECT_SORT_ORDER,
  };
}

interface UpdateOptionsBehavior {
  readonly deferPersist?: boolean;
}

interface HomeListOptionsContextValue {
  readonly options: HomeListOptions;
  readonly updateOptions: (
    patch: Partial<HomeListOptions>,
    behavior?: UpdateOptionsBehavior,
  ) => void;
  readonly projectGroupingMode: SidebarProjectGroupingMode;
}

const HomeListOptionsContext = createContext<HomeListOptionsContextValue | null>(null);

const deferredPersistCancels = new WeakMap<object, () => void>();

function cancelDeferredScopePersist(key: object) {
  const cancel = deferredPersistCancels.get(key);
  if (!cancel) return;
  deferredPersistCancels.delete(key);
  cancel();
}

function scheduleDeferredScopePersist(key: object, run: () => void) {
  cancelDeferredScopePersist(key);
  let cancelled = false;
  let timerId: ReturnType<typeof setTimeout> | undefined;
  const scheduleFrame =
    typeof globalThis.requestAnimationFrame === "function"
      ? globalThis.requestAnimationFrame
      : (cb: () => void) => setTimeout(cb, 16) as unknown as number;
  const cancelFrame =
    typeof globalThis.cancelAnimationFrame === "function"
      ? globalThis.cancelAnimationFrame
      : (id: number) => clearTimeout(id as unknown as ReturnType<typeof setTimeout>);
  const frameId = scheduleFrame(() => {
    if (cancelled) return;
    timerId = setTimeout(() => {
      if (cancelled) return;
      deferredPersistCancels.delete(key);
      run();
    }, 0);
  });
  deferredPersistCancels.set(key, () => {
    cancelled = true;
    cancelFrame(frameId);
    if (timerId !== undefined) clearTimeout(timerId);
  });
}

export function HomeListOptionsProvider({
  children,
  projectGroupingMode,
  savedFilters,
}: PropsWithChildren<{
  readonly projectGroupingMode: SidebarProjectGroupingMode;
  readonly savedFilters?: ThreadListFilters | undefined;
}>) {
  const registry = useContext(RegistryContext);
  const [optionsAtom] = useState(() => Atom.make(defaultHomeListOptions(savedFilters)));
  const options = useAtomValue(optionsAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels pending frame-deferred preference persistence on unmount
  useEffect(() => () => cancelDeferredScopePersist(optionsAtom), [optionsAtom]);
  // Only the scope persists; the sort order is per session. Updates read the
  // registry, so several in one event each build on the last and save it.
  const updateOptions = (patch: Partial<HomeListOptions>, behavior?: UpdateOptionsBehavior) => {
    const current = registry.get(optionsAtom);
    const next = { ...current, ...patch };
    registry.set(optionsAtom, next);
    if (
      next.selectedEnvironmentId !== current.selectedEnvironmentId ||
      next.origin !== current.origin ||
      next.selectedProjectKey !== current.selectedProjectKey
    ) {
      const persist = (snapshot: HomeListOptions) => {
        void savePreferences({
          threadListFilters: {
            ...(Platform.OS === "android" ? { origin: snapshot.origin } : {}),
            environmentId: snapshot.selectedEnvironmentId,
            projectKey: snapshot.selectedProjectKey,
          },
        });
      };
      if (behavior?.deferPersist) {
        scheduleDeferredScopePersist(optionsAtom, () => persist(registry.get(optionsAtom)));
      } else {
        cancelDeferredScopePersist(optionsAtom);
        persist(next);
      }
    }
  };
  const value = { options, updateOptions, projectGroupingMode };
  return createElement(HomeListOptionsContext, { value }, children);
}

export function useHomeListOptions(availableEnvironmentIds: ReadonlySet<EnvironmentId>) {
  const shared = useContext(HomeListOptionsContext);
  const [localOptions, setLocalOptions] = useState<HomeListOptions>(defaultHomeListOptions);
  const options = shared?.options ?? localOptions;
  const updateOptions =
    shared?.updateOptions ??
    ((patch: Partial<HomeListOptions>, _behavior?: UpdateOptionsBehavior) =>
      setLocalOptions((current) => ({ ...current, ...patch })));
  const selectedEnvironmentId =
    options.selectedEnvironmentId !== null &&
    availableEnvironmentIds.has(options.selectedEnvironmentId)
      ? options.selectedEnvironmentId
      : null;
  const availableOptions =
    selectedEnvironmentId === options.selectedEnvironmentId
      ? options
      : { ...options, selectedEnvironmentId };
  const resolvedOptions: ResolvedHomeListOptions = {
    ...availableOptions,
    projectGroupingMode: shared?.projectGroupingMode ?? "repository",
  };

  const setSelectedEnvironmentId = (
    value: EnvironmentId | null,
    behavior?: UpdateOptionsBehavior,
  ) => {
    updateOptions({ selectedEnvironmentId: value }, behavior);
  };
  const setSelectedProjectKey = (value: string | null) => {
    updateOptions({ selectedProjectKey: value });
  };
  const setProjectSortOrder = (value: HomeProjectSortOrder) => {
    updateOptions({ projectSortOrder: value });
  };
  return {
    options: resolvedOptions,
    setOrigin: (origin: ThreadOrigin) => updateOptions({ origin }),
    setSelectedEnvironmentId,
    setSelectedProjectKey,
    setProjectSortOrder,
  } as const;
}
