import { useGT, useLocale } from "gt-react-native";
import { useMemo, useRef, useState, type ReactNode } from "react";
import {
  Platform,
  Pressable,
  type TextInputInstance,
  useWindowDimensions,
  View,
} from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { useAndroidPhone } from "../layout/useAndroidPhone";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { cn } from "../../lib/cn";
import { basename } from "./filePath";
import {
  applyMarkdownAction,
  applySmartMarkdownNewline,
  canRedoWritingHistory,
  canUndoWritingHistory,
  computeManuscriptStats,
  createWritingHistory,
  pushWritingHistory,
  redoWritingHistory,
  undoWritingHistory,
  type TextSelection,
  type WritingHistoryState,
} from "./file-editor";
import { MarkdownToolbar, WritingTools } from "./WritingTools";

export function WorkspaceFileEditor(props: {
  readonly relativePath: string;
  readonly isMarkdown: boolean;
  readonly draftContents: string;
  readonly isDirty: boolean;
  readonly isSaving: boolean;
  readonly savedNotice: boolean;
  readonly saveError: string | null;
  readonly previewMode: boolean;
  readonly renderPreview: (markdown: string) => ReactNode;
  readonly onChangeDraft: (next: string) => void;
  readonly onTogglePreview: () => void;
  readonly onSave: () => void;
  readonly onExitEdit: () => void;
}) {
  const gt = useGT();
  const phone = useAndroidPhone();
  const locale = useLocale();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const topInset = useContentTopInset();
  const [history, setHistory] = useState(() => createWritingHistory(props.draftContents));
  if (history.present.text !== props.draftContents) {
    setHistory(createWritingHistory(props.draftContents));
  }
  const selection = history.present.selection;
  const textInputRef = useRef<
    (TextInputInstance & { readonly setSelection?: (start: number, end: number) => void }) | null
  >(null);
  const pendingSelection = useRef(0);
  const nativeCursor = useRef<{ text: string; at: number } | null>(null);
  const selected = selection.start === selection.end ? undefined : selection;
  const stats = useMemo(
    () => computeManuscriptStats(props.draftContents, selected),
    [props.draftContents, selected],
  );
  const fileName = basename(props.relativePath);
  const wordFormatter = useMemo(() => new Intl.NumberFormat(locale), [locale]);
  const monospaceFont = Platform.OS === "ios" ? "Menlo" : "monospace";

  const updateSelection = ({ start, end }: TextSelection) => {
    setHistory((current) => {
      const previous = current.present.selection;
      if (previous.start === start && previous.end === end) return current;
      return { ...current, present: { ...current.present, selection: { start, end } } };
    });
  };

  const selectText = (range: TextSelection, focus: boolean) => {
    nativeCursor.current = null;
    updateSelection(range);
    const token = ++pendingSelection.current;
    requestAnimationFrame(() => {
      if (pendingSelection.current !== token) return;
      const input = textInputRef.current;
      if (focus) input?.focus();
      input?.setSelection?.(range.start, range.end);
    });
  };

  const restore = (next: WritingHistoryState) => {
    setHistory(next);
    props.onChangeDraft(next.present.text);
    selectText(next.present.selection, true);
  };

  const applyChange = (change: WritingHistoryState["present"]) => {
    restore(pushWritingHistory(history, change, { force: true }));
  };

  const handleChangeText = (nextText: string) => {
    const cursorHint = nativeCursor.current;
    nativeCursor.current = null;
    const smart = props.isMarkdown
      ? applySmartMarkdownNewline(
          props.draftContents,
          nextText,
          cursorHint?.text === props.draftContents ? cursorHint.at + 1 : undefined,
        )
      : null;
    if (smart) {
      applyChange(smart);
      return;
    }

    // Keep native selection and composition untouched until the IME reports the new range.
    pendingSelection.current++;
    const cursor = selection.end + nextText.length - props.draftContents.length;
    setHistory(
      pushWritingHistory(history, {
        text: nextText,
        selection: { start: cursor, end: cursor },
      }),
    );
    props.onChangeDraft(nextText);
  };

  return (
    <View
      testID="workspace-file-editor"
      className="flex-1 bg-screen"
      style={{ paddingTop: topInset }}
    >
      <View
        className={
          phone
            ? "flex-row flex-wrap items-center justify-between gap-2 px-4 pb-2"
            : "flex-row items-center justify-between gap-2 border-b border-border-subtle bg-card px-3.5 py-2.5"
        }
      >
        <View className="min-w-0 flex-1 flex-row items-center gap-2">
          <Text
            testID="file-editor-filename"
            className="shrink text-sm font-t3-semibold text-foreground"
            numberOfLines={1}
          >
            {fileName}
          </Text>
          {props.isDirty ? (
            <View
              testID="file-editor-dirty-dot"
              accessibilityLabel={gt`Unsaved changes`}
              className="h-2 w-2 rounded-full bg-primary"
            />
          ) : props.savedNotice ? (
            <View testID="file-editor-saved-badge" className="rounded-full bg-subtle px-2 py-0.5">
              <Text className="text-[11px] font-t3-medium text-foreground-secondary">
                {gt`Saved`}
              </Text>
            </View>
          ) : null}
        </View>

        <View className="flex-row items-center gap-2">
          {phone ? (
            <Button
              tone="text"
              size="compact"
              label={gt`Done`}
              disabled={props.isSaving}
              onPress={props.onExitEdit}
            />
          ) : (
            <Pressable
              testID="file-editor-exit-button"
              accessibilityRole="button"
              disabled={props.isSaving}
              onPress={props.onExitEdit}
              className={cn(
                "rounded-lg border border-border px-2.5 py-1.5 active:opacity-75",
                props.isSaving && "opacity-50",
              )}
            >
              <Text className="text-xs font-t3-medium text-foreground-secondary">{gt`Done`}</Text>
            </Pressable>
          )}

          {props.isMarkdown && phone ? (
            <Button
              tone="secondary"
              size="compact"
              label={props.previewMode ? gt`Edit` : gt`Preview`}
              onPress={props.onTogglePreview}
            />
          ) : props.isMarkdown ? (
            <Pressable
              testID="file-editor-preview-toggle"
              accessibilityRole="button"
              onPress={props.onTogglePreview}
              className="rounded-lg border border-border bg-subtle px-2.5 py-1.5 active:opacity-75"
            >
              <Text className="text-xs font-t3-medium text-foreground">
                {props.previewMode ? gt`Edit` : gt`Preview`}
              </Text>
            </Pressable>
          ) : null}

          <View testID="file-editor-save-button-wrapper">
            <Button
              tone="primary"
              size="compact"
              label={props.isSaving ? gt`Saving...` : gt`Save`}
              loading={props.isSaving}
              disabled={!props.isDirty || props.isSaving}
              onPress={props.onSave}
            />
          </View>
        </View>
      </View>

      {props.saveError ? (
        <View
          testID="file-editor-error"
          className="border-b border-danger-border bg-danger px-4 py-2"
        >
          <Text className="text-xs text-danger-foreground">{props.saveError}</Text>
        </View>
      ) : null}

      {props.isMarkdown && props.previewMode ? (
        <View testID="file-editor-live-preview" className="flex-1 bg-sheet">
          {props.renderPreview(props.draftContents)}
        </View>
      ) : (
        <KeyboardAvoidingView automaticOffset behavior="padding" className="flex-1">
          <WritingTools
            text={props.draftContents}
            isMarkdown={props.isMarkdown}
            disabled={props.isSaving}
            cursor={selection.start}
            canUndo={canUndoWritingHistory(history)}
            canRedo={canRedoWritingHistory(history)}
            onUndo={() => restore(undoWritingHistory(history))}
            onRedo={() => restore(redoWritingHistory(history))}
            onSelect={selectText}
            onApply={applyChange}
          />
          <View className="flex-1 p-2">
            <TextInput
              ref={textInputRef}
              testID="file-editor-input"
              value={props.draftContents}
              onChangeText={handleChangeText}
              onSelectionChange={(event) => {
                const range = event.nativeEvent.selection;
                nativeCursor.current =
                  range.start === range.end ? { text: props.draftContents, at: range.start } : null;
                updateSelection(range);
              }}
              multiline
              textAlignVertical="top"
              scrollEnabled
              editable={!props.isSaving}
              autoCapitalize={props.isMarkdown ? "sentences" : "none"}
              autoCorrect={props.isMarkdown}
              spellCheck={props.isMarkdown}
              placeholder={gt`Start writing...`}
              className={cn(
                "flex-1 rounded-xl border border-border-subtle bg-card px-3.5 py-3 text-foreground",
                phone && "rounded-[22px] border-0 px-4",
                props.isMarkdown ? "text-[16px] leading-[26px] pb-12" : "text-[13px] leading-5",
              )}
              style={props.isMarkdown ? undefined : { fontFamily: monospaceFont }}
            />
          </View>

          {props.isMarkdown ? (
            <MarkdownToolbar
              disabled={props.isSaving}
              onAction={(action) =>
                applyChange(applyMarkdownAction(props.draftContents, selection, action))
              }
            />
          ) : null}

          <View
            testID="file-editor-stats-bar"
            className={cn(
              "flex-row items-center justify-between px-4 py-2",
              !phone && "border-t border-border-subtle bg-card",
            )}
            style={{ paddingBottom: Math.max(insets.bottom, 8) }}
          >
            <Text className="shrink text-xs tabular-nums text-foreground-muted" numberOfLines={1}>
              {props.isMarkdown && (phone || width < 600 || selection.start !== selection.end)
                ? gt`${{ words: wordFormatter.format(stats.words) }} words`
                : gt`${{ words: wordFormatter.format(stats.words) }} words · ${{ chars: wordFormatter.format(stats.characters) }} chars · ${{ lines: wordFormatter.format(stats.lines) }} lines`}
              {props.isMarkdown
                ? gt` · Speaking ${{ minutes: Math.floor(stats.speakingSeconds / 60) }}m ${{ seconds: stats.speakingSeconds % 60 }}s`
                : null}
            </Text>
            {stats.selectionWords !== undefined ? (
              <Text className="text-xs font-t3-semibold text-primary">
                {gt`${{ count: wordFormatter.format(stats.selectionWords) }} words selected`}
              </Text>
            ) : !props.isMarkdown ? (
              <Text className="text-xs text-foreground-muted">
                {props.isDirty ? gt`Modified` : gt`Up to date`}
              </Text>
            ) : null}
          </View>
        </KeyboardAvoidingView>
      )}
    </View>
  );
}
