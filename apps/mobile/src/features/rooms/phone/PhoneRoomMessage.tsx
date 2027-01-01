import { StackActions, useNavigation } from "@react-navigation/native";
import {
  roomMessageBody,
  type RoomLinkCard,
  type RoomTimelineItem,
} from "@t3tools/client-runtime/room-inbox";
import { taskCompositeKey } from "@t3tools/client-runtime/taskboard";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProjectRoomSeatView } from "@t3tools/contracts/room";
import { useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { Image, Pressable, View } from "react-native";

import { PhoneText } from "../../../components/phone/PhoneText";
import { ROW_GAP, tapHaptic, usePhoneColors } from "../../../components/phone/phoneTheme";
import { SheetList } from "../../../components/phone/SheetList";
import { LetterShape } from "../../../components/phone/WorkspaceIcon";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { tryOpenWebLink } from "../../../lib/openExternalUrl";
import { SelectableMarkdownText } from "../../../native/SelectableMarkdownText";
import { useMarkdownPreviewStyles } from "../../files/FileMarkdownPreview";
import { PullRequestGlyph } from "../../pull-requests/pullRequestGlyphs";
import {
  roomArtifactPlace,
  roomMessageSource,
  useRoomArtifact,
  type RoomArtifactProps,
} from "../roomArtifact";

const AVATAR = 36;
const BUBBLE = { paddingHorizontal: 15, paddingTop: 10, paddingBottom: 6 } as const;
const LEGACY_SUMMARY_PREFIX = /^(本轮(?:完成|失败|已中断)：)(.+)$/;
const INLINE_BULLET_AFTER_COLON = /([：:])[ \t]+(?=(?:[-*+][ \t]+|\d+[.)、][ \t]+)\S)/g;
const INLINE_BULLET_AFTER_STOP = /([。；！？）)】」”])[ \t]+(?=(?:[-*+][ \t]+|\d+[.)、][ \t]+)\S)/g;

/**
 * Gently restores list structure and paragraph separation for historic single-line turn summaries
 * without altering the stored record or touching well-formatted multi-line Markdown or code spans.
 */
export function formatRoomMessageMarkdown(text: string): string {
  const filesSplit = /\n改动：/.exec(text);
  const main = filesSplit ? text.slice(0, filesSplit.index) : text;
  const filesTail = filesSplit ? text.slice(filesSplit.index + 1) : null;
  const match = LEGACY_SUMMARY_PREFIX.exec(main);
  if (!match) return text;

  const prefix = match[1]!;
  const body = match[2]!;
  if (body.includes("\n")) {
    return filesTail ? `${main}\n\n${filesTail}` : text;
  }

  let out = "";
  let changed = false;
  let openTicks = 0;
  let segmentStart = 0;

  const flushPlain = (end: number) => {
    const raw = body.slice(segmentStart, end);
    if (raw.length === 0) return;
    const formatted = raw
      .replace(INLINE_BULLET_AFTER_COLON, "$1\n\n")
      .replace(INLINE_BULLET_AFTER_STOP, "$1\n");
    if (formatted !== raw) changed = true;
    out += formatted;
  };

  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (ch === "\\" && openTicks === 0) {
      i += 1;
      continue;
    }
    if (ch === "`") {
      let j = i;
      while (j < body.length && body[j] === "`") j += 1;
      const runLen = j - i;
      if (openTicks === 0) {
        flushPlain(i);
        openTicks = runLen;
        segmentStart = i;
      } else if (openTicks === runLen) {
        out += body.slice(segmentStart, j);
        openTicks = 0;
        segmentStart = j;
      }
      i = j - 1;
    }
  }
  if (openTicks === 0) {
    flushPlain(body.length);
  } else {
    out += body.slice(segmentStart);
  }

  const startsList = /^(?:[-*+][ \t]+|\d+[.)、][ \t]+)\S/.test(out);
  const formattedMain = startsList ? `${prefix}\n${out}` : `${prefix}${out}`;
  if (!changed && !startsList && !filesTail) return text;
  return filesTail ? `${formattedMain}\n\n${filesTail}` : formattedMain;
}

interface PhoneRoomMessageProps {
  readonly cards: readonly RoomLinkCard[] | undefined;
  readonly item: RoomTimelineItem;
  readonly actions: () => void;
  readonly seats: readonly ProjectRoomSeatView[];
  readonly host: EnvironmentId;
  readonly time: string;
  readonly preview: RoomArtifactProps["preview"];
}

export function PhoneRoomMessage(props: PhoneRoomMessageProps) {
  const gt = useGT();
  const colors = usePhoneColors();
  const { item } = props;
  if (item.type !== "system_line") return <Said {...props} item={item} />;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint={gt`Message actions`}
      onPress={props.actions}
      style={{ minHeight: 48, justifyContent: "center", paddingHorizontal: 20 }}
    >
      <PhoneText size={12.5} color={colors.textMuted} style={{ textAlign: "center" }}>
        {item.text}
      </PhoneText>
    </Pressable>
  );
}

