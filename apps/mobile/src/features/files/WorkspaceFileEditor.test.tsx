// oxlint-disable t3code/no-mock-soup-in-tests -- React Native component primitives require doubles in jsdom tests.
import { act, createElement, type ReactNode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";

const safeAreaMock = { top: 0, right: 0, bottom: 0, left: 0 };

const useAndroidPhone = vi.hoisted(() => vi.fn(() => false));
vi.mock("../layout/useAndroidPhone", () => ({ useAndroidPhone }));
const hardwareBack = vi.hoisted(() => ({
  listener: null as (() => boolean) | null,
}));
vi.mock("@react-navigation/native", () => ({
  useFocusEffect: (effect: () => void | (() => void)) => useEffect(effect, [effect]),
}));
vi.mock("../../native/NativeScrollViewMarker", () => ({ NativeScrollView: () => null }));
vi.mock("@legendapp/list/react-native", () => ({
  LegendList: (props: {
    data: readonly unknown[];
    renderItem: (row: { item: unknown; index: number }) => ReactNode;
    keyExtractor: (item: unknown) => string;
  }) =>
    createElement(
      "div",
      null,
      props.data.map((item, index) =>
        createElement("div", { key: props.keyExtractor(item) }, props.renderItem({ item, index })),
      ),
    ),
}));
vi.mock("react-native", () => ({
  BackHandler: {
    addEventListener: (_event: string, listener: () => boolean) => {
      hardwareBack.listener = listener;
      return {
        remove: () => {
          hardwareBack.listener = null;
        },
      };
    },
  },
  Keyboard: { dismiss: vi.fn() },
  Platform: { OS: "android" },
  useWindowDimensions: () => ({ width: 800 }),
  Pressable: (props: {
    testID?: string;
    disabled?: boolean;
    onPress?: () => void;
    children?: ReactNode;
    accessibilityLabel?: string;
    accessibilityState?: { selected?: boolean };
  }) =>
    createElement(
      "button",
      {
        type: "button",
        "data-testid": props.testID,
        "aria-label": props.accessibilityLabel,
        "aria-pressed": props.accessibilityState?.selected,
        disabled: props.disabled,
        onClick: props.onPress,
      },
      props.children,
    ),
  ScrollView: (props: { children?: ReactNode }) => createElement("div", null, props.children),
  View: (props: { testID?: string; children?: ReactNode }) =>
    createElement("div", { "data-testid": props.testID }, props.children),
}));

vi.mock("react-native-keyboard-controller", () => ({
  KeyboardAvoidingView: (props: { children?: ReactNode }) =>
    createElement("div", null, props.children),
}));

vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => safeAreaMock,
}));

const textInputCapture = vi.hoisted(() => ({
  lastProps: null as {
    selection?: unknown;
    onSelectionChange?: (event: {
      nativeEvent: { selection: { start: number; end: number } };
    }) => void;
  } | null,
  setSelection: vi.fn(),
  focus: vi.fn(),
  changes: new Map<string, (value: string) => void>(),
}));

vi.mock("../../components/ui/AppText", () => ({
  AppText: (props: { testID?: string; children?: ReactNode }) =>
    createElement("span", { "data-testid": props.testID }, props.children),
  AppTextInput: (props: {
    ref?:
      | ((instance: { setSelection: typeof textInputCapture.setSelection } | null) => void)
      | { current: { setSelection: typeof textInputCapture.setSelection } | null };
    testID?: string;
    value?: string;
    editable?: boolean;
    selection?: unknown;
    onChangeText?: (value: string) => void;
  }) => {
    if (props.testID === "file-editor-input") textInputCapture.lastProps = props;
    if (props.testID && props.onChangeText) {
      textInputCapture.changes.set(props.testID, props.onChangeText);
    }
    const handle = { setSelection: textInputCapture.setSelection, focus: textInputCapture.focus };
    if (typeof props.ref === "function") {
      props.ref(handle);
    } else if (props.ref && typeof props.ref === "object") {
      props.ref.current = handle;
    }
    return createElement("textarea", {
      "data-testid": props.testID,
      value: props.value,
      disabled: props.editable === false,
      onChange: (event: { target: { value: string } }) => props.onChangeText?.(event.target.value),
    });
  },
}));

