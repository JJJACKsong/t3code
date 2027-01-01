export type BoardViewMode = "board" | "timeline" | "canvas";

export interface BoardSearch {
  readonly q?: string;
  readonly repo?: string;
  readonly view?: BoardViewMode;
  readonly canvasId?: number;
  readonly taskId?: number;
  readonly env?: string;
  readonly via?: string;
}

function positiveIntParam(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) {
    return value;
  }
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    if (Number.isSafeInteger(parsed) && parsed > 0) return parsed;
  }
  return undefined;
}

function nonEmptyStringParam(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function boardSearchFromUrl(raw: Record<string, unknown>): BoardSearch {
  const view =
    raw.view === "canvas"
      ? "canvas"
      : raw.view === "timeline"
        ? "timeline"
        : raw.view === "board"
          ? "board"
          : undefined;
  const canvasId = positiveIntParam(raw.canvasId);
  const taskId = positiveIntParam(raw.taskId);
  const repo = nonEmptyStringParam(raw.repo);
  const env = nonEmptyStringParam(raw.env);
  const via = nonEmptyStringParam(raw.via);
  return {
    ...(typeof raw.q === "string" && raw.q.length ? { q: raw.q } : {}),
    ...(repo ? { repo } : {}),
    ...(view === undefined ? {} : { view }),
    ...(canvasId === undefined ? {} : { canvasId }),
    ...(taskId === undefined ? {} : { taskId }),
    ...(env === undefined ? {} : { env }),
    ...(via === undefined ? {} : { via }),
  };
}

/** Switching between the board and the canvas closes the task drawer, which only the board has. */
export function boardSearchForView(search: BoardSearch, view: BoardViewMode): BoardSearch {
  const { taskId: _taskId, ...rest } = search;
  return { ...rest, view };
}
