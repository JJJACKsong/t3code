import { type TaskboardActiveStatus, type TaskboardTask } from "@t3tools/contracts/taskboard";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
export function resolveDefaultTaskboardEnvironmentId(input: {
  readonly sidebarScopeEnvironmentId: EnvironmentId | null;
  readonly localEnvironmentId: EnvironmentId | null;
  readonly primaryEnvironmentId: EnvironmentId | null;
  readonly connectedEnvironmentIds: ReadonlyArray<EnvironmentId>;
}): EnvironmentId | null {
  const connected = new Set(input.connectedEnvironmentIds);
  const pickIfAvailable = (candidate: EnvironmentId | null): EnvironmentId | null => {
    if (candidate === null) return null;
    if (connected.size === 0 || connected.has(candidate)) return candidate;
    return null;
  };
  return (
    pickIfAvailable(input.sidebarScopeEnvironmentId) ??
    pickIfAvailable(input.localEnvironmentId) ??
    pickIfAvailable(input.primaryEnvironmentId) ??
    input.connectedEnvironmentIds[0] ??
    null
  );
}

export function computeColumnReorder(input: {
  readonly tasks: ReadonlyArray<Pick<TaskboardTask, "id" | "status" | "sortOrder">>;
  readonly movingTaskId: number;
  readonly targetStatus: typeof TaskboardActiveStatus.Type;
  readonly beforeTaskId: number | null;
}): { readonly orderedIds: number[]; readonly changed: boolean } {
  const movingTask = input.tasks.find((task) => task.id === input.movingTaskId);
  const currentTargetOrdered = input.tasks
    .filter((task) => task.status === input.targetStatus)
    .toSorted((a, b) => a.sortOrder - b.sortOrder || a.id - b.id)
    .map((task) => task.id);

  const withoutMoved = currentTargetOrdered.filter((id) => id !== input.movingTaskId);
  const orderedIds = [...withoutMoved];
  const insertIndex =
    input.beforeTaskId === null ? -1 : orderedIds.findIndex((id) => id === input.beforeTaskId);
  if (insertIndex >= 0) {
    orderedIds.splice(insertIndex, 0, input.movingTaskId);
  } else {
    orderedIds.push(input.movingTaskId);
  }

  const sameStatus = movingTask?.status === input.targetStatus;
  const sameOrder =
    sameStatus &&
    currentTargetOrdered.length === orderedIds.length &&
    currentTargetOrdered.every((id, idx) => id === orderedIds[idx]);

  return { orderedIds, changed: !sameOrder };
}

/** The board as it will read once a move lands, so a dropped card stays where it was put. */
export function applyOptimisticColumnMove<
  T extends Pick<TaskboardTask, "id" | "status" | "sortOrder">,
>(
  tasks: ReadonlyArray<T>,
  move: {
    readonly taskId: number;
    readonly status: typeof TaskboardActiveStatus.Type;
    readonly orderedIds: ReadonlyArray<number>;
  },
): ReadonlyArray<T> {
  const orderById = new Map(move.orderedIds.map((id, index) => [id, index]));
  return tasks.map((task) => {
    const sortOrder = orderById.get(task.id);
    if (sortOrder === undefined) return task;
    return { ...task, sortOrder, status: task.id === move.taskId ? move.status : task.status };
  });
}

/** Where a card lands when it steps one place up or down among the cards shown in its column. */
export function resolveShiftBeforeTaskId(
  orderedIds: ReadonlyArray<number>,
  taskId: number,
  direction: -1 | 1,
): { readonly beforeTaskId: number | null } | null {
  const index = orderedIds.indexOf(taskId);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= orderedIds.length) return null;
  return {
    beforeTaskId: direction === -1 ? orderedIds[target]! : (orderedIds[target + 1] ?? null),
  };
}

/** In-progress tasks whose thread has stopped to ask the user for an answer or an approval. */
export function countTasksWaitingOnUser(
  tasks: ReadonlyArray<Pick<TaskboardTask, "status" | "currentThreadId">>,
  threads: Iterable<{
    readonly id: string;
    readonly hasPendingApprovals: boolean;
    readonly hasPendingUserInput: boolean;
    readonly pendingSubagentRequest?: unknown;
  }>,
): number {
  const claimed = new Set(
    tasks.flatMap((task) =>
      task.status === "doing" && task.currentThreadId.trim() ? [task.currentThreadId] : [],
    ),
  );
  if (claimed.size === 0) return 0;
  const waiting = new Set<string>();
  for (const thread of threads) {
    if (
      claimed.has(thread.id) &&
      (thread.hasPendingApprovals || thread.hasPendingUserInput || thread.pendingSubagentRequest)
    ) {
      waiting.add(thread.id);
    }
  }
  return tasks.filter((task) => task.status === "doing" && waiting.has(task.currentThreadId))
    .length;
}

