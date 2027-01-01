import { LegendList } from "@legendapp/list/react-native";
import { useFocusEffect } from "@react-navigation/native";
import { msg, type Msg, useGT, useMessages } from "gt-react-native";
import { useCallback, useEffectEvent, useLayoutEffect, useMemo, useState } from "react";
import { BackHandler, Keyboard, Pressable, ScrollView, View } from "react-native";

import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import {
  extractMarkdownHeadings,
  findActiveHeadingIndex,
  findMarkdownMatches,
  replaceAllMarkdownMatches,
  replaceMarkdownMatch,
  type MarkdownActionId,
  type TextSelection,
  type WritingHistoryState,
} from "./file-editor";

interface MarkdownToolbarItem {
  readonly id: MarkdownActionId;
  readonly label: string | Msg;
  readonly accessibilityLabel: string | Msg;
}

const MARKDOWN_TOOLBAR_ITEMS: readonly MarkdownToolbarItem[] = [
  { id: "h1", label: "H1", accessibilityLabel: msg`Heading 1` },
  { id: "h2", label: "H2", accessibilityLabel: msg`Heading 2` },
  { id: "h3", label: "H3", accessibilityLabel: msg`Heading 3` },
  { id: "bold", label: "**B**", accessibilityLabel: msg`Bold` },
  { id: "italic", label: "*I*", accessibilityLabel: msg`Italic` },
  { id: "strike", label: "~~", accessibilityLabel: msg`Strikethrough` },
  { id: "orderedList", label: "1.", accessibilityLabel: msg`Numbered list` },
  { id: "list", label: "-", accessibilityLabel: msg`Bullet list` },
  { id: "todo", label: "[ ]", accessibilityLabel: msg`Task list` },
  { id: "quote", label: ">", accessibilityLabel: msg`Blockquote` },
  { id: "link", label: msg`Link`, accessibilityLabel: msg`Insert link` },
  { id: "code", label: msg`Code`, accessibilityLabel: msg`Inline code` },
  { id: "divider", label: "---", accessibilityLabel: msg`Divider` },
  { id: "indent", label: msg`Indent`, accessibilityLabel: msg`Indent` },
  { id: "outdent", label: msg`Outdent`, accessibilityLabel: msg`Outdent` },
  { id: "moveLineUp", label: "↑", accessibilityLabel: msg`Move up` },
  { id: "moveLineDown", label: "↓", accessibilityLabel: msg`Move down` },
];

function ToolButton(props: {
  readonly id: string;
  readonly label: string;
  readonly accessibilityLabel?: string;
  readonly disabled?: boolean;
  readonly selected?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      testID={props.id}
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityState={{ disabled: !!props.disabled, selected: !!props.selected }}
      disabled={props.disabled}
      onPress={props.onPress}
      style={{ minHeight: 48, minWidth: 48 }}
      className={cn(
        "items-center justify-center rounded-2xl px-2 active:bg-subtle",
        props.selected && "bg-subtle",
        props.disabled && "opacity-35",
      )}
    >
      <Text
        className={cn("text-sm font-t3-semibold text-foreground", props.selected && "text-primary")}
      >
        {props.label}
      </Text>
    </Pressable>
  );
}