vi.mock("../../components/ui/Button", () => ({
  Button: (props: { label: string; disabled?: boolean; onPress: () => void }) =>
    createElement(
      "button",
      { type: "button", disabled: props.disabled, onClick: props.onPress },
      props.label,
    ),
}));

vi.mock("../../components/ui/useBarInset", () => ({
  useContentTopInset: () => 0,
}));

import { executeWorkspaceFileSave } from "./file-editor";
import { WorkspaceFileEditor } from "./WorkspaceFileEditor";

async function mountEditor(initial: string, isMarkdown = true) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  });
  textInputCapture.setSelection.mockClear();
  textInputCapture.focus.mockClear();
  textInputCapture.changes.clear();
  const host = document.createElement("div");
  const root = createRoot(host);
  const render = (text: string) => {
    root.render(
      <WorkspaceFileEditor
        relativePath={isMarkdown ? "稿件.md" : "draft.txt"}
        isMarkdown={isMarkdown}
        draftContents={text}
        isDirty={text !== initial}
        isSaving={false}
        savedNotice={false}
        saveError={null}
        previewMode={false}
        renderPreview={() => null}
        onChangeDraft={render}
        onTogglePreview={vi.fn()}
        onSave={vi.fn()}
        onExitEdit={vi.fn()}
      />,
    );
  };
  await act(async () => render(initial));
  const button = (name: string) =>
    host.querySelector<HTMLButtonElement>(`[data-testid="file-editor-${name}"]`);
  return {
    host,
    button,
    text: () => host.querySelector<HTMLTextAreaElement>('[data-testid="file-editor-input"]')?.value,
    press: (name: string) => act(async () => button(name)?.click()),
    change: (value: string, name = "input") =>
      act(async () => textInputCapture.changes.get("file-editor-" + name)?.(value)),
    select: (start: number, end = start) =>
      act(async () =>
        textInputCapture.lastProps?.onSelectionChange?.({
          nativeEvent: { selection: { start, end } },
        }),
      ),
    reload: (text: string) => act(async () => render(text)),
    async [Symbol.asyncDispose]() {
      await act(async () => root.unmount());
      vi.unstubAllGlobals();
    },
  };
}

