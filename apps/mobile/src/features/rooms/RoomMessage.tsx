import { SymbolView } from "../../components/ui/AppSymbol";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { StackActions, useNavigation } from "@react-navigation/native";
import {
  buildArtifactAssetResource,
  isImageArtifactRef,
  roomEntryTarget,
  roomMessageBody,
  type RoomLinkCard,
  type RoomTimelineItem,
} from "@t3tools/client-runtime/room-inbox";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ProjectRoomArtifactRef, ProjectRoomSeatView } from "@t3tools/contracts/room";
import { useGT } from "gt-react-native";
import { Image, Pressable, View } from "react-native";
import { AppText } from "../../components/ui/AppText";
import type { FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { cn } from "../../lib/cn";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useAssetUrl } from "../../state/assets";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import { fileRoutePathSegments } from "../files/filePath";

type Preview = (source: FilePreviewSource) => void;
function Artifact(props: {
  file: ProjectRoomArtifactRef;
  environmentId: EnvironmentId | null;
  threadId: ThreadId | null;
  preview: Preview;
}) {
  const { file, environmentId, threadId } = props;
  const name = file.label || file.path;
  const gt = useGT();
  const navigation = useNavigation();
  const image = isImageArtifactRef(file);
  const resource = buildArtifactAssetResource(file, threadId);
  const uri = useAssetUrl(environmentId, image ? resource : null);
  if (!environmentId || !resource)
    return (
      <AppText className="text-xs text-foreground-muted">{gt`${{ name }} is unavailable`}</AppText>
    );
  const open = () => {
    if (image || file.mimeType === "application/pdf") {
      props.preview({ kind: image ? "image" : "pdf", environmentId, resource, name });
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
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Open ${{ name }}`}
      onPress={open}
      className="gap-1 overflow-hidden rounded-xl bg-card-alt p-2 active:opacity-75"
    >
      {image ? (
        <View className="h-40 w-56 max-w-full items-center justify-center bg-subtle">
          {uri ? (
            <Image source={{ uri }} resizeMode="contain" className="size-full" />
          ) : (
            <AppText className="text-foreground-muted">{name}</AppText>
          )}
        </View>
      ) : null}
      <AppText numberOfLines={2} className="text-sm text-primary">
        {name}
      </AppText>
    </Pressable>
  );
}

export function RoomMessage(props: {
  cards: readonly RoomLinkCard[] | undefined;
  item: RoomTimelineItem;
  actions: () => void;
  seats: readonly ProjectRoomSeatView[];
  host: EnvironmentId;
  time: string;
  preview: Preview;
}) {
  const navigation = useNavigation();
  const { item, seats } = props;
  const styles = useMarkdownPreviewStyles();
  const gt = useGT();
  const menu = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Message actions`}
      hitSlop={8}
      onPress={props.actions}
    >
      <AppText className="px-2 text-foreground-muted">•••</AppText>
    </Pressable>
  );
  if (item.type === "system_line")
    return (
      <Pressable accessible={false} onLongPress={props.actions} className="flex-row items-center">
        <AppText className="flex-1 py-2 text-center text-xs text-foreground-muted">
          {item.text}
        </AppText>
        {menu}
      </Pressable>
    );
  const owner = item.type === "owner_bubble";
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
  const name = seat?.name || item.fromHandle;
  const lead = seat?.role === "lead";
  const { quote, text } = roomMessageBody(item);
  return (
    <Pressable
      accessible={false}
      onLongPress={props.actions}
      className={cn("my-2 flex-row gap-2.5", owner && "justify-end")}
    >
      {owner ? null : (
        <View
          accessible={false}
          className={cn(
            "size-9 items-center justify-center rounded-full",
            lead ? "bg-primary" : "bg-card-alt",
          )}
        >
          <AppText
            numberOfLines={1}
            maxFontSizeMultiplier={1.5}
            className={cn("font-t3-semibold", lead ? "text-primary-foreground" : "text-foreground")}
          >
            {Array.from(name)[0]}
          </AppText>
        </View>
      )}
      <View className={owner ? "max-w-[88%] items-end gap-1" : "min-w-0 flex-1 gap-1"}>
        <View className="flex-row flex-wrap items-center gap-2">
          {owner ? null : (
            <AppText className="shrink font-t3-semibold text-foreground">{name}</AppText>
          )}
          <AppText className="text-xs tabular-nums text-foreground-muted">{props.time}</AppText>
          {menu}
        </View>
        <View className={owner ? "gap-2 rounded-2xl bg-user-bubble px-3 py-2" : "gap-2"}>
          {quote ? (
            <AppText
              numberOfLines={1}
              className="border-l-2 border-primary pl-2 text-xs text-user-bubble-foreground"
            >
              {quote}
            </AppText>
          ) : null}
          {text ? (
            owner ? (
              <AppText className="text-base text-user-bubble-foreground">{text}</AppText>
            ) : (
              <SelectableMarkdownText
                markdown={text}
                textStyle={styles.nativeTextStyle}
                preserveSoftBreaks
              />
            )
          ) : null}
          {props.cards?.map(({ target, label, title, status }) => (
            <Pressable
              key={"taskId" in target ? target.taskId : "pr"}
              accessibilityRole="button"
              accessibilityLabel={[label, title, status].join(", ")}
              className="min-h-12 flex-row items-center gap-2 rounded-xl bg-card-alt px-3 py-2 active:opacity-70"
              onPress={() => {
                if ("taskId" in target) navigation.navigate("Taskboard", target);
                else navigation.dispatch(StackActions.push("PullRequest", target));
              }}
            >
              <SymbolView
                name={"taskId" in target ? "square.grid.2x2" : PullRequestGlyph.pullRequest}
                size={16}
                tintColorClassName="accent-primary"
              />
              <View className="min-w-0 flex-1">
                <AppText className="text-xs text-foreground-muted">
                  {label} · {status}
                </AppText>
                <AppText numberOfLines={1} className="font-t3-medium text-foreground">
                  {title}
                </AppText>
              </View>
            </Pressable>
          ))}
          {item.artifactRefs.map((file, index) => (
            <Artifact
              key={JSON.stringify([file.attachmentId, file.path, index])}
              file={file}
              environmentId={
                owner && file.attachmentId
                  ? props.host
                  : (seat?.environmentId ??
                    (owner && !item.fromSeatId && !item.sourceEnvironmentId ? props.host : null))
              }
              threadId={owner && file.attachmentId ? null : (source?.threadId ?? null)}
              preview={props.preview}
            />
          ))}
        </View>
      </View>
    </Pressable>
  );
}
