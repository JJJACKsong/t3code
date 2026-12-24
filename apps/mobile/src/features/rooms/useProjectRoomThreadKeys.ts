import { useEnvironmentQuery } from "../../state/query";
import { roomsEnvironment } from "../../state/rooms";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

/** Returns a set of `${environmentId}:${threadId}` keys for threads in active project rooms. */
export function useActiveRoomThreadKeys(environmentId: EnvironmentId | null): ReadonlySet<string> {
  const query = useEnvironmentQuery(
    environmentId !== null
      ? roomsEnvironment.list({
          environmentId,
          input: {},
        })
      : null,
  );
  const keys = new Set<string>();
  if (environmentId === null || query.data === null) {
    return keys;
  }
  for (const summary of query.data.rooms) {
    if (summary.room.archivedAt !== null) continue;
    keys.add(`${environmentId}:${summary.leadThreadId}`);
    for (const threadId of summary.seatThreadIds) {
      keys.add(`${environmentId}:${threadId}`);
    }
  }
  return keys;
}
