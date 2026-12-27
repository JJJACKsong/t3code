import { msg, type Msg, useGT, useLocale, useMessages } from "gt-react-native";
import { useRef, type ReactNode } from "react";
import { Platform, Pressable, ScrollView, type TextInputInstance, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ChipRow } from "../../components/phone/ChipRow";
import { PhoneChip } from "../../components/phone/PhoneChip";
import { useAndroidPhone } from "../layout/useAndroidPhone";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { cn } from "../../lib/cn";
import { basename } from "./filePath";
import {
  applyMarkdownAction,
  computeDocumentStats,
  type MarkdownActionId,
  type TextSelection,
} from "./file-editor";

interface MarkdownToolbarItem {
  readonly id: MarkdownActionId;
  readonly label: string | Msg;
  readonly accessibilityLabel: string | Msg;
}

const MARKDOWN_TOOLBAR_ITEMS: readonly MarkdownToolbarItem[] = [
  { id: "heading", label: "#", accessibilityLabel: msg`Heading` },
  { id: "bold", label: "**B**", accessibilityLabel: msg`Bold` },
  { id: "italic", label: "*I*", accessibilityLabel: msg`Italic` },
  { id: "list", label: msg`- List`, accessibilityLabel: msg`Bullet list` },
  { id: "todo", label: "- [ ]", accessibilityLabel: msg`Task list` },
  { id: "quote", label: msg`> Quote`, accessibilityLabel: msg`Blockquote` },
  { id: "code", label: msg`\`Code\``, accessibilityLabel: msg`Inline code` },
  { id: "divider", label: "---", accessibilityLabel: msg`Divider` },
];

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
  const resolve = useMessages();
  const locale = useLocale();
  const insets = useSafeAreaInsets();
  const topInset = useContentTopInset();
  const selectionRef = useRef<TextSelection>({ start: 0, end: 0 });
  const textInputRef = useRef<
    (TextInputInstance & { readonly setSelection?: (start: number, end: number) => void }) | null
  >(null);

  const stats = computeDocumentStats(props.draftContents);
  const fileName = basename(props.relativePath);
  const wordFormatter = new Intl.NumberFormat(locale);
  const monospaceFont = Platform.OS === "ios" ? "Menlo" : "monospace";

  const handleMarkdownToolbarPress = (action: MarkdownActionId) => {
    const applied = applyMarkdownAction(props.draftContents, selectionRef.current, action);
    selectionRef.current = applied.selection;
    props.onChangeDraft(applied.text);
    requestAnimationFrame(() => {
      textInputRef.current?.setSelection?.(applied.selection.start, applied.selection.end);
    });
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
          <View className="flex-1 p-3">
            <TextInput
              ref={textInputRef}
              testID="file-editor-input"
              value={props.draftContents}
              onChangeText={props.onChangeDraft}
              onSelectionChange={(event) => {
                selectionRef.current = event.nativeEvent.selection;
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
                props.isMarkdown ? "text-[15px] leading-6" : "text-[13px] leading-5",
              )}
              style={props.isMarkdown ? undefined : { fontFamily: monospaceFont }}
            />
          </View>

          {props.isMarkdown && phone ? (
            <ChipRow>
              {MARKDOWN_TOOLBAR_ITEMS.map((item) => (
                <PhoneChip
                  key={item.id}
                  label={resolve(item.label)}
                  accessibilityLabel={resolve(item.accessibilityLabel)}
                  disabled={props.isSaving}
                  onPress={() => handleMarkdownToolbarPress(item.id)}
                />
              ))}
            </ChipRow>
          ) : props.isMarkdown ? (
            <View
              testID="file-editor-markdown-toolbar"
              className="border-t border-border-subtle bg-card py-2"
            >
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="always"
                contentContainerStyle={{ paddingHorizontal: 12, gap: 8 }}
              >
                {MARKDOWN_TOOLBAR_ITEMS.map((item) => (
                  <Pressable
                    key={item.id}
                    testID={`markdown-action-${item.id}`}
                    accessibilityRole="button"
                    accessibilityLabel={resolve(item.accessibilityLabel)}
                    disabled={props.isSaving}
                    onPress={() => handleMarkdownToolbarPress(item.id)}
                    className="rounded-lg border border-border bg-subtle px-3 py-1.5 active:opacity-75"
                  >
                    <Text className="text-xs font-t3-semibold text-foreground">
                      {resolve(item.label)}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
            </View>
          ) : null}

          <View
            testID="file-editor-stats-bar"
            className={cn(
              "flex-row items-center justify-between px-4 py-2",
              !phone && "border-t border-border-subtle bg-card",
            )}
            style={{ paddingBottom: Math.max(insets.bottom, 8) }}
          >
            <Text className="text-xs tabular-nums text-foreground-muted">
              {gt`${{ words: wordFormatter.format(stats.words) }} words · ${{ chars: wordFormatter.format(stats.characters) }} chars · ${{ lines: wordFormatter.format(stats.lines) }} lines`}
            </Text>
            <Text className="text-xs text-foreground-muted">
              {props.isDirty ? gt`Modified` : gt`Up to date`}
            </Text>
          </View>
        </KeyboardAvoidingView>
      )}
    </View>
  );
}
