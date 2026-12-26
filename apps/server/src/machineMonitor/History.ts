import type { MachinePoint } from "@t3tools/contracts/machineMonitor";

const stride = 5;
const minute = 60_000;

// Fixed time slots leave sleep gaps empty. Keep the minute baseline separate from live detail.
export class History {
  private readonly day = new Float64Array(1440 * stride);
  private readonly recent = new Float64Array(120 * stride);
  private latest = 0;
  add(point: MachinePoint) {
    if (point.at < this.latest) {
      this.day.fill(0);
      this.recent.fill(0);
    }
    this.latest = point.at;
    const values = [
      point.at,
      point.cpu ?? NaN,
      point.memory ?? NaN,
      point.swap ?? NaN,
      point.busyTurns,
    ];
    this.day.set(values, (Math.floor(point.at / minute) % 1440) * stride);
    this.recent.set(values, (Math.floor(point.at / 15000) % 120) * stride);
  }
  read(now: number) {
    const readSlots = (data: Float64Array, range: number, width: number) => {
      const slots = new Map<number, MachinePoint>();
      for (let i = 0; i < data.length; i += stride) {
        const at = data[i]!;
        if (!at || at <= now - range || at > now) continue;
        const key = Math.floor((now - at) / width);
        if ((slots.get(key)?.at ?? 0) >= at) continue;
        const value = (offset: number) =>
          Number.isFinite(data[i + offset]) ? data[i + offset]! : null;
        slots.set(key, {
          at,
          cpu: value(1),
          memory: value(2),
          swap: value(3),
          busyTurns: data[i + 4]!,
        });
      }
      return [...slots.values()].sort((a, b) => a.at - b.at);
    };
    return {
      recent: readSlots(this.recent, 30 * minute, 15000),
      day: readSlots(this.day, 1440 * minute, 10 * minute),
    };
  }
}
