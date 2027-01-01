import { SymbolView } from "../../components/ui/AppSymbol";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { StackActions, useNavigation } from "@react-navigation/native";
import {
  roomUnconfirmedMessage,
  roomMessageBody,
  type RoomLinkCard,
  type RoomTimelineItem,
} from "@t3tools/client-runtime/room-inbox";
import { taskCompositeKey } from "@t3tools/client-runtime/taskboard";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProjectRoomSeatView } from "@t3tools/contracts/room";
import { useGT, useMessages } from "gt-react-native";
import { Image, Pressable, View } from "react-native";
import { AppText } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import {
  roomArtifactPlace,
  roomMessageSource,
  useRoomArtifact,
  type RoomArtifactProps,
} from "./roomArtifact";

function Artifact(props: RoomArtifactProps) {
  const gt = useGT();
  const { name, image, uri, available, open } = useRoomArtifact(props);
  if (!available)
    return (
      <AppText className="text-xs text-foreground-muted">{gt`${{ name }} is unavailable`}</AppText>
    );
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
      <AppText numberOfLines={2} className="text-sm text-link">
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
  preview: RoomArtifactProps["preview"];
}) {
  const navigation = useNavigation();
  const { item, seats } = props;
  const styles = useMarkdownPreviewStyles();
  const m = useMessages();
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
  const from = roomMessageSource(item, seats);
  const { seat } = from;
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
          {item.queuedHandles?.length ? (
            <AppText>
              {gt`Queued`} · {item.queuedHandles.join(", ")}
            </AppText>
          ) : null}
          {item.unconfirmedHandles?.length ? (
            <AppText>
              {item.unconfirmedHandles.join(", ")} · {m(roomUnconfirmedMessage)}
            </AppText>
          ) : null}
          {item.failedHandles?.length ? (
            <AppText>
              {gt`Failed`} ·{" "}
              {item.failures?.map((f) => f.handle + " · " + f.message).join(" / ") ??
                item.failedHandles.join(", ")}
            </AppText>
          ) : null}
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
          {props.cards?.map(({ target, label, title, status, environmentLabel }) => {
            const cardKey =
              "taskId" in target
                ? taskCompositeKey(target.environmentId, target.taskId)
                : `${target.environmentId}:${target.repository}:${target.number}`;
            const meta = [label, environmentLabel, status].filter(Boolean).join(" · ");
            return (
              <Pressable
                key={cardKey}
                accessibilityRole="button"
                accessibilityLabel={[label, environmentLabel, title, status]
                  .filter(Boolean)
                  .join(", ")}
                className="min-h-12 flex-row items-center gap-2 rounded-xl bg-card-alt px-3 py-2 active:opacity-70"
                onPress={() => {
                  if ("taskId" in target) navigation.navigate("Taskboard", target);
                  else navigation.dispatch(StackActions.push("PullRequest", target));
                }}
              >
                <SymbolView
                  name={"taskId" in target ? "square.grid.2x2" : PullRequestGlyph.pullRequest}
                  size={16}
                  tintColorClassName="accent-link"
                />
                <View className="min-w-0 flex-1">
                  <AppText className="text-xs text-foreground-muted">{meta}</AppText>
                  <AppText numberOfLines={1} className="font-t3-medium text-foreground">
                    {title}
                  </AppText>
                </View>
              </Pressable>
            );
          })}
          {item.artifactRefs.map((file, index) => (
            <Artifact
              key={JSON.stringify([file.attachmentId, file.path, index])}
              file={file}
              {...roomArtifactPlace(item, file, from, props.host)}
              preview={props.preview}
            />
          ))}
        </View>
      </View>
    </Pressable>
  );
}
