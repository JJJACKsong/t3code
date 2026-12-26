export interface Swap {
  readonly swapUsed: number | null;
  readonly swapTotal: number | null;
}
export const unavailable: Swap = { swapUsed: null, swapTotal: null };
export function parseSwap(platform: NodeJS.Platform, text: string): Swap {
  let total = NaN,
    used = NaN;
  if (platform === "linux") {
    total = Number(/^SwapTotal:\s+(\d+) kB/m.exec(text)?.[1]) * 1024;
    used = total - Number(/^SwapFree:\s+(\d+) kB/m.exec(text)?.[1]) * 1024;
  } else if (platform === "darwin") {
    const bytes = (match: RegExpExecArray | null) =>
      match ? Math.round(Number(match[1]) * 1024 ** "BKMGTP".indexOf(match[2]!)) : NaN;
    total = bytes(/total\s*=\s*([\d.]+)([BKMGTP])/.exec(text));
    used = bytes(/used\s*=\s*([\d.]+)([BKMGTP])/.exec(text));
  } else if (platform === "win32" && text.trim()) {
    total = 0;
    used = 0;
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      if (!/^\d+\s+\d+$/.test(line)) return unavailable;
      const [allocated, current] = line.split(/\s+/).map(Number);
      total += allocated! * 1048576;
      used += current! * 1048576;
    }
  }
  return Number.isSafeInteger(total) && Number.isSafeInteger(used) && used >= 0 && used <= total
    ? { swapUsed: used, swapTotal: total }
    : unavailable;
}
