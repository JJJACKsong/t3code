interface DraftOperation {
  readonly controller: AbortController;
  readonly follows: boolean;
  draftKey: string;
}

const operationsByDraftKey = new Map<string, Set<DraftOperation>>();

function join(operation: DraftOperation): void {
  const operations = operationsByDraftKey.get(operation.draftKey) ?? new Set();
  operations.add(operation);
  operationsByDraftKey.set(operation.draftKey, operations);
}

function leave(operation: DraftOperation): void {
  const operations = operationsByDraftKey.get(operation.draftKey);
  operations?.delete(operation);
  if (operations?.size === 0) operationsByDraftKey.delete(operation.draftKey);
}

export function hasComposerDraftOperations(draftKey: string): boolean {
  return operationsByDraftKey.has(draftKey);
}

/**
 * Async work that writes into one draft (a context import, a picker) starts
 * here. Whoever discards that draft or moves the composer off it aborts the
 * work, so a late result never lands in a draft the user has left.
 */
export function startComposerDraftOperation(
  draftKey: string,
  /** Whether it can finish in another draft, by asking for `draftKey` when it does. */
  { follows = false }: { readonly follows?: boolean } = {},
): {
  readonly signal: AbortSignal;
  readonly draftKey: () => string;
  readonly finish: () => void;
} {
  const operation: DraftOperation = { controller: new AbortController(), follows, draftKey };
  join(operation);
  return {
    signal: operation.controller.signal,
    draftKey: () => operation.draftKey,
    finish: () => leave(operation),
  };
}

/** Lets the work that can follow finish in the draft that takes over from this one. */
export function moveComposerDraftOperations(from: string, to: string): void {
  for (const operation of operationsByDraftKey.get(from) ?? []) {
    if (!operation.follows) continue;
    leave(operation);
    operation.draftKey = to;
    join(operation);
  }
}

export function abortComposerDraftOperations(draftKey: string): void {
  const operations = operationsByDraftKey.get(draftKey);
  if (!operations) return;
  operationsByDraftKey.delete(draftKey);
  for (const { controller } of operations) controller.abort();
}

export function abortComposerDraftOperationsWhere(matches: (draftKey: string) => boolean): void {
  // Deleting the current entry while iterating a Map is safe.
  for (const draftKey of operationsByDraftKey.keys()) {
    if (matches(draftKey)) abortComposerDraftOperations(draftKey);
  }
}
