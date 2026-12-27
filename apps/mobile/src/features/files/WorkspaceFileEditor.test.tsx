// oxlint-disable t3code/no-mock-soup-in-tests -- React Native component primitives require doubles in jsdom tests.
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";

const safeAreaMock = { top: 0, right: 0, bottom: 0, left: 0 };

vi.mock("../layout/useAndroidPhone", () => ({ useAndroidPhone: () => false }));
vi.mock("../../components/phone/ChipRow", () => ({ ChipRow: () => null }));
vi.mock("../../components/phone/PhoneChip", () => ({ PhoneChip: () => null }));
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

const textInputCapture = vi.hoisted(() => ({
  lastProps: null as Record<string, unknown> | null,
  setSelection: vi.fn(),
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
    textInputCapture.lastProps = props;
    const handle = { setSelection: textInputCapture.setSelection };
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
