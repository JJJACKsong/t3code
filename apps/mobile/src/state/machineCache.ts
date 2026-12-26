import { createFleetCache } from "@t3tools/client-runtime/machine-monitor/cache";
import { File, Paths } from "expo-file-system";

const file = () => new File(Paths.cache, "machine-load-v1.json");
export const machineCache = createFleetCache(
  {
    read: async () => (file().exists ? file().text() : null),
    save: async (text) => {
      file().write(text);
    },
  },
  Date.now,
);
