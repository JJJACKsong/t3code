import { useAtomValue } from "@effect/atom-react";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { EmptyState } from "../../components/ui/EmptyState";
import { FloatingActionButton } from "../../components/ui/FloatingActionButton";
import { relayEnvironmentDiscovery } from "../../state/relay";
import { deriveHomeEmptyState } from "./home-empty-state";
import type { HomeView } from "./homeGroupFirstList";
import type { HomeListSource } from "./useHomeListSource";
import { useAndroidPhone } from "../layout/useAndroidPhone";
import type { HomeThreadData } from "./useHomeThreadData";

/** Shown while no machine has a thread, room or project to list. */
export function HomeCatalogEmpty(props: {
  readonly list: HomeListSource;
  /** Offers the way out as Android's large button. */
  readonly prominentAction?: boolean;
}) {
  const gt = useGT();
  const phone = useAndroidPhone();
  const m = useMessages();
  const { list } = props;
  const discovering = useAtomValue(
    relayEnvironmentDiscovery.stateValueAtom,
    (state) => !list.catalogState.hasConnections && state.refreshing,
  );
  const emptyState = deriveHomeEmptyState(
    discovering ? { ...list.catalogState, isLoadingConnections: true } : list.catalogState,
    list.projects.length,
    m,
  );
  const unknown = phone && !emptyState.loading && !list.catalogState.hasConnections;
  const addLabel = phone ? gt`Add machine` : gt`Add environment`;
  return (
    <>
      <EmptyState
        title={unknown ? gt`No machine yet` : emptyState.title}
        detail={unknown ? gt`Connect one to see its work here.` : emptyState.detail}
        actionLabel={emptyState.showsAddEnvironment ? addLabel : undefined}
        onAction={emptyState.showsAddEnvironment ? list.addConnection : undefined}
        action={
          props.prominentAction && emptyState.showsAddEnvironment ? (
            <FloatingActionButton label={addLabel} icon="plus" onPress={list.addConnection} />
          ) : undefined
        }
        variant="plain"
      />
      {emptyState.loading ? (
        <View className="mt-4 items-center">
          <AppActivityIndicator colorClassName="accent-icon-muted" />
        </View>
      ) : null}
    </>
  );
}

/** Shown where a search or filter leaves the list without rows. */
export function HomeListEmpty(props: {
  readonly list: HomeListSource;
  readonly data: HomeThreadData;
  readonly view: HomeView;
  readonly variant?: "plain" | undefined;
}) {
  const gt = useGT();
  const phone = useAndroidPhone();
  const { data, list, variant, view } = props;
  const { activeProjectScope, threadSearch } = data;
  const query = list.searchQuery;
  if (query.trim().length > 0) {
    return threadSearch.isPending ? (
      <EmptyState
        variant={variant}
        title={gt`Searching thread messages…`}
        detail={gt`Looking for "${{ query }}" in messages.`}
      />
    ) : threadSearch.failed ? (
      <EmptyState
        variant={variant}
        title={gt`Search failed`}
        detail={gt`Couldn't search messages for "${{ query }}". Change the search to try again.`}
      />
    ) : (
      <EmptyState
        variant={variant}
        title={gt`No results`}
        detail={
          view === "workspaces"
            ? gt`No workspaces matching "${{ query }}".`
            : gt`No threads matching "${{ query }}".`
        }
      />
    );
  }
  const environment =
    list.selectedEnvironmentId === null
      ? null
      : (data.environmentLabelsById.get(list.selectedEnvironmentId) ?? "this environment");
  return view === "workspaces" ? (
    <EmptyState
      variant={variant}
      title={gt`No workspaces yet`}
      detail={gt`Projects you open in T3 Code show up here.`}
    />
  ) : activeProjectScope !== null ? (
    <EmptyState
      variant={variant}
      title={gt`No threads in ${{ name: activeProjectScope.title }}`}
      detail={gt`Choose another project or create a new task.`}
    />
  ) : environment ? (
    <EmptyState
      variant={variant}
      title={gt`No threads in ${{ name: environment }}`}
      detail={
        phone
          ? gt`Choose another machine or create a new task.`
          : gt`Choose another environment or create a new task.`
      }
    />
  ) : (
    <EmptyState
      variant={variant}
      title={gt`No threads yet`}
      detail={gt`Create a task to start a new coding session.`}
    />
  );
}