export function MarkdownToolbar(props: {
  readonly disabled: boolean;
  readonly onAction: (action: MarkdownActionId) => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  return (
    <View
      testID="file-editor-markdown-toolbar"
      className="flex-row items-center border-t border-border-subtle bg-card"
    >
      <ScrollView
        horizontal
        className="flex-1"
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="always"
        contentContainerStyle={{ paddingHorizontal: 4 }}
      >
        {MARKDOWN_TOOLBAR_ITEMS.map((item) => (
          <ToolButton
            key={item.id}
            id={`markdown-action-${item.id}`}
            label={resolve(item.label)}
            accessibilityLabel={resolve(item.accessibilityLabel)}
            disabled={props.disabled}
            onPress={() => props.onAction(item.id)}
          />
        ))}
      </ScrollView>
      <View className="border-l border-border-subtle">
        <ToolButton
          id="file-editor-hide-keyboard"
          label="⌨↓"
          accessibilityLabel={gt`Hide keyboard`}
          onPress={Keyboard.dismiss}
        />
      </View>
    </View>
  );
}

function Outline(props: {
  readonly text: string;
  readonly cursor: number;
  readonly onJump: (offset: number) => void;
}) {
  const gt = useGT();
  const headings = useMemo(() => extractMarkdownHeadings(props.text), [props.text]);
  const activeIndex = findActiveHeadingIndex(headings, props.cursor);
  return (
    <LegendList
      testID="file-editor-outline-list"
      renderScrollComponent={NativeScrollView}
      style={{ maxHeight: "40%", flexGrow: 0 }}
      data={headings}
      extraData={{ activeIndex, onJump: props.onJump }}
      initialScrollIndex={Math.max(0, activeIndex - 1)}
      estimatedItemSize={48}
      getFixedItemSize={() => 48}
      keyExtractor={(heading) => String(heading.offset)}
      keyboardShouldPersistTaps="always"
      ListEmptyComponent={
        <Text className="px-4 py-3 text-sm text-foreground-muted">{gt`No headings yet`}</Text>
      }
      renderItem={({ item, index }) => (
        <Pressable
          testID={`file-editor-heading-${index}`}
          accessibilityRole="button"
          accessibilityState={{ selected: index === activeIndex }}
          onPress={() => props.onJump(item.offset)}
          className={cn(
            "justify-center pr-4 active:opacity-70",
            index === activeIndex && "bg-subtle",
          )}
          style={{ height: 48, paddingLeft: 16 + (item.level - 1) * 14 }}
        >
          <Text
            numberOfLines={1}
            className={cn(
              "text-sm text-foreground",
              index === activeIndex && "font-t3-semibold text-primary",
            )}
          >
            {item.text}
          </Text>
        </Pressable>
      )}
    />
  );
}

interface WritingPanelProps {
  readonly text: string;
  readonly disabled: boolean;
  readonly onSelect: (selection: TextSelection, focus: boolean) => void;
  readonly onApply: (change: WritingHistoryState["present"]) => void;
}

function FindBar(props: WritingPanelProps & { readonly onClose: () => void }) {
  const gt = useGT();
  const [search, setSearch] = useState({ query: "", index: 0, focus: false });
  const [replacement, setReplacement] = useState("");
  const { query, index } = search;
  const matches = useMemo(() => findMarkdownMatches(props.text, query), [props.text, query]);
  const current = Math.min(index, matches.length - 1);
  const canReplace = !props.disabled && current >= 0;

  const showMatch = useEffectEvent((command: typeof search) => {
    const match = matches[command.index];
    if (match) props.onSelect(match, command.focus);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Move the native selection only on a search command, never when the IME changes the draft.
  useLayoutEffect(() => {
    showMatch(search);
  }, [search]);

  const navigate = (delta: number) => {
    if (!matches.length) return;
    const next = (current + delta + matches.length) % matches.length;
    setSearch({ query, index: next, focus: true });
  };

  const replace = () => {
    if (!canReplace) return;
    const change = replaceMarkdownMatch(props.text, query, replacement, current);
    setSearch({ query, index: Math.max(0, change.nextIndex), focus: true });
    props.onApply(change);
  };

  return (
    <View className="border-b border-border-subtle bg-card px-2 pb-1">
      <View className="flex-row items-center">
        <TextInput
          testID="file-editor-query"
          accessibilityLabel={gt`Find`}
          placeholder={gt`Find`}
          className="min-h-12 min-w-0 flex-1 px-2 text-sm text-foreground"
          autoFocus
          autoCorrect={false}
          autoCapitalize="none"
          returnKeyType="search"
          value={query}
          onChangeText={(value) => setSearch({ query: value, index: 0, focus: false })}
          onSubmitEditing={() => navigate(0)}
        />
        <Text className="text-xs tabular-nums text-foreground-muted">
          {current + 1}/{matches.length}
        </Text>
        <ToolButton
          id="file-editor-previous"
          label="↑"
          accessibilityLabel={gt`Previous match`}
          disabled={!matches.length}
          onPress={() => navigate(-1)}
        />
        <ToolButton
          id="file-editor-next"
          label="↓"
          accessibilityLabel={gt`Next match`}
          disabled={!matches.length}
          onPress={() => navigate(1)}
        />
        <ToolButton
          id="file-editor-close-find"
          label="×"
          accessibilityLabel={gt`Close search`}
          onPress={props.onClose}
        />
      </View>
      <View className="flex-row items-center">
        <TextInput
          testID="file-editor-replacement"
          accessibilityLabel={gt`Replace with`}
          placeholder={gt`Replace with`}
          className="min-h-12 min-w-0 flex-1 px-2 text-sm text-foreground"
          autoCorrect={false}
          autoCapitalize="none"
          value={replacement}
          onChangeText={setReplacement}
          onSubmitEditing={replace}
        />
        <ToolButton
          id="file-editor-replace"
          label={gt`Replace`}
          disabled={!canReplace}
          onPress={replace}
        />
        <ToolButton
          id="file-editor-replace-all"
          label={gt`Replace all`}
          disabled={!canReplace}
          onPress={() => {
            setSearch({ query, index: 0, focus: true });
            props.onApply(replaceAllMarkdownMatches(props.text, query, replacement));
          }}
        />
      </View>
    </View>
  );
}

export function WritingTools(
  props: WritingPanelProps & {
    readonly isMarkdown: boolean;
    readonly cursor: number;
    readonly canUndo: boolean;
    readonly canRedo: boolean;
    readonly onUndo: () => void;
    readonly onRedo: () => void;
  },
) {
  const gt = useGT();
  const [panel, setPanel] = useState<"outline" | "find" | null>(null);
  useFocusEffect(
    useCallback(() => {
      if (!panel) return;
      const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
        setPanel(null);
        return true;
      });
      return () => subscription.remove();
    }, [panel]),
  );

  return (
    <>
      <View className="flex-row items-center justify-between border-b border-border-subtle px-2">
        <ToolButton
          id="file-editor-undo"
          label={gt`Undo`}
          disabled={props.disabled || !props.canUndo}
          onPress={props.onUndo}
        />
        <ToolButton
          id="file-editor-redo"
          label={gt`Redo`}
          disabled={props.disabled || !props.canRedo}
          onPress={props.onRedo}
        />
        {props.isMarkdown ? (
          <ToolButton
            id="file-editor-outline"
            label={gt`Outline`}
            selected={panel === "outline"}
            onPress={() => {
              Keyboard.dismiss();
              setPanel(panel === "outline" ? null : "outline");
            }}
          />
        ) : null}
        <ToolButton
          id="file-editor-find"
          label={gt`Find`}
          selected={panel === "find"}
          onPress={() => setPanel(panel === "find" ? null : "find")}
        />
      </View>
      {panel === "outline" ? (
        <Outline
          text={props.text}
          cursor={props.cursor}
          onJump={(offset) => {
            setPanel(null);
            props.onSelect({ start: offset, end: offset }, true);
          }}
        />
      ) : panel === "find" ? (
        <FindBar {...props} onClose={() => setPanel(null)} />
      ) : null}
    </>
  );
}
