import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useSyncExternalStore } from "react";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { act, render } from "../../../test/render";
import { MarkdownWritingStudio, useMarkdownWritingSession } from "./MarkdownWritingStudio";

const target = {
  environmentId: EnvironmentId.make("writing"),
  cwd: "/project",
  relativePath: "draft.md",
};
function Studio({ state }: { state: ReturnType<typeof setup> }) {
  const contents = useSyncExternalStore(
    (listener) => {
      state.listeners.add(listener);
      return () => state.listeners.delete(listener);
    },
    () => state.contents,
  );
  const session = useMarkdownWritingSession(target.relativePath, contents, true, false);
  if (!session) return null;
  return (
    <MarkdownWritingStudio
      target={target}
      session={session}
      threadRef={{ environmentId: target.environmentId, threadId: ThreadId.make("thread") }}
      workspaceMutationId={null}
      status="saved"
      onChange={(value) => state.change(value)}
      onSave={state.save}
    />
  );
}

function setup(contents: string) {
  const listeners = new Set<() => void>();
  const keys = ["t3code.writing.find", "t3code.writing.split", "t3code.writing.outline"];
  const previous = keys.map((key) => localStorage.getItem(key));
  for (const key of keys) localStorage.removeItem(key);
  return {
    listeners,
    contents,
    save: vi.fn(),
    change(value: string) {
      this.contents = value;
      for (const listener of listeners) listener();
    },
    [Symbol.dispose]() {
      keys.forEach((key, index) => {
        const value = previous[index];
        if (value == null) localStorage.removeItem(key);
        else localStorage.setItem(key, value);
      });
    },
  };
}

async function key(area: HTMLElement, key: string, modifiers: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    key,
    ...modifiers,
  });
  await act(() => area.dispatchEvent(event));
  return event.defaultPrevented;
}
async function select(area: HTMLTextAreaElement, start: number, end = start) {
  await act(() => {
    area.focus();
    area.setSelectionRange(start, end);
    area.ownerDocument.dispatchEvent(new Event("selectionchange"));
  });
}

it("keeps toolbar, shortcuts, undo, redo and immediate save on the same draft", async () => {
  using state = setup("稿件\r\n正文");
  await using screen = await render(<Studio state={state} />);
  const area = screen.container.querySelector("textarea")!;
  await select(area, 0, 2);
  await screen.getByRole("button", { name: "Bold" }).click();
  expect(state.contents).toBe("**稿件**\r\n正文");
  await screen.getByRole("button", { name: "Undo" }).click();
  expect(area.value).toBe("稿件\n正文");
  await screen.getByRole("button", { name: "Redo" }).click();
  expect(area.value).toBe("**稿件**\n正文");
  const mod = { metaKey: true };
  await key(area, "b", mod);
  expect(area.value).toBe("稿件\n正文");
  await key(area, "i", mod);
  expect(area.value).toBe("*稿件*\n正文");
  await key(area, "z", mod);
  await key(area, "k", mod);
  expect(area.value).toBe("[稿件](url)\n正文");
  await key(area, "z", mod);
  await key(area, "Tab");
  expect(area.value).toBe("  稿件\n正文");
  await key(area, "Tab", { shiftKey: true });
  await key(area, "ArrowDown", { altKey: true });
  expect(area.value).toBe("正文\n稿件");
  await key(area, "ArrowUp", { altKey: true });
  expect(area.value).toBe("稿件\n正文");
  expect(await key(area, "s", mod)).toBe(true);
  expect(state.save).toHaveBeenCalledOnce();
  await act(() => {
    state.change("外部修订");
  });
  await key(area, "z", mod);
  expect(area.value).toBe("外部修订");
  expect([area.selectionStart, area.selectionEnd, area.scrollTop]).toEqual([0, 0, 0]);
});

