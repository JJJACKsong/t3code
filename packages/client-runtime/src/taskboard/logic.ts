import type { TaskboardLinkedTask, TaskboardTask } from "@t3tools/contracts";

/**
 * Finds all taskboard items bound to a given thread, ordered by priority:
 * 1) Active (non-done) tasks where `currentThreadId === threadId` (doing first, then most recently updated).
 * 2) Closed (`done`) tasks where `closedThreadId === threadId` (most recently closed first).
 */
export function matchTasksForThread<T extends TaskboardTask>(
  tasks: ReadonlyArray<T>,
  threadId: string,
): T[] {
  const needle = threadId.trim();
  if (!needle) return [];

  const activeMatches = tasks
    .filter((task) => task.status !== "done" && task.currentThreadId.trim() === needle)
    .sort((a, b) => {
      const aDoing = a.status === "doing" ? 0 : 1;
      const bDoing = b.status === "doing" ? 0 : 1;
      if (aDoing !== bDoing) return aDoing - bDoing;
      return b.updatedAt.localeCompare(a.updatedAt) || b.id - a.id;
    });

  const closedMatches = tasks
    .filter((task) => task.status === "done" && task.closedThreadId.trim() === needle)
    .sort(
      (a, b) => (b.closedAt ?? b.updatedAt).localeCompare(a.closedAt ?? a.updatedAt) || b.id - a.id,
    );

  return [...activeMatches, ...closedMatches];
}

/** Finds the primary taskboard item bound to a given thread. */
export function matchTaskForThread<T extends TaskboardTask>(
  tasks: ReadonlyArray<T>,
  threadId: string,
): T | null {
  return matchTasksForThread(tasks, threadId)[0] ?? null;
}

/**
 * Formats linked-task summary lines for agent relay prompts.
 * Prefers full `links` and falls back to `task.linkSummary` when detail links are unavailable.
 */
export function formatTaskboardLinksSummary(
  task: Pick<TaskboardTask, "linkSummary">,
  links?: ReadonlyArray<TaskboardLinkedTask>,
): string[] {
  if (links && links.length > 0) {
    return links.map((link) => {
      const title = link.title.trim();
      const suffix = title ? `: ${title}` : "";
      if (link.kind === "depends_on") {
        return link.direction === "outgoing"
          ? // oxlint-disable-next-line t3code/no-untranslated-copy -- agent prompt text stays English
            `- Blocked by #${link.taskId} (${link.status})${suffix}`
          : // oxlint-disable-next-line t3code/no-untranslated-copy -- agent prompt text stays English
            `- Blocks #${link.taskId} (${link.status})${suffix}`;
      }
      if (link.kind === "mutual") {
        // oxlint-disable-next-line t3code/no-untranslated-copy -- agent prompt text stays English
        return `- Mutual with #${link.taskId} (${link.status})${suffix}`;
      }
      // oxlint-disable-next-line t3code/no-untranslated-copy -- agent prompt text stays English
      return `- Related #${link.taskId} (${link.status})${suffix}`;
    });
  }
  const summary = task.linkSummary;
  if (!summary) return [];
  const lines: string[] = [];
  for (const id of summary.unresolvedBlockerIds) {
    lines.push(`- Blocked by #${id} (active)`);
  }
  for (const id of summary.mutualIds) {
    lines.push(`- Mutual with #${id}`);
  }
  if (summary.blocksCount > 0) {
    lines.push(`- Blocks ${summary.blocksCount} task(s)`);
  }
  if (summary.relatedCount > 0) {
    lines.push(`- Related ${summary.relatedCount} task(s)`);
  }
  return lines;
}
