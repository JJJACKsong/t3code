import type { MachineGpu } from "@t3tools/contracts/machineMonitor";

export function parseNvidia(output: string): MachineGpu[] {
  const number = (value: string | undefined, max = Number.MAX_SAFE_INTEGER) => {
    if (!value || !/^\d+(\.\d+)?$/.test(value)) return null;
    return Number(value) <= max ? Number(value) : null;
  };
  return output
    .trim()
    .split(/\r?\n/)
    .slice(0, 16)
    .flatMap((line) => {
      const fields = line.split(",").map((part) => part.trim());
      const [name, util, used, total, temp] = fields;
      if (fields.length !== 5 || !name || name.length > 256) return [];
      const pct = number(util, 100);
      const bytes = (field: string | undefined) => {
        const mib = number(field, 1e7);
        return mib === null ? null : Math.round(mib * 1048576);
      };
      return [
        {
          name,
          utilization: pct === null ? null : pct / 100,
          usedBytes: bytes(used),
          totalBytes: bytes(total),
          temperatureC: number(temp, 200),
        },
      ];
    });
}
