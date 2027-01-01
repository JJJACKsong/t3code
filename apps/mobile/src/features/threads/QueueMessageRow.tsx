import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import { Image } from "expo-image";
import { useGT } from "gt-react-native";
import type { ComponentProps, ReactNode } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import type { FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { Menu } from "../../components/ui/Menu";
import { assetImageSource } from "../../lib/assetImageSource";
import { useAssetUrl } from "../../state/assets";

const THUMBNAIL_LIMIT = 3;

export function QueueMessageRow(
  props: Pick<ComponentProps<typeof Menu>, "actions" | "onPressAction"> & {
    readonly phone: boolean;
    readonly number: number;
    readonly title: string;
    readonly canEdit: boolean;
    readonly editBlockedReason: string | null;
    readonly editing: boolean;
    readonly sendNow: string | null;
    readonly canSend: boolean;
    readonly onEdit: () => void;
    readonly onSend: () => void;
    readonly environmentId: EnvironmentId;
    readonly attachments: ReadonlyArray<ChatAttachment>;
    readonly onPressPreview: (source: FilePreviewSource) => void;
    readonly sender: ReactNode;
    readonly guest: string | undefined;
  },
) {
  const gt = useGT();
  const { phone, number, title, editing, sendNow } = props;
  const thumbnails = (
    <QueueAttachmentThumbnails
      phone={phone}
      environmentId={props.environmentId}
      attachments={props.attachments}
      onPressPreview={props.onPressPreview}
    />
  );
  const badge = editing ? (
    <Text
      className={
        phone
          ? "mr-auto shrink-0 text-2xs tracking-wide text-link"
          : "shrink-0 text-2xs tracking-wide text-link"
      }
    >
      {gt({ context: "status badge on the queued message being edited" })`Editing`.toUpperCase()}
    </Text>
  ) : null;
  const send =
    sendNow === null ? null : (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          phone
            ? gt`${{ action: sendNow }}, queued message ${{ number }}`
            : gt`Send now, queued message ${{ number }}`
        }
        disabled={!props.canSend}
        onPress={props.onSend}
        className={
          phone
            ? "min-h-[48px] shrink-0 justify-center active:opacity-70 disabled:opacity-40"
            : "shrink-0 justify-center self-stretch pl-4 active:opacity-70 disabled:opacity-40"
        }
      >
        <View className="min-h-9 flex-row items-center gap-1.5 rounded-full bg-primary px-4">
          <SymbolView name="arrow.up" size={13} tintColorClassName="accent-primary-foreground" />
          <Text className="font-t3-medium text-sm text-primary-foreground">{sendNow}</Text>
        </View>
      </Pressable>
    );
  return (
    <View className={phone ? "px-4 py-2" : "mx-5 flex-row items-center border-b border-border"}>
      <Menu
        accessibilityLabel={gt`Actions for queued message ${{ number }}`}
        shouldOpenOnLongPress
        style={phone ? undefined : { flex: 1 }}
        actions={props.actions}
        onPressAction={props.onPressAction}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={title}
          accessibilityHint={
            props.canEdit
              ? gt`Opens this message in the composer for editing`
              : (props.editBlockedReason ?? undefined)
          }
          disabled={!props.canEdit}
          onPress={props.onEdit}
          className={
            phone
              ? "min-h-[48px] flex-row items-center py-1 active:opacity-70"
              : "min-h-14 flex-row items-center gap-2.5 py-2.5 active:opacity-70"
          }
        >
          {phone ? null : thumbnails}
          <View className="min-w-0 flex-1 gap-0.5">
            {props.sender}
            <Text
              className={editing ? "text-sm text-foreground-muted" : "text-sm text-foreground"}
              numberOfLines={phone ? 2 : 1}
            >
              {props.guest === undefined ? null : (
                <Text className="font-t3-medium text-adaptive-fuchsia-600-300">{`${props.guest}  `}</Text>
              )}
              {title}
            </Text>
          </View>
          {phone ? null : badge}
        </Pressable>
      </Menu>
      {phone ? thumbnails : null}
      {phone ? (
        badge || send ? (
          <View className="flex-row flex-wrap items-center justify-end gap-2">
            {badge}
            {send}
          </View>
        ) : null
      ) : (
        send
      )}
    </View>
  );
}

function QueueAttachmentThumbnails(props: {
  readonly phone: boolean;
  readonly environmentId: EnvironmentId;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly onPressPreview: (source: FilePreviewSource) => void;
}) {
  const images = props.attachments.filter((attachment) => attachment.mimeType.startsWith("image/"));
  const gallery = images.map((attachment) => queueImagePreview(props.environmentId, attachment));
  const shown = images.slice(0, THUMBNAIL_LIMIT);
  const overflow = props.attachments.length - shown.length;
  if (props.attachments.length === 0) return null;
  return (
    <View
      className={
        props.phone
          ? "flex-row flex-wrap items-center gap-1"
          : "shrink-0 flex-row items-center gap-1"
      }
    >
      {shown.map((attachment) => (
        <QueueAttachmentThumbnail
          key={attachment.id}
          phone={props.phone}
          environmentId={props.environmentId}
          attachment={attachment}
          onPress={() =>
            props.onPressPreview({
              ...queueImagePreview(props.environmentId, attachment),
              gallery,
            })
          }
        />
      ))}
      {overflow > 0 ? (
        <View className="h-6 min-w-6 items-center justify-center rounded bg-subtle px-1">
          <Text className="text-2xs tabular-nums text-foreground-muted">
            {shown.length === 0 ? `${overflow}` : `+${overflow}`}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function queueAttachmentResource(attachment: ChatAttachment) {
  return {
    _tag: "attachment",
    attachmentId: attachment.id,
    fileName: attachment.name,
    mimeType: attachment.mimeType,
    disposition: "inline",
  } as const;
}

function queueImagePreview(environmentId: EnvironmentId, attachment: ChatAttachment) {
  const resource = queueAttachmentResource(attachment);
  return {
    kind: "image",
    environmentId,
    resource,
    name: attachment.name,
    mimeType: attachment.mimeType,
    actionsSource: {
      name: attachment.name,
      mimeType: attachment.mimeType,
      environmentId,
      resource,
    },
  } as const;
}

function QueueAttachmentThumbnail(props: {
  readonly phone: boolean;
  readonly environmentId: EnvironmentId;
  readonly attachment: ChatAttachment;
  readonly onPress: () => void;
}) {
  const resource = queueAttachmentResource(props.attachment);
  const url = useAssetUrl(props.environmentId, resource);
  const gt = useGT();
  return (
    // Its own press target, so tapping an image previews it instead of editing the message.
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel={gt`Open ${{ name: props.attachment.name }}`}
      hitSlop={props.phone ? undefined : 6}
      onPress={props.onPress}
      className={
        props.phone
          ? "size-[48px] items-center justify-center active:opacity-70"
          : "active:opacity-70"
      }
    >
      {url === null ? (
        <View className="h-6 w-6 rounded bg-subtle" />
      ) : (
        <Image
          source={assetImageSource(props.environmentId, resource, url)}
          cachePolicy="memory-disk"
          contentFit="cover"
          style={{ width: 24, height: 24, borderRadius: 4 }}
          accessibilityIgnoresInvertColors
        />
      )}
    </Pressable>
  );
}
