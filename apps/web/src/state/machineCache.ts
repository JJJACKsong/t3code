import { createFleetCache } from "@t3tools/client-runtime/machine-monitor/cache";
import * as Schema from "effect/Schema";
import { getLocalStorageItem, setLocalStorageItem } from "~/hooks/useLocalStorage";

const key = "t3.machines.last.v1";
export const machineCache = createFleetCache(
  {
    read: async () => getLocalStorageItem(key, Schema.String),
    save: async (data) => {
      setLocalStorageItem(key, data, Schema.String);
    },
  },
  Date.now,
);
