export type BoardViewMode = "board" | "canvas";

export interface BoardSearch {
  readonly view?: BoardViewMode;
  readonly canvasId?: number;
  readonly taskId?: number;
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

export function boardSearchFromUrl(raw: Record<string, unknown>): BoardSearch {
  const view = raw.view === "canvas" ? "canvas" : raw.view === "board" ? "board" : undefined;
  const canvasId = positiveIntParam(raw.canvasId);
  const taskId = positiveIntParam(raw.taskId);
  return {
    ...(view === undefined ? {} : { view }),
    ...(canvasId === undefined ? {} : { canvasId }),
    ...(taskId === undefined ? {} : { taskId }),
  };
}