describe("WorkspaceFileEditor", () => {
  it("keeps phone stats compact and isolates formatting from nearby typing", async () => {
    useAndroidPhone.mockReturnValue(true);
    using _phone = { [Symbol.dispose]: () => useAndroidPhone.mockReset() };
    await using editor = await mountEditor("稿".repeat(300));
    const stats = editor.host.querySelector('[data-testid="file-editor-stats-bar"]');
    expect(stats?.textContent).toContain("300 words · Speaking 1m 15s");
    expect(stats?.textContent).not.toContain("chars");
    await editor.change("中文");
    await act(async () => {
      editor.host.querySelector<HTMLButtonElement>('[data-testid="markdown-action-h2"]')?.click();
    });
    expect(editor.text()).toBe("## 中文");
    await editor.change("## 中文稿");
    await editor.press("undo");
    expect(editor.text()).toBe("## 中文");
    await editor.press("undo");
    expect(editor.text()).toBe("中文");
  });

  it("leaves composition and paste alone and restores smart enter with undo and redo", async () => {
    await using editor = await mountEditor("- ");
    expect(editor.button("undo")?.disabled).toBe(true);
    await editor.change("- ni");
    await editor.change("- 你");
    await editor.change("- 你\n粘贴\n正文");
    expect(editor.text()).toBe("- 你\n粘贴\n正文");
    expect(textInputCapture.setSelection).not.toHaveBeenCalled();
    await editor.change("- 你好");
    await editor.change("- 你好\n");
    expect(editor.text()).toBe("- 你好\n- ");
    expect(textInputCapture.setSelection).toHaveBeenLastCalledWith(7, 7);
    await editor.press("undo");
    expect(editor.text()).toBe("- 你好");
    await editor.press("redo");
    expect(editor.text()).toBe("- 你好\n- ");
    await editor.change("- 你好\n- \n");
    expect(editor.text()).toBe("- 你好\n");
    await editor.press("undo");
    await editor.reload("远端稿件");
    expect(editor.button("undo")?.disabled).toBe(true);
    expect(editor.button("redo")?.disabled).toBe(true);
  });

  it("uses the native caret to distinguish Enter before and after a list line break", async () => {
    await using editor = await mountEditor("- 一\n二");
    await editor.select(4);
    await editor.change("- 一\n\n二");
    expect(editor.text()).toBe("- 一\n\n二");
    expect(textInputCapture.setSelection).not.toHaveBeenCalled();
    await editor.press("undo");
    await editor.select(3);
    await editor.change("- 一\n\n二");
    expect(editor.text()).toBe("- 一\n- \n二");
  });

  it("counts a selection in the context of the manuscript, including zero spoken words", async () => {
    const text = "---\ntitle: 草稿\n---\n正文";
    await using editor = await mountEditor(text);
    await editor.select(text.indexOf("草稿"), text.indexOf("草稿") + 2);
    expect(editor.host.textContent).toContain("0 words selected");
    await editor.select(0, text.length);
    expect(editor.host.textContent).toContain("2 words selected");
    await editor.select(text.length);
    expect(editor.host.textContent).not.toContain("words selected");
  });

  it("does not continue Markdown lists when editing plain text", async () => {
    await using editor = await mountEditor("- 文本", false);
    await editor.change("- 文本\n");
    expect(editor.text()).toBe("- 文本\n");
    expect(textInputCapture.setSelection).not.toHaveBeenCalled();
  });

  it("jumps to a nested heading, highlights it on reopening and handles back locally", async () => {
    const text = "# 开场\n正文\n###### 结束语";
    await using editor = await mountEditor(text);
    await editor.press("outline");
    expect(editor.button("heading-0")?.getAttribute("aria-pressed")).toBe("true");
    await editor.press("heading-1");
    expect(editor.button("heading-0")).toBeNull();
    const offset = text.indexOf("######");
    expect(textInputCapture.setSelection).toHaveBeenLastCalledWith(offset, offset);
    expect(textInputCapture.focus).toHaveBeenCalled();
    await editor.press("outline");
    expect(editor.button("heading-1")?.getAttribute("aria-pressed")).toBe("true");
    await act(async () => {
      expect(hardwareBack.listener?.()).toBe(true);
    });
    expect(editor.button("heading-1")).toBeNull();
    expect(hardwareBack.listener).toBeNull();
  });

  it("navigates matches, replaces one or all in separate steps and closes search on back", async () => {
    await using editor = await mountEditor("你好，你好，你好");
    await editor.press("find");
    await editor.change("你好", "query");
    expect(editor.host.textContent).toContain("1/3");
    expect(editor.host.textContent).toContain("2 words selected");
    await editor.press("previous");
    expect(textInputCapture.setSelection).toHaveBeenLastCalledWith(6, 8);
    await editor.press("next");
    await editor.press("next");
    expect(editor.host.textContent).toContain("2/3");
    expect(textInputCapture.setSelection).toHaveBeenLastCalledWith(3, 5);
    await editor.change("再见", "replacement");
    await editor.press("replace");
    expect(editor.text()).toBe("你好，再见，你好");
    expect(editor.host.textContent).toContain("2/2");
    expect(textInputCapture.setSelection).toHaveBeenLastCalledWith(6, 8);
    await editor.press("replace-all");
    expect(editor.text()).toBe("再见，再见，再见");
    expect(editor.button("replace")?.disabled).toBe(true);
    await editor.press("undo");
    expect(editor.text()).toBe("你好，再见，你好");
    await editor.press("undo");
    expect(editor.text()).toBe("你好，你好，你好");
    await act(async () => {
      expect(hardwareBack.listener?.()).toBe(true);
    });
    expect(editor.button("replace-all")).toBeNull();
    expect(hardwareBack.listener).toBeNull();
  });

  it("renders markdown toolbar, document stats, dirty indicator, and live preview toggle", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };

    let draft = "Hello world";
    const onChangeDraft = vi.fn((next: string) => {
      draft = next;
    });
    const onTogglePreview = vi.fn();
    const onSave = vi.fn();
    const onExitEdit = vi.fn();

    const host = document.createElement("div");
    const root = createRoot(host);
    await act(async () =>
      root.render(
        <WorkspaceFileEditor
          relativePath="docs/notes.md"
          isMarkdown
          draftContents={draft}
          isDirty
          isSaving={false}
          savedNotice={false}
          saveError={null}
          previewMode={false}
          renderPreview={(markdown) => <div data-testid="preview-body">{markdown}</div>}
          onChangeDraft={onChangeDraft}
          onTogglePreview={onTogglePreview}
          onSave={onSave}
          onExitEdit={onExitEdit}
        />,
      ),
    );

    expect(host.querySelector('[data-testid="file-editor-filename"]')?.textContent).toBe(
      "notes.md",
    );
    expect(textInputCapture.lastProps?.selection).toBeUndefined();
    expect(host.querySelector('[data-testid="file-editor-dirty-dot"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="file-editor-markdown-toolbar"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="file-editor-stats-bar"]')?.textContent).toContain(
      "2 words · 11 chars · 1 lines",
    );

    textInputCapture.setSelection.mockClear();
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    });
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="markdown-action-bold"]')?.click();
    });
    expect(onChangeDraft).toHaveBeenCalledWith("****Hello world");
    expect(textInputCapture.setSelection).toHaveBeenCalledWith(2, 2);

    const saveButton = host.querySelector<HTMLButtonElement>(
      '[data-testid="file-editor-save-button-wrapper"] button',
    );
    expect(saveButton?.disabled).toBe(false);
    await act(async () => {
      saveButton?.click();
    });
    expect(onSave).toHaveBeenCalledTimes(1);

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="file-editor-preview-toggle"]')?.click();
    });
    expect(onTogglePreview).toHaveBeenCalledTimes(1);

    await act(async () =>
      root.render(
        <WorkspaceFileEditor
          relativePath="docs/notes.md"
          isMarkdown
          draftContents={draft}
          isDirty={false}
          isSaving={false}
          savedNotice
          saveError={null}
          previewMode
          renderPreview={(markdown) => <div data-testid="preview-body">{markdown}</div>}
          onChangeDraft={onChangeDraft}
          onTogglePreview={onTogglePreview}
          onSave={onSave}
          onExitEdit={onExitEdit}
        />,
      ),
    );

    expect(host.querySelector('[data-testid="file-editor-live-preview"]')?.textContent).toContain(
      "****Hello world",
    );
    expect(host.querySelector('[data-testid="file-editor-saved-badge"]')).not.toBeNull();
    expect(
      host.querySelector<HTMLButtonElement>(
        '[data-testid="file-editor-save-button-wrapper"] button',
      )?.disabled,
    ).toBe(true);

    await act(async () => root.unmount());
  });

  it("hides markdown toolbar for code/plain text files and shows save errors", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };

    const host = document.createElement("div");
    const root = createRoot(host);
    await act(async () =>
      root.render(
        <WorkspaceFileEditor
          relativePath="src/app.ts"
          isMarkdown={false}
          draftContents={"const a = 1;\n"}
          isDirty
          isSaving={false}
          savedNotice={false}
          saveError="Permission denied"
          previewMode={false}
          renderPreview={() => null}
          onChangeDraft={vi.fn()}
          onTogglePreview={vi.fn()}
          onSave={vi.fn()}
          onExitEdit={vi.fn()}
        />,
      ),
    );

    expect(host.querySelector('[data-testid="file-editor-markdown-toolbar"]')).toBeNull();
    expect(host.querySelector('[data-testid="file-editor-preview-toggle"]')).toBeNull();
    expect(host.querySelector('[data-testid="file-editor-error"]')?.textContent).toBe(
      "Permission denied",
    );
    await act(async () => root.unmount());
  });
});