export function orderTaskboardTargetThreads<
  T extends { readonly id: string; readonly updatedAt: string },
>(threads: readonly T[], claimedThreadId: string, recentThreadId?: string | null): T[] {
  return threads.toSorted(
    (a, b) =>
      Number(b.id === claimedThreadId) - Number(a.id === claimedThreadId) ||
      Number(b.id === recentThreadId) - Number(a.id === recentThreadId) ||
      b.updatedAt.localeCompare(a.updatedAt),
  );
}

export interface TaskboardDraftOverrides {
  readonly title?: string;
  readonly repo?: string;
  readonly nextStep?: string;
  readonly parkReason?: string;
  readonly description?: string;
  readonly closeSummary?: string;
  readonly closePrUrl?: string;
  readonly closeCommit?: string;
  readonly parkReasonInput?: string;
}

export interface ResolvedTaskboardDraftFields {
  readonly title: string;
  readonly repo: string;
  readonly nextStep: string;
  readonly parkReason: string;
  readonly description: string;
  readonly closeSummary: string;
  readonly closePrUrl: string;
  readonly closeCommit: string;
  readonly parkReasonInput: string;
}

export function resolveTaskDraftFields(
  task: Pick<
    TaskboardTask,
    | "title"
    | "repo"
    | "nextStep"
    | "parkReason"
    | "description"
    | "closeSummary"
    | "prUrl"
    | "closeCommit"
  >,
  overrides: TaskboardDraftOverrides,
): ResolvedTaskboardDraftFields {
  return {
    title: overrides.title ?? task.title,
    repo: overrides.repo ?? task.repo,
    nextStep: overrides.nextStep ?? task.nextStep,
    parkReason: overrides.parkReason ?? task.parkReason,
    description: overrides.description ?? task.description,
    closeSummary: overrides.closeSummary ?? task.closeSummary,
    closePrUrl: overrides.closePrUrl ?? task.prUrl,
    closeCommit: overrides.closeCommit ?? task.closeCommit,
    parkReasonInput: overrides.parkReasonInput ?? task.parkReason,
  };
}

export function updateTaskDraftOverride<K extends keyof TaskboardDraftOverrides>(
  overrides: TaskboardDraftOverrides,
  field: K,
  nextValue: string,
  serverValue: string,
  preserveMatchingOverride = false,
): TaskboardDraftOverrides {
  if (!preserveMatchingOverride && nextValue === serverValue) {
    if (!(field in overrides)) return overrides;
    const next = { ...overrides };
    delete next[field];
    return next;
  }
  return { ...overrides, [field]: nextValue };
}

export function clearTaskDraftOverrides(
  overrides: TaskboardDraftOverrides,
  fields: ReadonlyArray<keyof TaskboardDraftOverrides>,
): TaskboardDraftOverrides {
  let changed = false;
  const next = { ...overrides };
  for (const field of fields) {
    if (field in next) {
      delete next[field];
      changed = true;
    }
  }
  return changed ? next : overrides;
}

export function clearSubmittedTaskDraftOverrides(
  overrides: TaskboardDraftOverrides,
  submitted: Partial<Record<keyof TaskboardDraftOverrides, string>>,
): TaskboardDraftOverrides {
  let changed = false;
  const next = { ...overrides };
  for (const field of Object.keys(submitted) as Array<keyof TaskboardDraftOverrides>) {
    if (field in next && next[field] === submitted[field]) {
      delete next[field];
      changed = true;
    }
  }
  return changed ? next : overrides;
}

export function matchesTaskboardSearch(task: TaskboardTask, query: string) {
  const q = query.trim().toLowerCase();
  if (/^#\d+$/.test(q)) return Number(q.slice(1)) === task.id;
  return (
    String(task.id) === q ||
    [task.title, task.description, task.repo].some((field) => field.toLowerCase().includes(q))
  );
}
export function toggleMarkdownChecklistLine(markdown: string, lineIndex: number) {
  const lines = markdown.split("\n");
  const line = lines[lineIndex];
  if (line === undefined) return markdown;
  lines[lineIndex] = line.replace(
    /^(\s*- \[)([ xX])(\](?=\s|$))/,
    (_, prefix, mark, end) => prefix + (mark === " " ? "x" : " ") + end,
  );
  return lines.join("\n");
}
