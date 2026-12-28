import type {
  HomeFinishedEntry,
  HomeRunningEntry,
  HomeWaitingEntry,
} from "@t3tools/client-runtime/home-overview";
import type { RoomCard } from "@t3tools/client-runtime/room-inbox";

import type { WorkspaceDetail } from "../../layout/workspace/workspace-detail-selection";

export type HomeEntry = HomeWaitingEntry | HomeRunningEntry | HomeFinishedEntry;

export const roomDetail = (
  room: Pick<RoomCard, "environmentId" | "roomId" | "title">,
): WorkspaceDetail => ({
  name: "RoomChat",
  params: {
    environmentId: String(room.environmentId),
    roomId: String(room.roomId),
    title: room.title,
  },
});

/** What comes from a room opens the room, but a plan can only be confirmed in its own thread. */
export function homeEntryDetail(entry: HomeEntry): WorkspaceDetail {
  if (entry.room !== null && !("request" in entry && entry.request === "plan")) {
    return roomDetail(entry.room);
  }
  return {
    name: "Thread",
    params: { environmentId: String(entry.environmentId), threadId: String(entry.threadId) },
  };
}
