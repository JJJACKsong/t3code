import { useNavigation } from "@react-navigation/native";
import {
  buildArtifactAssetResource,
  isImageArtifactRef,
  roomEntryTarget,
  type RoomTimelineItem,
} from "@t3tools/client-runtime/room-inbox";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ProjectRoomArtifactRef, ProjectRoomSeatView } from "@t3tools/contracts/room";

import type { FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { useAssetUrl } from "../../state/assets";
import { fileRoutePathSegments } from "../files/filePath";

export interface RoomArtifactProps {
  readonly file: ProjectRoomArtifactRef;
  readonly environmentId: EnvironmentId | null;
  readonly threadId: ThreadId | null;
  readonly preview: (source: FilePreviewSource) => void;
}

/** A file in the room: its name, its picture if it is one, and the way to open it. */
export function useRoomArtifact({ file, environmentId, threadId, preview }: RoomArtifactProps) {
  const name = file.label || file.path;
  const navigation = useNavigation();
  const image = isImageArtifactRef(file);
  const resource = buildArtifactAssetResource(file, threadId);
  const uri = useAssetUrl(environmentId, image ? resource : null);
  const open = () => {
    if (!environmentId || !resource) return;
    if (image || file.mimeType === "application/pdf") {
      preview({ kind: image ? "image" : "pdf", environmentId, resource, name });
    } else if (resource._tag === "attachment") {
      navigation.navigate("ThreadAttachment", {
        environmentId,
        ...(threadId ? { threadId } : {}),
        attachmentId: resource.attachmentId,
        name,
        mimeType: file.mimeType || "application/octet-stream",
        sizeBytes: String(file.sizeBytes ?? 0),
      });
    } else if (threadId)
      navigation.navigate("ThreadFile", {
        environmentId,
        threadId,
        path: fileRoutePathSegments(file.path),
      });
  };
  return { name, image, uri, available: Boolean(environmentId && resource), open };
}

type Bubble = Exclude<RoomTimelineItem, { type: "system_line" }>;

/** The member a message came from, and the thread it was said in. */
export function roomMessageSource(item: Bubble, seats: readonly ProjectRoomSeatView[]) {
  const source = roomEntryTarget(item, seats);
  const seat =
    source ??
    (item.sourceThreadId === null
      ? seats.find(
          (s) =>
            s.seatId === item.fromSeatId &&
            (!item.sourceEnvironmentId || s.environmentId === item.sourceEnvironmentId),
        )
      : undefined);
  return { source, seat };
}

/** Where a file of the message is kept. */
export function roomArtifactPlace(
  item: Bubble,
  file: ProjectRoomArtifactRef,
  { source, seat }: ReturnType<typeof roomMessageSource>,
  host: EnvironmentId,
): Pick<RoomArtifactProps, "environmentId" | "threadId"> {
  const owner = item.type === "owner_bubble";
  if (owner && file.attachmentId) return { environmentId: host, threadId: null };
  return {
    environmentId:
      seat?.environmentId ?? (owner && !item.fromSeatId && !item.sourceEnvironmentId ? host : null),
    threadId: source?.threadId ?? null,
  };
}
