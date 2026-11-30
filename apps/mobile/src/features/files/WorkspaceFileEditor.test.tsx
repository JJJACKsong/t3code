import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";

const safeAreaMock = { top: 0, right: 0, bottom: 0, left: 0 };

vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  Pressable: (props: {
    testID?: string;
    disabled?: boolean;
    onPress?: () => void;
    children?: ReactNode;
    accessibilityLabel?: string;
  }) =>
    createElement(
      "button",
      {
        type: "button",
        "data-testid": props.testID,
        "aria-label": props.accessibilityLabel,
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

vi.mock("gt-react-native", () => ({
  msg: (text: string) => text,
  useGT: () => (text: string, vars?: Record<string, string | number>) =>
    vars ? text.replace(/\{(\w+)\}/g, (_, key: string) => String(vars[key] ?? "")) : text,
  useLocale: () => "en-US",
  useMessages: () => (text: string, vars?: Record<string, string | number>) =>
    vars ? text.replace(/\{(\w+)\}/g, (_, key: string) => String(vars[key] ?? "")) : text,
}));

vi.mock("../../components/ui/AppText", () => ({
  AppText: (props: { testID?: string; children?: ReactNode }) =>
    createElement("span", { "data-testid": props.testID }, props.children),
  AppTextInput: (props: {
    testID?: string;
    value?: string;
    editable?: boolean;
    onChangeText?: (value: string) => void;
  }) =>
    createElement("textarea", {
      "data-testid": props.testID,
      value: props.value,
      disabled: props.editable === false,
      onChange: (event: { target: { value: string } }) => props.onChangeText?.(event.target.value),
    }),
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

describe("WorkspaceFileEditor", () => {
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
    expect(host.querySelector('[data-testid="file-editor-dirty-dot"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="file-editor-markdown-toolbar"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="file-editor-stats-bar"]')?.textContent).toContain(
      "2 words · 11 chars · 1 lines",
    );

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="markdown-action-bold"]')?.click();
    });
    expect(onChangeDraft).toHaveBeenCalledWith("****Hello world");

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
    const outcome = await executeWorkspaceFileSave({
      baseContents: "v1",
      draftContents: "edited",
      readLatest: async () => ({ ok: true, contents: "big", exists: true, truncated: true }),
      writeFile,
      confirmConflict,
    });

    expect(outcome).toEqual({ kind: "truncated" });
    expect(writeFile).not.toHaveBeenCalled();
    expect(confirmConflict).not.toHaveBeenCalled();
  });

  it("prompts on conflict and handles cancel, reload, and overwrite choices", async () => {
    const writeFile = vi.fn(async () => ({ ok: true as const }));

    const cancelled = await executeWorkspaceFileSave({
      baseContents: "v1",
      draftContents: "local",
      readLatest: async () => ({ ok: true, contents: "remote", exists: true, truncated: false }),
      writeFile,
      confirmConflict: async () => "cancel",
    });
    expect(cancelled).toEqual({ kind: "cancelled" });
    expect(writeFile).not.toHaveBeenCalled();

    const reloaded = await executeWorkspaceFileSave({
      baseContents: "v1",
      draftContents: "local",
      readLatest: async () => ({ ok: true, contents: "remote", exists: true, truncated: false }),
      writeFile,
      confirmConflict: async () => "reload",
    });
    expect(reloaded).toEqual({ kind: "reloaded", contents: "remote" });
    expect(writeFile).not.toHaveBeenCalled();

    const overwritten = await executeWorkspaceFileSave({
      baseContents: "v1",
      draftContents: "local",
      readLatest: async () => ({ ok: true, contents: "remote", exists: true, truncated: false }),
      writeFile,
      confirmConflict: async () => "overwrite",
    });
    expect(overwritten).toEqual({ kind: "saved", contents: "local" });
    expect(writeFile).toHaveBeenCalledExactlyOnceWith("local");
  });
});
