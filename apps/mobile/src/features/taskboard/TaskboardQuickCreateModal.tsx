import { useAtom } from "@effect/atom-react";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Modal, Pressable, ScrollView, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { cn } from "../../lib/cn";
import { EMPTY_TASK_DRAFT, newTaskDraftAtom } from "./boardVisit";

export function TaskboardQuickCreateModal(props: {
  readonly visible: boolean;
  readonly repos: ReadonlyArray<string>;
  readonly defaultRepo: string;
  readonly submitting: boolean;
  readonly error: string | null;
  readonly onClearError: () => void;
  readonly onClose: () => void;
  readonly onSubmit: (rawInput: string, defaultRepo: string) => Promise<boolean>;
}) {
  const gt = useGT();
  const [wasVisible, setWasVisible] = useState(false);
  const [draft, setDraft] = useAtom(newTaskDraftAtom);
  const inputText = draft.line;
  const [selectedRepo, setSelectedRepo] = useState(props.defaultRepo);
  const sessionRef = useRef(0);
  const nextRequestIdRef = useRef(0);
  const activeRequestRef = useRef<{ readonly id: number; readonly session: number } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- advance modal session and release detached locks when hidden externally or after forget()
  useEffect(() => {
    if (!props.visible) {
      sessionRef.current += 1;
      activeRequestRef.current = null;
      return;
    }
    if (!props.submitting && activeRequestRef.current !== null) {
      activeRequestRef.current = null;
    }
  }, [props.submitting, props.visible]);

  if (props.visible !== wasVisible) {
    setWasVisible(props.visible);
    if (props.visible) {
      setSelectedRepo(props.repos.includes(draft.repo) ? draft.repo : props.defaultRepo);
    }
  }

  if (!props.visible) return null;

  const close = () => {
    sessionRef.current += 1;
    activeRequestRef.current = null;
    setDraft(EMPTY_TASK_DRAFT);
    props.onClose();
  };

  const submit = async () => {
    if (props.submitting || activeRequestRef.current !== null || !inputText.trim()) return;
    const id = nextRequestIdRef.current + 1;
    nextRequestIdRef.current = id;
    const request = { id, session: sessionRef.current };
    activeRequestRef.current = request;
    // React Compiler bails on try/finally without catch.
    let created = false;
    try {
      created = await props.onSubmit(inputText, selectedRepo);
    } catch (error) {
      if (activeRequestRef.current?.id === request.id) {
        activeRequestRef.current = null;
      }
      throw error;
    }
    if (activeRequestRef.current?.id === request.id) {
      activeRequestRef.current = null;
    }
    if (created && sessionRef.current === request.session) close();
  };

  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
      <SafeAreaProvider style={{ flex: 1 }}>
        <View testID="taskboard-quick-create-modal" className="flex-1 bg-screen">
          <SafeAreaView style={{ flex: 1 }}>
            <SheetHeader
              presentation="inline"
              title={gt`New task`}
              onClose={close}
              accessibilityLabel={gt`Close new task`}
            />

            <View className="gap-4 px-4 pt-2">
              <View className="gap-1.5">
                <TextInput
                  testID="taskboard-quick-entry-input"
                  value={inputText}
                  onChangeText={(text) => {
                    setDraft((now) => ({ ...now, line: text }));
                    if (props.error) props.onClearError();
                  }}
                  autoFocus
                  editable={!props.submitting}
                  placeholder={gt`#repo Task title…`}
                  accessibilityLabel={gt`Task title`}
                  returnKeyType="done"
                  onSubmitEditing={() => void submit()}
                  className="min-h-12 rounded-xl px-3.5 py-2.5 text-[15px]"
                />
                <Text className="px-1 text-xs text-foreground-muted">
                  {selectedRepo
                    ? gt`Default repository: ${{ repo: selectedRepo }}`
                    : gt`Tip: start with #repo or @repo to tag a repository.`}
                </Text>
              </View>

              {props.repos.length > 0 ? (
                <View className="gap-1.5">
                  <Text className="px-1 text-xs font-t3-medium text-foreground-secondary">
                    {gt`Repository`}
                  </Text>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    keyboardShouldPersistTaps="handled"
                    contentContainerStyle={{ gap: 8 }}
                  >
                    <Pressable
                      testID="taskboard-quick-repo-none"
                      accessibilityRole="button"
                      accessibilityState={{ selected: selectedRepo === "" }}
                      onPress={() => setSelectedRepo("")}
                      className={cn(
                        "rounded-full border px-3 py-1.5 active:opacity-75",
                        selectedRepo === ""
                          ? "border-primary bg-primary"
                          : "border-border-subtle bg-card",
                      )}
                    >
                      <Text
                        className={cn(
                          "text-xs font-t3-medium",
                          selectedRepo === ""
                            ? "text-primary-foreground"
                            : "text-foreground-secondary",
                        )}
                      >
                        {gt`None`}
                      </Text>
                    </Pressable>
                    {props.repos.map((repo) => {
                      const active = selectedRepo === repo;
                      return (
                        <Pressable
                          key={repo}
                          testID={`taskboard-quick-repo-${repo}`}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}
                          onPress={() => setSelectedRepo(active ? "" : repo)}
                          className={cn(
                            "rounded-full border px-3 py-1.5 active:opacity-75",
                            active ? "border-primary bg-primary" : "border-border-subtle bg-card",
                          )}
                        >
                          <Text
                            numberOfLines={1}
                            className={cn(
                              "max-w-[160px] text-xs font-t3-medium",
                              active ? "text-primary-foreground" : "text-foreground-secondary",
                            )}
                          >
                            {repo}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                </View>
              ) : null}

              {props.error ? <ErrorBanner message={props.error} /> : null}

              <View className="flex-row items-center justify-end gap-2 pt-1">
                <Button
                  tone="secondary"
                  label={gt`Cancel`}
                  disabled={props.submitting}
                  onPress={close}
                />
                <View testID="taskboard-quick-entry-submit">
                  <Button
                    tone="primary"
                    icon="plus"
                    label={gt`Create`}
                    loading={props.submitting}
                    disabled={props.submitting || !inputText.trim()}
                    onPress={() => void submit()}
                  />
                </View>
              </View>
            </View>
          </SafeAreaView>
        </View>
      </SafeAreaProvider>
    </Modal>
  );
}
