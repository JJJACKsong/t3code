import { createFleetCache } from "@t3tools/client-runtime/machine-monitor/cache";
import { t3Platform } from "../platform/native.ts";

const key = "machine-load-v1.json";
export const machineCache = createFleetCache(
  {
    read: async () => (await t3Platform().readCacheFile(key)) ?? null,
    save: async (data) => {
      await t3Platform().writeCacheFile(key, data);
    },
  },
  Date.now,
);
