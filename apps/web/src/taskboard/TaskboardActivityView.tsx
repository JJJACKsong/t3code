import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  formatLocalDayKey,
  groupTaskboardActivityByDay,
  summarizeActivityItem,
  type TaskboardActivityGroup,
} from "@t3tools/client-runtime/taskboard";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { TaskboardActivityItem } from "@t3tools/contracts/taskboard";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { T, useGT, useMessages } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { useContext, useState } from "react";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { cn } from "~/lib/utils";
import { taskboardEnvironment } from "./taskboardAtoms";
import { EventNodeIcon, eventNodeTone } from "./taskboardTimelineVisuals";

const PAGE_SIZE = 50;

function formatActivityTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatDayHeading(dayKey: string, gt: ReturnType<typeof useGT>): string {
  const today = formatLocalDayKey(new Date().toISOString());
  const yesterday = formatLocalDayKey(new Date(Date.now() - 86_400_000).toISOString());
  if (dayKey === today) return gt`Today`;
  if (dayKey === yesterday) return gt`Yesterday`;
  return dayKey;
}

function ActivityGroupRow({
  group,
  onOpenTask,
}: {
  readonly group: TaskboardActivityGroup;
  readonly onOpenTask: (taskId: number) => void;
}) {
  const m = useMessages();
  const [expanded, setExpanded] = useState(false);
  const extraCount = group.items.length - 1;

  return (
    <li className="flex flex-col border-b border-border/50 last:border-b-0">
      <div className="flex items-start gap-1.5 py-1.5 sm:items-center sm:gap-2">
        <button
          type="button"
          onClick={() => onOpenTask(group.taskId)}
          className="flex min-h-8 min-w-0 flex-1 cursor-pointer items-start gap-2 rounded-md px-2 py-1 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:items-center sm:gap-2.5"
        >
          <span className="mt-0.5 w-11 shrink-0 font-mono text-2xs text-muted-foreground tabular-nums sm:mt-0">
            {formatActivityTime(group.latestAt)}
          </span>
          <span
            aria-hidden
            className={cn(
              "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border sm:mt-0",
              eventNodeTone(group.kind, group.signal),
            )}
          >
            <EventNodeIcon kind={group.kind} signal={group.signal} className="size-2.5" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:items-center sm:gap-2.5">
            <span className="min-w-0 flex-1 truncate text-xs text-foreground">{group.summary}</span>
            <span className="min-w-0 truncate text-2xs text-muted-foreground sm:max-w-44 sm:shrink-0">
              #{group.taskId} {group.taskTitle}
            </span>
          </span>
        </button>

        {extraCount > 0 ? (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex min-h-7 shrink-0 cursor-pointer items-center gap-0.5 rounded-md px-2 text-2xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            {expanded ? (
              <ChevronDownIcon aria-hidden className="size-3" />
            ) : (
              <ChevronRightIcon aria-hidden className="size-3" />
            )}
            <span className="tabular-nums">+{extraCount}</span>
          </button>
        ) : null}
      </div>

      {expanded && extraCount > 0 ? (
        <ul className="mb-1.5 ml-6 flex flex-col gap-1 border-l border-border/60 pl-3 sm:ml-18">
          {group.items.slice(1).map((item) => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => onOpenTask(item.taskId)}
                className="flex min-h-7 w-full cursor-pointer items-center gap-2 rounded px-1.5 py-0.5 text-left text-2xs text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <span className="w-10 shrink-0 font-mono tabular-nums">
                  {formatActivityTime(item.createdAt)}
                </span>
                <span className="min-w-0 flex-1 truncate">{summarizeActivityItem(item, m)}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

export function TaskboardActivityView({
  environmentId,
  targetEnvironmentId,
  onOpenTask,
}: {
  readonly environmentId: EnvironmentId;
  readonly targetEnvironmentId?: EnvironmentId | undefined;
  readonly onOpenTask: (taskId: number) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const registry = useContext(RegistryContext);
  const firstPageResult = useAtomValue(
    taskboardEnvironment.activity({
      environmentId,
      input: {
        limit: PAGE_SIZE,
        highlightsOnly: true,
        ...(targetEnvironmentId ? { targetEnvironmentId } : {}),
      },
    }),
  );
  const [extraItems, setExtraItems] = useState<ReadonlyArray<TaskboardActivityItem>>([]);
  const [cursorOverride, setCursorOverride] = useState<{
    readonly nextBeforeId: number | null;
    readonly hasMore: boolean;
  } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const firstPage = AsyncResult.getOrElse(firstPageResult, () => null);
  const firstPageFailure = AsyncResult.isFailure(firstPageResult) ? firstPageResult.cause : null;
  const isInitialLoading =
    AsyncResult.isInitial(firstPageResult) ||
    (firstPage === null && firstPageFailure === null && AsyncResult.isWaiting(firstPageResult));

  const seenIds = new Set<number>();
  const combinedItems: TaskboardActivityItem[] = [];
  for (const item of [...(firstPage?.items ?? []), ...extraItems]) {
    if (seenIds.has(item.id)) continue;
    seenIds.add(item.id);
    combinedItems.push(item);
  }

  const nextBeforeId = cursorOverride?.nextBeforeId ?? firstPage?.nextBeforeId ?? null;
  const hasMore = cursorOverride?.hasMore ?? firstPage?.hasMore ?? false;
  const sections = groupTaskboardActivityByDay(combinedItems, {
    highlightsOnly: true,
    translate: m,
  });

  const handleLoadMore = async () => {
    if (loadingMore || nextBeforeId === null) return;
    setLoadingMore(true);
    const result = await registry.get(
      taskboardEnvironment.activity({
        environmentId,
        input: {
          limit: PAGE_SIZE,
          beforeId: nextBeforeId,
          highlightsOnly: true,
          ...(targetEnvironmentId ? { targetEnvironmentId } : {}),
        },
      }),
    );
    setLoadingMore(false);
    if (result._tag === "Success") {
      setExtraItems((prev) => [...prev, ...result.value.items]);
      setCursorOverride({
        nextBeforeId: result.value.nextBeforeId,
        hasMore: result.value.hasMore,
      });
    }
  };

  if (isInitialLoading) {
    return (
      <div className="flex flex-1 items-center justify-center py-12 text-muted-foreground">
        <Spinner className="size-5" />
      </div>
    );
  }

  if (firstPageFailure !== null && firstPage === null) {
    const failureText = String(firstPageFailure);
    const isUnsupported =
      failureText.includes("unsupported_remote_operation") ||
      failureText.includes("not found") ||
      failureText.includes("unknown method") ||
      failureText.includes("taskboard.activity");
    return (
      <div
        data-testid="taskboard-activity-error"
        className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground"
      >
        <p>
          {isUnsupported ? (
            <T>
              This environment does not support the activity timeline yet. Upgrade it to view
              milestones.
            </T>
          ) : (
            <T>Could not load timeline milestones.</T>
          )}
        </p>
        {!isUnsupported ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              registry.refresh(
                taskboardEnvironment.activity({
                  environmentId,
                  input: {
                    limit: PAGE_SIZE,
                    highlightsOnly: true,
                    ...(targetEnvironmentId ? { targetEnvironmentId } : {}),
                  },
                }),
              )
            }
          >
            <T>Retry</T>
          </Button>
        ) : null}
      </div>
    );
  }

  if (sections.length === 0) {
    return (
      <div
        data-testid="taskboard-activity-empty"
        className="flex flex-1 items-center justify-center p-6 text-center text-sm text-muted-foreground"
      >
        <T>
          No milestones yet (created, done, shipped, parked, reopened, issues, and decisions appear
          here)
        </T>
      </div>
    );
  }

  return (
    <div
      data-testid="taskboard-activity-view"
      className="scrollbar-gutter-both flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-6 py-4 sm:px-8"
    >
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-5">
        {sections.map((section) => (
          <section key={section.dayKey} className="flex flex-col gap-1.5">
            <h2 className="sticky top-0 z-10 bg-background/95 py-1 text-xs font-semibold text-muted-foreground backdrop-blur">
              {formatDayHeading(section.dayKey, gt)}
            </h2>
            <ul className="overflow-hidden rounded-lg border border-border bg-card px-1.5">
              {section.groups.map((group) => (
                <ActivityGroupRow key={group.key} group={group} onOpenTask={onOpenTask} />
              ))}
            </ul>
          </section>
        ))}

        {hasMore && nextBeforeId !== null ? (
          <div className="flex justify-center pb-4">
            <Button
              size="sm"
              variant="outline"
              disabled={loadingMore}
              onClick={() => void handleLoadMore()}
            >
              {loadingMore ? <T>Loading…</T> : <T>Load earlier</T>}
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