function Said(
  props: PhoneRoomMessageProps & {
    readonly item: Exclude<RoomTimelineItem, { type: "system_line" }>;
  },
) {
  const navigation = useNavigation();
  const colors = usePhoneColors();
  const styles = useMarkdownPreviewStyles();
  const { item } = props;
  const from = roomMessageSource(item, props.seats);
  const name = from.seat?.name || item.fromHandle;
  const { quote, text } = roomMessageBody(item);
  const cards = props.cards ?? [];
  const attached = (
    <>
      {item.artifactRefs.map((file, index) => (
        <RoomFile
          key={JSON.stringify([file.attachmentId, file.path, index])}
          file={file}
          {...roomArtifactPlace(item, file, from, props.host)}
          preview={props.preview}
        />
      ))}
      {cards.length > 0 ? (
        <SheetList
          rows={cards.map(({ target, label, title, status, environmentLabel }) => ({
            key:
              "taskId" in target
                ? taskCompositeKey(target.environmentId, target.taskId)
                : `${target.environmentId}:${target.repository}:${target.number}`,
            icon: "taskId" in target ? "square.grid.2x2" : PullRequestGlyph.pullRequest,
            title,
            detail: [label, environmentLabel, status].filter(Boolean).join(" · "),
            opens: true,
            onPress: () => {
              if ("taskId" in target) navigation.navigate("Taskboard", target);
              else navigation.dispatch(StackActions.push("PullRequest", target));
            },
          }))}
        />
      ) : null}
    </>
  );
  if (item.type === "owner_bubble") {
    return (
      <Pressable
        accessible={false}
        onLongPress={props.actions}
        style={{ alignSelf: "flex-end", maxWidth: "82%", marginTop: 12, gap: ROW_GAP }}
      >
        {text || quote ? (
          <OwnerBubble>
            {quote ? (
              <PhoneText
                size={13}
                numberOfLines={1}
                color={colors.onAccent}
                style={{ borderLeftWidth: 2, borderLeftColor: colors.primary, paddingLeft: 8 }}
              >
                {quote}
              </PhoneText>
            ) : null}
            {text ? (
              <PhoneText selectable size={15} color={colors.onAccent}>
                {text}
              </PhoneText>
            ) : null}
          </OwnerBubble>
        ) : null}
        {attached}
        <MessageFoot time={props.time} onActions={props.actions} />
      </Pressable>
    );
  }
  return (
    <Pressable
      accessible={false}
      onLongPress={props.actions}
      style={{ flexDirection: "row", alignItems: "flex-start", gap: 10, marginTop: 12 }}
    >
      <LetterShape shapeKey={from.seat?.seatId ?? item.fromHandle} title={name} size={AVATAR} />
      <View style={{ flex: 1, minWidth: 0, gap: ROW_GAP }}>
        <View
          style={{
            ...BUBBLE,
            alignSelf: "flex-start",
            maxWidth: "100%",
            gap: 4,
            borderRadius: 22,
            borderTopLeftRadius: 6,
            backgroundColor: colors.card,
          }}
        >
          <PhoneText size={12.5} weight="bold" color={colors.textMuted}>
            {name}
          </PhoneText>
          {text ? (
            <SelectableMarkdownText
              markdown={formatRoomMessageMarkdown(text)}
              textStyle={styles.nativeTextStyle}
              onLinkPress={(href) => void tryOpenWebLink(href, "markdown-link")}
              preserveSoftBreaks
            />
          ) : null}
        </View>
        {attached}
        <MessageFoot time={props.time} onActions={props.actions} />
      </View>
    </Pressable>
  );
}

/** What the user said, sent or on its way. */
export function OwnerBubble(props: { readonly children: ReactNode }) {
  const colors = usePhoneColors();
  return (
    <View
      style={{
        alignSelf: "flex-end",
        gap: 6,
        paddingHorizontal: 16,
        paddingVertical: 11,
        borderRadius: 22,
        borderBottomRightRadius: 6,
        backgroundColor: colors.accent,
      }}
    >
      {props.children}
    </View>
  );
}

function MessageFoot(props: { readonly time: string; readonly onActions: () => void }) {
  const gt = useGT();
  const colors = usePhoneColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${props.time}, ${gt`Message actions`}`}
      onPress={() => {
        tapHaptic();
        props.onActions();
      }}
      style={{
        alignSelf: "flex-end",
        minWidth: 48,
        minHeight: 48,
        marginBottom: -12,
        flexDirection: "row",
        alignItems: "flex-start",
        gap: 8,
        paddingTop: 5,
        paddingHorizontal: 8,
      }}
    >
      <PhoneText size={12} color={colors.textMuted} style={{ fontVariant: ["tabular-nums"] }}>
        {props.time}
      </PhoneText>
      <SymbolView name="ellipsis" size={16} type="monochrome" tintColor={colors.textMuted} />
    </Pressable>
  );
}

function RoomFile(props: RoomArtifactProps) {
  const gt = useGT();
  const colors = usePhoneColors();
  const { name, image, uri, available, open } = useRoomArtifact(props);
  if (!image || !available) {
    return (
      <SheetList
        rows={[
          {
            key: "file",
            icon: image ? "photo" : "doc.text",
            title: name,
            detail: available ? undefined : gt`Unavailable`,
            disabled: !available,
            onPress: open,
          },
        ]}
      />
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Open ${{ name }}`}
      onPress={open}
      style={{
        width: 224,
        maxWidth: "100%",
        height: 168,
        justifyContent: "center",
        overflow: "hidden",
        borderRadius: 22,
        backgroundColor: colors.card,
      }}
    >
      {uri ? (
        <Image source={{ uri }} resizeMode="contain" style={{ width: "100%", height: "100%" }} />
      ) : (
        <PhoneText size={13} color={colors.textMuted} style={{ padding: 16, textAlign: "center" }}>
          {name}
        </PhoneText>
      )}
    </Pressable>
  );
}