describe("executeWorkspaceFileSave", () => {
  it("blocks save when the server file became truncated", async () => {
    const writeFile = vi.fn();
    const confirmConflict = vi.fn();
    const confirmDeleted = vi.fn();
    const outcome = await executeWorkspaceFileSave({
      baseContents: "v1",
      draftContents: "edited",
      readLatest: async () => ({ ok: true, contents: "big", exists: true, truncated: true }),
      writeFile,
      confirmConflict,
      confirmDeleted,
    });

    expect(outcome).toEqual({ kind: "truncated" });
    expect(writeFile).not.toHaveBeenCalled();
    expect(confirmConflict).not.toHaveBeenCalled();
    expect(confirmDeleted).not.toHaveBeenCalled();
  });

  it("blocks save when the server file became read-only", async () => {
    const writeFile = vi.fn();
    const confirmConflict = vi.fn();
    const confirmDeleted = vi.fn();
    const outcome = await executeWorkspaceFileSave({
      baseContents: "v1",
      draftContents: "edited",
      readLatest: async () => ({
        ok: true,
        contents: "v1",
        exists: true,
        truncated: false,
        readOnly: true,
      }),
      writeFile,
      confirmConflict,
      confirmDeleted,
    });

    expect(outcome).toEqual({ kind: "read_only" });
    expect(writeFile).not.toHaveBeenCalled();
    expect(confirmConflict).not.toHaveBeenCalled();
    expect(confirmDeleted).not.toHaveBeenCalled();
  });

  it("prompts before recreating an externally deleted file", async () => {
    const writeFile = vi.fn(async () => ({ ok: true as const }));
    const confirmConflict = vi.fn();

    const cancelled = await executeWorkspaceFileSave({
      baseContents: "v1",
      draftContents: "edited",
      readLatest: async () => ({ ok: true, contents: "", exists: false, truncated: false }),
      writeFile,
      confirmConflict,
      confirmDeleted: async () => false,
    });
    expect(cancelled).toEqual({ kind: "cancelled" });
    expect(writeFile).not.toHaveBeenCalled();

    const recreated = await executeWorkspaceFileSave({
      baseContents: "v1",
      draftContents: "edited",
      readLatest: async () => ({ ok: true, contents: "", exists: false, truncated: false }),
      writeFile,
      confirmConflict,
      confirmDeleted: async () => true,
    });
    expect(recreated).toEqual({ kind: "saved", contents: "edited" });
    expect(writeFile).toHaveBeenCalledExactlyOnceWith("edited");
  });

  it("prompts on conflict and handles cancel, reload, and overwrite choices", async () => {
    const writeFile = vi.fn(async () => ({ ok: true as const }));
    const confirmDeleted = vi.fn(async () => true);

    const cancelled = await executeWorkspaceFileSave({
      baseContents: "v1",
      draftContents: "local",
      readLatest: async () => ({ ok: true, contents: "remote", exists: true, truncated: false }),
      writeFile,
      confirmConflict: async () => "cancel",
      confirmDeleted,
    });
    expect(cancelled).toEqual({ kind: "cancelled" });
    expect(writeFile).not.toHaveBeenCalled();

    const reloaded = await executeWorkspaceFileSave({
      baseContents: "v1",
      draftContents: "local",
      readLatest: async () => ({ ok: true, contents: "remote", exists: true, truncated: false }),
      writeFile,
      confirmConflict: async () => "reload",
      confirmDeleted,
    });
    expect(reloaded).toEqual({ kind: "reloaded", contents: "remote" });
    expect(writeFile).not.toHaveBeenCalled();

    const overwritten = await executeWorkspaceFileSave({
      baseContents: "v1",
      draftContents: "local",
      readLatest: async () => ({ ok: true, contents: "remote", exists: true, truncated: false }),
      writeFile,
      confirmConflict: async () => "overwrite",
      confirmDeleted,
    });
    expect(overwritten).toEqual({ kind: "saved", contents: "local" });
    expect(writeFile).toHaveBeenCalledExactlyOnceWith("local");
  });
});