it("undoes one typing burst at a time, with a separate step for paste", async () => {
  using state = setup("");
  await using screen = await render(<Studio state={state} />);
  const area = screen.container.querySelector("textarea")!;
  await userEvent.keyboard("ab");
  await act(() => {
    area.setRangeText("稿件", area.selectionStart, area.selectionEnd, "end");
    area.dispatchEvent(
      new InputEvent("input", { bubbles: true, inputType: "insertFromPaste", data: "稿件" }),
    );
  });
  await userEvent.keyboard("cd");
  expect(area.value).toBe("ab稿件cd");
  await key(area, "z", { ctrlKey: true });
  expect(area.value).toBe("ab稿件");
  await key(area, "z", { ctrlKey: true });
  expect(area.value).toBe("ab");
  await key(area, "z", { ctrlKey: true });
  expect(area.value).toBe("");
  await key(area, "z", { ctrlKey: true, shiftKey: true });
  expect(area.value).toBe("ab");
});

it("leaves IME confirmation alone, continues a numbered item and exits on an empty one", async () => {
  using state = setup("9. 中文");
  await using screen = await render(<Studio state={state} />);
  const area = screen.container.querySelector("textarea")!;
  await select(area, area.value.length);
  expect(await key(area, "Enter", { isComposing: true })).toBe(false);
  expect(await key(area, "s", { isComposing: true, ctrlKey: true })).toBe(false);
  expect(state.save).not.toHaveBeenCalled();
  expect(area.value).toBe("9. 中文");
  await key(area, "Enter");
  expect(area.value).toBe("9. 中文\n10. ");
  await key(area, "Enter");
  expect(area.value).toBe("9. 中文\n");
  await key(area, "z", { ctrlKey: true });
  expect(area.value).toBe("9. 中文\n10. ");
  await key(area, "y", { ctrlKey: true });
  expect(area.value).toBe("9. 中文\n");
});

it("tracks the current section, jumps to headings and counts Chinese selections and speech", async () => {
  using state = setup("# 开头\n\n正文\n\n## 结尾\n\n总结");
  await using screen = await render(<Studio state={state} />, { locale: "zh" });
  const area = screen.container.querySelector("textarea")!;
  await screen.getByRole("button", { name: "大纲" }).click();
  await select(area, 6, 8);
  await expect.element(screen.getByText("8 字", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("预计口播 2 秒")).toBeVisible();
  await expect.element(screen.getByText("已选 2 字")).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "开头" }))
    .toHaveAttribute("aria-current", "location");
  const last = screen.getByRole("button", { name: "结尾" });
  await last.click();
  expect(document.activeElement).toBe(area);
  expect(area.selectionStart).toBe(area.value.indexOf("##"));
  await expect.element(last).toHaveAttribute("aria-current", "location");
});

it("navigates literal matches, replaces one or all and returns focus on Escape", async () => {
  using state = setup("Cat cat cat");
  await using screen = await render(<Studio state={state} />);
  const area = screen.container.querySelector("textarea")!;
  await select(area, 0);
  await key(area, "f", { metaKey: true });
  const find = screen.getByRole("textbox", { name: "Find" });
  await expect.element(find).toHaveFocus();
  await find.fill("cat");
  await screen.getByRole("button", { name: "Next match" }).click();
  expect(area.selectionStart).toBe(4);
  await expect.element(screen.getByText("2 / 3")).toBeVisible();
  await screen.getByRole("button", { name: "Match case" }).click();
  await expect.element(screen.getByText("1 / 2")).toBeVisible();
  await key(area, "h", { ctrlKey: true });
  const replacement = screen.getByRole("textbox", { name: "Replace with" });
  await expect.element(replacement).toHaveFocus();
  await replacement.fill("狗");
  await screen.getByRole("button", { name: "Replace", exact: true }).click();
  expect(area.value).toBe("Cat 狗 cat");
  await screen.getByRole("button", { name: "Match case" }).click();
  await screen.getByRole("button", { name: "Replace all" }).click();
  expect(area.value).toBe("狗 狗 狗");
  await userEvent.keyboard("{Escape}");
  await expect.element(find).not.toBeInTheDocument();
  expect(document.activeElement).toBe(area);
  await key(area, "z", { ctrlKey: true });
  expect(area.value).toBe("Cat 狗 cat");
});
